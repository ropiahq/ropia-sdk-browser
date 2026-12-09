import type { RopiaEvents } from './types.ts';

/** What `on(event, ...)` takes, for whichever event is being listened for. */
export type Handler<E extends keyof RopiaEvents> = (event: RopiaEvents[E]) => void;

/** Who is listening, and telling them. */
export class Listeners {
  readonly #sets = { update: new Set<Handler<'update'>>(), error: new Set<Handler<'error'>>() };

  /** Returns a function that stops listening. */
  add<E extends keyof RopiaEvents>(event: E, handler: Handler<E>): () => void {
    const set = this.#sets[event] as Set<Handler<E>>;
    set.add(handler);
    return () => { set.delete(handler); };
  }

  /**
   * Tells everyone listening. One of them throwing is that one's problem: it
   * does not stop the next listener, and it does not reach the request that
   * was being answered, which would turn an application's own bug into a
   * refresh that failed for a reason nobody could act on.
   */
  tell<E extends keyof RopiaEvents>(event: E, payload: RopiaEvents[E]): void {
    for (const handler of this.#sets[event] as Set<Handler<E>>) {
      try {
        handler(payload);
      } catch {}
    }
  }
}
