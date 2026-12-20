/** The deadline of the request a piece of work belongs to, so CDP waits end before the caller gives up. */
import { AsyncLocalStorage } from "node:async_hooks";

const current = new AsyncLocalStorage<number | null>();

/** Run `fn` with the request's deadline (ms since epoch, or null) as the budget for CDP calls inside it. */
export const withDeadline = <T>(deadline: number | null, fn: () => T): T => current.run(deadline, fn);

/** Time left for CDP calls: the request's deadline minus 1 s for the reply, at most `cap` (default 30 s), at least 1 s. */
export function budget(cap = 30_000): number {
  const deadline = current.getStore();
  if (typeof deadline !== "number") return cap;
  return Math.max(1000, Math.min(cap, deadline - Date.now() - 1000));
}
