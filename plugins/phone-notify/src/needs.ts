/**
 * One pager for everything on PKM's Needs You page: open `pkm.attention` items that wait for an action, and pending
 * approvals. What is still open after the rule's delay is pushed once, together: "PKM needs you", with a count and no
 * content. Something new later pushes again (at most every five minutes) and replaces the earlier notification.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Phone } from "./notify.js";
import { inWindow } from "./limits.js";
import { needsAlert } from "./rules.js";

const KEY = "needs", TIMER = "needs", WAITING = "waiting-approval:", GAP_MS = 5 * 60_000;
interface Pager { told: string[]; since: Record<string, number>; at: number }
interface AttentionList { items?: Item[]; /** What the user muted (PKM 5.1.42); a muted request names its approvals. */ mutes?: Array<{ id: string; approvals?: string[] }> }
interface Item { key: string; ref?: string; openedAt?: string; requiresAction?: boolean; approvalId?: string }

/** The attention list, without what the user muted: PKM leaves muted items out, muted approvals are named in `mutes`. */
async function attention(ctx: PluginContext): Promise<{ items: Item[]; muted: Set<string> } | null> {
  const list = await ctx.call<AttentionList>("pkm.attention", "list", {}, { deadlineMs: 10_000 }).catch(() => null);
  return list && { items: list.items ?? [], muted: new Set((list.mutes ?? []).flatMap(m => m.approvals ?? [])) };
}
/** The user muted this approval: it waits on, but the phone does not tell of it. */
export const isMuted = async (ctx: PluginContext, approvalId: string): Promise<boolean> => !!(await attention(ctx))?.muted.has(approvalId);

async function open(ctx: PluginContext, approvals: boolean): Promise<string[]> {
  const ids = new Set<string>();
  const list = await attention(ctx), muted = list?.muted ?? new Set<string>();
  for (const i of list?.items ?? []) {
    if (!i.requiresAction || (i.approvalId && !approvals)) continue;
    ids.add(i.approvalId ? `approval:${i.approvalId}` : `${i.key}#${i.ref ?? i.openedAt ?? ""}`);
  }
  if (approvals) for (const e of (await ctx.store.list<{ at: number }>({ prefix: WAITING, limit: 500 })).entries) {
    const id = e.key.slice(WAITING.length);
    if (muted.has(id)) ids.delete(`approval:${id}`); else ids.add(`approval:${id}`);
  }
  return [...ids];
}

/** Approvals of other plugins cannot be listed here: their events say which are pending. */
export async function noteApproval(ctx: PluginContext, a: { id: string; state: string; owner?: string }, now: number): Promise<void> {
  const pending = a.state === "pending" && a.owner !== ctx.id;
  const old = pending ? (await ctx.store.list<{ at: number }>({ prefix: WAITING, limit: 500 })).entries.filter(e => e.value.at < now - 7 * 86_400_000) : [];
  await ctx.store.commit({ changes: [{ key: WAITING + a.id, value: pending ? { at: now } : null }, ...old.map(e => ({ key: e.key, value: null }))] });
}

/** Looks shortly after a change (many come together). */
export const lookSoon = (ctx: PluginContext) => ctx.timers.set(TIMER, { delayMs: 1500 });

export async function lookAtNeeds(ctx: PluginContext, phone: Phone, now = phone.now()): Promise<void> {
  const rules = await phone.model.rules(), rule = rules.needs;
  if (!rule.enabled) return;
  // Approvals with their own, detailed pushes are not paged as well.
  const ids = await open(ctx, !rules.approvals.enabled);
  const before = (await ctx.store.get<Pager>(KEY)).value ?? { told: [], since: {}, at: 0 };
  const pager: Pager = { told: before.told.filter(id => ids.includes(id)), since: {}, at: before.at };
  const fresh = ids.filter(id => !pager.told.includes(id));
  for (const id of fresh) pager.since[id] = before.since[id] ?? now;
  const delay = (rule.delayMinutes ?? 0) * 60_000;
  let next: number | null = fresh.length ? Math.max(Math.min(...fresh.map(id => pager.since[id])) + delay, pager.at + GAP_MS) : null;
  if (next !== null && next <= now) {
    const quiet = inWindow(rule.quiet, now, (await phone.model.config()).timeZone || undefined);
    const sent = quiet ? null : await phone.alert(needsAlert(ids.length, String(now)));
    if (sent?.state === "delivered" || sent?.state === "partial") { pager.told = ids; pager.since = {}; pager.at = now; next = null; }
    else next = now + GAP_MS;
  }
  await ctx.store.commit({ changes: [{ key: KEY, value: pager }] });
  if (next !== null) await ctx.timers.set(TIMER, { delayMs: Math.max(1000, next - now) });
}
