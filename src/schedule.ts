import { nextDelaySeconds } from './refresh.ts';

/** The longest a single `setTimeout` can be trusted with: 2**31 - 1 ms. */
const longestTimer = 2_147_483_647;

/**
 * When a page may ask Ropia again.
 *
 * One answer binds every way in: the timer, the tab being looked at again, an
 * explicit `refresh()` and a change of user. Without that, a page told to
 * wait two minutes asks again the moment somebody switches tab, which is
 * exactly when a service that just refused is least able to answer.
 */
export class Schedule {
  readonly #again: () => void;
  #failures = 0;
  /** True between a refusal and the moment its wait runs out. */
  #holding = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(again: () => void) {
    this.#again = again;
  }

  /**
   * False while a Retry-After, or a run of failures, still holds. The timer
   * is the only clock here: a second one read from `Date.now()` would be a
   * second thing to keep in step, and the wait it enforced could not be
   * reasoned about from the timer alone.
   *
   * An ordinary interval between good answers does not hold anything back:
   * asking on purpose, or because somebody came back to the tab, is what
   * those are for. What must not be bypassed is a service saying no.
   */
  get mayAsk(): boolean {
    return !this.#stopped && !this.#holding;
  }

  /** An answer arrived. The next ask is the ordinary interval away. */
  answered(refreshAfterSeconds: number): void {
    this.#failures = 0;
    this.#holding = false;
    this.#after(nextDelaySeconds(refreshAfterSeconds, 0));
  }

  /** An ask failed. Wait longer, and hold every other way in to that wait. */
  refused(refreshAfterSeconds: number, retryAfterSeconds?: number): void {
    this.#failures += 1;
    this.#holding = true;
    this.#after(nextDelaySeconds(refreshAfterSeconds, this.#failures, retryAfterSeconds));
  }

  /** Nothing is scheduled from here on, by this or by anything that follows. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #after(seconds: number): void {
    if (this.#stopped) return;
    this.#wait(Math.round(seconds * 1000));
  }

  /**
   * Waits a whole number of milliseconds, however large.
   *
   * `setTimeout` counts in a signed 32-bit number, so anything past about 25
   * days wraps round and fires almost at once. Handing it a long wait would
   * turn exactly the instruction to wait a long time into a page asking over
   * and over, across every open tab. So a long wait is served in lengths the
   * timer can hold, and only the last one lets anything through.
   */
  #wait(ms: number): void {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    if (ms > longestTimer) {
      this.#timer = setTimeout(() => this.#wait(ms - longestTimer), longestTimer);
    } else {
      this.#timer = setTimeout(() => {
        this.#holding = false;
        this.#again();
      }, ms);
    }
    this.#timer.unref?.();
  }
}
