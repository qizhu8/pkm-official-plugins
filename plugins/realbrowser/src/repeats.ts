/** Runs of recorded steps (replay.ts) for the user: one in each window, shown while it runs, and stopped by him at any time. */
import type { PluginContext } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { asAgent } from "./acting.js";
import { control, userRecords } from "./control.js";
import type { Driver } from "./driver.js";
import type { Classification } from "./page.js";
import type { Recorder } from "./record.js";
import { shownSteps, type Shown } from "./recipe.js";
import { filled, safeUrl } from "./recordmodel.js";
import { Replay, type Outcome, type ReplayHost, type ReplayRequest } from "./replay.js";
import type { BrowserWindow } from "./window.js";

const ASKS_MS = 10 * 60_000, KEPT = 20;
const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
/** A run goes on after the call that began it. */
const request = (run: Run) => run.request.values ?? {};
const apart = new AsyncResource("pkm.realbrowser.repeat");

/** Reasons that are the user's to clear: he does it in the page, then it goes on. */
const HIS = new Set(["secret", "sign-in", "code", "payment", "check", "drag", "user", "pkm"]), VALUES = new Set(["values", "option", "value", "file"]);
export interface ActionHost {
  /** The browser of this name, open and usable now; else says why not. */ window(name: string): Promise<BrowserWindow>;
  call<T>(capability: string, method: string, params: object): Promise<T>;
}
interface Run { id: string; window: string; recording: string | null; state: "running" | "asks" | "over"; step: string; index: number; steps: number; outcome: Outcome | null; request: ReplayRequest; stop: boolean; asked: string | null; changed: Array<() => void> }
export interface RepeatHost {
  ctx(): PluginContext; windows(id: unknown): BrowserWindow; driver(w: BrowserWindow, tab: string): Driver;
  ask(w: BrowserWindow, tab: string, url: string, risk: Classification, approval?: string): ReturnType<ReplayHost["ask"]>;
  files: ReplayHost["files"];
  audit(entry: { actor: string; op: string; identity?: string; window?: string; outcome: string; detail?: unknown }): void;
}

export class Repeats {
  private readonly runs = new Map<string, Run>();
  private readonly answers = new Map<string, (state: string) => void>();
  constructor(private readonly recorder: Recorder, private readonly host: RepeatHost) {}

  /** `id`: a recording, or `steps` with their `params`. `again`: a run that stopped; it goes on at `from` in the same tabs. */
  start(p: any) {
    const w = this.host.windows(p.window), old = p.again ? this.runs.get(String(p.again)) : undefined;
    if (this.recorder.on(w)) throw userRecords();
    if ([...this.runs.values()].some(r => r.window === w.id && r.state !== "over")) throw fail("BUSY", "steps are being repeated in this browser already");
    if ([...control.state(w.id).tabs.values()].some(t => t.busy)) throw fail("BUSY", "PKM is working in this browser; stop it first");
    const rec = typeof p.id === "string" ? this.recorder.get(p.id) : null, steps = rec?.steps ?? p.steps ?? old?.request.steps;
    if (!Array.isArray(steps) || !steps.length || steps.length > 500) throw fail("INVALID_ARGUMENT", "steps: the steps of a recording");
    const values = p.values && typeof p.values === "object" ? p.values : old?.request.values ?? {};
    const request: ReplayRequest = { steps, params: rec?.params ?? p.params ?? old?.request.params ?? [], tabs: rec?.tabs ?? p.tabs ?? old?.request.tabs, values, from: Number(p.from) || 0, ...(old?.request.map ? { map: old.request.map } : {}), ...(p.waitMs ? { waitMs: Number(p.waitMs) } : {}) };
    const run: Run = { id: randomUUID(), window: w.id, recording: rec?.id ?? old?.recording ?? null, state: "running", step: steps[request.from!]?.id ?? "", index: request.from!, steps: steps.length, outcome: null, request, stop: false, asked: null, changed: [] };
    this.runs.set(run.id, run);
    while (this.runs.size > KEPT) this.runs.delete(this.runs.keys().next().value!);
    void apart.runInAsyncScope(() => this.go(w, run, typeof p.tab === "string" ? p.tab : null));
    return { run: run.id };
  }

  private async go(w: BrowserWindow, run: Run, tab: string | null) {
    try {
      // In a tab of its own, unless he names one: what he has open stays as it is.
      const first = run.request.map?.[run.request.steps[run.request.from ?? 0]?.tab], at = tab ?? (first && w.tabs.has(first) ? first : await w.newTab());
      for (;;) {
        const lease = control.lease(w.id, at, "PKM", "repeat", { by: `job:repeat ${run.id}`, holds: () => !run.stop });
        const check = () => { if (run.stop) throw fail("STOPPED", "you stopped it"); if (!w.alive) throw fail("NO_WINDOW", "the window was closed"); lease.check(); };
        const replay = new Replay(w, run.request, { driver: this.host.driver, check, files: this.host.files, site: async () => null,
          ask: (w, url, risk, approval) => this.host.ask(w, at, url, risk, approval), told: (step, index) => { Object.assign(run, { step, index }); this.tell(run); } });
        try { run.outcome = await asAgent({ lease, actor: "PKM", op: "repeat" }, async () => { lease.touch(at); await w.label.confirm(at); return replay.run(at); }); }
        finally { lease.end(); run.request = { ...run.request, map: replay.map }; }
        const o = run.outcome;
        // His yes in PKM, and it goes on from there. No answer: it stays as it is.
        if (o.status !== "approval-required" || !o.approvalId || run.stop) break;
        run.state = "asks"; run.asked = o.approvalId; run.index = o.index;
        this.tell(run);
        const state = await this.answer(o.approvalId);
        if (run.stop || state !== "approved") { if (state === "denied") run.outcome = { ...o, status: "denied", why: "denied", reason: "you said no to this step", choices: ["skip", "stop"] }; break; }
        run.state = "running"; run.asked = null;
        run.request = { ...run.request, from: o.index, approval: o.approvalId };
      }
    } catch (error) {
      const code = (error as { code?: string }).code ?? "failed", at = run.index;
      run.outcome = { status: "stopped", why: code === "STOPPED" || code === "TAB_HIDDEN" ? "user" : code.toLowerCase(), reason: run.stop ? "you stopped it" : (error as Error).message.slice(0, 300), step: run.step, index: at, choices: ["again", "myself", "stop"], done: [] };
    }
    run.state = "over";
    if (run.recording && run.outcome?.status === "completed") try { this.recorder.tried(run.recording, request(run)); } catch { /* deleted meanwhile */ }
    // Nothing goes on after it: the window says at once that nobody works there.
    control.release(w.id, `job:repeat ${run.id}`);
    const o = run.outcome!;
    this.host.audit({ actor: "PKM", op: "record.replay", identity: w.identity.id, window: w.id, outcome: o.status, detail: { recording: run.recording, steps: run.steps, ...("index" in o ? { at: o.index, why: o.why } : {}) } });
    this.tell(run);
  }
  /** Where the runs of a Recipe stopped, by its work: to go on in the same tabs. In memory only. */
  private readonly left = new Map<string, { run: string; at: number }>();
  /**
   * The same as an Action of PKM (recipe.ts, `repeat_shown_steps`): runs to its end, or says where and why it stopped. Its own questions (before what submits,
   * sends, buys or deletes) stay as they are.
   */
  async action(p: { browser: string; steps: Shown[]; way?: string; values?: Record<string, string>; from?: number; close?: boolean; $run?: { id: string; work: string; goesOn?: boolean } }, host: ActionHost): Promise<object> {
    const failed = (code: string, message: string, repair?: string, more: object = {}) => ({ $failed: { code, message, ...(repair ? { repair } : {}) }, ...more });
    let lesson: ReturnType<typeof shownSteps>; try { lesson = shownSteps(p); } catch (error) { return failed("input", `${(error as Error).message}.`, "Show it to PKM once more."); }
    const of = lesson.steps.length, missing = lesson.params.filter(x => !x.secret && x.from !== "address" && !p.values?.[x.key]).map(x => x.key);
    if (missing.length) return failed("input", `Values are missing: ${missing.join(", ")}.`);
    let w: BrowserWindow; try { w = await host.window(p.browser); } catch (error) { const e = error as { code?: string; message: string }; return failed(e.code === "BY_HAND" ? "permission" : "input", e.message, e.code === "BY_HAND" ? "Let agents help in that browser, or close it. Then go on from there." : undefined); }
    const work = p.$run?.work ?? "", last = this.left.get(work), goes = last && this.runs.get(last.run)?.window === w.id ? last : null, from = goes ? p.from ? Math.min(of, p.from) - 1 : goes.at : 0;
    const { run } = this.start({ window: w.id, steps: lesson.steps, params: lesson.params, tabs: lesson.tabs, values: p.values ?? {}, from, ...(goes ? { again: goes.run } : {}) });
    let r = this.shown(this.runs.get(run)!), told = "";
    for (; r.state !== "over"; r = await this.state(run, 2000) as typeof r) {
      const now = p.steps[Math.min(r.index, of - 1)]?.say ?? "", text = `${r.index} ${r.state}`;
      if (!p.$run) continue;
      // Said when a step begins, and now and then while one takes long.
      if (text === told && Date.now() % 20_000 > 2500) continue;
      told = text;
      const a = await host.call<{ stop?: boolean; gone?: boolean }>("pkm.workflows", "automations.progress", { run: p.$run.id, done: r.index, of, now: (r.state === "asks" ? `Needs your yes: ${now}` : now).slice(0, 200) }).catch(() => null);
      if (a?.stop || a?.gone) this.stop(run);
    }
    const o = r.outcome!, tab = this.runs.get(run)!.request.map?.[lesson.steps.at(-1)!.tab];
    if (o.status === "completed") {
      this.left.delete(work);
      const at = tab ? w.tabs.get(tab) : null, s = filled(lesson.steps.at(-1)!, lesson.params, p.values ?? {}, k => lesson.params.some(x => x.key === k && x.from === "address")), seen = s.after?.marks.map(m => m.name).find(m => !/\{\{/.test(m)) ?? at?.title ?? "";
      const out = { done: of, of, seen: seen.slice(0, 300), address: safeUrl(at?.url ?? "").slice(0, 1000) };
      if (p.close) for (const id of Object.values(this.runs.get(run)!.request.map ?? {})) if (w.tabs.size > 1) await w.closeTab(id).catch(() => undefined);
      return out;
    }
    this.left.set(work, { run, at: o.index });
    while (this.left.size > KEPT) this.left.delete(this.left.keys().next().value!);
    const code = HIS.has(o.why) || o.status === "denied" || o.why === "asks" ? "permission" : VALUES.has(o.why) ? "input" : o.why === "unproven" ? "not-proven" : o.reason === "you stopped it" ? "stopped" : ["closed", "no_window"].includes(o.why) ? "interrupted" : "changed";
    return failed(code, `Step ${o.index + 1} of ${of}, “${p.steps[o.index]?.say ?? ""}”: ${o.reason}.`.replace(/\.\.$/, "."), HIS.has(o.why) ? "Do this step yourself in the browser, then go on from there." : code === "changed" ? "Look at the page. Do the step yourself and go on after it, or show PKM the steps once more." : undefined,
      { done: o.index, of, seen: "", address: "", $next: [...(o.choices.includes("again") || HIS.has(o.why) ? [{ choice: "go-on", with: { from: o.index + 1 } }] : []), ...(o.index + 2 <= of ? [{ choice: "did-it", with: { from: o.index + 2 } }] : [])] });
  }
  /** Answered before anybody waited for it: the question is there a moment earlier. */
  private readonly early = new Map<string, string>();
  private answer(id: string) { const was = this.early.get(id); this.early.delete(id); return was ? Promise.resolve(was) : new Promise<string>(done => { const t = setTimeout(() => { this.answers.delete(id); done("none"); }, ASKS_MS); t.unref?.(); this.answers.set(id, s => { clearTimeout(t); this.answers.delete(id); done(s); }); }); }
  decided(id: unknown, state: unknown) {
    const waits = this.answers.get(String(id));
    if (waits) return waits(String(state));
    this.early.set(String(id), String(state));
    while (this.early.size > KEPT) this.early.delete(this.early.keys().next().value!);
  }

  private tell(run: Run) { for (const f of run.changed.splice(0)) f(); void this.host.ctx().publish("realbrowser.record.changed", { run: run.id, state: run.state, step: run.index }, { durable: false }).catch(() => undefined); }
  private shown(run: Run) { return { run: run.id, window: run.window, recording: run.recording, state: run.state, step: run.step, index: run.index, steps: run.steps, ...(run.asked ? { approvalId: run.asked } : {}), outcome: run.state === "over" ? run.outcome : null }; }
  now() { const r = [...this.runs.values()].findLast(r => r.state !== "over"); return r ? this.shown(r) : null; }
  async state(id: string, waitMs: number) {
    const run = this.runs.get(id);
    if (!run) throw fail("NOT_FOUND", "no such run");
    if (run.state !== "over" && waitMs > 0) await Promise.race([new Promise<void>(r => run.changed.push(r)), new Promise(r => setTimeout(r, waitMs))]);
    return this.shown(run);
  }
  stop(id: string) { const run = this.runs.get(id); if (!run) throw fail("NOT_FOUND", "no such run"); run.stop = true; if (run.asked) this.answers.get(run.asked)?.("none"); return { stopped: true }; }
  gone(w: BrowserWindow) { for (const r of this.runs.values()) if (r.window === w.id && r.state !== "over") this.stop(r.id); }
  stopAll() { for (const r of this.runs.values()) if (r.state !== "over") this.stop(r.id); }
}
