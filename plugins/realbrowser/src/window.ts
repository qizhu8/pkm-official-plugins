/**
 * One running browser window of an identity: the browser process (started through `pkm.process`, unconfined, in a
 * kernel execution so it outlives idle periods), its CDP connection, every tab, frame and worker it attaches to, and
 * the emulation applied to each of them before they run a line of script.
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Cdp, type CdpEvent } from "./cdp.js";
import { fromCdp, toCdp, type Cookie } from "./cookies.js";
import { targetCommands } from "./emulation.js";
import { launchArgs, launchEnv, mergePrefs, preferencesFile, preferencesPatch, type LaunchOptions } from "./flags.js";
import type { Identity } from "./model.js";
import { micChunks, micShim } from "./mic.js";
import type { Bridge } from "./proxy.js";

/** Created outside any request: output pumps must not inherit (and die with) the deadline of the launching call. */
const detached = new AsyncResource("pkm.realbrowser.pump");
const LEASE_MS = 60_000;
const STDERR_LINES = 40;

export interface TabInfo { targetId: string; url: string; title: string; active: boolean; attached: boolean }

interface Attached { sessionId: string; targetId: string; type: string; parent?: string }

/** The overlay shown in every page while an agent may drive the window (and while it records audio). */
export function indicatorScript(state: { agent: boolean; recording: boolean; label: string }): string {
  return `(() => {
  const id = "pkm-realbrowser-indicator";
  const state = ${JSON.stringify(state)};
  const paint = () => {
    let host = document.getElementById(id);
    if (!state.agent && !state.recording) { host?.remove(); return; }
    if (!document.documentElement) return;
    if (!host) {
      host = document.createElement("pkm-indicator");
      host.id = id;
      document.documentElement.appendChild(host);
    }
    host.setAttribute("style", "all: initial; position: fixed; z-index: 2147483647; top: 6px; right: 6px; pointer-events: none; font: 12px system-ui, sans-serif; padding: 3px 8px; border-radius: 10px; background: rgba(180, 30, 30, .88); color: white; box-shadow: 0 1px 4px rgba(0,0,0,.4);");
    host.title = state.label;
    host.setAttribute("aria-label", state.label);
    host.textContent = (state.agent ? "🤖 " : "") + (state.recording ? "🔴 " : "") + state.label;
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint, { once: true }); else paint();
})();`;
}

export class BrowserWindow {
  readonly id = randomUUID();
  readonly startedAt = Date.now();
  readonly attached = new Map<string, Attached>();
  readonly tabs = new Map<string, { url: string; title: string; sessionId?: string; openerId?: string }>();
  stderr: string[] = [];
  engineUserAgent = "";
  muted: boolean;
  activeTarget: string | null = null;
  indicator = { agent: false, recording: false, label: "" };
  /** Where the agent microphone lives in each frame (windows with agent audio only). */
  readonly micKey = `__pkm_mic_${randomUUID().replace(/-/g, "")}`;
  private indicatorScripts = new Map<string, string>();
  private heartbeat: NodeJS.Timeout | null = null;
  private closedHandlers: Array<() => void> = [];
  closed = false;
  /** Agent downloads go here while an agent grant is active (`allowAndName`); otherwise the browser's normal folder. */
  downloads = new Map<string, { guid: string; url: string; suggestedFilename: string; state: string; path?: string; receivedBytes?: number; totalBytes?: number }>();

  private constructor(readonly ctx: PluginContext, public identity: Identity, readonly process: string, readonly cdp: Cdp,
    readonly execution: { id: string; epoch: number } | null, readonly options: LaunchOptions, readonly bridge: Bridge | null,
    readonly dir: string) {
    this.muted = !!(options.mute ?? identity.audio.mute);
  }

  static async launch(ctx: PluginContext, identity: Identity, executable: string, profileDir: string, options: LaunchOptions, bridge: Bridge | null): Promise<BrowserWindow> {
    // Preferences first: Chromium reads them at start.
    const prefsFile = preferencesFile(profileDir);
    let prefs: unknown = {};
    try { prefs = JSON.parse(fs.readFileSync(prefsFile, "utf8")); } catch { /* new profile */ }
    fs.mkdirSync(path.dirname(prefsFile), { recursive: true });
    fs.writeFileSync(prefsFile, JSON.stringify(mergePrefs(prefs, preferencesPatch(identity))));
    const args = launchArgs(identity, profileDir, { ...options, bridgePort: bridge?.port, startUrl: "about:blank" });
    const created = await ctx.executions.create({ kind: "realbrowser-window", input: { identity: identity.id, headless: !!options.headless }, start: true, leaseMs: LEASE_MS });
    const execution = { id: created.execution.id, epoch: created.lease!.epoch };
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
    const cdp = new Cdp(text => ctx.call("pkm.process", "write", { process: info.process, text }, { deadlineMs: 30_000 }));
    const dir = path.join(ctx.dataDir, "windows", identity.id);
    fs.mkdirSync(dir, { recursive: true });
    const w = new BrowserWindow(ctx, identity, info.process, cdp, execution, options, bridge, dir);
    detached.runInAsyncScope(() => w.pump());
    try {
      const version = await cdp.send<{ userAgent: string }>("Browser.getVersion", {}, undefined, 30_000);
      w.engineUserAgent = version.userAgent.replace("HeadlessChrome/", "Chrome/");
      cdp.on(e => w.onEvent(e));
      await cdp.send("Target.setDiscoverTargets", { discover: true, filter: [{ type: "page" }] });
      await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
        filter: [{ type: "page" }, { type: "service_worker" }, { type: "shared_worker" }, { exclude: true }] });
      await cdp.send("Browser.setDownloadBehavior", { behavior: "default", eventsEnabled: true }).catch(() => undefined);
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
    return w;
  }

  private pump() {
    const read = (stream: "stdout" | "stderr") => (async () => {
      for (let failures = 0; failures < 3;) {
        try {
          const chunks = this.ctx.callStream<{ eof?: boolean }>("pkm.process", "output", { process: this.process, stream });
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
        } catch {
          if (this.cdp.closed) return;
          failures++;
          await new Promise(r => setTimeout(r, 200));
        }
      }
    })();
    const errDone = read("stderr");
    void read("stdout").then(async () => {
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

  private onEvent(e: CdpEvent) {
    switch (e.method) {
      case "Target.attachedToTarget": void this.onAttached(e.params, e.sessionId); break;
      case "Target.detachedFromTarget": this.attached.delete(e.params.sessionId); for (const t of this.tabs.values()) if (t.sessionId === e.params.sessionId) delete t.sessionId; break;
      case "Target.targetCreated": case "Target.targetInfoChanged": {
        const t = e.params.targetInfo;
        if (t.type !== "page") break;
        const known = this.tabs.get(t.targetId);
        this.tabs.set(t.targetId, { ...known, url: t.url, title: t.title, ...(t.openerId ? { openerId: t.openerId } : {}) });
        break;
      }
      case "Target.targetDestroyed": this.tabs.delete(e.params.targetId); if (this.activeTarget === e.params.targetId) this.activeTarget = [...this.tabs.keys()].at(-1) ?? null; break;
      case "Browser.downloadWillBegin": this.downloads.set(e.params.guid, { guid: e.params.guid, url: e.params.url, suggestedFilename: e.params.suggestedFilename, state: "inProgress" }); break;
      case "Browser.downloadProgress": {
        const d = this.downloads.get(e.params.guid);
        if (d) Object.assign(d, { state: e.params.state, receivedBytes: e.params.receivedBytes, totalBytes: e.params.totalBytes, ...(e.params.filePath ? { path: e.params.filePath } : {}) });
        break;
      }
    }
  }

  /** Emulate before the target runs anything, then let it go. Frames and workers of pages are attached too. */
  private async onAttached(p: any, parent?: string) {
    const { sessionId, targetInfo, waitingForDebugger } = p;
    const type: string = targetInfo.type;
    this.attached.set(sessionId, { sessionId, targetId: targetInfo.targetId, type, parent });
    const send = (method: string, params: Record<string, unknown> = {}) => this.cdp.send(method, params, sessionId, 10_000).catch(() => undefined);
    try {
      if (type === "page") {
        const tab = this.tabs.get(targetInfo.targetId) ?? { url: targetInfo.url, title: targetInfo.title };
        this.tabs.set(targetInfo.targetId, { ...tab, sessionId });
        this.activeTarget ??= targetInfo.targetId;
        await Promise.all([send("Page.enable"), send("Network.enable"), send("Runtime.enable")]);
        await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      } else if (type === "iframe") {
        await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      }
      const kind = type === "page" ? "page" : type === "iframe" ? "iframe" : "worker";
      await Promise.all(targetCommands(this.identity.emulation, this.engineUserAgent, kind).map(([m, params]) => send(m, params)));
      if ((type === "page" || type === "iframe") && this.options.tabCapture) {
        const source = `(${micShim.toString()})(${JSON.stringify(this.micKey)})`;
        await send("Page.addScriptToEvaluateOnNewDocument", { source, runImmediately: true });
        await send("Runtime.evaluate", { expression: source });
      }
      if (type === "page" || type === "iframe") await this.paintIndicator(sessionId);
      if (type === "page" && this.muted) await this.muteSession(sessionId, true);
    } finally {
      if (waitingForDebugger) await send("Runtime.runIfWaitingForDebugger");
    }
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
  frameSessions(): string[] { return [...this.attached.values()].filter(a => a.type === "page" || a.type === "iframe").map(a => a.sessionId); }

  async setIndicator(next: Partial<BrowserWindow["indicator"]>) {
    Object.assign(this.indicator, next);
    await Promise.all(this.frameSessions().map(s => this.paintIndicator(s)));
  }

  private async paintIndicator(sessionId: string) {
    const script = indicatorScript(this.indicator);
    const old = this.indicatorScripts.get(sessionId);
    if (old) await this.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }, sessionId, 5000).catch(() => undefined);
    this.indicatorScripts.delete(sessionId);
    if (this.indicator.agent || this.indicator.recording) {
      const r = await this.cdp.send<{ identifier: string }>("Page.addScriptToEvaluateOnNewDocument", { source: script }, sessionId, 5000).catch(() => null);
      if (r) this.indicatorScripts.set(sessionId, r.identifier);
    }
    await this.cdp.send("Runtime.evaluate", { expression: script }, sessionId, 5000).catch(() => undefined);
  }

  /** Mute: every media element and audio context of every page (and new ones) stays silent. */
  async setMute(on: boolean) {
    this.muted = on;
    await Promise.all(this.pageSessions().map(s => this.muteSession(s, on)));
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
    this.identity = identity;
    await Promise.all([...this.attached.values()].map(a => Promise.all(targetCommands(identity.emulation, this.engineUserAgent,
      a.type === "page" ? "page" : a.type === "iframe" ? "iframe" : "worker").map(([m, p]) => this.cdp.send(m, p, a.sessionId, 5000).catch(() => undefined)))));
  }

  listTabs(): TabInfo[] {
    return [...this.tabs.entries()].map(([targetId, t]) => ({ targetId, url: t.url, title: t.title, active: targetId === this.activeTarget, attached: !!t.sessionId }));
  }

  sessionOf(targetId?: string | null): { targetId: string; sessionId: string } {
    const id = targetId ?? this.activeTarget ?? [...this.tabs.keys()][0];
    const tab = id ? this.tabs.get(id) : undefined;
    if (!id || !tab) throw new Error(targetId ? `no tab ${targetId} in this window` : "this window has no tab");
    if (!tab.sessionId) throw new Error(`tab ${id} is not attached yet`);
    return { targetId: id, sessionId: tab.sessionId };
  }

  async newTab(url = "about:blank"): Promise<string> {
    const { targetId } = await this.cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    const until = Date.now() + 10_000;
    while (!this.tabs.get(targetId)?.sessionId && Date.now() < until && !this.cdp.closed) await new Promise(r => setTimeout(r, 20));
    this.activeTarget = targetId;
    if (url !== "about:blank") await this.cdp.send("Page.navigate", { url }, this.tabs.get(targetId)?.sessionId);
    return targetId;
  }

  async activate(targetId: string) {
    if (!this.tabs.has(targetId)) throw new Error(`no tab ${targetId} in this window`);
    await this.cdp.send("Target.activateTarget", { targetId });
    this.activeTarget = targetId;
  }

  async closeTab(targetId: string) {
    if (!this.tabs.has(targetId)) throw new Error(`no tab ${targetId} in this window`);
    await this.cdp.send("Target.closeTarget", { targetId });
    this.tabs.delete(targetId);
    if (this.activeTarget === targetId) this.activeTarget = [...this.tabs.keys()].at(-1) ?? null;
  }

  /** Agent downloads land in this window's folder (so they can be handed over as blobs); otherwise the user's own. */
  async agentDownloads(on: boolean) {
    const folder = path.join(this.dir, "downloads");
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

  private async finish(state: "succeeded" | "cancelled") {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    await this.bridge?.close().catch(() => undefined);
    if (this.execution) await this.ctx.executions.update(this.execution.id, this.execution.epoch, { state, result: { closed: true } }).catch(() => undefined);
    for (const fn of this.closedHandlers) { try { fn(); } catch { /* the handler's problem */ } }
  }
}
