import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import { allowed, answersFor } from './fake-ropia.ts';

/** A page holding one of everything, with nothing in flight. */
function held(entitlements = allowed()): Ropia {
  const answers = answersFor('env_prod_3f9a1c2b', 7, entitlements);
  return new Ropia({
    answers: {
      ...answers,
      flags: {
        checkout: { value: true, reason: 'ELIGIBLE', ruleId: null, variantId: null },
        'new-basket': { value: false, reason: 'NOT_ELIGIBLE', ruleId: 'rule_01', variantId: null },
        banner: { value: true, reason: 'EXPERIMENT', ruleId: 'rule_02', variantId: 'variant_b' },
      },
      configs: {
        theme: { value: 'dark', reason: 'ENVIRONMENT_DEFAULT' },
        'max-items': { value: 25, reason: 'RULE_MATCH' },
        limits: { value: { perDay: 10 }, reason: 'ENVIRONMENT_DEFAULT' },
      },
      killSwitches: { ks_payments: true, ks_search: false },
    },
  });
}

test('isOn answers what was decided, and isOnDetail says why', () => {
  const ropia = held();
  assert.equal(ropia.isOn('checkout'), true);
  assert.equal(ropia.isOn('new-basket'), false);
  assert.deepEqual(ropia.isOnDetail('new-basket'), { value: false, reason: 'NOT_ELIGIBLE', ruleId: 'rule_01', variantId: null });
  ropia.close();
});

test('a flag behind an experiment carries which variant the user got', () => {
  const ropia = held();
  assert.equal(ropia.isOnDetail('banner').variantId, 'variant_b');
  assert.equal(ropia.isOnDetail('banner').reason, 'EXPERIMENT');
  ropia.close();
});

test('a flag the answers do not carry is the caller own fallback, both ways', () => {
  const ropia = held();
  assert.equal(ropia.isOn('admin-tools'), false, 'off unless the caller says otherwise');
  assert.equal(ropia.isOn('admin-tools', true), true);
  assert.equal(ropia.isOnDetail('admin-tools', true).value, true);
  assert.equal(ropia.isOnDetail('admin-tools', true).reason, 'NOT_FOUND');
  ropia.close();
});

test('config reads the value, and configDetail says why, of any type', () => {
  const ropia = held();
  assert.equal(ropia.config('theme', 'light'), 'dark');
  assert.equal(ropia.config('max-items', 0), 25);
  assert.deepEqual(ropia.config('limits', { perDay: 0 }), { perDay: 10 });
  assert.equal(ropia.configDetail('max-items', 0).reason, 'RULE_MATCH');
  ropia.close();
});

test('a config the answers do not carry is the caller own fallback, whatever its type', () => {
  const ropia = held();
  assert.equal(ropia.config('database-url', 'mine'), 'mine');
  assert.deepEqual(ropia.config('shape', { a: 1 }), { a: 1 });
  assert.equal(ropia.config('nothing', null), null);
  assert.equal(ropia.configDetail('database-url', 'mine').reason, 'NOT_FOUND');
  ropia.close();
});

test('a config whose value is false or zero is still the value, not the fallback', () => {
  const answers = answersFor('env_prod_3f9a1c2b');
  const ropia = new Ropia({
    answers: {
      ...answers,
      configs: { off: { value: false, reason: 'ENVIRONMENT_DEFAULT' }, none: { value: 0, reason: 'ENVIRONMENT_DEFAULT' } },
    },
  });
  assert.equal(ropia.config('off', true), false);
  assert.equal(ropia.config('none', 99), 0);
  ropia.close();
});

test('isKilled is true only where the guarded path is blocked', () => {
  const ropia = held();
  assert.equal(ropia.isKilled('ks_payments'), true);
  assert.equal(ropia.isKilled('ks_search'), false);
  assert.equal(ropia.isKilled('ks_never_made'), false, 'a switch nobody made blocks nothing');
  ropia.close();
});

test('isAllowed answers a signed page, and isAllowedDetail says why', () => {
  const ropia = held();
  assert.equal(ropia.isAllowed('pro_reports'), true);
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'PLAN_ACCESS');
  assert.equal(ropia.isAllowed('sso'), false, 'an entitlement not sent is not held');
  assert.equal(ropia.isAllowedDetail('sso').reason, 'NOT_FOUND');
  ropia.close();
});

test('an unsigned page is told nobody proved who this user is', () => {
  const ropia = held(null);
  assert.equal(ropia.isAllowed('pro_reports'), false);
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'CONTEXT_NOT_SIGNED');
  assert.equal(ropia.isAllowedDetail('anything').reason, 'CONTEXT_NOT_SIGNED');
  ropia.close();
});

test('an unsigned page still reads flags, configs, kill switches and maintenance', () => {
  const ropia = held(null);
  assert.equal(ropia.isOn('checkout'), true);
  assert.equal(ropia.config('theme', 'light'), 'dark');
  assert.equal(ropia.isKilled('ks_payments'), true);
  assert.equal(ropia.maintenance().refuseRequests, false);
  assert.equal(ropia.status.ready, true);
  ropia.close();
});

test('maintenance mode says to stop and what to tell callers', () => {
  const answers = answersFor('env_prod_3f9a1c2b');
  const ropia = new Ropia({
    answers: {
      ...answers,
      maintenance: { refuseRequests: true, message: 'We are back at 10am.', httpResponse: '503 Service Unavailable', retryAfterSeconds: 600 },
    },
  });
  assert.deepEqual(ropia.maintenance(), {
    refuseRequests: true,
    message: 'We are back at 10am.',
    httpResponse: '503 Service Unavailable',
    retryAfterSeconds: 600,
  });
  ropia.close();
});

test('a page holding nothing answers every read with the caller own fallback', () => {
  const ropia = new Ropia({});
  assert.equal(ropia.status.ready, false);
  assert.equal(ropia.isOn('checkout'), false);
  assert.equal(ropia.isOn('checkout', true), true);
  assert.equal(ropia.config('theme', 'light'), 'light');
  assert.equal(ropia.isAllowed('pro_reports'), false);
  assert.equal(ropia.isAllowedDetail('pro_reports').reason, 'NOT_FOUND');
  assert.equal(ropia.isKilled('ks_payments'), false);
  assert.equal(ropia.maintenance().refuseRequests, false);
  ropia.close();
});

test('a detail handed to one caller cannot be changed under the next', () => {
  const ropia = held();
  const first = ropia.isOnDetail('banner');
  first.variantId = 'variant_a';
  assert.equal(ropia.isOnDetail('banner').variantId, 'variant_b');
  ropia.close();
});

test('a config value cannot be changed under the next caller', () => {
  const ropia = held();
  const limits = ropia.config<{ perDay: number }>('limits', { perDay: 0 });
  // @ts-expect-error a config value is handed out frozen all the way down
  assert.throws(() => { limits.perDay = 99; });
  assert.equal(ropia.config<{ perDay: number }>('limits', { perDay: 0 }).perDay, 10);
  ropia.close();
});
