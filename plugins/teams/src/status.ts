/**
 * The state of the user's computers: of this one from PKM's own services, of the others by asking the same plugin there
 * (PKM Portal, only computers the user marked as their own on both sides). Everything another computer says is checked.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import type { PluginContext } from "@pkm/sdk";
import { clean, type Computer, type Here, type Numbers, type Problem, type Waiting, type Words } from "./text.js";

export const TOOL = "teams_status";
/** A computer that says nothing for so long is "no answer yet". */
const PEER_MS = 2000, DISK_FULL = 95, WAITING = "waiting:", NUMBERS = "numbers", DAY = 86_400_000;
type Json = Record<string, any>;

const localized = (t: unknown, max: number): Words | null => {
  const one = (v: unknown) => clean(v, max);
  if (typeof t === "string") { const s = one(t); return s ? { en: s, zh: s } : null; }
  if (!t || typeof t !== "object") return null;
  const m = t as Json, en = one(m.en), zh = one(m["zh-hans"]) || en;
  return en || zh ? { en: en || zh, zh } : null;
};

// ---- what waits ---------------------------------------------------------------------------------------------------------

interface Pending { at: number; until?: number; version: string; title: Words; from: string }

/** Approvals of other plugins cannot be listed; their events say which are pending. Kept also while Teams is off. */
export async function noteApproval(ctx: PluginContext, a: Json, now: number): Promise<void> {
  if (typeof a?.id !== "string") return;
  const what = localized(a.detail?.feature, 40) ?? localized(a.title, 40) ?? { en: "something", zh: "一项操作" };
  const value: Pending | null = a.state !== "pending" ? null : {
    at: now, ...(Number.isFinite(a.deadline) ? { until: a.deadline } : {}), version: String(a.version ?? "").slice(0, 80),
    title: { en: `Allow: ${what.en}`, zh: `批准：${what.zh}` }, from: clean(a.detail?.askedBy?.name, 30) };
  await ctx.store.commit({ changes: [{ key: WAITING + a.id, value }] });
}

const KINDS: Record<string, Words> = {
  question: { en: "A question", zh: "一个问题" }, choice: { en: "A choice", zh: "一个选择" }, goal: { en: "A goal to confirm", zh: "一个目标待确认" },
  "sign-in": { en: "A sign-in", zh: "一次登录" }, conflict: { en: "A conflict", zh: "一个冲突" }, continue: { en: "Whether to go on", zh: "是否继续" },
};

async function waiting(ctx: PluginContext, names: Map<string, string>, now: number): Promise<Waiting[]> {
  const { entries } = await ctx.store.list<Pending>({ prefix: WAITING, limit: 500 });
  const over = entries.filter(e => (e.value.until ?? e.value.at + 7 * DAY) < now);
  if (over.length) await ctx.store.commit({ changes: over.map(e => ({ key: e.key, value: null })) });
  const out: Waiting[] = entries.filter(e => !over.includes(e)).sort((a, b) => a.value.at - b.value.at)
    .map(e => ({ key: `approval:${e.key.slice(WAITING.length)}#${e.value.version}`, title: e.value.title, from: e.value.from }));
  const known = new Set(entries.map(e => e.key.slice(WAITING.length)));
  const { items = [] } = await ctx.call<{ items?: Json[] }>("pkm.attention", "list", { asks: true }, { deadlineMs: PEER_MS }).catch(() => ({ items: [] as Json[] }));
  for (const i of items) {
    if (!i.requiresAction || i.localOnly || typeof i.key !== "string" || i.approvalId && known.has(i.approvalId)) continue;
    // Only what kind of thing it is: a question's own words are contents.
    const title = KINDS[i.ask?.kind] ?? localized(i.reason, 40);
    if (title) out.push({ key: `${i.key}#${i.ref ?? i.openedAt ?? ""}#${i.ask?.version ?? ""}`, title, from: names.get(i.key.split("/")[0]) ?? "" });
  }
  return out;
}

/**
 * Every waiting item keeps its number while it waits; the number is not used again for a week after it was last seen. A
 * changed item is a new one.
 */
export async function numbersFor(ctx: PluginContext, computers: Computer[], now: number): Promise<Numbers> {
  const book = (await ctx.store.get<{ next: number; items: Record<string, { n: number; at: number }> }>(NUMBERS)).value ?? { next: 1, items: {} };
  const items = Object.fromEntries(Object.entries(book.items).filter(([, v]) => v.at > now - 7 * DAY));
  const used = new Set(Object.values(items).map(v => v.n)), numbers: Numbers = new Map();
  let next = book.next;
  for (const w of computers.flatMap(c => c.state === "online" ? c.here.waiting : [])) {
    let n = items[w.key]?.n;
    if (!n) {
      while (used.has(next)) next++;
      n = next;
      used.add(n);
      next = next >= 999 ? 1 : next + 1;
    }
    items[w.key] = { n, at: now };
    numbers.set(w.key, n);
  }
  await ctx.store.commit({ changes: [{ key: NUMBERS, value: { next, items } }] });
  return numbers;
}

// ---- this computer --------------------------------------------------------------------------------------------------------

export async function thisComputer(ctx: PluginContext, now: number): Promise<Here> {
  const ask = <T>(cap: string, method: string, params: unknown = {}) => ctx.call<T>(cap, method, params, { deadlineMs: 5000 }).catch(() => null);
  const [info, list, tasks, overview, sync, nodes, disk] = await Promise.all([
    ask<Json>("pkm.kernel", "info"), ask<{ plugins: Json[] }>("pkm.kernel", "plugins"), ask<{ tasks?: Json[] }>("pkm.monitor", "tasks"),
    ask<{ cards?: Json[] }>("pkm.monitor", "overview"), ask<{ targets?: Json[] }>("pkm.sync", "status"), ask<{ self?: Json }>("pkm.portal", "nodes.list"),
    fs.statfs(ctx.dataDir).catch(() => null)]);
  const names = new Map((list?.plugins ?? []).map(p => [String(p.id), clean(p.name, 30)]));
  const problems: Problem[] = [];
  if (disk && disk.blocks > 0) {
    // As `df` counts it: what this user can still use.
    const percent = Math.floor(100 * (disk.blocks - disk.bfree) / (disk.blocks - disk.bfree + disk.bavail));
    if (percent >= DISK_FULL) problems.push({ kind: "disk", percent });
  }
  for (const c of overview?.cards ?? []) {
    if (c.kind === "kernel") problems.push({ kind: "kernel" });
    else if (c.kind === "plugin" || c.kind === "crash") problems.push({ kind: c.kind, name: names.get(String(c.subject)) || clean(c.subject, 40) });
  }
  // What sync itself needs from the user waits in Needs You as well; here it is a problem of this computer.
  if ((sync?.targets ?? []).some(t => ["failing", "needs-sign-in", "needs-decision"].includes(t.state))) problems.push({ kind: "sync" });
  const self = nodes?.self?.identity ?? nodes?.self;
  const name = clean(self?.alias, 40) || clean(os.hostname(), 40) || "PKM";
  const id = typeof self?.hostId === "string" ? self.hostId : name;
  return { name, version: clean(info?.product?.version ?? info?.version, 20), tasks: tasks?.tasks ? tasks.tasks.filter(t => t.source === "execution" && t.status === "running").length : null,
    problems, waiting: (await waiting(ctx, names, now)).map(w => ({ ...w, key: `${id}/${w.key}` })) };
}

// ---- the others ----------------------------------------------------------------------------------------------------------

/** On which computer Teams answers, by the time it was turned on. */
export interface Turn { on: boolean; since: number }
export interface Peer { hostId: string; name: string; computer: Computer; turn: Turn | null }

const whole = (v: unknown, max: number) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : null;

/** What another computer said, or null when it is not that. */
export function readPeer(raw: unknown, hostId: string, name: string): { here: Here; turn: Turn } | null {
  const r = raw as Json;
  if (!r || typeof r !== "object" || r.v !== 1 || typeof r.here !== "object" || !r.here) return null;
  const h = r.here as Json, problems: Problem[] = [];
  for (const p of Array.isArray(h.problems) ? h.problems.slice(0, 20) : []) {
    if (p?.kind === "disk") problems.push({ kind: "disk", percent: whole(p.percent, 100) ?? 100 });
    else if (p?.kind === "plugin" || p?.kind === "crash") problems.push({ kind: p.kind, name: clean(p.name, 40) });
    else if (p?.kind === "kernel" || p?.kind === "sync") problems.push({ kind: p.kind });
  }
  const items: Waiting[] = [];
  for (const w of Array.isArray(h.waiting) ? h.waiting.slice(0, 100) : []) {
    const title = localized({ en: w?.title?.en, "zh-hans": w?.title?.zh }, 60);
    // Its own id in front: a computer cannot take the number of another one's item.
    if (title && typeof w.key === "string") items.push({ key: `${hostId}/${w.key.slice(w.key.indexOf("/") + 1).slice(0, 300)}`, title, from: clean(w.from, 30) });
  }
  return { here: { name, version: clean(h.version, 20), tasks: whole(h.tasks, 9999), problems, waiting: items }, turn: { on: r.on === true, since: whole(r.since, Number.MAX_SAFE_INTEGER) ?? 0 } };
}

/** Every other computer of the user. `mine`: told to each, so that only one of them answers in Teams. */
export async function otherComputers(ctx: PluginContext, mine: Turn): Promise<Peer[]> {
  const [nodes, trust] = await Promise.all([
    ctx.call<{ self?: Json; nodes: Json[] }>("pkm.portal", "nodes.list", {}, { deadlineMs: PEER_MS }),
    ctx.call<{ peerTrust: Json }>("pkm.portal", "trust.list", {}, { deadlineMs: PEER_MS })]).catch(() => [null, null] as const);
  const self = nodes?.self?.identity?.hostId ?? nodes?.self?.hostId;
  const own = (nodes?.nodes ?? []).filter(n => n.identity?.hostId && n.identity.hostId !== self && trust?.peerTrust?.[n.identity.hostId]?.ownership === "mine");
  return Promise.all(own.slice(0, 30).map(async (n): Promise<Peer> => {
    const hostId = String(n.identity.hostId), name = clean(n.identity.alias, 40) || "?";
    if (n.presence === "offline") return { hostId, name, turn: null, computer: { state: "offline", name, since: whole(n.lastSeen, Number.MAX_SAFE_INTEGER) || null } };
    const late = new Promise<"late">(resolve => { setTimeout(() => resolve("late"), PEER_MS); });
    const r = await Promise.race([late, ctx.call<{ result?: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call",
      { node: hostId, tool: TOOL, arguments: { on: mine.on, since: mine.since }, waitMs: PEER_MS }, { deadlineMs: PEER_MS + 500 })
      .catch((error: Error & { reason?: string }) => /TOOL_NOT|NOT_MINE|does not contribute|not enabled|unknown tool/i.test(`${error.reason} ${error.message}`) ? "less" as const : "late" as const)]);
    if (r === "late") return { hostId, name, turn: null, computer: { state: "no-answer", name } };
    const said = r === "less" ? null : (() => { try { return readPeer(JSON.parse(r.result?.content?.[0]?.text ?? ""), hostId, name); } catch { return null; } })();
    return said ? { hostId, name, turn: said.turn, computer: { state: "online", here: said.here } }
      : { hostId, name, turn: null, computer: { state: "only-online", name, version: clean(n.identity.version, 20) } };
  }));
}
