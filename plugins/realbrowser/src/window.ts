/**
 * One running browser window of an identity: the browser process (started through `pkm.process`, unconfined, in a
 * kernel execution so it outlives idle periods) and its CDP connection.
 *
 * A window nobody looks at and no agent drives costs an attached pipe and nothing more: only its tabs are attached, no
 * CDP domain is enabled, nothing is paused. What needs more asks for it and gives it back (`hold` / `release`):
 *  - `Page` events: the live view, an agent, a muted window (scripts for new documents need the domain);
 *  - `Network` events: the inspector's Network part while it is open, and an agent waiting for network idle;
 *  - frames and workers are attached, and paused until it is applied, only for an identity with an emulation (language,
 *    time zone, location, User-Agent) or with agent audio. A proxy needs none of this: it is a launch flag.
 * `Runtime` is never enabled: its console events have no reader (evaluating and bindings work without it).
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cdp, type CdpEvent } from "./cdp.js";
import { fromCdp, toCdp, type Cookie } from "./cookies.js";
import { targetCommands } from "./emulation.js";
import { launchArgs, launchEnv, mergePrefs, preferencesFile, preferencesPatch, type LaunchOptions } from "./flags.js";
import type { Identity } from "./model.js";
import { micChunks, micShim } from "./mic.js";
import type { Bridge } from "./proxy.js";
import { NetworkLog, type IdentityLog } from "./activity.js";
import { asPkm, gate, newTabPage } from "./acting.js";
import { standing } from "./alive.js";
import { control, type Agent } from "./control.js";
import { Frame, framePreferences, opensPagesAgain } from "./frame.js";
import { Label } from "./label.js";
import type { Place } from "./badge.js";

/** Created outside any request: output pumps must not inherit (and die with) the deadline of the launching call. */
const detached = new AsyncResource("pkm.realbrowser.pump");
const LEASE_MS = 60_000;
const STDERR_LINES = 40;

export interface TabInfo {
  targetId: string; url: string; title: string; active: boolean; attached: boolean; index: number;
  loading: boolean; favicon: string | null; audible: boolean; openerId: string | null;
  /** The agent driving this tab now (or in the last minute): who, what, when. */
  agent: Agent | null;
  /** The user hides it from agents. */
  hidden: boolean;
}
interface Tab { /** The last address in the history. */ seen?: string; url: string; title: string; sessionId?: string; openerId?: string; loading?: boolean; favicon?: string | null; mediaAudible?: boolean; contexts?: Set<string>; createdAt: number; /** When the user looked at it last, as far as it is known. */ usedAt?: number; /** In the history already, from what the browser says about tabs. */ early?: string }

/** Runs in an isolated world (the page cannot see it): tells PKM when a media element of the page plays sound. */
const AUDIBLE_WORLD = "pkm-audible";
const AUDIBLE_SCRIPT = `(() => { if (globalThis.__pkmAudibleOn) return; globalThis.__pkmAudibleOn = true;
  const playing = new Set([...document.querySelectorAll("audio, video")].filter(m => !m.paused)); let last = null;
  const report = () => { const on = [...playing].some(m => !m.paused && !m.muted && m.volume > 0 && m.isConnected); if (on !== last) { last = on; try { __pkmAudible(on ? "1" : "0"); } catch {} } };
  for (const ev of ["play", "playing", "pause", "ended", "volumechange", "emptied"]) document.addEventListener(ev, e => { const m = e.target; if (m && typeof m.paused === "boolean") { if (m.paused) playing.delete(m); else playing.add(m); report(); } }, true);
  report();
})();`;
const MAX_FAVICONS = 50;
const MAX_WINDOW_DOWNLOADS = 200;

type Domain = "Page" | "Network";

interface Attached { sessionId: string; targetId: string; type: string; parent?: string }

/** That a profile had the eye beside the address bar once: it is put there only the first time. */
const eyeFile = (profileDir: string) => path.join(profileDir, "pkm-eye");

/** The languages PKM wrote into a profile's preferences, so they can be taken out again. */
export const languagesFile = (profileDir: string) => path.join(profileDir, "pkm-languages");

/** What the next version of this plugin needs to go on with a running browser. */
export interface HandedOver {
  id: string; identity: string; process: string; execution: { id: string; epoch: number }; options: LaunchOptions; next: number; profile?: string;
  hidden: string[]; order: string[]; active: string | null;
}

export interface Download { guid: string; url: string; suggestedFilename: string; state: string; path?: string; receivedBytes?: number; totalBytes?: number; tab?: string; hidden?: boolean;
  /** A job's file, not for agents. */ job?: string; /** The user's own, begun while a job waited for one. */ aside?: boolean }

/** What of the identity stands in the profile itself: written before the start, Chromium reads it then. */
export function preparePreferences(identity: Identity, profileDir: string, eye: boolean) {
  const prefsFile = preferencesFile(profileDir);
  let prefs: unknown = {};
  try { prefs = JSON.parse(fs.readFileSync(prefsFile, "utf8")); } catch { /* new profile */ }
  fs.mkdirSync(path.dirname(prefsFile), { recursive: true });
  const next = mergePrefs(mergePrefs(prefs, preferencesPatch(identity)), eye ? framePreferences(prefs, fs.existsSync(eyeFile(profileDir))) : {});
  // Languages PKM once wrote into the profile go with the setting; the user's own choice in the browser stays.
  const ours = languagesFile(profileDir), set = (preferencesPatch(identity) as any).intl?.accept_languages;
  if (set) fs.writeFileSync(ours, set);
  else if (fs.existsSync(ours)) {
    if (next.intl?.accept_languages === fs.readFileSync(ours, "utf8")) { delete next.intl.accept_languages; delete next.intl.selected_languages; }
    fs.rmSync(ours);
  }
  fs.writeFileSync(prefsFile, JSON.stringify(next));
  if (eye) fs.writeFileSync(eyeFile(profileDir), "");
}

export class BrowserWindow {
  /** When somebody last looked at it or an agent used it. */
  lastUse = Date.now();
  readonly startedAt = Date.now();
  readonly attached = new Map<string, Attached>();
  readonly tabs = new Map<string, Tab>();
  /** Tab order as the user sees it (new tabs open next to the tab that opened them). */
  order: string[] = [];
  /** Recently closed tabs (newest last), for "reopen closed tab". */
  closedTabs: Array<{ url: string; title: string; index: number; hidden?: boolean }> = [];
  /** When the access of agents to this window ends; null: they have none. Set by the plugin. */
  access: () => number | null = () => null;
  onAccessOver: (() => void) | null = null;
  /** The user pressed the eye. */
  onEye: ((tab: string, want: "hide" | "show") => void) | null = null;
  /** The same eye: from now on by hand only, all of this browser. */
  onHand: (() => Promise<void>) | null = null;
  canHand: (() => boolean) | null = null;
  /** It is not certain that this browser brings all pages back when it opens again. */
  careful: (() => boolean) | null = null;
  onPlace: ((place: Place) => void) | null = null;
  /** Says who drives it (not for windows opened only to read cookies). */
  labelled = false;
  /** Whether downloads go to the window's folder for agents now. */
  downloadsForAgents = false;
  /** Whether a grant of the user covered it the last time. */
  granted = false;
  /** Of the browser's main process, once it is known (hidden.ts). */
  pid: number | null = null;
  /** Tabs came, went, or have another title. */
  onTabs: (() => void) | null = null;
  readonly label: Label;
  /** The tab a hidden one was open in may be back, opened by the browser itself: such tabs start hidden. */
  hiddenBefore = false;
  /** History and downloads of the identity (set by the plugin; null for short-lived cookie windows). */
  activity: IdentityLog | null = null;
  readonly network = new NetworkLog();
  private readonly holds: Record<Domain, Map<string, number>> = { Page: new Map(), Network: new Map() };
  private holdTimer: NodeJS.Timeout | null = null;
  /** Sessions with the "plays sound" watcher (only while a live view shows the tab strip). */
  private readonly listening = new Set<string>();
  /** Sessions whose Page events are on for sure. */
  private readonly telling = new Set<string>();
  private showing = false;
  /** The page size the live view of a window without its own screen asks for (CSS px and device pixel ratio); null = the window's own. */
  fit: { width: number; height: number; dpr: number } | null = null;
  /** Tabs being created by us (newTab): they are not popups of a page. */
  private creating = 0;
  /** Tabs closed already: late target events about them must not bring them back. */
  private gone = new Set<string>();
  private favicons = new Map<string, string | null>();
  stderr: string[] = [];
  engineUserAgent = "";
  muted: boolean;
  activeTarget: string | null = null;
  /** Where the agent microphone lives in each frame (windows with agent audio only). */
  readonly micKey = `__pkm_mic_${randomUUID().replace(/-/g, "")}`;
  private heartbeat: NodeJS.Timeout | null = null;
  private closedHandlers: Array<() => void> = [];
  closed = false;
  /** Agent downloads go here while an agent grant is active (`allowAndName`); otherwise the browser's normal folder. */
  downloads = new Map<string, Download>();
  private profileDir = "";
  /** Files that jobs wait for (fetching.ts): downloads go to this window's folder meanwhile. */
  readonly catching = new Set<string>();
  onDownload: ((d: Download, frame: string | null) => void) | null = null;
  /** Which tab opened which, also of tabs that are gone again (a download in a new tab closes it at once). */
  private readonly openedBy = new Map<string, string>();
  get downloadFolder() { return path.join(this.dir, "downloads"); }
  /** The user's own folder for downloads, as the browser is set. */
  ownDownloads(): string {
    try { const d = JSON.parse(fs.readFileSync(preferencesFile(this.profileDir), "utf8")).download?.default_directory; if (typeof d === "string" && path.isAbsolute(d)) return d; } catch { /* as it comes */ }
    return path.join(os.homedir(), "Downloads");
  }
  /** Whether a frame is in this tab, or in one it opened. */
  async startedIn(frame: string, tab: string): Promise<boolean> {
    for (let at: string | undefined = frame, n = 0; at && n < 5; at = this.openedBy.get(at), n++) if (at === tab) return true;
    const sessionId = this.tabs.get(tab)?.sessionId;
    if (this.tabs.has(frame) || this.gone.has(frame) || !sessionId) return false;
    await this.cdp.send("DOM.enable", {}, sessionId, 3000).catch(() => undefined);
    return this.cdp.send("DOM.getFrameOwner", { frameId: frame }, sessionId, 3000).then(() => true, () => false);
  }

  private constructor(readonly ctx: PluginContext, public identity: Identity, readonly process: string, readonly cdp: Cdp,
    private execution: { id: string; epoch: number } | null, readonly options: LaunchOptions, readonly bridge: Bridge | null,
    readonly dir: string, readonly id: string = randomUUID()) {
    this.muted = !!(options.mute ?? identity.audio.mute);
    this.label = new Label(this);
    cdp.gate = gate(this);
  }

  static async launch(ctx: PluginContext, identity: Identity, executable: string, profileDir: string, options: LaunchOptions, bridge: Bridge | null, id?: string, more: { labelled?: boolean; hiddenBefore?: boolean } = {}): Promise<BrowserWindow> {
    preparePreferences(identity, profileDir, !!options.eye);
    const keep = options.eye && (options.restore || opensPagesAgain(profileDir));
    const args = launchArgs(identity, profileDir, { ...options, bridgePort: bridge?.port, startUrl: "about:blank" });
    const held = await standing(ctx, "realbrowser-window", { identity: identity.id, headless: !!options.headless }, LEASE_MS);
    const execution = held;
    let info: ProcessInfo;
    try {
      info = await ctx.call<ProcessInfo>("pkm.process", "spawn", {
        argv: [process.execPath, path.join(ctx.pluginDir, "dist", "launcher.js"), JSON.stringify({ executable, args })],
        stdin: true, cwd: profileDir, executionId: execution.id, env: launchEnv(identity),
      });
    } catch (error) {
      await ctx.executions.update(execution.id, execution.epoch, { state: "failed", error: { message: (error as Error).message } }).catch(() => undefined);
      throw error;
    }
    const cdp = BrowserWindow.connection(ctx, info.process);
    const dir = path.join(ctx.dataDir, "windows", identity.id);
    fs.mkdirSync(dir, { recursive: true });
    const w = new BrowserWindow(ctx, identity, info.process, cdp, execution, options, bridge, dir, id);
    w.labelled = !!more.labelled;
    w.profileDir = profileDir;
    w.hiddenBefore = !!more.hiddenBefore;
    await w.begin(!!keep);
    return w;
  }

  // Detached: one write may carry messages of several requests, so it must not die with the first one's deadline.
  private static connection(ctx: PluginContext, process: string) { return new Cdp(text => detached.runInAsyncScope(() => ctx.call("pkm.process", "write", { process, text }, { deadlineMs: 30_000 }))); }

  /** A window that was open when this plugin was updated: the browser runs on, only who holds its pipe is new. */
  static async adopt(ctx: PluginContext, identity: Identity, h: HandedOver): Promise<BrowserWindow> {
    const cdp = BrowserWindow.connection(ctx, h.process), w = new BrowserWindow(ctx, identity, h.process, cdp, h.execution, h.options, null, path.join(ctx.dataDir, "windows", identity.id), h.id);
    cdp.next = h.next;
    // Its lease keeps this plugin running. It may have run out while no version ran.
    await ctx.executions.heartbeat(h.execution.id, h.execution.epoch, { leaseMs: LEASE_MS }).catch(async () => {
      const held = await standing(ctx, "realbrowser-window", { identity: identity.id, headless: !!h.options.headless }, LEASE_MS);
      w.execution = held;
    });
    fs.mkdirSync(w.dir, { recursive: true });
    w.labelled = true;
    w.profileDir = h.profile ?? "";
    // Its tabs are known: none of them is from a page now, and which ones the user hides is too.
    w.creating++;
    try {
      // A tab with PKM's words around it is one of the user's, not a leftover.
      await w.begin(true);
      const { targetInfos } = await cdp.send<{ targetInfos: Array<{ targetId: string }> }>("Target.getTargets", { filter: [{ type: "page" }] });
      for (const end = Date.now() + 5000; Date.now() < end && targetInfos.some(t => !w.gone.has(t.targetId) && !w.tabs.get(t.targetId)?.sessionId); ) await new Promise(r => setTimeout(r, 10));
    } finally { w.creating--; }
    for (const id of w.tabs.keys()) w.unsure.delete(id);
    for (const id of h.hidden) w.hide(id, true);
    w.order = [...h.order.filter(id => w.tabs.has(id)), ...w.order.filter(id => !h.order.includes(id))];
    if (h.active && w.tabs.has(h.active)) w.activeTarget = h.active;
    return w;
  }

  /**
   * This plugin is stopped, perhaps for an update: everything it put into the browser goes, and the next version finds what it
   * needs to go on. Null: this one cannot go on (its proxy runs in this process, or its pages would show who they are without
   * the identity's settings for a moment). If nobody takes it, PKM closes it when it ends.
   */
  async letGo(): Promise<HandedOver | null> {
    if (!this.alive || this.bridge || !this.execution || this.guardWorker || this.emulated || this.options.plain || this.options.tabCapture || this.options.fakeMicFile) return null;
    const h = { hidden: control.hiddenTabs(this.id), order: this.listTabs().map(t => t.targetId), active: this.activeTarget };
    const send = (m: string, p: Record<string, unknown>) => this.cdp.send(m, p, undefined, 1500);
    await asPkm(() => Promise.all([this.label.frame?.letGo(), send("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }), send("Target.setDiscoverTargets", { discover: false }),
      send("Browser.setDownloadBehavior", { behavior: "default", eventsEnabled: false })]));
    this.reading.abort();
    await Promise.race([Promise.all(this.readers), new Promise(r => setTimeout(r, 1000))]);
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.holdTimer) clearInterval(this.holdTimer);
    for (const timer of this.syncTimers) clearTimeout(timer);
    this.label.stop();
    this.activity?.flush();
    return { id: this.id, identity: this.identity.id, process: this.process, execution: this.execution, options: { ...this.options, mute: this.muted }, next: this.cdp.next + 1000, profile: this.profileDir, ...h };
  }

  private async begin(keep: boolean) {
    const w = this, { ctx, cdp, options } = this, execution = this.execution!;
    detached.runInAsyncScope(() => w.pump());
    try {
      const version = await cdp.send<{ userAgent: string }>("Browser.getVersion", {}, undefined, 30_000);
      w.engineUserAgent = version.userAgent.replace("HeadlessChrome/", "Chrome/");
      cdp.on(e => w.onEvent(e));
      await cdp.send("Target.setDiscoverTargets", { discover: true, filter: [{ type: "page" }, { type: "other" }] });
      if (options.eye) w.label.frame = new Frame(w, path.join(ctx.pluginDir, "extension"), keep);
      if (w.muted) w.hold("Page", "mute");
      if (options.tabCapture) w.hold("Page", "audio");
      await w.autoAttach();
      await w.agentDownloads(false);
      await w.applySitePermissions();
      // The first tab exists before we attach; wait until it was attached and emulated.
      const until = Date.now() + 10_000;
      while (![...w.attached.values()].some(a => a.type === "page") && Date.now() < until && !cdp.closed) await new Promise(r => setTimeout(r, 25));
    } catch (error) {
      await w.kill();
      throw new Error(`the browser did not start: ${(error as Error).message}${w.tail() ? `; it logged: ${w.tail()}` : ""}`);
    }
    w.heartbeat = setInterval(() => {
      void ctx.executions.heartbeat(execution.id, execution.epoch, { leaseMs: LEASE_MS }).catch(() => undefined);
    }, LEASE_MS / 3);
    w.heartbeat.unref?.();
  }

  /** Whether the identity changes what pages, frames and workers see: then each is set up before its first script. */
  private get emulated() { return targetCommands(this.identity.emulation, this.engineUserAgent, "page").length > 0; }

  /** Set up service and shared workers before they run (apps.ts): they send on their own, not through a page. */
  private guardWorker: ((sessionId: string) => Promise<unknown>) | null = null;
  async guardWorkers(guard: (sessionId: string) => Promise<unknown>) { this.guardWorker = guard; await this.autoAttach(); }

  /** New pages wait until their badge is on its way. */
  private paused = false;
  /** The access changed, or the label moved from the frame into the pages. */
  async labelMoved() { if (this.label.inPages !== this.paused) await asPkm(() => this.autoAttach()).catch(() => undefined); }

  /** Attach to the tabs, and to service and shared workers only when they need the emulation or a guard. */
  private async autoAttach() {
    const wait = !!this.guardWorker || this.emulated || this.muted || !!this.options.tabCapture || (this.paused = this.label.inPages);
    await this.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: wait, flatten: true,
      filter: [{ type: "page" }, ...(this.emulated || this.guardWorker ? [{ type: "service_worker" }, { type: "shared_worker" }] : []), { exclude: true }] });
  }

  /**
   * The frames and workers of a target (a page, a frame or a worker). Only types we set up and resume: anything else we
   * attached to would stay paused for ever. Service and shared workers come from the browser's own auto-attach.
   */
  private childAttach(type: string): Record<string, unknown> | null {
    const frames = type === "page" || type === "iframe";
    const filter = [...(frames && (this.emulated || this.options.tabCapture) ? [{ type: "iframe" }] : []), ...(this.emulated ? [{ type: "worker" }] : [])];
    return filter.length ? { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [...filter, { exclude: true }] } : null;
  }

  /** Enable a CDP domain on every tab while `reason` needs it (for `ms`, else until released). */
  hold(domain: Domain, reason: string, ms = Infinity) { asPkm(() => this.holdNow(domain, reason, ms)); }
  private holdNow(domain: Domain, reason: string, ms: number) {
    const holds = this.holds[domain], first = !holds.size;
    holds.set(reason, Math.max(Date.now() + ms, holds.get(reason) ?? 0));
    if (first) for (const s of this.pageSessions()) void this.cdp.send(`${domain}.enable`, {}, s, 10_000).then(() => { if (domain === "Page" && this.held("Page")) this.telling.add(s); }, () => undefined);
    if (ms !== Infinity) {
      this.holdTimer ??= setInterval(() => this.expire(), 2000);
      this.holdTimer.unref?.();
    }
  }

  release(domain: Domain, reason: string) { asPkm(() => this.releaseNow(domain, reason)); }
  private releaseNow(domain: Domain, reason: string) {
    const holds = this.holds[domain];
    if (!holds.delete(reason) || holds.size) return;
    for (const s of this.pageSessions()) void this.cdp.send(`${domain}.disable`, {}, s, 10_000).catch(() => undefined);
    if (domain === "Page") {
      // Scripts for new documents go with the domain; nobody is told about loading any more.
      this.telling.clear();
      this.listening.clear();
      this.muteScripts.clear();
      for (const t of this.tabs.values()) t.loading = false;
    }
  }

  held(domain: Domain, reason?: string) { return reason ? this.holds[domain].has(reason) : this.holds[domain].size > 0; }

  private expire() {
    let left = false;
    for (const domain of ["Page", "Network"] as const) for (const [reason, until] of this.holds[domain]) {
      if (until <= Date.now()) this.release(domain, reason);
      else if (until !== Infinity) left = true;
    }
    if (!left && this.holdTimer) { clearInterval(this.holdTimer); this.holdTimer = null; }
  }

  /** Set for a hidden window that is minimized while nobody looks: its page counts as hidden, so it draws nothing. */
  sleeps = false;
  private awake = false;
  /** Not minimized although nobody looks, for a moment. */
  async stayAwake(on: boolean) { this.awake = on; if (this.sleeps) await this.minimize(!on && !this.showing); }
  async minimize(on: boolean) {
    const targetId = this.activeTarget ?? [...this.tabs.keys()][0];
    const { windowId } = await this.cdp.send("Browser.getWindowForTarget", { targetId }, undefined, 5000);
    await this.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: on ? "minimized" : "normal" } }, undefined, 5000);
  }

  /** A live view shows this window: loading, icons and sound of its tabs are followed while it does. */
  show(on: boolean) {
    if (this.showing === on) return;
    this.showing = on;
    if (this.sleeps) void this.minimize(!on && !this.awake).catch(() => undefined);
    if (on) {
      this.hold("Page", "view");
      for (const s of this.pageSessions()) this.listen(s);
      for (const [id, t] of this.tabs) if (t.favicon === undefined) void this.loadFavicon(id);
    } else {
      for (const s of this.pageSessions()) void this.cdp.send("WebAudio.disable", {}, s, 5000).catch(() => undefined);
      for (const t of this.tabs.values()) { t.mediaAudible = false; t.contexts?.clear(); }
      this.release("Page", "view");
    }
  }

  /** Whether the tab plays sound (an isolated world the page cannot see). */
  private listen(sessionId: string) {
    const send = (method: string, params: Record<string, unknown> = {}) => void this.cdp.send(method, params, sessionId, 10_000).catch(() => undefined);
    send("WebAudio.enable");
    if (this.listening.has(sessionId)) return;
    this.listening.add(sessionId);
    send("Runtime.addBinding", { name: "__pkmAudible", executionContextName: AUDIBLE_WORLD });
    send("Page.addScriptToEvaluateOnNewDocument", { source: AUDIBLE_SCRIPT, worldName: AUDIBLE_WORLD, runImmediately: true });
  }

  /** Aborted when the browser goes to the next version of this plugin: its output is not read here any more. */
  private readonly reading = new AbortController();
  private readers: Array<Promise<unknown>> = [];
  private pump() {
    const read = (stream: "stdout" | "stderr") => (async () => {
      for (let failures = 0; failures < 10;) {
        try {
          const chunks = this.ctx.callStream<{ eof?: boolean }>("pkm.process", "output", { process: this.process, stream }, { signal: this.reading.signal });
          for await (const chunk of chunks) {
            failures = 0;
            if (stream === "stdout") this.cdp.feed(chunk);
            else for (const line of Buffer.from(chunk).toString("utf8").split("\n").filter(Boolean)) {
              this.stderr.push(line.slice(0, 500));
              if (this.stderr.length > STDERR_LINES) this.stderr.shift();
            }
          }
          if ((await chunks.result).eof !== false) return;
          failures = 0;
        } catch (error) {
          if (/no process/.test((error as Error).message)) return;
          if (this.cdp.closed || this.reading.signal.aborted) return;
          failures++;
          await new Promise(r => setTimeout(r, 200));
        }
      }
    })();
    const errDone = read("stderr"), outDone = read("stdout");
    this.readers = [errDone, outDone];
    void outDone.then(async () => {
      if (this.reading.signal.aborted) return;
      await Promise.race([errDone, new Promise(r => setTimeout(r, 500))]);
      this.cdp.close(new Error(`the browser exited${this.tail() ? `: ${this.tail()}` : ""}`));
      await this.finish("succeeded");
    });
  }

  tail(lines = 4): string {
    return this.stderr.filter(l => !/dbus|Fontconfig|launcher\]|DEPRECATED_ENDPOINT|google_apis|gcm|registration_request/.test(l)).slice(-lines).join(" | ");
  }

  get alive() { return !this.cdp.closed; }

  onClosed(fn: () => void) { this.closedHandlers.push(fn); }

  /** Who caused what happens in a tab now: the agent whose call is running on it, else the user. */
  actorFor(targetId: string): string {
    const busy = control.busy(this.id), on = busy.find(l => l.tabs.has(targetId)), t = this.tabs.get(targetId);
    if (on) return on.actor;
    const before = t && busy.find(l => t.createdAt >= l.since);
    if (before) return before.actor;
    return "user";
  }

  private pageOf(sessionId?: string): string | null {
    const a = sessionId ? this.attached.get(sessionId) : undefined;
    return a?.type === "page" ? a.targetId : null;
  }

  /** Into the history; its title follows (`activity.title`). */
  private visit(targetId: string, url: string, kind: "navigate" | "same-document", title = "") {
    const tab = this.tabs.get(targetId);
    if (!tab || !url || url === "about:blank") return;
    tab.seen = url;
    this.activity?.visit({ at: Date.now(), url, title, tab: targetId, by: this.actorFor(targetId), kind });
  }

  private onPageEvent(e: CdpEvent, targetId: string) {
    const tab = this.tabs.get(targetId);
    if (!tab) return;
    const p = e.params;
    if (e.method.startsWith("Network.")) { this.network.event(e.sessionId!, targetId, e.method, p, this.actorFor(targetId)); return; }
    switch (e.method) {
      case "Page.frameNavigated":
        if (p.frame?.parentId) break;
        tab.url = p.frame.url + (p.frame.urlFragment ?? "");
        this.label.navigated(targetId);
        // Said already, before the Page events were on.
        if (tab.early !== tab.url) this.visit(targetId, tab.url, "navigate");
        tab.early = undefined;
        break;
      case "Page.navigatedWithinDocument":
        if (p.frameId !== targetId) break;
        tab.url = p.url;
        this.visit(targetId, p.url, "same-document", tab.title);
        void this.loadFavicon(targetId);
        break;
      case "Page.frameStartedLoading": if (p.frameId === targetId) tab.loading = true; break;
      case "Page.frameStoppedLoading": if (p.frameId === targetId) tab.loading = false; break;
      case "Page.loadEventFired": tab.loading = false; void this.loadFavicon(targetId); break;
      case "Runtime.bindingCalled":
        if (p.name === "__pkmAudible") tab.mediaAudible = p.payload === "1";
        else if (p.name === "pkmEye") this.label.said(targetId, String(p.payload));
        break;
      case "WebAudio.contextCreated": case "WebAudio.contextChanged": {
        const c = p.context;
        tab.contexts ??= new Set();
        if (c.contextState === "running") tab.contexts.add(c.contextId); else tab.contexts.delete(c.contextId);
        break;
      }
      case "WebAudio.contextWillBeDestroyed": tab.contexts?.delete(p.contextId); break;
    }
  }

  /** The page's icon as a data: URL (fetched by the browser itself, through the identity's proxy; at most 100 kB). */
  private async loadFavicon(targetId: string) {
    const tab = this.tabs.get(targetId);
    if (!tab?.sessionId || !this.showing) return;
    let origin: string;
    try { const u = new URL(tab.url); if (!/^https?:$/.test(u.protocol)) { tab.favicon = null; return; } origin = u.origin; } catch { return; }
    const s = tab.sessionId;
    try {
      const { executionContextId } = await this.cdp.send("Page.createIsolatedWorld", { frameId: targetId, worldName: "pkm-favicon" }, s, 5000);
      const r = await this.cdp.send("Runtime.evaluate", { contextId: executionContextId, returnByValue: true,
        expression: `(() => { const l = [...document.querySelectorAll('link[rel~="icon" i], link[rel="shortcut icon" i], link[rel="apple-touch-icon" i]')]; const best = l.find(x => /svg|png|ico/i.test(x.type + x.href)) ?? l[0]; return { href: best ? best.href : location.origin + "/favicon.ico", title: document.title }; })()` }, s, 5000);
      // The page's title (target info does not always follow it).
      const title = String(r.result?.value?.title ?? "").slice(0, 500);
      if (title) { tab.title = title; this.activity?.title(targetId, tab.url, title); }
      const href = String(r.result?.value?.href ?? `${origin}/favicon.ico`);
      if (href.startsWith("data:image/")) { tab.favicon = href.length < 140_000 ? href : null; return; }
      if (this.favicons.has(href)) { tab.favicon = this.favicons.get(href) ?? null; return; }
      this.favicons.set(href, null);
      while (this.favicons.size > MAX_FAVICONS) this.favicons.delete(this.favicons.keys().next().value!);
      const res = await this.cdp.send("Network.loadNetworkResource", { frameId: targetId, url: href, options: { disableCache: false, includeCredentials: false } }, s, 8000);
      if (!res.resource?.success || !res.resource.stream) return;
      const chunks: Buffer[] = [];
      let total = 0;
      for (;;) {
        const part = await this.cdp.send("IO.read", { handle: res.resource.stream, size: 32_768 }, s, 5000);
        const b = Buffer.from(part.data ?? "", part.base64Encoded ? "base64" : "utf8");
        total += b.length;
        if (total > 100_000) break;
        chunks.push(b);
        if (part.eof) break;
      }
      await this.cdp.send("IO.close", { handle: res.resource.stream }, s, 5000).catch(() => undefined);
      if (total > 100_000 || !total) return;
      const bytes = Buffer.concat(chunks);
      const type = String(res.resource.headers?.["content-type"] ?? res.resource.headers?.["Content-Type"] ?? "").split(";")[0].trim();
      const mime = /^image\//.test(type) ? type : bytes.subarray(0, 4).toString("hex") === "89504e47" ? "image/png" : /<svg/i.test(bytes.subarray(0, 300).toString()) ? "image/svg+xml" : "image/x-icon";
      const url = `data:${mime};base64,${bytes.toString("base64")}`;
      this.favicons.set(href, url);
      if (this.tabs.get(targetId) === tab) tab.favicon = url;
    } catch { /* no icon: the view shows a globe */ }
  }

  /** What the browser says about a tab: its address (without Page events the history is made of these) and title. */
  private tabInfo(t: { targetId: string; type: string; url: string; title: string; openerId?: string }) {
    if (t.type !== "page" || this.gone.has(t.targetId)) return;
    const tab = this.tabs.get(t.targetId);
    if (!tab) { this.addTab(t); return; }
    // Without a <title> Chrome reports the address as the title (and the last page's for a moment).
    const own = t.title && !t.url.includes(t.title) && t.title !== "about:blank" ? t.title : "";
    const title = own || (tab.url === t.url && tab.title !== "about:blank" ? tab.title : "") || t.url;
    const moved = t.url !== (tab.seen ?? "") && (t.url || tab.seen);
    const samePage = t.url.split("#")[0] === tab.seen?.split("#")[0];
    // With Page events `frameNavigated` records it when the page is there. The browser says the new address here as soon as it is asked for:
    // a page that took a second to answer was in the history twice.
    if (moved) { if (!this.telling.has(tab.sessionId ?? "")) { tab.early = t.url; this.visit(t.targetId, t.url, samePage ? "same-document" : "navigate", samePage ? tab.title : ""); } }
    else if (own) this.activity?.title(t.targetId, t.url, own); // the visit may still have none, also when the last page had the same
    const titled = tab.title;
    Object.assign(tab, { url: t.url, title: moved ? (samePage && tab.title) || t.url : title, ...(t.openerId ? { openerId: t.openerId } : {}) });
    if (tab.title !== titled) this.onTabs?.();
  }

  private syncTimers: NodeJS.Timeout[] = [];
  private syncSoon() {
    for (const timer of this.syncTimers) clearTimeout(timer);
    this.syncTimers = [500, 3000].map(ms => { const timer = setTimeout(() => void this.sync(), ms); timer.unref?.(); return timer; });
  }

  /** Ask the browser for the addresses and titles of its tabs (the pages are not involved). */
  async sync() {
    const r = await asPkm(() => this.cdp.send<{ targetInfos: any[] }>("Target.getTargets", { filter: [{ type: "page" }] }, undefined, 3000)).catch(() => null);
    for (const t of r?.targetInfos ?? []) if (this.tabs.has(t.targetId)) this.tabInfo(t);
  }

  /** Connections of frames.ts: what they say is not about a tab of ours. */
  readonly foreign = new Set<string>();
  /** A tab is there and can be worked with. */
  onTab: ((tab: string) => void) | null = null;
  private onEvent(e: CdpEvent) {
    if (e.sessionId && this.foreign.has(e.sessionId) || this.label.frame?.event(e)) return;
    // Target events of a tab's session are about its frames and workers, which wait for us: never drop them.
    const page = e.method.startsWith("Target.") ? null : this.pageOf(e.sessionId);
    if (page) { this.onPageEvent(e, page); return; }
    switch (e.method) {
      case "Target.attachedToTarget": void this.onAttached(e.params, e.sessionId); break;
      case "Target.detachedFromTarget": this.attached.delete(e.params.sessionId); this.listening.delete(e.params.sessionId); this.telling.delete(e.params.sessionId); for (const t of this.tabs.values()) if (t.sessionId === e.params.sessionId) delete t.sessionId; break;
      case "Target.targetCreated": case "Target.targetInfoChanged":
        this.tabInfo(e.params.targetInfo);
        // The event comes with a navigation, before the page has its title, and none follows for the title.
        this.syncSoon();
        break;
      case "Target.targetDestroyed": this.forget(e.params.targetId); break;
      case "Browser.downloadWillBegin": {
        this.downloads.set(e.params.guid, { guid: e.params.guid, url: e.params.url, suggestedFilename: e.params.suggestedFilename, state: "inProgress" });
        while (this.downloads.size > MAX_WINDOW_DOWNLOADS) this.downloads.delete(this.downloads.keys().next().value!);
        const tab = this.tabs.has(e.params.frameId) ? e.params.frameId as string : undefined;
        this.downloads.get(e.params.guid)!.tab = tab;
        if (tab && control.isHidden(this.id, tab)) this.downloads.get(e.params.guid)!.hidden = true;
        this.onDownload?.(this.downloads.get(e.params.guid)!, String(e.params.frameId ?? ""));
        this.activity?.download({ guid: e.params.guid, url: String(e.params.url).slice(0, 4096), name: String(e.params.suggestedFilename ?? ""), state: "inProgress", received: 0, total: 0, at: Date.now(),
          ...(tab ? { tab } : {}), by: tab ? this.actorFor(tab) : control.busy(this.id)[0]?.actor ?? "user" });
        break;
      }
      case "Browser.downloadProgress": {
        const d = this.downloads.get(e.params.guid);
        if (d) Object.assign(d, { state: e.params.state, receivedBytes: e.params.receivedBytes, totalBytes: e.params.totalBytes, ...(e.params.filePath ? { path: e.params.filePath } : {}) });
        if (d) this.onDownload?.(d, null);
        const known = this.activity?.downloads.find(x => x.guid === e.params.guid);
        if (known && (e.params.state !== "inProgress" || known.state !== "inProgress")) this.activity!.download({ ...known, state: e.params.state, received: e.params.receivedBytes ?? 0, total: e.params.totalBytes ?? 0, ...(e.params.filePath ? { file: e.params.filePath } : {}) });
        else if (known) Object.assign(known, { received: e.params.receivedBytes ?? 0, total: e.params.totalBytes ?? 0 });
        break;
      }
    }
  }

  /** Set the target up before it runs anything, then let it go, whatever became of the set-up. */
  private async onAttached(p: any, parent?: string) {
    const { sessionId, targetInfo, waitingForDebugger } = p;
    const type: string = targetInfo.type;
    const send = (method: string, params: Record<string, unknown> = {}) => this.cdp.send(method, params, sessionId, 10_000).catch(() => undefined);
    // Every command is written at once, in order; waiting for one answer after another would hold the target back.
    const work: Array<Promise<unknown>> = [];
    try {
      if (type === "page" && this.gone.has(targetInfo.targetId)) return;
      // One more connection to a tab, for what is drawn over it (highlight.ts).
      if (type === "page" && this.tabs.get(targetInfo.targetId)?.sessionId) return;
      this.attached.set(sessionId, { sessionId, targetId: targetInfo.targetId, type, parent });
      if (type === "page") {
        (this.tabs.get(targetInfo.targetId) ?? this.addTab(targetInfo)).sessionId = sessionId;
        this.activeTarget ??= targetInfo.targetId;
        for (const domain of ["Page", "Network"] as const) if (this.held(domain)) work.push(send(`${domain}.enable`).then(() => { if (domain === "Page" && this.held("Page")) this.telling.add(sessionId); }));
        if (this.fit) work.push(this.fitSession(sessionId));
      } else if (type === "iframe" && this.options.tabCapture) work.push(send("Page.enable"));
      if (this.guardWorker && (type === "service_worker" || type === "shared_worker")) work.push(this.guardWorker(sessionId));
      const children = this.childAttach(type);
      if (children) work.push(send("Target.setAutoAttach", children));
      // (A frame in a frame, while somebody works in them.)
      else if (type === "iframe" && this.framesFor.has(this.rootOf(this.attached.get(sessionId)!) ?? "")) work.push(send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "iframe" }, { exclude: true }] }));
      const kind = type === "page" ? "page" : type === "iframe" ? "iframe" : "worker";
      work.push(...targetCommands(this.identity.emulation, this.engineUserAgent, kind).map(([m, params]) => send(m, params)));
      if ((type === "page" || type === "iframe") && this.options.tabCapture) {
        const source = `(${micShim.toString()})(${JSON.stringify(this.micKey)})`;
        work.push(send("Page.addScriptToEvaluateOnNewDocument", { source, runImmediately: true }), send("Runtime.evaluate", { expression: source }));
      }
      if (type === "page") {
        work.push(this.label.first(targetInfo.targetId, sessionId));
        if (this.muted) work.push(this.muteSession(sessionId, true));
        if (this.showing) this.listen(sessionId);
      }
      // (Chrome holds a page that window.open opened, and the page that opened it, even when it says that it does not.)
    } finally { if (waitingForDebugger || type === "page" && targetInfo.openerId) work.push(send("Runtime.runIfWaitingForDebugger")); }
    await Promise.all(work);
    if (type === "page") { void this.label.changed(); this.onTab?.(targetInfo.targetId); }
  }

  /** Per-site microphone/camera choices of the identity, as browser permission overrides. */
  async applySitePermissions() {
    const value = { allow: "granted", block: "denied", ask: "prompt" } as const;
    for (const site of this.identity.audio.sites) {
      for (const [kind, name] of [["microphone", "audioCapture"], ["camera", "videoCapture"]] as const) {
        const choice = site[kind];
        if (choice && choice !== "ask") await this.cdp.send("Browser.setPermission", { permission: { name: kind }, setting: value[choice], origin: site.origin }).catch(() => undefined);
        void name;
      }
    }
    for (const p of this.identity.permissions ?? []) {
      if (p.setting !== "ask") await this.cdp.send("Browser.setPermission", { permission: { name: p.name }, setting: value[p.setting], origin: p.origin }).catch(() => undefined);
    }
  }

  /** Apply the identity's permission choices again from scratch (after the user changed one). */
  async resetSitePermissions(identity: Identity) {
    this.identity = identity;
    await this.cdp.send("Browser.resetPermissions", {}).catch(() => undefined);
    await this.applySitePermissions();
  }

  /**
   * Feed a WAV to the agent microphone of a tab (its page and out-of-process frames): heard at once while the page
   * has the microphone open, otherwise as soon as it opens it.
   */
  async pushMic(targetId: string, wav: Buffer): Promise<{ seconds: number; listening: boolean; queuedSeconds: number }> {
    const { rate, seconds, chunks } = micChunks(wav);
    const tab = this.sessionOf(targetId);
    const sessions = [tab.sessionId, ...[...this.attached.values()].filter(a => a.type === "iframe" && this.rootOf(a) === tab.sessionId).map(a => a.sessionId)];
    let state = { listening: false, queuedSeconds: 0 };
    for (const sessionId of sessions) {
      for (const chunk of chunks) {
        const r = await this.cdp.send("Runtime.evaluate", { expression: `window[${JSON.stringify(this.micKey)}]?.push(${JSON.stringify(chunk)}, ${rate}) ?? null`, returnByValue: true }, sessionId);
        const v = r.result?.value;
        if (v && sessionId === tab.sessionId) state = v;
        else if (v?.listening) state = { ...state, listening: true };
      }
    }
    return { seconds: Math.round(seconds * 100) / 100, ...state };
  }

  /** The page's session and those of its frames of other sites, as far as they are attached. */
  frameSessions(tab: string): string[] { const top = this.sessionOf(tab).sessionId; return [top, ...[...this.attached.values()].filter(a => a.type === "iframe" && this.rootOf(a) === top).map(a => a.sessionId)]; }
  private framesFor = new Map<string, number>();
  /** Frames of other sites are attached only while somebody works in them. The answer lets go of them again. */
  async withFrames(tab: string): Promise<() => Promise<void>> {
    const top = this.sessionOf(tab).sessionId, attach = (on: boolean) => this.cdp.send("Target.setAutoAttach", this.childAttach("page") ?? (on ? { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "iframe" }, { exclude: true }] } : { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }), top, 3000).catch(() => undefined);
    this.framesFor.set(top, (this.framesFor.get(top) ?? 0) + 1);
    await attach(true);
    return async () => { const left = (this.framesFor.get(top) ?? 1) - 1; if (left > 0) { this.framesFor.set(top, left); return; } this.framesFor.delete(top); await attach(false); };
  }

  private rootOf(a: Attached): string | undefined {
    let p = a.parent;
    for (let i = 0; i < 20 && p; i++) {
      const up = this.attached.get(p);
      if (!up || up.type === "page") return p;
      p = up.parent;
    }
    return undefined;
  }

  pageSessions(): string[] { return [...this.attached.values()].filter(a => a.type === "page").map(a => a.sessionId); }

  /** The tab a session is in: its page, or a frame of it. */
  tabOfSession(sessionId: string): string | null {
    let a = this.attached.get(sessionId);
    for (let i = 0; i < 20 && a; i++) {
      if (a.type === "page") return a.targetId;
      a = a.parent ? this.attached.get(a.parent) : undefined;
    }
    return null;
  }
  /** Where something that concerns the window, not a tab, is shown: the active tab, or another the user does not hide. */
  shownTab(): string | null {
    const ok = (id: string | null | undefined) => !!id && !!this.tabs.get(id)?.sessionId && !control.isHidden(this.id, id);
    return ok(this.activeTarget) ? this.activeTarget : this.order.find(ok) ?? null;
  }

  /** Mute: every media element and audio context of every page (and new ones) stays silent. */
  async setMute(on: boolean) {
    this.muted = on;
    if (on) this.hold("Page", "mute");
    await Promise.all(this.pageSessions().map(s => this.muteSession(s, on)));
    if (!on) this.release("Page", "mute");
    await this.autoAttach().catch(() => undefined);
  }

  private muteScripts = new Map<string, string>();
  private async muteSession(sessionId: string, on: boolean) {
    const source = `(() => { const on = ${on}; window.__pkmMuted = on;
      const apply = () => { for (const m of document.querySelectorAll("audio, video")) m.muted = on; };
      if (!window.__pkmMuteHook) { window.__pkmMuteHook = true;
        const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (window.__pkmMuted) this.muted = true; return play.apply(this, arguments); };
        const Ctx = window.AudioContext; if (Ctx) { const resume = Ctx.prototype.resume; Ctx.prototype.resume = function () { return window.__pkmMuted ? Promise.resolve() : resume.apply(this, arguments); }; } }
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply, { once: true }); else apply(); })();`;
    const old = this.muteScripts.get(sessionId);
    if (old) await this.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }, sessionId, 5000).catch(() => undefined);
    const r = await this.cdp.send<{ identifier: string }>("Page.addScriptToEvaluateOnNewDocument", { source }, sessionId, 5000).catch(() => null);
    if (r) this.muteScripts.set(sessionId, r.identifier);
    await this.cdp.send("Runtime.evaluate", { expression: source }, sessionId, 5000).catch(() => undefined);
  }

  /** Re-apply emulation everywhere (after the user edited the identity while the window runs). */
  async reapply(identity: Identity) {
    const before = this.emulated;
    this.identity = identity;
    // An emulation that was just set also covers the frames and workers that run already.
    if (this.emulated !== before) {
      await this.autoAttach().catch(() => undefined);
      await Promise.all([...this.attached.values()].map(a => this.cdp.send("Target.setAutoAttach", this.childAttach(a.type) ?? { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }, a.sessionId, 5000).catch(() => undefined)));
    }
    await Promise.all([...this.attached.values()].map(a => Promise.all(targetCommands(identity.emulation, this.engineUserAgent,
      a.type === "page" ? "page" : a.type === "iframe" ? "iframe" : "worker").map(([m, p]) => this.cdp.send(m, p, a.sessionId, 5000).catch(() => undefined)))));
  }

  listTabs(): TabInfo[] {
    for (const id of this.tabs.keys()) if (!this.order.includes(id)) this.order.push(id);
    this.order = this.order.filter(id => this.tabs.has(id));
    const { tabs: driven, hidden } = control.state(this.id);
    return this.order.map((targetId, index) => {
      const t = this.tabs.get(targetId)!;
      return { targetId, url: t.url, title: t.title, active: targetId === this.activeTarget, attached: !!t.sessionId, index, loading: !!t.loading,
        favicon: t.favicon ?? null, audible: !!t.mediaAudible || !!t.contexts?.size, openerId: t.openerId ?? null,
        agent: driven.get(targetId) ?? null, hidden: hidden.has(targetId) };
    });
  }

  /** A new tab. Opened by a page (target=_blank, window.open): next to its opener, and in front when the opener was. */
  private addTab(t: { targetId: string; url: string; title: string; openerId?: string }): Tab {
    const tab: Tab = { url: t.url, title: t.title, ...(t.openerId ? { openerId: t.openerId } : {}), createdAt: Date.now() };
    this.tabs.set(t.targetId, tab);
    if (t.openerId) this.opened(t.targetId, t.openerId);
    // A page opened it (target=_blank is noopener, so often without an openerId): any tab we did not create ourselves.
    const fromPage = this.creating === 0 && !!this.activeTarget;
    const opener = t.openerId && this.order.includes(t.openerId) ? t.openerId : fromPage ? this.activeTarget! : null;
    const at = opener ? this.order.indexOf(opener) : -1;
    if (at >= 0) {
      let after = at + 1;
      while (after < this.order.length && this.tabs.get(this.order[after])?.openerId === opener) after++;
      this.order.splice(after, 0, t.targetId);
      tab.openerId ??= opener!;
      if (this.activeTarget === opener) this.activeTarget = t.targetId;
    } else this.order.push(t.targetId);
    this.hideNew(t, opener);
    return tab;
  }

  /** Tabs that start hidden without being sure: what the browser's frame says about where they came from decides. */
  private unsure = new Set<string>();
  /**
   * A tab opened from a hidden one starts hidden. Who opened it is often not said: then it starts hidden while any tab of
   * the window is, unless it is an empty one of the user's or comes from the tab an agent is using.
   */
  private opened(tab: string, from: string) { this.openedBy.set(tab, from); if (this.openedBy.size > 500) this.openedBy.delete(this.openedBy.keys().next().value!); }
  private hideNew(t: { targetId: string; url: string; openerId?: string }, opener: string | null) {
    const hidden = control.hiddenTabs(this.id), again = this.hiddenBefore && Date.now() - this.startedAt < 15_000 && !this.creating && !t.openerId && (this.tabs.size > 1 || !/^(about:blank)?$/.test(t.url));
    if (newTabPage(t.url) && !t.openerId || !hidden.length && !again) return;
    if (t.openerId) { if (hidden.includes(t.openerId)) this.hide(t.targetId, true); return; }
    const agentsOwn = opener && !hidden.includes(opener) && control.busy(this.id).some(l => l.tabs.has(opener));
    if (agentsOwn && !this.label.frame) return;
    this.unsure.add(t.targetId);
    this.hide(t.targetId, true);
  }
  /** The frame knows: `from` is the tab it was opened from (null: from none), or that it took the place of. */
  cameFrom(tab: string, from: string | null) {
    if (from) this.opened(tab, from);
    if (from && control.isHidden(this.id, from)) { this.unsure.delete(tab); this.hide(tab, true); }
    else if (this.unsure.delete(tab) && !(this.hiddenBefore && Date.now() - this.startedAt < 15_000)) this.hide(tab, false);
  }
  onHidden: (() => void) | null = null;
  /** The tab is (not) for agents. Only the plugin calls this, for the user. */
  /** Opened by the user himself or by PKM, not by a page. */
  isNew(tab: string) { const t = this.tabs.get(tab); return !!t && newTabPage(t.url); }
  hide(tab: string, on: boolean) { if (this.tabs.has(tab) && control.hide(this.id, tab, on)) this.onHidden?.(); }

  /** A tab is gone (closed by us, the page or the browser): remember it for "reopen closed tab". */
  private forget(targetId: string) {
    const tab = this.tabs.get(targetId);
    if (!tab) return;
    const index = this.order.indexOf(targetId);
    if (tab.url && tab.url !== "about:blank") {
      this.closedTabs.push({ url: tab.url, title: tab.title, index: Math.max(0, index), ...(control.isHidden(this.id, targetId) ? { hidden: true } : {}) });
      if (this.closedTabs.length > 25) this.closedTabs.shift();
    }
    this.tabs.delete(targetId);
    this.gone.add(targetId);
    this.order = this.order.filter(id => id !== targetId);
    const was = control.isHidden(this.id, targetId);
    control.forget(this.id, targetId);
    this.unsure.delete(targetId);
    this.apart.delete(targetId);
    this.byAgents.delete(targetId);
    this.label.gone(targetId);
    if (was) this.onHidden?.();
    this.onTabs?.();
    if (this.activeTarget === targetId) this.activeTarget = this.order[Math.min(Math.max(0, index), this.order.length - 1)] ?? null;
  }

  /** Move a tab to another place in the strip. */
  moveTab(targetId: string, index: number) {
    if (!this.tabs.has(targetId)) throw new Error(`no tab ${targetId} in this window`);
    this.listTabs();
    this.order = this.order.filter(id => id !== targetId);
    this.order.splice(Math.max(0, Math.min(this.order.length, Math.trunc(Number(index) || 0))), 0, targetId);
  }

  /** Open the most recently closed tab again, at its old place. */
  async restoreTab(): Promise<string | null> {
    const last = this.closedTabs.pop();
    if (!last) return null;
    const id = await this.newTab(last.url, { hidden: last.hidden });
    this.moveTab(id, last.index);
    return id;
  }

  /** Make every page the size the live view shows (CSS px at the view's pixel ratio), or the window's own again. */
  async setFit(fit: { width: number; height: number; dpr: number } | null) {
    // A window on the user's screen has the size the user gave it: never another one from the mirror.
    if (!this.options.headless) fit = null;
    if (!fit && !this.fit) return;
    this.fit = fit ? { width: clampInt(fit.width, 200, 7680), height: clampInt(fit.height, 150, 4320), dpr: Math.min(3, Math.max(1, Number(fit.dpr) || 1)) } : null;
    await Promise.all(this.pageSessions().map(s => this.fitSession(s)));
  }

  private async fitSession(sessionId: string) {
    const f = this.fit;
    if (!f) { await this.cdp.send("Emulation.clearDeviceMetricsOverride", {}, sessionId, 5000).catch(() => undefined); return; }
    await this.cdp.send("Emulation.setDeviceMetricsOverride", { width: f.width, height: f.height, deviceScaleFactor: f.dpr, mobile: false,
      screenWidth: Math.max(1920, f.width), screenHeight: Math.max(1080, f.height) }, sessionId, 5000).catch(() => undefined);
  }

  sessionOf(targetId?: string | null): { targetId: string; sessionId: string } {
    const id = targetId ?? this.activeTarget ?? [...this.tabs.keys()][0];
    const tab = id ? this.tabs.get(id) : undefined;
    if (!id || !tab) throw new Error(targetId ? `no tab ${targetId} in this window` : "this window has no tab");
    if (!tab.sessionId) throw new Error(`tab ${id} is not attached yet`);
    return { targetId: id, sessionId: tab.sessionId };
  }

  async newTab(url = "about:blank", opts: { index?: number; hidden?: boolean; /** The user's tab stays in front. */ background?: boolean;
    /** In one more window of the user's. */ window?: boolean;
    /** In a window of its own, in sight, without taking the focus. */ apart?: { left: number; top: number; width: number; height: number } } = {}): Promise<string> {
    this.creating++;
    let targetId: string;
    try { ({ targetId } = await this.cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", ...(opts.apart ? { newWindow: true, background: true, ...opts.apart } : opts.window ? { newWindow: true } : opts.background ? { background: true } : {}) })); }
    finally { setTimeout(() => { this.creating--; }, 200); }
    // This one is known: from no page.
    this.unsure.delete(targetId);
    const mine = () => { if (this.tabs.has(targetId)) this.hide(targetId, !!opts.hidden); };
    mine();
    if (opts.index !== undefined) { this.listTabs(); if (this.tabs.has(targetId)) this.moveTab(targetId, opts.index); }
    const until = Date.now() + 10_000;
    while (!this.tabs.get(targetId)?.sessionId && Date.now() < until && !this.cdp.closed) await new Promise(r => setTimeout(r, 20));
    this.unsure.delete(targetId);
    mine();
    if (opts.apart) this.apart.add(targetId);
    if (!opts.background && !opts.apart) this.activeTarget = targetId;
    if (url !== "about:blank") await this.cdp.send("Page.navigate", { url }, this.tabs.get(targetId)?.sessionId);
    return targetId;
  }

  /** Every page with what it was before in its tab, by the browser's windows. */
  async pages(): Promise<Array<{ window: number; url: string; active: boolean; history: string[] }>> {
    return Promise.all(this.listTabs().map(async t => {
      const [at, h] = await Promise.all([this.cdp.send("Browser.getWindowForTarget", { targetId: t.targetId }, undefined, 3000).catch(() => null), this.cdp.send("Page.getNavigationHistory", {}, this.tabs.get(t.targetId)?.sessionId, 3000).catch(() => null)]);
      return { window: at?.windowId ?? 0, url: h?.entries?.[h.currentIndex]?.url ?? t.url, active: t.active, history: (h?.entries ?? []).map((e: any) => String(e.url)) };
    }));
  }

  async activate(targetId: string) {
    if (!this.tabs.has(targetId)) throw new Error(`no tab ${targetId} in this window`);
    await this.cdp.send("Target.activateTarget", { targetId });
    this.activeTarget = targetId;
    this.used(targetId);
    // A headless window has no real focus: bring the page to the front so it renders and its screencast runs.
    const sessionId = this.tabs.get(targetId)?.sessionId;
    if (sessionId) await this.cdp.send("Page.bringToFront", {}, sessionId, 5000).catch(() => undefined);
  }

  /** Tabs an agent or a job opened. */
  readonly byAgents = new Set<string>();
  /** The user looks at this tab now: the most recent ones are the first to be used again. */
  used(tab: string) { const t = this.tabs.get(tab); if (t) t.usedAt = Date.now(); }
  /** Tabs of jobs in windows of their own: in sight too, but not what the user works in. */
  private readonly apart = new Set<string>();
  /** Where a window for a job goes when nobody says it: on another screen, else beside the user's. */
  async roomApart(): Promise<{ left: number; top: number; width: number; height: number }> {
    const { targetId, sessionId } = this.sessionOf(), { bounds: b } = await this.cdp.send("Browser.getWindowForTarget", { targetId }, undefined, 5000);
    const { screenInfos: screens } = await this.cdp.send<{ screenInfos: any[] }>("Emulation.getScreenInfos", {}, sessionId, 5000).catch(() => ({ screenInfos: [] }));
    const on = (s: any) => b.left + b.width / 2 >= s.left && b.left + b.width / 2 < s.left + s.width && b.top + b.height / 2 >= s.top && b.top + b.height / 2 < s.top + s.height;
    const mine = screens.find(on) ?? screens[0], other = screens.find(s => s !== mine), at = other ?? mine;
    if (!at) return { left: 60, top: 60, width: 1100, height: 800 };
    const width = Math.min(1280, Math.round(at.availWidth * .9)), height = Math.min(960, Math.round(at.availHeight * .9));
    const left = other ? at.availLeft + (at.availWidth - width) / 2 : b.left + b.width / 2 < at.availLeft + at.availWidth / 2 ? at.availLeft + at.availWidth - width : at.availLeft;
    return { left: Math.round(left), top: Math.round(at.availTop + (at.availHeight - height) / 2), width, height };
  }

  /** The tab the user sees in the window (they switch tabs there, and the browser does not tell us). */
  async visibleTab(): Promise<string | null> {
    const seen = this.tabs.size < 2 ? [] : await Promise.all([...this.tabs].map(async ([id, t]) => t.sessionId
      && (await this.cdp.send("Runtime.evaluate", { expression: "document.visibilityState === 'visible'", returnByValue: true }, t.sessionId, 2000).catch(() => null))?.result?.value === true ? id : null));
    return this.activeTarget = seen.find(id => id && !this.apart.has(id)) ?? this.activeTarget;
  }

  /** Bring the user's window to the front, at `tab` or the tab it shows. */
  async front(tab?: string) {
    const targetId = tab ?? await this.visibleTab();
    if (!targetId) throw new Error("this window has no tab");
    const { windowId, bounds } = await this.cdp.send("Browser.getWindowForTarget", { targetId }, undefined, 5000).catch(() => ({}) as any);
    if (bounds?.windowState === "minimized") await this.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } }, undefined, 5000).catch(() => undefined);
    await this.activate(targetId);
  }

  async closeTab(targetId: string) {
    if (!this.tabs.has(targetId)) throw new Error(`no tab ${targetId} in this window`);
    await this.cdp.send("Target.closeTarget", { targetId });
    this.forget(targetId);
  }

  /** Agent downloads land in this window's folder (so they can be handed over as blobs); otherwise the user's own. */
  async agentDownloads(on: boolean) {
    const folder = this.downloadFolder;
    // A window shown only inside PKM has no download folder of its own: its files are kept here, and the view saves them.
    on ||= !!this.options.headless || this.catching.size > 0;
    if (on) fs.mkdirSync(folder, { recursive: true });
    await this.cdp.send("Browser.setDownloadBehavior", on ? { behavior: "allowAndName", downloadPath: folder, eventsEnabled: true } : { behavior: "default", eventsEnabled: true }).catch(() => undefined);
  }

  async cookies(): Promise<Cookie[]> {
    const { cookies } = await this.cdp.send<{ cookies: any[] }>("Storage.getCookies", {});
    return cookies.map(fromCdp);
  }

  async setCookies(list: Cookie[]) {
    for (let i = 0; i < list.length; i += 500) await this.cdp.send("Storage.setCookies", { cookies: list.slice(i, i + 500).map(toCdp) });
  }

  async clearCookies() { await this.cdp.send("Storage.clearCookies", {}); }

  async deleteCookie(c: { name: string; domain: string; path?: string }) {
    const session = this.pageSessions()[0];
    if (!session) throw new Error("this window has no page");
    await this.cdp.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path ?? "/" }, session);
  }

  async kill() {
    try { await this.ctx.call("pkm.process", "kill", { process: this.process, signal: "KILL" }, { deadlineMs: 5000 }); } catch { /* gone */ }
    this.cdp.close(new Error("the window was closed"));
    await this.finish("cancelled");
  }

  async close() {
    try { await this.cdp.send("Browser.close", {}, undefined, 5000); } catch { /* exiting */ }
    const exited = await this.ctx.call("pkm.process", "wait", { process: this.process }, { deadlineMs: 8000 }).then(() => true, () => false);
    if (!exited) await this.kill();
    else { this.cdp.close(new Error("the window was closed")); await this.finish("succeeded"); }
  }

  /** Once, whoever notices first; everybody waits until the closed handlers ran. */
  private finishing: Promise<void> | null = null;
  private finish(state: "succeeded" | "cancelled") { return this.finishing ??= this.end(state); }

  private async end(state: "succeeded" | "cancelled") {
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.holdTimer) clearInterval(this.holdTimer);
    for (const timer of this.syncTimers) clearTimeout(timer);
    this.label.stop();
    control.forget(this.id);
    await this.bridge?.close().catch(() => undefined);
    if (this.execution) await this.ctx.executions.update(this.execution.id, this.execution.epoch, { state, result: { closed: true } }).catch(() => undefined);
    this.activity?.flush();
    for (const fn of this.closedHandlers) { try { fn(); } catch { /* the handler's problem */ } }
  }
}

const clampInt = (n: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(n) || lo)));
