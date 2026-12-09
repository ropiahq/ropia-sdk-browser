import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import { allowed, answersFor, clock, fakeRopia, heldRopia, request } from './fake-ropia.ts';

const prod = 'env_prod_3f9a1c2b';
const answers = (version = 1): { answers: ReturnType<typeof answersFor> } =>
  ({ answers: answersFor(prod, version) });

/** Holds the next request until the returned function lets it through. */
function holding(): { release: () => void; restore: () => void } {
  const real = globalThis.fetch;
  let let_through = (): void => {};
  const held = new Promise<void>(resolve => { let_through = resolve; });
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    await held;
    return real(...args);
  }) as typeof globalThis.fetch;
  return { release: () => let_through(), restore: () => { globalThis.fetch = real; } };
}

// A caller who changed the user is entitled to be told when that is done. If
// their await can be settled by a request that went out asking about somebody
// else, the SDK can finish a sign-in having never mentioned the new user.
test('a user set during a request is asked about before the setter is done', async () => {
  const fake = fakeRopia([answers(1), answers(2)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', context: { userId: 'alice' }, refreshOnFocus: false });
  const hold = holding();
  const first = ropia.refresh();
  const changed = ropia.setContext({ userId: 'bob' });
  hold.release();
  hold.restore();
  await Promise.all([first, changed]);
  fake.restore();
  assert.equal(fake.asked.length, 2, 'the new user was asked about, not assumed');
  assert.deepEqual(request(fake, 0).body, { context: { userId: 'alice' } });
  assert.deepEqual(request(fake, 1).body, { context: { userId: 'bob' } });
  ropia.close();
});

// The same the other way round: what comes back for the user who has been
// replaced is not applied, so the page never shows their answers as the new
// user's. Here the first request answers version 1 after bob is already set.
test('answers for the user who was replaced are not applied', async () => {
  const fake = fakeRopia([answers(1), answers(2)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', context: { userId: 'alice' }, refreshOnFocus: false });
  const hold = holding();
  const first = ropia.refresh();
  const changed = ropia.setContext({ userId: 'bob' });
  hold.release();
  hold.restore();
  await Promise.all([first, changed]);
  fake.restore();
  assert.equal(ropia.status.version, 2, 'the version held is the new user’s');
  ropia.close();
});

// A signature arriving from the page's own server after somebody else has
// signed in belongs to the user who left, and writing it over the one who
// replaced them would send their server the wrong person's signature.
test('a signature renewed for the old user is dropped, not written over the new one', async () => {
  const fake = fakeRopia([
    { status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' },
    { answers: answersFor(prod, 2, allowed()) },
  ]);
  let letRenewalFinish = (): void => {};
  const renewal = new Promise<void>(resolve => { letRenewalFinish = resolve; });
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: async () => { await renewal; return 'alice.fresh'; },
    refreshOnFocus: false,
  });
  const asking = ropia.refresh();
  await Promise.resolve();
  const changed = ropia.setSignedContext('bob.signature');
  letRenewalFinish();
  await Promise.all([asking, changed]);
  fake.restore();
  const sent = fake.asked.map(a => a.body.signedContext);
  assert.ok(!sent.includes('alice.fresh'), `alice’s fresh signature was sent: ${sent.join(', ')}`);
  assert.equal(sent.at(-1), 'bob.signature', 'the last word is the user who is current');
  ropia.close();
});

// Switching to an unsigned user and failing to refresh is the case with no
// later bound: if the grant survived here it could stay on screen for as long
// as the service is unreachable.
test('a grant is gone even when the refresh that follows fails', async () => {
  const fake = fakeRopia([{ answers: answersFor(prod, 1, allowed()) }, { unreachable: true }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'a.signature', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.isAllowed('pro_reports'), true);
  await ropia.setContext({ userId: 'bob' });
  fake.restore();
  assert.equal(ropia.status.lastError?.code, 'NETWORK', 'the refresh did fail');
  assert.equal(ropia.isAllowed('pro_reports'), false, 'and the grant is still gone');
  assert.equal(ropia.isOn('checkout'), true, 'the rest of the page reads as before');
  ropia.close();
});

test('nothing arriving after close is applied, and nobody is told', async () => {
  const fake = fakeRopia([answers(1), answers(7)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  let updates = 0;
  ropia.on('update', () => { updates += 1; });
  const hold = holding();
  const asking = ropia.refresh();
  ropia.close();
  hold.release();
  hold.restore();
  await asking;
  fake.restore();
  assert.equal(ropia.status.version, 1, 'the answers already on their way are dropped');
  assert.equal(updates, 0, 'and no listener hears about them');
  assert.equal(ropia.isOn('checkout'), true, 'what was held stays readable');
});

test('a renewal that lands after close does not start another request', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }, answers(2)]);
  let letRenewalFinish = (): void => {};
  const renewal = new Promise<void>(resolve => { letRenewalFinish = resolve; });
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: async () => { await renewal; return 'fresh.signature'; },
    refreshOnFocus: false,
  });
  const asking = ropia.refresh();
  await Promise.resolve();
  ropia.close();
  letRenewalFinish();
  await asking;
  fake.restore();
  assert.equal(fake.asked.length, 1, 'the closed SDK asked nothing further');
});

// A request that never settles would otherwise hold the one in-flight slot
// for the life of the page: no answers, no failure, and nothing said.
test('a request that never finishes is given up on, and the page recovers', async () => {
  const held = heldRopia();
  const time = clock();
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  const asking = ropia.refresh();
  await time.tickSeconds(20);
  await asking;
  held.restore();
  assert.equal(ropia.status.lastError?.code, 'TIMEOUT');
  assert.equal(ropia.status.gaveUp, false, 'giving up on one request is not giving up');
  const fake = fakeRopia([answers(3)]);
  await time.tickSeconds(60);
  time.restore();
  fake.restore();
  assert.equal(ropia.status.version, 3, 'the next attempt was made and answered');
  ropia.close();
});

test('a listener that throws stops nothing and changes no outcome', async () => {
  const fake = fakeRopia([answers(1)]);
  let second = 0;
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  ropia.on('update', () => { throw new Error('the application has a bug'); });
  ropia.on('update', () => { second += 1; });
  await ropia.refresh();
  fake.restore();
  assert.equal(second, 1, 'the next listener still ran');
  assert.equal(ropia.status.ready, true, 'and the answers were still taken');
  assert.equal(ropia.status.lastError, null, 'an application bug is not a Ropia failure');
  ropia.close();
});

test('nothing about the user travels anywhere but to Ropia', async () => {
  const fake = fakeRopia([answers(1)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', context: { userId: 'alice' }, refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  const asked = request(fake, 0);
  assert.equal(asked.redirect, 'error', 'a redirect would carry these facts to whoever answered');
  assert.equal(asked.credentials, 'omit', 'a device key is not a session and travels with no cookie');
  assert.equal(asked.referrerPolicy, 'no-referrer', 'the address of the page this user is on is not sent to Ropia');
  ropia.close();
});

/** A fake Ropia that sends headers and then never finishes the body. */
function stalledBody(status: number): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = new ReadableStream({
      start(controller) {
        init.signal?.addEventListener(
          'abort',
          () => controller.error(new DOMException('Aborted', 'AbortError')),
          { once: true },
        );
      },
    });
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return () => { globalThis.fetch = real; };
}

// Taking a broken answer would clear a kill switch and say nothing. The whole
// point of taking answers whole is that this cannot happen.
test('a broken answer cannot clear a kill switch that is on', async () => {
  const blocked = { ...answersFor(prod, 1), killSwitches: { ks_payments: true } };
  const fake = fakeRopia([
    { answers: blocked },
    { raw: { ...answersFor(prod, 2), killSwitches: { ks_payments: 'true' } } },
  ]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.isKilled('ks_payments'), true);
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.isKilled('ks_payments'), true, 'still blocked');
  assert.equal(ropia.status.version, 1, 'the broken answers were not taken');
  assert.equal(ropia.status.lastError?.code, 'PROTOCOL');
  ropia.close();
});

// The limit is on the address this page asks from, which signing in does not
// change. Dropping the old user's answers must not drop the wait with them.
test('a wait Ropia asked for survives the user changing', async () => {
  const fake = fakeRopia([{ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 120 }, answers(2)]);
  const hold = holding();
  const time = clock();
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', context: { userId: 'alice' }, refreshOnFocus: false });
  const changed = ropia.setContext({ userId: 'bob' });
  hold.release();
  hold.restore();
  await changed;
  assert.equal(fake.asked.length, 1, 'the limit holds for the next user too');
  assert.equal(ropia.status.lastError?.code, 'RATE_LIMITED');
  await time.tickSeconds(120);
  time.restore();
  fake.restore();
  assert.equal(fake.asked.length, 2, 'and it asks once the wait is up');
  assert.deepEqual(request(fake, 1).body, { context: { userId: 'bob' } });
  ropia.close();
});

// setTimeout counts in a signed 32-bit number of milliseconds. Handed a wait
// past that, it fires almost at once: the instruction to wait a long time
// becomes a page asking over and over, in every open tab.
test('a wait longer than a timer can hold does not become no wait at all', async () => {
  const fake = fakeRopia([{ answers: { ...answersFor(prod, 1), refreshAfterSeconds: 2_147_484 } }]);
  const time = clock();
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(fake.asked.length, 1);
  await time.tickSeconds(2_147_483);
  assert.equal(fake.asked.length, 1, 'nothing asked while the wait is still running');
  // The wait is served in two lengths, so the second needs its own turn of
  // the clock: the first ends partway through this tick and arms the rest.
  await time.tickSeconds(10);
  await time.tickSeconds(1);
  time.restore();
  fake.restore();
  assert.equal(fake.asked.length, 2, 'asked once, when the whole wait is up');
  ropia.close();
});

// A 403 body says whether a signature ran out, which is recoverable, or a key
// was revoked, which is not. Where reading it is what ran out of time, calling
// it a flat 403 stops the page for good over a slow reply.
test('a refusal whose body never arrives is a timeout, not a dead end', async () => {
  const restore = stalledBody(403);
  const time = clock();
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'a.signature', refreshOnFocus: false });
  const asking = ropia.refresh();
  await time.tickSeconds(20);
  await asking;
  restore();
  assert.equal(ropia.status.lastError?.code, 'TIMEOUT');
  assert.equal(ropia.status.gaveUp, false, 'a slow reply is not a page that must change');
  const fake = fakeRopia([answers(5)]);
  await time.tickSeconds(60);
  time.restore();
  fake.restore();
  assert.equal(ropia.status.version, 5, 'and the next attempt recovers');
  ropia.close();
});
