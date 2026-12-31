/**
 * The tests of mouse and keyboard (Showroom), started by the user's click on the plugin's page. They run in a window of the helper's own
 * (helper core/hands.rs), without a model. The newest result of each one is kept on this computer, and the last fifty runs; how it types
 * best is what tasks use from then on.
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { HelperLink } from "./link.js";
import { overlayLabels, words, type Lang } from "./text.js";

/** What he sees as one test each; `own`: the picture he takes himself. */
const FREE = ["screens", "across", "text", "clicks", "basic", "signature", "slow", "quiet", "fingers", "stop", "solids", "still", "pops", "packet"];
export const TESTS = [...FREE, "own"];
/** How long each may take (s), set beforehand: over it he is told, also when it passed. None of them costs credits. */
export const BUDGET: Record<string, number> = { screens: 10, across: 5, text: 15, clicks: 8, basic: 6, signature: 6, slow: 6, quiet: 8, fingers: 12, stop: 30, solids: 15, still: 30, pops: 25, packet: 12 };
/** The helper's parts of one of them, and back. */
const PARTS: Record<string, string[]> = { stop: ["stop", "mouse", "esc"] };
const testOf = (part: string) => part === "mouse" || part === "esc" ? "stop" : part === "long" ? "basic" : part;
const KEY = "hands", RUN = "hands.run:";
const RUNS = 50, PICTURED = 10, UNDO_MS = 10_000;
/** The program of the helper, which is also that of the test window. */
const APP = "pkm-desktop-helper.exe";
export interface Pace { pointUs?: number | null; characterUs?: number | null; /** Long texts at full speed. */ bursts?: boolean }
interface One { ok: boolean; seconds?: number; /** What is compared with earlier runs: ms, seconds or how many a second (`best` below). */ value?: number; /** A small picture of the end is kept. */ shot?: boolean }
/** What was measured, part by part, as the helper says it. */
type Parts = Record<string, any>;
export interface Hands extends Parts { at: number; helper: string; done: boolean; pace?: Pace; /** The newest result of each test, whichever run it is from. */ items?: Record<string, One & { at: number; run: string; best?: number }> }
export interface Run { id: string; at: number; helper: string; /** The version of Desktop Control. */ plugin?: string; /** What he asked for. */ asked: string[]; done: boolean; why?: string; /** `window`, `front`, `input` or `helper`: what went wrong. */ code?: string; seed?: number; items: Record<string, One>; table: Parts }

/** `tests`: only these; without it all that need nothing from him but his hand at the end. `seed`: the same drawings and figures again. */
export interface How { tests?: string[]; /** Look for the fastest paces anew. */ limits?: boolean; seed?: number }

/** What of it is worth comparing, and whether less is better. */
function valueOf(id: string, t: Parts): [number | undefined, boolean] {
  const n = (v: unknown) => typeof v === "number" ? v : undefined, drawn = t.drawings?.find((d: any) => d.name === id);
  if (drawn) return [n(drawn.seconds), true];
  if (id === "text") return [n(t.text?.perSecond), false];
  if (id === "slow") return [n(t.slow?.perSecond), false];
  if (id === "pops") return [n(t.pops?.limit), true];
  if (id === "packet") return [n(t.packet?.click) === undefined || n(t.packet.open) === undefined ? undefined : t.packet.click + t.packet.open, true];
  if (id === "fingers") return [n(t.fingers?.best), false];
  if (id === "stop") return [n(t.stop?.mouse?.noticed), true];
  return [undefined, true];
}
function itemsOf(list: unknown, t: Parts, shots: Record<string, unknown> = {}): Record<string, One> {
  const out: Record<string, One> = {};
  for (const l of Array.isArray(list) ? list : []) {
    const id = testOf(String(l[3])), before = out[id], [value] = valueOf(id, t), seconds = Math.round(((before?.seconds ?? 0) + (Number(t.tests?.[l[3]]) || 0)) * 10) / 10;
    if (FREE.includes(id)) out[id] = { ok: l[0] === true && before?.ok !== false, ...(seconds ? { seconds } : {}), ...(value !== undefined ? { value } : {}), ...(shots[id] ? { shot: true } : {}) };
  }
  return out;
}
/** The newest of each part. */
function merged(old: Hands | null, run: Run): Hands {
  // One helper took the pace that its own busy window needed for that of the computer.
  const before: Parts = old?.helper === "0.6.9" ? { ...old, tests: undefined, pace: { ...old.pace, pointUs: 0, bursts: true } } : old ?? {}, t = run.table;
  const names = new Set((t.drawings ?? []).map((d: any) => d.name)), items = { ...(old?.items ?? {}) };
  for (const [id, one] of Object.entries(run.items)) {
    const value = one.value, was = items[id]?.best, [, less] = valueOf(id, t), best = value === undefined ? was : was === undefined ? value : less ? Math.min(was, value) : Math.max(was, value);
    items[id] = { ...one, at: run.at, run: run.id, ...(best !== undefined ? { best } : {}) };
  }
  return { ...before, ...t, drawings: [...(before.drawings ?? []).filter((d: any) => !names.has(d.name)), ...(t.drawings ?? [])], ...(t.stop || before.stop ? { stop: { ...before.stop, ...t.stop } } : {}),
    tests: { ...before.tests, ...t.tests }, apart: t.apart, at: run.at, helper: run.helper, done: true, items } as Hands;
}

export class HandsTest {
  /** The window with the last result, which he has not closed yet. */
  private rests: HelperLink | null = null;
  private running: { text: string; asked: string[]; seed?: number; link?: HelperLink; /** He stopped it before its program had started. */ over?: boolean; test?: string; n?: number; of?: number; ended: Record<string, boolean>; so?: Parts } | null = null;
  private failed: string | null = null;
  /** The run that is going on, to its very end. */
  private whole: Promise<void> = Promise.resolve();
  private loaded: Promise<Run[]> | null = null;
  private readonly gone = new Map<string, Run>();
  constructor(private readonly ctx: () => PluginContext, private readonly start: () => Promise<{ link: HelperLink; version: string }>, private readonly lang: Lang, private readonly asks = 10_000) {}

  get now() { return !!this.running; }
  async table(): Promise<Hands | null> { return (await this.ctx().store.get<Hands>(KEY).catch(() => null))?.value ?? null; }
  /** The last runs, the newest first. What was measured before runs were kept is the first of them. */
  private runs(): Promise<Run[]> {
    return this.loaded ??= (async () => {
      const { store } = this.ctx(), all = (await store.list<Run>({ prefix: RUN, limit: 200 }).catch(() => ({ entries: [] as Array<{ value: Run }> }))).entries.map(e => e.value), old = await this.table();
      if (old && !old.items) {
        const { list, done: _d, why: _w, code: _c, items: _i, seconds: _s, at, helper, ...t } = old, items = itemsOf(list, t);
        if (items.screens && t.across) items.across = { ok: t.across.lost === 0 && t.across.whole === true };
        const run: Run = { id: at.toString(36), at, helper, asked: Object.keys(items), done: true, ...(typeof t.seed === "number" ? { seed: t.seed } : {}), items, table: t };
        if (Object.keys(items).length) all.push(run);
        await store.commit({ changes: [{ key: KEY, value: merged(old, run) }, { key: "hands.last", value: null }, ...(Object.keys(items).length ? [{ key: RUN + run.id, value: run }] : [])] }).catch(() => undefined);
      }
      return all.sort((a, b) => b.at - a.at);
    })();
  }
  /** How this computer is typed and drawn on. Null: never measured. */
  async pace(): Promise<Pace | null> {
    const t = await this.table(), p = t?.pace;
    return typeof p?.pointUs === "number" ? { ...p, ...(t!.helper === "0.6.9" ? { pointUs: 0, bursts: true } : {}) } : null;
  }
  /** What was right within the last month: a shorter test confirms it. */
  private async known(): Promise<Record<string, unknown> | null> {
    const t = await this.table(), slow = t?.slow?.gapUs, character = t?.pace?.characterUs, even = t?.text?.evenPerSecond, at = Math.min(...["slow", "text"].map(id => t?.items?.[id]?.at ?? 0));
    if (!t || Date.now() - at > 30 * 86_400_000 || typeof slow !== "number" || typeof character !== "number") return null;
    // How long each part takes: not from a run that had to look for a pace.
    return { slow, character, ...(typeof even === "number" ? { even } : {}), ...(t.tests ? { seconds: t.tests } : {}) };
  }
  async state() {
    const [runs, table] = [await this.runs(), await this.table()], r = this.running;
    return {
      running: r && { text: r.text, asked: r.asked, seed: r.seed, test: r.test, n: r.n, of: r.of, ended: r.ended, table: r.so ?? {} }, budget: BUDGET, failed: this.failed ?? (runs[0] && !runs[0].done && runs[0].why !== "stopped" ? this.says(runs[0]) : null), table,
      runs: runs.map(({ table: _, ...run }) => run),
    };
  }
  all = (): Promise<Run[]> => this.runs();
  async one(id: string): Promise<Run> {
    const run = (await this.runs()).find(r => r.id === id);
    if (!run) throw new Error("no such run");
    return run;
  }
  async picture(id: string, test: string): Promise<{ data: string }> {
    await this.one(id);
    if (!TESTS.includes(test)) throw new Error("no such test");
    return { data: (await readFile(path.join(this.shots(id), `${test}.jpg`))).toString("base64") };
  }
  private shots(id = "") { return path.join(this.ctx().dataDir, "showroom", id); }
  /** Out of the list at once, with its pictures ten seconds later. What is newest of each test stays. */
  async forget(id: string): Promise<{ ms: number }> {
    const runs = await this.runs(), run = await this.one(id);
    runs.splice(runs.indexOf(run), 1);
    this.gone.set(id, run);
    await this.ctx().store.commit({ changes: [{ key: RUN + id, value: null }] });
    setTimeout(() => { if (this.gone.delete(id)) void rm(this.shots(id), { recursive: true, force: true }).catch(() => undefined); }, UNDO_MS + 2000).unref?.();
    return { ms: UNDO_MS };
  }
  async back(id: string) {
    const run = this.gone.get(id);
    if (!run) throw new Error("it is too late: this is deleted");
    this.gone.delete(id);
    await this.ctx().store.commit({ changes: [{ key: RUN + id, value: run }] });
    const runs = await this.runs();
    runs.push(run);
    runs.sort((a, b) => b.at - a.at);
  }
  private says(h: { why?: string; code?: string }) {
    const w = words(this.lang).hands;
    return h.why === "stopped" ? w.stopped : w.failed[h.code as keyof typeof w.failed] ?? w.failed.input;
  }
  private async keep(run: Run, shots: Record<string, unknown> = {}) {
    const { store, log, manifest } = this.ctx(), runs = await this.runs();
    run.plugin = manifest?.version;
    // The number of the milliseconds it began at; two never begin in one.
    while (runs.some(r => r.id === run.id)) run.id = (parseInt(run.id, 36) + 1).toString(36);
    const some = Object.entries(shots).filter((s): s is [string, string] => typeof s[1] === "string" && TESTS.includes(s[0]) && !!run.items[s[0]]);
    if (some.length) await mkdir(this.shots(run.id), { recursive: true, mode: 0o700 }).catch(() => undefined);
    for (const [id, jpeg] of some) await writeFile(path.join(this.shots(run.id), `${id}.jpg`), Buffer.from(jpeg, "base64"), { mode: 0o600 }).catch(() => { delete run.items[id].shot; });
    runs.unshift(run);
    const old = runs.splice(RUNS), now = Object.keys(run.items).length ? merged(await this.table(), run) : null;
    // Pictures of the last ten runs, those the newest results have, and what he kept himself.
    const newest = now?.items ?? {}, lose = [...old], change: Run[] = [];
    for (const r of runs.filter(r => Object.values(r.items).some(i => i.shot)).slice(PICTURED)) if (!r.items.own?.shot && !Object.values(newest).some(i => i.run === r.id && i.shot)) { lose.push(r); for (const i of Object.values(r.items)) delete i.shot; change.push(r); }
    await store.commit({ changes: [{ key: RUN + run.id, value: run }, ...(now ? [{ key: KEY, value: now }] : []), ...change.map(r => ({ key: RUN + r.id, value: r })), ...old.map(r => ({ key: RUN + r.id, value: null }))] });
    for (const r of lose) await rm(this.shots(r.id), { recursive: true, force: true }).catch(() => undefined);
    // Left over from a deletion that PKM's end came before.
    for (const f of await readdir(this.shots()).catch(() => [] as string[])) if (!this.gone.has(f) && !runs.some(r => r.id === f)) await rm(this.shots(f), { recursive: true, force: true }).catch(() => undefined);
    if (!run.done) log.warn(`the test of mouse and keyboard: ${JSON.stringify(run).slice(0, 2000)}`);
  }
  private tell() { void this.ctx().publish("desktop.hands.changed", {}, { durable: false }).catch(() => undefined); }

  /** Returns at once; the page hears of the rest. */
  begin(how: How = {}): void {
    if (this.running) return;
    const w = words(this.lang).hands, asked = how.tests ?? FREE;
    if (!asked.length || asked.some(t => !TESTS.includes(t)) || asked.length > 1 && asked.includes("own")) throw new Error("no such test");
    [this.running, this.failed] = [{ text: w.begins, asked, ended: {}, ...(how.seed !== undefined ? { seed: how.seed } : {}) }, null];
    this.tell();
    let helper = "";
    const { rests } = this;
    this.rests = null;
    this.whole = Promise.resolve(rests?.close()).catch(() => undefined).then(() => this.run(v => { helper = v; }, how)).catch(async error => {
      const at = Date.now();
      await this.keep({ id: at.toString(36), at, helper, asked, done: false, code: "helper", why: (error as Error).message, items: {}, table: {} });
    }).catch(error => this.ctx().log.warn(`the test of mouse and keyboard: ${(error as Error).message}`)).finally(() => { this.running = null; this.tell(); });
  }

  private async run(started: (version: string) => void, how: How) {
    // Something runs that would be lost: an update waits for it.
    const { executions } = this.ctx(), made = await executions.create({ kind: "desktop-test", start: true, leaseMs: 60_000, title: { en: words("en").hands.title, "zh-hans": words("zh-hans").hands.title } } as never).catch(() => null);
    const beat = made && setInterval(() => void executions.heartbeat(made.execution.id, made.lease!.epoch, { leaseMs: 60_000 }).catch(() => undefined), 20_000);
    try { await this.measure(started, how); } finally {
      if (beat) clearInterval(beat);
      if (made) await executions.update(made.execution.id, made.lease!.epoch, { state: "succeeded", result: {} }).catch(() => undefined);
    }
  }

  private async measure(started: (version: string) => void, how: How) {
    const known = await this.known();
    const { link, version } = await this.start(), w = words(this.lang).hands, running = this.running!;
    running.link = link;
    started(version);
    if (running.over) { this.failed = this.says({ why: "stopped" }); await link.close().catch(() => undefined); return; }
    const off = link.onEvent(e => {
      if (e.event !== "hands") return;
      if (typeof e.text === "string") running.text = e.text;
      if (typeof e.test === "string") Object.assign(running, { test: e.test, n: Number(e.n), of: Number(e.of) });
      if (typeof e.ended === "string") { running.ended[e.ended] = e.ok === true; running.so = e.so as Parts; }
      this.tell();
    });
    // The result stays on the white area until he closes it, or wants another run from there.
    let ended: (chosen: string) => void = () => undefined;
    const end = new Promise<string>(resolve => { ended = resolve; }), offEnd = link.onEvent(e => { if (e.event === "hands.end") ended(String(e.chosen ?? "close")); else if (e.event === "exit") ended("close"); });
    let stays = false, again: (chosen: string) => How = () => ({});
    try {
      await link.request("session.begin", { blocked: [], allowed: [], only: [APP], title: w.title, continues: false, labels: overlayLabels(this.lang) });
      if (running.asked[0] === "own") {
        // The picture is only in the helper, and gone with its window, unless he clicked Keep there. He decides how long that takes.
        const r = await link.request<{ done: boolean; why?: string; code?: string; drawn?: Parts[] }>("hands.test", { picture: true, words: w.window }, 3 * 3_600_000);
        const at = Date.now(), drawn = (r.drawn ?? []).map(({ shot: _, ...d }) => d), shot = r.drawn?.findLast(d => typeof d.shot === "string")?.shot, bad = !r.done && r.why !== "stopped";
        if (drawn.length || bad) await this.keep({ id: at.toString(36), at, helper: version, asked: ["own"], done: !bad, ...(bad ? { why: r.why, code: r.code } : {}), items: drawn.length ? { own: { ok: true, ...(shot ? { shot: true } : {}) } } : {}, table: drawn.length ? { drawn } : {} }, { own: shot });
        return;
      }
      const only = running.asked.flatMap(t => PARTS[t] ?? [t]);
      const { list, at, done, why, code, seconds: _s, shots, ...table } = await link.request<Parts>("hands.test", { words: w.window, asks: this.asks, known: known ?? {}, only, ...(how.limits ? { limits: true } : {}), ...(how.seed !== undefined ? { seed: how.seed } : {}) }, 15 * 60_000);
      const items = itemsOf(list, table, shots);
      if (!done && why === "stopped") this.failed = this.says({ why });
      // Stopped before anything was measured: there is nothing to keep.
      if (done || why !== "stopped" || Object.keys(items).length) await this.keep({ id: Number(at).toString(36), at, helper: version, asked: running.asked, done, ...(why ? { why } : {}), ...(code ? { code } : {}), ...(typeof table.seed === "number" ? { seed: table.seed } : {}), items, table }, shots);
      const drew = table.seed as number | undefined;
      again = chosen => chosen === "own" ? { tests: ["own"] } : { tests: running.asked, ...(chosen === "same" ? { seed: drew } : {}) };
      stays = true;
    } finally {
      off();
      await link.request("session.end", {}, 3000).catch(() => undefined);
      const over = async () => { offEnd(); await link.close().catch(() => undefined); };
      if (!stays) await over();
      else {
        this.rests = link;
        const { whole } = this;
        void end.then(async chosen => {
          const mine = this.rests === link;
          if (mine) this.rests = null;
          await over();
          await whole;
          if (mine && !this.running && ["own", "again", "same"].includes(chosen)) this.begin(again(chosen));
        });
      }
    }
  }

  /** Also the window with the last result. */
  async close() { await this.stop(); const { rests } = this; this.rests = null; await rests?.close().catch(() => undefined); }
  async stop() { if (this.running && !this.running.link) this.running.over = true; await this.running?.link?.request("control", { action: "stop" }, 3000).catch(() => undefined); }
}
