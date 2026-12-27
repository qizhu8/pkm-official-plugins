/**
 * The live view of a tab for the user's Browser view: a screencast (CDP `Page.startScreencast`, JPEG) whose latest
 * frame the view fetches with `view.frame` (long poll: it answers when a newer frame exists or after a short wait), and
 * the user's mouse and keyboard sent back with `view.input`. It is for windows without a screen (a machine without a
 * desktop, a hidden window): the page is drawn inside PKM.
 *
 * What it costs is kept low: at most 20 pictures a second (the browser makes the next one only after we acknowledge the
 * last), one picture pixel per CSS pixel while the page moves (a screencast has no more), one still at the full pixel
 * ratio when it comes to rest (on a screen with a ratio above 1), nothing at all while nothing changes. It stops when the view says so (`view.stop`) or did not ask for a while.
 */
import type { Cdp } from "./cdp.js";

export interface Frame { seq: number; data: string; mime: "image/jpeg"; width: number; height: number; viewport: { width: number; height: number }; at: number }
/** The picture size at full sharpness, and how many picture pixels that is per CSS pixel. */
export interface ViewOptions { quality?: number; maxWidth?: number; maxHeight?: number; scale?: number }

const FRAME_MS = 50;
/** So long without a change is rest. */
const REST_MS = 200;
/** A change after so long a rest (a typed letter, a blinking caret) is shown sharp at once: text must not blur and clear. */
const ALONE_MS = 400;
/** Taking a still makes the browser paint, and the screencast then reports that as a change: the still's echo. */
const ECHO_MS = 150;

export class LiveView {
  frame: Frame | null = null;
  lastPoll = Date.now();
  stopped = false;
  private seq = 0;
  private waiters = new Set<() => void>();
  private off: (() => void) | null = null;
  private opts: ViewOptions = {};
  private lastCast = 0;
  private castData = "";
  private stillData = "";
  private capturing: "no" | "yes" | "again" = "no";
  private ackAt = 0;
  private echoUntil = 0;
  private echoes = new Set<string>();
  private unknownEchoes = 0;
  private expectUntil = 0;
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(readonly cdp: Cdp, readonly sessionId: string) {}

  private after(name: string, ms: number, fn: () => void) {
    clearTimeout(this.timers.get(name));
    const timer = setTimeout(() => { this.timers.delete(name); if (!this.stopped) fn(); }, ms);
    timer.unref?.();
    this.timers.set(name, timer);
  }

  /** Whether the view now asks for a frame size that differs enough from the screencast's to restart it. */
  differs(opts: ViewOptions) {
    const d = (a?: number, b?: number) => Math.abs((a ?? 1600) - (b ?? 1600)) > 8;
    return d(opts.maxWidth, this.opts.maxWidth) || d(opts.maxHeight, this.opts.maxHeight);
  }

  /** Restart the screencast with another size (the view was resized); the last frame stays until a new one comes. */
  async resize(opts: ViewOptions) {
    this.opts = opts;
    await this.cast();
  }

  private async cast() {
    await this.cdp.send("Page.stopScreencast", {}, this.sessionId, 5000).catch(() => undefined);
    if (!this.stopped) await this.cdp.send("Page.startScreencast", screencastParams(this.opts), this.sessionId, 10_000);
  }

  async start(opts: ViewOptions = {}) {
    this.opts = opts;
    this.off = this.cdp.on(e => {
      if (e.sessionId !== this.sessionId) return;
      // After a page changed, a screencast may wait for the next paint (or, in the background of a headless window,
      // never send one): a still frame shortly after makes sure the view shows the new page.
      if (/^Page\.(loadEventFired|navigatedWithinDocument|frameStoppedLoading|domContentEventFired)$/.test(e.method)) { this.check(250); return; }
      if (e.method !== "Page.screencastFrame") return;
      const { data, metadata, sessionId } = e.params;
      const now = Date.now();
      this.ackAt = Math.max(now, this.ackAt + FRAME_MS);
      const ack = () => void this.cdp.send("Page.screencastFrameAck", { sessionId }, this.sessionId, 5000).catch(() => undefined);
      if (this.ackAt <= now) ack(); else setTimeout(ack, this.ackAt - now).unref?.();
      if (data === this.castData) return;
      if (now > this.expectUntil && (this.capturing !== "no" || now < this.echoUntil)) {
        if (this.echoes.has(data)) return;
        this.echoes.add(data);
        // One picture may be the echo, or a change we would miss: look again at rest (the same still is no new frame,
        // and its echo is known then). More than one is the page moving.
        if (++this.unknownEchoes < 2) { this.after("rest", REST_MS, () => void this.still().catch(() => undefined)); return; }
      }
      this.echoes.clear();
      const sharper = (this.opts.scale ?? 1) > 1, alone = sharper && now - this.lastCast > ALONE_MS && !!this.frame;
      this.castData = data;
      this.lastCast = now;
      if (alone) { void this.still().catch(() => undefined); return; }
      this.push(data, { width: Math.round(metadata.deviceWidth), height: Math.round(metadata.deviceHeight) });
      if (sharper) this.after("rest", REST_MS, () => void this.still().catch(() => undefined));
    });
    await this.cdp.send("Page.startScreencast", screencastParams(opts), this.sessionId, 10_000);
  }

  /** The user pressed or typed something: what comes next is the page's answer, not an echo. */
  expect() {
    this.expectUntil = Date.now() + ALONE_MS;
    this.check(ALONE_MS);
  }

  /** The page may have changed without a picture (it is not painted in the background): look once, `ms` from now. */
  check(ms: number) { this.after("check", ms, () => { if (Date.now() - this.lastCast > ms) void this.still().catch(() => undefined); }); }

  /** One picture of the page as it is, at its full pixel ratio; the same picture again is not a new frame. */
  async still(): Promise<void> {
    if (this.capturing !== "no") { this.capturing = "again"; return; }
    this.capturing = "yes";
    this.unknownEchoes = 0;
    try {
      const metrics = await this.cdp.send("Page.getLayoutMetrics", {}, this.sessionId, 5000);
      const v = metrics.cssVisualViewport ?? metrics.layoutViewport;
      const { data } = await this.cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: clamp(this.opts.quality ?? 80, 10, 95), optimizeForSpeed: true }, this.sessionId, 8000);
      if (this.stopped || (data === this.stillData && this.frame?.data === data)) return;
      this.stillData = data;
      this.push(data, { width: Math.round(v.clientWidth), height: Math.round(v.clientHeight) });
    } finally {
      const again = (this.capturing as string) === "again";
      this.capturing = "no";
      this.echoUntil = Date.now() + ECHO_MS;
      if (again && !this.stopped) this.after("rest", REST_MS, () => void this.still().catch(() => undefined));
    }
  }

  private push(data: string, viewport: { width: number; height: number }) {
    if (this.frame?.data === data) return;
    this.frame = { seq: ++this.seq, data, mime: "image/jpeg", ...jpegSize(Buffer.from(data.slice(0, 4096), "base64")), viewport, at: Date.now() };
    this.wake();
  }

  private wake() {
    const waiting = [...this.waiters];
    this.waiters.clear();
    for (const wake of waiting) wake();
  }

  /** The latest frame newer than `since`, waiting up to `waitMs` for one; null when nothing changed. */
  async next(since: number | undefined, waitMs: number): Promise<Frame | null> {
    this.lastPoll = Date.now();
    if (!(this.frame && this.frame.seq !== since) && !this.stopped) await new Promise<void>(resolve => {
      const timer = setTimeout(() => { this.waiters.delete(done); resolve(); }, waitMs);
      const done = () => { clearTimeout(timer); resolve(); };
      this.waiters.add(done);
    });
    this.lastPoll = Date.now();
    return this.frame && this.frame.seq !== since ? this.frame : null;
  }

  async stop() {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.off?.();
    this.off = null;
    this.frame = null;
    this.wake();
    await this.cdp.send("Page.stopScreencast", {}, this.sessionId, 5000).catch(() => undefined);
  }
}

const screencastParams = (opts: ViewOptions) => {
  const by = Math.max(1, opts.scale ?? 1);
  return { format: "jpeg", quality: by > 1 ? 55 : 70, maxWidth: clamp((opts.maxWidth ?? 1600) / by, 160, 7680), maxHeight: clamp((opts.maxHeight ?? 1200) / by, 120, 4320), everyNthFrame: 1 };
};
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

/**
 * The view's input, in page CSS pixels. Mouse: `buttons` is the pressed-buttons bitmask (1 left, 2 right, 4 middle;
 * drags move with buttons set). Key: `action` down or up (without it, a press: down then up); `text` for printable keys.
 */
export type InputEvent =
  | { type: "mouse"; action: "move" | "down" | "up" | "wheel"; x: number; y: number; button?: "left" | "middle" | "right" | "none"; buttons?: number; clickCount?: number; dx?: number; dy?: number; modifiers?: number }
  | { type: "key"; action?: "down" | "up"; key: string; code?: string; keyCode?: number; modifiers?: number; text?: string }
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
      const named = e.button && ["left", "middle", "right", "none"].includes(e.button) ? e.button : undefined;
      const buttons = Number.isInteger(e.buttons) ? e.buttons! & 31 : undefined;
      // A move while a button is held is a drag: CDP needs the held button on the move too.
      const held = buttons ? (buttons & 1 ? "left" : buttons & 2 ? "right" : buttons & 4 ? "middle" : "none") : "none";
      const button = type === "mouseWheel" ? "none" : type === "mouseMoved" ? (named && named !== "none" ? named : held) : (named && named !== "none" ? named : "left");
      out.push(["Input.dispatchMouseEvent", { type, x: e.x, y: e.y, button, modifiers, clickCount: type === "mousePressed" || type === "mouseReleased" ? (e.clickCount ?? 1) : 0,
        ...(buttons !== undefined ? { buttons } : {}), ...(type === "mouseWheel" ? { deltaX: Number(e.dx) || 0, deltaY: Number(e.dy) || 0 } : {}) }]);
    } else if (e?.type === "key") {
      if (typeof e.key !== "string" || !e.key || e.key.length > 32) throw new Error("key events need key");
      if (e.action !== undefined && e.action !== "down" && e.action !== "up") throw new Error("key action is down or up");
      const printable = [...e.key].length === 1 && !(modifiers & 6);
      const base = { key: e.key, code: e.code ?? "", windowsVirtualKeyCode: e.keyCode ?? 0, nativeVirtualKeyCode: e.keyCode ?? 0, modifiers };
      const given = typeof e.text === "string" && e.text.length <= 4 && !(modifiers & 6) ? e.text : undefined;
      const text = given ?? (printable ? e.key : e.key === "Enter" && !(modifiers & 6) ? "\r" : undefined);
      if (e.action !== "up") out.push(["Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text, unmodifiedText: text } : {}) }]);
      if (e.action !== "down") out.push(["Input.dispatchKeyEvent", { type: "keyUp", ...base }]);
    } else if (e?.type === "text") {
      if (typeof e.text !== "string" || e.text.length > 10_000) throw new Error("text events need text (at most 10000 characters)");
      out.push(["Input.insertText", { text: e.text }]);
    } else throw new Error("input events are {type: mouse | key | text}");
  }
  return out;
}
