/**
 * "Learn a program": the common frame. A session has a program, a limit in credits, one list of functions with their states, one manual (store.ts) and two ways
 * to fill it, which can take turns: `own` (PKM finds out by itself, below) and `with` (he shows and talks), which plugs in with `plugIn`.
 *
 * It runs inside an ordinary task: one permission for the run, limited to this program; his hand stops it at once; Stop ends it. No picture is taken.
 */
import { usedOf } from "./gained.js";
import { randomUUID } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { type ChatMessage, type ChatResult, readChatChunks } from "@pkm/sdk/contracts/model";
import type { DesktopTask } from "./desktop.js";
import { type Control, type Cover, cover, levels, Line, nextOf, usable, usedBy } from "./cover.js";
import { asDepth, Depth, type Estimate, further, nextCosts, timeLeft, type Levels, rootsOf, type Under } from "./depth.js";
import { type Expected, forControls, goOn, question, read, Reading } from "./expect.js";
import { knownOf, named, queue, remap, stepsOf, stored, type Try, untouched } from "./goon.js";
import { about as partOf, type Claim, claims, type Page, Reader, whatItCan } from "./read.js";
import { clean } from "./request.js";
import type { Done } from "./exam.js";
import { examine } from "./exams.js";
import { Loop } from "./loop.js";
import { doubtful, related, signOf } from "./evidence.js";
import { mask, masked } from "./mask.js";
import { type Named, namesOf, type Paper, readNames } from "./names.js";
import { quick, Sweep, Text } from "./sweep.js";
import { dragSaid } from "./drag.js";
import { firstOf, type Purpose, purposeOf, purposeSaid } from "./purpose.js";
import { Strokes } from "./strokes.js";
import { Viewer } from "./viewer.js";
import { type By, change1, type Fn, type Gone, goneOf, idOf, isGone, learn, manual, prove, setData, withoutTheirs } from "./store.js";
import { Content, named1 } from "./content.js";
import { Halt, Lost, type Need, needOf, reasonOf, Interrupted, type Plan, type Say, Stage, type Thing, type Tried } from "./trial.js";
import { fill, words } from "./text.js";
import { timeLine, type Timeline } from "./timeline.js";
import { callUsage, estimateInput } from "./usage.js";

/** The control a function ends with. */
const lastOf = (f: Fn): string | undefined => { const e = (f.machine as { elements?: Array<{ name?: string }> } | undefined)?.elements; return e?.at(-1)?.name; };

export type Mode = "own" | "with";
export interface Item { id: string; name: string; zh?: string; area: string; expect: string; state: "expected" | "trying" | "proven" | "partly" | "absent" | "not-tried" | "blocked"; why?: string; saw?: string; ms?: number; tries: number; by?: By; /** The reason for a person; `why` is the technical one. */ say?: Say; /** What this run did to it: proven for the first time, or once more in a new version. */ is?: "new" | "confirmed" }
export interface Session {
  id: string; /** The version of Desktop Control. */ plugin?: string; app: string; title: string; mode: Mode; state: "asks" | "opens" | "looks" | "reads" | "thinks" | "tries" | "done" | "stopped" | "failed"; why?: string; startedAt: number; endedAt?: number; taskId: string;
  /** In nano credits, as everywhere. */ limit: number; spent: number; calls: number; /** The provider does not say what it cost. */ unpriced?: true; model?: string;
  /** 1 the quick round, 2 the closer look. */ round?: { n: number; done: number; of: number };
  /** How many levels were asked for (0: all), the one it is at, what opens deeper than that, what was left after ten tries without news, and the branch it was for. */ depth?: { of: Levels; at: number; deeper?: number; next?: Levels; closed?: string[]; /** Only written down: it could change what is open. */ kept?: number; under?: Under; /** What the next level costs at least. */ next1?: Estimate };
  /** What people have this program for: what is tried first. */ purpose?: Purpose; /** One small task for each page. */ exams?: Array<Pick<Done, "page" | "task" | "state" | "want" | "got" | "why">>;
  /** The one question that is open: he has to clear something. */ asks?: { id: string; text: string; buttons: Array<{ id: string; label: string; main?: boolean }> } | null;
  /** In a document of his that it was allowed to use something is left that was not there. */ changed?: true;
  things: number; /** Proven when it began, and what this run added; `known`: the look of the last time was good. */ before: number; fresh: number; confirmed: number; known?: true; look?: true; /** Credits for each function proven for the first time. */ each?: number; /** Of all harmless controls, how many a proven function uses, how many were tried at all, and which nobody used. */ cover?: Cover & { tried: number }; /** A small task to try it with. */ example?: { en: string; zh?: string }; /** Where nothing was tried yet, for him to choose. */ next?: string[]; /** Two ways did not work: only when he says so. */ given?: number;
  items: Item[]; /** What is needed to repair it: names, never pictures. */ log: Array<Record<string, unknown>>; /** Where the time went, in seconds. */ time?: ReturnType<Timeline["told"]> & Record<string, unknown>;
}
/** The other way: gets the same session and stage, and gives control back when he says "Go on by yourself". */
export interface With { begin(s: Session, stage: Stage, frame: Frame): Promise<void> }
export interface Frame { changed(): void; /** One function he showed, or PKM found with him, into the list and the manual. */ found(item: Omit<Item, "tries">, steps: string[], check: string, more?: { machine?: unknown; saw?: string; ms?: number }): Promise<void> }
let other: With | null = null;
export const plugIn = (w: With) => { other = w; };
export const modes = (): Mode[] => other ? ["own", "with"] : ["own"];

export interface Chooser { provider: string; model: string; label: string }
const NANO = 1e9;
export { planned } from "./goon.js";

/** His own text, when what PKM typed in it could not be taken back: only in memory, for his click, until the next run or the end of PKM. */
let COPY: { id: string; text: string } | null = null;
export const copyOfHis = (id: string): string | null => COPY?.id === id ? COPY.text : null;

export class Explorer {
  readonly session: Session;
  private readonly stage: Stage;
  private dearest = 0;
  constructor(private readonly ctx: PluginContext, private readonly task: DesktopTask, private readonly model: Chooser, private readonly o: { app: string; title: string; limit: number; mode?: Mode; about?: string; /** Functions he asked for by a click: also one that was given up. */ want?: string[]; /** Only look, try nothing: no credits. */ look?: boolean; /** Look into its maker's pages and others on the web, through Real Browser. */ read?: boolean; readMs?: number; /** Without the quick round (tests of the closer look). */ sweep?: boolean; /** Only the exams of what is known already. */ exam?: boolean; /** How many levels: 3, 5, or 0 for all. */ depth?: Levels; /** "Learn all of this": only this branch, down to its end. */ under?: Under; /** How long he is waited for. */ waitMs?: number }, private readonly changed: () => void) {
    this.stage = new Stage(task);
    if ((o.mode ?? "own") === "own") this.stage.pace = "brisk";
    this.stage.guarded = true;
    this.stage.say = (what, more) => this.note(what, more);
    this.about = o.about ?? "";
    this.depth = new Depth(o.under ? 0 : asDepth(o.depth ?? 3), () => this.stage.things, () => !!this.stage.view, () => this.sorts());
    this.content = new Content(o.app);
    this.stage.may = t => this.depth.opens(t);
    this.stage.keeps = t => this.depth.keeps(t);
    this.reader = new Reader(ctx, (what, more) => this.note(what, more), () => task.final, o.readMs);
    this.session = { id: randomUUID(), plugin: ctx.manifest.version, app: o.app, title: o.title, mode: o.mode ?? "own", state: "asks", startedAt: Date.now(), taskId: task.id, limit: o.limit, spent: 0, calls: 0, things: 0, before: 0, fresh: 0, confirmed: 0, depth: { of: this.depth.of, at: 1, ...(o.under ? { under: o.under } : {}) }, ...(o.look ? { look: true as const } : {}), items: [], log: [], model: model.label };
  }
  private readonly about: string;
  private get told() { return [this.about, this.not && `plan nothing for this, the user does not want it learned: ${this.not}`].filter(Boolean).join(". "); }
  private readonly depth: Depth;
  private readonly content: Content;
  /** His own things among the controls, and what he took out of the manual: neither is tried. */
  private sorts() {
    for (const n of this.content.mark(this.stage.things)) this.his.add(n);
    const all = this.stage.things, low = (t?: string) => (t ?? "").trim().toLowerCase(), by = new Map(all.map(t => [t.k, t]));
    for (const g of this.gone) for (const t of all) if (!t.as && !t.mine && (g.area ? idOf(t.group ?? "") === g.area || !!t.via && idOf(by.get(t.via)?.name ?? "") === g.area : g.functions.some(f => low(lastOf(f)) === low(t.name)))) t.as = "gone";
  }
  private readonly his = new Set<string>();
  private gone: Gone[] = [];
  /** What he does not want learned here, in his words. */
  private not = "";
  /** A model said which controls are his. */
  private async theirs(said?: Record<string, string>) {
    if (said && this.content.add(said, this.stage.things)) { this.depth.again(); this.depth.look(); }
    if (!this.his.size) return;
    const names = [...this.his]; this.his.clear();
    await setData(this.ctx, this.session.app, { elements: this.stored(), content: this.content.known });
    const gone = await withoutTheirs(this.ctx, this.session.app, names, this.content.known[0]?.one ?? "entry");
    this.note("his own things", { kinds: this.content.known.map(k => k.one), of: names.length, gone: gone.length });
  }
  /** The level it is at, on the page and in the bar. */
  private levelAt(n: number) { this.depth.at = Math.max(1, n); if (this.session.depth) this.session.depth.at = this.depth.at; }
  private get deepness() { return { level: this.depth.at, ...(this.depth.of ? { levels: this.depth.of } : {}) }; }
  private paceAt = 0;
  /** With how long the rest takes, at the pace of this round. */
  private pace(done: number, of: number) { const left = timeLeft(done - 1, of, Date.now() - this.paceAt); return { ...this.deepness, ...(left ? { left } : {}) }; }
  private readonly reader: Reader;
  private reading: Promise<Page[]> | null = null;
  private product: { product?: string; maker?: string } = {};
  private version0?: string;
  private note(what: string, more: Record<string, unknown> = {}) { this.session.log.push({ t: Date.now() - this.session.startedAt, what, ...masked(more) }); }
  private is(state: Session["state"], why?: string) {
    // The bar at the program says it from the first moment.
    // Each try says itself what it does; until the first one nothing else is said in between.
    if (state !== "tries") this.task.doing(state === "opens" ? { kind: "open", what: this.session.title } : state === "looks" ? { kind: "look" } : state === "thinks" ? { kind: "think" } : null);
    this.session.state = state; if (why) this.session.why = why; this.changed(); }

  /** He may change his mind while it runs; below what is spent already, it stops before the next function. */
  setLimit(nano: number) { this.session.limit = nano; this.note("limit", { credits: nano / NANO }); this.changed(); }
  /** The next call may cost as much as the dearest so far. */
  private left(more = 0) { return this.session.limit - this.session.spent - more * this.dearest > this.dearest; }
  /** Calls whose price is not known yet. */
  private readonly flying = new Set<Promise<unknown>>();
  private async think(messages: ChatMessage[], most: number, /** What has come so far. */ heard?: (text: string) => void, /** Naming and planning by a list: no long thinking before it. */ quick = false): Promise<string> {
    // Side by side each would find the same money: one that may be too much waits for the price of those before it.
    while (this.left() && !this.left(this.flying.size)) await Promise.race(this.flying);
    if (!this.left()) throw new Limit();
    let landed = () => {};
    const flight = new Promise<void>(done => { landed = done; });
    this.flying.add(flight);
    try { return await this.asked1(messages, most, heard, quick); } finally { this.flying.delete(flight); landed(); }
  }
  private async asked1(messages: ChatMessage[], most: number, heard: ((text: string) => void) | undefined, quick: boolean): Promise<string> {
    const stream = this.ctx.callStream<ChatResult>("pkm.model", "chat", { model: this.model.model, messages, tools: [], maxOutputTokens: most, ...(quick ? { reasoning: { effort: "low" as const } } : {}) }, { provider: this.model.provider, deadlineMs: 180_000 }), at = Date.now();
    const result = await this.task.timed("model", (async () => { for await (const c of readChatChunks(stream as AsyncIterable<Uint8Array>)) if (c.type === "text") heard?.(c.text); return stream.result; })());
    const u = callUsage(result, estimateInput(messages, []), false), cost = u.copilotNanoAiu ?? 0;
    this.task.spend(u);
    this.session.calls++; this.session.spent += cost; this.dearest = Math.max(this.dearest, cost);
    if (u.copilotNanoAiu === undefined) this.session.unpriced = true;
    this.note("model", { ms: Date.now() - at, credits: cost / NANO, input: u.input, output: u.output, said: clean(result.text ?? "", 12_000) });
    return result.text ?? "";
  }

  async run(): Promise<void> {
    const s = this.session;
    COPY = null;
    try {
      this.is("opens");
      const purpose = purposeOf((await manual(this.ctx, s.app))?.data);
      if (purpose) s.purpose = purpose;
      this.stage.mayView = (await manual(this.ctx, s.app))?.data.mayView === true;
      this.stage.know(((await manual(this.ctx, s.app))?.data.elements as never[]) ?? []);
      await this.opens();
      this.is("looks");
      await this.held(() => this.stage.tips((n, of) => { if (n > 1) this.task.doing({ kind: "look", n, of }); }).then(() => undefined));
      const had = await manual(this.ctx, s.app), quiet = usedOf(had).silent; if (quiet.length) await this.task.link.request("silent", { know: quiet.map(id => [/\.exe$/i.test(s.app) ? s.app : `${s.app}.exe`, id]) }, 5000).catch(() => undefined);
      const v = await this.version(), mine = !s.look && s.mode === "own" && this.o.read !== false && !this.o.want?.length;
      // Beside the look: it needs no mouse.
      if (mine && (had?.data.read as { version?: string } | undefined)?.version !== (v.version ?? "")) this.reading = this.reader.pages([`${this.called()} help: all tools and features`, `${this.called()} keyboard shortcuts`, `how to use ${this.called()}`], this.product.maker, 4, 9000).catch(() => []);
      const looked = had?.data.looked as { version?: string } | undefined;
      const before = looked && looked.version === v.version ? stored(had) : [], seen = (n: number) => { s.things = n; this.task.doing({ kind: "look", n }); this.changed(); };
      // Only what stands in the window: menus are opened while the model thinks.
      if (s.look || s.mode === "with") await this.stage.survey(seen, before); else seen((await this.stage.base(before)).length);
      if (this.stage.again) s.known = true;
      const sheet = await this.stage.paper(), paper = !!sheet.paper;
      s.things = this.stage.things.length;
      this.gone = goneOf(had); this.not = String(had?.data.avoid ?? ""); this.content.know(had?.data.content); this.depth.again(); this.depth.look();
      this.note("looked", { looks: { ...this.stage.looks }, app: this.stage.app, paper, sheet: { at: sheet.paper, window: sheet.window, scale: sheet.scale, canvas: this.stage.canvases(sheet.paper) }, things: this.stage.things.map(({ at: _a, rect: _r, size: _s, ...t }) => t) });
      // Where everything is, is known now, whatever becomes of the trials.
      await learn(this.ctx, s.app, { name: s.title, match: [...new Set([s.app, this.stage.app])], ...v });
      await setData(this.ctx, s.app, { elements: this.stored(), looked: { at: Date.now(), ...v, lang: Intl.DateTimeFormat().resolvedOptions().locale } });
      await this.theirs();
      if (s.mode === "with" && other) await other.begin(s, this.stage, this.frame()); else if (!s.look) { await this.own(paper); if (!this.task.final) await this.stage.normal().catch(() => undefined); if (!this.task.final) await this.leaves(); }
      await this.sum();
      const proven = s.items.filter(i => i.state === "proven").length;
      s.endedAt = Date.now();
      this.is("done");
      if (!this.task.final) { const said = s.look ? `${s.things} controls found` : `${s.fresh} new, ${s.before + s.fresh} functions now, ${s.cover?.used ?? 0} of ${s.cover?.of ?? 0} buttons used`; await this.task.end("done", said, `${s.title}: ${said}`); }
    } catch (error) {
      const over = this.task.final && !(error instanceof Limit);
      for (const i of s.items) if (i.state === "trying") i.state = "expected";
      await this.sum().catch(() => undefined);
      s.endedAt = Date.now();
      this.note("ended", { why: (error as Error).message });
      if (error instanceof Ended && !this.task.final) { await this.leaves(); this.is("stopped", error.message); await this.task.end("stopped", error.said); return; }
      if (error instanceof Limit) { if (!this.task.final) await this.leaves(); this.is("stopped", "limit"); if (!this.task.final) await this.task.end("done", "the limit is reached", "The limit is reached. What was learned is kept."); return; }
      this.is(over ? "stopped" : "failed", over ? this.task.record.reason ?? "stopped" : clean((error as Error).message, 300));
      if (!this.task.final) await this.leaves();
      if (!this.task.final) await this.task.end("failed", clean((error as Error).message, 300));
    }
  }
  /** Its own tab is closed; in one of his that it was allowed to use, his text is as it was. */
  private async leaves() {
    await this.stage.leaveTab().catch(() => undefined);
    if (!(await this.stage.putBack().catch(() => false))) { this.hisCopy(); }
  }
  private hisCopy() { this.note("his text is not as it was"); this.session.changed = true; if (this.stage.copy !== null) COPY = { id: this.session.id, text: this.stage.copy }; }
  /** An empty window of the program. What PKM can't make by itself he is asked for. */
  private async opens() {
    let need: Need | null = null;
    try { await this.stage.open(this.session.app); } catch (error) {
      if (error instanceof Halt && !(error instanceof Lost) || error instanceof Interrupted && this.task.final) throw error;
      need = error instanceof Lost ? error.need : "none";
      this.note("could not open", { why: (error as Error).message });
    }
    const full = need ? null : await this.stage.prove();
    if (need || full) await this.needs(need ?? needOf(full!));
  }
  /**
   * Something is in the way that only he can clear. It says so in one line and waits, without a credit; it sees by itself when it is done. It ends by his Stop, and
   * when he does not come for ten minutes: then it is paused, and goes on another time.
   */
  private async needs(need: Need): Promise<void> {
    // The window he handed over has something else in it than PKM left there: his copy is offered, and it goes on somewhere else.
    if (need === "text" && this.stage.handed) { this.hisCopy(); this.stage.elsewhere(); }
    const w = words(this.task.lang).need, app = this.session.title, end = Date.now() + (this.o.waitMs ?? 600_000), seen = await this.stage.windowsNow(), stop = { id: "stop", label: w.stop };
    const buttons = need === "stuck" || need === "further" ? [{ id: "again", label: words(this.task.lang).loop.tryAgain, main: true }, stop] : need === "view" ? [{ id: "view", label: w.yes, main: true }, stop] : need === "closed" ? [{ id: "reopen", label: w.reopen, main: true }, stop]
      : [{ id: "opened", label: need === "none" ? w.itsOpen : w.opened, main: true }, ...(need === "text" && await this.stage.usable() ? [{ id: "use", label: w.use, tip: w.useTip }] : []), ...(need === "paper" || need === "unsure" ? [{ id: "empty", label: w.itIs }] : []), stop];
    let said = fill(w[need], { app }), answer: string | undefined;
    const ask = () => { answer = undefined; void this.task.trail.ask(said, buttons).then(a => { answer = a ?? (this.task.final ? "over" : "found"); }); this.session.asks = this.task.trail.asks; this.changed(); };
    this.note("asks him", { need });
    this.task.doing(null);
    ask();
    for (;;) {
      await new Promise(r => setTimeout(r, 500));
      if (this.task.final) { delete this.session.asks; throw new Halt("the task is over"); }
      if (answer === undefined) {
        if (Date.now() > end) { this.task.trail.unask(); delete this.session.asks; throw new Ended("paused: nobody answered", w.late); }
        if (need === "stuck" || need === "further" || need === "view" || !(await this.stage.found(need === "none" || need === "closed", seen))) continue;
        this.task.trail.unask();
        answer = "found";
      }
      delete this.session.asks; this.changed();
      this.note("he answered", { need, answer });
      if (answer === "stop") throw new Ended("stopped by you", w.stopped);
      if (!(await this.task.myTurn())) throw new Halt("the task is over");
      if (answer === "again") return;
      if (answer === "view") { this.stage.mayView = true; this.stage.heSays(); await setData(this.ctx, this.session.app, { mayView: true }).catch(() => undefined); return; }
      if (answer === "empty") { this.stage.heSays(); return; }
      if (answer === "use") { if (await this.stage.use()) return; ask(); continue; }
      if (answer === "reopen") return this.opens();
      if (answer === "opened" && !(await this.stage.found(false, seen))) { said = fill(w.notYet, { ask: fill(w[need], { app }) }); ask(); continue; }
      // It may have come up with his texts.
      const full = need === "none" || need === "closed" ? await this.stage.prove() : null;
      if (full) return this.needs(needOf(full));
      return;
    }
  }
  /** Does it; when its window is lost, that is cleared first. */
  private async held<T>(act: () => Promise<T>): Promise<T> {
    for (let n = 0; ; n++) try { return await act(); } catch (error) {
      // It led out of the program: noted, and back.
      if (n < 4 && !this.task.final && /is not one of the apps allowed|did not bring .* to the front/.test((error as Error).message)) { this.note("led outside", { why: (error as Error).message }); await this.stage.comeBack(); continue; }
      if (n > 3 || this.task.final || error instanceof Interrupted || error instanceof Halt && !(error instanceof Lost) || error instanceof Limit) throw error;
      const need = error instanceof Lost ? error.need : await this.stage.gone() ? "closed" : null;
      if (!need) throw error;
      this.note("lost", { why: (error as Error).message });
      await this.needs(need);
    }
  }
  private async exams(again = false) {
    const s = this.session;
    try {
      // Controls that came to light in the quick round: the runner reads them from the manual.
      await setData(this.ctx, s.app, { elements: this.stored() });
      const done = await examine({ ctx: this.ctx, app: s.app, title: s.title, version: this.version0, stage: this.stage, think: (m, most) => this.think(m, most, undefined, true), left: () => this.left(), based: () => this.emptied(),
        run: async (goal, limits) => {
          const l = new Loop(this.ctx, this.task, this.model, { app: s.app, goal, limits: { ...limits, nano: Math.min(limits.nano, s.limit - s.spent) }, auto: { here: true, inner: true }, exam: true }, this.task.lang), result = await l.exam();
          s.spent += result.nano;
          return { result, log: l.log };
        },
        note: (what, more) => this.note(what, more), doing: (n, of, page) => { this.task.doing({ kind: "exam", n, of, what: page }); this.changed(); } }, again);
      s.exams = done.map(({ page, task, state, want, got, why }) => ({ page, task, state, want, got, ...(why ? { why } : {}) }));
      await this.held(() => this.based());
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted || error instanceof Limit || this.task.final) throw error;
      this.note("exams ended", { why: (error as Error).message });
    }
    this.changed();
  }
  private stored() { return masked(this.stage.things.filter(t => !(t.mine && t.as))).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t.mine ? { ...t, name: `‹${t.mine}›` } : t.as === "gone" ? { ...t, as: undefined } : t); }
  private async sum() {
    const s = this.session;
    this.note("looks", { ...this.stage.looks });
    if (s.depth) { const n = this.depth.left(this.stage.folded), next = further(this.depth.of), closed = this.stage.things.filter(t => this.depth.closed.has(t.k)).map(t => t.name), kept = this.depth.kept(); Object.assign(s.depth, { deeper: n, ...(n && next !== null ? { next } : {}), ...(closed.length ? { closed } : {}), ...(kept ? { kept } : {}) }); const next1 = n && next !== null && nextCosts(this.stage.things, n, { tried: Math.max(s.cover?.tried ?? 0, s.cover?.used ?? 0), ms: (s.endedAt ?? Date.now()) - s.startedAt, nano: s.spent }); if (next1) s.depth.next1 = next1; }
    const all = (s.endedAt ?? Date.now()) - s.startedAt;
    s.time = { ...this.stage.time.told(all, this.alone), tries: s.items.reduce((n, i) => n + i.tries, 0), perMinute: Math.round(s.fresh / all * 600_000) / 10, papers: this.stage.papers, cleanings: this.stage.cleanings };
    if (s.fresh) s.each = s.spent / s.fresh / NANO;
    if (!this.stage.things.length) return;
    // What came into sight while it was tried belongs to the program, too.
    const m = await setData(this.ctx, s.app, { elements: this.stored(), ...(s.example ? { example: s.example } : {}) });
    this.covered(m.functions);
    s.example ??= m.data.example as Session["example"];
    s.next = untouched(m).slice(0, 5); s.given = queue(m, m.version).given.length;
  }
  private covered(functions: Fn[]) { const all = this.stage.things.filter(t => this.depth.near(t) && !(t.mine && t.as) && t.as !== "gone") as Control[], tried = functions.filter(f => f.state === "proven" || (knownOf(f).tries?.length ?? 0) > 0); this.session.cover = { ...cover(all, functions), tried: usedBy(usable(all), tried).size }; }
  /** As its maker calls it: "Microsoft Paint", so that the pages found are about this one. */
  private called() { const { product, maker } = this.product, name = this.session.title, by = maker?.split(/[\s,]/)[0] ?? ""; return clean([by && !name.toLowerCase().includes(by.toLowerCase()) ? by : "", /windows|operating system|\.exe$/i.test(product ?? "") || !product ? name : product].filter(Boolean).join(" "), 80); }
  private async version(): Promise<{ version?: string }> { const r = await this.task.link.request<{ version?: string; product?: string; maker?: string }>("about", { window: this.stage.window }, 5000).catch(() => null); if (r) { this.product = { product: r.product, maker: r.maker }; this.version0 = r.version; } return r?.version ? { version: r.version } : {}; }

  private item(p: { name: string; zh?: string; area: string; expect: string }): Item {
    const id = `${idOf(p.area) || "other"}/${idOf(p.name)}`, was = this.session.items.find(i => i.name.toLowerCase() === p.name.toLowerCase());
    if (was) return was;
    const made: Item = { id, name: p.name, ...(p.zh ? { zh: p.zh } : {}), area: p.area, expect: p.expect, state: "expected", tries: 0 };
    this.session.items.push(made);
    return made;
  }

  /**
   * PKM by itself, through the whole program. One side asks (what is open, the most useful, then every control nobody used yet, group by group), the other
   * tries: each plan as soon as its text is complete, menus are opened meanwhile. Nobody waits for the other longer than for one plan.
   */
  private async own(paper: boolean) {
    const s = this.session, was = await manual(this.ctx, s.app), doubt = doubtful(was?.functions ?? []);
    for (const f of doubt) await this.again(f.id, "to be checked again: what was seen then could stand for something else");
    if (doubt.length) this.note("to be checked again", { of: doubt.map(f => f.name) });
    const m = doubt.length ? await manual(this.ctx, s.app) : was, q = queue(m, m?.version, this.o.want), only = !!this.o.want?.length, under = this.o.under;
    if (under) { const roots = rootsOf(this.stage.things, under, m?.functions ?? []); this.note("branch", { name: under.name, roots: this.stage.things.filter(t => roots.has(t.k)).map(t => t.name) }); if (!roots.size) throw new Error(`nothing called “${under.name}” stands in this window`); this.depth.only(roots); }
    /** In a branch only its functions. */
    const its = (f: Fn) => { if (!under) return true; const p = this.planOf(f), ks = p ? named(p) : []; return (under.fn ? f.id === under.fn : idOf(f.area) === under.area) || ks.length > 0 && ks.every(k => this.stage.things.some(t => t.k === k && this.depth.fits(t))); };
    s.before = (m?.functions ?? []).filter(f => f.state === "proven").length;
    this.covered(m?.functions ?? []);
    if (m?.functions.length) this.note("goes on", { sure: q.sure.length, check: q.check.length, ready: q.ready.length, open: q.open.length, given: q.given.length, lookedBefore: this.stage.again, cover: s.cover });
    for (const f of q.sure) { const p = this.planOf(f); if (p) this.stage.knows(p); }
    if (this.o.exam) return this.exams(true);
    // Nothing of this costs a credit.
    const mine = (all: Fn[]) => only ? all.filter(f => this.o.want!.includes(f.id)) : all.filter(its), have = mine([...q.check, ...q.ready]), lost = have.filter(f => !this.planOf(f)), line = new Line<Plan>();
    for (const f of lost) { this.item({ name: f.name, zh: f.labels[0], area: f.area, expect: f.sentence }); if (f.state === "proven") await this.notNow(f, "one of its controls is not there in this version"); }
    line.push(...have.flatMap(f => this.planOf(f) ?? []));
    // Used by a function already, proven or given up: not asked for again.
    for (const f of m?.functions ?? []) { const p = this.planOf(f); if (p) this.took(p); }
    for (const t of usedBy(this.stage.things as Control[], (m?.functions ?? []).filter(f => f.state === "proven" || (knownOf(f).tries?.length ?? 0) > 1))) if (t.k) this.asked.add(t.k);
    // Everything that shows at once comes first, without a word of a model for each.
    // In a text of his nothing is tried in bulk: a sample would stand in the place of his words.
    if (!only && this.o.sweep !== false && !this.stage.handed) await this.quickly(paper);
    // What was proven just now is used for a small task on each page (exams.ts).
    if (!only && this.o.sweep !== false && this.session.fresh) await this.exams();
    let failed: unknown;
    const asking = this.asks(paper, line, [...mine(q.open), ...lost], only, !under && !m?.functions.length && !s.items.length).catch(e => { failed = e; }).finally(() => line.close());
    await this.work(line, true);
    await asking;
    if (failed && !(failed instanceof Limit && s.calls)) throw failed;
    if (!s.items.length && !m?.functions.length) throw new Error("The model gave no plan that could be carried out.");
    if (this.o.read !== false && this.left()) await this.lookUp(paper);
    if (failed) throw failed;
  }
  /**
   * The quick round. The naming question runs beside it, one for a window; a control is pressed before the answer is there. Then what one opening shows, then
   * what opens from there. Functions of which every control did what is claimed are proven; the others wait for the closer look with what was seen.
   */
  private async quickly(paper: boolean) {
    const s = this.session, stage = this.stage, sweep = new Sweep(stage, (w, m) => this.note(w, m)), kind: Paper = stage.view ? "view" : await sweep.paper(paper, await stage.hasPage()), had = new Set(this.asked);
    const views = kind === "view" ? new Viewer(stage, stage.view!, (w, m) => this.note(w, m)) : null;
    if (views) await views.begin();
    const lines = kind === "text" ? new Text(stage, (w, m) => this.note(w, m)) : null;
    if (kind === "none" || lines && !(await lines.fill())) return;
    const strokes = kind === "drawing" ? new Strokes(stage, (w, m) => this.note(w, m), n => { this.task.doing({ kind: "quick", n: done + n, of, ...this.aim(), ...this.pace(done + n, of) }); s.round = { n: 1, done: done + n, of }; this.changed(); }) : null, tool = strokes ?? lines ?? views ?? sweep, hits = (strokes ? strokes.marks : lines ? lines.marks : views ? views.marks : sweep.hits) as Map<string, unknown>;
    const names: Named[] = [], by = new Map<string, Thing>(), asking: Array<Promise<void>> = [], from = Date.now();
    let failed: unknown, done = 0, of = 0, first = true;
    this.paceAt = Date.now();
    const settle = async (last = false) => {
      for (const n of [...names]) {
        const ks = Object.keys(n.of).filter(k => stage.things.some(t => t.k === k));
        if (!last && (!ks.every(k => hits.has(k)) || Object.values(n.of).some(c => /^(keeps|recalls|forgets|bracket|fits)/i.test(c)))) continue;
        names.splice(names.indexOf(n), 1);
        if (strokes) for (const k of ks) await safe(() => strokes.tell(stage.things.find(t => t.k === k)!, n.of[k]), k);
        else if (lines) for (const k of ks) await safe(() => lines.tell(stage.things.find(t => t.k === k)!, n.of[k]), k);
        else if (!views) for (const k of ks) await safe(() => sweep.tell(stage.things.find(t => t.k === k)!, n.of[k], by), k);
        await this.settled(n, ks, tool);
        this.covered((await manual(this.ctx, s.app))?.functions ?? []);
      }
    };
    const kindOf = new Map<string, string>();
    /** What goes wrong with one control is left to the closer look; it is not the end of the round. */
    this.number = kind === "number";
    const safe = async (act: () => Promise<unknown>, of: string) => { try { await this.held(act); } catch (e) { if (e instanceof Halt || e instanceof Interrupted || e instanceof Limit || this.task.final) throw e; this.note("left for later", { of, why: (e as Error).message }); await this.held(() => stage.home()).catch(() => undefined); } if (kind !== "number") await this.based(); };
    const fits = (k: string) => { const t = stage.things.find(x => x.k === k); return !!t && quick(t); };
    const ask = (use: Thing[]) => { const parts: Thing[][] = [];
      // A group stays together: its controls are one function more often than not.
      for (const g of groupsOf(use)) if (parts.length && parts.at(-1)!.length + g.length <= 14) parts.at(-1)!.push(...g); else for (let i = 0; i < g.length; i += 16) parts.push(g.slice(i, i + 16));
      for (const part of parts) { const f = first; first = false; asking.push(this.think(namesOf(s.title, part, kind, f, f ? { product: this.called(), others: stage.things.filter(t => !part.includes(t) && t.name && t.role !== "window").map(t => masked(t).name) } : {}), 6000, undefined, true).then(async text => { const r = readNames(text); await this.theirs(r.content); r.functions = r.functions.filter(f => !isGone({ data: { gone: this.gone, avoid: this.not } } as never, f)); if (r.about) this.says = r.about; if (r.example) s.example ??= r.example; if (r.what) void this.meant({ what: r.what, goals: r.goals.map(g => ({ ...g, with: g.with.map(w => stage.things.find(t => t.k === w)?.name ?? w) })) }); for (const n of r.functions) { const had = names.find(x => x.name.toLowerCase() === n.name.toLowerCase()); if (had) Object.assign(had.of, n.of); else names.push(n); } for (const n of r.functions) for (const [k, c] of Object.entries(n.of)) { kindOf.set(k, c.trim().toLowerCase()); const t = stage.things.find(x => x.k === k); if (t && !by.has(c.trim().toLowerCase())) by.set(c.trim().toLowerCase(), t); } }).catch(e => { failed ??= e; })); } };
    this.is("tries");
    for (let level = 0; level < this.depth.levels; level++) {
      this.depth.look();
      const near = levels(stage.things), use = usable(stage.things).filter(t => near(t) === level && !had.has(t.k) && this.depth.fits(t));
      this.levelAt(level + 1);
      if (use.length) ask(use);
      const todo = use.filter(quick);
      of += todo.length;
      if (strokes && todo.length) {
        // Where one of several is chosen (tools, shapes, colours) each is drawn with; what stands alone is tried on what was drawn.
        const groups = level ? [] : groupsOf(todo).flatMap(g => [...new Set(g.map(t => `${t.role}|${!!t.state}`))].map(r => g.filter(t => `${t.role}|${!!t.state}` === r)))
          // Plain buttons that say nothing of being chosen are operations, each on its own.
          .filter(g => g.length > 2 && (g[0].role !== "button" || !!g[0].state)), made = new Set(groups.flat());
        await this.held(() => strokes.makers(groups));
        done += made.size;
        if (!level) await this.held(() => strokes.learnSizes());
        await settle();
        for (const left = todo.filter(t => !made.has(t)); left.length;) { const [t] = left.splice(this.wanted(left), 1); this.task.doing({ kind: "quick", n: ++done, of, ...this.aim(), ...this.pace(done, of) }); s.round = { n: 1, done, of }; await safe(async () => { if (!strokes.marks.get(t.k)?.why) await strokes.alone(t); }, t.name); this.changed(); }
        await settle();
      } else for (const left = [...todo]; left.length;) {
        const [t] = left.splice(this.wanted(left), 1);
        if (!this.depth.fits(t)) { done++; continue; }
        this.task.doing({ kind: "quick", n: ++done, of, ...this.aim(), ...this.pace(done, of) });
        s.round = { n: 1, done, of };
        await safe(async () => { if ((hits.get(t.k) as { why?: string } | undefined)?.why) return; for (let n = 0; ; n++) try { return void await (views ? views.alone(t) : lines ? lines.alone(t) : sweep.number(t)); } catch (e) { if (!(e instanceof Interrupted) || n > 4 || !(await this.task.myTurn())) throw e; } }, t.name);
        this.news(t.k, !(hits.get(t.k) as { none?: true } | undefined)?.none);
        await settle();
        this.changed();
      }
      while (stage.waits(level) && await this.held(() => stage.more(level))) { s.things = stage.things.length; this.changed(); }
      for (const t of use) if (!hits.has(t.k)) { const kids = stage.things.filter(x => x.via === t.k).map(x => x.name); if (kids.length) hits.set(t.k, { k: t.k, ms: 0, told: [], opened: kids }); }
      await settle();
      this.depth.look();
      const deeper = levels(stage.things);
      if (!stage.things.some(t => deeper(t) > level)) break;
    }
    this.is("thinks");
    await Promise.all(asking);
    if (views) await this.held(() => views.homes(this.ofView(views, kindOf)));
    await settle(true);
    if (views && !this.o.under) await this.held(() => this.inView(views));
    if (lines) await this.held(() => lines.clean());
    if (strokes) { this.strokes = strokes; await this.held(() => strokes.clean().then(() => undefined)); }
    const now = await stage.look(), was = (stage.begin ?? []).filter(b => !/\d/.test(b.name)), other = was.filter(b => !now.some(x => x.role === b.role && x.name === b.name && x.state === b.state)).map(b => b.name);
    this.note("quick round", { ...(other.length ? { "not as it was": other.slice(0, 8) } : {}), seconds: Math.round((Date.now() - from) / 100) / 10, controls: done, proven: s.fresh, aside: ([...hits.values()] as Array<{ k: string; none?: true }>).filter(h => h.none).map(h => stage.things.find(t => t.k === h.k)?.name) });
    if (failed && !s.items.length) throw failed;
  }
  /** What brings a view back, and what the mouse does in it. */
  private ofView(views: Viewer, claims: Map<string, string>) { const all = this.stage.things; return all.filter(t => quick(t) && claims.get(t.k) === "fits").concat(all.filter(t => quick(t) && claims.get(t.k) === "view" && !!views.marks.get(t.k)?.view)); }
  private async inView(views: Viewer) {
    const s = this.session;
    await views.mouse();
    const n = views.habits.filter(h => h.part > .002 && !/^the same/.test(h.does));
    for (const h of n) {
      const i = this.item({ name: `View: ${h.name}`, zh: `画面：${h.zh}`, area: "Mouse in the view", expect: `${h.name[0].toUpperCase()}${h.name.slice(1)} in the view: ${h.does}.` });
      i.tries++; i.state = "proven"; Object.assign(i, { saw: `${h.does} (${(h.part * 100).toFixed(1)} % of the view)`, by: "pkm" as By, is: "new" as const });
      s.fresh++;
      await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, labels: [i.zh!], sentence: i.expect, steps: [`${h.name[0].toUpperCase()}${h.name.slice(1)} in the view`], check: `the view: ${h.does}`, by: "pkm", state: "partly", machine: { kind: "now", habit: h } }] });
      await prove(this.ctx, s.app, i.id, { saw: i.saw!, ms: 500, version: this.version0 });
    }
    const none = views.habits.filter(h => h.part <= .002 || /^the same/.test(h.does)).map(h => h.name);
    await setData(this.ctx, s.app, { mouse: Object.fromEntries(views.habits.map(h => [h.name, h.does])) });
    if (none.length) this.note("does nothing here", { habits: none });
    this.changed();
  }
  /** What the program is for: his own line stays; a new one of the model is kept for the next time. */
  private async meant(p: Purpose) {
    if (this.session.purpose?.by === "you") return;
    this.session.purpose = p; this.changed();
    await setData(this.ctx, this.session.app, { purpose: p }).catch(() => undefined);
  }
  private aim() { const p = this.session.purpose; return p ? { what: purposeSaid(p, this.task.lang) } : {}; }
  /** He changed it while it runs. */
  aims(p: Purpose) { this.session.purpose = p; this.note("he said what it is for", { goals: p.goals.length }); this.changed(); }
  /** Which of these belongs to the first goal that still has one; else the first. */
  private wanted(left: Thing[]): number {
    return Math.max(0, firstOf(left.map(t => t.name), this.session.purpose?.goals ?? []));
  }
  /** One function of the quick round: what each of its controls showed, against what is claimed. */
  private async settled(n: Named, ks: string[], sweep: Sweep | Strokes | Text | Viewer) {
    const things = this.stage.things, all = ks.map(k => ({ t: things.find(x => x.k === k)!, v: sweep.verdict(things.find(x => x.k === k)!, n.of[k]), h: (sweep instanceof Sweep ? sweep.hits : sweep.marks).get(k) as { ms: number } | undefined })), yes = all.filter(x => x.v.yes), no = all.filter(x => x.v.yes === false), best = yes[0];
    const i = this.item({ name: n.name, ...(n.zh ? { zh: n.zh } : {}), area: n.area, expect: n.sentence });
    if (n.kind === "yours" || n.kind === "outside") { i.state = "not-tried"; i.why = n.kind === "yours" ? "needs you" : "reaches outside of the program"; for (const k of ks) this.asked.add(k); await learn(this.ctx, this.session.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], sentence: i.expect, state: "new", why: i.why, machine: { kind: n.kind, refused: true, elements: this.elementsOf(ks) } }] }); return; }
    i.tries++;
    // Nothing that tells: left to the closer look, which asks for a plan with what these controls need.
    if (!all.some(x => x.v.plan) || !yes.length && !no.length) { this.note("put aside", { name: n.name, of: all.map(x => ({ name: x.t.name, claim: n.of[x.t.k], ...x.h })) }); i.state = "expected"; this.session.items.splice(this.session.items.indexOf(i), 1); return; }
    const from = best ?? no[0] ?? all.find(x => x.v.plan)!, plan: Plan = { name: n.name, ...(n.zh ? { zh: n.zh } : {}), area: n.area, expect: n.sentence, ...from.v.plan! }, good = !!best && !no.length && yes.length >= all.length * .8;
    const size = sweep instanceof Strokes && ks.length === 1 ? sweep.sizes.get(ks[0]) : undefined, saw = (good ? yes : [...no, ...yes]).map(x => x.v.saw).filter(Boolean).slice(0, 4).concat(size ? [size.kind === "line" ? `both ends within ${Math.max(1, Math.ceil(size.px))} px of where they should be` : `asked for ${size.asked.join(" × ")} px it became ${size.became.join(" × ")}`] : []).join("; ");
    if (good) for (const x of yes) this.asked.add(x.t.k);
    await this.record(plan, i, { verdict: good ? "proven" : "not-seen", saw, before: "", back: "nothing to undo", ms: all.reduce((sum, x) => sum + (x.h?.ms ?? 0), 0), ...(good ? {} : { why: no.map(x => x.v.why).filter(Boolean).slice(0, 2).join("; ") || `only ${yes.length} of ${all.length} did what was expected`, say: { is: "nothing" as const } }) }, { kind: n.kind, elements: this.elementsOf(ks), ...(ks.length > 1 ? { tried: { n: yes.length, of: all.length } } : {}), ...(size ? { drag: size } : {}) });
    if (size && good) await learn(this.ctx, this.session.app, { functions: [{ name: i.name, area: i.area, drag: dragSaid(size) }] });
  }
  private elementsOf(ks: string[]) { const all = this.stage.things, use = new Set(ks); for (const k of ks) for (let t = all.find(x => x.k === k); t?.via; t = all.find(x => x.k === t!.via)) use.add(t.via); return masked(all.filter(t => use.has(t.k)).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t)); }
  /** The plan of a function with today's numbers. */
  private planOf(f: Fn): Plan | null { const k = knownOf(f), p = k.plan && remap(k.plan, k.elements ?? [], this.stage.things); return p ? { ...p, name: f.name, area: f.area, expect: f.sentence, ...(f.labels[0] && !p.zh ? { zh: f.labels[0] } : {}) } : null; }
  /** Controls that belong to a function, or were asked for: each once in a run. */
  private readonly asked = new Set<string>();
  private took(p: Plan) { const all = this.stage.things; for (const k of named(p)) for (let t = all.find(x => x.k === k); t && !this.asked.has(t.k); t = t.via ? all.find(x => x.k === t!.via) : undefined) this.asked.add(t.k); }
  /** Ten tries in a row that brought nothing new: that branch is left. */
  private news(k: string, good: boolean) { const left = this.depth.tried(k, good); if (left) this.note("nothing new", { branch: left }); }
  private busy = false;
  /** Openings of this level may be opened now; what they show is the next one. */
  private level = 0;

  /** The trying side. `menus`: with nothing to try it opens the next menu instead of waiting. */
  private async work(line: Line<Plan>, menus = false) {
    try {
      this.paceAt = Date.now();
      for (let n = 0, since = 0; ;) {
        if (this.session.spent > this.session.limit) throw new Limit();
        // Openings have their turn between the trials, too: one for three.
        const opens = menus && this.stage.waits(this.level), p = opens && since >= 3 ? undefined : line.take();
        since = p ? since + 1 : 0;
        if (p) { this.busy = true; this.now = { n: ++n, of: n + line.length }; if (this.session.state !== "tries") this.is("tries"); await this.attempt(p); this.busy = false; line.push(); continue; }
        if (opens) { if (await this.held(() => this.stage.more(this.level))) { this.session.things = this.stage.things.length; this.changed(); } line.push(); continue; }
        if (line.closed) return;
        if (this.session.state !== "thinks") this.is("thinks");
        const at = Date.now(); await line.change(); this.alone += Date.now() - at;
      }
    } catch (error) { line.close(); throw error; } finally { this.busy = false; }
  }
  /** The asking side, one group ahead of the other. */
  private async asks(paper: boolean, line: Line<Plan>, open: Fn[], only: boolean, first: boolean) {
    const s = this.session, all = () => this.stage.things, tools = (fs: Fn[]) => fs.filter(f => f.state === "proven").flatMap(f => { const p = this.planOf(f); return p ? [{ name: f.name, steps: p.steps }] : []; }).slice(0, 24);
    const known = async () => (await manual(this.ctx, s.app))?.functions ?? [], over = () => line.closed || this.task.final;
    const again = async (some: Fn[]) => { const now = await known(); await this.batch(line, goOn(s.title, all(), paper, { tools: tools(now), open: some.map(f => ({ name: f.name, expect: f.sentence, tried: (knownOf(f).tries ?? []).map(t => ({ steps: t.steps, saw: t.why ?? t.saw })), ...(knownOf(f).claim ? { said: knownOf(f).claim!.said } : {}) })), have: [], fresh: 0, areas: [], about: this.told }), some); };
    if (first) await this.batch(line, question(s.title, all(), paper, 8, this.told));
    const answered = new Set<string>();
    for (let round = 0; round < 2 && open.length; round++) {
      while (open.length && !over()) { await line.below(4); const some = open.splice(0, 10); await again(some); }
      // Of some it said nothing: once more, in smaller company.
      if (!round) open = [...this.unsaid].filter(f => !answered.has(f.id) && !!answered.add(f.id)); this.unsaid.clear();
    }
    if (only) return;
    while (!over()) {
      await line.below(4);
      this.depth.look();
      const use = nextOf(all(), new Set([...this.asked, ...all().filter(t => !this.depth.fits(t)).map(t => t.k)]), 15);
      this.levelAt(this.level + 1);
      // Menus may still be opened, and what is tried brings more into sight.
      const near = levels(all()), at = use.length ? Math.min(...use.map(near)) : Infinity;
      // Breadth first: this level is through when nothing of it waits, is being tried or is still to be opened.
      if (at > this.level) { if (this.stage.waits(this.level) || !use.length && (line.length || this.busy)) { await line.change(400); continue; } if (!use.length && !this.stage.waits(this.level + 1)) break; this.level++; this.note("level", { level: this.level, cover: s.cover }); line.push(); continue; }
      for (const c of use) this.asked.add(c.k);
      const now = await known();
      this.note("group", { controls: use.map(c => c.name) });
      // In small companies side by side: the answer to a long question is waited for as long as it is.
      const parts = Array.from({ length: Math.ceil(use.length / 5) }, (_, i) => use.slice(i * 5, i * 5 + 5));
      const came = await Promise.allSettled(parts.map(part => this.batch(line, forControls(s.title, all(), paper, part, { tools: tools(now), have: now.map(f => f.name), about: this.told }), [], s.round ? new Set(part.map(c => c.k)) : undefined, now)));
      // What the others brought is in the line before the limit ends the asking.
      for (const c of came) if (c.status === "rejected") throw c.reason;
    }
    // What did not come out, once more, with what the program showed instead.
    while (!over() && (line.length || this.busy)) await line.change(400);
    const missed = (await known()).filter(f => s.items.some(i => i.id === f.id && i.state === "partly" && i.tries === 1));
    for (let n = 0; n < missed.length && !over(); n += 10) { await line.below(4); await again(missed.slice(n, n + 10)); }
    while (!over() && (line.length || this.busy)) await line.change(400);
    // What its maker and others wrote and no control has shown yet.
    if (over()) return;
    const told = await this.fromPages(), now = await known(), rest = told.flatMap(c => now.find(f => f.name.toLowerCase() === c.name.toLowerCase() && f.state === "new") ?? []);
    for (let n = 0; n < rest.length && !over(); n += 10) { await line.below(4); await again(rest.slice(n, n + 10)); }
  }
  /** Asked for, and nothing came back. */
  private readonly unsaid = new Set<Fn>();
  /** One question; each plan goes into the line as soon as it is written. */
  private async batch(line: Line<Plan>, messages: ChatMessage[], some: Fn[] = [], /** Only what uses one of these: the rest is known. */ about?: Set<string>, /** Read already: then the questions go out in their order, and the limit ends the last of them. */ have?: Fn[]): Promise<void> {
    const s = this.session, names = new Set([...have ?? (await manual(this.ctx, s.app))?.functions ?? []].filter(f => !some.some(x => x.id === f.id)).map(f => f.name.toLowerCase())), had = new Set<string>(), reading = new Reading();
    const of = (p: { name: string }) => some.find(f => f.name.toLowerCase() === p.name.toLowerCase());
    let turn: Promise<void> = Promise.resolve();
    const put = async (e: Expected) => {
      if (e.odd.length) this.note("odd", { odd: e.odd });
      const news = <T extends { name: string; area: string }>(l: T[]) => l.filter(p => !names.has(p.name.toLowerCase()) && !had.has(p.name.toLowerCase()) && !isGone({ data: { gone: this.gone, avoid: this.not } } as never, p));
      for (const p of e.plans) { const k = named(p).find(k => this.stage.things.find(t => t.k === k)?.mine); if (k) p.check = named1(p.check, this.stage.things.find(t => t.k === k)); }
      const plans = news(e.plans).filter(p => (!about || named(p).some(k => about.has(k))) && (!!of(p) || !this.planned.has(p.name.toLowerCase()))).map(p => { const f = of(p); return f ? { ...p, area: f.area, expect: p.expect || f.sentence, ...(f.role && !p.role ? { role: f.role } : {}) } : p; }), bare = news(e.bare);
      if (!plans.length && !bare.length) return;
      for (const p of plans) this.planned.add(p.name.toLowerCase());
      for (const p of [...plans, ...bare]) { had.add(p.name.toLowerCase()); this.item(p); }
      await this.keep(plans, bare);
      for (const b of bare.filter(b => b.absent)) { const i = this.item(b); if (i.state === "expected") { i.state = "partly"; i.why = `no way found yet: ${b.absent}`; await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, state: "partly", why: b.absent }] }); } }
      plans.forEach(p => this.took(p));
      line.push(...plans);
      this.changed();
    };
    const text = await this.think(messages, about ? 2500 + 600 * about.size : 8000, more => { const e = reading.feed(more); if (e.plans.length || e.bare.length) turn = turn.then(() => put(e)); }, true);
    await turn;
    const said = read(text);
    if (said.about) this.says = said.about;
    if (said.example) s.example ??= said.example;
    await put(said);
    await this.theirs(said.content);
    for (const f of some) if (!had.has(f.name.toLowerCase())) this.unsaid.add(f);
  }
  /** What did not come out in this run is looked up once, each by its name, and tried once more with what the page says. */
  private async lookUp(paper: boolean) {
    const s = this.session, m = await manual(this.ctx, s.app), missed = s.items.filter(i => i.state === "partly" && i.tries < 2).slice(0, 5), some = missed.flatMap(i => m?.functions.find(f => f.id === i.id) ?? []);
    if (!some.length) return;
    this.is("reads");
    const pages = await this.reader.pages(some.map(f => `${this.called()} how to: ${f.name}`), this.product.maker, Math.min(6, some.length * 2), 12_000, true).catch(() => [] as Page[]), found: Fn[] = [];
    for (const f of some) {
      const best = pages.map(p => ({ p, t: partOf(p, `${f.name} ${f.sentence}`) })).filter(x => x.t)[0];
      if (!best) continue;
      const source = `${best.p.title}: ${best.p.url}`;
      await change1(this.ctx, s.app, f.id, x => { x.machine = { ...knownOf(x), claim: { said: best.t, url: best.p.url } }; if (!x.sources.includes(source)) x.sources.push(source); });
      found.push({ ...f, machine: { ...knownOf(f), claim: { said: best.t, url: best.p.url } } });
    }
    this.note("looked up", { of: some.map(f => f.name), found: found.map(f => f.name) });
    if (!found.length || !this.left()) return;
    const line = new Line<Plan>(), now = (await manual(this.ctx, s.app))?.functions ?? [];
    const asking = this.batch(line, goOn(s.title, this.stage.things, paper, { tools: now.filter(f => f.state === "proven").flatMap(f => { const p = this.planOf(f); return p ? [{ name: f.name, steps: p.steps }] : []; }).slice(0, 24), open: found.map(f => ({ name: f.name, expect: f.sentence, tried: (knownOf(f).tries ?? []).map(t => ({ steps: t.steps, saw: t.why ?? t.saw })), said: knownOf(f).claim!.said })), have: [], fresh: 0, areas: [], about: this.told }), found).finally(() => line.close());
    await Promise.all([this.work(line), asking]);
  }
  /** The expected list from the pages, with where each stands. It costs one question, once for a version. */
  private async fromPages(): Promise<Claim[]> {
    const pages = await this.reading ?? [], s = this.session;
    if (!pages.length || !this.left()) return [];
    this.is("reads");
    const all = claims(await this.think(whatItCan(this.called(), pages, 40), 7000), pages), had = await manual(this.ctx, s.app), names = new Set((had?.functions ?? []).map(f => f.name.toLowerCase())), fresh = all.filter(c => !names.has(c.name.toLowerCase()));
    this.note("read", { pages: pages.map(p => ({ url: p.url, title: p.title, official: p.official, chars: p.text.length })), named: all.length, fresh: fresh.length });
    for (const c of fresh) this.item(c);
    await learn(this.ctx, s.app, { functions: fresh.map(c => ({ name: c.name, area: c.area, labels: c.zh ? [c.zh] : [], sentence: c.expect, state: "new" as const, sources: [`${c.title}: ${c.url}`], machine: { claim: { said: [c.where, c.keys].filter(Boolean).join("; ") || "named only", url: c.url } } })) });
    await setData(this.ctx, s.app, { read: { at: Date.now(), version: had?.version ?? "", pages: pages.map(p => p.url) } });
    return all;
  }
  /** Planned in this run: questions side by side may have the same idea. */
  private readonly planned = new Set<string>();
  private strokes: Strokes | null = null;
  private stuck = "";
  private same = 1;
  /** Nothing was tried meanwhile: only the model worked. */
  private alone = 0;
  private now = { n: 1, of: 1 };
  /** Nothing more is learned until its window is as it was at the start. */
  private async based() { if (!this.number && !(await this.held(() => this.stage.asAtStart())) && !(await this.held(() => this.fresh()))) throw new Lost(this.stage.flat ? "text" : "paper", "it could not be made as it was again"); }
  private number = false;
  /** As at the start, and with nothing left in it of what was put in just now; only a page of PKM's own is ever made empty. */
  private async emptied() {
    await this.based();
    const full = () => this.held(() => this.stage.isEmpty(true));
    // Half of a number on a display is no text in a field, and would be the beginning of the next one.
    await this.held(() => this.stage.send({ type: "keypress", keys: ["ESC"] })); await this.stage.rest(150);
    if (!(await full())) return;
    await this.held(() => this.stage.clears());
    if (await full() && !(await this.held(() => this.fresh()))) throw new Error("it could not be made empty again");
  }
  private async attempt(plan: Plan) {
    await this.based();
    const tried = await this.held(async () => {
      // One paper for the whole run: cleaned in place, a new one only when that does not work.
      if (!(await this.stage.ready(plan)) && !(await this.strokes?.clean() && await this.stage.ready(plan)) && !(await this.fresh())) throw new Lost(this.stage.flat ? "text" : "paper", "it could not be made empty again");
      return this.one(plan);
    }), why = tried.verdict === "blocked" ? reasonOf(tried.why ?? "") : "";
    const last = named(plan).at(-1);
    if (last) this.news(last, tried.verdict === "proven");
    this.covered((await manual(this.ctx, this.session.app))?.functions ?? []);
    // The same fault twice in a row is one fault of ours, not two functions that do not work.
    // Something lies over its buttons: he is asked at the second time. A plan that can't be carried out is a fault of the plan; many of them are one of ours.
    this.same = why && why === this.stuck ? this.same + 1 : 1; this.stuck = why;
    if (why && this.same >= (why === "stale-target" ? 2 : 6)) { this.note("stuck", { why: tried.why }); await this.needs(why === "stale-target" ? "stuck" : "further"); this.stuck = ""; }
  }
  /** It worked in the version before; that is said, and it counts as proven no longer. */
  private notNow(f: { id: string; proof?: Fn["proof"] }, why: string) { return change1(this.ctx, this.session.app, f.id, x => { x.why = `It worked in version ${x.proof?.version ?? "before"}: ${why}`; x.state = "partly"; delete x.proof; x.does?.forEach(w => { w.again = true; }); }); }
  /** What could not be undone is left behind: the rest goes on in a window of its own. */
  private async fresh(): Promise<boolean> {
    if (++this.windows > 4) return false;
    this.note("another window");
    try { await this.stage.open(this.session.app); } catch (error) { if (error instanceof Lost) return false; throw error; }
    return (await this.stage.prove()) === null;
  }
  private windows = 0;
  private says = "";
  /** What is expected, with its plan, before anything is tried: a run that is stopped or fails by a fault of ours leaves the next one its plans. Nothing is claimed of them. */
  private async keep(plans: Plan[], bare: Array<{ name: string; area: string }>) {
    const s = this.session, was = await manual(this.ctx, s.app), names = new Set([...plans, ...bare].map(p => p.name.toLowerCase()));
    await learn(this.ctx, s.app, { ...(this.says && !was?.about ? { about: this.says } : {}),
      functions: s.items.filter(i => names.has(i.name.toLowerCase()) && !was?.functions.some(f => f.id === i.id)).map(i => { const plan = plans.find(p => p.name.toLowerCase() === i.name.toLowerCase()); return { name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], sentence: i.expect, state: "new" as const, ...(plan?.role ? { role: plan.role } : {}), sources: [`${s.model}: expected`], ...(plan ? { machine: { plan, elements: this.signs(plan) } } : {}) }; }) });
  }
  /** How the controls of a plan are found again, with what has to be opened for them. */
  private signs(plan: Plan) {
    const ks = new Set(named(plan)), all = this.stage.things;
    for (const k of [...ks]) for (let t = all.find(x => x.k === k); t?.via; t = all.find(x => x.k === t!.via)) ks.add(t.via);
    return masked(all.filter(t => ks.has(t.k)).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t));
  }

  private async one(plan: Plan): Promise<Tried> {
    const s = this.session, i = this.item(plan);
    i.state = "trying"; i.tries++;
    this.task.doing({ kind: "try", what: this.task.lang !== "en" && i.zh || i.name, ...this.now, ...this.pace(this.now.n, this.now.of) });
    this.changed();
    const step = this.task.begins(`${s.title}: ${plan.name}`, "explore", false);
    let tried: Tried;
    for (let n = 0; ; n++) {
      try { tried = await this.stage.run(plan); break; } catch (error) {
        // He took over: that says nothing about the function. It is tried again when he let go.
        if (!(error instanceof Interrupted) || this.task.final || n > 4) { this.task.stepEnds(step, (error as Error).message); throw error; }
        this.note("he took over", { at: plan.name });
        if (!(await this.task.myTurn())) throw new Halt("the task is over");
      }
    }
    // That its window opened shows that it opens, not that what the name says was done.
    if (tried.verdict === "proven" && "opens" in plan.check && tried.measured?.window && !/^(open|show|see|view|打开|显示|查看)/i.test(i.name.trim()) && !related(i.name, tried.saw)) tried = { ...tried, verdict: "not-seen", why: `only this was seen: ${tried.saw}`, say: { is: "notSure", name: i.name } };
    this.task.stepEnds(step, tried.verdict === "proven" ? undefined : tried.why ?? tried.saw);
    return this.record(plan, i, tried);
  }
  private readonly signs1 = new Map<string, { id: string; name: string }>();
  /** Proven by something that does not prove it: to be checked again, quietly. */
  private again(id: string, why: string) { return change1(this.ctx, this.session.app, id, f => { f.state = "partly"; f.why = why; delete f.proof; f.does?.forEach(w => { w.again = true; }); }); }
  /** What came of a trial, into the list of the run and into the manual. */
  private async record(plan: Plan, i: Item, tried: Tried, more: Record<string, unknown> = {}): Promise<Tried> {
    const s = this.session, sign = tried.verdict === "proven" ? signOf(plan.check, tried.saw) : null, name = `${i.name} ${named(plan).map(k => this.stage.things.find(t => t.k === k)?.name ?? "").join(" ")}`;
    if (sign) {
      // One sign, one function: when it belongs to neither by its words, both are not sure; each gets one more try.
      const had = this.signs1.get(sign);
      if (had && had.id !== i.id) {
        const mine = related(name, tried.saw), its = related(had.name, tried.saw);
        if (!its) { const o = s.items.find(x => x.id === had.id); if (o?.state === "proven") { o.state = "partly"; o.why = `the same was seen for ${i.name}`; if (o.is === "new") s.fresh--; await this.again(had.id, o.why); } }
        if (!mine) tried = { ...tried, verdict: "not-seen", why: `the same was seen for ${had.name.split(" ").slice(0, 6).join(" ")}, so it does not tell`, say: { is: "notSure", name: i.name } };
        if (mine && !its) this.signs1.set(sign, { id: i.id, name });
      } else this.signs1.set(sign, { id: i.id, name });
    }
    this.note("tried", { name: plan.name, first: plan.before, steps: plan.steps, check: plan.check, ...tried });
    tried = { ...tried, saw: mask(tried.saw), ...(tried.why ? { why: mask(tried.why) } : {}) };
    i.state = tried.verdict === "proven" || tried.verdict === "not-tried" || tried.verdict === "blocked" ? tried.verdict : "partly";
    Object.assign(i, { saw: tried.saw, ms: tried.ms, by: "pkm" as By, why: tried.verdict === "proven" ? undefined : tried.why ?? tried.saw });
    if (tried.say) i.say = { ...tried.say, ...(tried.say.name ? { name: mask(tried.say.name) } : {}) }; else delete i.say;
    if (tried.verdict === "blocked") {
      // It was tried, and another way is needed; a press that something of ours lay over says nothing of the function.
      if (reasonOf(tried.why ?? "") !== "stale-target") await change1(this.ctx, s.app, i.id, f => { const k = knownOf(f), version = this.version0; f.machine = { ...k, tries: [...k.tries ?? [], { at: Date.now(), ...(version ? { version } : {}), steps: stepsOf(plan), saw: tried.saw, ...(tried.why ? { why: tried.why } : {}) }].slice(-6) }; if (f.state === "new") f.why = tried.why; });
      this.changed(); return tried;
    }
    const cautions = [...plan.cautions ?? [], ...(tried.back === "not" ? [{ kind: "final", text: "It could not be undone with Ctrl+Z when it was tried." }] : [])];
    let steps: string[] = [], check = "";
    try { [steps, check] = [this.stage.words([...plan.before ?? [], ...plan.steps]), this.stage.checkWords(plan.check)]; } catch { /* it named something that is not there */ }
    const known = (await manual(this.ctx, s.app))?.functions.find(f => f.id === i.id);
    const had: Try[] = known ? knownOf(known).tries ?? [] : [], version = (await manual(this.ctx, s.app))?.version;
    const tries = tried.verdict === "proven" || tried.verdict === "not-tried" ? had : [...had, { at: Date.now(), ...(version ? { version } : {}), steps: stepsOf(plan), saw: [tried.saw, ...((tried.seen?.new ?? []) as Array<{ name?: string; state?: string; value?: string }>).slice(0, 5).map(x => mask(`then “${x.name}”${x.state ? ` ${x.state}` : ""}${x.value ? ` ${x.value}` : ""}`))].join("; "), ...(tried.why ? { why: tried.why } : {}) }].slice(-6);
    // What was proven before is not forgotten because one more trial did not work; in another version it is.
    if (tried.verdict !== "proven" && known?.state === "proven") { if (known.proof?.version !== version) { await this.notNow(known, i.why ?? tried.saw); await change1(this.ctx, s.app, known.id, f => { f.machine = { ...knownOf(f), tries }; }); } this.changed(); return tried; }
    if (tried.verdict === "proven") { i.is = known?.state === "proven" ? "confirmed" : "new"; if (i.is === "new") s.fresh++; else s.confirmed++; }
    await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], ...(plan.role ? { role: plan.role } : {}), sentence: mask(i.expect), steps: steps.map(mask), check: mask(check), cautions: cautions as never, unknown: tried.note ? [tried.note] : [], by: "pkm", state: tried.verdict === "not-tried" ? "new" : "partly", why: tried.verdict === "proven" ? undefined : `Tried, not seen: ${i.why}`, sources: known?.sources.length ? known.sources : [`${s.model}: expected`],
      machine: { ...(known ? knownOf(known) : {}), plan, elements: this.signs(plan), measured: tried.measured, tries, refused: tried.verdict === "not-tried" ? true as const : undefined, back: / not$|^not$/.test(tried.back) ? undefined : tried.back || undefined, ...more } }] });
    if (tried.verdict === "proven") await prove(this.ctx, s.app, i.id, { saw: tried.saw, ms: tried.ms, version });
    this.changed();
    return tried;
  }

  /** For the other way of learning. */
  private frame(): Frame {
    return { changed: this.changed, found: async (item, steps, check, more = {}) => {
      const i = Object.assign(this.item(item), item);
      await learn(this.ctx, this.session.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], sentence: i.expect, steps, check, by: item.by ?? "you", machine: more.machine }] });
      if (item.state === "proven" && more.saw) await prove(this.ctx, this.session.app, i.id, { saw: more.saw, ms: more.ms });
      this.changed();
    } };
  }
}
const groupsOf = (all: Thing[]) => { const by = new Map<string, Thing[]>(); for (const t of all) { const g = `${t.via ?? ""}|${t.group ?? ""}`; by.set(g, [...by.get(g) ?? [], t]); } return [...by.values()]; };
/** By his word, or because he did not come: no fault. */
class Ended extends Halt { constructor(why: string, readonly said: string) { super(why); } }
class Limit extends Error { constructor() { super("limit"); } }

/** Everything that is needed to repair it, as text; no pictures, no titles of other windows. */
export function copyOf(session: Session, plugin: string): string {
  const s = masked(session);
  const n = (state: Item["state"]) => s.items.filter(i => i.state === state).length;
  return [`PKM Desktop Control ${session.plugin ?? plugin}: learn ${s.title} (${s.app})`, `${s.state}${s.why ? ` (${s.why})` : ""}. ${n("proven")} of ${s.items.length} proven, ${n("partly")} not seen, ${n("absent")} not there, ${n("not-tried")} not tried, ${n("blocked")} could not be done. New ${s.fresh}, confirmed ${s.confirmed}, before ${s.before}${s.cover ? `. ${s.cover.used} of ${s.cover.of} buttons used, ${s.cover.tried} tried; by level ${s.cover.levels.map(l => `${l.used}/${l.of}`).join(", ")}` : ""}${s.each !== undefined ? `, ${s.each.toFixed(3)} credits for each new one` : ""}. ${(s.spent / NANO).toFixed(3)} of ${s.limit / NANO} credits${s.unpriced ? " (the source does not tell all)" : ""}, ${s.calls} calls, ${Math.round(((s.endedAt ?? Date.now()) - s.startedAt) / 1000)} s, ${s.things} controls, ${s.model}`, ...(s.time ? [timeLine(s.time)] : []),
    ...s.items.map(i => `- [${i.state}] ${i.area} › ${i.name}: ${i.saw ?? ""}${i.why && i.why !== i.saw ? ` | ${i.why}` : ""}${i.ms ? ` (${i.ms} ms, ${i.tries}×)` : ""}`), "", JSON.stringify(s)].join("\n");
}
