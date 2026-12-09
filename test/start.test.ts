import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import { allowed, answersFor, fakeRopia, request } from './fake-ropia.ts';

test('a page given its answers is ready at once and asks for nothing', () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 9) }]);
  const ropia = new Ropia({ answers: answersFor('env_prod_3f9a1c2b', 4) });
  fake.restore();
  assert.equal(fake.asked.length, 0, 'nothing was asked for');
  assert.equal(ropia.status.ready, true);
  assert.equal(ropia.status.version, 4);
  assert.equal(ropia.status.environment, 'env_prod_3f9a1c2b');
  assert.equal(ropia.status.generatedAt, '2026-12-01T09:00:00Z');
  assert.equal(ropia.status.lastError, null);
  assert.equal(ropia.status.gaveUp, false);
  assert.equal(ropia.status.closed, false);
  assert.equal(ropia.isOn('checkout'), true);
  ropia.close();
});

test('a device key asks Ropia, sending the facts and the key', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_stg_701eed37') }]);
  const ropia = new Ropia({ baseUrl: 'https://api.example.test/', deviceKey: 'rp_device_abc', context: { userId: 'u-1' }, refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.equal(fake.asked.length, 1);
  assert.equal(request(fake, 0).url, 'https://api.example.test/v1/device/resolve');
  assert.equal(request(fake, 0).authorization, 'Bearer rp_device_abc');
  assert.deepEqual(request(fake, 0).body.context, { userId: 'u-1' });
  assert.equal(ropia.isOn('checkout'), true);
  ropia.close();
});

test('a key with no facts about anybody still asks, and is answered', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_stg_701eed37') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.deepEqual(request(fake, 0).body.context, {});
  assert.equal(ropia.status.ready, true);
  ropia.close();
});

test('without a baseUrl it asks Ropia itself', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  fake.restore();
  assert.equal(request(fake, 0).url, 'https://api.ropia.co/v1/device/resolve');
  ropia.close();
});

test('a page is not ready until the first answers arrive', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  assert.equal(ropia.status.ready, false, 'nothing is held while the first request is in flight');
  assert.equal(ropia.isOn('checkout', true), true, 'the caller own fallback holds the page up');
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.status.ready, true);
  assert.equal(ropia.isOn('checkout'), true);
  ropia.close();
});

// This is the pair the contract is built around: ready at first paint from
// what the server rendered, then current from the device key.
test('answers and a key together are ready at first paint, then replaced', async () => {
  const fresh = answersFor('env_prod_3f9a1c2b', 12, allowed());
  const fake = fakeRopia([{ answers: fresh }]);
  const ropia = new Ropia({
    answers: answersFor('env_prod_3f9a1c2b', 11),
    deviceKey: 'rp_device_abc',
    signedContext: 'a.signature',
    refreshOnFocus: false,
  });
  assert.equal(ropia.status.version, 11, 'ready before anything was asked');
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED');
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.status.version, 12);
  assert.equal(ropia.isAllowed('pro_reports'), true);
  ropia.close();
});

test('new answers tell whoever is listening, and stopping listening stops that', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 5) }, { answers: answersFor('env_prod_3f9a1c2b', 6) }]);
  const seen: number[] = [];
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  const stop = ropia.on('update', event => seen.push(event.version));
  await ropia.refresh();
  stop();
  await ropia.refresh();
  fake.restore();
  assert.deepEqual(seen, [5]);
  assert.equal(ropia.status.version, 6, 'it kept reading, it just stopped telling');
  ropia.close();
});

test('an update says which answers arrived and when they were made', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 5) }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  const seen: { version: number; generatedAt: string }[] = [];
  ropia.on('update', event => seen.push(event));
  await ropia.refresh();
  fake.restore();
  assert.deepEqual(seen, [{ version: 5, generatedAt: '2026-12-01T09:00:00Z' }]);
  ropia.close();
});

test('two refreshes at once are one request', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await Promise.all([ropia.refresh(), ropia.refresh(), ropia.refresh()]);
  fake.restore();
  assert.equal(fake.asked.length, 1);
  ropia.close();
});

test('with no device key it says so rather than asking', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ answers: answersFor('env_prod_3f9a1c2b') });
  await ropia.refresh();
  fake.restore();
  assert.equal(fake.asked.length, 0);
  assert.equal(ropia.status.lastError?.code, 'NO_DEVICE_KEY');
  assert.equal(ropia.status.gaveUp, true, 'asking again cannot help');
  assert.equal(ropia.isOn('checkout'), true, 'the answers it was given still read');
  ropia.close();
});

test('close stops it asking, keeps what it holds, and is safe to repeat', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 3) }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  ropia.close();
  ropia.close();
  await ropia.refresh();
  fake.restore();
  assert.equal(fake.asked.length, 1, 'a closed page asks for nothing more');
  assert.equal(ropia.status.closed, true);
  assert.equal(ropia.isOn('checkout'), true);
  assert.equal(ropia.status.version, 3);
});
