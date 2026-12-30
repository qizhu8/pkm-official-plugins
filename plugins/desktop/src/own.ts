/**
 * The tools for a caller that does the work itself, with a program of its own (`desktop_task {hands: true}`): look_around, capture,
 * run_stretch, read_back. General, for whatever is on the screen; how to do the task is the caller's. No model decides anything here.
 *
 * Kept by code, not by words: a picture is a file and never part of an answer; looks are few, and more come only with work that was
 * done; single steps one after the other are refused. So nobody can fall back to a step, a picture, a model, a step.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask, StepRecord } from "./desktop.js";
import type { HelperEvent } from "./link.js";
import { review, type Probe } from "./safety.js";

/** Pictures of the screen or a window: so many at the beginning, and one more for so many steps that were done. */
const LOOKS = 4, STEPS_PER_LOOK = 20;
/** Stretches of fewer steps than this one, and how many of them there may be before it is no plan any more. */
const SHORT = 4, SHORTS = 6;
/** How long the pictures stay on this computer. */
const DAYS = 3;

export interface Stretched {
  status: "done" | "stopped" | "halted" | "running";
  done: number; of: number; left: number;
  /** Done once more after they were not there; kept after the user took over; those for which nothing could be seen. */
  again: number; kept: number; unproven: number;
  seconds: number;
  parts: string[];
  /** What the user did meanwhile. */
  user: Array<Record<string, unknown>>;
  code?: string; why?: string; part?: string; step?: number;
}
interface View { status?: string; done: number; of: number; doubtful: number; again: number; kept: number; unproven: number; seconds: number; parts: string[]; once?: boolean; user: Array<Record<string, unknown>>;
  halted?: { code: string; why: string; part: string; step: number | null };
  asks?: { key: string; action: Record<string, unknown>; label: string; role: string; window: Probe["window"]; focused: Probe["element"] } }

export interface StretchArgs {
  window?: number; file?: string; digest?: string; plan?: Record<string, unknown>; parts?: unknown[]; steps?: unknown[]; undo?: string[]; within?: number[]; setup?: Record<string, unknown>; only?: string[]; size?: number[];
  title?: string; go?: boolean; /** Parts that were done before PKM ended. */ skip?: string[]; decide?: "done" | "again";
}
/** After each piece; the answer may say that it is to stop. */
export type Tell = (done: number, of: number, now: string) => void | Promise<{ stop?: boolean } | void>;

/** Its text begins with one of the codes agents know: `different`, `covered`, `unclear`, `needs-ok`, `needs-user`, `not-proven`, `stopped`, `budget`. */
export class Refusal extends Error {
  constructor(readonly code: string, message: string) { super(`${code}: ${message}`); }
}

const pictures = (ctx: PluginContext) => path.join(ctx.dataDir, "captures");
/** Those of tasks long over. */
export async function tidy(ctx: PluginContext) {
  const dir = pictures(ctx), old = Date.now() - DAYS * 86_400_000;
  for (const name of await readdir(dir).catch(() => [] as string[])) if ((await stat(path.join(dir, name)).catch(() => null))?.mtimeMs! < old) await rm(path.join(dir, name), { recursive: true, force: true }).catch(() => undefined);
}

export class OwnHands {
  private looks = 0;
  private shorts = 0;
  private steps = 0;
  private n = 0;
  private small = 0;
  /** The last picture of each thing that was looked at: the same again costs nothing. */
  private had = new Map<string, { hash: string; path: string }>();
  private running: Promise<Stretched> | null = null;
  private last: Stretched | null = null;
  private view: View | null = null;
  private loaded = false;
  private stopping = false;
  /** Tools take turns. */
  private turn: Promise<unknown> = Promise.resolve();
  used = Date.now();

  constructor(private readonly ctx: PluginContext, private readonly task: DesktopTask) {}

  get busy() { return !!this.running; }
  /** What is certain so far; `once`: the piece in work has something that may be done only once, and it was begun. */
  get progress() { return { parts: this.view?.parts ?? [], once: this.view?.once === true }; }
  /** For `desktop_task_status`. */
  get state() {
    if (this.running) return { status: "running" as const, ...(this.view ? { done: this.view.done, of: this.view.of } : {}) };
    return this.last;
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(() => { this.used = Date.now(); return work(); });
    this.turn = next.catch(() => undefined);
    return next;
  }
  private async ready() {
    if (this.running) throw new Refusal("busy", "a stretch runs; wait for it with desktop_task_status, or stop it");
    if (this.task.waitsForUser) await this.task.myTurn();
    if (this.task.state !== "running") throw new Refusal("busy", `the task is ${this.task.state}`);
  }

  /** Starts a program or opens a file, unless it is open. */
  async open(app: string, target?: string) {
    return this.inTurn(async () => {
      await this.ready();
      const { windows } = await this.task.link.request<{ windows: Array<{ window?: number; app: string; title?: string }> }>("own.windows", {}, 15_000), low = (s: unknown) => String(s ?? "").toLowerCase().replace(/\.exe$/, "");
      if (!target && windows.some(w => w.window !== undefined && (low(w.app) === low(app) || low(w.title).includes(low(app))))) return;
      const r = await this.task.act([{ type: "open", app, ...(target ? { target } : {}) } as never], `Open ${app}`);
      if (r.status !== "completed") throw new Refusal("different", `${app} did not open: ${r.results.map(x => (x as { error?: string }).error).find(Boolean) ?? r.reason ?? r.status}. If it has to be open, ask the user to open it`);
    });
  }

  async lookAround(args: { window?: number; region?: number[] }) {
    return this.inTurn(async () => {
      await this.ready();
      const all = await this.task.link.request<Record<string, unknown>>("own.windows", {}, 15_000);
      if (args.window === undefined) return all;
      const { controls, title, size, scale, at, inFront } = await this.task.link.request<Record<string, unknown>>("own.look", { window: args.window, region: args.region, controls: true }, 30_000);
      return { ...all, window: { window: args.window, title, at, size, scale, ...(inFront ? { inFront } : {}), controls } };
    });
  }

  private allowed() { return LOOKS + Math.floor(this.steps / STEPS_PER_LOOK); }

  private async picture(args: { window?: number; screen?: number; region?: number[]; small?: boolean }) {
    const key = JSON.stringify([args.window ?? null, args.screen ?? null, args.region ?? null]), before = this.had.get(key);
    if (this.looks >= this.allowed()) throw new Refusal("budget", `${this.looks} pictures were taken and ${this.steps} steps done. Work with the files you have: everything is in them in full resolution. For what your steps changed, read_back gives colours at places and texts without a picture. One more picture comes with every ${STEPS_PER_LOOK} steps done`);
    if (args.small && this.small >= 2) throw new Refusal("budget", "two small copies were made already; let your program read the full picture");
    const dir = path.join(pictures(this.ctx), this.task.id.slice(0, 8)), name = `${++this.n}`;
    await mkdir(dir, { recursive: true });
    const to = path.join(dir, `${name}.png`), small = path.join(dir, `${name}-small.png`);
    const r = await this.task.link.request<{ same: boolean; hash: string; file?: { path: string; width: number; height: number }; small?: unknown; [k: string]: unknown }>("own.look",
      { window: args.window, screen: args.screen, region: args.region, to, ...(args.small ? { small } : {}), ...(before && !args.small ? { unless: before.hash } : {}) }, 30_000);
    const { same, hash, ...said } = r;
    if (same) return { ...said, file: { path: before!.path }, unchanged: "nothing changed since the last picture of it; this is that file" };
    this.looks++;
    if (args.small) this.small++;
    this.had.set(key, { hash, path: to });
    return { ...said, picturesLeft: this.allowed() - this.looks };
  }

  async capture(args: { window?: number; screen?: number; region?: number[]; small?: boolean }) {
    return this.inTurn(async () => {
      await this.ready();
      const step = this.task.begins(this.task.said_("ownLook"), "capture", false);
      try { const r = await this.picture(args); this.task.stepEnds(step); return r; } catch (error) { this.task.stepEnds(step, (error as Error).message); throw error; }
    });
  }

  async readBack(args: { window: number; region?: number[]; points?: number[][]; controls?: boolean; file?: boolean }) {
    return this.inTurn(async () => {
      await this.ready();
      if (args.file) return this.picture(args);
      if (!args.points && !args.controls) throw new Refusal("input", "what: points, controls or file");
      const { hash: _h, same: _s, ...r } = await this.task.link.request<Record<string, unknown>>("own.look", { window: args.window, region: args.region, points: args.points, controls: args.controls }, 30_000);
      return r;
    });
  }

  /** Begins or goes on. It returns when it is over, at the latest after `waitMs`; then it works on, and `state` has it. */
  async run(args: StretchArgs, waitMs: number, tell?: Tell): Promise<Stretched> {
    await this.inTurn(async () => {
      if (this.running && args.go) return;
      await this.ready();
      if (!args.go) await this.load(args);
      else if (!this.loaded) throw new Refusal("input", "there is no stretch to go on with");
      this.stopping = false;
      this.last = null;
      const work = this.follow(args, tell).finally(() => { this.running = null; this.used = Date.now(); this.task.touch(); });
      this.running = work;
      work.catch(() => undefined);
    });
    return this.wait(waitMs);
  }
  /** Until it is over, at most so long. */
  async wait(ms: number): Promise<Stretched> {
    const work = this.running;
    if (!work) return this.last ?? { status: "done", done: 0, of: 0, left: 0, again: 0, kept: 0, unproven: 0, seconds: 0, parts: [], user: [] };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>(r => { timer = setTimeout(() => r(null), ms); timer.unref?.(); });
    try { return await Promise.race([work, late]) ?? this.shape({ ...this.view ?? { done: 0, of: 0, doubtful: 0, again: 0, kept: 0, unproven: 0, seconds: 0, parts: [], user: [] } }, "running"); } finally { clearTimeout(timer); }
  }
  /** At the next safe point. */
  async stop() {
    if (!this.running) return;
    this.stopping = true;
    await this.task.link.request("stretch.stop", {}, 5000).catch(() => undefined);
  }

  private async load(args: StretchArgs) {
    if (!Number.isInteger(args.window)) throw new Refusal("input", "window: its number from look_around");
    if (args.file && (args.parts || args.steps)) throw new Refusal("input", "either a file or the steps themselves");
    const plan = args.plan ?? { ...(args.parts ? { parts: args.parts } : { steps: args.steps ?? [] }), ...(args.undo ? { undo: args.undo } : {}) };
    const view = await this.task.link.request<View>("stretch.load", { window: args.window, ...(args.file ? { file: args.file, digest: args.digest } : { plan }), within: args.within, setup: args.setup, only: args.only ?? [], skip: args.skip ?? [], size: args.size }, 60_000)
      .catch(error => { const [, code, text] = /^(different|window-gone|not-allowed|busy): (.*)$/s.exec((error as Error).message) ?? []; throw new Refusal(code ?? "input", text ?? (error as Error).message); });
    if (view.of < SHORT && ++this.shorts > SHORTS) {
      this.shorts--;
      throw new Refusal("budget", `${SHORTS} stretches of fewer than ${SHORT} steps were run already. Put what belongs together into one: the steps, what to wait for between them (until) and what must be there afterwards (seen)`);
    }
    this.loaded = true;
    this.view = view;
  }

  private shape(v: View, status: Stretched["status"]): Stretched {
    const h = v.halted;
    return { status, done: v.done, of: v.of, left: v.of - v.done, again: v.again, kept: v.kept, unproven: v.unproven, seconds: v.seconds, parts: v.parts, user: v.user,
      ...(h ? { code: h.code, why: h.why, part: h.part, ...(h.step ? { step: h.step } : {}) } : status === "stopped" ? { code: "stopped", why: "it was stopped" } : {}) };
  }

  private async follow(args: StretchArgs, tell?: Tell): Promise<Stretched> {
    const { task } = this, step: StepRecord = task.begins(args.title?.trim().slice(0, 120) || task.said_("ownWork"), "run_stretch", false), name = step.intent;
    let toldAt = 0, asked: Promise<void> = Promise.resolve();
    const heard = (v: View & { waits?: boolean }) => {
      this.view = v;
      const now = v.waits ? task.said_("ownWaits", { n: v.done + 1, m: v.doubtful }) : `${name} · ${v.done}/${v.of}`;
      if (step.intent !== now) { step.intent = now; task.touch(); }
      if (tell && Date.now() - toldAt > 1000) {
        toldAt = Date.now();
        asked = Promise.resolve(tell(v.done, v.of, name)).then(async a => { if (a?.stop) await this.stop(); }, () => undefined);
      }
    };
    const off = task.link.onEvent((e: HelperEvent) => { if (e.event === "stretch") heard(e as unknown as View); });
    // Waiting for him nothing changes, and whoever waits for it must hear of it all the same.
    const beat = tell ? setInterval(() => { if (this.view && Date.now() - toldAt > 5000) heard(this.view); }, 5000) : undefined;
    beat?.unref?.();
    let more: Record<string, unknown> = args.go ? { look: true, ...(args.decide ? { decide: args.decide } : {}) } : {};
    const done0 = this.view?.done ?? 0;
    try {
      for (;;) {
        const v = await task.link.request<View>("stretch.go", more, 24 * 3600_000);
        this.view = v;
        if (v.status !== "asks") {
          const r = this.shape(v, v.status as Stretched["status"]);
          await asked;
          this.last = task.final && r.status !== "done" ? { ...r, status: "stopped", code: "stopped", why: task.record.reason ?? "the task is over" } : r;
          this.steps += Math.max(0, v.done - done0);
          step.intent = `${name} · ${v.done}/${v.of}`;
          task.stepEnds(step, r.why);
          return this.last;
        }
        const a = v.asks!, action = { ...a.action, type: String(a.action.type) } as never;
        const need = review([action], task.record.goal, [{ window: a.window, element: { role: a.role, name: a.label } }], a.focused, a.window, [], true);
        if (need.level === "ok") { more = { clear: a.key }; continue; }
        if (this.stopping || !(await task.mayI(need))) {
          this.last = { ...this.shape(v, "halted"), code: "needs-ok", why: `“${a.label}” was not allowed by the user, or nobody answered; do not work around it` };
          task.stepEnds(step, this.last.why);
          return this.last;
        }
        if (task.waitsForUser) await task.myTurn();
        more = { clear: a.key, once: true, look: true };
      }
    } catch (error) {
      task.stepEnds(step, (error as Error).message);
      this.last = { ...this.shape(this.view!, task.final ? "stopped" : "halted"), code: task.final ? "stopped" : "helper", why: task.final ? task.record.reason ?? "the task is over" : (error as Error).message };
      return this.last;
    } finally {
      off();
      clearInterval(beat);
    }
  }
}

/** The same file as a Recipe names it. */
export const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");
