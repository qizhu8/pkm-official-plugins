/** Runs of recorded steps (replay.ts) for the user: one in each window, shown while it runs, and stopped by him at any time. */
import type { PluginContext } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { asAgent } from "./acting.js";
import { control, userRecords } from "./control.js";
import type { Driver } from "./driver.js";
import type { Classification } from "./page.js";
import type { Recorder } from "./record.js";
import { Replay, type Outcome, type ReplayHost, type ReplayRequest } from "./replay.js";
import type { BrowserWindow } from "./window.js";

const ASKS_MS = 10 * 60_000, KEPT = 20;
const fail = (code: string, words: string) => Object.assign(new Error(words), { code });
/** A run goes on after the call that began it. */
const apart = new AsyncResource("pkm.realbrowser.repeat");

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
    // Nothing goes on after it: the window says at once that nobody works there.
    control.release(w.id, `job:repeat ${run.id}`);
    const o = run.outcome!;
    this.host.audit({ actor: "PKM", op: "record.replay", identity: w.identity.id, window: w.id, outcome: o.status, detail: { recording: run.recording, steps: run.steps, ...("index" in o ? { at: o.index, why: o.why } : {}) } });
    this.tell(run);
  }
  private answer(id: string) { return new Promise<string>(done => { const t = setTimeout(() => { this.answers.delete(id); done("none"); }, ASKS_MS); t.unref?.(); this.answers.set(id, s => { clearTimeout(t); this.answers.delete(id); done(s); }); }); }
  decided(id: unknown, state: unknown) { this.answers.get(String(id))?.(String(state)); }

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
