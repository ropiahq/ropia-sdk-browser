import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia, RopiaError } from '../src/index.ts';
import { answersFor } from './fake-ropia.ts';

/** The least a set of answers can be and still be read. */
const least = { environment: 'env_prod_3f9a1c2b', version: 1 };

function read(answers: unknown): Ropia {
  return new Ropia({ answers });
}

test('what is not a set of answers at all is refused', () => {
  for (const raw of ['answers', 42, true, []]) {
    assert.throws(() => read(raw), (e: unknown) => e instanceof RopiaError && e.code === 'PROTOCOL', String(raw));
  }
});

test('no answers at all is not a failure: the page simply holds none yet', () => {
  for (const raw of [null, undefined]) {
    const ropia = read(raw);
    assert.equal(ropia.status.ready, false, String(raw));
    assert.equal(ropia.status.lastError, null);
    ropia.close();
  }
});

test('answers naming no environment or version are refused', () => {
  assert.throws(() => read({ version: 1 }), (e: unknown) => e instanceof RopiaError && e.code === 'PROTOCOL');
  assert.throws(() => read({ environment: 'env_prod_3f9a1c2b' }), (e: unknown) => e instanceof RopiaError);
  assert.throws(() => read({ environment: 1, version: 1 }), (e: unknown) => e instanceof RopiaError);
  assert.throws(() => read({ ...least, version: '1' }), (e: unknown) => e instanceof RopiaError);
});

// A page one field behind a new Ropia should keep working, not go blank.
test('a field that is missing is read as its quiet value, not refused', () => {
  const ropia = read(least);
  assert.equal(ropia.status.ready, true);
  assert.equal(ropia.isOn('checkout'), false);
  assert.equal(ropia.config('theme', 'light'), 'light');
  assert.equal(ropia.isKilled('ks_payments'), false);
  assert.equal(ropia.maintenance().refuseRequests, false);
  assert.equal(ropia.status.generatedAt, '');
  ropia.close();
});

test('a field of the wrong type is read as its quiet value', () => {
  const ropia = read({
    ...least,
    flags: { checkout: { value: 'yes', reason: 7, ruleId: 3, variantId: {} } },
    generatedAt: 99,
  });
  assert.deepEqual(ropia.isOnDetail('checkout'), { value: false, reason: 'NOT_FOUND', ruleId: null, variantId: null });
  assert.equal(ropia.status.generatedAt, '');
  ropia.close();
});

test('entitlements absent and entitlements empty are not the same thing', () => {
  const absent = read({ ...least, entitlements: null });
  assert.equal(absent.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED');
  const empty = read({ ...least, entitlements: {} });
  assert.equal(empty.isAllowedDetail('pro_reports').reason, 'NOT_FOUND');
  absent.close();
  empty.close();
});

test('entitlements left out altogether read as absent, the safe way round', () => {
  const ropia = read(least);
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED');
  ropia.close();
});

test('a kill switch is blocked only where Ropia said true', () => {
  const ropia = read({ ...least, killSwitches: { a: true, b: false } });
  assert.equal(ropia.isKilled('a'), true);
  assert.equal(ropia.isKilled('b'), false);
  ropia.close();
});

// Read as a quiet value, `'true'` becomes false, and a kill switch that is
// false says carry on serving. A decision that would fail open is not one to
// guess at, so it is refused and the page keeps what it already holds.
test('a kill switch that is neither true nor false is refused', () => {
  for (const blocked of ['true', 1, null]) {
    assert.throws(
      () => read({ ...least, killSwitches: { payments: blocked } }),
      (e: unknown) => e instanceof RopiaError && e.code === 'PROTOCOL',
      String(blocked),
    );
  }
  assert.throws(
    () => read({ ...least, maintenance: { refuseRequests: 'yes' } }),
    (e: unknown) => e instanceof RopiaError && e.code === 'PROTOCOL',
  );
});

// Absent is NOT_FOUND and the caller's own value is used. Present and
// undefined is neither, and handing it over would read as undefined, which
// no caller asked for and the readme promises never happens.
test('a config whose value is undefined is refused', () => {
  assert.throws(
    () => read({ ...least, configs: { theme: { value: undefined, reason: 'ENVIRONMENT_DEFAULT' } } }),
    (e: unknown) => e instanceof RopiaError && e.code === 'PROTOCOL',
  );
});

// Ropia names the interval so it can change without an SDK release, so what
// it says is taken as said. The floor is the one bound kept: it stops a
// mistake at Ropia's end turning every open page into a flood. There is no
// ceiling, because shortening an interval Ropia chose is the same mistake in
// the other direction. Anything unreadable falls back; nothing becomes NaN.
test('how often to ask again is taken as Ropia said, above a floor', () => {
  for (const sent of [1, 0, -10, 30, 7200, 'soon', NaN] as const) {
    const ropia = read({ ...least, refreshAfterSeconds: sent });
    assert.equal(ropia.status.ready, true, String(sent));
    ropia.close();
  }
});

test('a config value of any shape survives being read', () => {
  const ropia = read({
    ...least,
    configs: {
      text: { value: 'dark', reason: 'ENVIRONMENT_DEFAULT' },
      number: { value: 2.5, reason: 'ENVIRONMENT_DEFAULT' },
      no: { value: false, reason: 'ENVIRONMENT_DEFAULT' },
      list: { value: [1, 2, 3], reason: 'ENVIRONMENT_DEFAULT' },
      nested: { value: { a: { b: 'c' } }, reason: 'ENVIRONMENT_DEFAULT' },
      nothing: { value: null, reason: 'ENVIRONMENT_DEFAULT' },
    },
  });
  assert.equal(ropia.config('text', ''), 'dark');
  assert.equal(ropia.config('number', 0), 2.5);
  assert.equal(ropia.config('no', true), false);
  assert.deepEqual(ropia.config('list', []), [1, 2, 3]);
  assert.deepEqual(ropia.config('nested', {}), { a: { b: 'c' } });
  assert.equal(ropia.config('nothing', 'x'), null);
  ropia.close();
});

test('a nested config value is frozen all the way down', () => {
  const ropia = read({ ...least, configs: { nested: { value: { a: { b: ['c'] } }, reason: 'ENVIRONMENT_DEFAULT' } } });
  const value = ropia.config<{ a: { b: string[] } }>('nested', { a: { b: [] } });
  // Readonly in the types as well as frozen at runtime, so a caller is told
  // by the compiler rather than by a TypeError in somebody's browser.
  // @ts-expect-error a config value is handed out frozen all the way down
  assert.throws(() => { value.a.b.push('d'); });
  assert.deepEqual(ropia.config<{ a: { b: string[] } }>('nested', { a: { b: [] } }), { a: { b: ['c'] } });
  ropia.close();
});

// A key called __proto__ or constructor is a key, not a way into the page.
test('a key that shadows Object.prototype is read as a key and nothing more', () => {
  const ropia = read({
    ...least,
    flags: { __proto__: { value: true, reason: 'ELIGIBLE' }, constructor: { value: true, reason: 'ELIGIBLE' } },
    killSwitches: { __proto__: true },
  });
  assert.equal(({} as Record<string, unknown>)['value'], undefined, 'nothing leaked onto every object');
  assert.equal(ropia.isOn('toString'), false, 'an inherited name is not an answer');
  assert.equal(ropia.isOnDetail('toString').reason, 'NOT_FOUND');
  assert.equal(ropia.isKilled('hasOwnProperty'), false);
  assert.equal(ropia.config('toString', 'mine'), 'mine');
  assert.equal(ropia.isAllowed('toString'), false);
  ropia.close();
});

// status is a fresh answer to "how is it going", not a handle on the page.
test('changing what status said changes nothing the page holds', () => {
  const ropia = new Ropia({ answers: answersFor('env_prod_3f9a1c2b', 2) });
  const first = ropia.status;
  first.version = 99;
  assert.equal(ropia.status.version, 2);
  assert.notEqual(ropia.status, first);
  ropia.close();
});
