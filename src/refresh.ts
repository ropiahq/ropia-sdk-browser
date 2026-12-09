/** The longest a page waits before trying Ropia again, however bad it gets. */
export const maxBackoffSeconds = 300;

/**
 * How long to wait before asking again. Each failure in a row doubles the
 * wait, so a page that cannot be answered backs off instead of asking every
 * thirty seconds forever. Ropia's own Retry-After wins where it sent one,
 * because it knows when the limit it refused under runs out.
 */
export function nextDelaySeconds(refreshAfterSeconds: number, failures: number, retryAfterSeconds?: number): number {
  if (failures <= 0) return refreshAfterSeconds;
  if (retryAfterSeconds !== undefined) return Math.max(retryAfterSeconds, 1);
  return Math.min(refreshAfterSeconds * 2 ** (failures - 1), maxBackoffSeconds);
}

/**
 * Asks again when the tab is looked at again. A tab left in the background
 * has its timers slowed right down, so coming back is the moment a stale
 * answer is most likely and most visible.
 *
 * Returns a function that stops watching, or undefined where there is no
 * document to watch, such as a phone app or a worker.
 */
export function watchTheTab(look: () => void): (() => void) | undefined {
  if (typeof document === 'undefined') return undefined;
  const onChange = (): void => { if (document.visibilityState === 'visible') look(); };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
