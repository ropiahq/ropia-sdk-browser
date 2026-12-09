import type { ConfigResult, DeviceAnswers, Frozen, Maintenance, Reason, Result } from './types.ts';

/** Nothing is being refused while no maintenance mode is on. */
export const noMaintenance: Maintenance = Object.freeze({
  refuseRequests: false,
  message: '',
  httpResponse: '',
  retryAfterSeconds: 0,
});

function unknown(value: boolean, reason: string): Result {
  return { value, reason, ruleId: null, variantId: null };
}

/**
 * Reads one flag. A key the answers do not carry is NOT_FOUND, which is also
 * what a key whose switch for apps on users' devices is off looks like from
 * here: it was never sent.
 */
export function flagOf(answers: DeviceAnswers | null, key: string, whenUnknown: boolean): Result {
  const found = answers?.flags[key];
  return found ? { ...found } : unknown(whenUnknown, 'NOT_FOUND');
}

/**
 * Reads one entitlement. Where the context was not signed there are no
 * entitlements at all, and saying so is the whole point of CONTEXT_NOT_SIGNED:
 * nobody proved who this user is, so nothing is claimed about them.
 *
 * `aboutSomebodyElse` is the reason to give when the answers held were asked
 * for a user who has since been replaced. They are still read for flags and
 * configs, so the page does not go blank between users, but a grant is not
 * carried across: the moment someone signs out, what they were entitled to
 * stops being true, and waiting for the next answer to say so would show the
 * person at the keyboard somebody else's paid features.
 */
export function entitlementOf(
  answers: DeviceAnswers | null,
  key: string,
  aboutSomebodyElse?: Reason,
): Result {
  if (!answers) return unknown(false, 'NOT_FOUND');
  if (aboutSomebodyElse !== undefined) return unknown(false, aboutSomebodyElse);
  if (answers.entitlements === null) return unknown(false, 'CONTEXT_NOT_SIGNED');
  const found = answers.entitlements[key];
  return found ? { ...found } : unknown(false, 'NOT_FOUND');
}

/** Reads one kill switch. True means the guarded path is blocked. */
export function killSwitchOf(answers: DeviceAnswers | null, key: string): Result {
  const blocked = answers?.killSwitches[key];
  return blocked === undefined ? unknown(false, 'NOT_FOUND') : unknown(blocked, 'KILL_SWITCH');
}

/**
 * Reads one config. The value is handed out as it arrived and is frozen, so
 * one caller cannot change what the next one reads.
 */
export function configOf<T>(answers: DeviceAnswers | null, key: string, whenUnknown: T): ConfigResult<T> {
  const found = answers?.configs[key];
  if (!found) return { value: whenUnknown as Frozen<T>, reason: 'NOT_FOUND' };
  return { value: found.value as Frozen<T>, reason: found.reason };
}

/** Reads maintenance mode, which is in every set of answers. */
export function maintenanceOf(answers: DeviceAnswers | null): Maintenance {
  return answers ? answers.maintenance : noMaintenance;
}
