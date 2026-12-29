/**
 * What the user sees of a job in its page: a frame around what PKM is about to use, PKM's pointer, and a small live picture.
 * All of it is drawn by the browser over the page (DevTools' overlay), so the page and what is read from it never have it, and
 * clicks go through. The overlay draws one shape for each connection to a tab, so each shape has a connection of its own.
 */
import { asPkm } from "./acting.js";
import type { BrowserWindow } from "./window.js";

export interface Box { x: number; y: number; width: number; height: number }
export type Look = "act" | "submit" | "review" | "different";
export interface Picture { mime: string; data: string; width: number; height: number }
const INK: Record<Look, { r: number; g: number; b: number }> = { act: { r: 230, g: 110, b: 0 }, submit: { r: 208, g: 31, b: 31 }, review: { r: 24, g: 104, b: 219 }, different: { r: 208, g: 31, b: 31 } };
const ARROW = [[0, 0], [7, 30], [12, 17], [27, 16]], FOLLOW_MS = 200, UNWATCHED_MS = 3000;

/** Width and height out of a JPEG's own header. */
function sizeOf(data: string): { width: number; height: number } {
  const b = Buffer.from(data, "base64");
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2))
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
  return { width: 0, height: 0 };
}

export class Highlight {
  private readonly sides: string[] = [];
  private drawn: string[] = [];
  private turn: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private cast: { session: string; last: string | null; asked: number; fresh: Array<() => void>; off(): void; timer: NodeJS.Timeout } | null = null;
  constructor(private readonly w: BrowserWindow, private readonly tab: string) {}

  private queued<T>(work: () => Promise<T>): Promise<T> { const next = this.turn.then(() => asPkm(work)); this.turn = next.catch(() => undefined); return next; }
  private async side(): Promise<string> { return (await this.w.cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: this.tab, flatten: true }, undefined, 5000)).sessionId; }

  /** Frames around these places, and the pointer in the middle of the first; both follow when `where` says something else. */
  async show(places: Array<Box | null>, look: Look, pointer: boolean, where: () => Promise<Array<Box | null>>) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.queued(() => this.draw(places, look, pointer));
    let busy = false;
    const timer = this.timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void asPkm(where).then(now => this.timer === timer ? this.queued(() => this.draw(now, look, pointer)) : undefined, () => this.clear()).catch(() => undefined).finally(() => { busy = false; });
    }, FOLLOW_MS);
    timer.unref?.();
  }
  clear(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this.queued(() => this.draw([], "act", false)).catch(() => undefined);
  }
  /** Another page: the browser took everything away itself. */
  gone() { if (this.timer) clearInterval(this.timer); this.timer = null; void this.queued(async () => { this.drawn = []; }); }

  private async draw(places: Array<Box | null>, look: Look, pointer: boolean) {
    if (this.closed) return;
    const color = INK[look], shapes: Array<[string, Record<string, unknown>] | null> = places.map(b => b && b.width > 0 ? ["Overlay.highlightRect", { x: Math.round(b.x) - 4, y: Math.round(b.y) - 4, width: Math.round(b.width) + 8, height: Math.round(b.height) + 8, color: { ...color, a: .2 }, outlineColor: { ...color, a: 1 } }] : null);
    const at = pointer ? places[0] : null;
    if (at) shapes.push(["Overlay.highlightQuad", { quad: ARROW.flatMap(([x, y]) => [at.x + at.width / 2 + x, at.y + at.height / 2 + y]), color: { ...color, a: 1 }, outlineColor: { r: 255, g: 255, b: 255, a: 1 } }]);
    while (this.sides.length < shapes.length) {
      const s = await this.side();
      await Promise.all([this.w.cdp.send("DOM.enable", {}, s, 5000), this.w.cdp.send("Overlay.enable", {}, s, 5000)]);
      this.sides.push(s);
    }
    await Promise.all(this.sides.map(async (s, i) => {
      const shape = shapes[i] ?? null, key = JSON.stringify(shape);
      if (key === (this.drawn[i] ?? "null")) return;
      await (shape ? this.w.cdp.send(shape[0], shape[1], s, 5000) : this.w.cdp.send("Overlay.hideHighlight", {}, s, 5000));
      this.drawn[i] = key;
    }));
  }

  /** The page now, with the frames, no longer than `edge`. Only for this computer's screen; kept nowhere. */
  async picture(edge: number): Promise<Picture | null> {
    const cast = await this.queued(async () => this.cast ??= await this.start(edge));
    cast.asked = Date.now();
    if (!cast.last) await Promise.race([new Promise<void>(r => cast.fresh.push(r)), new Promise(r => setTimeout(r, 2000))]);
    return cast.last ? { mime: "image/jpeg", data: cast.last, ...sizeOf(cast.last) } : null;
  }
  private async start(edge: number) {
    const session = await this.side(), send = (m: string, p = {}) => asPkm(() => this.w.cdp.send(m, p, session, 5000));
    const cast: NonNullable<Highlight["cast"]> = { session, last: null, asked: Date.now(), fresh: [], off: this.w.cdp.on(e => {
      if (e.sessionId !== session || e.method !== "Page.screencastFrame") return;
      cast.last = e.params.data;
      for (const f of cast.fresh.splice(0)) f();
      void send("Page.screencastFrameAck", { sessionId: e.params.sessionId }).catch(() => undefined);
    }), timer: setInterval(() => { if (Date.now() - cast.asked > UNWATCHED_MS) this.dark(); }, 1000) };
    cast.timer.unref?.();
    await send("Page.enable");
    await send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: edge, maxHeight: edge, everyNthFrame: 1 });
    return cast;
  }
  /** Nobody looks, or nobody may. */
  dark() {
    const cast = this.cast;
    if (!cast) return;
    this.cast = null;
    clearInterval(cast.timer);
    cast.off();
    cast.last = null;
    void asPkm(() => this.w.cdp.send("Target.detachFromTarget", { sessionId: cast.session }, undefined, 5000)).catch(() => undefined);
  }

  async close() {
    await this.clear();
    this.closed = true;
    this.dark();
    await asPkm(() => Promise.all(this.sides.splice(0).map(sessionId => this.w.cdp.send("Target.detachFromTarget", { sessionId }, undefined, 5000).catch(() => undefined))));
  }
}
