import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia, RopiaError } from '../src/index.ts';
import { answersFor, clock, fakeRopia } from './fake-ropia.ts';

async function after(reply: Parameters<typeof fakeRopia>[0][number]): Promise<Ropia> {
  const fake = fakeRopia([reply]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  return ropia;
}

// Asking again cannot help until the key or the page changes, so it stops.
test('a key that is no good stops it asking, and says which way', async () => {
  for (const code of ['DEVICE_KEY_INVALID', 'DEVICE_KEY_REVOKED']) {
    const ropia = await after({ status: 401, code });
    assert.equal(ropia.status.gaveUp, true, code);
    assert.equal(ropia.status.lastError?.code, code);
    assert.equal(ropia.status.lastError?.status, 401);
    assert.equal(ropia.status.ready, false);
    ropia.close();
  }
});

test('an address the key does not list stops it asking', async () => {
  const ropia = await after({ status: 403, code: 'ORIGIN_NOT_ALLOWED' });
  assert.equal(ropia.status.gaveUp, true);
  assert.equal(ropia.status.lastError?.code, 'ORIGIN_NOT_ALLOWED');
  ropia.close();
});

test('an archived environment and a request Ropia could not read both stop it', async () => {
  for (const reply of [{ status: 403, code: 'ENVIRONMENT_ARCHIVED' }, { status: 422, code: 'VALIDATION_FAILED' }]) {
    const ropia = await after(reply);
    assert.equal(ropia.status.gaveUp, true, reply.code);
    ropia.close();
  }
});

test('nothing published yet is worth waiting for, so it keeps asking', async () => {
  const ropia = await after({ status: 503, code: 'RULESET_UNAVAILABLE' });
  assert.equal(ropia.status.gaveUp, false);
  assert.equal(ropia.status.lastError?.code, 'RULESET_UNAVAILABLE');
  ropia.close();
});

test('a trial that ended and a bad hour at Ropia are both worth asking again', async () => {
  for (const reply of [{ status: 402, code: 'TRIAL_ENDED' }, { status: 500, code: 'INTERNAL' }]) {
    const ropia = await after(reply);
    assert.equal(ropia.status.gaveUp, false, reply.code);
    ropia.close();
  }
});

test('a refusal Ropia sent no readable body with still says what happened', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('<html>gateway</html>', { status: 502 })) as typeof globalThis.fetch;
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  globalThis.fetch = real;
  assert.equal(ropia.status.lastError?.code, 'HTTP_502');
  assert.equal(ropia.status.lastError?.status, 502);
  assert.equal(ropia.status.gaveUp, false);
  ropia.close();
});

test('answers Ropia sent that cannot be read are a protocol failure, not a crash', async () => {
  const ropia = await after({ raw: { nothing: 'useful' } });
  assert.equal(ropia.status.lastError?.code, 'PROTOCOL');
  assert.equal(ropia.status.ready, false);
  ropia.close();
});

test('a reply that is not JSON at all is a protocol failure', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response('not json', { status: 200 })) as typeof globalThis.fetch;
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  globalThis.fetch = real;
  assert.equal(ropia.status.lastError?.code, 'PROTOCOL');
  ropia.close();
});

// A production page wired to a staging key is the mistake that happens.
test('answers for another environment are not applied and are not asked for again', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 9) }]);
  const ropia = new Ropia({ answers: answersFor('env_stg_701eed37', 3), deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.status.version, 3, 'the page keeps the answers it was rendered with');
  assert.equal(ropia.status.gaveUp, true);
  const mismatch = ropia.status.lastError;
  assert.ok(mismatch, 'a staging key on a production page should have failed');
  assert.equal(mismatch.code, 'ENVIRONMENT_MISMATCH');
  assert.match(mismatch.message, /env_stg_701eed37/, 'it names the environment the page holds');
  assert.match(mismatch.message, /env_prod_3f9a1c2b/, 'and the one the key answers for');
  ropia.close();
});

test('a page that gave up stops its timer as well as its asking', async () => {
  const time = clock();
  const fake = fakeRopia([{ status: 401, code: 'DEVICE_KEY_REVOKED' }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_gone', refreshOnFocus: false });
  await ropia.refresh();
  await time.tickSeconds(3600);
  assert.equal(fake.asked.length, 1);
  fake.restore();
  time.restore();
  ropia.close();
});

test('a failure reaches whoever is listening, and stopping listening stops that', async () => {
  const fake = fakeRopia([{ status: 500, code: 'INTERNAL' }]);
  const seen: RopiaError[] = [];
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  const stop = ropia.on('error', error => seen.push(error));
  await ropia.refresh();
  stop();
  await ropia.refresh();
  fake.restore();
  assert.equal(seen.length, 1);
  const first = seen[0];
  assert.ok(first, 'the listener should have been told once');
  assert.equal(first.code, 'INTERNAL');
  assert.ok(first instanceof RopiaError);
  ropia.close();
});

test('reading a flag never throws, whatever went wrong', async () => {
  const ropia = await after({ status: 401, code: 'DEVICE_KEY_REVOKED' });
  assert.doesNotThrow(() => {
    ropia.isOn('checkout');
    ropia.isOnDetail('checkout');
    ropia.config('theme', 'light');
    ropia.configDetail('theme', 'light');
    ropia.isAllowed('pro_reports');
    ropia.isAllowedDetail('pro_reports');
    ropia.isKilled('ks_payments');
    ropia.maintenance();
    void ropia.status;
  });
  ropia.close();
});

test('answers that arrive clear the failure before them', async () => {
  const fake = fakeRopia([{ status: 500, code: 'INTERNAL' }, { answers: answersFor('env_prod_3f9a1c2b') }]);
  const time = clock();
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.status.lastError?.code, 'INTERNAL');
  // Asking on purpose does not get round the wait a refusal started: the way
  // in does not change the answer, or a service that said no would be asked
  // again by whichever caller happened to try next.
  await ropia.refresh();
  assert.equal(fake.asked.length, 1, 'refresh does not bypass the wait');
  await time.tickSeconds(30);
  time.restore();
  fake.restore();
  assert.equal(ropia.status.lastError, null);
  assert.equal(ropia.status.ready, true);
  ropia.close();
});
