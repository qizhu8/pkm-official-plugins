/**
 * The label in the browser's own frame, through a small extension of PKM (../extension) in the windows of this plugin: an eye
 * in the toolbar and a tab group with the words. The extension is loaded over the DevTools pipe for this one run; it may see
 * and group tabs, not read pages, and pages cannot find it. A click on the eye opens the three states to choose from (menu.html), in the browser's frame, where neither a
 * page nor DevTools input of an agent can click. When it cannot run (a policy, an old browser), badge.ts takes its place.
 */
import fs from "node:fs";
import path from "node:path";
import type { View } from "./label.js";
import { modes } from "./modes.js";
import type { BrowserWindow } from "./window.js";

export const EXTENSION_ID = "mjoigfknmhmkhllfkkfloimonokbgdbb";
const GONE = /No SW|context invalidated/i;
const MENU = `chrome-extension://${EXTENSION_ID}/menu.html`;
const WAIT_MS = 5000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Preferences for a profile whose windows get the eye. `pinned`: this profile had it beside the address bar once already (the user may have taken it away). */
export function framePreferences(prefs: any, pinned: boolean): Record<string, unknown> {
  const list: unknown[] = Array.isArray(prefs?.extensions?.pinned_extensions) ? prefs.extensions.pinned_extensions : [];
  return {
    // (Edge empties the list of a new profile once, unless that was done.)
    ...(pinned || list.includes(EXTENSION_ID) ? {} : { extensions: { pinned_extensions: [...list, EXTENSION_ID], pinned_extension_migration: true } }),
    // Chrome keeps a group that was open when the window closed in the bookmarks bar: "Agent Controlled" would stay there.
    ...(prefs?.auto_pin_new_tab_groups === undefined ? { auto_pin_new_tab_groups: false } : {}),
  };
}

interface ChromeTab { id: number; index: number; window: number; opener: number | null; active: boolean; kind: string }
interface Look { title: string; group: string | null; collapsed: boolean; free: boolean }
export interface Painted { ok: boolean; why?: string }

export class Frame {
  /** Why it does not run; null while it does (or starts). */
  off: string | null = null;
  /** The browser runs an older eye than this PKM has, and keeps it: only a new start of the browser changes that. */
  older = false;
  private session: string | null = null;
  private starting: Promise<void>;
  /** The browser's own number of each tab. */
  private ids = new Map<string, number>();
  private pageOf = new Map<string, string>();
  /** The tab in front of each of the browser's windows; null: not known which. */
  readonly fronts = new Map<number, string | null>();
  /** Sessions opened here for a moment: what they say about pages is not news. */
  readonly own = new Set<string>();

  constructor(private readonly w: BrowserWindow, private readonly dir: string, keep: boolean) {
    this.starting = this.start(keep).catch(error => this.giveUp(error));
  }

  /** From here on the page says it. An eye that is not told what is so must not stay either: it would say something. */
  private giveUp(error: unknown) {
    this.off = String((error as Error).message).slice(0, 200);
    if (this.w.alive) void this.send("Extensions.uninstall", { id: EXTENSION_ID }).catch(() => undefined);
  }

  /** Runs, or will not. */
  get ready() { return this.starting; }

  /** The connection goes to the next version of this plugin, which loads its own extension. */
  async letGo() { const sessionId = this.session; this.session = null; if (sessionId) await this.send("Target.detachFromTarget", { sessionId }, undefined, 1500); }

  /** This tab in sight in its window. The window stays where it is, and the focus with who has it. */
  async bring(tab: string) {
    await this.starting;
    if (this.off) return;
    if (!this.ids.has(tab)) await this.locate();
    const id = this.ids.get(tab);
    if (id !== undefined) await this.ask(`chrome.tabs.update(${id}, { active: true }).then(() => true)`);
  }

  private send<T = any>(method: string, params: Record<string, unknown> = {}, session?: string, ms = WAIT_MS) { return this.w.cdp.send<T>(method, params, session, ms); }

  private async start(keep: boolean) {
    const { id } = await this.send<{ id: string }>("Extensions.loadUnpacked", { path: this.dir }, undefined, 10_000);
    if (id !== EXTENSION_ID) throw new Error("another extension answered");
    const code = JSON.parse(fs.readFileSync(path.join(this.dir, "manifest.json"), "utf8")).version, hello = () => this.ask(`pkmHello(${keep})`).catch(async error => { if (!this.w.alive) throw error; this.session = null; await this.ask(`pkmHello(${keep})`); });
    await hello();
    // After an update of PKM the browser may still run the older worker, beside the new files.
    for (let n = 0; await this.ask("globalThis.pkmCode ?? ''").catch(() => "") !== code; n++) {
      if (n === 3) { this.older = true; return; }
      await this.send("Extensions.loadUnpacked", { path: this.dir }, undefined, 10_000).catch(() => undefined);
      this.session = null;
      await sleep(400);
      await hello();
    }
  }

  /** Workers that ended and only seem to be there. */
  private readonly dead = new Set<string>();
  private async connect() {
    // Loaded anew (after an update of this plugin) the old worker may be found first, and then answers no more: each try is short.
    for (let start = Date.now(), woken = false; ; await sleep(50)) {
      let found = false, why = "the extension does not run";
      try {
        const { targetInfos } = await this.send("Target.getTargets", { filter: [{ type: "service_worker" }] });
        // There can be several: one that ended stays as long as somebody looks at it. It still knows its functions, but the browser does nothing for it any more
        // ("No SW"): only a call to the browser tells.
        for (const worker of targetInfos.filter((t: any) => String(t.url).startsWith(`chrome-extension://${EXTENSION_ID}/`) && !this.dead.has(t.targetId))) {
          found = true;
          const { sessionId } = await this.send("Target.attachToTarget", { targetId: worker.targetId, flatten: true }, undefined, 1500);
          await this.send("Runtime.addBinding", { name: "pkmSay" }, sessionId, 1500);
          const r = await this.send("Runtime.evaluate", { expression: "chrome.action.getTitle({}).then(() => typeof pkmHello)", awaitPromise: true, returnByValue: true }, sessionId, 1500).catch(() => null);
          if (r?.result?.value === "function") { this.session = sessionId; return; }
          // (It can also be reached before its script ran: then the next look finds it ready.)
          if (GONE.test(String(r?.exceptionDetails?.exception?.description))) { this.dead.add(worker.targetId); found = false; }
          void this.send("Target.detachFromTarget", { sessionId }, undefined, 1500).catch(() => undefined);
          why = "the extension does not answer";
        }
      } catch (error) { if (!this.w.alive) throw error; why = (error as Error).message; }
      // The browser put it to sleep, and only an event of its own would wake it: loaded anew it runs.
      if (!found && !woken && Date.now() - start > 600) { woken = true; await this.send("Extensions.loadUnpacked", { path: this.dir }, undefined, 10_000).catch(() => undefined); start = Date.now(); }
      if (Date.now() - start > (found ? 3 : 1) * WAIT_MS) throw new Error(why);
    }
  }

  private async ask<T>(expression: string): Promise<T> {
    for (let n = 0; ; n++) {
      if (!this.session) await this.connect();
      const sessionId = this.session!;
      let r: any;
      try { r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId, n ? WAIT_MS : 2500); }
      catch (error) {
        // A worker that was put to sleep keeps its connection and says nothing: woken, and asked once more.
        if (n || !this.w.alive) throw error;
        if (this.session === sessionId) this.session = null;
        void this.send("Target.detachFromTarget", { sessionId }, undefined, 1500).catch(() => undefined);
        await this.send("Extensions.loadUnpacked", { path: this.dir }, undefined, 10_000).catch(() => undefined);
        continue;
      }
      if (r.exceptionDetails && !n && this.w.alive && GONE.test(String(r.exceptionDetails.exception?.description))) {
        if (this.session === sessionId) this.session = null;
        void this.send("Target.detachFromTarget", { sessionId }, undefined, 1500).catch(() => undefined);
        continue;
      }
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "the extension failed");
      return r.result?.value as T;
    }
  }

  // ---- the user's microphone, while he talks beside his recording (hear.ts) ----
  private mic: { session: string; sound: (pcm: Buffer) => void; beat: NodeJS.Timeout } | null = null;
  /** "on", or the browser's word for why not. Its page is not a tab; it is there only as long as it listens. */
  async listen(sound: (pcm: Buffer) => void, name = ""): Promise<string> {
    await this.quiet();
    if (this.off || this.older) return "window";
    const origin = `chrome-extension://${EXTENSION_ID}`, url = `${origin}/mic.html`;
    await this.send("Browser.setPermission", { permission: { name: "microphone" }, setting: "granted", origin });
    await this.ask(`chrome.offscreen.hasDocument().then(h => h || chrome.offscreen.createDocument({ url: "mic.html", reasons: ["USER_MEDIA"], justification: "The user talks beside his recording." })).then(() => true)`);
    for (let n = 0; ; n++) {
      const page = (await this.send("Target.getTargets", { filter: [{}] })).targetInfos.find((t: any) => t.url === url);
      if (page) {
        const { sessionId } = await this.send("Target.attachToTarget", { targetId: page.targetId, flatten: true });
        if ((await this.send("Runtime.evaluate", { expression: "typeof pkmListen", returnByValue: true }, sessionId)).result?.value === "function") {
          await this.send("Runtime.addBinding", { name: "pkmSound" }, sessionId);
          const mic = this.mic = { session: sessionId, sound, beat: setInterval(() => void this.send("Runtime.evaluate", { expression: "pkmAlive()" }, sessionId, 3000).catch(() => undefined), 3000) };
          mic.beat.unref?.();
          const r = await this.send("Runtime.evaluate", { expression: `pkmListen(${JSON.stringify(name)})`, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId, 20_000), said = String(r.result?.value ?? "failed");
          if (said !== "on") await this.quiet();
          return said;
        }
        await this.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
      }
      if (n > 40) throw new Error("the microphone's page did not open");
      await sleep(75);
    }
  }
  /** Those of this computer, while one of them is on. */
  async microphones(): Promise<{ names: string[]; now: string }> {
    const none = { names: [], now: "" }, r = this.mic && await this.send("Runtime.evaluate", { expression: "pkmMicrophones()", awaitPromise: true, returnByValue: true }, this.mic.session, 5000).catch(() => null);
    return r?.result?.value ?? none;
  }
  async quiet(): Promise<void> {
    const mic = this.mic;
    this.mic = null;
    if (!mic) return;
    clearInterval(mic.beat);
    await this.send("Runtime.evaluate", { expression: "pkmQuiet()" }, mic.session, 2000).catch(() => undefined);
    await this.ask("chrome.offscreen.closeDocument().then(() => true, () => false)").catch(() => undefined);
    await this.send("Browser.setPermission", { permission: { name: "microphone" }, setting: "prompt", origin: `chrome-extension://${EXTENSION_ID}` }).catch(() => undefined);
  }

  /** An event of the connection: true when it is about the extension or a look at a tab, and nobody else's business. */
  event(e: { method: string; params: any; sessionId?: string }): boolean {
    if (this.mic && e.sessionId === this.mic.session) { if (e.method === "Runtime.bindingCalled" && e.params.name === "pkmSound") this.mic.sound(Buffer.from(e.params.payload, "base64")); return true; }
    if (e.sessionId && e.sessionId === this.session) {
      if (e.method === "Runtime.bindingCalled" && e.params.name === "pkmSay") {
        let m: any; try { m = JSON.parse(e.params.payload); } catch { return true; }
        if (typeof m.front === "number") { this.fronts.set(m.window, [...this.ids].find(([, n]) => n === m.front)?.[0] ?? null); const at = this.fronts.get(m.window); if (at) this.w.used(at); this.w.onTabs?.(); }
        else if (typeof m.choose === "string") this.chosen(m.choose);
        else this.w.label.moved();
      }
      return true;
    }
    if (/^Target\.target(Created|InfoChanged)$/.test(e.method) && (e.params.targetInfo.type !== "page" || e.params.targetInfo.url.startsWith(MENU))) {
      const { url } = e.params.targetInfo;
      if (url.startsWith(`${MENU}#`)) this.chosen(url.slice(MENU.length + 1));
      return true;
    }
    if (e.method === "Target.attachedToTarget") {
      const { targetInfo, sessionId } = e.params;
      if (e.sessionId && this.own.has(e.sessionId)) { this.own.add(sessionId); return true; }
      if (targetInfo.type === "tab" || (String(targetInfo.url).startsWith(`chrome-extension://${EXTENSION_ID}/`) && !e.params.waitingForDebugger)) { this.own.add(sessionId); return true; }
    }
    if (e.method === "Target.detachedFromTarget") {
      if (e.params.sessionId === this.session) { this.session = null; this.w.label.moved(); }
      return this.own.delete(e.params.sessionId);
    }
    return !!e.sessionId && this.own.has(e.sessionId);
  }

  private last = "";
  /** What he chose behind the eye, `what.tab.when`: it comes in two ways, over the worker and by the address of that page. */
  private chosen(at: string) {
    const [, what, tab] = /^(help|blind|hand)\.(\d*)\.\d+$/.exec(at) ?? [];
    if (!what || at === this.last) return;
    this.last = at;
    // Heard at once: what it leads to may take its time.
    void this.answer(`pkmHeard(${JSON.stringify(what)})`);
    if (what === "hand") void Promise.resolve(this.w.onHand?.()).catch(error => this.answer(`pkmRefused(${JSON.stringify(String((error as Error).message).slice(0, 400))})`));
    else void this.click(tab ? Number(tab) : -1, what === "blind" ? "hide" : "show");
  }
  /** Said in the page behind the eye itself, while it is open. */
  private async answer(expression: string) {
    try {
      const { targetInfos } = await this.send("Target.getTargets", { filter: [{}] }), page = targetInfos.find((t: any) => t.url.startsWith(MENU));
      if (!page) return;
      const { sessionId } = await this.send("Target.attachToTarget", { targetId: page.targetId, flatten: true }, undefined, 1500);
      await this.send("Runtime.evaluate", { expression }, sessionId, 1500);
      await this.send("Target.detachFromTarget", { sessionId }, undefined, 1500);
    } catch { /* closed meanwhile */ }
  }

  private async click(id: number, want: "hide" | "show") {
    const tab = () => [...this.ids].find(([, n]) => n === id)?.[0];
    if (!tab()) await this.locate().catch(() => undefined);
    const known = tab() ?? await this.inFront();
    // Not known which one: all of them, to be on the safe side.
    if (known) this.w.onEye?.(known, want); else if (want === "hide") for (const t of this.w.tabs.keys()) this.w.onEye?.(t, "hide");
  }

  /** The only tab that is in sight, when there is one: a click on the eye is for that. */
  private async inFront(): Promise<string | null> {
    const seen = await Promise.all([...this.w.tabs].map(async ([id, t]) => t.sessionId && (await this.send("Runtime.evaluate", { expression: "document.visibilityState", returnByValue: true }, t.sessionId, 1000).catch(() => null))?.result?.value === "visible" ? id : null));
    const found = seen.filter((x): x is string => !!x);
    return found.length === 1 ? found[0] : null;
  }

  /** Which of the browser's tabs each of ours is: by window and place, read before and after to be sure nothing moved. */
  private async locate(): Promise<Map<string, ChromeTab>> {
    for (let n = 0; ; n++) {
      const before = await this.ask<ChromeTab[]>("pkmTabs()");
      const { targetInfos } = await this.send<{ targetInfos: any[] }>("Target.getTargets", { filter: [{ type: "tab" }] });
      const strip = targetInfos.filter(t => Number.isInteger(t.embedderData?.tabStripIndex));
      for (const t of strip) if (!this.w.tabs.has(this.pageOf.get(t.targetId) ?? "")) await this.link(t.targetId);
      const found = new Map<string, ChromeTab>(), pages = [...this.w.tabs.keys()];
      const windows = await Promise.all(pages.map(targetId => this.send("Browser.getWindowForTarget", { targetId }).then(r => r.windowId as number, () => null)));
      for (const [i, page] of pages.entries()) {
        const at = strip.find(t => this.pageOf.get(t.targetId) === page), windowId = windows[i];
        const here = before.filter(t => t.window === windowId), one = at ? here.find(t => t.index === at.embedderData.tabStripIndex) : !strip.length && here.length === 1 ? here[0] : undefined;
        if (one) found.set(page, one);
      }
      const after = await this.ask<ChromeTab[]>("pkmTabs()"), places = (l: ChromeTab[]) => l.map(t => [t.id, t.index, t.window]).join(" ");
      if (places(before) !== places(after) && n < 5) continue;
      const old = new Map([...this.ids].map(([page, id]) => [id, page]));
      for (const [page, t] of found) {
        if (this.ids.get(page) === t.id) continue;
        // A page made ready beforehand took its tab's place: what the user hid is the tab.
        const was = old.get(t.id), opener = t.opener === null ? undefined : [...found].find(([, o]) => o.id === t.opener)?.[0] ?? old.get(t.opener);
        this.ids.set(page, t.id);
        this.w.cameFrom(page, was && was !== page ? was : opener ?? null);
      }
      for (const page of this.ids.keys()) if (!found.has(page)) this.ids.delete(page);
      this.fronts.clear();
      for (const t of after) if (t.active) this.fronts.set(t.window, [...found].find(([, o]) => o.id === t.id)?.[0] ?? null);
      this.w.onTabs?.();
      return found;
    }
  }
  private async link(tabTarget: string) {
    const { sessionId } = await this.send("Target.attachToTarget", { targetId: tabTarget, flatten: true });
    this.own.add(sessionId);
    const pages: string[] = [], off = this.w.cdp.on(e => { if (e.sessionId === sessionId && e.method === "Target.attachedToTarget" && this.w.tabs.has(e.params.targetInfo.targetId)) pages.push(e.params.targetInfo.targetId); });
    try { await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "page" }] }, sessionId); }
    finally { off(); void this.send("Target.detachFromTarget", { sessionId }).catch(() => undefined); }
    if (pages[0]) this.pageOf.set(tabTarget, pages[0]);
  }
  private kinds = new Map<string, string>();
  private failures = 0;

  /**
   * Show `views` (every tab), and read back what stands at `ask`. A tab missing in the answer has no place in the frame
   * (a private window, a popup without a toolbar, or no extension): the page itself has to say it.
   */
  async show(views: Map<string, View>, all: { state: string; title: string }, until: number | null, ask: string[], fresh: boolean): Promise<Map<string, Painted>> {
    const out = new Map<string, Painted>();
    await this.starting;
    if (this.off) return out;
    try {
      if (fresh || [...views.keys()].some(t => !this.ids.has(t))) this.kinds = new Map([...await this.locate()].map(([page, t]) => [page, t.kind]));
      const hidden: Record<number, 1> = {}, groups: Record<number, string> = {}, words: Record<string, string> = {};
      let hiddenTitle = "";
      for (const [tab, v] of views) {
        const id = this.ids.get(tab);
        if (id === undefined) continue;
        if (v.state === "hidden") { hidden[id] = 1; hiddenTitle = v.title; }
        if (v.group && v.state !== "none") { groups[id] = v.state; words[v.state] = v.words; }
      }
      const M = modes(), known = ask.filter(t => this.ids.has(t) && this.kinds.get(t) === "normal");
      const r = await this.ask<{ tabs: Record<number, Look | null>; why: string | null }>(`pkmShow(${JSON.stringify({ until, all, hidden, hiddenTitle, groups, words, menu: { help: M.help, blind: M.blind, hand: this.w.canHand?.() ? M.hand : null, again: this.w.careful?.() ? M.careful : M.again, busy: M.busy } })}, ${JSON.stringify(known.map(t => this.ids.get(t)))})`);
      for (const tab of known) {
        const v = views.get(tab)!, l = r.tabs[this.ids.get(tab)!];
        const words = v.group && v.state !== "none" ? v.words : null;
        // A pinned tab, or one in a group of the user's, keeps its place: there the eye alone says it.
        const ok = !!l && l.title === v.title && (l.free ? l.group === words && !l.collapsed : true);
        out.set(tab, ok ? { ok } : { ok, why: r.why ?? "the browser shows something else" });
      }
      this.failures = 0;
    } catch (error) {
      // Gone for good (switched off, a policy): the page takes over.
      if (this.w.alive && ++this.failures >= 3) { this.giveUp(error); return new Map(); }
      if (this.w.alive) for (const tab of ask) out.set(tab, { ok: false, why: (error as Error).message });
    }
    return out;
  }
}

/** Whether the browser opens its pages of last time again by itself. Not known: yes. */
export function opensPagesAgain(profileDir: string): boolean {
  for (const name of ["Secure Preferences", "Preferences"]) {
    try { const v = JSON.parse(fs.readFileSync(path.join(profileDir, "Default", name), "utf8")).session?.restore_on_startup; if (v !== undefined) return v === 1; } catch { /* the next */ }
  }
  return !fs.existsSync(path.join(profileDir, "Default", "Preferences"));
}
