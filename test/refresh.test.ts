import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import { maxBackoffSeconds, nextDelaySeconds } from '../src/refresh.ts';
import { answersFor, clock, fakeRopia, tab } from './fake-ropia.ts';

test('while it is being answered it waits exactly as long as Ropia said', () => {
  assert.equal(nextDelaySeconds(30, 0), 30);
  assert.equal(nextDelaySeconds(5, 0), 5);
});

test('each failure in a row doubles the wait, up to five minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => nextDelaySeconds(30, n)), [30, 60, 120, 240, 300, 300]);
  assert.equal(nextDelaySeconds(30, 50), maxBackoffSeconds);
});

test('a Retry-After Ropia sent wins over the doubling, and is never nothing', () => {
  assert.equal(nextDelaySeconds(30, 1, 90), 90);
  assert.equal(nextDelaySeconds(30, 4, 10), 10, 'Ropia knows when its limit runs out');
  assert.equal(nextDelaySeconds(30, 1, 0), 1);
});

test('a page asks again on the interval Ropia gave it', async () => {
  const time = clock();
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(fake.asked.length, 1);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 2);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 3);
  ropia.close();
  await time.tickSeconds(300);
  assert.equal(fake.asked.length, 3, 'a closed page asks for nothing more');
  fake.restore();
  time.restore();
});

test('a page rendered with answers waits its turn before asking at all', async () => {
  const time = clock();
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 2) }]);
  const ropia = new Ropia({ answers: answersFor('env_prod_3f9a1c2b', 1), deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await time.tickSeconds(29);
  assert.equal(fake.asked.length, 0, 'what the server rendered is still current');
  await time.tickSeconds(1);
  assert.equal(fake.asked.length, 1);
  assert.equal(ropia.status.version, 2);
  ropia.close();
  fake.restore();
  time.restore();
});

test('too many requests backs off instead of asking every thirty seconds', async () => {
  const time = clock();
  const fake = fakeRopia([{ status: 429, code: 'RATE_LIMITED' }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(fake.asked.length, 1);
  assert.equal(ropia.status.gaveUp, false, 'being refused for now is worth trying again');
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 2);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 2, 'the second wait is twice as long');
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 3);
  await time.tickSeconds(120);
  assert.equal(fake.asked.length, 4);
  fake.restore();
  time.restore();
  ropia.close();
});

test('a Retry-After is waited out, not guessed at', async () => {
  const time = clock();
  const fake = fakeRopia([{ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 120 }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.status.lastError?.retryAfterSeconds, 120);
  await time.tickSeconds(119);
  assert.equal(fake.asked.length, 1);
  await time.tickSeconds(1);
  assert.equal(fake.asked.length, 2);
  fake.restore();
  time.restore();
  ropia.close();
});

test('an answer after a run of failures puts the wait back to normal', async () => {
  const time = clock();
  const fake = fakeRopia([
    { status: 429, code: 'RATE_LIMITED' },
    { status: 429, code: 'RATE_LIMITED' },
    { answers: answersFor('env_prod_3f9a1c2b') },
  ]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  await time.tickSeconds(30);
  await time.tickSeconds(60);
  assert.equal(fake.asked.length, 3);
  assert.equal(ropia.status.ready, true);
  assert.equal(ropia.status.lastError, null);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 4, 'back to the interval Ropia gave it');
  fake.restore();
  time.restore();
  ropia.close();
});

test('Ropia being unreachable backs off too, and the page keeps what it holds', async () => {
  const time = clock();
  const fake = fakeRopia([{ unreachable: true }]);
  const ropia = new Ropia({ answers: answersFor('env_prod_3f9a1c2b', 4), deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  assert.equal(ropia.status.lastError?.code, 'NETWORK');
  assert.equal(ropia.status.gaveUp, false);
  assert.equal(ropia.status.version, 4, 'an outage does not blank the page');
  assert.equal(ropia.isOn('checkout'), true);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 2);
  await time.tickSeconds(30);
  assert.equal(fake.asked.length, 2);
  fake.restore();
  time.restore();
  ropia.close();
});

// A tab left in the background has its timers slowed right down, so coming
// back is the moment a stale answer is most likely and most visible.
test('looking at the tab again asks straight away', async () => {
  const page = tab();
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b', 1) }, { answers: answersFor('env_prod_3f9a1c2b', 2) }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc' });
  await ropia.refresh();
  assert.equal(fake.asked.length, 1);
  page.hide();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(fake.asked.length, 1, 'a tab nobody is looking at asks for nothing');
  page.show();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(fake.asked.length, 2);
  assert.equal(ropia.status.version, 2);
  ropia.close();
  page.show();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(fake.asked.length, 2, 'a closed page stops watching the tab');
  fake.restore();
  page.restore();
});

test('a page that asked not to watch the tab does not', async () => {
  const page = tab();
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc', refreshOnFocus: false });
  await ropia.refresh();
  page.hide();
  page.show();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(fake.asked.length, 1);
  ropia.close();
  fake.restore();
  page.restore();
});

test('where there is no tab to watch, nothing breaks', async () => {
  const fake = fakeRopia([{ answers: answersFor('env_prod_3f9a1c2b') }]);
  const ropia = new Ropia({ deviceKey: 'rp_device_abc' });
  await ropia.refresh();
  fake.restore();
  assert.equal(ropia.status.ready, true);
  ropia.close();
});
