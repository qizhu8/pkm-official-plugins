/**
 * "Learn a program": the common frame. A session has a program, a limit in credits, one list of functions with their states, one manual (store.ts) and two ways
 * to fill it, which can take turns: `own` (PKM finds out by itself, below) and `with` (he shows and talks), which plugs in with `plugIn`.
 *
 * It runs inside an ordinary task: one permission for the run, limited to this program; his hand stops it at once; Stop ends it. No picture is taken.
 */
import { randomUUID } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import type { ChatMessage, ChatResult } from "@pkm/sdk/contracts/model";
import type { DesktopTask } from "./desktop.js";
import { askAgain, question, read } from "./expect.js";
import { clean } from "./request.js";
import { mask, masked } from "./mask.js";
import { type By, idOf, learn, manual, prove, setData } from "./store.js";
import { Halt, reasonOf, Interrupted, type Plan, Stage, type Tried } from "./trial.js";
import { callUsage, estimateInput } from "./usage.js";

export type Mode = "own" | "with";
export interface Item { id: string; name: string; zh?: string; area: string; expect: string; state: "expected" | "trying" | "proven" | "partly" | "absent" | "not-tried" | "blocked"; why?: string; saw?: string; ms?: number; tries: number; by?: By }
export interface Session {
  id: string; app: string; title: string; mode: Mode; state: "asks" | "opens" | "looks" | "thinks" | "tries" | "done" | "stopped" | "failed"; why?: string; startedAt: number; endedAt?: number; taskId: string;
  /** In nano credits, as everywhere. */ limit: number; spent: number; calls: number; /** The provider does not say what it cost. */ unpriced?: true; model?: string;
  things: number; items: Item[]; /** What is needed to repair it: names, never pictures. */ log: Array<Record<string, unknown>>;
}
/** The other way: gets the same session and stage, and gives control back when he says "Go on by yourself". */
export interface With { begin(s: Session, stage: Stage, frame: Frame): Promise<void> }
export interface Frame { changed(): void; /** One function he showed, or PKM found with him, into the list and the manual. */ found(item: Omit<Item, "tries">, steps: string[], check: string, more?: { machine?: unknown; saw?: string; ms?: number }): Promise<void> }
let other: With | null = null;
export const plugIn = (w: With) => { other = w; };
export const modes = (): Mode[] => other ? ["own", "with"] : ["own"];

export interface Chooser { provider: string; model: string; label: string }
const NANO = 1e9;
/** How many functions a limit is good for; more can be asked for later. */
export const planned = (limit: number) => limit >= 1000 * NANO ? 30 : limit >= 300 * NANO ? 18 : 8;

export class Explorer {
  readonly session: Session;
  private readonly stage: Stage;
  private dearest = 0;
  constructor(private readonly ctx: PluginContext, private readonly task: DesktopTask, private readonly model: Chooser, o: { app: string; title: string; limit: number; mode?: Mode; about?: string }, private readonly changed: () => void) {
    this.stage = new Stage(task);
    this.stage.say = (what, more) => this.note(what, more);
    this.about = o.about ?? "";
    this.session = { id: randomUUID(), app: o.app, title: o.title, mode: o.mode ?? "own", state: "asks", startedAt: Date.now(), taskId: task.id, limit: o.limit, spent: 0, calls: 0, things: 0, items: [], log: [], model: model.label };
  }
  private readonly about: string;
  private note(what: string, more: Record<string, unknown> = {}) { this.session.log.push({ t: Date.now() - this.session.startedAt, what, ...masked(more) }); }
  private is(state: Session["state"], why?: string) { this.session.state = state; if (why) this.session.why = why; this.changed(); }

  /** The next call may cost as much as the dearest so far. */
  private left() { return this.session.limit - this.session.spent > this.dearest; }
  private async think(messages: ChatMessage[], most: number): Promise<string> {
    if (!this.left()) throw new Limit();
    const stream = this.ctx.callStream<ChatResult>("pkm.model", "chat", { model: this.model.model, messages, tools: [], maxOutputTokens: most }, { provider: this.model.provider, deadlineMs: 180_000 }), at = Date.now();
    const result = await this.task.timed("model", (async () => { for await (const _ of stream as AsyncIterable<unknown>) { /* only the end counts */ } return stream.result; })());
    const u = callUsage(result, estimateInput(messages, []), false), cost = u.copilotNanoAiu ?? 0;
    this.task.spend(u);
    this.session.calls++; this.session.spent += cost; this.dearest = Math.max(this.dearest, cost);
    if (u.copilotNanoAiu === undefined) this.session.unpriced = true;
    this.note("model", { ms: Date.now() - at, credits: cost / NANO, input: u.input, output: u.output, said: clean(result.text ?? "", 12_000) });
    return result.text ?? "";
  }

  async run(): Promise<void> {
    const s = this.session;
    try {
      this.is("opens");
      await this.stage.open(s.app);
      const full = await this.stage.isEmpty(true);
      if (full) throw new Halt(`The new window is not empty: ${full}. PKM did nothing in it.`);
      this.is("looks");
      await this.stage.survey(n => { s.things = n; this.changed(); });
      const paper = !!(await this.stage.paper()).paper;
      s.things = this.stage.things.length;
      this.note("looked", { app: this.stage.app, paper, things: this.stage.things.map(({ at: _a, rect: _r, size: _s, ...t }) => t) });
      // Where everything is, is known now, whatever becomes of the trials.
      await learn(this.ctx, s.app, { name: s.title, match: [...new Set([s.app, this.stage.app])], ...(await this.version()) });
      await setData(this.ctx, s.app, { elements: masked(this.stage.things).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t), looked: { at: Date.now(), lang: Intl.DateTimeFormat().resolvedOptions().locale } });
      if (s.mode === "with" && other) await other.begin(s, this.stage, this.frame()); else await this.own(paper);
      const proven = s.items.filter(i => i.state === "proven").length;
      s.endedAt = Date.now();
      this.is("done");
      if (!this.task.final) await this.task.end("done", `${proven} of ${s.items.length} functions proven`, `${s.title}: ${proven} of ${s.items.length} functions proven`);
    } catch (error) {
      const over = this.task.final && !(error instanceof Limit);
      for (const i of s.items) if (i.state === "trying") i.state = "expected";
      s.endedAt = Date.now();
      this.note("ended", { why: (error as Error).message });
      if (error instanceof Limit) { this.is("stopped", "limit"); if (!this.task.final) await this.task.end("done", "the limit is reached", "The limit is reached. What was learned is kept."); return; }
      this.is(over ? "stopped" : "failed", over ? this.task.record.reason ?? "stopped" : clean((error as Error).message, 300));
      if (!this.task.final) await this.task.end("failed", clean((error as Error).message, 300));
    }
  }
  private async version(): Promise<{ version?: string }> { const r = await this.task.link.request<{ version?: string }>("about", { window: this.stage.window }, 5000).catch(() => null); return r?.version ? { version: r.version } : {}; }

  private item(p: { name: string; zh?: string; area: string; expect: string }): Item {
    const id = `${idOf(p.area) || "other"}/${idOf(p.name)}`, was = this.session.items.find(i => i.name.toLowerCase() === p.name.toLowerCase());
    if (was) return was;
    const made: Item = { id, name: p.name, ...(p.zh ? { zh: p.zh } : {}), area: p.area, expect: p.expect, state: "expected", tries: 0 };
    this.session.items.push(made);
    return made;
  }

  /** PKM by itself: what is expected, tried, and once or twice more for what did not come out. */
  private async own(paper: boolean) {
    const s = this.session;
    this.is("thinks");
    const first = read(await this.think(question(s.title, this.stage.things, paper, planned(s.limit), this.about), 8000));
    if (first.odd.length) this.note("odd", { odd: first.odd });
    if (!first.plans.length) throw new Error("The model gave no plan that could be carried out.");
    this.says = first.about;
    for (const p of [...first.plans, ...first.bare]) this.item(p);
    let plans = first.plans, stuck = "";
    for (let round = 0; plans.length; round++) {
      this.is("tries");
      const failed: Array<{ plan: Plan; tried: Tried }> = [];
      for (const plan of plans) {
        if (!(await this.stage.ready(plan)) && !(await this.fresh())) throw new Halt("the paper could not be made empty again");
        const tried = await this.one(plan);
        if (tried.verdict === "not-seen" || tried.verdict === "partly" || tried.verdict === "blocked") failed.push({ plan, tried });
        // The same fault twice in a row is one fault of ours, not two functions that do not work.
        const why = tried.verdict === "blocked" ? reasonOf(tried.why ?? "") : "";
        if (why && why === stuck) throw new Halt(`PKM could not do its steps, twice for the same reason: ${tried.why}. It stopped, so that no more credits are spent.`);
        stuck = why;
      }
      if (round === 2 || !failed.length || !this.left()) break;
      this.is("thinks");
      const more = read(await this.think(askAgain(s.title, this.stage.things, paper, failed), 6000)), known = new Map(failed.map(f => [f.plan.name.toLowerCase(), f.plan]));
      for (const b of more.bare) if (b.absent && known.has(b.name.toLowerCase())) { const i = this.item(b); if (i.state !== "proven") { await this.keep(); i.state = "partly"; i.why = `no way found yet: ${b.absent}`; await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, state: "partly", why: b.absent }] }); } }
      plans = more.plans.filter(p => known.has(p.name.toLowerCase())).map(p => { const was = known.get(p.name.toLowerCase())!; return { ...p, name: was.name, area: was.area, expect: p.expect || was.expect, ...(was.role ? { role: was.role } : {}), ...(was.cautions && !p.cautions ? { cautions: was.cautions } : {}) }; });
    }
  }
  /** What could not be undone is left behind: the rest goes on in a window of its own. */
  private async fresh(): Promise<boolean> {
    if (++this.windows > 4) return false;
    this.note("another window");
    await this.stage.open(this.session.app);
    return (await this.stage.isEmpty()) === null;
  }
  private windows = 0;
  private says = "";
  private kept = false;
  /** Functions come into the manual with the first trial that says something about one: a run in which nothing could be done leaves only what the look found. */
  private async keep() {
    if (this.kept) return;
    this.kept = true;
    const s = this.session;
    await learn(this.ctx, s.app, { ...(this.says ? { about: this.says } : {}),
      functions: s.items.map(i => ({ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], sentence: i.expect, sources: [`${s.model}: expected`] })) });
  }

  private async one(plan: Plan): Promise<Tried> {
    const s = this.session, i = this.item(plan);
    i.state = "trying"; i.tries++;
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
    this.task.stepEnds(step, tried.verdict === "proven" ? undefined : tried.why ?? tried.saw);
    this.note("tried", { name: plan.name, first: plan.before, steps: plan.steps, check: plan.check, ...tried });
    tried = { ...tried, saw: mask(tried.saw), ...(tried.why ? { why: mask(tried.why) } : {}) };
    i.state = tried.verdict === "proven" || tried.verdict === "not-tried" || tried.verdict === "blocked" ? tried.verdict : "partly";
    Object.assign(i, { saw: tried.saw, ms: tried.ms, by: "pkm" as By, why: tried.verdict === "proven" ? undefined : tried.why ?? tried.saw });
    if (tried.verdict === "blocked") { this.changed(); return tried; }
    await this.keep();
    const cautions = [...plan.cautions ?? [], ...(tried.back === "not" ? [{ kind: "final", text: "It could not be undone with Ctrl+Z when it was tried." }] : [])];
    let steps: string[] = [], check = "";
    try { [steps, check] = [this.stage.words([...plan.before ?? [], ...plan.steps]), this.stage.checkWords(plan.check)]; } catch { /* it named something that is not there */ }
    const known = (await manual(this.ctx, s.app))?.functions.find(f => f.id === i.id);
    // What was proven before is not forgotten because one more trial did not work.
    if (tried.verdict !== "proven" && known?.state === "proven" && i.tries > 1) { this.changed(); return tried; }
    await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], ...(plan.role ? { role: plan.role } : {}), sentence: i.expect, steps, check, cautions: cautions as never, unknown: tried.note ? [tried.note] : [], by: "pkm", state: tried.verdict === "not-tried" ? "new" : "partly", why: tried.verdict === "proven" ? undefined : `Tried, not seen: ${i.why}`, sources: [`${s.model}: expected`],
      machine: { plan, back: tried.back, elements: [...plan.before ?? [], ...plan.steps].flatMap(x => "press" in x || "set" in x ? this.stage.things.filter(t => t.k === ("press" in x ? x.press : x.set)).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t) : []), measured: tried.measured } }] });
    if (tried.verdict === "proven") await prove(this.ctx, s.app, i.id, { saw: tried.saw, ms: tried.ms, version: (await manual(this.ctx, s.app))?.version });
    this.changed();
    return tried;
  }

  /** For the other way of learning. */
  private frame(): Frame {
    return { changed: this.changed, found: async (item, steps, check, more = {}) => {
      const i = Object.assign(this.item(item), item);
      await this.keep();
      await learn(this.ctx, this.session.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], sentence: i.expect, steps, check, by: item.by ?? "you", machine: more.machine }] });
      if (item.state === "proven" && more.saw) await prove(this.ctx, this.session.app, i.id, { saw: more.saw, ms: more.ms });
      this.changed();
    } };
  }
}
class Limit extends Error { constructor() { super("limit"); } }

/** Everything that is needed to repair it, as text; no pictures, no titles of other windows. */
export function copyOf(session: Session, plugin: string): string {
  const s = masked(session);
  const n = (state: Item["state"]) => s.items.filter(i => i.state === state).length;
  return [`PKM Desktop Control ${plugin}: learn ${s.title} (${s.app})`, `${s.state}${s.why ? ` (${s.why})` : ""}. ${n("proven")} of ${s.items.length} proven, ${n("partly")} not seen, ${n("absent")} not there, ${n("not-tried")} not tried, ${n("blocked")} could not be done. ${(s.spent / NANO).toFixed(3)} of ${s.limit / NANO} credits${s.unpriced ? " (the source does not tell all)" : ""}, ${s.calls} calls, ${Math.round(((s.endedAt ?? Date.now()) - s.startedAt) / 1000)} s, ${s.things} controls, ${s.model}`,
    ...s.items.map(i => `- [${i.state}] ${i.area} › ${i.name}: ${i.saw ?? ""}${i.why && i.why !== i.saw ? ` | ${i.why}` : ""}${i.ms ? ` (${i.ms} ms, ${i.tries}×)` : ""}`), "", JSON.stringify(s)].join("\n");
}
