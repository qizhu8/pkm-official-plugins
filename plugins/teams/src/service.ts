/**
 * The connection: Microsoft Teams on the web, kept open without a window by the Real Browser plugin (`pkm.realbrowser.app`,
 * which asks the user, holds the browser and lets only this plugin read the page). DESIGN.md, "Connection".
 *
 * `step` looks at what is, and does the next thing. It runs every second while something is under way, else once a minute.
 */
import { runDetached, type PluginContext } from "@pkm/sdk";
import pkg from "../package.json" with { type: "json" };
import { inspect, leaks, WORDS, type Report } from "./check.js";
import { baseOf, Listener, THREAD, usual, type How, type Mode } from "./listen.js";
import { Model } from "./model.js";
import { noteFolders } from "./notes.js";
import { pace } from "./pace.js";
import { Pictures } from "./pictures.js";
import { AUTO, DAYS, SIGN, WHY, type Auto } from "./rules.js";
import { Summaries, type Span } from "./summary.js";
import { attentionOf } from "@pkm/sdk/contracts/attention";
import { Drafts } from "./draft.js";
import { OWN, OwnChat } from "./own.js";
import { bar, counts, findThreads, messages, older, type Messages } from "./page.js";
import { parseLink } from "./link.js";
import { MARK } from "./text.js";
import { kindOfId, lineOf, partIn, routesOf, WAYS, Writer, type Part, type WriteNote, type Written } from "./write.js";
import { chats, QUIET_PAGES, ready, type Look, type Reading, type Ready } from "./read.js";

const TIMER = "look", LOOK_MS = 60_000, LISTEN_MS = pace(15_000), OWN_MS = pace(5_000), SOON_MS = pace(1000);
/** On a sign-in page for this long: Teams wants something of the user. Single sign-on passes through in seconds. */
const SIGN_IN_MS = pace(15_000, 5000);
/** In Teams for this long: the user is done in the window PKM opened, and it goes away. A glimpse of it before the sign-in page does not count. */
const DONE_MS = pace(8_000, 2000), IN_MS = pace(2000);
/** Teams' page is there for this long and no chat is open: it will not open one by itself any more. */
const QUIET_MS = pace(6_000, 1500);
const START_MS = 90_000, NO_LIST_MS = 3 * 60_000, CONNECTING_MS = 15 * 60_000, OPEN_AGAIN_MS = [5_000, 30_000, 5 * 60_000], MEMORY_MS = 10 * 60_000;
/** Teams stores its data in another way than PKM knows, for this long: not just a start. */
const CHANGED_MS = 3 * 60_000;
/** So long at most for one chat to give its older messages. */
const LOAD_MS = 45_000;
/** After this long the check opens no further chats: the page waits five minutes for it. */
const CHECK_MS = 150_000;
/** `missing`: messages that are needed could not be had. */
export interface Loaded { missing: boolean; why?: string; part?: Part; details?: string }
const CHANGED = "pkm.teams/changed", RULES = "pkm.teams/rules";
/** Minutes after a start at which memory is noted for the check, and when Teams is ended for a minute to see what that saves. */
const DIARY = [1, 4, 10, 30, 60], REST_AT = 11, REST_MS = 60_000;
/** "Saves memory": how often it looks, in minutes; how long the page stays for Teams to fetch what is new, and after something was done. */
export const EVERY = [2, 5, 10, 30], FETCH_MS = 20_000, STAY_MS = 90_000;

/** How one start went, for the check: hidden before and after signing in, or as a window. */
export interface Start { at: number; hidden: boolean; end: "list" | "sign-in" | "no list" | "other page"; ms: number; afterSignIn: boolean; cpu?: number }
interface Memory { bytes: number; commit: number | null; rough: boolean; processes: Array<{ type: string; bytes: number }> }
/** Memory at some minutes after a start, and the processor's part since the note before. */
interface Note { minute: number; bytes: number; commit: number | null; rough: boolean; cpu: number | null; processes: string; /** Loaded by the page since it was opened. */ loaded?: number }
interface Kept { on: boolean; since: number; account?: string; starts: Start[]; diary?: { start: number; notes: Note[]; cpu: number; at: number };
  /** Teams ended for a minute: what the browser alone needs, and what coming back costs. */
  rest?: { bytes: number; ms: number; cpu: number; loaded?: number } | "failed"; quiet?: string;
  /** The first minutes with everything that lean.ts of Real Browser leaves out: only a beta measures that, once. */
  full?: Note[];
  /** Open only for a look every so many minutes. */
  every?: number;
  /** The user lets PKM measure memory, for the check. */
  measure?: boolean;
  /** Looks less often. */
  rare?: boolean }
interface Browser {
  version?: string; /** It can give pictures that stand in messages. */ pictures?: boolean;
  access: "off" | "asked" | "allowed" | "denied"; browser: { id: string; name: string } | null; window: "closed" | "hidden" | "yours"; page: "app" | "sign-in" | "other" | "loading" | null;
  since?: number; forSignIn?: boolean; blocked?: boolean; readMarksStopped?: number; allowedAt?: number; stopped?: { at: number; bytes: number | null }; memory?: Memory | null; write?: "off" | "asked" | "allowed" | "denied"; writeSince?: number; sendsStopped?: number; skipped?: number; bytes?: number; cpuSeconds?: number | null;
}
/**
 * `off`; `asked`: waits for the user's yes; `starting`; `on`: Teams shows its chats; `sign-in`: Teams wants the user;
 * `window`: the user has it open; `refused`: signed in with a window but not without one; `no-list`: Teams is open without
 * chats; `asleep`: between two looks; `changed`: its data looks different than PKM knows; `stopped`: PKM closed it, it needed too much memory; `failed`.
 */
export type Phase = "off" | "asked" | "starting" | "on" | "asleep" | "sign-in" | "window" | "refused" | "no-list" | "changed" | "stopped" | "failed";

export interface Options { now?: () => number; /** Tests: only `step` moves on. */ manual?: boolean; platform?: string; sleep?: (ms: number) => Promise<void> }
export class TeamsError extends Error { constructor(readonly reason: string, message: string) { super(message); } }

/** Older ones have too small a page for Teams, and may start the installed Teams. */
const BROWSER = "0.9.2-beta.2";
/** 1.2.3 counts as newer than 1.2.3-beta.9. A Real Browser that does not say its version is older. */
export function enough(have: string | undefined, need = BROWSER): boolean {
  const n = (v: string) => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-\w+\.(\d+))?/.exec(v); return m ? [m[1], m[2], m[3], m[4] ?? Infinity].map(Number) : [0, 0, 0, 0]; }, a = n(have ?? ""), b = n(need), i = a.findIndex((x, i) => x !== b[i]);
  return i < 0 || a[i] > b[i];
}
const FRESH = (): Kept => ({ on: false, since: 0, starts: [] });

export class Connection {
  private readonly now: () => number;
  private kept: Kept | null = null;
  private phase: Phase = "off";
  private denied = false;
  private why = "";
  private seen: Browser | null = null;
  /** The page's kind and since when it is that. */
  private at: { key: string; since: number } = { key: "", since: 0 };
  private counted = "";
  private shown = false;
  private switching = false;
  private noWindow = false;
  private failures = 0;
  private nextOpen = 0;
  private measured = 0;
  private memory: number | null = null;
  /** A chat was open in the page and could not be left. */
  private stuck = 0;
  /** Since when the page of this start is there without an open chat. */
  private quiet = { start: 0, since: 0 };
  private oddSince = 0;
  /** Between two looks, until. */
  private asleep = 0;
  private away: { since: number; why: string } | null = null;
  /** Teams' own page was there since the last sign-in page: the user is signed in, although no chat has arrived yet. */
  private inside = false;
  /** Teams was there since PKM started: then a gap is a reconnection. */
  private known = false;
  /** Something is done with it: it stays open until. */
  private awakeUntil = 0;
  private usedAt = 0;
  private pending = 0;
  /** Opened again in the same browser: since when. */
  private reopened: { browser: number; at: number } | null = null;
  private resting: { since: number; bytes: number; cpu: number; back?: number } | null = null;
  readonly listener: Listener;
  readonly drafts: Drafts;
  readonly own: OwnChat;
  readonly model: Model;
  readonly summaries: Summaries;
  private readonly pictures: Pictures;
  private readonly writer: Writer;
  /** A chat is open in the hidden page for us: `step` keeps away from it. */
  private using: Promise<unknown> | null = null;
  private work: Promise<unknown> = Promise.resolve();
  private test: { at: number; result: Written } | null = null;
  private stepping: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(readonly ctx: PluginContext, private readonly o: Options = {}) {
    this.now = o.now ?? Date.now;
    this.listener = new Listener(ctx, this.now, () => this.changed());
    const sleep = this.sleep;
    this.writer = new Writer({ ctx, now: this.now, sleep, browser: (method, params, deadlineMs) => this.browser(method, params, deadlineMs), run: (fn, args, timeoutMs) => this.run(fn as (...a: any[]) => Promise<any>, args, timeoutMs) });
    this.model = new Model(ctx, this.now, () => this.changed());
    this.pictures = new Pictures({ now: this.now, sleep, browser: (method, params, deadlineMs) => this.browser(method, params, deadlineMs), on: () => this.model.pictures(), sees: () => this.model.sees(),
      ready: async () => { await this.awake(); return this.seen?.pictures === true; },
      open: (chat, work) => this.alone(() => this.keepingUnread(chat, async () => { try { if (!(await this.writer.open(chat, { read: true })).problem) await work(); } finally { await this.writer.leave(); } })) });
    const pictures = this.pictures.of.bind(this.pictures);
    this.drafts = new Drafts(ctx, this.now, {
      read: async (chat, most) => { const l = await this.load(chat, { most: 8 }); return { m: await this.stored(chat, most), loaded: l }; },
      look: async chat => { await this.awake(); const r = await this.looks([baseOf(chat)]); return r.ok ? (await this.looksAt([chat], r.looks))[0] ?? null : null; },
      send: (chat, text, newerThan, may) => this.alone(() => this.keepingUnread(chat, () => this.writer.send(chat, text, { newerThan, may }))),
      pictures,
      account: async () => (await this.all()).account ?? "",
      how: async chat => (await this.listener.at(chat))?.how ?? null,
      push: (_title, body, id) => this.tellPhone(body, id),
    }, this.model, () => this.changed());
    this.summaries = new Summaries(ctx, this.now, {
      read: async (chat, after, deeper) => { const loaded = await this.load(chat, { from: after, deeper }); return { m: await this.run<Messages>(messages, [{ id: chat, mode: "all", after }], 60_000), loaded }; },
      places: async () => { const { looks } = await this.read(await this.listener.ids()); return (await this.listener.state()).chosen.map(c => { const l = looks.find(l => l.id === baseOf(c.id)); return { id: c.id, name: c.name, kind: c.kind, thread: c.thread, read: l?.read ?? 0, at: l?.at ?? 0 }; }); },
      newSince: (id, read) => this.newSince(id, read),
      pictures,
    }, this.model, () => this.changed());
    this.writer.ids = async id => { const m = await this.run<Messages>(messages, [{ id: baseOf(id), mode: "new", after: Number.MAX_SAFE_INTEGER }], 15_000); return m.ok ? { tenant: m.tenant, group: m.group } : {}; };
    this.own = new OwnChat(ctx, this.now, text => this.alone(() => this.writer.send(OWN, text)), () => this.changed(), async since => {
      const a = await this.drafts.answers(since);
      return { sent: a.sent, missed: a.missed.map(m => ({ ...m, why: whyIn(m.why, m.part) })) };
    });
  }
  /**
   * What Teams says about these chats, corrected: the hidden page takes a chat it opened for read, and a mark up to one message for one
   * up to the newest, although Real Browser let neither out. `raw`: what it says since then; when that changes, it is somebody else's.
   */
  private async looks(ids: string[], withSections = false): Promise<Reading> {
    const r = await this.run<Reading>(chats, [ids, withSections], 15_000);
    if (r.ok) for (const l of r.looks) { const c = this.corrected.get(l.id); if (c && c.raw === l.read) l.read = c.real; else if (c) this.corrected.delete(l.id); }
    return r;
  }
  private corrected = new Map<string, { raw: number; real: number }>();
  private one = async (id: string) => { const r = await this.looks([baseOf(id)]); return r.ok ? r.looks[0] ?? null : null; };
  private rawRead = async (id: string) => { const r = await this.run<Reading>(chats, [[baseOf(id)]], 15_000); return r.ok ? r.looks[0]?.read ?? 0 : 0; };
  /** Chats that PKM could not put back to unread. */
  private unrestored = new Map<string, number>();
  private marks = { wished: 0, restored: 0, failed: 0 };
  /**
   * Does something for which a chat has to be open, and puts its unread state back when that was lost by it. The user's own reading wins:
   * a mark that ends before PKM's message was made by them.
   */
  private async keepingUnread<T>(id: string, work: () => Promise<T>): Promise<T> {
    const chat = baseOf(id), before = await this.one(id).catch(() => null), stopped = (await this.browser<Browser>("state")).readMarksStopped ?? 0;
    const result = await work();
    try {
      if (!before || chat === OWN) return result;
      const unread = before.read > 0 && !before.mine && before.at > before.read || !!before.marked, raw = await this.rawRead(id), own = (result as { id?: number } | undefined)?.id ?? 0;
      if (raw <= before.read) return result;
      // Only the hidden page thinks so: nothing went out, nothing is to be put back.
      if (((await this.browser<Browser>("state")).readMarksStopped ?? 0) > stopped && !(own && raw >= own)) { this.corrected.set(chat, { raw, real: before.read }); return result; }
      // Channels have no such mark in Teams.
      if (!unread || !own || raw < own || /@thread\.(tacv2|skype)$/.test(chat)) return result;
      const r = await this.writer.mark(chat, "unread", raw, async () => { const l = await this.one(id); return !!l && (l.marked !== undefined && l.marked !== before.marked || l.read < raw); });
      if (r.state === "sent") { this.marks.restored++; this.unrestored.delete(chat); } else { this.marks.failed++; this.unrestored.set(chat, raw); this.ctx.log.warn(`Teams: a chat was not put back to unread: ${r.why ?? r.state}${r.part ? `, ${r.part}` : ""}`); }
    } catch (error) { this.ctx.log.warn(`Teams: the unread mark: ${String((error as Error).message).slice(0, 200)}`); }
    return result;
  }
  /** The user marks a chat, or the chats of a summary up to the last message it covered. */
  async mark(as: "read" | "unread", p: { id?: string; summary?: string; chat?: string }) {
    if (!await this.mayWrite()) throw new TeamsError("not-allowed", "First allow sending in Needs You");
    const wanted = p.summary ? await this.summaries.covered(p.summary, p.chat) : [{ id: String(p.id), last: 0 }], done = { marked: 0, failed: 0 };
    for (const { id, last } of wanted) {
      const l = await this.one(id), message = last || l?.at || 0;
      // Teams marks channels in another way.
      if (!l || id !== baseOf(id) || /@thread\.(tacv2|skype)$/.test(id)) continue;
      if (as === "read" && l.read >= message && !l.marked) { done.marked++; continue; }
      const raw = await this.rawRead(id), r = await this.alone(() => this.writer.mark(id, as, message, async () => { const now = await this.rawRead(id), n = await this.one(id); return as === "read" ? now >= message : !!n && (n.marked !== l.marked || now < raw); }));
      if (r.state === "sent") { done.marked++; this.marks.wished++; this.unrestored.delete(id); if (as === "read") { const now = await this.rawRead(id); if (now > message) this.corrected.set(id, { raw: now, real: message }); } }
      else done.failed++;
    }
    return done;
  }
  /** Chats whose first message was reached, or that did not give more: not opened again and again. */
  private bottom = new Map<string, number>();
  /**
   * Teams keeps the messages of a chat on this computer only once it was opened here. When some are missing the chat is opened in the hidden
   * page, and moved up until `from` or `most` is reached. `missing`: it could not be done; then nobody may say that there is nothing.
   */
  async load(id: string, need: { from?: number; most?: number; deeper?: boolean }): Promise<Loaded> {
    const state = async () => { const m = await this.since(id, Number.MAX_SAFE_INTEGER); if (!m.ok) throw Object.assign(new Error(m.why), { part: "storage" }); return m; };
    const look = await this.one(id), last = id === baseOf(id) ? look?.at ?? 0 : 0, first = await state();
    if (!last && !first.kept.n && id === baseOf(id)) return { missing: false };
    const enough = (m: Extract<Messages, { ok: true }>) => {
      const k = m.kept, atStart = k.oldest > 0 && (m.created > 0 && k.oldest - m.created < 120_000 || this.bottom.get(id) === k.oldest) || id !== baseOf(id) && k.oldest === Number(id.split(THREAD)[1]);
      // The time in the list may be that of something that is no message, a little later than the last one.
      return k.n > 0 && k.newest >= last - 2000 && (atStart || (need.from !== undefined ? k.oldest <= need.from : k.n >= (need.most ?? 1)));
    };
    if (enough(first) && !need.deeper) return { missing: false };
    // Nothing happened in the time that is asked for.
    if (need.from !== undefined && last && last <= need.from) return { missing: false };
    const note = this.writer.note("load", id);
    this.loading = (await this.listener.at(id))?.name ?? "";
    this.changed();
    try {
      return await this.alone(() => this.keepingUnread(id, async (): Promise<Loaded> => {
       try {
        const { problem, part, tries } = await this.writer.open(id, { read: true });
        note.tries = tries;
        const end = (r: { state: "loaded" | "not-loaded"; why?: string; part?: Part; said?: string }): Loaded => { this.writer.end(note, r); return r.state === "loaded" ? { missing: false } : { missing: true, why: r.why, part: r.part, details: lineOf(note) }; };
        if (problem) return end({ state: "not-loaded", why: problem, part });
        let now = await state(), quiet = 0;
        for (const until = this.now() + LOAD_MS; !enough(now) && this.now() < until && quiet < 4;) {
          const before = `${now.kept.n} ${now.kept.oldest}`, up = now.kept.newest >= last - 2000 && now.kept.n > 0;
          if (up) await this.run(older, [], 10_000);
          await this.sleep(pace(1500, 500));
          now = await state();
          quiet = `${now.kept.n} ${now.kept.oldest}` === before ? quiet + 1 : 0;
        }
        const got = now.kept.n - first.kept.n;
        if (!enough(now) && now.kept.n && now.kept.newest >= last - 2000) { this.bottom.set(id, now.kept.oldest); return end({ state: "loaded", said: `${got} more, no older ones came` }); }
        return enough(now) ? end({ state: "loaded", said: `${got} more` }) : end({ state: "not-loaded", why: "no-messages", said: `${now.kept.n} stored` });
       } finally { await this.writer.leave(); }
      }));
    } catch (error) {
      this.writer.end(note, { state: "not-loaded", why: (error as { reason?: string }).reason === "NOT_READY" ? "not-ready" : "failed", said: String((error as Error).message).replace(/19:\S+/g, "…").slice(0, 120) });
      return { missing: true, why: note.why, part: (error as { part?: Part }).part, details: lineOf(note) };
    } finally { this.loading = ""; this.changed(); }
  }
  private loading = "";
  private stored = (id: string, most = 8) => this.run<Messages>(messages, [{ id, mode: "last", after: 0, most }], 15_000);
  private since = (id: string, after: number) => this.run<Messages>(messages, [{ id, mode: "new", after }], 15_000);
  /** What is newest in each of these. Of a thread: in it, not in its channel. */
  private async looksAt(ids: string[], looks: Look[]): Promise<Look[]> {
    const out: Look[] = [];
    for (const id of ids) {
      const l = looks.find(x => x.id === baseOf(id));
      if (!l) continue;
      if (id === l.id) { out.push(l); continue; }
      const m = await this.since(id, Number.MAX_SAFE_INTEGER);
      // Read in the channel is not read in each of its threads.
      if (m.ok && m.newest) out.push({ id, at: m.newest.id, mine: m.newest.mine, read: 0, from: "" });
    }
    return out;
  }
  /** The hidden page for one thing at a time. */
  private async alone<T>(work: () => Promise<T>): Promise<T> {
    await this.awake();
    while (this.using || this.stepping) await (this.using ?? this.stepping)?.catch(() => undefined);
    if (this.phase !== "on" || this.resting) throw Object.assign(new Error("Teams is not ready in PKM now"), { reason: "NOT_READY" });
    const now = work();
    this.using = now;
    try { return await now; } finally { this.using = null; this.soon(SOON_MS); }
  }
  /** Work of PKM's own, one after the other, not as part of whatever call led here. */
  private later(work: () => Promise<unknown>) { this.pending++; this.work = this.work.then(() => runDetached(async () => { await work(); })).catch(error => this.ctx.log.warn(`Teams: ${String((error as Error).message).slice(0, 200)}`)).finally(() => { this.pending--; }); }
  /** Somebody needs Teams now: between two looks it is opened, and stays a while. */
  private async awake() {
    this.usedAt = this.now();
    this.awakeUntil = this.now() + STAY_MS;
    // Also while its page is opened again for another reason: what the user asked for waits, and is done then.
    if (!["asleep", "starting", "failed"].includes(this.phase) && !this.resting) return;
    const on = () => (this.phase as Phase) === "on" && !this.resting;
    for (const end = this.now() + START_MS; !on() && this.now() < end;) { await this.step(); if (!on()) await this.sleep(SOON_MS); }
  }
  private readonly sleep = (ms: number) => this.o.sleep ? this.o.sleep(ms) : new Promise<void>(resolve => { setTimeout(resolve, ms); });
  /** `full`: with pictures and all, for the comparison. */
  private openIt = (kept: Kept) => this.browser("open", kept.measure ? { full: !kept.full, measure: true } : { full: false });
  /** For the check: ten minutes with everything loaded, a minute with an empty page, an hour as usual. Only when the user asks. */
  async measureMemory() {
    const kept = await this.all();
    Object.assign(kept, { measure: true, every: undefined, full: undefined, rest: undefined, diary: undefined });
    await this.save();
    await this.awake();
    await this.browser("rest");
    this.reopened = { browser: this.seen?.since ?? 0, at: this.now() };
    this.go("starting");
    await this.openIt(kept);
    this.changed();
    this.soon();
  }
  /** Tests: until nothing is under way. */
  async settled() { await this.work; await this.using; }

  private browser = <T>(method: string, params: Record<string, unknown> = {}, deadlineMs = 90_000) => this.ctx.call<T>("pkm.realbrowser.app", method, params, { deadlineMs });
  private async run<T>(fn: (...args: any[]) => Promise<T>, args: unknown[], timeoutMs: number): Promise<T> {
    return (await this.browser<{ result: T }>("run", { script: fn.toString(), args, timeoutMs }, timeoutMs + 15_000)).result;
  }
  private async all(): Promise<Kept> { return this.kept ??= (await this.ctx.store.get<Kept>("connection")).value ?? FRESH(); }
  private save = () => this.ctx.store.commit({ changes: [{ key: "connection", value: this.kept }] });
  /** Tells the page, once for several changes, and only when it would show something else. */
  private changed() {
    if (this.o.manual) return;
    this.telling ??= setTimeout(() => { this.telling = null; void this.tell(); }, 150);
  }
  private telling: ReturnType<typeof setTimeout> | null = null;
  private shows = "";
  private async tell() {
    if (this.stopped) return;
    const now = JSON.stringify({ ...await this.state(), memory: null, listMs: null });
    if (now === this.shows) return;
    this.shows = now;
    await this.ctx.publish("teams.changed", {}, { durable: false }).catch(() => undefined);
  }
  private go(phase: Phase, why = "") {
    if (this.phase === phase && this.why === why) return;
    // One line for every time Teams was away, and why.
    if (this.phase === "on" && phase !== "on") this.away = { since: this.now(), why: phase === "asleep" ? "saves memory" : this.resting ? "memory is measured" : this.seen?.window === "closed" ? "the hidden browser had ended" : this.seen?.window === "yours" ? "the user has it open" : `the page: ${this.seen?.page ?? "unknown"}` };
    else if (phase === "on" && this.away) { if (this.away.why !== "saves memory") this.ctx.log.warn(`Teams was away for ${Math.round((this.now() - this.away.since) / 1000)} s: ${this.away.why}`); this.away = null; }
    if (phase === "on") this.known = true;
    this.phase = phase;
    this.why = why;
    this.changed();
  }

  /** From 0.2.0 and 0.3.x (cards through OneDrive; the own chat through the Teams window): nothing of them is used any more. */
  async migrate() {
    if ((await this.ctx.store.get("form")).value === 4) return;
    const changes: Array<{ key: string; value: unknown }> = [];
    for (let after: string | undefined; ;) {
      const page = await this.ctx.store.list({ limit: 500, ...(after ? { after } : {}) });
      changes.push(...page.entries.map(e => ({ key: e.key, value: null })));
      if (!page.next) break;
      after = page.next;
    }
    if (changes.length) await this.ctx.timers.cancel(TIMER);
    await this.ctx.store.commit({ changes: [...changes, { key: "form", value: 4 }] });
  }

  async start() {
    this.stopped = false;
    if ((await this.all()).on) { this.go("starting"); this.soon(); }
    await this.drafts.wake();
    await this.listener.ids();
    await this.told();
  }
  /** What the update changed for the user: one mark, until they have read it on the page. */
  private async told() {
    const lifted = await this.drafts.lifted(), given = await this.listener.given(), needs = attentionOf(this.ctx);
    if (!lifted && !given) return needs.clear(RULES);
    return needs.raise({ key: RULES, view: "pkm.teams/teams", surface: "auto", severity: "info", count: 1, reason: lifted ? { en: "PKM now always tells you when it answered for you; this can no longer be switched off.", "zh-hans": "PKM 替你回复后，现在一定会告诉你，这一项不能再关闭。" }
      : { en: "Automatic answers now end by themselves, unless you give them more time.", "zh-hans": "自动回复现在到期就会停止，除非你延长时间。" } });
  }
  async noted() { await this.drafts.read(); await this.listener.read(); await this.told(); this.changed(); }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.telling) clearTimeout(this.telling);
    this.telling = null;
  }
  private soon(ms = SOON_MS) {
    if (this.stopped || this.o.manual) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.step(); }, ms);
    this.timer.unref?.();
  }

  // ---- what the user does ----------------------------------------------------------------------------------------------------

  /** `browser`: one of the user's; without it PKM makes one. */
  async connect(browser?: string) {
    this.denied = false;
    const { access } = await this.browser<{ access: string }>("ask", { site: "teams", ...(browser ? { browser } : {}) });
    this.kept = { ...FRESH(), on: true, since: this.now() };
    await this.save();
    await this.ctx.timers.set(TIMER, { everyMs: LOOK_MS });
    this.shown = this.switching = this.inside = false;
    this.failures = this.nextOpen = 0;
    this.go(access === "allowed" ? "starting" : "asked");
    this.soon(0);
  }
  /** After PKM closed it. */
  async reopen() { this.nextOpen = this.failures = 0; this.go("starting"); await this.openIt(await this.all()); this.soon(0); }
  /** Gives the browser back. It stays the user's, with its sign-in. What was chosen and heard goes. */
  async disconnect() {
    await this.browser("end").catch(async error => { if (await this.installed()) throw error; });
    await this.off();
  }
  private async off() {
    await this.listener.clear();
    await this.drafts.clear();
    await this.summaries.clear();
    await this.own.clear();
    this.resting = null;
    this.kept = FRESH();
    await this.save();
    await this.ctx.timers.cancel(TIMER);
    this.stopTimer();
    this.seen = null;
    this.inside = false;
    this.go("off");
    this.changed();
  }
  private stopTimer() { if (this.timer) clearTimeout(this.timer); this.timer = null; }
  /** Teams as a window. `account`: to change the account there; then only the user closes it. */
  async show(account: boolean) {
    this.shown = true;
    this.switching = account;
    try { await this.browser("show"); this.noWindow = false; }
    catch (error) {
      this.noWindow = (error as { reason?: string }).reason === "NO_DISPLAY";
      throw this.noWindow ? new TeamsError("no-window", "This computer cannot show a window") : error;
    }
    if (account) { (await this.all()).account = undefined; await this.save(); }
    this.at = { key: "", since: 0 };
    this.soon(0);
  }
  /** The Real Browser plugin, new enough. */
  private installed = async () => (await this.ctx.providers("pkm.realbrowser.app").catch(() => ({ providers: [] }))).providers.length > 0;

  // ---- the next thing ---------------------------------------------------------------------------------------------------------

  step(): Promise<void> {
    if (this.using) return Promise.resolve();
    return this.stepping ??= this.next().catch(error => {
      this.ctx.log.warn(`Teams: ${(error as Error).message}`);
      this.go("failed", String((error as Error).message).slice(0, 200));
      return this.o.manual ? undefined : this.soon(LOOK_MS);
    }).finally(() => { this.stepping = null; });
  }

  /** Something changed in the browser. A look that is under way may have read the state from before: then one more follows. */
  async poke() { const now = this.stepping; if (now) await now; await this.step(); }

  private async next(): Promise<void> {
    const kept = await this.all();
    if (!kept.on) return;
    await this.endings();
    const now = this.now(), b = this.seen = await this.browser<Browser>("state", now - this.measured > MEMORY_MS || this.due(kept, now) ? { memory: true } : {}, 40_000);
    if (b.memory) { this.measured = now; this.memory = b.memory.bytes; }
    if (b.access === "asked") return this.go("asked");
    if (b.access !== "allowed") {
      this.denied = b.access === "denied";
      return this.off();
    }
    const key = `${b.window}:${b.since ?? ""}:${b.page}`;
    if (this.at.key !== key) this.at = { key, since: now };
    const here = now - this.at.since, start = this.startOf(b), whole = now - (start || now);
    if (b.stopped) return this.go("stopped");
    if (b.window === "hidden" && b.memory && kept.measure) await this.note(kept, b, now);
    if (this.resting) return this.rested(kept, b, now);
    if (this.asleep && b.window === "hidden" && b.page !== "app") {
      if (now < this.asleep && now >= this.awakeUntil) { this.go("asleep"); return this.soon(Math.min(this.asleep - now, LOOK_MS)); }
      this.asleep = 0;
      this.reopened = { browser: b.since ?? 0, at: now };
      this.go("starting");
      await this.openIt(kept);
      return this.soon();
    }
    this.asleep = 0;
    if (b.window === "closed") {
      if (now < this.nextOpen) return this.soon();
      this.go("starting");
      // A browser that keeps going away is not started again and again at once.
      this.nextOpen = now + OPEN_AGAIN_MS[Math.min(this.failures++, OPEN_AGAIN_MS.length - 1)];
      await this.openIt(kept);
      return this.soon();
    }
    if (b.page === "sign-in") this.inside = false;
    if (b.window === "yours") {
      if (!b.forSignIn || this.switching) { this.go("window"); return this.soon(); }
      if (b.page === "app" && here >= IN_MS) this.inside = true;
      this.go(this.inside ? "starting" : "sign-in");
      if (b.page === "app" && here >= DONE_MS) {
        await this.count(kept, b, "list", whole);
        this.go("starting");
        await this.openIt(kept);
      }
      return this.soon();
    }
    this.switching = false;
    if (b.page === "app") {
      const r = await this.run<Ready>(ready, [QUIET_PAGES], 15_000).catch(() => null);
      if (r?.page) {
        if (!this.inside) { this.inside = true; this.changed(); }
        if (r.account && r.account !== kept.account) { kept.account = String(r.account).slice(0, 120); await this.save(); this.changed(); }
      }
      if (r?.page && r.chats > 0) {
        await this.count(kept, b, "list", whole);
        this.failures = 0;
        // Teams opens the last chat by itself: it is left before anything else, and again when it comes back.
        const quiet = r.open ? r.left ? "left" : "no way out" : kept.quiet ?? "none was open";
        if (quiet !== kept.quiet) { kept.quiet = quiet; await this.save(); }
        if (r.open && ++this.stuck < 10) return this.soon();
        if (!r.open) this.stuck = 0;
        if (this.quiet.start !== start || r.open && r.left) this.quiet = { start, since: now };
        if (now - this.quiet.since < QUIET_MS) return this.soon();
        const ruled = Object.keys(await this.listener.sections()).length > 0;
        let ids = await this.listener.ids();
        const read = await this.looks(ids, ruled).catch((error): Reading => ({ ok: false, why: String((error as Error).message).slice(0, 100) }));
        if (!read.ok) {
          this.oddSince ||= now;
          if (now - this.oddSince < CHANGED_MS) return this.soon(LISTEN_MS);
          if (this.phase !== "changed") {
            this.ctx.log.warn(`Teams stores its data differently: ${read.why}`);
            await attentionOf(this.ctx).raise({ key: CHANGED, view: "pkm.teams/teams", surface: "general", severity: "warn", requiresAction: ids.length > 0, reason: { en: "Teams changed. PKM cannot read your chats until an update.", "zh-hans": "Teams 变了。更新之前，PKM 无法读取你的聊天。" } });
          }
          this.go("changed", read.why);
          return this.soon(LOOK_MS);
        }
        if (this.oddSince) { this.oddSince = 0; await attentionOf(this.ctx).clear(CHANGED); }
        if (ruled && await this.listener.moved(read.groups ?? [])) {
          const all = await this.run<Reading>(chats, [null], 60_000);
          if (all.ok) { await this.dropped(await this.listener.follow(all.groups ?? [], all.chats)); ids = await this.listener.ids(); const more = await this.looks(ids); if (more.ok) read.looks = more.looks; }
        }
        const news = await this.listener.hear(read.looks, this.since);
        this.go("on");
        // Read since then, by the user.
        for (const l of read.looks) if ((this.unrestored.get(l.id) ?? Infinity) < l.read) this.unrestored.delete(l.id);
        await this.countNew(read.looks);
        for (const h of news) this.drafts.want(h);
        const places = await this.drafts.places(), { make, fire } = await this.drafts.follow(await this.looksAt(places, read.looks));
        if (fire) this.later(() => this.drafts.fire(fire));
        else if (make) this.later(() => this.drafts.make(make));
        await this.drafts.due();
        if (await this.summaries.due()) this.later(async () => { await this.summaries.make("", "day", true); await this.drafts.due(true); });
        const own = await this.ownChat(b);
        if (kept.every) {
          if (now - this.quiet.since < FETCH_MS || now < this.awakeUntil || this.pending || await this.listener.fresh() || await this.drafts.busy()) return this.soon(SOON_MS * 2);
          await this.browser("rest");
          this.asleep = start + kept.every * 60_000;
          this.go("asleep");
          return this.soon(Math.max(SOON_MS, Math.min(this.asleep - now, LOOK_MS)));
        }
        // Not while the user is busy on the page.
        if (kept.measure && whole > REST_AT * 60_000 && !kept.rest && kept.diary?.notes.length && now - this.usedAt > 2 * 60_000) return this.takeRest(kept, b, now);
        if (own) return this.soon(whole < START_MS ? SOON_MS * 2 : kept.rare ? OWN_MS * 4 : OWN_MS);
        // At first often: a chat may open, or the account be known, a little later than the list.
        return this.soon(whole < START_MS ? SOON_MS * 2 : ids.length ? make ? SOON_MS * 2 : kept.rare ? LOOK_MS : LISTEN_MS : LOOK_MS);
      }
      if (whole > NO_LIST_MS) { await this.count(kept, b, "no list", whole); return this.go("no-list"); }
    } else if (b.page === "sign-in" && here >= SIGN_IN_MS) {
      const before = kept.starts.some(s => !s.hidden && s.end === "list");
      await this.count(kept, b, "sign-in", whole);
      if (before) return this.go("refused");
      if (!this.shown && now - kept.since < CONNECTING_MS) await this.show(false).catch(error => this.ctx.log.warn(`Teams: no window: ${(error as Error).message}`));
      this.go("sign-in", this.noWindow ? "no-window" : "");
      return this.soon();
    } else if (whole > NO_LIST_MS && b.page !== "sign-in") { await this.count(kept, b, "other page", whole); return this.go("no-list"); }
    if (this.phase !== "on" || b.page !== "app") this.go("starting");
    this.soon();
  }

  /** Chats that no section brings any more: nothing is written for them. */
  private async dropped(ids: string[]) { for (const id of ids) await this.drafts.clear(id); }
  /** Where the time for automatic answers is over: said once, to the phone too. */
  private async endings() {
    const over = await this.listener.ends();
    if (!over.length) return;
    const names = over.slice(0, 3).join(", ");
    await this.tellPhone({ en: `PKM no longer answers by itself in ${names}: the time is over. You get drafts now.`, "zh-hans": `期限已到，PKM 不再自动回复 ${names}，改为给你写草稿。` }, `teams-ended-${this.now()}`);
  }
  private async tellPhone(body: { en: string; "zh-hans": string }, requestId: string) {
    const zh = await this.chinese();
    await this.ctx.call("pkm.notify.phone", "send", { title: "Teams", body: zh ? body["zh-hans"] : body.en, group: "teams", requestId }, { deadlineMs: 30_000 }).catch(() => undefined);
  }

  /** Looks for commands in the user's own chat. True while it is switched on. */
  private async ownChat(b: Browser): Promise<boolean> {
    if (await this.own.asking() && b.write !== "asked") {
      await this.own.wait(false);
      if (b.write === "allowed") await this.switchOwn(true);
    }
    if (!await this.own.on()) return false;
    if (b.write !== "allowed") { await this.own.turn(false); return false; }
    const m = await this.run<Messages>(messages, [{ id: OWN, mode: "commands", after: await this.own.cursor() }], 15_000).catch(() => null);
    if (m?.ok && m.newest && m.newest.id > await this.own.cursor()) { const { list, newest } = m; if (list.length) this.awakeUntil = this.now() + STAY_MS; this.later(() => this.own.take(list, newest.id)); }
    return true;
  }
  /** The user switches the own chat on or off. The first time PKM asks for the permission to write. */
  async switchOwn(on: boolean) {
    if (!on) { await this.own.wait(false); return this.own.turn(false); }
    await this.ready();
    if (!await this.mayWrite()) return this.own.wait(true);
    const m = await this.run<Messages>(messages, [{ id: OWN, mode: "commands", after: Number.MAX_SAFE_INTEGER }], 15_000);
    if (!m.ok) throw new TeamsError("changed", `Teams stores its messages differently: ${m.why}`);
    await this.own.turn(true, m.newest?.id ?? 0);
    this.soon(0);
  }
  /** Asks for it when it is not there yet. */
  private async mayWrite(): Promise<boolean> {
    try {
      const { write } = await this.browser<{ write: string }>("ask.write");
      if (this.seen) this.seen.write = write as Browser["write"];
      this.changed();
      return write === "allowed";
    } catch (error) {
      if (/method|not implemented|unknown/i.test((error as Error).message)) throw new TeamsError("old-browser", "Update Real Browser first (Settings › Plugins)");
      throw error;
    }
  }
  /** The first real writing: to the user's own chat. */
  async sendTest() {
    if (!await this.mayWrite()) return;
    this.test = null;
    const result = await this.alone(() => this.writer.send(OWN, `${MARK}test ${new Date(this.now()).toLocaleTimeString("en-GB")} ✓`)).catch((error): Written => ({ state: "not-sent", why: (error as { reason?: string }).reason === "NOT_READY" ? "not-ready" : "failed" }));
    this.test = { at: this.now(), result };
    this.changed();
  }

  // ---- what it costs, for the check ---------------------------------------------------------------------------------------------

  private startOf = (b: Browser) => this.reopened && this.reopened.browser === b.since ? this.reopened.at : b.since ?? 0;
  private minutes = (b: Browser, now: number) => (now - (this.startOf(b) || now)) / 60_000;
  private due(kept: Kept, now: number) {
    const b = this.seen, d = kept.diary, minute = b?.window === "hidden" ? this.minutes(b, now) : 0;
    return !!kept.measure && DIARY.some(m => minute >= m && !(d?.start === this.startOf(b!) && d!.notes.some(n => n.minute >= m)));
  }
  private async note(kept: Kept, b: Browser, now: number) {
    const minute = this.minutes(b, now), m = b.memory!, start = this.startOf(b), same = kept.diary?.start === start;
    // A new start begins a new page, but the full hour of an earlier one is not thrown away for it.
    if (!same && kept.diary?.notes.some(n => n.minute >= 60) || same && kept.diary!.notes.length && !DIARY.some(x => minute >= x && kept.diary!.notes.at(-1)!.minute < x)) return;
    if (minute < 1 || !kept.measure) return;
    const d = same ? kept.diary! : kept.diary = { start, notes: [], cpu: this.reopened?.browser === b.since ? this.cpuThen : 0, at: start };
    const kinds = new Map<string, number[]>();
    for (const p of m.processes) kinds.set(p.type, [...kinds.get(p.type) ?? [], Math.round(p.bytes / 1e6)]);
    const cpu = typeof b.cpuSeconds === "number" ? Math.max(0, b.cpuSeconds - d.cpu) / Math.max(1, (now - d.at) / 1000) : null;
    d.notes.push({ minute: Math.round(minute * 10) / 10, bytes: m.bytes, commit: m.commit, rough: m.rough, cpu, processes: [...kinds].map(([k, list]) => `${k} ${list.join("+")}`).join(", "), loaded: b.bytes });
    d.cpu = b.cpuSeconds ?? d.cpu;
    d.at = now;
    await this.save();
  }
  private cpuThen = 0;
  private async takeRest(kept: Kept, b: Browser, now: number) {
    this.resting = { since: now, bytes: 0, cpu: b.cpuSeconds ?? 0 };
    this.go("starting");
    if (!kept.full) { kept.full = kept.diary!.notes; delete kept.diary; await this.save(); }
    this.resting = { since: now, bytes: 0, cpu: b.cpuSeconds ?? 0 };
    await this.browser("rest");
    this.soon();
  }
  private async rested(kept: Kept, b: Browser, now: number): Promise<void> {
    const r = this.resting!;
    const end = async (rest: Kept["rest"]) => { kept.rest = rest; this.resting = null; await this.save(); this.changed(); this.soon(); };
    if (b.window !== "hidden" || now - r.since > REST_MS * 5) { await this.openIt(kept).catch(() => undefined); return end("failed"); }
    if (!r.back) {
      if (now - r.since < REST_MS) return this.soon();
      const m = await this.browser<Browser>("state", { memory: true }, 40_000);
      Object.assign(r, { bytes: m.memory?.bytes ?? 0, cpu: m.cpuSeconds ?? 0, back: this.now() });
      this.cpuThen = r.cpu;
      this.reopened = { browser: b.since ?? 0, at: this.now() };
      await this.openIt(kept);
      return this.soon();
    }
    const list = b.page === "app" ? await this.run<Ready>(ready, [QUIET_PAGES], 15_000).catch(() => null) : null;
    // The page itself is back: what is stored was there all the time.
    if (!list?.page) return this.soon();
    const m = await this.browser<Browser>("state", { memory: true }, 40_000);
    return end({ bytes: r.bytes, ms: this.now() - r.back, cpu: Math.max(0, (m.cpuSeconds ?? 0) - r.cpu), loaded: m.bytes });
  }

  /** Each start of the browser counts once. */
  private async count(kept: Kept, b: Browser, end: Start["end"], ms: number) {
    const key = `${b.window}:${b.since}`;
    if (this.counted === key) return;
    this.counted = key;
    const hidden = b.window === "hidden";
    kept.starts = [...kept.starts, { at: this.now(), hidden, end, ms: Math.round(ms), afterSignIn: kept.starts.some(s => !s.hidden && s.end === "list") }].slice(-8);
    await this.save();
    this.changed();
  }

  // ---- what the page shows ----------------------------------------------------------------------------------------------------

  async state() {
    const kept = await this.all();
    let browser: "ok" | "missing" = "ok", own: Array<{ id: string; name: string }> = [];
    if (!kept.on) {
      // On Linux a browser that had windows keeps its cookies in the desktop's key store, which a hidden one cannot use.
      if (await this.installed()) own = (this.o.platform ?? process.platform) === "linux" ? [] : (await this.browser<{ browsers: typeof own }>("browsers", {}, 30_000)).browsers.filter(b => /teams/i.test(b.name)).slice(0, 3);
      else browser = "missing";
    }
    const last = kept.starts.filter(s => s.hidden && s.end === "list").at(-1), b = this.seen, asleep = this.phase === "asleep", ready = asleep || b?.window === "hidden" && b.page === "app";
    return { browser, phase: kept.on && this.phase === "off" ? "starting" as const : this.phase, why: this.why, /** Signed in; its chats may not be there yet. */ signedIn: this.inside, notice: { told: await this.drafts.lifted(), ends: await this.listener.given() }, denied: this.denied, account: kept.account ?? "", own, open: b?.window === "yours", uses: b?.browser?.name ?? "", oldBrowser: !!b && !enough(b.version),
      canCheck: kept.on && ready && !this.resting, canList: (this.phase === "on" || asleep) && !this.resting, every: kept.every ?? 0, nextLook: asleep ? this.asleep : null, allowedAt: b?.allowedAt ?? null, listMs: last?.ms ?? null,
      memory: this.memory, needed: b?.stopped?.bytes ?? null,
      /** Until the check has all its figures, in minutes. */
      others: await this.others(), canWrite: (this.phase === "on" || asleep) && !this.resting, write: b?.write ?? "off", writeSince: b?.writeSince ?? null, test: this.test ? { at: this.test.at, result: this.test.result.state === "sent" ? { state: "sent" } : { ...this.test.result, part: partIn(this.test.result.part), details: this.details() } } : null, loading: this.loading, known: this.known, details: this.details(),
      measured: !!kept.rest && !!kept.diary?.notes.some(n => n.minute >= 60), rare: kept.rare === true, wait: kept.measure && !(kept.rest && kept.diary?.notes.some(n => n.minute >= 60)) ? Math.max(1, Math.ceil((kept.rest ? 61 : REST_AT + 64) - (b ? this.minutes(b, this.now()) : 0))) : 0, unrestored: [...this.unrestored.keys()], ...await this.listener.state().then(l => ({ ...l, chosen: l.chosen.map(c => ({ ...c, fresh: this.fresh.get(c.id)?.n ?? null, unloaded: this.fresh.get(c.id)?.missing ?? false })) })), ...await this.own.state(), ...await this.drafts.state(), ...await this.summaries.state(), ...await this.model.state() };
  }

  /** The last thing that did not work, to copy: no name, no text. */
  details = () => { const n = this.writer.notes.filter(n => n.state !== "sent" && n.state !== "loaded").at(-1); return n ? `PKM Teams ${pkg.version}, ${process.platform}\n${new Date(n.at).toISOString()} ${lineOf(n)}` : ""; };
  /** Has the user other computers with PKM? Asked at most once a minute. */
  private async others(): Promise<boolean> {
    if (this.now() - this.asked.at > 60_000) this.asked = { at: this.now(), yes: await this.ctx.call<{ peerTrust?: Record<string, { ownership?: string }> }>("pkm.portal", "trust.list", {}, { deadlineMs: 3000 }).then(r => Object.values(r.peerTrust ?? {}).some(p => p.ownership === "mine"), () => false) };
    return this.asked.yes;
  }
  private asked = { at: 0, yes: false };

  // ---- the chats ----------------------------------------------------------------------------------------------------------------

  /** Every chat, for the page where the user chooses. Read now, given to that page, and not kept. */
  async chats() {
    const read = await this.read(null);
    await this.listener.rename(read.chats);
    const own = await this.since(OWN, Number.MAX_SAFE_INTEGER), names = new Map(read.chats.map(c => [c.id, c.name]));
    const threads = own.ok && own.me ? await this.run<Array<{ id: string; title: string; at: number }>>(findThreads, [{ words: [], most: 30, mine: own.me }], 60_000).catch(() => []) : [];
    // Of pinned and grouped ones also how many are unread, as far as Teams has stored them.
    const near = new Set((read.groups ?? []).flatMap(g => g.ids)), unread = read.chats.filter(c => near.has(c.id) && c.unread).slice(0, 60), looks = unread.length ? await this.looks(unread.map(c => c.id)) : null;
    for (const c of unread) { const l = looks?.ok && looks.looks.find(l => l.id === c.id), m = l ? await this.since(c.id, l.read) : null; if (l && m?.ok && m.kept.newest >= l.at - 2000) c.count = m.list.filter(x => !x.mine).length || undefined; }
    return { chats: read.chats, total: read.total, groups: read.groups ?? [], threads: threads.map(t => ({ ...t, name: `${names.get(baseOf(t.id)) || "?"} › ${t.title}` })) };
  }
  private async read(ids: string[] | null) {
    await this.ready();
    const read = await this.run<Reading>(chats, [ids], 60_000);
    if (!read.ok) throw new TeamsError("changed", `Teams stores its chats differently: ${read.why}`);
    return read;
  }
  /** The threads of a channel, for the page where the user chooses. Read now, given to that page, and not kept. */
  async threads(id: string) {
    await this.ready();
    const m = await this.run<Messages>(messages, [{ id, mode: "threads", after: 0 }], 30_000);
    if (!m.ok) throw new TeamsError("changed", `Teams stores its messages differently: ${m.why}`);
    return { threads: m.threads ?? [] };
  }
  /** The search: threads by their first words, or what a pasted Teams link names. Nothing is opened but by `load`. */
  async find(text: string, load = false) {
    await this.ready();
    const link = parseLink(text), named = async (id: string) => { const { chats } = await this.read(null); return chats.find(c => c.id === baseOf(id)); };
    if (link) {
      if ("why" in link) return { threads: [], link: { why: link.why } };
      const own = await this.since("48:notes", Number.MAX_SAFE_INTEGER);
      if (link.tenant && !(own.ok && own.tenant && own.tenant.toLowerCase() === link.tenant)) return { threads: [], link: { why: "other-company" } };
      const c = await named(link.id);
      if (!c) return { threads: [], link: { why: "no-chat" } };
      // A message in a chat is no thread: the chat is meant.
      const id = c.kind === "channel" ? link.id : baseOf(link.id), root = Number(id.split(THREAD)[1]);
      if (!root) return { threads: [], link: { id, kind: c.kind, name: c.name || "?" } };
      const title = async () => { const t = (await this.threads(id)).threads.find(t => t.root === root); return t && t.title ? t : null; };
      let t = await title();
      if (!t && load) { const l = await this.load(id, { most: 1 }); t = await title(); if (!t) return { threads: [], link: { id, kind: c.kind, name: c.name, missing: true, why: l.why ?? "no-messages", part: partIn(l.part), details: l.details } }; }
      return { threads: [], link: { id, kind: c.kind, name: t ? `${c.name} › ${t.title}` : c.name, ...(t ? {} : { missing: true }) } };
    }
    const words = text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    if (words.join("").length < 3) return { threads: [] };
    const found = await this.run<Array<{ id: string; title: string; at: number }>>(findThreads, [{ words, most: 20 }], 60_000);
    if (!found.length) return { threads: [] };
    const { chats } = await this.read(null), names = new Map(chats.map(c => [c.id, c.name]));
    return { threads: found.filter(f => names.has(baseOf(f.id))).map(f => ({ ...f, title: `${names.get(baseOf(f.id)) || "?"} › ${f.title}`, kind: "channel" })) };
  }
  /** How the user wants one chat, channel or thread. `confirm`: they read what "by itself" means. */
  async listen(id: string, p: Record<string, unknown>) {
    const mode = (["tell", "draft", "auto"] as Mode[]).find(m => m === p.mode), before = await this.listener.at(id), here = before?.id === id ? before : null;
    if (p.mode === "off" || p.mode === "section") {
      await this.drafts.clear(id);
      if (p.mode === "off") await this.listener.put(id, null);
      await this.listener.apart(id, p.mode);
      if (p.mode === "section") { const { groups, chats } = await this.read(null); await this.dropped(await this.listener.follow(groups ?? [], chats)); }
      return;
    }
    if (mode === "auto" && !await this.drafts.agreed()) { if (p.confirm !== true) throw new TeamsError("confirm", "First say yes to automatic answers"); await this.drafts.agree(); }
    if (mode && mode !== "tell" && !await this.mayWrite() && this.seen?.write === "denied") throw new TeamsError("not-allowed", "You did not allow sending");
    let chat = here ? { name: here.name, kind: here.kind } : null;
    if (!chat) {
      // The name comes from Teams, not from the page that asks.
      const c = (await this.read(null)).chats.find(c => c.id === baseOf(id)), root = Number(id.split(THREAD)[1]);
      if (!c) throw new TeamsError("no-chat", "Teams does not have this chat any more");
      const thread = root ? (await this.threads(id)).threads.find(t => t.root === root) : null;
      if (root && !thread) throw new TeamsError("no-chat", "Teams does not have this thread any more");
      chat = { kind: c.kind, name: thread ? `${c.name || "?"} › ${thread.title.slice(0, 60) || "…"}` : c.name || "?" };
    }
    const how: Partial<How> = { ...(mode ? { mode } : {}), ...(typeof p.mention === "boolean" ? { mention: p.mention } : {}), ...(typeof p.all === "boolean" ? { all: p.all } : {}), ...(p.scope === "mine" || p.scope === "all" ? { scope: p.scope } : {}) };
    if (mode === "auto" && !here?.how.auto || p.auto) how.auto = await this.autoOf(p.auto, here?.how.auto);
    if (mode === "tell" || how.auto || mode && mode !== here?.how.mode) await this.drafts.clear(id);
    await this.listener.put(id, chat, how);
    this.soon(0);
  }
  /** A rule for one section of Teams' list, for what is in it and what will be. Never "Answer by PKM": that is one chat at a time. */
  async section(id: string, mode: unknown) {
    if (mode !== "off" && mode !== "tell" && mode !== "draft") throw new TeamsError("not-for-sections", "PKM answers by itself only in single chats that you chose");
    const known = Object.hasOwn(await this.listener.sections(), id);
    if (mode === "off" && !known) return;
    if (mode === "draft" && !await this.mayWrite() && this.seen?.write === "denied") throw new TeamsError("not-allowed", "You did not allow sending");
    const { groups, chats } = await this.read(null);
    if (mode !== "off" && !groups?.some(g => g.id === id)) throw new TeamsError("no-section", "Teams does not have this section any more");
    await this.dropped(await this.listener.rule(id, mode, groups ?? [], chats));
    this.soon(0);
  }
  /** More time for automatic answers in one chat: only the user's click. */
  async extend(id: string, days: unknown) {
    if (!await this.listener.extend(id, typeof days === "number" ? days : DAYS)) throw new TeamsError("no-chat", "PKM does not answer by itself in this chat");
    this.changed();
  }
  private async autoOf(v: unknown, before?: Auto): Promise<Auto> {
    const a = (v ?? {}) as Record<string, unknown>, text = (x: unknown, most: number, or: string) => typeof x === "string" ? x.replace(/[\p{Cc}]+/gu, " ").trim().slice(0, most) : or, num = (x: unknown, min: number, max: number, or: number) => typeof x === "number" && Number.isFinite(x) ? Math.min(Math.max(Math.round(x), min), max) : or;
    const o = before ?? { ...AUTO, sign: await this.chinese() ? SIGN["zh-hans"] : SIGN.en };
    const folders = Array.isArray(a.folders) ? a.folders.map(String) : null, known = folders?.length ? await noteFolders(this.ctx) : [];
    return { instruction: text(a.instruction, 600, o.instruction), sign: text(a.sign, 80, o.sign), waitSec: num(a.waitSec, 10, 1800, o.waitSec), perHour: num(a.perHour, 1, 20, o.perHour), folders: folders ? folders.filter(f => known.includes(f)).slice(0, 5) : o.folders };
  }
  private chinese = async () => /^zh/i.test(String((await this.ctx.call<{ value?: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 5000 }).catch(() => ({ value: "en" }))).value));
  async lookLess(yes: boolean) { (await this.all()).rare = yes || undefined; await this.save(); this.changed(); }
  /** A paused chat: PKM may answer there from now on, or not. */
  async begin(id: string, yes: boolean) { await this.drafts.clear(id); await this.listener.begin(id, yes); this.changed(); this.soon(0); }
  /** Stay open, or open only for a look every so many minutes (0: stay open). */
  async runs(every: number) {
    const kept = await this.all();
    kept.every = EVERY.includes(every) ? every : undefined;
    if (!kept.every && this.asleep) this.awakeUntil = this.now() + STAY_MS;
    await this.save();
    this.changed();
    this.soon(0);
  }
  private async ready() { await this.awake(); if (this.phase !== "on" || this.resting) throw new TeamsError("not-open", "Teams is not ready in PKM now"); }

  /** New is what came after the user's read mark. A thread has none of its own: then after the last summary, or their own last message in it; else a week. */
  private async newSince(id: string, read: number): Promise<number> {
    if (id === baseOf(id) && read) return read;
    const m = await this.since(id, 0), own = m.ok ? m.list.filter(x => x.mine).at(-1)?.id ?? 0 : 0;
    return Math.max(await this.summaries.lastOf(id), own) || this.now() - 7 * 86_400_000;
  }
  /** How many are new on each chosen line, from what is stored. `missing`: more came than Teams has stored here. */
  private fresh = new Map<string, { key: string; n: number; missing: boolean }>();
  private async countNew(looks: Look[]) {
    let some = false;
    for (const c of (await this.listener.state()).chosen) {
      const l = looks.find(l => l.id === baseOf(c.id));
      if (!l) continue;
      const key = `${l.at} ${l.read} ${await this.summaries.lastOf(c.id)}`, before = this.fresh.get(c.id);
      if (before?.key === key) continue;
      const from = await this.newSince(c.id, l.read), m = await this.since(c.id, from);
      if (!m.ok) continue;
      const n = m.list.filter(x => !x.mine).length, missing = c.id === baseOf(c.id) ? l.at > from && !l.mine && m.kept.newest < l.at - 2000 : !m.kept.n;
      this.fresh.set(c.id, { key, n, missing });
      some ||= before?.n !== n || before?.missing !== missing;
    }
    if (some) this.changed();
  }
  /** `deeper`: also what is older than Teams has stored here. */
  async summarize(id: string, span: Span, deeper = false) {
    await this.ready();
    this.summaries.waits(id);
    this.later(() => this.summaries.make(id, span, false, deeper));
  }
  /** "Try it": what somebody might write in this chat, through the same rules and the same model call. Nothing is sent or kept. */
  async tryIt(id: string, text: string, me: boolean) {
    const c = await this.listener.at(id);
    if (!c || c.how.mode === "tell") throw new TeamsError("no-chat", "Choose drafts or automatic answers for this chat first");
    return this.drafts.tryIt(id, c.name, c.how, text, me);
  }

  /** For the check: the left bar, each way to the own chat, and the newest chat of each kind. Nothing is written. */
  private async places(): Promise<Record<string, string | number>> {
    const out: Record<string, string | number> = {}, begun = this.now(), sec = (from: number) => `${((this.now() - from) / 1000).toFixed(1)} s`;
    let first: (typeof WAYS)[number] | null = null;
    for (const way of WAYS) {
      const at = this.now();
      try { const o = await this.writer.open(OWN, { only: way }), p = o.parts; if (!o.problem) first ??= way; out[`way to the own chat, ${way}`] = `${o.problem ? `no, ${o.part ?? o.problem}` : "yes"}, ${sec(at)}; chat buttons ${p.chatApp}, lines ${p.lines}/${p.line}, headers ${p.headers} (${p.whose}), panes ${p.panes}, boxes ${p.boxes}, Send ${p.sends}, box ${p.box === "other" ? "has something" : p.box}`; }
      catch (error) { out[`way to the own chat, ${way}`] = `no, ${(error as { reason?: string }).reason ?? "failed"}, ${sec(at)}`; }
      await this.writer.leave();
      await this.sleep(pace(1000, 200));
    }
    if (first) await this.writer.worked(first);
    const all = await this.run<Reading>(chats, [null], 60_000), newest = all.ok ? all.chats : [];
    const count = async (id: string) => { const m = await this.since(id, Number.MAX_SAFE_INTEGER); return m.ok ? m.kept.n : -1; };
    let stored = 0;
    for (const c of newest.slice(0, 20)) if (await count(c.id) > 0) stored++;
    out["of the 20 newest chats, with messages stored (all looked at)"] = stored;
    const targets = (["person", "group", "meeting", "channel"] as const).flatMap(k => { const c = newest.find(c => c.kind === k); return c ? [[`newest ${k}`, c.id]] : []; });
    const channel = newest.find(c => c.kind === "channel"), t = channel && await this.run<Messages>(messages, [{ id: channel.id, mode: "threads", after: 0 }], 30_000).catch(() => null);
    if (channel && t?.ok && t.threads?.[0]) targets.push(["newest thread there", `${channel.id}${THREAD}${t.threads[0].root}`]);
    for (const [name, id] of targets) {
      if (this.now() - begun > CHECK_MS) { out[`opened, ${name}`] = "not tried: the check took too long"; continue; }
      const at = this.now(), before = await count(id);
      try {
        const way = await this.writer.best(), o = await this.keepingUnread(id, () => this.writer.open(id, { only: way })), p = o.parts;
        await this.sleep(pace(3000, 600));
        out[`opened, ${name}`] = `${o.problem ? `no, ${o.part ?? o.problem}` : "yes"} (${o.tries.map(x => `${x.way} ${x.end}`).join(", ")}), ${sec(at)}; whose ${p.whose}, panes ${p.panes}, boxes ${p.boxes}, Send ${p.sends}, reply buttons ${p.replies}; messages stored before ${before}, after ${await count(id)}`;
      } catch (error) { out[`opened, ${name}`] = `no, ${(error as { reason?: string }).reason ?? "failed"}`; }
      await this.writer.leave();
    }
    const m2 = await this.writer.menuParts(OWN).catch(() => null);
    out["menu of a chat's line: entries, their ids"] = m2 ? `${m2.items}, ${m2.names.join(" ") || "none"}` : "the line was not found";
    await this.writer.leave();
    for (const [k, v] of Object.entries(await this.run(counts, [], 60_000))) out[k] = v;
    return out;
  }

  /** The check: a text to copy. It holds no name, text, id or address; what looks like one stops it. */
  async check(): Promise<{ text: string }> {
    // First: whether the parts for writing are there, in the user's own chat. Nothing is written.
    const left = await this.alone(() => this.run<string[]>(bar as () => any, [], 15_000)), places = await this.alone(() => this.places());
    const kept = await this.all();
    const b = this.seen = await this.browser<Browser>("state", { memory: true }, 30_000);
    if (b.window !== "hidden" || b.page !== "app") throw new TeamsError("not-open", "Teams is not open in PKM now");
    const report = tidy(await this.run(inspect, [WORDS], 60_000)), list = await this.run<Reading>(chats, [null], 60_000).catch((error): Reading => ({ ok: false, why: String((error as Error).message) }));
    report.facts["the list as PKM makes it"] = list.ok ? "ok" : list.why;
    if (list.ok) {
      for (const [how, n] of Object.entries(list.names)) report.facts[`names from ${how}`] = n;
      for (const kind of ["person", "group", "meeting", "channel"]) report.facts[`${kind}: chats, without a name, unread`] = [list.chats, list.chats.filter(c => !c.name), list.chats.filter(c => c.unread)].map(l => l.filter(c => c.kind === kind).length).join(", ");
      for (const [why, n] of Object.entries(list.left ?? {})) report.facts[`list: ${why}`] = n;
      for (const [i, g] of (list.groups ?? []).entries()) report.facts[`list, ${g.pinned ? "pinned" : `group ${i}`}: entries, without a name, without a time${g.cut ? ", maybe cut by Teams" : ""}`] = [g.ids, g.ids.filter(id => !list.chats.find(c => c.id === id)?.name), g.ids.filter(id => !list.chats.find(c => c.id === id)?.at)].map(l => l.length).join(", ");
      report.facts["channels the user shows, others"] = [true, false].map(n => list.chats.filter(c => c.kind === "channel" && (c.near === true) === n).length).join(", ");
      report.facts["without a name, active within a year"] = list.chats.filter(c => !c.name && c.at > this.now() - 365 * 86_400_000).length;
    }
    Object.assign(report.facts, places);
    report.bar = left.slice(0, 60).map(String);
    const bad = leaks(report);
    if (bad.length) {
      this.ctx.log.warn(`Teams check: ${bad.length} lines did not look like structure`);
      throw new TeamsError("not-plain", `The result is not shown: ${bad.length} lines did not look like plain structure. Tell PKM's developers this number.`);
    }
    return { text: textOf(report, kept, b, pkg.version, this.now(), this.writer.notes, this.marks) };
  }
}

/** Why something was not answered, in few words for the own chat. */
function whyIn(why: string, part?: string): { en: string; zh: string } {
  const w = why in WHY ? WHY[why as keyof typeof WHY] : partIn(part) ?? FAILED[why] ?? FAILED.failed;
  return { en: w.en, zh: w["zh-hans"] };
}
const FAILED: Record<string, { en: string; "zh-hans": string }> = {
  "not-loaded": { en: "its messages could not be loaded", "zh-hans": "无法加载消息" }, "no-text": { en: "the message could not be read", "zh-hans": "读不到那条消息" }, model: { en: "the model did not answer", "zh-hans": "模型没有回应" }, limit: { en: "today's limit is reached", "zh-hans": "今天的上限已到" },
  "not-allowed": { en: "sending is not allowed", "zh-hans": "没有允许发送" }, "not-ready": { en: "Teams was not ready", "zh-hans": "Teams 还没准备好" }, stopped: { en: "Teams changed the text", "zh-hans": "Teams 改动了文字" }, failed: { en: "it could not be sent", "zh-hans": "无法发送" },
};
/** Only what a report may hold, whatever the page gave. */
function tidy(r: Report): Report {
  const list = (v: unknown) => Array.isArray(v) ? v.slice(0, 200).map(String) : [];
  const flat = (v: unknown) => Object.fromEntries(Object.entries((v ?? {}) as object).slice(0, 160).map(([k, x]) => [k, typeof x === "number" || typeof x === "boolean" ? x : String(x)]));
  return { page: flat(r?.page), databases: list(r?.databases), stores: list(r?.stores), marks: list(r?.marks), facts: flat(r?.facts) as Report["facts"],
    shapes: Object.fromEntries(["conversations", "folders", "replychains", "people"].map(k => [k, list(r?.shapes?.[k])])) };
}

const mb = (m: { bytes: number; commit?: number | null; rough?: boolean } | null | undefined) => m ? `${Math.round(m.bytes / 1e6)} MB${m.rough ? " (too high: shared memory counted in every process)" : " private"}${m.commit ? `, ${Math.round(m.commit / 1e6)} MB asked for` : ""}` : "unknown";
const some = (n?: number) => n === undefined ? "unknown" : `${(n / 1e6).toFixed(1)} MB`;
/** What staying open costs, and what opening it for each look would. */
function ways(kept: Kept): string[] {
  const n = kept.diary?.notes.find(n => n.minute >= 60) ?? kept.diary?.notes.at(-1), first = kept.diary?.notes[0], r = kept.rest;
  const perHour = n && first && n !== first ? ((n.loaded ?? 0) - (first.loaded ?? 0)) / (n.minute - first.minute) * 60 : undefined;
  return [`stays open: ${n ? `${mb(n)}, processor ${n.cpu === null ? "unknown" : `${Math.round(n.cpu * 3600)} s in an hour`}, loads ${some(perHour)} in an hour; notices after 12 to 30 s, answers to pkm after about 10 s (minute ${n.minute})` : "not yet"}`,
    !r ? "opens for each look: not yet" : r === "failed" ? "opens for each look: did not work" : `opens for each look, every 5 minutes: ${mb({ bytes: r.bytes })} between the looks, then as above for about a minute; page back after ${(r.ms / 1000).toFixed(1)} s and ${Math.round(r.cpu)} s of processor time, so ${Math.round(r.cpu * 12)} s in an hour; loads ${some((r.loaded ?? 0) * 12)} in an hour; everything up to 6 minutes later`];
}
function textOf(r: Report, kept: Kept, b: Browser, version: string, now: number, notes: WriteNote[], marks: { wished: number; restored: number; failed: number }): string {
  const part = (title: string, lines: string[]) => [`## ${title}`, ...(lines.length ? lines : ["nothing found"]), ""];
  const flat = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}: ${v}`);
  return [
    `PKM Teams check ${version}, ${process.platform}. Counts, field names and kinds of values only.`, "",
    ...part("Starts", kept.starts.map(s => `${s.hidden ? "without a window" : "as a window"}${s.afterSignIn ? ", after signing in" : ""}: ${s.end}, ${(s.ms / 1000).toFixed(1)} s, ${Math.round((now - s.at) / 60_000)} minutes ago`)),
    ...part("Memory and processor", [
      `now, ${Math.round((now - (b.since ?? now)) / 60_000)} minutes after the start: ${mb(b.memory)}; left out since the page was opened: ${b.skipped ?? 0} requests (pictures, sound, fonts, reports)`,
      ...DIARY.map(m => { const n = kept.diary?.notes.find(n => n.minute >= m), f = kept.full?.find(n => n.minute >= m); return `after ${m} minutes: ${!kept.measure ? "not measured" : n ? `${mb(n)}, processor ${n.cpu === null ? "unknown" : `${(n.cpu * 100).toFixed(1)} % of one core since the line before`}, loaded ${some(n.loaded)}; ${n.processes}` : "not yet"}${f ? ` | with everything loaded: ${mb(f)}, processor ${f.cpu === null ? "unknown" : `${(f.cpu * 100).toFixed(1)} %`}, loaded ${some(f.loaded)}` : ""}`; })]),
    ...part("Two ways to run", ways(kept)),
    ...part("Left bar and page", r.bar ?? []),
    ...part("What PKM opened and wrote", [`Real Browser: ${b.version ?? "older than 0.9.2"}`, `permission: ${b.write ?? "unknown"}, requests to send that were stopped outside of a write: ${b.sendsStopped ?? 0}`,
      ...notes.map(n => `${Math.round((now - n.at) / 60_000)} minutes ago, ${lineOf(n)}`)]),
    ...part("Not seen by others", [`a chat that Teams opened by itself: ${kept.quiet ?? "unknown"}`, `read marks Teams wanted to send, stopped by PKM: ${b.readMarksStopped ?? 0}`, `marks sent because the user asked: ${marks.wished}; unread put back: ${marks.restored}, not possible: ${marks.failed}`, `another site was stopped: ${b.blocked ? "yes" : "no"}`]),
    ...part("Page", flat(r.page)), ...part("Can the list be made", flat(r.facts)), ...part("Databases", r.databases), ...part("Stores", r.stores),
    ...Object.entries(r.shapes).flatMap(([name, lines]) => part(`Fields of ${name}`, lines)), ...part("Parts of the page", r.marks),
  ].join("\n");
}
