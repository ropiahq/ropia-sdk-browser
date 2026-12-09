import type { Context, Reason } from './types.ts';

/**
 * Who the answers are about. The facts and the signature travel together,
 * and the turn says which user they belong to: every request is made for one
 * of these, and nothing a later turn produces is applied to an earlier one.
 */
export interface Who {
  readonly turn: number;
  readonly context: Context | undefined;
  readonly signedContext: string | undefined;
}

/** The user the page started with. A bootstrap's answers are about this one. */
export function firstWho(context: Context | undefined, signedContext: string | undefined): Who {
  return { turn: 0, context, signedContext };
}

/** Somebody else: a sign-in, a sign-out, or any other change of user. */
export function nextWho(who: Who, context: Context | undefined, signedContext: string | undefined): Who {
  return { turn: who.turn + 1, context, signedContext };
}

/** The same user, with the signature renewed. Still their turn. */
export function signedAgain(who: Who, signedContext: string): Who {
  return { turn: who.turn, context: undefined, signedContext };
}

/**
 * Why an entitlement cannot be read, or undefined when the answers held were
 * asked for the user who is current.
 *
 * A grant belongs to the person it was given to. The moment somebody else is
 * at the keyboard it stops being true, and waiting for the next answer to say
 * so would show them what the last user paid for.
 */
export function whyNotTheirs(who: Who, answersFor: number): Reason | undefined {
  if (answersFor === who.turn) return undefined;
  return who.signedContext === undefined ? 'CONTEXT_NOT_SIGNED' : 'CONTEXT_CHANGED';
}
