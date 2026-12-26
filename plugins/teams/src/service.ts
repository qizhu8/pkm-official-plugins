/**
 * The control room on one computer: reads the user's own Teams chat through Desktop Control (`pkm.desktop` `teams.*`),
 * and answers each question at most once. DESIGN.md, "Control room".
 *
 * A question is noted before anything else happens with it. `waiting`: nothing was written yet, so it goes on after a
 * restart. `writing`: an answer may be on its way, so after a restart it is never written again.
 */
import { runDetached, type PluginContext } from "@pkm/sdk";
import { attentionOf } from "@pkm/sdk/contracts/attention";
import { noteApproval, numbersFor, otherComputers, thisComputer, type Peer, type Turn } from "./status.js";
import { commandOf, computerText, helpText, nameOf, statusText, unknownText, type Command, type Computer, type Lang } from "./text.js";

const TIMER = "look", LOOK_MS = 60_000, READ_WAIT_MS = 20_000, SOON_MS = 3_000;
/** A question older than this is not answered any more. */
const LIFE_MS = 10 * 60_000;
const OPEN_AGAIN_MS = 5 * 60_000, DIFFERENT_MS = 10 * 60_000, PEERS_MS = 5 * 60_000;
const MOST = 6;
const DIFFERENT = "pkm.teams/different";
const NOT_REPEATED = new Set(["changed", "not-opened", "not-filled", "failed"]);

export type Off = "denied" | "revoked" | "other-computer";
interface Config { on: boolean; since: number; asking?: boolean; off?: Off; other?: string }
interface Question { id: number; seen: number; command: Command; phase: "waiting" | "writing"; tries: number; phoned?: string }
/** How the last question ended: `sent`, `pending`, `unconfirmed`, `phone`, `dropped`, `lost`, or what stopped it. */
export interface Last { id: number; at: number; end: string; why?: string; phone?: string; left?: boolean; locked?: boolean; totalMs?: number; seenMs?: number; times?: Record<string, number> }
interface Window { state: string; since: number; cost?: { reads: number; readMs: number; cpuMs: number } }
interface Access { supported?: boolean; access?: string }
interface Sent { state: string; left?: boolean; locked?: boolean; times?: Record<string, number> }

export interface Options { now?: () => number; sleep?: (ms: number) => Promise<void>; /** Tests: one round at a time (`round`). */ manual?: boolean }
export class TeamsError extends Error { constructor(readonly reason: string, message: string) { super(message); } }

export class ControlRoom {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private running = false;
  private window: Window = { state: "", since: 0 };
  private question: Question | null | undefined;
  private openedAt = 0;
  private peersAt = 0;
  private answered: number[] = [];
  private failed = "";
  private lang: Lang = "en";
  private names: string[] = [];
  private collected: { at: number; all: Computer[] } | null = null;
  private stopped = false;

  constructor(readonly ctx: PluginContext, private readonly o: Options = {}) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? (ms => new Promise(resolve => { setTimeout(resolve, ms).unref?.(); }));
  }

  // ---- what is kept -------------------------------------------------------------------------------------------------------

  private async get<T>(key: string): Promise<T | null> { return (await this.ctx.store.get<T>(key)).value; }
  private put = (changes: Record<string, unknown>) => this.ctx.store.commit({ changes: Object.entries(changes).map(([key, value]) => ({ key, value })) });
  async config(): Promise<Config> { return await this.get<Config>("room") ?? { on: false, since: 0 }; }
  private async configure(next: Config) {
    await this.put({ room: next });
    if (next.on || next.asking) await this.ctx.timers.set(TIMER, { everyMs: LOOK_MS });
    else await this.ctx.timers.cancel(TIMER);
    this.changed();
  }
  private changed() { void this.ctx.publish("teams.changed", {}, { durable: false }).catch(() => undefined); }
  private async ended(last: Last) {
    this.question = null;
    await this.put({ question: null, last });
    this.changed();
  }

  /** From 0.2.0, which sent cards through OneDrive and Power Automate: its records, its folder and its timers go. */
  async migrate() {
    if (await this.get("form") === 3) return;
    const old = await this.get<{ folder?: unknown }>("config"), changes: Array<{ key: string; value: unknown }> = [];
    for (let after: string | undefined; ;) {
      const page = await this.ctx.store.list({ limit: 500, ...(after ? { after } : {}) });
      changes.push(...page.entries.filter(e => !e.key.startsWith("waiting:")).map(e => ({ key: e.key, value: null })));
      if (!page.next) break;
      after = page.next;
    }
    if (old) {
      await this.ctx.call("pkm.permissions", "revoke", {}, { deadlineMs: 10_000 }).catch(error => this.ctx.log.warn(`giving back the old folder: ${(error as Error).message}`));
      await this.ctx.timers.cancel(TIMER);
    }
    await this.ctx.store.commit({ changes: [...changes, { key: "form", value: 3 }, ...(typeof old?.folder === "string" && old.folder ? [{ key: "oldFolder", value: old.folder }] : [])] });
  }

  // ---- turning on and off --------------------------------------------------------------------------------------------------

  private async access(): Promise<{ state: "allowed" | "asked" | "denied" | "off" | "windows-only" | "no-desktop" | "old-desktop" }> {
    try {
      const a = await this.ctx.call<Access>("pkm.desktop", "teams.state", {}, { deadlineMs: 15_000 });
      return { state: a.supported === false ? "windows-only" : (a.access as "allowed") ?? "off" };
    } catch (error) {
      const e = error as Error & { reason?: string };
      if (e.reason === "privilege-required") return { state: "off" };
      return { state: /has no method|unknown method|not implemented/i.test(e.message) ? "old-desktop" : "no-desktop" };
    }
  }

  async turn(on: boolean) {
    const c = await this.config();
    if (!on) {
      await this.ctx.call("pkm.desktop", "teams.end", {}, { deadlineMs: 15_000 }).catch(() => undefined);
      await this.off();
      return;
    }
    if (c.on) return;
    const { state } = await this.access();
    if (state === "windows-only") throw new TeamsError(state, "Teams can be turned on at a Windows computer");
    if (state === "no-desktop" || state === "old-desktop") throw new TeamsError(state, "Desktop Control 0.5.0 or newer is needed");
    if (state === "allowed") return this.begin();
    await this.ctx.call("pkm.desktop", "teams.ask", {}, { deadlineMs: 15_000 });
    await this.configure({ on: false, since: 0, asking: true });
  }
  private async begin() {
    // What was written before is not for us.
    const since = this.now();
    await this.put({ cursor: since, question: null, oldFolder: null });
    this.question = null;
    this.window = { state: "", since };
    this.peersAt = this.openedAt = 0;
    await this.configure({ on: true, since });
    this.start();
  }
  private async off(why?: Off, other?: string) {
    this.question = null;
    await this.put({ question: null });
    await attentionOf(this.ctx).clear(DIFFERENT);
    await this.configure({ on: false, since: 0, ...(why ? { off: why } : {}), ...(other ? { other } : {}) });
  }
  /** After an approval was decided, and now and then: is what the user wants still so? */
  async check() {
    const c = await this.config();
    if (!c.on && !c.asking) return;
    const { state } = await this.access();
    if (c.asking) {
      if (state === "allowed") await this.begin();
      else if (state === "denied" || state === "off") await this.off("denied");
    } else if (state === "denied" || state === "off") await this.off("revoked");
    else this.start();
  }

  /** Only one computer answers: the one turned on last. `name`: the other one. */
  async heard(turn: Turn | null, name: string): Promise<boolean> {
    const c = await this.config();
    if (!c.on || !turn?.on || turn.since <= c.since) return false;
    await this.ctx.call("pkm.desktop", "teams.end", {}, { deadlineMs: 15_000 }).catch(() => undefined);
    await this.off("other-computer", name);
    return true;
  }
  async turnOf(): Promise<Turn> { const c = await this.config(); return { on: c.on, since: c.since }; }

  async noteApproval(a: Record<string, unknown>) {
    await noteApproval(this.ctx, a, this.now());
    if (a.action === "desktop.teams" && a.state !== "pending") await this.check();
  }

  // ---- the loop --------------------------------------------------------------------------------------------------------------

  start() {
    if (this.running || this.stopped || this.o.manual) return;
    this.running = true;
    void runDetached(async () => {
      try { while (!this.stopped && await this.round()) { /* the reading waits */ } }
      catch (error) { this.ctx.log.warn(`control room: ${(error as Error).message}`); }
      finally { this.running = false; }
    });
  }
  stop() { this.stopped = true; }

  /** One look at the chat and what follows from it. False: turned off. */
  async round(): Promise<boolean> {
    const c = await this.config();
    if (!c.on) return false;
    if (this.question === undefined) await this.resume();
    if (this.now() >= this.peersAt) {
      // Two computers may both be on; also learns the names for `pkm <computer>`.
      this.peersAt = this.now() + PEERS_MS;
      if ((await this.collect()) === null) return false;
    }
    if (this.question && !(await this.answer(this.question))) return (await this.config()).on;
    let read;
    const cursor = await this.get<number>("cursor") ?? c.since;
    const after = Math.max(cursor, c.since, this.now() - LIFE_MS), waitMs = this.question ? SOON_MS : READ_WAIT_MS;
    try {
      read = await this.ctx.call<{ state: string; messages?: Array<{ id: number; text?: string }>; delivered?: boolean; cost?: Window["cost"] }>("pkm.desktop", "teams.read",
        { after, known: this.window.state, waitMs }, { deadlineMs: waitMs + 30_000 });
      this.failed = "";
    } catch (error) {
      const e = error as Error & { reason?: string };
      if (e.reason === "not-allowed" || e.reason === "privilege-required") { await this.check(); return (await this.config()).on; }
      if (this.failed !== e.message) this.ctx.log.warn(`reading the own chat: ${this.failed = e.message}`);
      this.seen("failed");
      await this.sleep(SOON_MS * 3);
      return true;
    }
    this.seen(read.state, read.cost);
    if (read.delivered) await this.delivered();
    await this.different();
    if (read.state === "not-open" || read.state === "no-teams") await this.open();
    const messages = (read.messages ?? []).filter(m => Number.isSafeInteger(m.id) && m.id > after).sort((a, b) => a.id - b.id);
    if (messages.length) await this.take(messages, c);
    return true;
  }

  private seen(state: string, cost?: Window["cost"]) {
    const changed = state !== this.window.state && state !== "changed";
    if (changed) this.window = { state, since: this.now() };
    if (cost) this.window.cost = cost;
    if (changed) this.changed();
  }

  /** The user cannot open their chat from the phone. Desktop Control does it only when nobody is there. */
  private async open() {
    if (this.now() < this.openedAt) return;
    const r = await this.ctx.call<Sent>("pkm.desktop", "teams.open", {}, { deadlineMs: 100_000 }).catch(() => ({ state: "failed" }));
    this.openedAt = this.now() + (r.state === "in-use" ? 0 : r.state === "no-teams" ? LOOK_MS : OPEN_AGAIN_MS);
  }

  private async different() {
    const w = this.window;
    if (w.state === "ok") await this.told(false);
    else if (w.state === "different" && this.now() - w.since >= DIFFERENT_MS) await this.told(true);
  }
  private toldOf: boolean | null = null;
  private async told(yes: boolean) {
    if (this.toldOf === yes) return;
    this.toldOf = yes;
    const needs = attentionOf(this.ctx);
    if (!yes) { await needs.clear(DIFFERENT); return; }
    await needs.raise({ key: DIFFERENT, view: "pkm.teams/teams", severity: "warn", requiresAction: true,
      reason: { en: "Teams looks different; PKM stopped reading your own chat", "zh-hans": "Teams 界面变了，PKM 已停止读取你自己的聊天" } });
  }

  /** New messages: each is noted first, so it is looked at once, also after a restart. */
  private async take(messages: Array<{ id: number; text?: string }>, c: Config) {
    const now = this.now(), found: Question[] = [];
    for (const m of messages) {
      const command = m.id > c.since && m.id > now - LIFE_MS && typeof m.text === "string" ? commandOf(m.text, this.names) : null;
      if (command) found.push({ id: m.id, seen: now, command, phase: "waiting", tries: 0 });
    }
    this.answered = this.answered.filter(at => at > now - LIFE_MS);
    // Several at once: the newest counts. A newer one also replaces one that still waits.
    const next = this.answered.length < MOST ? found.at(-1) : undefined;
    await this.put({ cursor: messages.at(-1)!.id, ...(next ? { question: next } : {}) });
    if (!next) return;
    this.answered.push(now);
    this.question = next;
  }

  private async resume() {
    const q = await this.get<Question>("question");
    this.question = null;
    if (!q) return;
    if (q.phase === "writing") await this.ended({ id: q.id, at: this.now(), end: "lost" });
    else this.question = q;
  }

  /** All computers, or null when another one answers from now on. */
  private async collect(): Promise<Computer[] | null> {
    const [here, peers] = await Promise.all([thisComputer(this.ctx, this.now()), otherComputers(this.ctx, await this.turnOf())]) as [Awaited<ReturnType<typeof thisComputer>>, Peer[]];
    for (const p of peers) if (await this.heard(p.turn, p.name)) return null;
    const all: Computer[] = [{ state: "online", here }, ...peers.map(p => p.computer)];
    this.names = all.map(nameOf);
    this.collected = { at: this.now(), all };
    return all;
  }
  private async readLang() {
    const v = await this.ctx.call<{ value: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 3000 }).then(r => r.value, () => null);
    this.lang = typeof v === "string" && v.toLowerCase().startsWith("zh") ? "zh-hans" : "en";
  }

  /** False: turned off meanwhile. */
  private async answer(q: Question): Promise<boolean> {
    if (q.id < this.now() - LIFE_MS) { await this.ended({ id: q.id, at: this.now(), end: "dropped", ...(q.phoned ? { phone: q.phoned } : {}) }); return true; }
    // While it waits for the user to leave, the others are not asked again every few seconds.
    const computers = q.tries && this.collected && this.now() - this.collected.at < LOOK_MS ? this.collected.all : await this.collect();
    if (!computers) return false;
    await this.readLang();
    const lang = q.command.lang ?? this.lang, now = this.now(), numbers = await numbersFor(this.ctx, computers, now), wanted = q.command;
    const one = wanted.kind === "computer" ? computers.find(c => nameOf(c) === wanted.name) : undefined;
    const text = (names: boolean) => one ? computerText(one, numbers, lang, now, names) : wanted.kind === "status" ? statusText(computers, numbers, lang, now, names)
      : wanted.kind === "help" ? helpText(this.names, lang) : unknownText(lang);
    this.question = { ...q, phase: "writing", tries: q.tries + 1 };
    await this.put({ question: this.question });
    let r: Sent;
    try { r = await this.ctx.call<Sent>("pkm.desktop", "teams.send", { text: text(true) }, { deadlineMs: 120_000 }); }
    catch (error) {
      const e = error as Error & { reason?: string };
      if (e.reason === "not-allowed" || e.reason === "privilege-required") { await this.check(); return (await this.config()).on; }
      // It may have been sent.
      this.ctx.log.warn(`answering in the own chat: ${e.message}`);
      await this.ended({ id: q.id, at: this.now(), end: "unconfirmed" });
      return true;
    }
    // Turned off while it was on its way.
    if (!(await this.config()).on) return false;
    const at = this.now(), facts = { id: q.id, at, seenMs: q.seen - q.id, totalMs: at - q.id, ...(r.locked !== undefined ? { locked: r.locked } : {}), ...(r.times ? { times: r.times } : {}), ...(r.left ? { left: true } : {}) };
    this.ctx.log.info(`answer ${r.state}: seen after ${facts.seenMs} ms, ${JSON.stringify(r.times ?? {})}`);
    if (["sent", "pending", "unconfirmed"].includes(r.state)) { await this.ended({ ...facts, end: r.state }); return true; }
    // Nothing was sent. Somebody is there, or something is in the way: the phone, if there is one.
    let phoned = q.phoned;
    if (phoned !== "delivered") phoned = await this.phone(q.id, text(false));
    if (phoned === "delivered") { await this.ended({ ...facts, end: "phone", why: r.state, phone: phoned }); return true; }
    if (r.state === "in-use" && !r.left || NOT_REPEATED.has(r.state) && !r.left && this.question!.tries < 2) {
      this.question = { ...this.question!, phase: "waiting", phoned };
      await this.put({ question: this.question });
      return true;
    }
    await this.ended({ ...facts, end: r.state, phone: phoned });
    return true;
  }

  /** `delivered`, or why not: `none` (no phone set up), `asks` (the user must allow it first), `failed`. */
  private async phone(id: number, body: string): Promise<string> {
    try {
      const r = await this.ctx.call<{ state: string; reason?: string }>("pkm.notify.phone", "send", { title: "PKM", body: body.replace(/^PKM: /, ""), requestId: `teams-${id}` }, { deadlineMs: 30_000 });
      if (["delivered", "partial"].includes(r.state)) return "delivered";
      return r.reason === "source-pending" ? "asks" : r.reason === "no-devices" ? "none" : "failed";
    } catch { return "none"; }
  }

  private async delivered() {
    const last = await this.get<Last>("last");
    if (last && (last.end === "pending" || last.end === "unconfirmed")) await this.put({ last: { ...last, end: "sent" } });
    this.changed();
  }

  // ---- the settings page -----------------------------------------------------------------------------------------------------

  async state() {
    const [c, last, oldFolder, access, phone] = await Promise.all([this.config(), this.get<Last>("last"), this.get<string>("oldFolder"), this.access(),
      this.ctx.call<{ ready?: boolean }>("pkm.notify.phone", "describe", {}, { deadlineMs: 5000 }).then(d => d.ready === true, () => false)]);
    return { on: c.on, asking: c.asking === true && access.state === "asked", off: c.off ?? null, other: c.other ?? null, possible: !["windows-only", "no-desktop", "old-desktop"].includes(access.state), access: access.state,
      window: c.on ? this.window.state : "", cost: c.on ? this.window.cost ?? null : null, waiting: !!this.question, phone, last, oldFolder };
  }
  async forgetOldFolder() { await this.put({ oldFolder: null }); }
}
