import type { RopiaError } from './errors.ts';

/** What your server knows about this user. Nested keys are addressed as `user.plan`. */
export type Context = Readonly<Record<string, unknown>>;

/** Why an answer is what it is. The same codes every Ropia SDK gives. */
export type Reason = string;

/** One decided flag or entitlement, with why. */
export interface Result {
  value: boolean;
  reason: Reason;
  ruleId: string | null;
  variantId: string | null;
}

/**
 * A config value as it is handed out: shared between every caller and frozen
 * all the way down, so the type says what the object already is. Copy it
 * before changing it. A number, string or boolean is itself.
 */
export type Frozen<T> = T extends (infer E)[] ? readonly Frozen<E>[]
  : T extends object ? { readonly [K in keyof T]: Frozen<T[K]> }
  : T;

/** One decided config value, with why. */
export interface ConfigResult<T> {
  /** Shared and frozen. Copy it before changing it. */
  value: Frozen<T>;
  reason: Reason;
}

/** Whether to stop serving, and what to tell callers while you are. */
export interface Maintenance {
  /** True when your app should refuse requests. */
  refuseRequests: boolean;
  /** What to tell callers, as written in the console. */
  message: string;
  /** The status line to answer with, such as `503 Service Unavailable`. */
  httpResponse: string;
  /** How long to ask callers to wait. */
  retryAfterSeconds: number;
}

/**
 * What a device is given: values already decided. The same shape whether it
 * came from `POST /v1/device/resolve` or from a server SDK's
 * `answersForDevice`, so a page can start with one and refresh from the other.
 */
export interface DeviceAnswers {
  configs: Readonly<Record<string, { value: unknown; reason: Reason }>>;
  /**
   * Null where the context was not signed. Nobody proved who this user is,
   * so nothing is said about what they are entitled to.
   */
  entitlements: Readonly<Record<string, Result>> | null;
  /** The environment key these answers are for. */
  environment: string;
  flags: Readonly<Record<string, Result>>;
  generatedAt: string;
  /** True where the guarded path is blocked. */
  killSwitches: Readonly<Record<string, boolean>>;
  maintenance: Maintenance;
  /** How long until the SDK asks again. Ropia names it, so it can change without a release. */
  refreshAfterSeconds: number;
  /** The version of the published rules these answers came from. */
  version: number;
}

/** What you pass to `new Ropia(...)`. Give `answers`, or `deviceKey`, or both. */
export interface RopiaOptions {
  /** Where Ropia is. Defaults to `https://api.ropia.co`. */
  baseUrl?: string;
  /**
   * Answers your own server rendered into this page, from a server SDK's
   * `answersForDevice`. The SDK is ready the moment it is constructed and
   * makes no request.
   *
   * Taken as it comes out of the page and checked, since a page hands over
   * whatever its server wrote rather than a value TypeScript has seen.
   *
   * @throws RopiaError PROTOCOL, where this is not a set of answers.
   */
  answers?: unknown;
  /**
   * A device key from the console, `rp_device_…`. It is public: it is read
   * out of this page by anyone who looks. Without one the SDK never asks for
   * anything and holds what the page gave it.
   */
  deviceKey?: string;
  /** The facts about this user, where the device key does not use signed contexts. */
  context?: Context;
  /**
   * The one opaque string your server built with `signedContextForDevice`,
   * where the device key does use them. Required by such a key.
   */
  signedContext?: string;
  /**
   * Asks your own server for a fresh signed context. Called when Ropia
   * refuses one, which is also what running out looks like: the string is
   * opaque, so this SDK never reads an expiry off it and never acts early.
   */
  renewContext?: () => string | Promise<string>;
  /** Ask again when the tab is looked at again. On by default. */
  refreshOnFocus?: boolean;
}

/**
 * What `ropia.status` reports. Reading a flag depends on none of it.
 *
 * A device holds answers rather than the rules themselves, so there is no connection to
 * report and no `publishedAt`: `generatedAt` is when these answers were made.
 */
export interface RopiaStatus {
  /** Whether answers are held. False only before the first ones arrive. */
  ready: boolean;
  /** The version of the published rules being answered from, or null before the first answers. */
  version: number | null;
  /** When the answers were made, as an ISO 8601 UTC timestamp, or null. */
  generatedAt: string | null;
  /** The environment the answers are for, or null. */
  environment: string | null;
  /** True once the SDK has stopped asking: something must change. */
  gaveUp: boolean;
  /** True once `close()` has been called. */
  closed: boolean;
  /** The last failure, cleared on the next good answer. */
  lastError: RopiaError | null;
}

/** The events `ropia.on(...)` can listen for. */
export interface RopiaEvents {
  /** New answers are now being read. */
  update: { version: number; generatedAt: string };
  /** Something failed. The SDK is already handling it: this is a report, not a request to act. */
  error: RopiaError;
}
