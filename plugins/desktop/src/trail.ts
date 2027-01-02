/**
 * What PKM did, step by step, and how: one list for every task, exploring run, lesson, test and recording. The bar on his screen and the page show
 * the same data. It is written by the code that RUNS a step, never from what a model says it did: an Action or Recipe counts as one only with
 * the id of its run, a step from the manual only with the function it was taken from; anything else is "by hand".
 */
import { randomUUID } from "node:crypto";
import { clean } from "./request.js";

/** Action and Recipe of PKM · the steps stand in the manual · worked out by the model (or fixed code of this plugin) · he showed it. */
export type How = "action" | "recipe" | "manual" | "hand" | "shown";
export type StepState = "next" | "now" | "waits" | "done" | "failed" | "skipped";
export interface Begin {
  /** What, in his words, one line: "Crop the picture". */ words: string;
  how: How;
  /** The badge: "Crop a picture", "Paint › Crop". */ name?: string;
  /** action, recipe: the id of the run (needed). */ run?: string;
  /** What a click opens: the Action's technical name, or the manual and its function (needed for manual, shown). */ ref?: { automation?: string; app?: string; function?: string };
  /** A step of a Recipe, or a part of a step. */ under?: string;
  /** A stage of the task (stages.ts): what is done for it stands under it while it goes on. */ stage?: true;
  /** Why this way, only when it is not obvious: "no Action for it yet". */ why?: string;
  /** What went in, as he may see it: names and values, no passwords. */ input?: Record<string, unknown>;
}
export interface End { state: "done" | "failed" | "skipped"; /** What a program read: "640 × 480". */ saw?: string; /** Failed: why, one line. */ why?: string; /** In nano credits, only of this step. */ nano?: number; output?: Record<string, unknown> }
export interface TrailStep extends Omit<Begin, "under"> { id: string; under?: string; state: StepState; at?: number; ms?: number; nano?: number; saw?: string; /** Another way was taken: "keys did nothing, took the menu". */ turns: string[]; output?: Record<string, unknown>; failed?: string }

export type Wrote = "added" | "changed" | "proven" | "absent" | "caution" | "linked";
export interface Because { /** Tried on the program · read somewhere · he showed or said it · a task found it wrong. */ kind: "operated" | "read" | "shown" | "task"; /** The trial, link, lesson or task. */ ref?: string; text?: string }
export interface Difference { /** "Step 2", "Check", "Caution", "Shortcut". */ line: string; was?: string; now?: string }
export interface ManualChange {
  id: string; at: number; what: Wrote; app: string; appName: string; function?: { id: string; name: string }; differences: Difference[]; because: Because;
  /** The step of this run that caused it. */ step?: string;
  /** It contradicts what he wrote or showed: nothing was changed, he is asked. */ proposed?: true; undone?: true; /** linked. */ automation?: string;
}
export interface Asks { id: string; text: string; buttons: Array<{ id: string; label: string; main?: boolean; /** On the page, for the pointer. */ tip?: string }> }

export type TrailEvent = { type: "plan"; steps: TrailStep[] } | { type: "begun" | "ended" | "turn"; step: TrailStep } | { type: "manual"; change: ManualChange } | { type: "asks"; asks: Asks | null };
export interface TrailData { steps: TrailStep[]; manual: ManualChange[]; asks: Asks | null }

const short = (t: unknown, most = 200) => clean(t, most);
export class Trail {
  readonly steps: TrailStep[] = [];
  readonly manual: ManualChange[] = [];
  asks: Asks | null = null;
  /** Everything that begins now is a part of this step. */
  within: string | undefined;
  private answer: ((id: string) => void) | null = null;
  constructor(private readonly said: (e: TrailEvent) => void = () => undefined) {}

  /** Never more than what is proven by what it names. */
  private honest(b: Begin): Begin {
    if ((b.how === "action" || b.how === "recipe") && !b.run) return { ...b, how: "hand" };
    if ((b.how === "manual" || b.how === "shown") && !(b.ref?.app && b.ref.function)) return { ...b, how: "hand" };
    return b;
  }
  private made(b: Begin, state: StepState): TrailStep { const h = this.honest(b); return { ...(this.within ? { under: this.within } : {}), ...h, id: randomUUID(), words: short(h.words), ...(h.name ? { name: short(h.name, 80) } : {}), ...(h.why ? { why: short(h.why) } : {}), state, turns: [] }; }

  /** The parts that are to come, when they are known: he sees all of them from the start. Their way may still change. */
  plan(parts: Array<Pick<Begin, "words" | "how" | "name" | "ref" | "why" | "stage">>): string[] {
    const steps = parts.map(p => ({ ...this.made({ ...p, how: "hand" }, "next"), how: p.how, ...(p.name ? { name: short(p.name, 80) } : {}) }));
    this.steps.push(...steps);
    this.said({ type: "plan", steps });
    return steps.map(s => s.id);
  }
  /** The step that runs now: what the hand does while it runs belongs to it. */
  get open(): string | undefined { return this.steps.findLast(s => s.state === "now" || s.state === "waits")?.id; }
  /** What was planned and will not be done this way. */
  drop() { for (let i = this.steps.length; i--;) if (this.steps[i].state === "next") this.steps.splice(i, 1); this.said({ type: "plan", steps: [] }); }
  /** A step begins; `planned`: the id `plan` gave it. */
  begin(b: Begin, planned?: string): string {
    const was = planned ? this.steps.find(s => s.id === planned) : undefined, made = this.made(b, "now"), step = was ? Object.assign(was, { ...made, id: was.id, turns: was.turns }) : made;
    step.at = Date.now();
    if (!was) this.steps.push(step);
    this.said({ type: "begun", step });
    return step.id;
  }
  /** The way was changed in the middle of a step: one short line in his words. */
  turn(id: string, text: string, to?: Pick<Begin, "how" | "name" | "ref" | "run">) {
    const s = this.steps.find(x => x.id === id);
    if (!s) return;
    if (text) s.turns.push(short(text));
    if (to) { const h = this.honest({ words: s.words, ...to }); s.how = h.how; s.name = h.name; s.ref = h.ref; s.run = h.run; }
    this.said({ type: "turn", step: s });
  }
  end(id: string, e: End) {
    const s = this.steps.find(x => x.id === id);
    if (!s) return;
    Object.assign(s, { state: e.state, ms: Date.now() - (s.at ?? Date.now()), ...(e.saw ? { saw: short(e.saw) } : {}), ...(e.why ? { failed: short(e.why) } : {}), ...(e.nano ? { nano: e.nano } : {}), ...(e.output ? { output: e.output } : {}) });
    this.said({ type: "ended", step: s });
  }
  /** What a write to a manual gave back (store.ts `learn`, `prove`, `link`). Without `step` it belongs to the step that runs now. */
  wrote(changes: ManualChange[], step = this.open) {
    for (const c of changes) { const change = { ...c, ...(step ? { step } : {}) }; this.manual.push(change); this.said({ type: "manual", change }); }
  }
  /** One question, with its buttons in the bar and on the page. Null: it was closed without an answer (the end of the run). */
  ask(text: string, buttons: Asks["buttons"]): Promise<string | null> {
    this.answer?.("");
    const asks = this.asks = { id: randomUUID(), text: short(text, 400), buttons };
    this.said({ type: "asks", asks });
    return new Promise(resolve => { this.answer = id => { this.answer = null; this.asks = null; this.said({ type: "asks", asks: null }); resolve(buttons.some(b => b.id === id) ? id : null); }; });
  }
  /** The question is no longer one. */
  unask() { this.answer?.(""); }
  answered(askId: string, button: string): boolean { if (!this.answer || this.asks?.id !== askId) return false; this.answer(button); return true; }
  close() { this.answer?.(""); for (const s of this.steps) if (s.state === "now" || s.state === "waits") this.end(s.id, { state: "failed", why: "stopped" }); else if (s.state === "next") s.state = "skipped"; }
  data(): TrailData { return { steps: this.steps, manual: this.manual, asks: this.asks }; }
}

export interface Counts { steps: number; action: number; recipe: number; manual: number; hand: number; shown: number; failed: number; added: number; corrected: number; proven: number; absent: number; cautions: number; linked: number; proposed: number }
/** Steps of a Recipe are part of it and are not counted again. */
export function counts(d: Pick<TrailData, "steps" | "manual">): Counts {
  const ran = d.steps.filter(s => !s.under && s.state !== "next" && s.state !== "skipped"), how = (h: How) => ran.filter(s => s.how === h).length, real = d.manual.filter(c => !c.undone && !c.proposed), what = (w: Wrote) => real.filter(c => c.what === w).length;
  return { steps: ran.length, action: how("action"), recipe: how("recipe"), manual: how("manual"), hand: how("hand"), shown: how("shown"), failed: ran.filter(s => s.state === "failed").length, added: what("added"), corrected: what("changed"), proven: what("proven"), absent: what("absent"), cautions: what("caution"), linked: what("linked"), proposed: d.manual.filter(c => c.proposed && !c.undone).length };
}
