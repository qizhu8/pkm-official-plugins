/**
 * Driving one tab over CDP for agents: read the page (snapshot with element refs, accessibility tree, text, links),
 * mouse and keyboard through `Input.dispatch*`, navigation with load waits, screenshots, waits and file inputs.
 * The page functions come from page.ts (the same rules as pkm.browser: password values are never returned).
 */
import { orElse } from "./acting.js";
import { budget } from "./deadline.js";
import type { Cdp } from "./cdp.js";
import { armNavigation, classifyElement, detectPage, focusField, locate, menuOption, present, probeNavigation, reading, snapshot, type Classification } from "./page.js";
import { parseKeys } from "./keys.js";

/** Tracks main-frame navigation from the moment it is created, so a fast navigation is never missed. */
class NavigationWatch {
  started = false;
  finished = false;
  private off: () => void;
  private readonly frames = new Set<string>();
  private readonly files = new Set<string>();
  constructor(private readonly cdp: Cdp, sessionId: string) {
    const became = () => { if ([...this.files].some(f => this.frames.has(f))) this.started = this.finished = true; };
    // The tab's own frames: not every download is announced by one of them first. The file may be told before this answer.
    type Tree = { frame: { id: string }; childFrames?: Tree[] };
    const know = (t: Tree) => { this.frames.add(t.frame.id); t.childFrames?.forEach(know); };
    void cdp.send<{ frameTree: Tree }>("Page.getFrameTree", {}, sessionId, 3000).then(r => { know(r.frameTree); became(); }).catch(() => undefined);
    this.off = cdp.on(e => {
      // It became a file: no page comes.
      if (e.method === "Browser.downloadWillBegin") this.files.add(e.params.frameId);
      else if (e.sessionId !== sessionId) return;
      else if (/^Page\.frame(StartedNavigating|RequestedNavigation|StartedLoading)$/.test(e.method)) this.frames.add(e.params.frameId);
      became();
      if (/^Page\.(frameStartedNavigating|frameRequestedNavigation|frameStartedLoading)$/.test(e.method) && !e.params?.frame?.parentId && !e.params?.parentId) this.started = true;
      if ((e.method === "Page.loadEventFired" || e.method === "Page.frameStoppedLoading") && this.started) this.finished = true;
    });
  }
  async loaded(loadMs = 15_000) {
    const done = Date.now() + loadMs;
    while (!this.finished && Date.now() < done && !this.cdp.closed) await new Promise(r => setTimeout(r, 20));
    this.off();
  }
  async settle(startMs = 150, loadMs = 15_000): Promise<boolean> {
    const end = Date.now() + startMs;
    while (!this.started && Date.now() < end && !this.cdp.closed) await new Promise(r => setTimeout(r, 15));
    if (this.started) await this.loaded(loadMs); else this.off();
    return this.started;
  }
  /** Until the browser has told which file it is. */
  async file(ms: number) { for (const end = Date.now() + ms; !this.files.size && Date.now() < end && !this.cdp.closed; ) await new Promise(r => setTimeout(r, 10)); this.off(); }
  dispose() { this.off(); }
}

export class Driver {
  cursor = { x: 0, y: 0 };
  constructor(readonly cdp: Cdp, readonly sessionId: string) {}

  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number) {
    return this.cdp.send<T>(method, params, this.sessionId, timeoutMs ?? budget());
  }

  evaluate<T>(fn: (...args: any[]) => T, ...args: unknown[]): Promise<T> { return this.run<T>(`(${fn.toString()})(...${JSON.stringify(args)})`); }
  /** The same for what reads the page's words. */
  evaluateRead<T>(fn: (...args: any[]) => T, ...args: unknown[]): Promise<T> { return this.run<T>(reading(fn, ...args)); }
  private async run<T>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text ?? "page script failed");
    return r.result?.value as T;
  }

  async info(): Promise<{ url: string; title: string }> {
    const { entries, currentIndex } = await this.send("Page.getNavigationHistory");
    const entry = entries?.[currentIndex] ?? {};
    return { url: entry.url ?? "about:blank", title: entry.title ?? "" };
  }

  /** `download`: the address is a file; the page stayed. */
  async navigate(url: string): Promise<{ url: string; title: string; download?: true }> {
    const watch = new NavigationWatch(this.cdp, this.sessionId);
    const r = await this.send("Page.navigate", { url });
    if (r.isDownload) { await watch.file(1000); return { ...await this.info(), download: true }; }
    if (r.errorText) { watch.dispose(); throw new Error(r.errorText); }
    await watch.settle(1000);
    return this.info();
  }

  async history(direction: "back" | "forward") {
    const { entries, currentIndex } = await this.send("Page.getNavigationHistory");
    const next = entries?.[currentIndex + (direction === "back" ? -1 : 1)];
    if (!next) return { moved: false, ...(await this.info()) };
    const watch = new NavigationWatch(this.cdp, this.sessionId);
    await this.send("Page.navigateToHistoryEntry", { entryId: next.id });
    await watch.settle(1000);
    return { moved: true, ...(await this.info()) };
  }

  async reload() {
    const watch = new NavigationWatch(this.cdp, this.sessionId);
    await this.send("Page.reload", {});
    await watch.settle(1000);
    return this.info();
  }

  async screenshot(): Promise<Buffer> {
    await this.send("Page.bringToFront").catch(() => undefined);
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
    return Buffer.from(data, "base64");
  }

  async viewport(): Promise<{ width: number; height: number }> {
    const m = await this.send("Page.getLayoutMetrics");
    const v = m.cssVisualViewport ?? m.layoutViewport;
    return { width: Math.round(v.clientWidth), height: Math.round(v.clientHeight) };
  }

  /** `key`: what Enter or Space would do where the focus is. */
  async classify(target: { x?: number; y?: number; selector?: string; key?: "enter" | "space" }): Promise<Classification> {
    const at = target.selector ? `document.querySelector(${JSON.stringify(target.selector)})` : target.key ? "document.activeElement" : `document.elementFromPoint(${Number(target.x) || 0}, ${Number(target.y) || 0})`;
    const r = await this.send("Runtime.evaluate", { expression: `(${classifyElement.toString()})(${at}, ${JSON.stringify(target.key)})`, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "page script failed");
    return r.result.value;
  }
  detect(): Promise<{ kind: string; evidence: string } | null> { return this.evaluate(detectPage).catch(orElse(null)); }

  async locate(selector: string) {
    const point = await this.evaluate(locate, selector);
    if (!point) throw new Error(`no element matches ${selector}`);
    return point;
  }

  /** One of a menu's or list's entries by its words: in a `select` it is chosen; else where to click it. Null: not there (yet). */
  option(selector: string, words: string, agreed = false) { return this.evaluateRead(menuOption, selector, words, agreed); }

  async focus(target: { selector?: string; x?: number; y?: number }, clear: boolean) {
    if (!await this.evaluate(focusField, target, clear)) throw new Error("the target is not a focusable field");
  }

  async mouse(type: string, x: number, y: number, extra: Record<string, unknown> = {}) {
    this.cursor = { x, y };
    await this.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  }

  async click(x: number, y: number, button = "left", clickCount = 1, modifiers = 0) {
    await this.mouse("mouseMoved", x, y, { modifiers });
    for (let n = 1; n <= clickCount; n++) {
      await this.mouse("mousePressed", x, y, { button, clickCount: n, modifiers, buttons: button === "right" ? 2 : 1 });
      await this.mouse("mouseReleased", x, y, { button, clickCount: n, modifiers });
    }
  }

  async drag(path: Array<{ x: number; y: number }>) {
    const [first, ...rest] = path;
    await this.mouse("mouseMoved", first.x, first.y);
    await this.mouse("mousePressed", first.x, first.y, { button: "left", clickCount: 1, buttons: 1 });
    for (const p of rest) await this.mouse("mouseMoved", p.x, p.y, { button: "left", buttons: 1 });
    const last = rest[rest.length - 1] ?? first;
    await this.mouse("mouseReleased", last.x, last.y, { button: "left", clickCount: 1 });
  }

  async typeText(text: string) {
    const parts = text.split("\n");
    for (let i = 0; i < parts.length; i++) {
      // Character by character as key events, so pages that listen for keys see typing (insertText would not fire them).
      for (const ch of parts[i]) {
        if (/^[\x20-\x7e]$/.test(ch)) await this.press([ch]);
        else await this.send("Input.insertText", { text: ch });
      }
      if (i < parts.length - 1) await this.press(["Enter"]);
    }
  }

  async press(keys: string[]) {
    const { modifiers, keys: list } = parseKeys(keys);
    for (const k of list) {
      const printable = k.text && !(modifiers & 6);
      const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers };
      await this.send("Input.dispatchKeyEvent", { type: printable ? "keyDown" : "rawKeyDown", ...base, ...(printable ? { text: k.text, unmodifiedText: k.text } : {}) });
      await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    }
  }

  async waitFor(selector: string | null, text: string | null, timeoutMs: number): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (await this.evaluate(present, selector, text).catch(orElse(false)) || text && await this.evaluateRead(present, selector, text).catch(orElse(false))) return true;
      if (Date.now() >= end || this.cdp.closed) return false;
      await new Promise(r => setTimeout(r, 100));
    }
  }

  /** Wait until no request has been in flight for `idleMs` (network idle). */
  async networkIdle(idleMs: number, timeoutMs: number): Promise<boolean> {
    const inflight = new Set<string>();
    let last = Date.now();
    const off = this.cdp.on(e => {
      if (e.sessionId !== this.sessionId) return;
      if (e.method === "Network.requestWillBeSent") { inflight.add(e.params.requestId); last = Date.now(); }
      if (e.method === "Network.loadingFinished" || e.method === "Network.loadingFailed") { inflight.delete(e.params.requestId); last = Date.now(); }
    });
    try {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end && !this.cdp.closed) {
        if (!inflight.size && Date.now() - last >= idleMs) return true;
        await new Promise(r => setTimeout(r, 50));
      }
      return false;
    } finally { off(); }
  }

  async waitNavigation(timeoutMs: number): Promise<boolean> {
    const watch = new NavigationWatch(this.cdp, this.sessionId);
    return watch.settle(timeoutMs, timeoutMs);
  }

  /** Run an input action that may navigate, and wait for that navigation to load. */
  async withNavigation<T>(run: () => Promise<T>): Promise<T> {
    const watch = new NavigationWatch(this.cdp, this.sessionId);
    const token = await this.evaluate(armNavigation).catch(orElse(null));
    let out: T;
    try { out = await run(); } catch (error) { watch.dispose(); throw error; }
    const probe = token === null ? null : await this.evaluate(probeNavigation, token).catch(orElse(null));
    if (probe === null || !probe.same || probe.navigations > 0 || watch.started) await watch.loaded();
    else if (probe.files) await watch.file(2000);
    else await watch.settle(50);
    return out;
  }

  async read(what: string, maxChars: number, selector?: string): Promise<Record<string, unknown>> {
    const info = await this.info();
    switch (what) {
      case "text": {
        const text = await this.evaluateRead((s: string | null) => ((s ? document.querySelector(s) as HTMLElement | null : document.body)?.innerText ?? ""), selector ?? null);
        return { ...info, text: text.slice(0, maxChars), truncated: text.length > maxChars };
      }
      case "links": {
        const links = await this.evaluateRead(() => [...document.querySelectorAll("a[href]")].slice(0, 500).map(a => ({ text: ((a as HTMLElement).innerText || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 120), href: (a as HTMLAnchorElement).href })));
        return { ...info, links };
      }
      case "snapshot": return { ...info, ...(await this.evaluateRead(snapshot, 400)) };
      case "accessibility": {
        const { nodes } = await this.send("Accessibility.getFullAXTree", { depth: 50 });
        const out = (nodes as any[]).filter(n => !n.ignored && n.role?.value && n.role.value !== "none" && n.role.value !== "generic" && (n.name?.value || n.role.value !== "StaticText"))
          .slice(0, 600).map(n => ({ role: n.role.value, name: String(n.name?.value ?? "").slice(0, 120), ...(n.backendDOMNodeId ? { node: n.backendDOMNodeId } : {}) }));
        return { ...info, nodes: out, truncated: nodes.length > out.length };
      }
      default: throw new Error("what must be snapshot, accessibility, text or links");
    }
  }

  /** Put files (paths on this machine) into a file input. */
  async setFiles(selector: string, files: string[]) {
    const { result } = await this.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
    if (!result?.objectId) throw new Error(`no element matches ${selector}`);
    await this.send("DOM.setFileInputFiles", { files, objectId: result.objectId });
  }
  /** What the file field holds now. */
  async filesOf(selector: string): Promise<Array<{ name: string; size: number }>> {
    const { result } = await this.send("Runtime.evaluate", { expression: `JSON.stringify([...(document.querySelector(${JSON.stringify(selector)})?.files ?? [])].map(f => ({ name: f.name, size: f.size })))` });
    return JSON.parse(String(result?.value ?? "[]"));
  }
}

/** `ref` from a snapshot → a selector. */
export const refSelector = (ref: string | number) => `[data-pkm-ref="${String(ref).replace(/[^0-9]/g, "")}"]`;
