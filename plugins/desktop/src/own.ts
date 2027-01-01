/**
 * The tools for a caller that does the work itself, with a program of its own (`desktop_task {hands: true}`): look_around, capture,
 * run_stretch, read_back. General, for whatever is on the screen; how to do the task is the caller's. No model decides anything here.
 *
 * Kept by code, not by words: a picture is a file and never part of an answer; looks are few, and more come only with work that was
 * done; single steps one after the other are refused. So nobody can fall back to a step, a picture, a model, a step.
 */
import { addTo } from "./guide.js";
import { index as manualFor, lookUp } from "./manual.js";
import { surveyText, Tries, type Try } from "./tries.js";
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask, StepRecord } from "./desktop.js";
import type { HelperEvent } from "./link.js";
import { review, type Probe, type Review } from "./safety.js";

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
  /** All of it in one sentence. */
  summary: string;
}
interface View { status?: string; done: number; of: number; doubtful: number; again: number; kept: number; unproven: number; seconds: number; parts: string[]; once?: boolean; user: Array<Record<string, unknown>>;
  halted?: { code: string; why: string; part: string; step: number | null };
  asks?: { key: string; kind: "point" | "keys"; setup: boolean; action: Record<string, unknown>; label: string; role: string; window: Probe["window"]; focused: Probe["element"] } }

export interface StretchArgs {
  window?: number; file?: string; digest?: string; plan?: Record<string, unknown>; parts?: unknown[]; steps?: unknown[]; undo?: string[]; within?: number[]; setup?: Record<string, unknown>; only?: string[]; size?: number[];
  title?: string; go?: boolean; /** Parts that were done before PKM ended. */ skip?: string[]; decide?: "done" | "again";
}
/** After each piece; the answer may say that it is to stop. */
export type Tell = (done: number, of: number, now: string) => void | Promise<{ stop?: boolean } | void>;

/** What has a name of its own and does something when it is clicked; and what only holds other things or a picture. */
const PRESSED = /^(split )?button$|^(hyperlink|menu item|list item|tree item|tab item|check box|radio button|data item|header item|table|spinner|app bar|element)$/, HARMLESS = /^(edit|combo box|text|scroll bar|slider|thumb|title bar|separator|list|tree|tab|menu|menu bar|tool bar|status bar|header|calendar|progress bar)$/;
type Asks = NonNullable<View["asks"]>;
/**
 * Whether what is about to be pressed may be. `ok`; or a question to the user, `each` time or once for this thing in this task. What
 * cannot be known counts as a risk: a button without a name, Enter where nobody knows what has the keyboard, a place in a window that is
 * one picture for Windows.
 */
export function judge(a: Asks, goal: string, words: { surface: string; nameless: string; unknownKeys: string }): { need: Review | null; each: boolean } {
  const known = review([{ ...a.action, type: String(a.action.type) } as never], goal, [{ window: a.window, element: { role: a.role, name: a.label } }], a.focused, a.window, [], true);
  if (known.level !== "ok") return { need: known, each: true };
  const ask = (why: string, label: string, each: boolean) => ({ need: { level: "approve", kind: "unknown", label, why } as Review, each });
  const title = a.window?.title || a.window?.app || "?";
  if (a.kind === "keys") {
    const keys = (a.action.keys as string[] ?? []).map(k => k.toUpperCase());
    // Shortcuts and letters are what the caller says they are; these press whatever is there.
    const presses = keys.some(k => ["ENTER", "RETURN", "SPACE", "DELETE", "DEL"].includes(k)) || keys.includes("ALT");
    return presses && !(a.label && (HARMLESS.test(a.role) || a.role === "document" || PRESSED.test(a.role))) ? ask(words.unknownKeys, `${keys.join("+")} · ${title}`, true) : { need: null, each: false };
  }
  if (HARMLESS.test(a.role) || PRESSED.test(a.role) && a.label && a.role !== "element") return { need: null, each: false };
  if (PRESSED.test(a.role)) return ask(words.nameless, title, true);
  return ask(words.surface, title, false);
}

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

  /** When it opened a program that has not answered yet (gained.ts). */
  openedAt = 0;
  /** Starts a program or opens a file, unless it is open. */
  async open(app: string, target?: string) {
    return this.inTurn(async () => {
      await this.ready();
      const { windows } = await this.task.link.request<{ windows: Array<{ window?: number; app: string; title?: string }> }>("own.windows", {}, 15_000), low = (s: unknown) => String(s ?? "").toLowerCase().replace(/\.exe$/, "");
      if (!target && windows.some(w => w.window !== undefined && (low(w.app) === low(app) || low(w.title).includes(low(app))))) return;
      await this.seen();
      const from = Date.now(), r = await this.task.act([{ type: "open", app, ...(target ? { target } : {}) } as never], `Open ${app}`, undefined, undefined, false, { opens: true });
      if (r.status !== "completed") throw new Refusal("different", `${app} did not open: ${r.results.map(x => (x as { error?: string }).error).find(Boolean) ?? r.reason ?? r.status}. If it has to be open, ask the user to open it`);
      this.openedAt = from;
    });
  }

  /** What is done next is checked against what was in front before; no picture is kept. */
  private async seen() { if (!this.task.lastFrame) await this.task.observe({ uiTree: false }); }
  /** This program is open and in front. */
  async front(app: string) {
    await this.open(app);
    return this.inTurn(async () => {
      await this.ready();
      await this.seen();
      const r = await this.task.act([{ type: "focus_app", app }] as never, `Bring ${app} to the front`);
      if (r.status !== "completed") throw new Refusal("covered", `${app} did not come to the front: ${r.results.map(x => (x as { error?: string }).error).find(Boolean) ?? r.reason ?? r.status}`);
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

  private tries: Tries | null = null;
  /** Tries out what the caller wants to know of a window, or all its buttons (tries.ts). */
  async tryOut(args: { window: number; survey?: boolean; click?: boolean; names?: Record<string, unknown>; tries?: Try[]; guide?: string; page?: string }) {
    return this.inTurn(async () => {
      await this.ready();
      if (!args.survey && !args.names && !args.tries?.length && !args.page) throw new Refusal("input", "survey, names, tries or page");
      if (args.tries && args.tries.length > 20) throw new Refusal("input", "at most 20 tries at once");
      // It has to be in front: what is pressed goes there.
      const { app } = (await this.task.link.request<{ windows: Array<{ window?: number; app: string }> }>("own.windows", {}, 15_000)).windows.find(w => w.window === args.window) ?? { app: "" };
      if (args.page) return { program: app, page: await lookUp(this.ctx, app, args.page) };
      await this.task.link.request("own.look", { window: args.window, region: [0, 0, 8, 8], controls: true }, 30_000);
      if (args.guide && app) await addTo(this.ctx, app, { given: args.guide });
      const step = this.task.begins(this.task.said_("trying", { n: 0, of: "…" }), "try_steps", false), said = (n: number, of: number) => { step.intent = this.task.said_("trying", { n, of }); this.task.touch(); this.used = Date.now(); };
      try {
        const t = this.tries ??= new Tries(this.ctx, this.task);
        const r = args.tries?.length ? await t.steps(args.tries) : args.names ? await t.named(args.names, args.click !== false, said) : await t.survey(args.click !== false, said);
        this.steps += "results" in r ? r.results.length : r.tried.length;
        const dir = path.join(pictures(this.ctx), this.task.id.slice(0, 8)), to = path.join(dir, `sheet-${++this.n}.jpg`);
        await mkdir(dir, { recursive: true });
        const sheet = await t.sheet({ to, ...("nameless" in r && r.nameless.length ? { only: r.nameless, icons: true } : "tried" in r ? { only: r.tried.filter(x => x.does && x.does.what !== "nothing").map(x => x.n) } : { only: r.results.map(x => Number(x.n)).filter(Boolean) }) });
        this.task.stepEnds(step);
        const guide = await manualFor(this.ctx, r.app, this.task.record.goal);
        return { ...("tried" in r ? { program: r.app, found: r.found, buttons: surveyText(r).split("\n").slice(1), ...(r.nameless.length ? { nameless: r.nameless, next: "Look at the sheet and call again with names: {number: what it is called}; then the harmless ones are pressed" } : {}), ...(r.stopped ? { stopped: r.stopped } : {}), seconds: r.seconds } : { program: r.app, results: r.results, ...(r.stopped ? { stopped: r.stopped } : {}) }),
          ...(sheet.path ? { sheet: { path: sheet.path, width: sheet.width, height: sheet.height } } : {}), ...(guide ? { guide: guide.text } : {}) };
      } catch (error) {
        this.task.stepEnds(step, (error as Error).message);
        const [, code, text] = /^(\w[\w-]*): (.*)$/s.exec((error as Error).message) ?? [];
        throw code ? new Refusal(code, text) : error;
      }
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
    if (!work) return this.last ?? { summary: "Nothing was done.", status: "done", done: 0, of: 0, left: 0, again: 0, kept: 0, unproven: 0, seconds: 0, parts: [], user: [] };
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
    const seen = v.done - v.unproven, sum = `${v.unproven ? `${seen} of ${v.of} steps were seen to be done; for ${v.unproven} more nothing could be seen, so whether they worked is not known` : `${v.done} of ${v.of} steps are done, all of them seen`}${v.user.length ? "; the user changed something meanwhile" : ""}.`;
    return { summary: status === "halted" && h ? `Stopped at step ${h.step ?? "?"} of part ${h.part}: ${h.why}. ${sum}` : sum, status, done: v.done, of: v.of, left: v.of - v.done, again: v.again, kept: v.kept, unproven: v.unproven, seconds: v.seconds, parts: v.parts, user: v.user,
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
        const a = v.asks!, { need, each } = judge(a, task.record.goal, task.judged());
        if (!need) { more = { clear: a.key }; continue; }
        // What prepares a part is done again whenever PKM comes back to it: nothing that sends belongs there.
        if (a.setup && each) {
          this.last = { ...this.shape(v, "halted"), code: "input", why: `“${a.label || need.label}” in the setup of a part would send, pay or delete, or it cannot be known what it does; it belongs into the steps, with once: true` };
          task.stepEnds(step, this.last.why);
          return this.last;
        }
        if (this.stopping || !(await task.mayI(need))) {
          this.last = { ...this.shape(v, "halted"), code: "needs-ok", why: `“${a.label}” was not allowed by the user, or nobody answered; do not work around it` };
          task.stepEnds(step, this.last.why);
          return this.last;
        }
        if (task.waitsForUser) await task.myTurn();
        more = { clear: a.key, once: each, look: true };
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
