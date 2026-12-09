/**
 * Asks the page's own server for a fresh signed context, and does not wait
 * forever for it.
 *
 * A `renewContext` that never settles would hold the one in-flight slot open
 * for the life of the page: no answer could arrive, no failure would be
 * reported, and the page would quietly stop being current rather than say so.
 */
export async function freshSignature(
  renewContext: () => string | Promise<string>,
  seconds: number,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('renewContext did not answer in time.')), seconds * 1000);
    timer.unref?.();
  });
  try {
    return await Promise.race([Promise.resolve(renewContext()), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}
