import type { TaskRecord } from "./desktop.js";
import { clean, shortOf } from "./request.js";
import { progress } from "./job.js";
import { fill, words, type Lang } from "./text.js";
import { used } from "./usage.js";

export type PanelPhase = "looking" | "choosing";
export interface PanelContent {
  op: "panel";
  stop: string;
  title: string;
  /** What it cost so far. */
  usage?: string;
  /** Buttons for how it goes in a page (watch.ts). */
  tools?: Array<{ id: string; label: string }>;
  steps: Array<{ state: "done" | "failed" | "now" | "next"; text: string }>;
}

/** Whole, without what looks like a password or code: the list wraps and scrolls. */
const line = (s: string) => clean(s, 500);

/** Where a step is done, when it is not the screen. */
const way = (s: { way?: string }, w: ReturnType<typeof words>) => s.way === "browser" ? w.web.way : "";

/** What is meant and what came of it; never what is typed. Every step: the list shows all of them. */
export function panel(record: TaskRecord, phase: PanelPhase, lang: Lang, watch?: { tools(w: ReturnType<typeof words>["web"]["tools"]): Array<{ id: string; label: string }>; waiting: boolean }): PanelContent {
  const w = words(lang);
  // A step handed to the user is not over: it is what waits now.
  // Of a job: what came of the items so far, then the steps of the one it works on.
  const { job } = record, at = job?.items.findIndex(i => i.state === "working") ?? -1;
  const over: PanelContent["steps"] = (job?.items ?? []).flatMap((i): PanelContent["steps"] => i.state === "done" ? [{ state: "done" as const, text: line(i.name + (i.got ? ` · ${job!.result ? `${job!.result} ` : ""}${i.got}` : "")) }] : i.state === "check" || i.state === "failed" || i.later && i.state === "open" ? [{ state: "failed" as const, text: line(`${i.name}${w.panelResult}${i.state === "check" ? w.panelCheck : i.note ?? w.panelNotDone}`) }] : []);
  const steps: PanelContent["steps"] = record.steps.filter(s => !job || s.item === at).filter(s => s.status !== "running" && s.status !== "handoff").map(s => ({
    state: s.status === "completed" ? "done" : "failed", text: line(s.status === "completed" || !s.error ? s.intent : `${s.intent}${w.panelResult}${s.error}`) + way(s, w) + (s.moved ? w.movedHere : ""),
  }));
  const running = [...record.steps].reverse().find(s => s.status === "running");
  const now = record.request ? `${w.panelYourTurn}${lang === "en" ? ": " : "："}${shortOf(record.request, lang)}`
    : record.state === "confirm" ? record.confirm?.lines ? w.web.waits : w.panelDecision
    : record.state === "paused" ? record.banner?.auto || record.banner?.kind === "tab" || record.banner?.kind === "hidden" || record.reason === "user:looks" ? record.banner?.text ?? w.waits : w.panelPaused
    // They said it is done: PKM looks whether it is.
    : record.state === "handoff" ? w.panelLooking
    : record.state === "running" && watch?.waiting && running ? fill(w.web.stepWaits, { what: running.intent })
    : record.state === "running" && record.waiting ? record.waiting
    : record.state === "running" ? running && `${running.intent}${way(running, w)}${running.moved ? w.movedHere : ""}` || (phase === "looking" ? w.panelLooking : w.panelChoosing)
    : w.panelYourTurn;
  steps.push({ state: "now", text: line(now) || w.panelChoosing });
  if (record.next?.trim()) steps.push({ state: "next", text: line(record.next) });
  else if (job && job.only === undefined && job.items[at + 1]?.state === "open") steps.push({ state: "next", text: line(job.items[at + 1].name) });
  return { op: "panel", ...(watch ? { tools: watch.tools(w.web.tools) } : {}), stop: record.way === "browser" ? w.web.panelStop : w.panelStop, title: job ? `${job.title}: ${progress(job, lang)}${at >= 0 ? ` · ${job.items[at].name}` : ""}` : clean(record.goal, 2000), ...(record.usage?.calls ? { usage: used(record, lang).line } : {}), steps: [...over, ...steps] };
}

/** Latest-value throttle: panel failures and slow replies never hold up desktop work. */
export class PanelSender {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastAt = -Infinity;
  private last = "";
  private pending: PanelContent | undefined;
  private closed = false;
  constructor(private readonly send: (content: PanelContent) => Promise<unknown>) {}
  update(content: PanelContent) {
    if (this.closed) return;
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
    this.pending = undefined;
  }
}
