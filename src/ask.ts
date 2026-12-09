import { readAnswers } from './answers.ts';
import { RopiaError, rejection } from './errors.ts';
import type { Context, DeviceAnswers } from './types.ts';

/** How long one ask may take before it is given up on and tried again. */
export const askDeadlineSeconds = 20;

/** What a page sends Ropia: the facts about the user, signed or not. */
export type Sent = { context: Context } | { signedContext: string };

/**
 * Asks Ropia for this user's answers. Returns what came back, or the failure:
 * nothing here throws, because a page that cannot reach Ropia should keep
 * showing what it already holds rather than break.
 *
 * `closing` stops the request when the SDK is closed. The deadline is this
 * function's own, and covers reading the body as well as getting the headers:
 * without one, a request that never settles holds the only in-flight slot for
 * the life of the page, and nothing is ever asked again.
 */
export async function askRopia(
  baseUrl: string,
  deviceKey: string,
  sent: Sent,
  closing: AbortSignal,
): Promise<DeviceAnswers | RopiaError> {
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  closing.addEventListener('abort', stop, { once: true });
  let tooLong = false;
  const deadline = setTimeout(() => {
    tooLong = true;
    controller.abort();
  }, askDeadlineSeconds * 1000);
  deadline.unref?.();
  try {
    return await ask(baseUrl, deviceKey, sent, controller.signal, () => tooLong);
  } finally {
    clearTimeout(deadline);
    closing.removeEventListener('abort', stop);
  }
}

function tookTooLong(cause: unknown): RopiaError {
  return new RopiaError('TIMEOUT',
    'Ropia did not answer in time. It will be asked again; the answers this page holds are unchanged.',
    { cause });
}

async function ask(
  baseUrl: string,
  deviceKey: string,
  sent: Sent,
  signal: AbortSignal,
  timedOut: () => boolean,
): Promise<DeviceAnswers | RopiaError> {
  let response: Response;
  try {
    response = await fetch(baseUrl + '/v1/device/resolve', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + deviceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(sent),
      // Every default here does the opposite: a redirect would carry this
      // user's facts onward, cookies ride along on a key that is not a
      // session, and the address of the page would be sent along with the
      // request, telling Ropia where in the application this person is.
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal,
    });
  } catch (cause) {
    if (timedOut()) return tookTooLong(cause);
    return new RopiaError('NETWORK',
      'Could not reach Ropia. It will be asked again; the answers this page holds are unchanged.',
      { cause });
  }
  if (!response.ok) {
    // A 403 body tells an expired signature from a revoked key. Where that
    // read times out, `rejection` sees only an abort and calls it a flat 403.
    const refusal = await rejection(response);
    return timedOut() ? tookTooLong(refusal) : refusal;
  }
  try {
    return readAnswers(await response.json());
  } catch (cause) {
    if (cause instanceof RopiaError) return cause;
    if (timedOut()) return tookTooLong(cause);
    return new RopiaError('PROTOCOL',
      'Ropia answered something this version cannot read. Update @ropia/browser, or tell us what you saw.',
      { cause });
  }
}
