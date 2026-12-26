import type { TaskRecord } from "./desktop.js";
import { shortOf } from "./request.js";
import { words, type Lang } from "./text.js";

export type PanelPhase = "looking" | "choosing";
export interface PanelContent {
  op: "panel";
  stop: string;
  title: string;
  steps: Array<{ state: "done" | "failed" | "now" | "next"; text: string }>;
}

const line = (s: string) => {
  const chars = [...s.replace(/\s+/g, " ").trim()];
  return chars.length > 80 ? chars.slice(0, 79).join("") + "…" : chars.join("");
};

/** Only intentions, never actions, typed text, errors or screen contents. */
export function panel(record: TaskRecord, phase: PanelPhase, lang: Lang): PanelContent {
  const w = words(lang);
  // A step handed to the user is not over: it is what waits now.
  const ended = record.steps.filter(s => s.status !== "running" && s.status !== "handoff");
  const shown = ended.slice(-3);
  const omitted = Math.max(0, (shown[0]?.n ?? 1) - 1);
  const steps: PanelContent["steps"] = shown.map((s, i) => ({
    state: s.status === "completed" ? "done" : "failed",
    text: line(`${i === 0 && omitted ? w.panelEarlier.replace("{n}", String(omitted)) + " · " : ""}${s.intent}`),
  }));
  const running = [...record.steps].reverse().find(s => s.status === "running");
  const now = record.request ? `${w.panelYourTurn}${lang === "en" ? ": " : "："}${shortOf(record.request, lang)}`
    : record.state === "confirm" ? w.panelDecision
    : record.state === "paused" ? w.panelPaused
    // They said it is done: PKM looks whether it is.
    : record.state === "handoff" ? w.panelLooking
    : record.state === "running" ? running?.intent || (phase === "looking" ? w.panelLooking : w.panelChoosing)
    : w.panelYourTurn;
  steps.push({ state: "now", text: line(now) || w.panelChoosing });
  if (record.next?.trim()) steps.push({ state: "next", text: line(record.next) });
  return { op: "panel", stop: w.panelStop, title: line(record.goal), steps };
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
