import { readAnswers } from './answers.ts';
import { Asker } from './asking.ts';
import type { Handler } from './listeners.ts';
import { configOf, entitlementOf, flagOf, killSwitchOf, maintenanceOf } from './read.ts';
import type {
  ConfigResult, Context, Frozen, Maintenance, Result, RopiaEvents, RopiaOptions, RopiaStatus,
} from './types.ts';

/**
 * Ropia in an app that runs on a user's device: a website, a single-page app,
 * a phone app. It holds answers that were decided on Ropia's side and reads
 * them; it decides nothing and sends nothing back.
 *
 * Give it `answers` your own server rendered into the page and it is ready at
 * once. Give it a `deviceKey` as well and it stays current on its own.
 *
 * Every read here is synchronous and answers under every condition: before
 * the first answers arrive, after a failure, after `close()`, and for keys
 * that were never published.
 */
export class Ropia {
  readonly #asker: Asker;

  constructor(options: RopiaOptions) {
    // Null is what a template that rendered nothing leaves behind, and it
    // means the same as leaving the option out. Anything else is read.
    const given = options.answers;
    this.#asker = new Asker(options, given === undefined || given === null ? null : readAnswers(given));
  }

  /** What is held and how it is going. Reading a flag depends on none of it. */
  get status(): RopiaStatus {
    const answers = this.#asker.answers;
    return {
      ready: answers !== null,
      version: answers?.version ?? null,
      generatedAt: answers?.generatedAt ?? null,
      environment: answers?.environment ?? null,
      gaveUp: this.#asker.gaveUp,
      closed: this.#asker.closed,
      lastError: this.#asker.lastError,
    };
  }

  /** Whether this flag is on for the user these answers are about. */
  isOn(key: string, whenUnknown = false): boolean {
    return flagOf(this.#asker.answers, key, whenUnknown).value;
  }

  /** The same, with why: use this for a flag behind an experiment, for its `variantId`. */
  isOnDetail(key: string, whenUnknown = false): Result {
    return flagOf(this.#asker.answers, key, whenUnknown);
  }

  /** This config's value. Shared and frozen: copy it before changing it. */
  config<T>(key: string, whenUnknown: T): Frozen<T> {
    return configOf(this.#asker.answers, key, whenUnknown).value;
  }

  /** The same, with why. */
  configDetail<T>(key: string, whenUnknown: T): ConfigResult<T> {
    return configOf(this.#asker.answers, key, whenUnknown);
  }

  /**
   * Whether this user may use the entitlement. False, with the reason
   * CONTEXT_NOT_SIGNED, where the device key does not use signed contexts,
   * and false the moment the user changes until answers about the new one
   * arrive.
   *
   * This is for what the page shows, never for what it is allowed to do.
   * Check the entitlement again where the work happens.
   */
  isAllowed(key: string): boolean {
    return entitlementOf(this.#asker.answers, key, this.#asker.aboutSomebodyElse).value;
  }

  /** The same, with why. */
  isAllowedDetail(key: string): Result {
    return entitlementOf(this.#asker.answers, key, this.#asker.aboutSomebodyElse);
  }

  /** Whether the guarded path is blocked, as of the last answer that arrived. */
  isKilled(key: string): boolean {
    return killSwitchOf(this.#asker.answers, key).value;
  }

  /** Whether to stop serving, and what to tell callers while you are. */
  maintenance(): Maintenance {
    return maintenanceOf(this.#asker.answers);
  }

  /**
   * Who the user is now, where the device key does not use signed contexts.
   * Entitlements read false from here until answers about them arrive.
   */
  async setContext(context: Context): Promise<void> {
    await this.#asker.setWho(context, undefined);
  }

  /** The same, as the one string your server built with `signedContextForDevice`. */
  async setSignedContext(signedContext: string): Promise<void> {
    await this.#asker.setWho(undefined, signedContext);
  }

  /**
   * Asks Ropia for answers now. Await it to wait for the first ones.
   *
   * Where Ropia has just refused and asked this page to wait, this does
   * nothing and settles: the wait binds every way in, or a service that said
   * no would be asked again by whichever caller tried next.
   */
  refresh(): Promise<void> {
    return this.#asker.refresh();
  }

  /** Stops asking. The answers already held stay readable. */
  close(): void {
    this.#asker.close();
  }

  /** Listens for new answers or for a failure. Returns a function that stops listening. */
  on<E extends keyof RopiaEvents>(event: E, handler: Handler<E>): () => void {
    return this.#asker.on(event, handler);
  }
}
