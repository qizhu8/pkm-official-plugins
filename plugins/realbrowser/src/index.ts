import { definePlugin, type AuthorizeResult, type BlobRef, type CallInfo, type PluginContext } from "@pkm/sdk";
import { checkParams, toPixels, type ComputerAction, type DescribeResult } from "@pkm/sdk/contracts/computer";
import { AsyncResource } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AccessError, Audit, Grants, redact, type GrantKind } from "./agent.js";
import { Capture, deleteRecording, listRecordings, parseWav, recordingFile, type RecordingMeta } from "./audio.js";
import { forHost, parseCookies, toJson, toNetscape, type Cookie } from "./cookies.js";
import { COUNTRIES, flag } from "./countries.js";
import { withDeadline } from "./deadline.js";
import { Driver, refSelector } from "./driver.js";
import { consistency, presetFor } from "./emulation.js";
import * as engine from "./engine.js";
import { spawnSync } from "node:child_process";
import { checkExtraArgs, hasDisplay, linuxSecretService } from "./flags.js";
import { IdentityStore, dirSize } from "./identities.js";
import { isEnter, navigable } from "./keys.js";
import type { Identity } from "./model.js";
import type { Classification } from "./page.js";
import { checkExit, parseProxyUrl, proxyLabel, startBridge } from "./proxy.js";
import { parseSite, SiteApprovals, siteOf } from "./sites.js";
import { inputCommands, LiveView } from "./live.js";
import { BrowserWindow } from "./window.js";
import { browserSetup, engineChoice } from "./setup.js";

interface Settings { engineMirror: string; ipEcho: string; recordingRetentionDays: number; confirm: string[]; takeover: string[]; maxGrantMinutes: number }

const fail = (message: string, code?: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), code ? { code } : {}, extra);
const actorOf = (call: CallInfo) => call.actor ?? (call.caller ? `plugin:${call.caller}` : "user:local");
const isUser = (call: CallInfo) => call.caller === null && actorOf(call).startsWith("user:");
const userOnly = (call: CallInfo, what: string) => { if (!isUser(call)) throw fail(`${what} is for the user only (from the Browser view)`, "USER_ONLY"); };

let store: IdentityStore;
let audit: Audit;
const grants = new Grants();
const siteApprovals = new SiteApprovals();
const windows = new Map<string, BrowserWindow>();
const starting = new Map<string, Promise<BrowserWindow>>();
/** Tabs the user has (login, MFA, captcha, payment, or an agent's handoff): agents wait until the user resumes. */
const handoffs = new Map<string, { kind: string; reason: string; url: string; at: number }>();
const captures = new Map<string, { capture: Capture; windowId: string }>();
const drivers = new Map<string, Driver>();
let sweeper: NodeJS.Timeout | null = null;
/** Outside any request: the proxy bridge's connections must not inherit the deadline of the call that launched it. */
const detached = new AsyncResource("pkm.realbrowser.bridge");

async function settingsOf(ctx: PluginContext): Promise<Settings> {
  const defaults = Object.fromEntries((ctx.manifest.contributes?.settings ?? []).map(s => [s.key, s.default])) as unknown as Settings;
  try {
    const { values } = await ctx.call<{ values: Partial<Settings> }>("pkm.settings", "values", { plugin: ctx.id }, { deadlineMs: 5000 });
    return { ...defaults, ...values };
  } catch { return defaults; }
}

const secretKey = (id: string) => `proxy.${id}`;
const getPassword = (ctx: PluginContext, id: string) => ctx.call<{ value: string | null }>("pkm.secrets", "get", { key: secretKey(id) })
  .then(r => (typeof r?.value === "string" ? r.value : undefined), () => undefined);
const recordingsDir = (ctx: PluginContext) => path.join(ctx.dataDir, "recordings");


function windowOf(id: unknown): BrowserWindow {
  const w = typeof id === "string" ? windows.get(id) : undefined;
  if (!w || !w.alive) throw fail(`no open window ${String(id)}`, "NO_WINDOW");
  return w;
}

function windowSummary(w: BrowserWindow, full: boolean) {
  const cover = grants.covers(w.identity.id, w.id);
  return { windowId: w.id, identityId: w.identity.id, identity: w.identity.name, startedAt: w.startedAt, headless: !!w.options.headless, muted: w.muted,
    agentAudio: !!w.options.tabCapture, agentMic: !!w.options.fakeMicFile, agent: cover, recording: [...captures.values()].some(c => c.windowId === w.id),
    ...(full ? { tabs: w.listTabs().map(t => ({ ...t, handoff: handoffs.get(`${w.id}:${t.targetId}`) ?? null })) } : { tabs: w.listTabs().length }) };
}

function identitySummary(i: Identity) {
  const w = [...windows.values()].find(x => x.identity.id === i.id && x.alive);
  return { ...i, flag: flag(i.emulation.country), proxyLabel: i.proxy ? proxyLabel(i.proxy) : null, windowId: w?.id ?? null, agentSites: siteApprovals.list(i.id),
    checks: consistency(i.emulation, { exitCountry: i.lastCheck?.ok ? i.lastCheck.country : null, proxy: !!i.proxy }) };
}

async function refreshIndicators() {
  for (const w of windows.values()) {
    if (!w.alive) continue;
    const cover = grants.covers(w.identity.id, w.id);
    const recording = [...captures.values()].some(c => c.windowId === w.id);
    if (cover.agent !== w.indicator.agent || recording !== w.indicator.recording) {
      await w.setIndicator({ agent: cover.agent, recording, label: recording ? "PKM agent is recording this tab" : "A PKM agent may control this window" }).catch(() => undefined);
      await w.agentDownloads(cover.agent).catch(() => undefined);
    }
  }
}

function executable(ctx: PluginContext, identity: Identity): string {
  if (identity.engine === "system") {
    const choice = identity.systemBrowser || engine.systemBrowsers()[0]?.path;
    if (!choice || !fs.existsSync(choice)) throw fail("no installed Chrome, Edge or Chromium was found; choose the bundled engine", "NO_SYSTEM_BROWSER");
    return choice;
  }
  const s = engine.status(ctx.dataDir);
  if (!s.installed) throw fail(`the browser engine is not installed; download it first (${s.downloadBytes} bytes)`, "ENGINE_MISSING", { bytes: s.downloadBytes });
  return s.executable!;
}

interface LaunchRequest { identity: string; headless?: boolean; url?: string; agentAudio?: boolean; extraArgs?: unknown; windowSize?: { width: number; height: number } }

async function launch(ctx: PluginContext, p: LaunchRequest, by: string): Promise<BrowserWindow> {
  const identity = store.get(p.identity);
  if (p.url !== undefined && !navigable(p.url)) throw fail("url must be http(s) or about:blank");
  const running = [...windows.values()].find(w => w.identity.id === identity.id && w.alive);
  if (running) return running;
  const pending = starting.get(identity.id);
  if (pending) return pending;
  if (!p.headless && !hasDisplay()) {
    const peers = await portalPeers(ctx);
    throw fail("this PKM runs on a machine without a desktop (for example over Remote-SSH), so it cannot show a browser window here; open it inside PKM instead (headless, shown in the Browser view's live view). "
      + (peers.length ? `Open it on your own computer through Portal: ${peers.map(x => x.alias).join(", ")}.` : "Connect your own computer's PKM through Portal (Tools › Portal Connections) to open windows there."),
    "NO_DISPLAY", { portal: { peers } });
  }
  const exe = executable(ctx, identity);
  const extraArgs = checkExtraArgs(p.extraArgs);
  const started = (async () => {
    // The password is read once per window (a changed password applies to the next window).
    const password = identity.proxy ? await getPassword(ctx, identity.id) : undefined;
    const bridge = identity.proxy ? await detached.runInAsyncScope(() => startBridge(identity.proxy!, async () => password, m => ctx.log.warn(m))) : null;
    const micFile = p.agentAudio ? path.join(ctx.dataDir, "windows", identity.id, "mic.wav") : undefined;
    if (micFile) {
      fs.mkdirSync(path.dirname(micFile), { recursive: true });
      // Silence until an agent injects something: 0.1 s at 48 kHz.
      const { toneWav } = await import("./audio.js");
      fs.writeFileSync(micFile, toneWav(0, 0.1));
    }
    try {
      const w = await BrowserWindow.launch(ctx, identity, exe, store.profileDir(identity.id), {
        headless: !!p.headless, passwordStore: passwordStore(!!p.headless), tabCapture: !!p.agentAudio, fakeMicFile: micFile ? `${micFile}%noloop` : undefined, extraArgs, windowSize: p.windowSize,
      }, bridge);
      windows.set(w.id, w);
      w.onClosed(() => onWindowClosed(ctx, w));
      audit.append({ actor: by, op: "window.open", identity: identity.id, window: w.id, outcome: "done", detail: { headless: !!p.headless, agentAudio: !!p.agentAudio } });
      await ctx.publish("realbrowser.window.opened", { windowId: w.id, identityId: identity.id, by }, { durable: false }).catch(() => undefined);
      await refreshIndicators();
      if (p.url && p.url !== "about:blank") await new Driver(w.cdp, w.sessionOf().sessionId).navigate(p.url).catch(error => ctx.log.warn(`first page: ${(error as Error).message}`));
      return w;
    } catch (error) {
      await bridge?.close();
      throw error;
    }
  })();
  starting.set(identity.id, started);
  try { return await started; } finally { starting.delete(identity.id); }
}

function onWindowClosed(ctx: PluginContext, w: BrowserWindow) {
  windows.delete(w.id);
  for (const key of [...handoffs.keys()]) if (key.startsWith(`${w.id}:`)) handoffs.delete(key);
  for (const key of [...drivers.keys()]) if (key.startsWith(`${w.id}:`)) drivers.delete(key);
  for (const [id, c] of captures) if (c.windowId === w.id) { captures.delete(id); void c.capture.stop().catch(() => undefined); }
  grants.revoke({ windowId: w.id });
  audit.append({ actor: "system", op: "window.closed", identity: w.identity.id, window: w.id, outcome: "done" });
  void ctx.publish("realbrowser.window.closed", { windowId: w.id, identityId: w.identity.id }, { durable: false }).catch(() => undefined);
  let identity: Identity | null = null;
  try { identity = store.get(w.identity.id); } catch { /* deleted meanwhile */ }
  if (identity?.burn) {
    // Burn after use: the profile, the identity and its proxy secret are gone with the window.
    try { store.delete(identity.id); } catch { /* already gone */ }
    void ctx.call("pkm.secrets", "delete", { key: secretKey(identity.id) }).catch(() => undefined);
    grants.revoke({ identityId: identity.id });
    audit.append({ actor: "system", op: "identity.burned", identity: identity.id, outcome: "done" });
  }
}

let secretService: boolean | null = null;
/** Linux without a Secret Service (servers, minimal desktops) and headless windows: Chromium's basic cookie store. */
function passwordStore(headless: boolean): "basic" | undefined {
  if (process.platform !== "linux") return undefined;
  if (headless) return "basic";
  secretService ??= linuxSecretService((cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 2000 });
    return r.status === 0 ? r.stdout : null;
  });
  return secretService ? undefined : "basic";
}

/** A short-lived headless instance of a closed identity, for cookie import/export (cookie stores are encrypted). */
async function withIdentity<T>(ctx: PluginContext, id: string, fn: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const running = [...windows.values()].find(w => w.identity.id === id && w.alive);
  if (running) return fn(running);
  const identity = store.get(id);
  const w = await BrowserWindow.launch(ctx, { ...identity, proxy: null }, executable(ctx, identity), store.profileDir(id), { headless: true, passwordStore: passwordStore(true) }, null);
  try { return await fn(w); } finally { await w.close(); }
}

async function portalPeers(ctx: PluginContext): Promise<Array<{ node: string; alias: string; os?: string }>> {
  try {
    const r = await ctx.call<{ nodes?: any[]; members?: any[] }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 });
    return (r.nodes ?? r.members ?? []).filter(n => n.online !== false && n.self !== true && /windows|mac|darwin/i.test(String(n.os ?? n.platform ?? "")))
      .map(n => ({ node: String(n.hostId ?? n.id ?? n.node), alias: String(n.alias ?? n.name ?? n.hostId), os: n.os ?? n.platform }));
  } catch { return []; }
}

// ---- agents ---------------------------------------------------------------------------------------------------------

function need(w: BrowserWindow, kind: GrantKind) {
  if (!grants.find(w.identity.id, w.id, kind)) {
    void w.ctx.publish("realbrowser.access.requested", { windowId: w.id, identityId: w.identity.id, kind }, { durable: false }).catch(() => undefined);
    throw new AccessError(`the user has not let agents ${kind === "control" ? "use" : kind === "audio" ? "use the audio of" : "see the cookies of"} this window; `
      + `ask them to grant ${kind} access in PKM › Tools › Browser › My browser (identity "${w.identity.name}")`, { identityId: w.identity.id, windowId: w.id, kind });
  }
}

function driverOf(w: BrowserWindow, targetId?: string) {
  const { targetId: id, sessionId } = w.sessionOf(targetId);
  const key = `${w.id}:${id}`;
  let d = drivers.get(key);
  if (!d || d.sessionId !== sessionId) { d = new Driver(w.cdp, sessionId); drivers.set(key, d); }
  return { driver: d, targetId: id, key };
}

const text = (value: unknown, extra: Array<Record<string, unknown>> = []) => ({ content: [{ type: "text", text: JSON.stringify(value) }, ...extra] });

async function enterHandoff(ctx: PluginContext, w: BrowserWindow, key: string, kind: string, reason: string, d: Driver) {
  const info = await d.info().catch(() => ({ url: "", title: "" }));
  const h = { kind, reason, url: info.url, at: Date.now() };
  handoffs.set(key, h);
  await ctx.publish("realbrowser.handoff", { windowId: w.id, tab: key.split(":")[1], ...h }, { durable: false }).catch(() => undefined);
  return h;
}

type AgentAction = { type: string; [k: string]: any };

async function targetPoint(d: Driver, a: AgentAction): Promise<{ x: number; y: number; selector?: string }> {
  const selector = a.ref !== undefined ? refSelector(a.ref) : typeof a.selector === "string" ? a.selector : undefined;
  if (selector) { const p = await d.locate(selector); return { x: p.x, y: p.y, selector }; }
  if (typeof a.x === "number" && typeof a.y === "number") return { x: a.x, y: a.y };
  throw fail(`${a.type}: give x and y, a ref from snapshot, or a selector`);
}

const MOD: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 };
const modifiers = (list: unknown) => Array.isArray(list) ? list.reduce((m: number, k) => m | (MOD[String(k).toLowerCase()] ?? 0), 0) : 0;

/**
 * Agent actions on a tab, with the collaboration rules of pkm.browser: nothing runs while the user has the tab
 * (takeover); submit/send/purchase/delete-like actions need the user's confirmation through the kernel decision
 * point (`pkm.authorize`, approval bound to the preview); login/MFA/captcha/payment pages hand the tab to the user.
 */
// ---- new sites ------------------------------------------------------------------------------------------------------

/** Sites an agent may open in this window without asking: any (grant), approved for the identity, or already shown. */
function knownSite(w: BrowserWindow, site: string): boolean {
  if (grants.anySite(w.identity.id, w.id) || siteApprovals.has(w.identity.id, site)) return true;
  return w.listTabs().some(t => siteOf(t.url) === site);
}

/** Ask the decision point whether an agent may open `site` (approval bound to the site, not the path). */
async function authorizeSite(ctx: PluginContext, w: BrowserWindow, call: CallInfo, site: string, url: string, approval?: string) {
  const decision = await ctx.call<AuthorizeResult>("pkm.authorize", "check", {
    action: "realbrowser.navigate", resource: site, readOnly: false, arguments: { site }, ...(approval ? { approval } : {}),
    request: { title: `Open ${site} in "${w.identity.name}"`, detail: { windowId: w.id, identity: w.identity.name, actor: actorOf(call), site, url } },
    details: { windowId: w.id, actor: actorOf(call) },
  });
  if (decision.decision === "allow") siteApprovals.approve(w.identity.id, site);
  audit.append({ actor: actorOf(call), op: "site", identity: w.identity.id, window: w.id, outcome: decision.decision === "allow" ? "approved" : decision.decision === "deny" ? "denied" : "approval-required", detail: { site } });
  return decision;
}

/** The reply when a new site needs the user: what was blocked and the approval to resend with. */
function siteReply(decision: AuthorizeResult, site: string, url: string, results: unknown[]) {
  return { status: decision.decision === "deny" ? "denied" : "approval-required", code: decision.decision === "deny" ? "SITE_DENIED" : "APPROVAL_REQUIRED",
    reason: decision.decision === "deny" ? `the user does not let agents open ${site}` : `opening ${site} needs the user's approval`,
    blocked: { site, url }, ...(decision.reasons?.length ? { reasons: decision.reasons } : {}), ...(decision.approval ? { approvalId: decision.approval.id } : {}),
    hint: decision.decision === "deny" ? "stay on sites the user allowed" : `once the user approved, navigate to ${url} with approval: <approvalId>`, results };
}

/** Pre-check a URL an agent asks for (navigate, new tab, open window). null = go ahead. */
async function siteCheck(ctx: PluginContext, w: BrowserWindow, call: CallInfo, url: string, approval?: string) {
  const site = siteOf(url);
  if (isUser(call) || !site || knownSite(w, site)) return null;
  const decision = await authorizeSite(ctx, w, call, site, url, approval);
  return decision.decision === "allow" ? null : siteReply(decision, site, url, []);
}

/**
 * While an agent's batch runs, main-frame document requests of the tab to unknown sites (links, redirects, forms
 * posting elsewhere) are answered in the browser with 204 No Content (`Fetch`: nothing is sent, the page stays) and reported; new tabs the page opened on
 * unknown sites are closed. The user's own browsing is not gated.
 */
async function armSiteGate(w: BrowserWindow, d: Driver, targetId: string) {
  const blocked: Array<{ site: string; url: string }> = [];
  const before = new Set(w.tabs.keys());
  const off = w.cdp.on(e => {
    if (e.sessionId !== d.sessionId || e.method !== "Fetch.requestPaused") return;
    const { requestId, request, frameId, resourceType } = e.params;
    const site = siteOf(request.url);
    if (resourceType === "Document" && frameId === targetId && site && !knownSite(w, site)) {
      blocked.push({ site, url: request.url });
      // 204 No Content: the navigation is dropped and the page stays where it was (no error page, nothing sent).
      void d.send("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders: [] }, 5000).catch(() => undefined);
    } else void d.send("Fetch.continueRequest", { requestId }, 5000).catch(() => undefined);
  });
  await d.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] });
  return {
    blocked,
    async disarm() {
      off();
      await d.send("Fetch.disable", {}, 5000).catch(() => undefined);
      for (const [id, tab] of w.tabs) {
        const site = siteOf(tab.url);
        if (before.has(id) || tab.openerId !== targetId || !site || knownSite(w, site)) continue;
        blocked.push({ site, url: tab.url });
        await w.closeTab(id).catch(() => undefined);
      }
    },
  };
}

async function act(ctx: PluginContext, w: BrowserWindow, call: CallInfo, p: { tab?: string; actions?: AgentAction[]; approval?: string }) {
  need(w, "control");
  if (isUser(call) || !Array.isArray(p.actions)) return runActions(ctx, w, call, p);
  for (const a of p.actions) {
    if (a?.type !== "navigate" || typeof a.url !== "string" || !navigable(a.url)) continue;
    const ask = await siteCheck(ctx, w, call, a.url, p.approval);
    if (ask) return { ...ask, results: p.actions.map((x, index) => ({ index, type: String(x?.type), status: "skipped" })) };
  }
  const { driver: d, targetId } = driverOf(w, p.tab);
  const gate = await armSiteGate(w, d, targetId);
  let r: any;
  try { r = await runActions(ctx, w, call, p); } finally { await gate.disarm(); }
  const first = gate.blocked[0];
  if (!first) return r;
  const decision = await authorizeSite(ctx, w, call, first.site, first.url);
  if (decision.decision === "allow") return { ...r, blocked: first, note: `${first.site} was approved meanwhile; navigate to it again` };
  return { ...siteReply(decision, first.site, first.url, r.results), ...(r.status !== "completed" ? { batch: r.status } : {}) };
}

async function runActions(ctx: PluginContext, w: BrowserWindow, call: CallInfo, p: { tab?: string; actions?: AgentAction[]; approval?: string }) {
  const actions = p.actions;
  if (!Array.isArray(actions) || !actions.length || actions.length > 50) throw fail("actions must be a list of 1-50 actions");
  const settings = await settingsOf(ctx);
  const { driver: d, key, targetId } = driverOf(w, p.tab);
  const results: Array<{ index: number; type: string; status: string; error?: string }> = actions.map((a, index) => ({ index, type: String(a?.type), status: "skipped" }));
  if (handoffs.has(key)) return { status: "handoff", handoff: handoffs.get(key), results };
  const risky: Array<{ index: number; c: Classification }> = [];
  for (const [index, a] of actions.entries()) {
    if (a.type === "navigate") break;
    let c: Classification | null = null;
    if (/^(click|double_click|right_click)$/.test(a.type)) {
      const t = a.ref !== undefined || a.selector ? { selector: a.ref !== undefined ? refSelector(a.ref) : a.selector } : { x: a.x, y: a.y };
      c = await d.classify(t).catch(() => null);
    } else if ((a.type === "keypress" && isEnter(a.keys ?? [])) || (a.type === "type" && String(a.text ?? "").includes("\n"))) c = await d.classify({ focus: true }).catch(() => null);
    if (c?.risky && c.kind && settings.confirm.includes(c.kind)) risky.push({ index, c });
  }
  if (risky.length) {
    const { url } = await d.info();
    const host = (() => { try { return new URL(url).host || url; } catch { return url; } })();
    const preview = risky.map(r => ({ kind: r.c.kind, label: r.c.label, url: r.c.url, form: r.c.form }));
    const decision = await ctx.call<AuthorizeResult>("pkm.authorize", "check", {
      action: "realbrowser.submit", resource: host, readOnly: false, arguments: { url, actions: preview }, ...(p.approval ? { approval: p.approval } : {}),
      request: { title: `${risky[0].c.kind} on ${host}: "${risky[0].c.label ?? ""}"`, detail: { windowId: w.id, identity: w.identity.name, actor: actorOf(call), url, actions: preview } },
      details: { windowId: w.id, actor: actorOf(call) },
    });
    if (decision.decision !== "allow") {
      audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: decision.decision === "deny" ? "denied" : "approval-required", detail: preview });
      return { status: decision.decision === "deny" ? "denied" : "approval-required", reason: decision.reasons?.join("; "), ...(decision.approval ? { approvalId: decision.approval.id } : {}), results };
    }
  }
  for (const [index, a] of actions.entries()) {
    try {
      const pageChanging = /^(click|double_click|keypress|navigate)$/.test(a.type) || (a.type === "type" && String(a.text ?? "").includes("\n"));
      const step = async () => {
        switch (a.type) {
          case "click": case "double_click": case "right_click": {
            const pt = await targetPoint(d, a);
            await d.click(pt.x, pt.y, a.type === "right_click" ? "right" : (a.button ?? "left"), a.type === "double_click" ? 2 : 1, modifiers(a.modifiers));
            break;
          }
          case "move": { const pt = await targetPoint(d, a); await d.mouse("mouseMoved", pt.x, pt.y); break; }
          case "drag": {
            const path = Array.isArray(a.path) ? a.path : [await targetPoint(d, { type: "drag", ...a.from }), await targetPoint(d, { type: "drag", ...a.to })];
            if (path.length < 2) throw fail("drag needs a path of at least 2 points (or from/to)");
            await d.drag(path);
            break;
          }
          case "scroll": case "wheel": {
            const pt = a.ref !== undefined || a.selector || typeof a.x === "number" ? await targetPoint(d, a) : { x: d.cursor.x, y: d.cursor.y };
            await d.mouse("mouseWheel", pt.x, pt.y, { deltaX: Number(a.dx ?? 0), deltaY: Number(a.dy ?? 0) });
            break;
          }
          case "type": {
            if (typeof a.text !== "string") throw fail("type needs text");
            if (a.ref !== undefined || a.selector) await d.focus({ selector: a.ref !== undefined ? refSelector(a.ref) : a.selector }, a.clear !== false);
            await d.typeText(a.text);
            break;
          }
          case "keypress": if (!Array.isArray(a.keys)) throw fail("keypress needs keys, e.g. [\"CTRL\", \"L\"]"); await d.press(a.keys); break;
          case "credential_fill": await credentialFill(ctx, w, call, d, a); break;
          case "wait": await new Promise(r => setTimeout(r, Math.min(Number(a.ms) || 0, 30_000))); break;
          case "navigate": if (typeof a.url !== "string" || !navigable(a.url)) throw fail("navigate: url must be http(s) or about:blank"); await d.navigate(a.url); break;
          default: throw fail(`unknown action ${a.type}`);
        }
      };
      if (pageChanging && a.type !== "navigate") await d.withNavigation(step); else await step();
      results[index].status = "done";
      if (pageChanging) {
        const found = await d.detect();
        if (found && settings.takeover.includes(found.kind)) {
          const handoff = await enterHandoff(ctx, w, key, found.kind, `${found.kind} page detected`, d);
          audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "handoff", detail: { kind: found.kind } });
          return { status: "handoff", handoff, results };
        }
      }
    } catch (error) {
      const consent = (error as { approval?: { id: string } }).approval;
      if (consent) {
        audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "approval-required", detail: { credential: true } });
        return { status: "approval-required", code: "APPROVAL_REQUIRED", reason: "the user has not yet allowed this credential for this agent", approvalId: consent.id,
          hint: "once the user approved, send the same actions again", results };
      }
      results[index] = { ...results[index], status: "failed", error: (error as Error).message };
      audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "failed", detail: redact({ actions }) });
      return { status: "failed", results };
    }
  }
  audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "completed", detail: redact({ actions }) });
  return { status: "completed", results, ...(await d.info()) };
}

/**
 * Type a saved credential into a field through `pkm.credentials` (`inject`, scoped to the page's host and the acting
 * agent; the broker asks the user on first use). The value goes straight into the page: never into a result, the
 * audit or a snapshot (password values are masked there).
 */
async function credentialFill(ctx: PluginContext, w: BrowserWindow, call: CallInfo, d: Driver, a: AgentAction) {
  if (typeof a.credentialRef !== "string" || !a.credentialRef) throw fail("credential_fill needs credentialRef (\"<credential id>[#field]\")", "INVALID_ARGUMENT");
  const target = a.ref !== undefined ? { selector: refSelector(a.ref) } : typeof a.selector === "string" ? { selector: a.selector }
    : a.target && typeof a.target === "object" ? a.target : typeof a.x === "number" ? { x: a.x, y: a.y } : null;
  if (!target) throw fail("credential_fill: give the field's ref, selector or x and y", "INVALID_ARGUMENT");
  const c = await d.classify(target);
  if (!c.found || !c.editable) throw fail("credential_fill: the target is not an editable field", "NO_ELEMENT");
  const [credential, field] = a.credentialRef.split("#");
  let r: { state: string; value?: string; approval?: { id: string } };
  try {
    r = await ctx.call("pkm.credentials", "inject", { credential, requester: actorOf(call), domain: c.host, field: field || (c.password ? "password" : "username"), wait: false });
  } catch (error) {
    if (/no enabled plugin provides/.test((error as Error).message)) throw fail("credential_fill needs the Credentials plugin (pkm.credentials), which is not enabled", "NOT_AVAILABLE");
    throw error;
  }
  if (r.state === "approval-required") throw Object.assign(fail("credential_fill: the user has not yet allowed this credential for this agent", "APPROVAL_REQUIRED"), { approval: r.approval });
  if (r.state !== "done" || typeof r.value !== "string") throw fail(`credential_fill: the credential broker answered ${r.state}`);
  await d.focus(target, true);
  await d.send("Input.insertText", { text: r.value });
  audit.append({ actor: actorOf(call), op: "credential_fill", identity: w.identity.id, window: w.id, outcome: "done", detail: { credential, host: c.host } });
}

async function screenshotBlob(ctx: PluginContext, d: Driver) {
  const png = await d.screenshot();
  const ref = await ctx.blobs.create(png);
  return { blob: { ...ref, mime: "image/png" } as BlobRef & { mime: string }, png };
}

/** Agent tools (MCP through the kernel gateway). Each one checks the grant and is audited. */
function agentTools() {
  const tool = (name: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => Promise<any>) =>
    async (p: any, ctx: PluginContext, call: CallInfo) => withDeadline(call.deadline ?? null, async () => {
      try {
        const out = await fn(p ?? {}, ctx, call);
        if (!["identities", "windows"].includes(name)) audit.append({ actor: actorOf(call), op: name, window: p?.window, outcome: "ok", detail: redact(p) });
        return out && Array.isArray(out.content) ? out : text(out);
      } catch (error) {
        const e = error as Error & { code?: string; needs?: unknown };
        audit.append({ actor: actorOf(call), op: name, window: p?.window, outcome: e.code ?? "failed", detail: { error: e.message } });
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: e.message, code: e.code ?? "FAILED", ...(e.needs ? { needs: e.needs } : {}) }) }] };
      }
    });
  return {
    identities: tool("identities", async () => ({ identities: store.list().map(i => ({ id: i.id, name: i.name, country: i.emulation.country ?? null, flag: flag(i.emulation.country),
      proxy: i.proxy ? `${i.proxy.scheme}://${i.proxy.host}:${i.proxy.port}` : null, burn: i.burn,
      access: grants.active().filter(g => g.identityId === i.id).map(g => ({ kinds: g.kinds, windowId: g.windowId, expiresAt: g.expiresAt })) })) })),
    windows: tool("windows", async () => ({ windows: [...windows.values()].filter(w => w.alive).map(w => windowSummary(w, !!grants.find(w.identity.id, w.id, "control"))) })),
    open_window: tool("open_window", async (p, ctx, call) => {
      const identity = store.get(p.identity);
      if (!grants.find(identity.id, null, "control") || (p.audio && !grants.find(identity.id, null, "audio")))
        throw new AccessError(`the user has not let agents open windows of identity "${identity.name}"${p.audio ? " with audio" : ""}; ask them to grant access in PKM › Tools › Browser › My browser`,
          { identityId: identity.id, windowId: null, kind: p.audio ? "audio" : "control" });
      if (p.url !== undefined && (typeof p.url !== "string" || !navigable(p.url))) throw fail("url must be http(s) or about:blank", "INVALID_ARGUMENT");
      const w = await launch(ctx, { identity: identity.id, headless: p.headless === true, agentAudio: p.audio === true, ...(isUser(call) ? { extraArgs: p.extraArgs } : {}) }, actorOf(call));
      // The first page goes through the same rules as any navigation (a new site asks the user).
      const first = p.url && p.url !== "about:blank" ? await act(ctx, w, call, { actions: [{ type: "navigate", url: p.url }], approval: p.approval }) : null;
      return { ...windowSummary(w, true), ...(first ? { navigation: first } : {}) };
    }),
    close_window: tool("close_window", async p => { const w = windowOf(p.window); need(w, "control"); await w.close(); return { closed: true }; }),
    tab: tool("tab", async (p, ctx, call) => {
      const w = windowOf(p.window);
      need(w, "control");
      switch (p.action ?? "list") {
        case "list": return { tabs: w.listTabs() };
        case "new": {
          if (p.url !== undefined && !navigable(p.url)) throw fail("url must be http(s) or about:blank", "INVALID_ARGUMENT");
          const ask = p.url ? await siteCheck(ctx, w, call, p.url, p.approval) : null;
          if (ask) return ask;
          return { targetId: await w.newTab(p.url), tabs: w.listTabs() };
        }
        case "activate": await w.activate(p.targetId); return { tabs: w.listTabs() };
        case "close": await w.closeTab(p.targetId); return { closed: true };
        default: throw fail("action is list, new, activate or close");
      }
    }),
    navigate: tool("navigate", async (p, ctx, call) => {
      const w = windowOf(p.window);
      need(w, "control");
      const { driver: d, key } = driverOf(w, p.tab);
      if (handoffs.has(key)) return { status: "handoff", handoff: handoffs.get(key) };
      if (p.action === "back" || p.action === "forward") return d.history(p.action);
      if (p.action === "reload") return d.reload();
      if (typeof p.url !== "string" || !navigable(p.url)) throw fail("url must be http(s) or about:blank (or action back, forward, reload)", "INVALID_ARGUMENT");
      return act(ctx, w, call, { tab: p.tab, actions: [{ type: "navigate", url: p.url }], approval: p.approval });
    }),
    snapshot: tool("snapshot", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "control");
      const { driver: d, key } = driverOf(w, p.tab);
      const page = await d.read(p.what ?? "snapshot", 50_000);
      const extra: Array<Record<string, unknown>> = [];
      let screenshot: unknown;
      if (p.screenshot !== false) {
        const shot = await screenshotBlob(ctx, d);
        screenshot = shot.blob;
        extra.push({ type: "image", data: shot.png.toString("base64"), mimeType: "image/png" });
      }
      return text({ ...page, viewport: await d.viewport(), handoff: handoffs.get(key) ?? null, ...(screenshot ? { screenshot } : {}) }, extra);
    }),
    act: tool("act", async (p, ctx, call) => act(ctx, windowOf(p.window), call, p)),
    wait: tool("wait", async p => {
      const w = windowOf(p.window);
      need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      const timeout = Math.min(Number(p.timeoutMs) || 10_000, 60_000);
      if (p.navigation) return { navigated: await d.waitNavigation(timeout) };
      if (p.networkIdle) return { idle: await d.networkIdle(Math.min(Number(p.idleMs) || 500, 10_000), timeout) };
      if (!p.selector && !p.text) throw fail("wait for a selector, a text, navigation or networkIdle");
      return { found: await d.waitFor(p.selector ?? null, p.text ?? null, timeout) };
    }),
    read: tool("read", async p => {
      const w = windowOf(p.window);
      need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      return d.read(p.what === "links" ? "links" : "text", Math.min(Number(p.maxChars) || 50_000, 500_000), p.selector);
    }),
    upload: tool("upload", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      const selector = p.ref !== undefined ? refSelector(p.ref) : p.selector;
      if (typeof selector !== "string") throw fail("upload needs the file input's ref or selector");
      const files = Array.isArray(p.files) ? p.files : [];
      if (!files.length || files.length > 10) throw fail("files: 1-10 entries of { name, base64 } or { name, blob }");
      const dir = path.join(w.dir, "uploads", randomUUID());
      fs.mkdirSync(dir, { recursive: true });
      const paths: string[] = [];
      for (const f of files) {
        const name = path.basename(String(f.name ?? "file")).replace(/[^\w.\- ]/g, "_") || "file";
        const bytes = f.blob ? Buffer.from(await ctx.blobs.bytes(f.blob)) : Buffer.from(String(f.base64 ?? ""), "base64");
        if (bytes.length > 50 * 1024 * 1024) throw fail("files are at most 50 MB");
        fs.writeFileSync(path.join(dir, name), bytes);
        paths.push(path.join(dir, name));
      }
      await d.setFiles(selector, paths);
      return { uploaded: paths.map(x => path.basename(x)) };
    }),
    downloads: tool("downloads", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "control");
      if (!p.guid) return { downloads: [...w.downloads.values()].map(({ path: _p, ...d }) => d) };
      const d = w.downloads.get(p.guid);
      if (!d) throw fail(`no download ${p.guid}`);
      if (d.state !== "completed") return { ...d, path: undefined };
      const file = path.join(w.dir, "downloads", d.guid);
      if (!fs.existsSync(file)) throw fail("this download went to the user's own folder (it started before access was granted)");
      return { ...d, path: undefined, blob: await ctx.blobs.create(fs.readFileSync(file)) };
    }),
    cookies_get: tool("cookies_get", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "control");
      let list = await w.cookies();
      if (typeof p.url === "string") list = forHost(list, new URL(p.url).hostname);
      else if (typeof p.domain === "string") list = forHost(list, p.domain);
      const values = p.includeValues === true;
      if (values) need(w, "cookies");
      return { cookies: list.slice(0, 2000).map(c => values ? c : { ...c, value: `<${c.value.length} characters>` }) };
    }),
    cookies_set: tool("cookies_set", async p => {
      const w = windowOf(p.window);
      need(w, "cookies");
      const list = parseCookies(JSON.stringify(p.cookies ?? []), "json");
      await w.setCookies(list);
      return { set: list.length };
    }),
    audio_capture: tool("audio_capture", async (p, ctx, call) => {
      const w = windowOf(p.window);
      need(w, "audio");
      if (!w.options.tabCapture) throw fail("this window was opened without agent audio; open it again with audio (open_window audio: true) or ask the user to", "AUDIO_NOT_ENABLED");
      const settings = await settingsOf(ctx);
      if (p.action === "start") {
        const { driver: d } = driverOf(w, p.tab);
        const info = await d.info();
        const c = await Capture.start(w.cdp, d.sessionId, recordingsDir(ctx), { identityId: w.identity.id, windowId: w.id, url: info.url, format: p.format === "webm" ? "webm" : "wav", startedAt: Date.now(), by: actorOf(call) });
        captures.set(c.id, { capture: c, windowId: w.id });
        await refreshIndicators();
        listRecordings(recordingsDir(ctx), settings.recordingRetentionDays);
        return { captureId: c.id, format: c.meta.format };
      }
      const entry = captures.get(p.captureId);
      if (!entry || entry.windowId !== w.id) throw fail(`no capture ${String(p.captureId)} in this window`);
      if (p.action === "read") {
        const bytes = await entry.capture.read();
        const blob = await ctx.blobs.create(bytes);
        const mime = entry.capture.meta.format === "wav" ? "audio/wav" : "audio/webm";
        // Inline too (up to 2 MB), so an agent can listen along chunk by chunk without fetching blobs.
        return text({ captureId: entry.capture.id, bytes: bytes.length, blob: { ...blob, mime } }, bytes.length <= 2 * 1024 * 1024 ? [{ type: "audio", data: bytes.toString("base64"), mimeType: mime }] : []);
      }
      if (p.action === "stop") {
        captures.delete(entry.capture.id);
        const { file, meta } = await entry.capture.stop();
        await refreshIndicators();
        const bytes = fs.readFileSync(file);
        const blob = await ctx.blobs.create(bytes);
        const mime = meta.format === "wav" ? "audio/wav" : "audio/webm";
        return text({ recording: meta, blob: { ...blob, mime } }, bytes.length <= 2 * 1024 * 1024 ? [{ type: "audio", data: bytes.toString("base64"), mimeType: mime }] : []);
      }
      throw fail("action is start, read or stop");
    }),
    audio_inject: tool("audio_inject", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "audio");
      if (!w.options.tabCapture) throw fail("this window was opened without agent audio, so its microphone is the real one; open it with audio: true", "AUDIO_NOT_ENABLED");
      const bytes = p.blob ? Buffer.from(await ctx.blobs.bytes(p.blob)) : Buffer.from(String(p.base64 ?? ""), "base64");
      if (bytes.length > 50 * 1024 * 1024) throw fail("audio is at most 50 MB");
      try { parseWav(bytes); } catch (error) { throw fail(`audio must be a PCM WAV file: ${(error as Error).message}`, "INVALID_ARGUMENT"); }
      const { targetId } = driverOf(w, p.tab);
      return { injected: bytes.length, ...(await w.pushMic(targetId, bytes)) };
    }),
    audio_say: tool("audio_say", async (p, ctx) => {
      const w = windowOf(p.window);
      need(w, "audio");
      if (!w.options.tabCapture) throw fail("this window was opened without agent audio, so its microphone is the real one; open it with audio: true", "AUDIO_NOT_ENABLED");
      if (typeof p.text !== "string" || !p.text.trim() || p.text.length > 5000) throw fail("text: 1-5000 characters to speak", "INVALID_ARGUMENT");
      let spoken: { blob?: BlobRef; base64?: string };
      try {
        spoken = await ctx.call("pkm.speech", "synthesize", { text: p.text, format: "wav", ...(p.voice ? { voice: String(p.voice) } : {}), ...(p.lang ? { lang: String(p.lang) } : {}) });
      } catch (error) {
        const message = (error as Error).message;
        if (/no enabled plugin provides|not (provided|available|installed)|no provider/i.test(message))
          throw fail("no text-to-speech is installed (capability pkm.speech); install a speech plugin, or send recorded speech with audio_inject", "NO_SPEECH_PROVIDER");
        throw fail(`text-to-speech failed: ${message}`, "SPEECH_FAILED");
      }
      const wav = spoken.blob ? Buffer.from(await ctx.blobs.bytes(spoken.blob)) : Buffer.from(String(spoken.base64 ?? ""), "base64");
      const { targetId } = driverOf(w, p.tab);
      return { spoken: p.text.length, ...(await w.pushMic(targetId, wav)) };
    }),
  };
}

// ---- the user's side (Browser view) ---------------------------------------------------------------------------------

/** Live views by `<window>:<tab>`; one screencast per tab, stopped when the view stops asking for frames. */
const views = new Map<string, { view: LiveView; started: Promise<void> }>();
const VIEW_IDLE_MS = 10_000;
let viewSweeper: NodeJS.Timeout | null = null;

function liveView(w: BrowserWindow, targetId: string | undefined, opts: { quality?: number; maxWidth?: number; maxHeight?: number }) {
  const { targetId: id, sessionId } = w.sessionOf(targetId);
  const key = `${w.id}:${id}`;
  let entry = views.get(key);
  if (entry && entry.view.sessionId !== sessionId) { void entry.view.stop(); entry = undefined; }
  if (!entry) {
    const view = new LiveView(w.cdp, sessionId);
    entry = { view, started: view.start(opts) };
    views.set(key, entry);
    entry.started.catch(() => views.delete(key));
    viewSweeper ??= setInterval(() => {
      for (const [k, v] of views) {
        const alive = windows.get(k.split(":")[0])?.alive;
        if (!alive || Date.now() - v.view.lastPoll > VIEW_IDLE_MS) { views.delete(k); void v.view.stop(); }
      }
      if (!views.size && viewSweeper) { clearInterval(viewSweeper); viewSweeper = null; }
    }, 2000);
    viewSweeper.unref?.();
  }
  return { ...entry, targetId: id, key };
}

/** Small screenshots of a window's tabs (without bringing any to the front), for the user's session list. */
async function thumbnails(w: BrowserWindow) {
  return Promise.all(w.listTabs().slice(0, 12).map(async tab => {
    if (!tab.attached) return { ...tab, thumbnail: null };
    try {
      const { sessionId } = w.sessionOf(tab.targetId);
      const m = await w.cdp.send("Page.getLayoutMetrics", {}, sessionId, 3000);
      const v = m.cssVisualViewport ?? m.layoutViewport;
      const scale = Math.min(1, 320 / Math.max(1, v.clientWidth));
      const { data } = await w.cdp.send<{ data: string }>("Page.captureScreenshot", { format: "jpeg", quality: 50, optimizeForSpeed: true,
        clip: { x: 0, y: 0, width: v.clientWidth, height: v.clientHeight, scale } }, sessionId, 4000);
      return { ...tab, thumbnail: `data:image/jpeg;base64,${data}` };
    } catch { return { ...tab, thumbnail: null }; }
  }));
}

function cleanupPlan(ctx: PluginContext) {
  const list = store.list();
  return { items: [
    { id: "engine", bytes: engine.status(ctx.dataDir).onDiskBytes },
    { id: "identities", bytes: dirSize(store.dir), count: list.length },
    { id: "recordings", bytes: dirSize(recordingsDir(ctx)) },
  ] };
}

async function purge(ctx: PluginContext, items: string[]) {
  const freed: Record<string, number> = {};
  if (items.includes("identities") || items.includes("engine")) for (const w of [...windows.values()]) await w.close().catch(() => undefined);
  if (items.includes("engine")) freed.engine = engine.remove(ctx.dataDir);
  if (items.includes("identities")) {
    for (const i of store.list()) await ctx.call("pkm.secrets", "delete", { key: secretKey(i.id) }).catch(() => undefined);
    freed.identities = dirSize(store.dir);
    fs.rmSync(store.dir, { recursive: true, force: true });
    fs.rmSync(path.join(ctx.dataDir, "windows"), { recursive: true, force: true });
    for (const g of grants.active()) grants.revoke({ id: g.id });
  }
  if (items.includes("recordings")) { freed.recordings = dirSize(recordingsDir(ctx)); fs.rmSync(recordingsDir(ctx), { recursive: true, force: true }); }
  return { freed };
}

function userApi() {
  const u = (what: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => unknown) => async (p: any, ctx: PluginContext, call: CallInfo) => {
    userOnly(call, what);
    return withDeadline(call.deadline ?? null, () => fn(p ?? {}, ctx, call));
  };
  return {
    state: u("state", async (_p, ctx) => ({
      engine: engine.status(ctx.dataDir), systemBrowsers: engine.systemBrowsers(), display: hasDisplay(), platform: `${process.platform}-${process.arch}`,
      identities: store.list().map(identitySummary), windows: [...windows.values()].filter(w => w.alive).map(w => windowSummary(w, true)),
      grants: grants.active(), countries: COUNTRIES.map(c => ({ code: c.code, name: c.name, flag: flag(c.code), languages: c.languages, timezones: c.timezones })),
      recordings: listRecordings(recordingsDir(ctx), (await settingsOf(ctx)).recordingRetentionDays),
    })),
    "engine.status": u("engine.status", async (_p, ctx) => engine.status(ctx.dataDir)),
    "engine.download": u("engine.download", async (p, ctx, call) => {
      engine.checkConfirmed(Number(p.confirmBytes));
      const settings = await settingsOf(ctx);
      audit.append({ actor: actorOf(call), op: "engine.download", outcome: "started", detail: { bytes: p.confirmBytes } });
      // Downloads take minutes: answer at once, the view polls engine.status for progress.
      const job = engine.download(ctx.dataDir, { confirmBytes: Number(p.confirmBytes), mirror: settings.engineMirror || undefined });
      if (p.wait === true) return job;
      job.catch(error => ctx.log.warn(`engine download: ${(error as Error).message}`));
      await new Promise(r => setTimeout(r, 50));
      return engine.status(ctx.dataDir);
    }),
    "engine.remove": u("engine.remove", async (_p, ctx) => {
      for (const w of [...windows.values()]) if (w.identity.engine === "bundled") await w.close().catch(() => undefined);
      return { freed: engine.remove(ctx.dataDir) };
    }),
    // Without an engine of its own, a new identity uses the one chosen in Plugins › Set up.
    "identities.create": u("identities.create", async (p, ctx) => identitySummary(store.create({ ...(p.engine ? {} : await engineChoice(ctx) ?? {}), ...p,
      ...(p.country && !p.emulation ? { emulation: presetFor(p.country) } : {}) }))),
    "identities.update": u("identities.update", async p => {
      const { id, ...patch } = p;
      const next = store.update(id, patch);
      for (const w of windows.values()) if (w.identity.id === id && w.alive) await w.reapply(next);
      return identitySummary(next);
    }),
    "identities.rename": u("identities.rename", async p => identitySummary(store.rename(p.id, p.name))),
    "identities.clone": u("identities.clone", async (p, ctx) => {
      const copy = store.clone(p.id, p.name);
      const pw = await getPassword(ctx, p.id);
      if (pw) await ctx.call("pkm.secrets", "set", { key: secretKey(copy.id), value: pw });
      return identitySummary(copy);
    }),
    "identities.delete": u("identities.delete", async (p, ctx) => {
      for (const w of [...windows.values()]) if (w.identity.id === p.id) await w.close().catch(() => undefined);
      store.delete(p.id);
      grants.revoke({ identityId: p.id });
      await ctx.call("pkm.secrets", "delete", { key: secretKey(p.id) }).catch(() => undefined);
      return { deleted: true };
    }),
    "identities.preset": u("identities.preset", async p => presetFor(String(p.country))),
    "proxy.parse": u("proxy.parse", async p => { const { proxy, password } = parseProxyUrl(String(p.url ?? "")); return { proxy, hasPassword: !!password }; }),
    "proxy.set": u("proxy.set", async (p, ctx) => {
      // From a URL (the password goes to pkm.secrets) or a config; `password: null` clears it.
      let proxy = p.proxy ?? null, password: string | null | undefined = p.password;
      if (typeof p.url === "string" && p.url.trim()) { const parsed = parseProxyUrl(p.url); proxy = parsed.proxy; password ??= parsed.password; }
      if (password !== undefined) {
        if (password) await ctx.call("pkm.secrets", "set", { key: secretKey(p.id), value: String(password) });
        else await ctx.call("pkm.secrets", "delete", { key: secretKey(p.id) }).catch(() => undefined);
      }
      const hasPassword = password !== undefined ? !!password : !!(await getPassword(ctx, p.id));
      return identitySummary(store.update(p.id, { proxy: proxy ? { ...proxy, hasPassword } : null }));
    }),
    "proxy.check": u("proxy.check", async (p, ctx) => {
      const identity = store.get(p.id);
      if (!identity.proxy) throw fail("this identity has no proxy");
      const settings = await settingsOf(ctx);
      const r = await checkExit(identity.proxy, await getPassword(ctx, identity.id), String(p.echoUrl ?? settings.ipEcho));
      const next = store.update(identity.id, { lastCheck: { ...r, at: Date.now() } });
      return { ...r, identity: identitySummary(next) };
    }),
    consistency: u("consistency", async p => {
      const identity = store.get(p.id);
      const checks = consistency(identity.emulation, { exitCountry: identity.lastCheck?.ok ? identity.lastCheck.country : null, proxy: !!identity.proxy });
      const w = [...windows.values()].find(x => x.identity.id === identity.id && x.alive);
      let live: unknown = null;
      if (w) {
        // What a site in the active tab actually sees (the user asked for this check).
        const { driver: d, targetId } = driverOf(w);
        const seen: any = await d.evaluate(() => ({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: Intl.DateTimeFormat().resolvedOptions().locale,
          languages: [...navigator.languages], userAgent: navigator.userAgent, offsetMinutes: -new Date().getTimezoneOffset(), url: location.href, secure: isSecureContext })).catch(() => null);
        const origin = (() => { try { return new URL(w.tabs.get(targetId)?.url ?? "").origin; } catch { return "null"; } })();
        if (seen && identity.emulation.geolocation && origin !== "null") {
          // Location needs a permission: granted for this one reading only, then the identity's own choices again.
          await w.cdp.send("Browser.grantPermissions", { permissions: ["geolocation"], origin }).catch(() => undefined);
          seen.geolocation = await d.evaluate(() => new Promise(resolve => navigator.geolocation.getCurrentPosition(
            p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }), e => resolve({ error: e.message }), { timeout: 5000 }))).catch(() => null);
          await w.cdp.send("Browser.resetPermissions", {}).catch(() => undefined);
          await w.applySitePermissions();
        }
        live = seen;
      }
      return { checks, live };
    }),
    launch: u("launch", async (p, ctx, call) => windowSummary(await launch(ctx, { identity: p.identity, headless: p.headless === true, url: p.url, agentAudio: p.agentAudio === true,
      extraArgs: p.extraArgs, windowSize: p.windowSize }, actorOf(call)), true)),
    close: u("close", async p => { await windowOf(p.window).close(); return { closed: true }; }),
    mute: u("mute", async p => { const w = windowOf(p.window); await w.setMute(p.on !== false); return windowSummary(w, true); }),
    "cookies.export": u("cookies.export", async (p, ctx, call) => {
      const list = await withIdentity(ctx, p.id, w => w.cookies());
      audit.append({ actor: actorOf(call), op: "cookies.export", identity: p.id, outcome: "done", detail: { count: list.length, format: p.format } });
      return { format: p.format === "netscape" ? "netscape" : "json", count: list.length, text: p.format === "netscape" ? toNetscape(list) : toJson(list) };
    }),
    "cookies.import": u("cookies.import", async (p, ctx, call) => {
      const list: Cookie[] = parseCookies(String(p.text ?? ""), p.format);
      await withIdentity(ctx, p.id, w => w.setCookies(list));
      audit.append({ actor: actorOf(call), op: "cookies.import", identity: p.id, outcome: "done", detail: { count: list.length } });
      return { imported: list.length };
    }),
    "cookies.clear": u("cookies.clear", async (p, ctx) => { await withIdentity(ctx, p.id, w => w.clearCookies()); return { cleared: true }; }),
    "cookies.count": u("cookies.count", async (p, ctx) => ({ count: (await withIdentity(ctx, p.id, w => w.cookies())).length })),
    "grants.list": u("grants.list", async () => ({ grants: grants.active() })),
    "grants.grant": u("grants.grant", async (p, ctx, call) => {
      const identity = store.get(p.identityId);
      const settings = await settingsOf(ctx);
      // sites: "ask" (default) | "any" | a list of sites approved up front (the rest asks).
      const preset = Array.isArray(p.sites) ? p.sites.map(parseSite) : [];
      const g = grants.grant({ identityId: identity.id, windowId: p.windowId ?? null, kinds: p.kinds, minutes: Number(p.minutes), sites: p.sites === "any" ? "any" : "ask" }, actorOf(call), settings.maxGrantMinutes);
      for (const site of preset) siteApprovals.approve(identity.id, site);
      audit.append({ actor: actorOf(call), op: "grant", identity: identity.id, window: g.windowId ?? undefined, outcome: "done", detail: { kinds: g.kinds, expiresAt: g.expiresAt } });
      await refreshIndicators();
      await ctx.publish("realbrowser.access.changed", { identityId: identity.id }, { durable: false }).catch(() => undefined);
      return g;
    }),
    "grants.revoke": u("grants.revoke", async (p, ctx, call) => {
      const n = grants.revoke({ id: p.id, identityId: p.identityId, windowId: p.windowId });
      if (p.identityId) siteApprovals.remove(p.identityId);
      for (const [id, c] of captures) if (!grants.find(windows.get(c.windowId)?.identity.id ?? "", c.windowId, "audio")) { captures.delete(id); await c.capture.stop().catch(() => undefined); }
      audit.append({ actor: actorOf(call), op: "revoke", identity: p.identityId, window: p.windowId, outcome: "done", detail: { revoked: n } });
      await refreshIndicators();
      return { revoked: n };
    }),
    "sites.list": u("sites.list", async p => ({ identityId: store.get(p.identityId).id, sites: siteApprovals.list(p.identityId) })),
    "sites.add": u("sites.add", async (p, _ctx, call) => {
      const site = parseSite(p.site);
      siteApprovals.approve(store.get(p.identityId).id, site);
      audit.append({ actor: actorOf(call), op: "site", identity: p.identityId, outcome: "approved", detail: { site } });
      return { sites: siteApprovals.list(p.identityId) };
    }),
    "sites.remove": u("sites.remove", async p => { siteApprovals.remove(store.get(p.identityId).id, p.site === undefined ? undefined : parseSite(p.site)); return { sites: siteApprovals.list(p.identityId) }; }),
    "audit.list": u("audit.list", async p => ({ entries: audit.list(Number(p.limit) || 200) })),
    "recordings.list": u("recordings.list", async (_p, ctx) => ({ recordings: listRecordings(recordingsDir(ctx), (await settingsOf(ctx)).recordingRetentionDays) })),
    "recordings.get": u("recordings.get", async (p, ctx) => {
      const file = recordingFile(recordingsDir(ctx), String(p.id));
      if (!file) throw fail(`no recording ${p.id}`);
      return { blob: await ctx.blobs.create(fs.readFileSync(file)), mime: file.endsWith(".wav") ? "audio/wav" : "audio/webm" };
    }),
    "recordings.delete": u("recordings.delete", async (p, ctx) => ({ deleted: deleteRecording(recordingsDir(ctx), String(p.id)) })),
    "handoff.resume": u("handoff.resume", async p => {
      const key = `${p.window}:${p.tab}`;
      const had = handoffs.delete(key);
      return { resumed: had };
    }),
    // Live view: the latest screencast frame of a tab (long poll with `since`), the user's input, navigation.
    "view.frame": u("view.frame", async p => {
      const w = windowOf(p.window);
      const { view, started, targetId } = liveView(w, p.tab, { quality: p.quality, maxWidth: p.maxWidth, maxHeight: p.maxHeight });
      await started;
      let frame = await view.next(typeof p.since === "number" ? p.since : undefined, Math.min(Number(p.waitMs) || 1000, 5000));
      if (!frame) { await view.still().catch(() => undefined); frame = view.frame; }
      const tab = w.tabs.get(targetId);
      return { window: w.id, tab: targetId, url: tab?.url ?? "", title: tab?.title ?? "", handoff: handoffs.get(`${w.id}:${targetId}`) ?? null,
        agent: grants.covers(w.identity.id, w.id).agent, frame };
    }),
    "view.input": u("view.input", async p => {
      const w = windowOf(p.window);
      const { sessionId } = w.sessionOf(p.tab);
      const commands = inputCommands(p.events);
      for (const [method, params] of commands) await w.cdp.send(method, params, sessionId);
      return { dispatched: commands.length };
    }),
    "view.navigate": u("view.navigate", async p => {
      const w = windowOf(p.window);
      const { driver: d } = driverOf(w, p.tab);
      if (p.action === "back" || p.action === "forward") return d.history(p.action);
      if (p.action === "reload") return d.reload();
      let url = String(p.url ?? "").trim();
      if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
      if (!navigable(url)) throw fail("enter an http(s) address", "INVALID_ARGUMENT");
      return d.navigate(url);
    }),
    "view.tab": u("view.tab", async p => {
      const w = windowOf(p.window);
      if (p.action === "new") return { targetId: await w.newTab(), tabs: w.listTabs() };
      if (p.action === "activate") { await w.activate(String(p.targetId)); return { tabs: w.listTabs() }; }
      if (p.action === "close") { await w.closeTab(String(p.targetId)); return { tabs: w.listTabs() }; }
      throw fail("action is new, activate or close", "INVALID_ARGUMENT");
    }),
    // The session list: every open window with its tabs (small screenshots) and its recent agent activity.
    sessions: u("sessions", async p => {
      const log = audit.list(500);
      return { sessions: await Promise.all([...windows.values()].filter(w => w.alive && (!p.identity || w.identity.id === p.identity)).map(async w => ({
        ...windowSummary(w, true), tabs: (await thumbnails(w)).map(t => ({ ...t, handoff: handoffs.get(`${w.id}:${t.targetId}`) ?? null })),
        log: log.filter(e => e.window === w.id).slice(0, 30),
      }))) };
    }),
    "portal.targets": u("portal.targets", async (_p, ctx) => ({ display: hasDisplay(), peers: await portalPeers(ctx) })),
    "portal.open": u("portal.open", async (p, ctx) => {
      // Opens the Browser view on the user's desktop PKM; the user picks the identity there and launches (consent stays local).
      await ctx.call("pkm.portal", "vscode.run", { node: String(p.node), id: "personalKnowledge.openEntry", args: [{ route: "pkm.realbrowser/browser" }] });
      return { opened: true };
    }),
    "cleanup.plan": u("cleanup.plan", async (_p, ctx) => cleanupPlan(ctx)),
    "cleanup.purge": u("cleanup.purge", async (p, ctx) => purge(ctx, Array.isArray(p.items) ? p.items : [])),
  };
}

// ---- pkm.computer (environment "realbrowser"): a tab of a window the user let agents drive ------------------------

function computerSession(id: unknown): { w: BrowserWindow; targetId: string } {
  const [windowId, targetId] = String(id ?? "").split(":");
  const w = windowOf(windowId);
  if (!w.tabs.has(targetId)) throw fail(`no session ${String(id)}`);
  return { w, targetId };
}

/**
 * What a window leaves behind when it did not close normally (PKM was killed, the machine crashed): its browser died
 * with the kernel (the launcher's pipe closed), but private identities, agent uploads, downloads and the injected
 * microphone file are still on disk. At activation no window of this plugin runs, so all of them are leftovers.
 */
async function sweepLeftovers(ctx: PluginContext) {
  for (const i of store.list().filter(x => x.burn)) {
    try { store.delete(i.id); } catch { /* already gone */ }
    await ctx.call("pkm.secrets", "delete", { key: secretKey(i.id) }, { deadlineMs: 5000 }).catch(() => undefined);
    audit.append({ actor: "system", op: "identity.burned", identity: i.id, outcome: "done", detail: { leftover: true } });
  }
  fs.rmSync(path.join(ctx.dataDir, "windows"), { recursive: true, force: true });
  for (const name of (() => { try { return fs.readdirSync(recordingsDir(ctx)); } catch { return []; } })())
    if (name.endsWith(".wav.part")) fs.rmSync(path.join(recordingsDir(ctx), name), { force: true });
}

export default definePlugin({
  async activate(ctx) {
    store = new IdentityStore(ctx.dataDir);
    audit = new Audit(ctx.dataDir);
    await sweepLeftovers(ctx).catch(error => ctx.log.warn(`cleanup of leftovers: ${(error as Error).message}`));
    sweeper = setInterval(() => { void refreshIndicators(); }, 5000);
    sweeper.unref?.();
  },
  async deactivate() {
    if (sweeper) clearInterval(sweeper);
    if (viewSweeper) clearInterval(viewSweeper);
    for (const v of views.values()) void v.view.stop();
    views.clear();
    await Promise.all([...windows.values()].map(w => w.kill().catch(() => undefined)));
    windows.clear();
  },
  commands: {
    windows: async () => ({ windows: [...windows.values()].filter(w => w.alive).map(w => windowSummary(w, false)) }),
    "revoke-all": async (_p, ctx, call) => {
      userOnly(call, "revoke-all");
      let n = 0;
      for (const g of grants.active()) n += grants.revoke({ id: g.id });
      for (const i of store.list()) siteApprovals.remove(i.id);
      await refreshIndicators();
      return { revoked: n };
    },
  },
  tools: agentTools(),
  capabilities: {
    "pkm.realbrowser": userApi(),
    "pkm.setup": browserSetup({ store: () => store, mirror: async ctx => (await settingsOf(ctx)).engineMirror || undefined }),
    "pkm.cleanup": {
      plan: async (_p: unknown, ctx: PluginContext, call: CallInfo) => { userOnly(call, "cleanup"); return cleanupPlan(ctx); },
      purge: async (p: any, ctx: PluginContext, call: CallInfo) => { userOnly(call, "cleanup"); return purge(ctx, Array.isArray(p?.items) ? p.items : []); },
    },
    "pkm.computer": {
      describe: (): DescribeResult => ({ environment: "realbrowser", actions: ["click", "double_click", "move", "drag", "scroll", "type", "keypress", "wait", "screenshot", "navigate", "credential_fill", "handoff"],
        coordinateSpaces: ["pixel", "normalized1000"] }),
      "session.open": async (p: any, ctx: PluginContext, call: CallInfo) => {
        if (p?.environment !== "realbrowser") throw fail("this provider serves environment realbrowser");
        const identity = store.get(p.profile);
        const running = [...windows.values()].find(w => w.identity.id === identity.id && w.alive);
        const w = running ?? await launch(ctx, { identity: identity.id }, actorOf(call));
        need(w, "control");
        const targetId = await w.newTab();
        const { width, height } = await new Driver(w.cdp, w.sessionOf(targetId).sessionId).viewport();
        return { sessionId: `${w.id}:${targetId}`, display: { width, height } };
      },
      observe: async (p: any, ctx: PluginContext) => {
        const { w, targetId } = computerSession(p?.sessionId);
        need(w, "control");
        const { driver: d } = driverOf(w, targetId);
        const [{ blob }, info, vp] = await Promise.all([screenshotBlob(ctx, d), d.info(), d.viewport()]);
        return { screenshot: blob, width: vp.width, height: vp.height, cursor: d.cursor, url: info.url, focus: info.title };
      },
      act: async (p: any, ctx: PluginContext, call: CallInfo) => {
        const { w, targetId } = computerSession(p?.sessionId);
        need(w, "control");
        const vp = await driverOf(w, targetId).driver.viewport();
        const problems = checkParams("act", p, vp);
        if (problems.length) throw fail(problems.join("; "));
        const actions = (p.actions as ComputerAction[]).map(a => toPixels(a, vp, p.coordinateSpace ?? "pixel"));
        const handoff = actions.find(a => a.type === "handoff") as { reason: string } | undefined;
        if (handoff) {
          const { driver: d, key } = driverOf(w, targetId);
          return { status: "handoff", handoff: await enterHandoff(ctx, w, key, "requested", handoff.reason, d), results: actions.map((a, index) => ({ index, type: a.type, status: "done" })) };
        }
        const shots = actions.filter(a => a.type === "screenshot").length;
        const r: any = await act(ctx, w, call, { tab: targetId, actions: actions.filter(a => a.type !== "screenshot") as AgentAction[], approval: p.approval });
        if (shots && r.status === "completed") r.screenshot = (await screenshotBlob(ctx, driverOf(w, targetId).driver)).blob;
        return r;
      },
      "session.close": async (p: any) => {
        const { w, targetId } = computerSession(p?.sessionId);
        await w.closeTab(targetId).catch(() => undefined);
        return { closed: true };
      },
    },
  },
});

export type { RecordingMeta };
