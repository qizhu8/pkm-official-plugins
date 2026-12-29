/**
 * How long PKM waits for things in Teams. As shipped: exactly what stands in the code. The tests on a real kernel build the same sources once more
 * with short waits (`tests/support/quick.mjs`), so that they test what happens and not how long a minute is. Fixed when it is built: nothing
 * that runs can change it. Never for what protects the user: how long PKM may answer, quiet hours, how many an hour.
 */
declare const PKM_PACE: number;
/** `least`: not shorter than this, for what depends on how fast a browser is. */
export const pace = (ms: number, least = 0) => Math.max(ms * PKM_PACE, Math.min(ms, least));
