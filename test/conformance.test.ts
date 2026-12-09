import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { Ropia } from '../src/index.ts';
import type { DeviceAnswers } from '../src/index.ts';

const suite = resolve(import.meta.dirname, '../conformance/v1/device');

interface AnswersCase {
  name: string;
  call: string;
  expect: DeviceAnswers;
}

const files = readdirSync(suite).filter(name => name.startsWith('answers'));

function cases(file: string): AnswersCase[] {
  const body = JSON.parse(readFileSync(resolve(suite, file), 'utf8')) as { cases: AnswersCase[] };
  return body.cases;
}

test('the suite this SDK holds is the one Ropia publishes', () => {
  assert.ok(files.length >= 2, `found ${files.length} answers files`);
  assert.ok(readdirSync(suite).includes('signed-contexts.json'), 'the signed context cases are here too');
  for (const file of files) assert.ok(cases(file).length > 0, file);
});

// The suite pins what Ropia answers a device. This SDK's whole job is to read
// that, so every case is read back through the public surface, on its own.
for (const file of files) {
  for (const c of cases(file)) {
    test(`${file}: ${c.name}`, () => {
      assert.equal(c.call, 'deviceAnswers');
      const ropia = new Ropia({ answers: c.expect });

      for (const [key, want] of Object.entries(c.expect.flags)) {
        assert.equal(ropia.isOn(key), want.value, key);
        assert.deepEqual(ropia.isOnDetail(key), want, key);
      }
      for (const [key, want] of Object.entries(c.expect.configs)) {
        assert.deepEqual(ropia.config(key, null), want.value, key);
        assert.equal(ropia.configDetail(key, null).reason, want.reason, key);
      }
      for (const [key, want] of Object.entries(c.expect.killSwitches)) {
        assert.equal(ropia.isKilled(key), want, key);
      }
      assert.deepEqual(ropia.maintenance(), c.expect.maintenance);
      assert.equal(ropia.status.version, c.expect.version);
      assert.equal(ropia.status.environment, c.expect.environment);
      assert.equal(ropia.status.generatedAt, c.expect.generatedAt);
      assert.equal(ropia.status.ready, true);
      ropia.close();
    });

    test(`${file}: ${c.name}, and what the user may use`, () => {
      const ropia = new Ropia({ answers: c.expect });
      if (c.expect.entitlements === null) {
        // Nobody proved who this user is, so nothing is claimed about them.
        assert.equal(ropia.isAllowed('advanced_analytics'), false);
        assert.equal(ropia.isAllowedDetail('advanced_analytics').reason, 'CONTEXT_NOT_SIGNED');
      } else {
        for (const [key, want] of Object.entries(c.expect.entitlements)) {
          assert.equal(ropia.isAllowed(key), want.value, key);
          assert.deepEqual(ropia.isAllowedDetail(key), want, key);
        }
      }
      ropia.close();
    });

    test(`${file}: ${c.name}, and what was never opened to a device`, () => {
      const ropia = new Ropia({ answers: c.expect });
      // A key whose switch for apps on users' devices is off was never sent,
      // so it looks exactly like one that does not exist: NOT_FOUND.
      assert.equal(ropia.isOn('admin-tools'), false);
      assert.equal(ropia.isOn('admin-tools', true), true);
      assert.equal(ropia.isOnDetail('admin-tools').reason, 'NOT_FOUND');
      assert.equal(ropia.config('database-url', 'mine'), 'mine');
      assert.equal(ropia.configDetail('database-url', 'mine').reason, 'NOT_FOUND');
      assert.equal(ropia.isAllowed('sso'), false);
      assert.equal(ropia.isKilled('ks_search'), false);
      ropia.close();
    });
  }
}
