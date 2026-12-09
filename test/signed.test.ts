import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import { allowed, answersFor, clock, fakeRopia, request } from './fake-ropia.ts';

const signed = (version = 1): { answers: ReturnType<typeof answersFor> } =>
  ({ answers: answersFor('env_prod_3f9a1c2b', version, allowed()) });

test('a signed context is what gets sent, and the plain facts are not', async () => {
  const fake = fakeRopia([signed()]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'a.signature', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.deepEqual(request(fake, 0).body, { signedContext: 'a.signature' });
  assert.equal(ropia.isAllowed('pro_reports'), true);
  ropia.close();
});

test('a signature that has run out is fixed by asking the page for a fresh one', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }, signed(2)]);
  let renewals = 0;
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: () => { renewals += 1; return 'fresh.signature'; },
    refreshOnFocus: false,
  });
  await ropia.refresh();
  fake.restore();
  assert.equal(renewals, 1);
  assert.deepEqual(fake.asked.map(a => a.body.signedContext), ['stale.signature', 'fresh.signature']);
  assert.equal(ropia.isAllowed('pro_reports'), true);
  assert.equal(ropia.status.lastError, null);
  ropia.close();
});

test('a signature that was refused is renewed the same way', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_INVALID' }, signed()]);
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'wrong.signature',
    renewContext: async () => Promise.resolve('fresh.signature'),
    refreshOnFocus: false,
  });
  await ropia.refresh();
  fake.restore();
  assert.equal(fake.asked.length, 2);
  assert.equal(ropia.status.ready, true);
  ropia.close();
});

test('a key that wanted a signature and got none is renewed too', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_NOT_SIGNED' }, signed()]);
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    context: { userId: 'u-1' },
    renewContext: () => 'fresh.signature',
    refreshOnFocus: false,
  });
  await ropia.refresh();
  fake.restore();
  assert.deepEqual(request(fake, 0).body, { context: { userId: 'u-1' } });
  assert.deepEqual(request(fake, 1).body, { signedContext: 'fresh.signature' });
  ropia.close();
});

test('without a way to renew, a refused signature is simply reported', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'stale.signature', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.equal(fake.asked.length, 1, 'there is nothing to try differently');
  assert.equal(ropia.status.lastError?.code, 'CONTEXT_SIGNATURE_EXPIRED');
  assert.equal(ropia.status.gaveUp, false, 'the page may yet hand over a fresh one');
  ropia.close();
});

test('a fresh signature that is refused as well is reported, not renewed again', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }]);
  let renewals = 0;
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: () => { renewals += 1; return 'also-stale.signature'; },
    refreshOnFocus: false,
  });
  await ropia.refresh();
  fake.restore();
  assert.equal(renewals, 1, 'one renewal per attempt, whatever comes back');
  assert.equal(fake.asked.length, 2);
  assert.equal(ropia.status.lastError?.code, 'CONTEXT_SIGNATURE_EXPIRED');
  ropia.close();
});

test('renewing that itself fails says so, and keeps what the page holds', async () => {
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }]);
  const ropia = new Ropia({
    answers: answersFor('env_prod_3f9a1c2b', 4),
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: () => { throw new Error('the session ended'); },
    refreshOnFocus: false,
  });
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.status.lastError?.code, 'NO_CONTEXT');
  assert.equal(ropia.status.lastError?.cause instanceof Error, true);
  assert.equal(ropia.status.version, 4);
  assert.equal(ropia.isOn('checkout'), true);
  ropia.close();
});

// Renewal that keeps failing is the loop worth guarding: the page would ask
// its own server for a signature as fast as the SDK asked Ropia.
test('renewal that keeps failing is tried once a turn, and the turns get longer', async () => {
  const time = clock();
  const fake = fakeRopia([{ status: 403, code: 'CONTEXT_SIGNATURE_EXPIRED' }]);
  let renewals = 0;
  const ropia = new Ropia({
    deviceKey: 'rp_device_abc',
    signedContext: 'stale.signature',
    renewContext: () => { renewals += 1; throw new Error('the session ended'); },
    refreshOnFocus: false,
  });
  await ropia.refresh();
  assert.equal(renewals, 1);
  assert.equal(fake.asked.length, 1, 'renewal failed, so nothing was sent a second time');
  await time.tickSeconds(30);
  assert.equal(renewals, 2);
  await time.tickSeconds(30);
  assert.equal(renewals, 2, 'the second wait is twice as long');
  await time.tickSeconds(30);
  assert.equal(renewals, 3);
  await time.tickSeconds(600);
  assert.ok(renewals <= 6, `renewed ${renewals} times in ten minutes`);
  fake.restore();
  time.restore();
  ropia.close();
});

test('setSignedContext sends the new one and keeps nothing of the old', async () => {
  const fake = fakeRopia([signed(1), signed(2)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'first.signature', refreshOnFocus: false });
  await ropia.refresh();
  await ropia.setSignedContext('second.signature');
  fake.restore();
  assert.deepEqual(fake.asked.map(a => a.body.signedContext), ['first.signature', 'second.signature']);
  assert.equal(ropia.status.version, 2);
  ropia.close();
});

test('setContext replaces who the user is, and drops the signature with them', async () => {
  const fake = fakeRopia([signed(1), { answers: answersFor('env_prod_3f9a1c2b', 2) }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'a.signature', refreshOnFocus: false });
  await ropia.refresh();
  await ropia.setContext({ userId: 'u-2', plan: 'Free' });
  fake.restore();
  assert.deepEqual(request(fake, 1).body, { context: { userId: 'u-2', plan: 'Free' } });
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED', 'the new facts are nobody’s word');
  ropia.close();
});

// Signing out must not leave what the last user paid for on screen. The page
// does not go blank either: the answers it holds stay readable, and it is the
// grant alone that goes the moment the person it was given to does.
test('a grant does not outlive the user it was given to', async () => {
  let answer = (): void => {};
  const held = new Promise<void>(resolve => { answer = resolve; });
  const fake = fakeRopia([signed(1)]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', signedContext: 'a.signature', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.isAllowed('pro_reports'), true);
  const real = globalThis.fetch;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    await held;
    return real(...args);
  }) as typeof globalThis.fetch;
  const changing = ropia.setContext({ userId: 'u-2' });
  assert.equal(ropia.isAllowed('pro_reports'), false, 'the grant goes with the user, at once');
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED');
  assert.equal(ropia.isOn('checkout'), true, 'but the page does not go blank meanwhile');
  assert.equal(ropia.status.version, 1);
  answer();
  await changing;
  fake.restore();
  ropia.close();
});
