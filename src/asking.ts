import { askDeadlineSeconds, askRopia } from './ask.ts';
import { RopiaError, signatureCodes } from './errors.ts';
import { Listeners, type Handler } from './listeners.ts';
import { freshSignature } from './renew.ts';
import { Schedule } from './schedule.ts';
import { watchTheTab } from './refresh.ts';
import { firstWho, nextWho, signedAgain, whyNotTheirs, type Who } from './who.ts';
import type { Context, DeviceAnswers, Reason, RopiaEvents, RopiaOptions } from './types.ts';

const ropiaUrl = 'https://api.ropia.co';

/**
 * Keeps one page's answers current: when to ask, what to ask about, and what
 * to drop on the floor. It holds the answers; deciding what they mean is
 * `read.ts`, and the public surface is `client.ts`.
 */
export class Asker {
  readonly #baseUrl: string;
  readonly #deviceKey: string | undefined;
  readonly #renewContext: (() => string | Promise<string>) | undefined;
  readonly #listeners = new Listeners();
  readonly #schedule = new Schedule(() => void this.refresh());
  #who: Who;
  #answers: DeviceAnswers | null;
  /** The turn the answers held were asked for. A bootstrap's are turn 0's. */
  #answersFor = 0;
  #lastError: RopiaError | null = null;
  #gaveUp = false;
  #closed = false;
  #running: Promise<void> | undefined;
  #inFlight: AbortController | undefined;
  #watchTab: (() => void) | undefined;

  constructor(options: RopiaOptions, answers: DeviceAnswers | null) {
    this.#baseUrl = (options.baseUrl ?? ropiaUrl).replace(/\/+$/, '');
    this.#deviceKey = options.deviceKey;
    this.#renewContext = options.renewContext;
    this.#who = firstWho(options.context, options.signedContext);
    this.#answers = answers;
    if (!this.#deviceKey) {
      this.#schedule.stop();
      return;
    }
    if (this.#answers) this.#schedule.answered(this.#answers.refreshAfterSeconds);
    else void this.refresh();
    if (options.refreshOnFocus !== false) this.#watchTab = watchTheTab(() => void this.refresh());
  }

  get answers(): DeviceAnswers | null { return this.#answers; }

  get lastError(): RopiaError | null { return this.#lastError; }

  get gaveUp(): boolean { return this.#gaveUp; }

  get closed(): boolean { return this.#closed; }

  /** Why an entitlement cannot be read, or undefined when it is this user's. */
  get aboutSomebodyElse(): Reason | undefined { return whyNotTheirs(this.#who, this.#answersFor); }

  /** Who the user is now. Settles once answers about them have been asked for. */
  async setWho(context: Context | undefined, signedContext: string | undefined): Promise<void> {
    this.#who = nextWho(this.#who, context, signedContext);
    await this.refresh();
  }

  refresh(): Promise<void> {
    this.#running ??= this.#keepUp().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  on<E extends keyof RopiaEvents>(event: E, handler: Handler<E>): () => void {
    return this.#listeners.add(event, handler);
  }

  close(): void {
    this.#closed = true;
    this.#schedule.stop();
    this.#watchTab?.();
    this.#watchTab = undefined;
    // Whatever is in the air is given up on here, so an answer already on its
    // way cannot land on a closed SDK, and a renewal cannot start another ask.
    this.#inFlight?.abort();
    this.#inFlight = undefined;
  }

  /**
   * Asks until the answers held are about the user who is current.
   *
   * One ask at a time: a second caller joins the one already running rather
   * than opening another request. A user set while an ask is in flight is
   * picked up by the next turn of this loop, so somebody who just signed in
   * is never told it is done on a request that asked about the last person.
   */
  async #keepUp(): Promise<void> {
    // A page with no key is never going to ask, and should hear so from the
    // call it made rather than from silence.
    const deviceKey = this.#deviceKey;
    if (!deviceKey) {
      this.#failed(new RopiaError('NO_DEVICE_KEY',
        'This Ropia was given no device key, so it cannot ask for answers. Give it one, or render the page again.',
        { fatal: true }));
      return;
    }
    while (!this.#closed && !this.#gaveUp) {
      // Told to wait. The timer holds the next attempt and reads the newest
      // user when it fires, so nothing is lost by stopping here.
      if (!this.#schedule.mayAsk) return;
      const who = this.#who;
      await this.#ask(who, deviceKey);
      if (this.#who.turn === who.turn) return;
    }
  }

  async #ask(who: Who, deviceKey: string): Promise<void> {
    const error = await this.#askOnce(who, deviceKey);
    if (!error) return;
    // A refused signature belongs to whoever it was made for, and left with
    // them: where they have been replaced there is nothing to renew.
    const theirs = signatureCodes.has(error.code);
    if (theirs && this.#stale(who)) return;
    // Everything else is about this page — its address, its key, the service
    // being down — so a wait it was given holds for the next user as well.
    if (!theirs || !this.#renewContext) {
      this.#failed(error);
      return;
    }
    let fresh: string;
    try {
      fresh = await freshSignature(this.#renewContext, askDeadlineSeconds);
    } catch (cause) {
      if (this.#stale(who)) return;
      this.#failed(new RopiaError('NO_CONTEXT',
        'Could not get a fresh signed context from your server. Check what `renewContext` does.',
        { cause }));
      return;
    }
    // Somebody signed in while their server was being asked: this signature
    // is for the user they replaced, so it is dropped, not written over them.
    if (this.#stale(who)) return;
    this.#who = signedAgain(who, fresh);
    const again = await this.#askOnce(this.#who, deviceKey);
    if (again) this.#failed(again);
  }

  /** Whether this work is to be thrown away: closed, or about an old user. */
  #stale(who: Who): boolean {
    return this.#closed || this.#who.turn !== who.turn;
  }

  /** One request, bounded. Returns the failure, or nothing when it was taken. */
  async #askOnce(who: Who, deviceKey: string): Promise<RopiaError | undefined> {
    const controller = new AbortController();
    this.#inFlight = controller;
    let answers: DeviceAnswers | RopiaError;
    try {
      answers = await askRopia(this.#baseUrl, deviceKey,
        who.signedContext === undefined ? { context: who.context ?? {} } : { signedContext: who.signedContext },
        controller.signal);
    } finally {
      if (this.#inFlight === controller) this.#inFlight = undefined;
    }
    // Classified before anything is dropped: a refusal, and which environment
    // the key answers for, are facts about the key rather than about a user.
    if (answers instanceof RopiaError) return answers;
    if (this.#answers && this.#answers.environment !== answers.environment) {
      return new RopiaError('ENVIRONMENT_MISMATCH',
        `This page was given answers for ${this.#answers.environment}, but this device key answers for ${answers.environment}. Use the key for ${this.#answers.environment}.`,
        { fatal: true });
    }
    // The answers are the user-specific part, and this user has been replaced.
    if (this.#stale(who)) return undefined;
    this.#answers = answers;
    this.#answersFor = who.turn;
    this.#lastError = null;
    this.#schedule.answered(answers.refreshAfterSeconds);
    this.#listeners.tell('update', { version: answers.version, generatedAt: answers.generatedAt });
    return undefined;
  }

  #failed(error: RopiaError): void {
    if (this.#closed) return;
    this.#lastError = error;
    if (error.fatal) {
      this.#gaveUp = true;
      this.#schedule.stop();
    } else {
      this.#schedule.refused(this.#answers?.refreshAfterSeconds ?? 30, error.retryAfterSeconds);
    }
    this.#listeners.tell('error', error);
  }
}
