/**
 * Every frame of a tab, also those of other sites inside it, with PKM's own world in each (trackpage.ts). It has a connection to
 * the tab of its own, so nothing here disturbs who else works with it, and all of it is gone with that connection. `Runtime` is not
 * enabled: pages could tell. So each frame's world is asked for when the frame shows a page, and then told how to answer.
 */
import { asPkm } from "./acting.js";
import type { CdpEvent } from "./cdp.js";
import { jobPage } from "./jobpage.js";
import { classifyElement, drawn } from "./page.js";
import type { FrameName } from "./recordmodel.js";
import { trackPage } from "./trackpage.js";
import type { BrowserWindow } from "./window.js";

const WORLD = "pkm-record", MS = 5000;
const SOURCE = `(() => { (${jobPage.toString()})(${classifyElement.toString()}, ${drawn.toString()}); return (${trackPage.toString()})(); })()`;

export interface Frame { id: string; session: string; context: number; parent: string | null; url: string; /** From the top page down to it. */ name: FrameName[] }
interface Info { id: string; parentId?: string; url: string }

/** Names a program made up anew are none. */
const steady = (t: string | undefined) => t && t.length <= 60 && !/\d{3,}|[0-9a-f]{8}|[:{}]/i.test(t) ? t : undefined;

export class Frames {
  readonly all = new Map<string, Frame>();
  session = "";
  /** Something a frame said. In order, frame by frame. */
  onSay: ((frame: Frame, payload: string) => void) | null = null;
  /** What the job functions of a frame say (a click that arrived). */
  onJob: ((frame: Frame, payload: string) => void) | null = null;
  /** A frame shows a page: before the user can do much in it. */
  onFrame: ((frame: Frame) => void) | null = null;
  onEvent: ((e: CdpEvent) => void) | null = null;
  private readonly sessions = new Map<string, { parent: string | null; root: string }>();
  private readonly parents = new Map<string, string>();
  private off: (() => void) | null = null;
  private closed = false;

  constructor(readonly w: BrowserWindow, readonly tab: string, /** Also in the top page's world: PKM's bar. */ private readonly extra = "") {}

  send<T = any>(method: string, params: Record<string, unknown> = {}, session = this.session, ms = MS): Promise<T> { return asPkm(() => this.w.cdp.send<T>(method, params, session, ms)); }
  get top() { return this.all.get(this.tab) ?? null; }

  async open() {
    await asPkm(async () => {
      const { sessionId } = await this.w.cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId: this.tab, flatten: true }, undefined, MS);
      this.session = sessionId;
      this.w.foreign.add(sessionId);
      this.off = this.w.cdp.on(e => this.event(e));
      await this.enter(sessionId, null, this.tab);
    });
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.off?.();
    for (const id of this.sessions.keys()) this.w.foreign.delete(id);
    await asPkm(() => this.w.cdp.send("Target.detachFromTarget", { sessionId: this.session }, undefined, MS)).catch(() => undefined);
    this.all.clear();
  }

  private async enter(session: string, parent: string | null, root: string) {
    this.sessions.set(session, { parent, root });
    // All at once: a frame that waits for this must not wait for one answer after another.
    await Promise.all([this.send("Page.enable", {}, session), this.send("DOM.enable", {}, session),
      this.send("Page.addScriptToEvaluateOnNewDocument", { source: SOURCE, worldName: WORLD }, session),
      this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: "iframe" }] }, session)]);
    const { frameTree } = await this.send<{ frameTree: any }>("Page.getFrameTree", {}, session), list: Info[] = [];
    const visit = (t: any) => { list.push(t.frame); for (const c of t.childFrames ?? []) visit(c); };
    visit(frameTree);
    for (const f of list) { if (f.parentId) this.parents.set(f.id, f.parentId); await this.meet(session, f).catch(() => undefined); }
  }

  private event(e: CdpEvent) {
    const from = e.sessionId;
    if (!from || !this.sessions.has(from)) return;
    const p = e.params;
    switch (e.method) {
      case "Target.attachedToTarget": {
        const id: string = p.targetInfo.targetId, session: string = p.sessionId;
        this.w.foreign.add(session);
        if (p.targetInfo.parentFrameId) this.parents.set(id, p.targetInfo.parentFrameId);
        void this.enter(session, from, id).catch(() => undefined);
        // Every command of `enter` that has to come first was written already.
        if (p.waitingForDebugger) void this.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => undefined);
        break;
      }
      case "Target.detachedFromTarget": this.sessions.delete(p.sessionId); this.w.foreign.delete(p.sessionId); for (const [id, f] of this.all) if (f.session === p.sessionId) this.all.delete(id); break;
      case "Page.frameAttached": this.parents.set(p.frameId, p.parentFrameId); void this.meet(from, { id: p.frameId, parentId: p.parentFrameId, url: "" }).catch(() => undefined); break;
      case "Page.frameNavigated": if (p.frame.parentId) this.parents.set(p.frame.id, p.frame.parentId); void this.meet(from, p.frame).catch(() => undefined); break;
      // Into another process: the next session has it.
      case "Page.frameDetached": if (this.all.get(p.frameId)?.session === from) this.all.delete(p.frameId); break;
      case "Runtime.bindingCalled": {
        const f = [...this.all.values()].find(f => f.session === from && f.context === p.executionContextId);
        if (f) (p.name === "pkmTrack" ? this.onSay : p.name === "pkmUser" ? this.onJob : null)?.(f, String(p.payload));
        break;
      }
    }
    this.onEvent?.(e);
  }

  /** PKM's world in a frame, and how it answers. Asked for again when the frame shows another page meanwhile: only the last one counts. */
  private readonly turns = new Map<string, number>();
  private async meet(session: string, info: Info) {
    const turn = (this.turns.get(info.id) ?? 0) + 1;
    this.turns.set(info.id, turn);
    for (let n = 0; n < 5 && !this.closed && this.sessions.has(session) && this.turns.get(info.id) === turn; n++) {
      try { await this.greet(session, info, () => this.turns.get(info.id) === turn && !this.closed); return; }
      catch (error) { if (/No frame|not found|detached/i.test((error as Error).message)) return; await new Promise(r => setTimeout(r, 40 * (n + 1))); }
    }
  }
  private async greet(session: string, info: Info, last: () => boolean) {
    const { executionContextId: context } = await this.send("Page.createIsolatedWorld", { frameId: info.id, worldName: WORLD }, session), old = this.all.get(info.id);
    if (!last() || old && old.context === context && old.session === session) return;
    const parent = info.id === this.tab ? null : this.parents.get(info.id) ?? null;
    const frame: Frame = { id: info.id, session, context, parent, url: info.url, name: old?.name ?? [] };
    if (parent && !frame.name.length) frame.name = [...this.all.get(parent)?.name ?? [], await this.nameOf(info.id, parent, info.url).catch(() => ({ at: 0 }))];
    if (!last()) return;
    // Known first: what it had to say comes with the binding.
    this.all.set(info.id, frame);
    try {
      await Promise.all(["pkmTrack", "pkmUser"].map(name => this.send("Runtime.addBinding", { name, executionContextId: context }, session)));
      await this.run(frame, `(${SOURCE}).flush()`);
      if (!parent && this.extra) await this.run(frame, this.extra);
    } catch (error) { if (this.all.get(info.id) === frame) this.all.delete(info.id); throw error; }
    if (this.all.get(info.id) === frame) this.onFrame?.(frame);
  }
  /** Every frame there is now: one that was missed is met now. Those known already cost one question each. */
  async mend() {
    await Promise.all([...this.sessions.keys()].map(async session => {
      const { frameTree } = await this.send<{ frameTree: any }>("Page.getFrameTree", {}, session), list: Info[] = [];
      const visit = (t: any) => { list.push(t.frame); for (const c of t.childFrames ?? []) visit(c); };
      visit(frameTree);
      for (const f of list) { if (f.parentId) this.parents.set(f.id, f.parentId); if (!this.all.has(f.id)) await this.meet(session, f); }
      // A page in it that was never heard of.
      await Promise.all(list.map(async f => { const x = this.all.get(f.id); if (x && !await this.run(x, "typeof __pkmTrack === 'object'").catch(() => false)) await this.meet(session, f); }));
    }).map(p => p.catch(() => undefined)));
  }

  /** What its parent calls it. */
  private async nameOf(id: string, parent: string, url: string): Promise<FrameName> {
    const session = this.all.get(parent)?.session ?? this.session, { backendNodeId } = await this.send("DOM.getFrameOwner", { frameId: id }, session);
    const { object } = await this.send("DOM.resolveNode", { backendNodeId }, session);
    const look = function (this: Element) { return { name: this.getAttribute("name") ?? "", id: this.id, title: this.getAttribute("title") ?? this.getAttribute("aria-label") ?? "", src: (this as HTMLIFrameElement).src ?? "", at: [...(this.getRootNode() as Document).querySelectorAll("iframe, frame")].indexOf(this) + 1 }; };
    const { result } = await this.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: look.toString(), returnByValue: true }, session), v = result.value;
    let host: string | undefined, path: string | undefined;
    try { const u = new URL(url || v.src); if (/^https?:$/.test(u.protocol)) { host = u.host; path = u.pathname; } } catch { /* it has none */ }
    const name = steady(v.name), own = steady(v.id), title = steady(v.title.trim());
    return { ...(name ? { name } : {}), ...(own ? { id: own } : {}), ...(title ? { title } : {}), ...(host ? { host, path } : {}), at: v.at };
  }

  async run<T>(frame: Frame, expression: string, ms = MS): Promise<T> {
    const r = await this.send("Runtime.evaluate", { contextId: frame.context, expression, returnByValue: true, awaitPromise: true }, frame.session, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "the page did not answer");
    return r.result?.value as T;
  }
  track<T>(frame: Frame, method: string, ...args: unknown[]): Promise<T> { return this.run<T>(frame, `__pkmTrack[${JSON.stringify(method)}](...${JSON.stringify(args)})`); }
  job<T>(frame: Frame, method: string, ...args: unknown[]): Promise<T> { return this.run<T>(frame, `__pkmJob[${JSON.stringify(method)}](...${JSON.stringify(args)})`); }

  /** Where a frame's own corner is in the tab, in the page's pixels. */
  async corner(frame: Frame): Promise<{ x: number; y: number } | null> {
    let x = 0, y = 0, f: Frame | undefined = frame;
    while (f?.parent) {
      const up: Frame | undefined = this.all.get(f.parent);
      if (!up) return null;
      const { backendNodeId } = await this.send("DOM.getFrameOwner", { frameId: f.id }, up.session), { model } = await this.send("DOM.getBoxModel", { backendNodeId }, up.session);
      x += model.content[0]; y += model.content[1];
      // Told from the corner of the topmost page of that process, not of the frame it stands in.
      f = this.all.get(this.sessions.get(up.session)?.root ?? "");
    }
    if (!f) return null;
    return { x, y };
  }

  /** The frame that is called so now: step by step down to it, or, when there is one more or less around it today, by its own names. */
  find(name: FrameName[]): Frame | null {
    let at = this.top;
    for (const want of name) {
      const best = [...this.all.values()].filter(f => f.parent === at?.id).map(f => ({ f, n: rate(want, f) })).sort((a, b) => b.n - a.n)[0];
      if (!best || best.n < Math.min(3, rateAll(want))) { at = null; break; }
      at = best.f;
    }
    if (at || !name.length) return at;
    const want = name.at(-1)!, l = [...this.all.values()].filter(f => f.parent).map(f => ({ f, n: rate(want, f) })).sort((a, b) => b.n - a.n);
    return l[0] && l[0].n >= 5 && !(l[1] && l[1].n === l[0].n) ? l[0].f : null;
  }
}
const rate = (want: FrameName, f: Frame): number => {
  const is = f.name.at(-1);
  if (!is) return -1;
  return (want.name && is.name === want.name ? 4 : 0) + (want.title && is.title === want.title ? 4 : 0) + (want.id && is.id === want.id ? 3 : 0) + (want.host === is.host ? 2 : 0) + (want.path ? alike(want.path, is.path) : 0) + (want.at === is.at ? 1 : 0);
};
const rateAll = (w: FrameName) => (w.name ? 4 : 0) + (w.title ? 4 : 0) + (w.id ? 3 : 0) + 2 + 1;
/** The same page of that site, whatever the ids in its address are. */
const alike = (a: string, b: string | undefined) => { if (!b) return 0; const [x, y] = [a, b].map(p => p.split("/").filter(Boolean)); return x.length === y.length && x.every((p, i) => p === y[i] || /\d/.test(p) && /\d/.test(y[i])) ? 3 : x[0] === y[0] ? 1 : 0; };
