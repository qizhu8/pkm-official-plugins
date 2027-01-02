import type { TaskRecord } from "./desktop.js";
import { clean, shortOf } from "./request.js";
import { progress, type Item } from "./job.js";
import { fill, words, type Lang } from "./text.js";
import { doingLine, type HowShown, type TrailPanel, forBar, trailPanel, waited } from "./bar.js";
import { head, used } from "./usage.js";

export type PanelPhase = "looking" | "choosing";
export interface PanelContent {
  op: "panel";
  stop: string;
  title: string;
  /** The program it works in, when it is one: what Windows starts it by. */ icon?: string;
  /** What it cost so far, of how much, by which model. */
  usage?: string;
  /** What it can see. */
  sees?: string;
  /** Buttons for how it goes in a page (watch.ts). */
  tools?: Array<{ id: string; label: string }>;
  steps: Array<{ state: "done" | "failed" | "now" | "next" | "row" | "waits"; text: string; /** A step of the row above it. */ inner?: boolean } & HowShown>;
  /** How each step is done, and one question (trail.ts). */
  trail?: TrailPanel;
  /** At its foot he can say what should be different. */
  say?: { hint: string; note: string; frame: Record<string, string> };
  /** How much of a job is done, 0 to 1. */
  part?: number;
  /** For the folded list: how far it is, and the row. */
  short?: string;
  /** What Copy gives when it is over. */
  copy?: string;
}

/** Whole, without what looks like a password or code: the list wraps and scrolls. */
const line = (s: string) => clean(s, 500);

/** Where a step is done, when it is not the screen. */
const way = (s: { way?: string }, w: ReturnType<typeof words>) => s.way === "browser" ? w.web.way : "";

/** What is meant and what came of it; never what is typed. Every step: the list shows all of them. */
export function panel(record: TaskRecord, phase: PanelPhase, lang: Lang, watch?: { tools(w: ReturnType<typeof words>["web"]["tools"]): Array<{ id: string; label: string }>; waiting: boolean }, ms = 0, /** Since when it chooses. */ since = Date.now()): PanelContent {
  const w = words(lang);
  // A step handed to the user is not over: it is what waits now.
  // Of a job: what came of the items so far, then the steps of the one it works on.
  const { job } = record, at = job?.items.findIndex(i => i.state === "working") ?? -1;
  const over: PanelContent["steps"] = (job?.items ?? []).flatMap((i): PanelContent["steps"] => i.state === "done" ? [{ state: "done" as const, text: line(i.name + (i.got ? ` · ${job!.result ? `${job!.result} ` : ""}${i.got}` : "")) }] : i.state === "check" || i.state === "failed" || i.later && i.state === "open" ? [{ state: "failed" as const, text: line(`${i.name}${w.panelResult}${i.state === "check" ? w.panelCheck : i.note ?? w.panelNotDone}`) }] : []);
  const inner = at >= 0 && !!job && job.items.length > 1 ? { inner: true } : {};
  // Nothing but the hand did it: no part of a manual, no Action.
  const hand = job || !record.trail || record.doing ? {} : { how: { kind: "hand" as const, text: w.trail.hand } };
  const steps: PanelContent["steps"] = record.steps.filter(s => !job || s.item === at).filter(s => s.status !== "running" && s.status !== "handoff").map(s => ({
    state: s.status === "completed" ? "done" : "failed", text: line(s.status === "completed" || !s.error ? s.intent : `${s.intent}${w.panelResult}${s.error}`) + way(s, w) + (s.moved ? w.movedHere : ""), ...inner, ...hand,
  }));
  // What is long over takes one line; all of it is on the task's page.
  if (!job && steps.length > 7) steps.splice(0, steps.length - 5, { state: "done", text: fill(w.panelBefore, { n: steps.length - 5 }) });
  if (inner.inner) steps.unshift({ state: "row", text: line(job!.items[at].name) });
  const running = [...record.steps].reverse().find(s => s.status === "running");
  const now = record.request ? `${w.panelYourTurn}${lang === "en" ? ": " : "："}${shortOf(record.request, lang)}`
    : record.state === "confirm" ? record.confirm?.lines ? w.web.waits : w.panelDecision
    : record.state === "paused" ? record.banner?.auto || record.banner?.kind === "tab" || record.banner?.kind === "hidden" || record.reason === "user:looks" ? record.banner?.text ?? w.waits : w.panelPaused
    // They said it is done: PKM looks whether it is.
    : record.state === "handoff" ? w.panelLooking
    : record.state === "running" && watch?.waiting && running ? fill(w.web.stepWaits, { what: running.intent })
    : record.state === "running" && record.waiting ? record.waiting
    : record.state === "running" && record.trail?.asks ? w.panelYourTurn
    : record.state === "running" && record.doing ? doingLine(record.doing, w.trail)
    : record.state === "running" ? running && `${running.intent}${way(running, w)}${running.moved ? w.movedHere : ""}` || `${phase === "looking" ? w.panelLooking : w.panelChoosing}${waited(since, w.trail)}`
    : w.panelYourTurn;
  const asks = !!record.request || record.state === "confirm" || record.state === "handoff" || record.reason === "user:looks" || !!watch?.waiting;
  steps.push({ state: asks ? "waits" : "now", text: line(now) || w.panelChoosing, ...inner, ...(running && record.state === "running" && !asks ? hand : {}) });
  if (record.next?.trim()) steps.push({ state: "next", text: line(record.next), ...inner });
  // The rows that come next.
  if (job && job.only === undefined) steps.push(...job.items.slice(at + 1).filter(i => i.state === "open" && !i.later).slice(0, 4).map(i => ({ state: "next" as const, text: line(i.name) })));
  const only = record.apps?.length === 1 ? record.appEntries?.[record.apps[0]] : undefined;
  // What he said last stands above what it does now.
  const said = record.words?.at(-1);
  if (said) steps.splice(Math.max(0, steps.findIndex(s => s.state === "now" || s.state === "waits")), 0, { state: "row", text: line(fill(w.say.heard, { text: said.text || w.say.yours })) });
  const says = record.kind === "task" && !record.job && ["running", "paused", "confirm", "handoff"].includes(record.state), his = record.state === "paused" && record.banner?.kind === "takeover";
  const base: PanelContent = { op: "panel", ...(watch ? { tools: watch.tools(w.web.tools) } : {}), ...(says ? { say: { hint: record.trail?.asks ? w.say.other : his ? w.say.took : w.say.hint, note: w.say.keys, frame: { frame: w.say.frame, small: w.say.small } } } : {}), stop: record.way === "browser" ? w.web.panelStop : w.panelStop, ...(job && job.items.length > 1 ? { part: job.items.filter(i => i.state !== "open" && i.state !== "working").length / job.items.length } : {}), ...(job ? { short: `${progress(job, lang)}${at >= 0 ? ` · ${clean(job.items[at].name, 60)}` : ""}` } : {}), title: job ? `${job.title}: ${progress(job, lang)}` : clean(record.goal, 2000), ...(record.usage && !record.hands && !job?.steps ? { usage: head(record, ms, lang) } : {}), ...(record.sees && record.way !== "browser" ? { sees: record.sees.whole ? w.seesAll : fill(w.seesOnly, { app: record.sees.app }) } : {}), ...(only ? { icon: only } : {}), steps: [...over, ...steps] };
  if (job || !record.trail) return base;
  // How each step is done. A task in parts shows them all from the start; else it is the list as it was, each step worked out.
  const t = trailPanel(record, lang, ms, line(now) || w.panelChoosing, asks), parts = record.trail.steps.length > 0, list = parts ? [...forBar(record, lang), ...(asks ? [{ state: "waits" as const, text: line(now) }] : [])] : steps, question = record.trail.asks;
  return { ...base, trail: t, // What the top says is not said again below; only what belongs to it.
    steps: list.filter(s => s.state !== "now" || s.text !== t.now || "goal" in t).concat((record.line ?? []).slice(0, 4).map(title => ({ state: "next" as const, text: line(fill(w.lineThen, { title })) }))),
    tools: [...base.tools ?? [], ...(question?.buttons ?? []).map(b => ({ id: `ask:${b.id}`, label: b.label })), ...(record.teaches && !question ? [{ id: "teach", label: w.trail.teach }] : [])] };
}

/** A job that is over: what came of each row, those that were left out first; it stays until the user closes it. */
export function result(record: TaskRecord, lang: Lang, left: Item[], again: boolean): PanelContent {
  const w = words(lang), job = record.job!, name = job.result ?? w.web.result;
  const say = (i: Item) => i.state === "done" ? i.got ?? i.note ?? "" : i.state === "check" ? `${w.panelCheck}${i.note ? `: ${i.note}` : ""}` : i.note ?? w.panelNotDone;
  const rows = [...left, ...job.items.filter(i => !left.includes(i))], labels = [...new Set(job.items.flatMap(i => i.sent?.map(l => l.label) ?? []))].slice(0, 14);
  return { op: "panel", stop: progress(job, lang), title: `${job.title}: ${clean(record.result?.summary ?? record.reason, 600)}`, ...(record.usage?.calls ? { usage: used(record, lang).line } : {}),
    steps: rows.map(i => ({ state: i.state === "done" ? "done" as const : i.state === "check" ? "waits" as const : i.state === "open" ? "next" as const : "failed" as const, text: line(`${i.name}${say(i) ? `${i.state === "done" ? " · " : w.panelResult}${say(i)}` : ""}`) })),
    tools: [...(again ? [{ id: "again", label: w.web.doAgain }] : []), { id: "copy", label: w.copy }],
    // With what was sent, as it was read back: to look through again.
    copy: [["", name, ...labels], ...job.items.map(i => [i.name, say(i), ...labels.map(l => i.sent?.find(x => x.label === l)?.value ?? "")])].map(r => r.map(c => c.replace(/[\t\n]/g, " ")).join("\t")).join("\n") };
}

/** Latest-value throttle: panel failures and slow replies never hold up desktop work. */
const STAYS_MS = 800;
export class PanelSender {
  private later: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastAt = -Infinity;
  private last = "";
  private pending: PanelContent | undefined;
  private closed = false;
  constructor(private readonly send: (content: PanelContent) => Promise<unknown>) {}
  private said = { now: "", how: undefined as TrailPanel["how"], at: 0 };
  update(content: PanelContent) {
    if (this.closed) return;
    // A line stays long enough to be read; a question does not wait.
    const t = content.trail;
    if (t && t.now !== this.said.now) {
      const left = this.said.at + STAYS_MS - Date.now();
      if (left > 0 && !t.asks) {
        clearTimeout(this.later);
        (this.later = setTimeout(() => this.update(content), left)).unref?.();
        content = { ...content, trail: { ...t, now: this.said.now, how: this.said.how } };
      } else this.said = { now: t.now, how: t.how, at: Date.now() };
    } else clearTimeout(this.later);
    const key = JSON.stringify(content);
    this.pending = key === this.last ? undefined : content;
    if (!this.pending || this.timer) return;
    const wait = Math.max(0, 200 - (Date.now() - this.lastAt));
    if (!wait) this.flush();
    else this.timer = setTimeout(() => { this.timer = undefined; this.flush(); }, wait);
  }
  private flush() {
    const content = this.pending;
    this.pending = undefined;
    if (this.closed || !content) return;
    this.last = JSON.stringify(content);
    this.lastAt = Date.now();
    try { void this.send(content).catch(() => {}); } catch { /* optional helper operation */ }
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.later);
    this.pending = undefined;
  }
}
