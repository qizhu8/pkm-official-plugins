/**
 * The live view of a tab for the user's Browser view: a screencast (CDP `Page.startScreencast`, JPEG) whose latest
 * frame the view fetches with `view.frame` (long poll: it answers when a newer frame exists or after a short wait), and
 * the user's mouse and keyboard sent back with `view.input`. It works for headless windows on a machine without a
 * desktop (Remote-SSH, a server reached through Portal or the web UI): the page is drawn inside PKM. A screencast stops
 * when nobody fetched a frame for a while.
 */
import type { Cdp } from "./cdp.js";

export interface Frame { seq: number; data: string; mime: "image/jpeg"; width: number; height: number; viewport: { width: number; height: number }; at: number }

export class LiveView {
  frame: Frame | null = null;
  lastPoll = Date.now();
  private seq = 0;
  private waiters = new Set<() => void>();
  private off: (() => void) | null = null;

  constructor(readonly cdp: Cdp, readonly sessionId: string) {}

  async start(opts: { quality?: number; maxWidth?: number; maxHeight?: number } = {}) {
    this.off = this.cdp.on(e => {
      if (e.sessionId !== this.sessionId || e.method !== "Page.screencastFrame") return;
      const { data, metadata, sessionId } = e.params;
      void this.cdp.send("Page.screencastFrameAck", { sessionId }, this.sessionId, 5000).catch(() => undefined);
      this.push(data, { width: Math.round(metadata.deviceWidth), height: Math.round(metadata.deviceHeight) });
    });
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: clamp(opts.quality ?? 60, 10, 95),
      maxWidth: clamp(opts.maxWidth ?? 1600, 160, 3840), maxHeight: clamp(opts.maxHeight ?? 1200, 120, 2160), everyNthFrame: 1 }, this.sessionId, 10_000);
  }

  /** A still frame when the page draws nothing new (a screencast only sends frames on changes). */
  async still() {
    const metrics = await this.cdp.send("Page.getLayoutMetrics", {}, this.sessionId, 5000);
    const v = metrics.cssVisualViewport ?? metrics.layoutViewport;
    const { data } = await this.cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 60, optimizeForSpeed: true }, this.sessionId, 8000);
    this.push(data, { width: Math.round(v.clientWidth), height: Math.round(v.clientHeight) });
  }

  private push(data: string, viewport: { width: number; height: number }) {
    const jpeg = Buffer.from(data, "base64");
    this.frame = { seq: ++this.seq, data, mime: "image/jpeg", ...jpegSize(jpeg), viewport, at: Date.now() };
    for (const wake of this.waiters) wake();
    this.waiters.clear();
  }

  /** The latest frame newer than `since`, waiting up to `waitMs` for one; else the latest (or null). */
  async next(since: number | undefined, waitMs: number): Promise<Frame | null> {
    this.lastPoll = Date.now();
    if (this.frame && this.frame.seq !== since) return this.frame;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { this.waiters.delete(done); resolve(); }, waitMs);
      const done = () => { clearTimeout(timer); resolve(); };
      this.waiters.add(done);
    });
    return this.frame;
  }

  async stop() {
    this.off?.();
    this.off = null;
    for (const wake of this.waiters) wake();
    this.waiters.clear();
    await this.cdp.send("Page.stopScreencast", {}, this.sessionId, 5000).catch(() => undefined);
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(n) || lo)));

/** Width and height of a JPEG from its SOF marker (0, 0 when not found). */
export function jpegSize(b: Buffer): { width: number; height: number } {
  let p = 2;
  while (p + 9 < b.length && b[p] === 0xff) {
    const marker = b[p + 1], len = b.readUInt16BE(p + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(p + 5), width: b.readUInt16BE(p + 7) };
    p += 2 + len;
  }
  return { width: 0, height: 0 };
}

export type InputEvent =
  | { type: "mouse"; action: "move" | "down" | "up" | "wheel"; x: number; y: number; button?: "left" | "middle" | "right"; clickCount?: number; dx?: number; dy?: number; modifiers?: number }
  | { type: "key"; key: string; code?: string; keyCode?: number; modifiers?: number }
  | { type: "text"; text: string };

/** The user's input as CDP commands (`Input.dispatchMouseEvent` / `dispatchKeyEvent` / `insertText`). */
export function inputCommands(events: unknown): Array<[string, Record<string, unknown>]> {
  if (!Array.isArray(events) || events.length > 200) throw new Error("events must be a list of at most 200 input events");
  const out: Array<[string, Record<string, unknown>]> = [];
  for (const e of events as InputEvent[]) {
    const modifiers = Number.isInteger((e as { modifiers?: number }).modifiers) ? (e as { modifiers: number }).modifiers & 15 : 0;
    if (e?.type === "mouse") {
      const type = ({ move: "mouseMoved", down: "mousePressed", up: "mouseReleased", wheel: "mouseWheel" } as Record<string, string>)[e.action];
      if (!type || !Number.isFinite(e.x) || !Number.isFinite(e.y)) throw new Error("mouse events need action move|down|up|wheel and x, y");
      const button = type === "mouseMoved" || type === "mouseWheel" ? "none" : (e.button ?? "left");
      out.push(["Input.dispatchMouseEvent", { type, x: e.x, y: e.y, button, modifiers, clickCount: type === "mousePressed" || type === "mouseReleased" ? (e.clickCount ?? 1) : 0,
        ...(type === "mouseWheel" ? { deltaX: Number(e.dx) || 0, deltaY: Number(e.dy) || 0 } : {}) }]);
    } else if (e?.type === "key") {
      if (typeof e.key !== "string" || !e.key || e.key.length > 32) throw new Error("key events need key");
      const printable = [...e.key].length === 1 && !(modifiers & 6);
      const base = { key: e.key, code: e.code ?? "", windowsVirtualKeyCode: e.keyCode ?? 0, nativeVirtualKeyCode: e.keyCode ?? 0, modifiers };
      const text = printable ? e.key : e.key === "Enter" && !(modifiers & 6) ? "\r" : undefined;
      out.push(["Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) }]);
      out.push(["Input.dispatchKeyEvent", { type: "keyUp", ...base }]);
    } else if (e?.type === "text") {
      if (typeof e.text !== "string" || e.text.length > 10_000) throw new Error("text events need text (at most 10000 characters)");
      out.push(["Input.insertText", { text: e.text }]);
    } else throw new Error("input events are {type: mouse | key | text}");
  }
  return out;
}
