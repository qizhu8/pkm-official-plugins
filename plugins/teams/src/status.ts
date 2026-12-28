/**
 * The state of the user's computers: of this one from PKM's own services, of the others by asking the same plugin there
 * (PKM Portal, only computers the user marked as their own on both sides). Everything another computer says is checked.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import type { PluginContext } from "@pkm/sdk";
import { requestsOf, type Listed, type Request } from "./requests.js";
import { clean, multi, type Choice, type Computer, type Here, type Numbers, type Problem, type Waiting, type Words } from "./text.js";

export const TOOL = "teams_status", ANSWER = "teams_answer";
/** A computer that says nothing for so long is "no answer yet". */
const PEER_MS = 2500, DISK_FULL = 95, NUMBERS = "numbers", DAY = 86_400_000;
type Json = Record<string, any>;

const localized = (t: unknown, max: number): Words | null => {
  const one = (v: unknown) => clean(v, max);
  if (typeof t === "string") { const s = one(t); return s ? { en: s, zh: s } : null; }
  if (!t || typeof t !== "object") return null;
  const m = t as Json, en = one(m.en), zh = one(m["zh-hans"]) || en;
  return en || zh ? { en: en || zh, zh } : null;
};

// ---- what waits ---------------------------------------------------------------------------------------------------------

const YES = /^(yes|ok|okay|confirm|approve|allow|continue|proceed|done)$/i, NO = /^(no|deny|decline|refuse|stop|cancel)$/i;
/** Never from the chat, whatever its owner allows: permissions, money, sign-ins, deletions, accepting work, and what PKM cannot tell. */
const SERIOUS = new Set(["delete", "spend", "lasting", "unsure"]);

/** A request in both languages, with the words that answer it; without `choices` it waits for the user at the computer. */
function waitingOf(en: Request, zh: Request): Waiting {
  const body = (r: Request) => multi([clean(r.title, 120) === r.title ? "" : r.title, r.essence, r.effect, ...r.facts.map(f => `${f.label}: ${f.value}`)].filter(Boolean).join("\n"), 1200);
  const away = SERIOUS.has(en.serious ?? "") || /sign-in|accept/i.test(en.kind ?? "") || en.choices.some(c => /accept/i.test(c.id));
  const usable = away ? [] : en.choices.filter(c => !c.confirm && c.id !== "deny:why");
  const only = (r: RegExp) => { const all = usable.filter(c => r.test(c.id) || r.test(c.label)); return all.length === 1 ? all[0] : null; };
  const yes = only(YES), no = only(NO);
  let n = 0;
  const choices = usable.slice(0, 8).map((c): Choice => {
    const other = zh.choices.find(z => z.id === c.id) ?? c;
    return { id: c.id, word: c === yes ? "yes" : c === no ? "no" : "abcdefgh"[n++], label: { en: clean(c.label, 60), zh: clean(other.label, 60) }, ...(c.text || c.id === "deny" ? { text: true } : {}), ...(c.text?.required ? { needsText: true } : {}) };
  });
  return { key: `${en.key}#${en.version}`, title: { en: clean(en.title, 120), zh: clean(zh.title, 120) }, from: clean(en.from, 30), body: { en: body(en), zh: body(zh) }, choices };
}
/** What waits for the user on this computer. PKM itself says what may be answered away from it (`pkm.needs`). */
export async function waiting(ctx: PluginContext): Promise<Waiting[]> {
  const listed = await ctx.call<Listed>("pkm.needs", "list", {}, { deadlineMs: 8000 }).catch(() => null);
  if (!listed) return [];
  // Its own drafts are on the Teams page.
  const others = { ...listed, items: listed.items.filter(i => !i.key.startsWith(`${ctx.id}/`)), approvals: listed.approvals.filter(a => a.owner !== ctx.id) };
  const en = requestsOf(others, "en"), zh = new Map(requestsOf(others, "zh-hans").map(r => [r.key, r]));
  return en.map(r => waitingOf(r, zh.get(r.key) ?? r));
}

export interface Reply { key: string; choice: string; text?: string; id: string }
/** What became of an answer; `computer`: only possible there. */
export type Outcome = "done" | "gone" | "changed" | "computer" | "failed";
/** Gives the user's answer to PKM, if exactly this request still waits and may be answered like this. */
export async function answer(ctx: PluginContext, r: Reply): Promise<Outcome> {
  const now = (await waiting(ctx)).find(w => w.key === r.key);
  const at = r.key.lastIndexOf("#"), key = r.key.slice(0, at), version = r.key.slice(at + 1);
  if (!now) return (await waiting(ctx)).some(w => w.key.slice(0, w.key.lastIndexOf("#")) === key) ? "changed" : "gone";
  const choice = now.choices.find(c => c.id === r.choice);
  if (!choice) return "computer";
  if (choice.needsText && !r.text?.trim()) return "failed";
  try {
    const a = await ctx.call<{ state: string }>("pkm.needs", "answer", { key, version, action: r.choice, requestId: r.id, ...(choice.text && r.text?.trim() ? { text: r.text.trim().slice(0, 1000) } : {}) }, { deadlineMs: 70_000 });
    return a.state === "done" ? "done" : a.state === "stale" ? "changed" : a.state === "gone" ? "gone" : a.state === "refused" ? "computer" : "failed";
  } catch (error) {
    ctx.log.warn(`an answer from the own chat: ${String((error as Error).message).slice(0, 200)}`);
    return "failed";
  }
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

/** `answers`: what waits here may be answered from the own chat. */
export async function thisComputer(ctx: PluginContext, answers: boolean): Promise<Here> {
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
    problems, waiting: (answers ? await waiting(ctx) : (await waiting(ctx)).map(w => ({ ...w, choices: [] }))).map(w => ({ ...w, key: `${id}/${w.key}` })) };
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
    const title = localized({ en: w?.title?.en, "zh-hans": w?.title?.zh }, 120);
    // Its own id in front: a computer cannot take the number of another one's item.
    if (title && typeof w.key === "string") items.push({ key: `${hostId}/${w.key.slice(w.key.indexOf("/") + 1).slice(0, 400)}`, title, from: clean(w.from, 30),
      body: { en: multi(w.body?.en, 1200), zh: multi(w.body?.zh, 1200) },
      choices: (Array.isArray(w.choices) ? w.choices.slice(0, 8) : []).flatMap((c: Json): Choice[] => typeof c?.id === "string" && c.id.length <= 64 && /^(yes|no|[a-h])$/.test(c.word) ? [{ id: c.id, word: c.word, label: localized({ en: c.label?.en, "zh-hans": c.label?.zh }, 60) ?? { en: c.word, zh: c.word }, ...(c.text === true ? { text: true } : {}), ...(c.needsText === true ? { needsText: true } : {}) }] : []) });
  }
  return { here: { name, version: clean(h.version, 20), tasks: whole(h.tasks, 9999), problems, waiting: items }, turn: { on: r.on === true, since: whole(r.since, Number.MAX_SAFE_INTEGER) ?? 0 } };
}

/** Another computer is asked to pass the user's answer on to its own PKM. */
export async function answerThere(ctx: PluginContext, hostId: string, r: Reply): Promise<Outcome> {
  try {
    const said = await ctx.call<{ result?: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call", { node: hostId, tool: ANSWER, arguments: { ...r }, waitMs: 20_000 }, { deadlineMs: 25_000 });
    const o = JSON.parse(said.result?.content?.[0]?.text ?? "{}").outcome;
    return ["done", "gone", "changed", "computer"].includes(o) ? o : "failed";
  } catch { return "failed"; }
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
