interface ErrorOptions {
  status?: number;
  fatal?: boolean;
  cause?: unknown;
  retryAfterSeconds?: number;
}

/**
 * What went wrong, as an error your code can read.
 *
 * Reading a flag never throws one. They reach you through the `error` event
 * and `status.lastError`, so a failure cannot break a render: the SDK is
 * already handling it, and this is the report.
 *
 * Read `code` to tell a signature that ran out from a key that was revoked
 * from the network being down, and `fatal` to tell whether asking again can
 * ever work.
 */
export class RopiaError extends Error {
  override name = 'RopiaError';
  /**
   * Ropia's own error code, `HTTP_<status>` where its reply carried none, or
   * one of NETWORK, TIMEOUT, PROTOCOL, ENVIRONMENT_MISMATCH, NO_CONTEXT,
   * NO_DEVICE_KEY.
   */
  readonly code: string;
  /** The HTTP status Ropia answered with, where the error came from a reply. */
  readonly status: number | undefined;
  /** True when asking again cannot work until the page or the key changes. */
  readonly fatal: boolean;
  /** How long Ropia asked the page to wait, where it said. */
  readonly retryAfterSeconds: number | undefined;

  constructor(code: string, message: string, options: ErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.code = code;
    this.status = options.status;
    this.fatal = options.fatal === true;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/** The codes a signature failed under, which a fresh signed context can fix. */
export const signatureCodes = new Set([
  'CONTEXT_SIGNATURE_EXPIRED',
  'CONTEXT_SIGNATURE_INVALID',
  'CONTEXT_NOT_SIGNED',
]);

/** Retry-After, where Ropia sent one in seconds. */
function retryAfter(response: Response): number | undefined {
  const header = response.headers.get('Retry-After');
  if (header === null) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

/**
 * Reads Ropia's reply to a failed request. A refused key, a refused address
 * or a malformed request is fatal: asking again changes nothing until the
 * page or the key does.
 */
export async function rejection(response: Response): Promise<RopiaError> {
  let code = 'HTTP_' + response.status;
  let message = `Ropia answered ${response.status}.`;
  try {
    const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
    if (typeof body.error?.code === 'string') code = body.error.code;
    if (typeof body.error?.message === 'string') message = body.error.message;
  } catch {
    await response.body?.cancel().catch(() => {});
  }
  const status = response.status;
  const fatal = (status === 400 || status === 401 || status === 403 || status === 422) && !signatureCodes.has(code);
  return new RopiaError(code, message, { status, fatal, retryAfterSeconds: retryAfter(response) });
}
