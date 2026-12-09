import { RopiaError } from './errors.ts';
import { noMaintenance } from './read.ts';
import type { DeviceAnswers, Maintenance, Result } from './types.ts';

/** The shortest interval this SDK will ask on, whatever it is told. */
const leastSeconds = 5;

/**
 * Freezes a value and everything under it, so a config value handed to one
 * caller cannot be changed under the next.
 *
 * Every object is visited even when its parent was already frozen, because a
 * frozen object says nothing about what hangs off it: a page can hand over
 * `Object.freeze({limits: {max: 1}})` and `limits` is still writable. The set
 * is what stops a value that points back at itself going round forever.
 */
function freeze<T>(value: T, seen: Set<object>): T {
  if (!value || typeof value !== 'object') return value;
  const object = value as object;
  if (seen.has(object)) return value;
  seen.add(object);
  Object.freeze(object);
  for (const inner of Object.values(object)) freeze(inner, seen);
  return value;
}

/**
 * A set of answers has no prototype, so a key nobody published, such as
 * toString or constructor, is NOT_FOUND rather than whatever Object.prototype
 * happens to carry. It also makes __proto__ an ordinary key.
 */
function empty<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

function unreadable(what: string): RopiaError {
  return new RopiaError('PROTOCOL', `These device answers are not readable: ${what}.`);
}

/** A collection is a plain object or it is absent. Anything else is broken. */
function entriesOf(raw: unknown, named: string): [string, unknown][] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) throw unreadable(`${named} is not a set of keys`);
  return Object.entries(raw as Record<string, unknown>);
}

function results(raw: unknown, named: string): Record<string, Result> {
  const out = empty<Result>();
  for (const [key, entry] of entriesOf(raw, named)) {
    if (!entry || typeof entry !== 'object') throw unreadable(`${named}.${key} is not an answer`);
    const value = entry as Partial<Result>;
    out[key] = {
      value: value.value === true,
      reason: typeof value.reason === 'string' ? value.reason : 'NOT_FOUND',
      ruleId: typeof value.ruleId === 'string' ? value.ruleId : null,
      variantId: typeof value.variantId === 'string' ? value.variantId : null,
    };
  }
  return out;
}

function maintenanceOf(raw: unknown): Maintenance {
  if (raw === undefined || raw === null) return noMaintenance;
  if (typeof raw !== 'object') throw unreadable('maintenance is not an answer');
  const m = raw as Partial<Maintenance>;
  // Coerced, anything but a boolean tells a page in maintenance to keep answering.
  if (m.refuseRequests !== undefined && typeof m.refuseRequests !== 'boolean') {
    throw unreadable('maintenance does not say true or false');
  }
  return {
    refuseRequests: m.refuseRequests === true,
    message: typeof m.message === 'string' ? m.message : '',
    httpResponse: typeof m.httpResponse === 'string' ? m.httpResponse : '',
    retryAfterSeconds:
      typeof m.retryAfterSeconds === 'number' && Number.isFinite(m.retryAfterSeconds) ? m.retryAfterSeconds : 0,
  };
}

/**
 * Reads a set of device answers, from this page or from Ropia, into the shape
 * the rest of the SDK works on.
 *
 * A field this version has not heard of is ignored, so a page one release
 * behind Ropia keeps working. A field of the shape it does know, broken, is
 * refused: answers are taken whole or not at all, and half a set replacing a
 * good one would clear a kill switch without anybody being told.
 *
 * @throws RopiaError PROTOCOL, for anything that cannot be read.
 */
export function readAnswers(raw: unknown): DeviceAnswers {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new RopiaError('PROTOCOL', 'These are not Ropia device answers.');
  }
  const body = raw as Record<string, unknown>;
  if (typeof body.environment !== 'string' || body.environment === '') throw unreadable('they name no environment');
  if (typeof body.version !== 'number' || !Number.isFinite(body.version)) throw unreadable('they name no version');

  const configs = empty<{ value: unknown; reason: string }>();
  const seen = new Set<object>();
  for (const [key, entry] of entriesOf(body.configs, 'configs')) {
    if (!entry || typeof entry !== 'object') throw unreadable(`configs.${key} is not an answer`);
    const config = entry as { value?: unknown; reason?: unknown };
    // Present and null, false or 0 are all real config values. Absent is not:
    // handing it over would read as undefined, which no caller asked for.
    if (!('value' in config) || config.value === undefined) throw unreadable(`configs.${key} has no value`);
    configs[key] = {
      value: freeze(config.value, seen),
      reason: typeof config.reason === 'string' ? config.reason : 'NOT_FOUND',
    };
  }

  const killSwitches = empty<boolean>();
  for (const [key, blocked] of entriesOf(body.killSwitches, 'killSwitches')) {
    // Narrowed with `=== true`, the string `'true'` reads false, and a kill
    // switch that is false tells the page to carry on serving.
    if (typeof blocked !== 'boolean') throw unreadable(`killSwitches.${key} is not true or false`);
    killSwitches[key] = blocked;
  }

  // No ceiling: Ropia uses this to hold down what a thousand open tabs cost.
  // Unreadable falls back rather than refusing, so one bad figure is survivable.
  const named = body.refreshAfterSeconds;
  const sensible = typeof named === 'number' && Number.isFinite(named) && named > 0;
  const seconds = sensible ? Math.max(leastSeconds, named) : 30;

  return freeze(
    {
      configs,
      entitlements:
        body.entitlements === null || body.entitlements === undefined
          ? null
          : results(body.entitlements, 'entitlements'),
      environment: body.environment,
      flags: results(body.flags, 'flags'),
      generatedAt: typeof body.generatedAt === 'string' ? body.generatedAt : '',
      killSwitches,
      maintenance: maintenanceOf(body.maintenance),
      refreshAfterSeconds: seconds,
      version: body.version,
    },
    seen,
  );
}
