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
import { askAgain, goOn, question, read } from "./expect.js";
import { knownOf, named, planned, queue, remap, stepsOf, stored, type Try, untouched } from "./goon.js";
import { clean } from "./request.js";
import { mask, masked } from "./mask.js";
import { type By, change1, type Fn, idOf, learn, manual, prove, setData } from "./store.js";
import { Halt, reasonOf, Interrupted, type Plan, type Say, Stage, type Tried } from "./trial.js";
import { callUsage, estimateInput } from "./usage.js";

export type Mode = "own" | "with";
export interface Item { id: string; name: string; zh?: string; area: string; expect: string; state: "expected" | "trying" | "proven" | "partly" | "absent" | "not-tried" | "blocked"; why?: string; saw?: string; ms?: number; tries: number; by?: By; /** The reason for a person; `why` is the technical one. */ say?: Say; /** What this run did to it: proven for the first time, or once more in a new version. */ is?: "new" | "confirmed" }
export interface Session {
  id: string; app: string; title: string; mode: Mode; state: "asks" | "opens" | "looks" | "thinks" | "tries" | "done" | "stopped" | "failed"; why?: string; startedAt: number; endedAt?: number; taskId: string;
  /** In nano credits, as everywhere. */ limit: number; spent: number; calls: number; /** The provider does not say what it cost. */ unpriced?: true; model?: string;
  things: number; /** Proven when it began, and what this run added; `known`: the look of the last time was good. */ before: number; fresh: number; confirmed: number; known?: true; look?: true; /** Credits for each function proven for the first time. */ each?: number; /** Where nothing was tried yet, for him to choose. */ next?: string[]; /** Two ways did not work: only when he says so. */ given?: number;
  items: Item[]; /** What is needed to repair it: names, never pictures. */ log: Array<Record<string, unknown>>;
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

export class Explorer {
  readonly session: Session;
  private readonly stage: Stage;
  private dearest = 0;
  constructor(private readonly ctx: PluginContext, private readonly task: DesktopTask, private readonly model: Chooser, private readonly o: { app: string; title: string; limit: number; mode?: Mode; about?: string; /** Functions he asked for by a click: also one that was given up. */ want?: string[]; /** Only look, try nothing: no credits. */ look?: boolean }, private readonly changed: () => void) {
    this.stage = new Stage(task);
    this.stage.say = (what, more) => this.note(what, more);
    this.about = o.about ?? "";
    this.session = { id: randomUUID(), app: o.app, title: o.title, mode: o.mode ?? "own", state: "asks", startedAt: Date.now(), taskId: task.id, limit: o.limit, spent: 0, calls: 0, things: 0, before: 0, fresh: 0, confirmed: 0, ...(o.look ? { look: true as const } : {}), items: [], log: [], model: model.label };
  }
  private readonly about: string;
  private note(what: string, more: Record<string, unknown> = {}) { this.session.log.push({ t: Date.now() - this.session.startedAt, what, ...masked(more) }); }
  private is(state: Session["state"], why?: string) { this.session.state = state; if (why) this.session.why = why; this.changed(); }

  /** He may change his mind while it runs; below what is spent already, it stops before the next function. */
  setLimit(nano: number) { this.session.limit = nano; this.note("limit", { credits: nano / NANO }); this.changed(); }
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
      const had = await manual(this.ctx, s.app), v = await this.version(), looked = had?.data.looked as { version?: string } | undefined;
      await this.stage.survey(n => { s.things = n; this.changed(); }, looked && looked.version === v.version ? stored(had) : []);
      if (this.stage.again) s.known = true;
      const paper = !!(await this.stage.paper()).paper;
      s.things = this.stage.things.length;
      this.note("looked", { app: this.stage.app, paper, things: this.stage.things.map(({ at: _a, rect: _r, size: _s, ...t }) => t) });
      // Where everything is, is known now, whatever becomes of the trials.
      await learn(this.ctx, s.app, { name: s.title, match: [...new Set([s.app, this.stage.app])], ...v });
      await setData(this.ctx, s.app, { elements: masked(this.stage.things).map(({ at: _a, rect: _r, size: _s, value: _v, ...t }) => t), looked: { at: Date.now(), ...v, lang: Intl.DateTimeFormat().resolvedOptions().locale } });
      if (s.mode === "with" && other) await other.begin(s, this.stage, this.frame()); else if (!s.look) await this.own(paper);
      await this.sum();
      const proven = s.items.filter(i => i.state === "proven").length;
      s.endedAt = Date.now();
      this.is("done");
      if (!this.task.final) { const said = s.look ? `${s.things} controls found` : `${proven} of ${s.items.length} functions proven, ${s.before} before`; await this.task.end("done", said, `${s.title}: ${said}`); }
    } catch (error) {
      const over = this.task.final && !(error instanceof Limit);
      for (const i of s.items) if (i.state === "trying") i.state = "expected";
      await this.sum().catch(() => undefined);
      s.endedAt = Date.now();
      this.note("ended", { why: (error as Error).message });
      if (error instanceof Limit) { this.is("stopped", "limit"); if (!this.task.final) await this.task.end("done", "the limit is reached", "The limit is reached. What was learned is kept."); return; }
      this.is(over ? "stopped" : "failed", over ? this.task.record.reason ?? "stopped" : clean((error as Error).message, 300));
      if (!this.task.final) await this.task.end("failed", clean((error as Error).message, 300));
    }
  }
  private async sum() { const s = this.session; if (s.fresh) s.each = s.spent / s.fresh / NANO; if (this.stage.things.length) { const m = await manual(this.ctx, s.app); s.next = untouched(m).slice(0, 5); s.given = queue(m, m?.version).given.length; } }
  private async version(): Promise<{ version?: string }> { const r = await this.task.link.request<{ version?: string }>("about", { window: this.stage.window }, 5000).catch(() => null); return r?.version ? { version: r.version } : {}; }

  private item(p: { name: string; zh?: string; area: string; expect: string }): Item {
    const id = `${idOf(p.area) || "other"}/${idOf(p.name)}`, was = this.session.items.find(i => i.name.toLowerCase() === p.name.toLowerCase());
    if (was) return was;
    const made: Item = { id, name: p.name, ...(p.zh ? { zh: p.zh } : {}), area: p.area, expect: p.expect, state: "expected", tries: 0 };
    this.session.items.push(made);
    return made;
  }

  /** PKM by itself. What is known is not looked for again: first what needs no model, then one question for all that is open and for new functions. */
  private async own(paper: boolean) {
    const s = this.session, m = await manual(this.ctx, s.app), q = queue(m, m?.version, this.o.want), only = !!this.o.want?.length;
    s.before = (m?.functions ?? []).filter(f => f.state === "proven").length;
    if (m?.functions.length) this.note("goes on", { sure: q.sure.length, check: q.check.length, ready: q.ready.length, open: q.open.length, given: q.given.length, lookedBefore: this.stage.again });
    const plan = (f: Fn) => { const k = knownOf(f), p = k.plan && remap(k.plan, k.elements ?? [], this.stage.things); return p ? { ...p, name: f.name, area: f.area, expect: f.sentence, ...(f.labels[0] && !p.zh ? { zh: f.labels[0] } : {}) } : null; };
    for (const f of q.sure) { const p = plan(f); if (p) this.stage.knows(p); }
    // Nothing of this costs a credit.
    const have = only ? [...q.check, ...q.ready].filter(f => this.o.want!.includes(f.id)) : [...q.check, ...q.ready], ready = have.flatMap(f => plan(f) ?? []), lost = have.filter(f => !plan(f)), failed: Failed[] = [];
    for (const f of lost) { this.item({ name: f.name, zh: f.labels[0], area: f.area, expect: f.sentence }); if (f.state === "proven") await this.notNow(f, "one of its controls is not there in this version"); }
    if (ready.length) { this.is("tries"); await this.tries(ready, failed); }
    const open = [...q.open.filter(f => !only || this.o.want!.includes(f.id)), ...lost];
    await this.better(paper, failed);
    let left = only ? 0 : planned(s.limit / NANO);
    for (let n = 0; this.left(); n++) {
      const now = await manual(this.ctx, s.app), some = n === 0 ? open.slice(0, 10) : [], fresh = Math.max(0, Math.min(left, 10 - some.length));
      if (!some.length && !fresh) break;
      this.is("thinks");
      const first = !now?.functions.length, had = new Set([...(now?.functions ?? []).filter(f => !some.some(x => x.id === f.id)).map(f => f.name.toLowerCase()), ...s.items.filter(i => i.state !== "expected").map(i => i.name.toLowerCase())]);
      const said = read(await this.think(first ? question(s.title, this.stage.things, paper, fresh, this.about) : goOn(s.title, this.stage.things, paper, {
        tools: (now?.functions ?? []).filter(f => f.state === "proven").flatMap(f => { const p = plan(f); return p ? [{ name: f.name, steps: p.steps }] : []; }).slice(0, 24),
        open: some.map(f => ({ name: f.name, expect: f.sentence, tried: (knownOf(f).tries ?? []).map(t => ({ steps: t.steps, saw: t.why ?? t.saw })) })),
        have: (now?.functions ?? []).filter(f => f.state !== "proven" && !some.includes(f)).map(f => f.name), fresh, areas: untouched(now), about: this.about,
      }), 8000));
      if (said.odd.length) this.note("odd", { odd: said.odd });
      const of = (p: { name: string }) => some.find(f => f.name.toLowerCase() === p.name.toLowerCase()), plans = said.plans.filter(p => !had.has(p.name.toLowerCase())).map(p => { const f = of(p); return f ? { ...p, area: f.area, expect: p.expect || f.sentence, ...(f.role && !p.role ? { role: f.role } : {}) } : p; }), bare = said.bare.filter(p => !had.has(p.name.toLowerCase()));
      if (!plans.length) { if (first) throw new Error("The model gave no plan that could be carried out."); this.note("no more", { named: said.bare.length }); for (const p of bare) this.item(p); await this.keep([], bare); break; }
      this.says = said.about;
      for (const p of [...plans, ...bare]) this.item(p);
      await this.keep(plans, bare);
      const got = [...plans, ...bare].filter(p => !of(p)).length;
      left -= got;
      const before = s.fresh, miss: Failed[] = [];
      this.is("tries");
      await this.tries(plans, miss);
      await this.better(paper, miss);
      // It does not pay any more, or it named fewer than it was asked for, as it knows no more: said, and he decides.
      if (s.fresh === before || got < fresh) break;
    }
  }
  /** Another plan for what did not come out, at most twice, each time with what was seen. */
  private async better(paper: boolean, failed: Failed[]) {
    const s = this.session;
    for (let round = 0; round < 2 && failed.length && this.left(); round++) {
      this.is("thinks");
      const more = read(await this.think(askAgain(s.title, this.stage.things, paper, failed), 6000)), known = new Map(failed.map(f => [f.plan.name.toLowerCase(), f.plan]));
      for (const b of more.bare) if (b.absent && known.has(b.name.toLowerCase())) { const i = this.item(b); if (i.state !== "proven") { i.state = "partly"; i.why = `no way found yet: ${b.absent}`; await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, state: "partly", why: b.absent }] }); } }
      const plans = more.plans.filter(p => known.has(p.name.toLowerCase())).map(p => { const was = known.get(p.name.toLowerCase())!; return { ...p, name: was.name, area: was.area, expect: p.expect || was.expect, ...(was.role ? { role: was.role } : {}), ...(was.cautions && !p.cautions ? { cautions: was.cautions } : {}) }; });
      failed = [];
      this.is("tries");
      await this.tries(plans, failed);
    }
  }
  private stuck = "";
  private async tries(plans: Plan[], failed: Failed[]) {
    for (const plan of plans) {
      if (this.session.spent > this.session.limit) throw new Limit();
      if (!(await this.stage.ready(plan)) && !(await this.fresh())) throw new Halt("the paper could not be made empty again");
      const tried = await this.one(plan);
      if (tried.verdict === "not-seen" || tried.verdict === "partly" || tried.verdict === "blocked") failed.push({ plan, tried });
      // The same fault twice in a row is one fault of ours, not two functions that do not work.
      const why = tried.verdict === "blocked" ? reasonOf(tried.why ?? "") : "";
      if (why && why === this.stuck) throw new Halt(`PKM could not do its steps, twice for the same reason: ${tried.why}. It stopped, so that no more credits are spent.`);
      this.stuck = why;
    }
  }
  /** It worked in the version before; that is said, and it counts as proven no longer. */
  private notNow(f: { id: string; proof?: Fn["proof"] }, why: string) { return change1(this.ctx, this.session.app, f.id, x => { x.why = `It worked in version ${x.proof?.version ?? "before"}: ${why}`; x.state = "partly"; delete x.proof; x.does?.forEach(w => { w.again = true; }); }); }
  /** What could not be undone is left behind: the rest goes on in a window of its own. */
  private async fresh(): Promise<boolean> {
    if (++this.windows > 4) return false;
    this.note("another window");
    await this.stage.open(this.session.app);
    return (await this.stage.isEmpty()) === null;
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
    if (tried.say) i.say = { ...tried.say, ...(tried.say.name ? { name: mask(tried.say.name) } : {}) }; else delete i.say;
    if (tried.verdict === "blocked") { this.changed(); return tried; }
    const cautions = [...plan.cautions ?? [], ...(tried.back === "not" ? [{ kind: "final", text: "It could not be undone with Ctrl+Z when it was tried." }] : [])];
    let steps: string[] = [], check = "";
    try { [steps, check] = [this.stage.words([...plan.before ?? [], ...plan.steps]), this.stage.checkWords(plan.check)]; } catch { /* it named something that is not there */ }
    const known = (await manual(this.ctx, s.app))?.functions.find(f => f.id === i.id);
    const had: Try[] = known ? knownOf(known).tries ?? [] : [], version = (await manual(this.ctx, s.app))?.version;
    const tries = tried.verdict === "proven" || tried.verdict === "not-tried" ? had : [...had, { at: Date.now(), ...(version ? { version } : {}), steps: stepsOf(plan), saw: tried.saw, ...(tried.why ? { why: tried.why } : {}) }].slice(-6);
    // What was proven before is not forgotten because one more trial did not work; in another version it is.
    if (tried.verdict !== "proven" && known?.state === "proven") { if (known.proof?.version !== version) { await this.notNow(known, i.why ?? tried.saw); await change1(this.ctx, s.app, known.id, f => { f.machine = { ...knownOf(f), tries }; }); } this.changed(); return tried; }
    if (tried.verdict === "proven") { i.is = known?.state === "proven" ? "confirmed" : "new"; if (i.is === "new") s.fresh++; else s.confirmed++; }
    await learn(this.ctx, s.app, { functions: [{ name: i.name, area: i.area, labels: i.zh ? [i.zh] : [], ...(plan.role ? { role: plan.role } : {}), sentence: i.expect, steps, check, cautions: cautions as never, unknown: tried.note ? [tried.note] : [], by: "pkm", state: tried.verdict === "not-tried" ? "new" : "partly", why: tried.verdict === "proven" ? undefined : `Tried, not seen: ${i.why}`, sources: [`${s.model}: expected`],
      machine: { ...(known ? knownOf(known) : {}), plan, elements: this.signs(plan), measured: tried.measured, tries, refused: tried.verdict === "not-tried" ? true as const : undefined, ...(/^(Ctrl\+Z|by its own way)/.test(tried.back) && !/ not$/.test(tried.back) ? { back: "undone" as const } : {}) } }] });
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
interface Failed { plan: Plan; tried: Tried }
class Limit extends Error { constructor() { super("limit"); } }

/** Everything that is needed to repair it, as text; no pictures, no titles of other windows. */
export function copyOf(session: Session, plugin: string): string {
  const s = masked(session);
  const n = (state: Item["state"]) => s.items.filter(i => i.state === state).length;
  return [`PKM Desktop Control ${plugin}: learn ${s.title} (${s.app})`, `${s.state}${s.why ? ` (${s.why})` : ""}. ${n("proven")} of ${s.items.length} proven, ${n("partly")} not seen, ${n("absent")} not there, ${n("not-tried")} not tried, ${n("blocked")} could not be done. New ${s.fresh}, confirmed ${s.confirmed}, before ${s.before}${s.each !== undefined ? `, ${s.each.toFixed(3)} credits for each new one` : ""}. ${(s.spent / NANO).toFixed(3)} of ${s.limit / NANO} credits${s.unpriced ? " (the source does not tell all)" : ""}, ${s.calls} calls, ${Math.round(((s.endedAt ?? Date.now()) - s.startedAt) / 1000)} s, ${s.things} controls, ${s.model}`,
    ...s.items.map(i => `- [${i.state}] ${i.area} › ${i.name}: ${i.saw ?? ""}${i.why && i.why !== i.saw ? ` | ${i.why}` : ""}${i.ms ? ` (${i.ms} ms, ${i.tries}×)` : ""}`), "", JSON.stringify(s)].join("\n");
}
