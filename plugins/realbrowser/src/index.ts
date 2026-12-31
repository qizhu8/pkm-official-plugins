import { definePlugin, type AuthorizeResult, type BlobRef, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { checkParams, toPixels, type ComputerAction, type DescribeResult } from "@pkm/sdk/contracts/computer";
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnProcess } from "@pkm/sdk/process";
import { AccessError, Audit, Grants, redact, type GrantKind } from "./agent.js";
import { Capture, deleteRecording, listRecordings, parseWav, recordingFile, type RecordingMeta } from "./audio.js";
import { forHost, parseCookies, toJson, toNetscape, type Cookie } from "./cookies.js";
import { COUNTRIES } from "./countries.js";
import { withDeadline } from "./deadline.js";
import { Driver, refSelector } from "./driver.js";
import { consistency, presetFor } from "./emulation.js";
import * as engine from "./engine.js";
import { runProcessSync } from "@pkm/sdk/process";
import { checkExtraArgs, hasDisplay, linuxSecretService, preferencesPatch } from "./flags.js";
import { IdentityStore, dirSize } from "./identities.js";
import { isEnter, navigable } from "./keys.js";
import type { Identity } from "./model.js";
import type { Classification } from "./page.js";
import { checkExit, parseProxyUrl, proxyLabel, startBridge } from "./proxy.js";
import { parseSite, SiteApprovals, siteOf } from "./sites.js";
import { accountOf, adopt, type Program, programId, programOf, programs, signsInByItself, used } from "./programs.js";
import { appLimit, browserMemory, CHECK_MS, HIDDEN_LIMIT, judge, judgeApp, measure, occupied, SETTLED_MS } from "./memory.js";
import { inputCommands, LiveView, type ViewOptions } from "./live.js";
import { BrowserWindow, languagesFile, preparePreferences, type HandedOver } from "./window.js";
import { Work } from "./alive.js";
import { answerCookies, isAnswer, type Answered } from "./consent.js";
import { ByHand, byHandOnly, clearLeft, goesBack, inUse } from "./byhand.js";
import { Eyes } from "./eye.js";
import { MODES, modes, speak } from "./modes.js";
import { afterClosing, missing, openNow, PageBook, signInsWritten, pagesOf as pagesIn, type PageWindow } from "./kept.js";
import { IdentityLog, timeline, keptUrl, pageName, toHar } from "./activity.js";
import { BookmarkStore, browserBookmarkFiles, flatten, parseChrome, parseHtml, search as searchBookmarks, SHARED, toHtml, type Tree } from "./bookmarks.js";
import { PERMISSION_NAMES, type SitePermissionChoice } from "./model.js";
import { browserSetup, engineFor } from "./setup.js";
import { checkUpload, UploadFolders } from "./uploads.js";
import { appApi, PluginApps, type Host } from "./apps.js";
import { asAgent, asPkm, currentCall, newTabPage, orElse, refused, type Call } from "./acting.js";
import { Recorder } from "./record.js";
import { recipeName, recipeOf } from "./recipe.js";
import { wroteAll } from "./lock.js";
import { Repeats } from "./repeats.js";
import { control, userRecords, tabHidden, WORDS, type By, type Permit } from "./control.js";
import { Jobs, type JobHost } from "./job.js";
import { openPages as openTabs, protectedBy } from "./pages.js";
import { attentionOf, attentionOwner, type AttentionItem } from "@pkm/sdk/contracts/attention";
import { Attend, type Need } from "./attend.js";
import { stopsHere } from "./resultspage.js";
import { addressesIn, MOST, PageLists, STATES, type List, type State } from "./pagelist.js";
import { readWebPage, searchWeb } from "./automations.js";
import { privateHost } from "./engines.js";
import { Search, UNTRUSTED, type SearchHost, type SearchSettings } from "./search.js";
import { who as whoIs } from "./label.js";
import { onlyThis, Permissions } from "./permission.js";
import { hiddenWindows, pidOf, type HiddenHost } from "./hidden.js";
import type { Place } from "./badge.js";

interface Settings extends SearchSettings { ownByHand: boolean; engineMirror: string; ipEcho: string; recordingRetentionDays: number; maxGrantMinutes: number }

const fail = (message: string, code?: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), code ? { code } : {}, extra);
const actorOf = (call: CallInfo) => call.actor ?? (call.caller ? `plugin:${call.caller}` : "user:local");
const isUser = (call: CallInfo) => call.caller === null && actorOf(call).startsWith("user:");
const userOnly = (call: CallInfo, what: string) => { if (!isUser(call)) throw fail(`${what} is for the user only (from the Browser view)`, "USER_ONLY"); };

/** Cookie values are secrets: only at this computer, never for a paired browser or phone (PKM 5.1.29 names it in `call.device`). */
const secretsHere = (call: CallInfo) => { if ((call as { device?: unknown }).device) throw fail("cookie values can only be shown or exported on the computer PKM runs on", "COMPUTER_ONLY"); };

let store: IdentityStore;
let audit: Audit;
const grants = new Grants();
const siteApprovals = new SiteApprovals();
const uploadFolders = new UploadFolders();
const permissions = new Permissions(() => current);
/** Browsers an agent's permission of PKM's was used for, while it runs. */
const permitted = new Map<By, Set<string>>();
const UPLOAD_MINUTES = 60;
const windows = new Map<string, BrowserWindow>();
const starting = new Map<string, Promise<BrowserWindow>>();
/** Tabs the user has (login, MFA, captcha, payment, or an agent's handoff): agents wait until the user resumes. */
const handoffs = new Map<string, { kind: string; reason: string; url: string; at: number }>();
const captures = new Map<string, { capture: Capture; windowId: string; tab: string; by: By }>();
const drivers = new Map<string, Driver>();
/** Browsers that close and open again just now. */
let reopening = 0;
/** What an update of this plugin would break off. An open window is not among it. */
const work = new Work(() => current, () => {
  const open = [...windows.values()].filter(w => w.alive);
  if (reopening) return { en: "A browser opens again with its pages", "zh-hans": "浏览器正在带着网页重新打开" };
  if (captures.size) return { en: "The sound of a browser is recorded", "zh-hans": "正在录制浏览器的声音" };
  if (recorder.status().recording) return { en: "You record your steps in a browser", "zh-hans": "您正在记录浏览器中的操作" };
  if (repeats.now()) return { en: "Your recorded steps are repeated in a browser", "zh-hans": "正在浏览器中重复您记录的步骤" };
  if (lists.working().length) return { en: "A list of pages is read", "zh-hans": "正在读取一组网页" };
  if (open.some(w => control.working(w.id))) return { en: "An agent works in a browser", "zh-hans": "智能体正在使用浏览器" };
  if (open.some(w => [...w.downloads.values()].some(d => d.state === "inProgress"))) return { en: "A browser downloads a file", "zh-hans": "浏览器正在下载文件" };
  return null;
});
control.onChange(() => work.look());
let sweeper: NodeJS.Timeout | null = null;
let tender: NodeJS.Timeout | null = null;
let tending: Promise<void> | null = null;
/** History and downloads per identity, and bookmarks per identity plus the shared set. */
const logs = new Map<string, IdentityLog>();
const marks = new Map<string, BookmarkStore>();
let shared!: BookmarkStore;
let current!: PluginContext;
/** Browsers of other plugins (apps.ts). */
const appHost: Host = {
  ctx: () => current,
  identities: () => store.list(),
  create: async (ctx, name) => {
    // Edge first: on Windows it signs in with the user's work account by itself.
    const edge = engine.systemBrowsers().find(b => b.kind === "edge");
    return store.create({ name, ...(edge ? { engine: "system" as const, program: "edge" } : await engineFor(ctx)) });
  },
  running: id => [...windows.values()].find(w => w.identity.id === id && w.alive),
  launch: (ctx, p, by) => launch(ctx, p, by),
  revoke: id => { grants.revoke({ identityId: id }); siteApprovals.remove(id); uploadFolders.forget(id); void refreshAccess(); },
  memory: w => measure(w.cdp),
  drive: (w, plugin, op, fn) => driving(`plugin:${plugin}`, op, w, w.sessionOf().targetId, fn),
  hides: w => control.hiddenTabs(w.id).length > 0,
  audit: entry => audit.append(entry as Parameters<Audit["append"]>[0]),
};
const apps = new PluginApps(appHost);
const jobHost: JobHost = {
  windows: () => [...windows.values()].filter(w => w.alive),
  hand: () => hand.all(),
  owned: w => !!apps.ownerOf(w.identity.id),
  driver: (w, tab) => driverOf(w, tab).driver,
  taken: (w, tab) => recorder.on(w) || handoffs.get(`${w.id}:${tab}`)?.kind === "user",
  handBack: (w, tab) => { if (handoffs.get(`${w.id}:${tab}`)?.kind === "user") handoffs.delete(`${w.id}:${tab}`); },
  audit: entry => audit.append(entry as Parameters<Audit["append"]>[0]),
  changed: () => { void current.publish("realbrowser.access.changed", {}, { durable: false }).catch(() => undefined); },
};
const jobs = new Jobs(() => current, jobHost);
/** The user's own steps, recorded and done again. */
const recorder: Recorder = new Recorder({ ctx: () => current, identities: () => store.list().map(i => i.id), folder: id => store.folder(id),
  microphone: w => ({ open: async (sound, name) => await w.label.frame?.listen(sound, name) ?? "window", all: async () => await w.label.frame?.microphones() ?? { names: [], now: "" }, close: async () => { await w.label.frame?.quiet(); } }), audit: entry => audit.append(entry as Parameters<Audit["append"]>[0]),
  // Windows shows its own page; nothing is changed.
  ...(process.platform === "win32" ? { privacy: () => { spawnProcess(path.join(process.env.SystemRoot ?? "C:\\Windows", "explorer.exe"), ["ms-settings:privacy-microphone"], { stdio: "ignore", detached: true }).on("error", () => undefined).unref(); } } : {}) });
const repeats = new Repeats(recorder, {
  ctx: () => current, windows: windowOf, driver: (w, tab) => driverOf(w, tab).driver,
  ask: (w, _tab, url, risk, approval) => askHim(w, url, risk, approval),
  files: async (w, url, files, approval) => mayGive(current, w, { actor: "user:local", caller: null } as CallInfo, url, files.map(f => ({ path: f })), approval),
  audit: entry => audit.append(entry as Parameters<Audit["append"]>[0]),
});
const EYE_TIMER = "by-hand";
/** Browsers that only the user uses: nothing is connected to them. */
const hand = new ByHand({ ctx: () => current, folder: id => store.folder(id), changed: (id, open) => {
  jobs.look();
  audit.append({ actor: open ? "user:local" : "system", op: open ? "byhand.open" : "byhand.closed", identity: id, outcome: "done" });
  void current.publish(open ? "realbrowser.window.opened" : "realbrowser.window.closed", { identityId: id, byHand: true }, { durable: false }).catch(() => undefined);
  if (!open) { eyes.close(id); forgetPrivate(id); if (!hand.all().length) void current.timers.cancel(EYE_TIMER).catch(() => undefined); }
}, quit: id => eyes.quit(id), shown: (h, profile) => {
  eyes.open(h.identity, profile, h.pid, careful(store.get(h.identity)) ? modes().careful : modes().again);
  // PKM may end and start again meanwhile, the browser goes on: this starts the plugin then, and with it the eye.
  void current.timers.set(EYE_TIMER, { everyMs: 15_000 }).catch(() => undefined);
} });
/** What was open in a browser that opens again, until all of it is back. */
const book = new PageBook(id => store.folder(id));
/** Whether this computer's browsers did bring all pages back, by program: `restores.json`. */
const restoresFile = () => path.join(current.dataDir, "restores.json");
function restores(): Record<string, boolean> { try { return JSON.parse(fs.readFileSync(restoresFile(), "utf8")); } catch { return {}; } }
function restored(program: string, all: boolean) { const was = restores(); if (was[program] !== all) try { fs.writeFileSync(restoresFile(), JSON.stringify({ ...was, [program]: all }), { mode: 0o600 }); } catch { /* the next time */ } }
/** Said before a window closes, as long as it is not proven here that all pages come back. Edge on Windows lost them once. */
function careful(i: Identity): boolean { const program = programOf(current.dataDir, i).id, known = restores()[program]; return known === false || process.platform === "win32" && known !== true; }
/** The eye at such a browser: which state it is in, and the way back. */
const eyes = new Eyes({ pluginDir: () => current.pluginDir, warn: words => current.log.warn(words), pid: (id, pid) => hand.known(id, pid), control: id => detached.runInAsyncScope(async () => {
  try { await toControl(current, id, "user:local"); }
  // Never left without his pages: when it does not open with control, it opens as it was.
  catch (error) { if (!hand.get(id) && !runningOf(id)) await startByHand(current, id, { restore: true }).catch(() => undefined); throw error; }
}) });

function logOf(id: string): IdentityLog {
  let l = logs.get(id);
  if (!l) { l = new IdentityLog(path.join(store.folder(store.get(id).id), "activity.json")); logs.set(id, l); }
  return l;
}
function marksOf(id: string): BookmarkStore {
  let m = marks.get(id);
  if (!m) { m = new BookmarkStore(path.join(store.folder(store.get(id).id), "bookmarks.json")); marks.set(id, m); }
  return m;
}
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
  const mine = w?.alive ? null : hand.was(id);
  if (mine) throw byHandOnly(store.get(mine.identity).name);
  if (!w || !w.alive) throw fail(`no open window ${String(id)}`, "NO_WINDOW");
  return w;
}

/** Addresses and titles of every window's tabs as the browser has them now. */
const syncWindows = () => Promise.all([...windows.values()].filter(w => w.alive).map(w => w.sync()));

/** A window's tabs as an agent may know them: of one the user hides, only that it is there. */
const tabsFor = (w: BrowserWindow, agent: boolean) => w.listTabs().map(t => agent && t.hidden
  ? { targetId: t.targetId, index: t.index, active: t.active, hidden: true, title: "hidden by the user" } : t);

function windowSummary(w: BrowserWindow, full: boolean, agent = !!currentCall()) {
  const cover = grants.covers(w.identity.id, w.id), now = control.state(w.id), state = now.controlled ? "controlled" as const : "none" as const;
  return { windowId: w.id, identityId: w.identity.id, identity: w.identity.name, startedAt: w.startedAt, headless: !!w.options.headless, muted: w.muted,
    agentAudio: !!w.options.tabCapture, agentMic: !!w.options.fakeMicFile, agent: { ...cover, agent: accessUntil(w) !== null }, recording: now.recording,
    // What the window itself shows, from the same place, and where.
    label: { state, words: WORDS[state] + (now.recording ? " · Recording" : ""), who: now.who, ...(agent ? {} : { shown: w.label.where() }) },
    ...(full ? { tabs: tabsFor(w, agent).map(t => ({ ...t, handoff: handoffs.get(`${w.id}:${t.targetId}`) ?? null })) } : { tabs: w.listTabs().length }) };
}

function identitySummary(ctx: PluginContext, i: Identity) {
  const w = [...windows.values()].find(x => x.identity.id === i.id && x.alive);
  const program = programOf(ctx.dataDir, i), usable = (() => { try { return opener(ctx, i); } catch { return null; } })(), shown = usable ?? program;
  const mine = hand.get(i.id);
  const kept = book.get(i.id), pages = kept && (kept.missing?.length || kept.missing === null && Date.now() - kept.at > 25_000) ? { count: pagesIn(kept.windows).length, missing: kept.missing?.length ?? null, to: kept.to } : null;
  return { ...i, pages, saving: saving.has(i.id), careful: careful(i), eyeOld: !!w?.label.frame?.older, byHand: mine ? { since: mine.since, program: mine.program } : null, usedBy: apps.ownerOf(i.id), opensWith: usable?.name ?? null, note: notes.get(i.id) ?? null, proxyLabel: i.proxy ? proxyLabel(i.proxy) : null, windowId: w?.id ?? null, agentSites: siteApprovals.list(i.id),
    // The program (its path for the details), whether it signs in by itself, the account it is signed in with, and whether switching leaves sign-ins behind.
    program: { id: shown.id, name: shown.name, path: shown.path, signsIn: signsInByItself(shown.id) }, account: accountOf(store.profileDir(i.id, shown.id)),
    profiles: programs(ctx.dataDir).map(p => p.id).filter(p => used(store.profileDir(i.id, p)) && (i.profileOf || p === shown.id)),
    checks: consistency(i.emulation, { exitCountry: i.lastCheck?.ok ? i.lastCheck.country : null, proxy: !!i.proxy }) };
}

/** Until when agents may use this window: the user's grant here, or a permission of PKM's that runs (no end that is known here). */
function accessUntil(w: BrowserWindow): number | null {
  if ([...permitted.values()].some(ids => ids.has(w.identity.id))) return Infinity;
  return grants.covers(w.identity.id, w.id).expiresAt;
}
/** Agents' access began, changed or ended: what it allowed stops at once, and every window shows what is so. */
async function refreshAccess() {
  await Promise.all([...windows.values()].filter(w => w.alive).map(async w => {
    const granted = grants.covers(w.identity.id, w.id).agent, on = accessUntil(w) !== null;
    if (w.granted && !granted) leave(w, "grant");
    w.granted = granted;
    if (on !== w.downloadsForAgents) { w.downloadsForAgents = on; await w.agentDownloads(on).catch(() => undefined); }
    await w.labelMoved();
    await w.label.changed();
  }));
}
/** What `by` allowed in a window is over. */
function leave(w: BrowserWindow, by: By) {
  for (const [id, c] of captures) if (c.windowId === w.id && c.by === by) void stopCapture(id);
  control.release(w.id, by);
}
/** A permission of PKM's is paused or over: at once, in every window. */
function permissionOver(by: By, identity?: string) {
  if (identity) permitted.get(by)?.delete(identity); else permitted.delete(by);
  for (const w of windows.values()) if (!identity || w.identity.id === identity) leave(w, by);
  void refreshAccess();
}

/** What a browser is called in a permission: its name, as the user reads it, and its id. */
function namesOf(i: Identity): string[] {
  return store.list().filter(x => x.name === i.name).length === 1 && i.name.length <= 200 ? [i.name, i.id] : [i.id];
}
/** By what an agent may use a browser now: the user's grant here, else what they allowed this agent in PKM. */
async function mayUse(i: Identity, windowId: string | null, kind: GrantKind): Promise<Permit | null> {
  if (grants.find(i.id, windowId, kind)) return { by: "grant", holds: () => !!grants.find(i.id, windowId, "control") };
  // Sign-ins are asked for every time.
  if (kind === "cookies") return null;
  let stopped = false;
  for (const name of namesOf(i)) {
    const covered = await permissions.covers("realbrowser.access", name, { identityId: i.id, windowId, kind });
    if (!covered) continue;
    if (permissions.stoppedHere(i.id, covered.by)) { stopped = true; continue; }
    if (covered.by !== "rule" && !permitted.get(covered.by)?.has(i.id)) {
      permitted.set(covered.by, (permitted.get(covered.by) ?? new Set()).add(i.id));
      await refreshAccess();
    }
    return permissions.permit(i.id, covered.by);
  }
  if (stopped) throw fail(`the user stopped agents in the browser "${i.name}"; do not ask again now`, "ACCESS_ENDED");
  return null;
}

/** End a recording. `now`: what was not fetched from the page yet stays there. */
async function stopCapture(id: string, now = false) {
  const entry = captures.get(id);
  if (!entry) return null;
  captures.delete(id);
  try { return await asPkm(() => entry.capture.stop(now)); } catch { return null; } finally { control.recorded(entry.windowId, id); }
}

// ---- tabs the user hides from agents --------------------------------------------------------------------------------

/** Kept in the browser's folder while a tab is hidden: the browser may open that tab again by itself the next time. */
const hiddenFile = (identity: string) => path.join(store.folder(identity), "hidden.json");
function noteHidden(w: BrowserWindow) {
  try {
    if (control.hiddenTabs(w.id).length) fs.writeFileSync(hiddenFile(w.identity.id), JSON.stringify({ tabs: control.hiddenTabs(w.id).length }), { mode: 0o600 });
    else if (Date.now() - w.startedAt > 15_000 || !w.hiddenBefore) {
      // The last hidden tab is gone: closed by itself, or with its window, which may come back with it.
      setTimeout(() => { if (w.alive && !control.hiddenTabs(w.id).length) try { fs.rmSync(hiddenFile(w.identity.id), { force: true }); } catch { /* deleted meanwhile */ } }, 3000).unref?.();
    }
  } catch { /* deleted meanwhile */ }
}
/** Only the user comes here: the eye in the browser, or PKM's own page. */
function hideTab(w: BrowserWindow, tab: string, on: boolean, by = "user:local") {
  if (!w.tabs.has(tab)) throw fail(`no tab ${tab} in this window`);
  if (control.isHidden(w.id, tab) === on) return;
  w.hide(tab, on);
  if (!on && !control.hiddenTabs(w.id).length) fs.rmSync(hiddenFile(w.identity.id), { force: true });
  if (on) for (const [id, c] of captures) if (c.windowId === w.id && c.tab === tab) void stopCapture(id, true);
  audit.append({ actor: by, op: on ? "tab.hide" : "tab.show", identity: w.identity.id, window: w.id, tab, outcome: "done" });
  void w.ctx.publish("realbrowser.hidden.changed", { windowId: w.id }, { durable: false }).catch(() => undefined);
}
const placeFile = (ctx: PluginContext) => path.join(ctx.dataDir, "badge.json");
const placeOf = (ctx: PluginContext): Place | null => { try { return JSON.parse(fs.readFileSync(placeFile(ctx), "utf8")); } catch { return null; } };

/** The program that opens an identity's windows, or what to do when it is not there. */
function opener(ctx: PluginContext, identity: Identity): Program {
  const p = programOf(ctx.dataDir, identity);
  if (p.path) return p;
  // Never opened: nothing is in it, so what there is will do. (A profile stays with its program.)
  if (!store.profiles(identity.id).some(name => used(path.join(store.folder(identity.id), name)))) {
    const instead = programs(ctx.dataDir).find(x => x.path && !(separate(identity) && signsInByItself(x.id))) ?? programs(ctx.dataDir).find(x => x.path);
    if (instead) return instead;
  }
  const s = engine.status(ctx.dataDir);
  if (p.id === "bundled") throw fail(`the browser engine is not installed; download it first (${s.downloadBytes} bytes)`, "ENGINE_MISSING", { bytes: s.downloadBytes });
  throw fail(`${p.name} is not on this computer any more; choose another browser to open this one with`, "NO_SYSTEM_BROWSER");
}
/** Meant to be apart from the user's own sign-ins. */
const separate = (i: { burn?: boolean; proxy?: unknown; emulation?: { country?: string } }) => !!(i.burn || i.proxy || i.emulation?.country);

/** The program and its own profile folder; from the first opening on the identity stays with that program until it is switched. */
function prepared(ctx: PluginContext, id: string): { identity: Identity; path: string; profile: string } {
  let identity = store.get(id);
  const p = opener(ctx, identity);
  if (identity.program !== p.id || !identity.profileOf)
    identity = store.update(id, { program: p.id, profileOf: identity.profileOf ?? p.id, engine: p.id === "bundled" ? "bundled" : "system" });
  const profile = store.profileDir(id, p.id);
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  return { identity, path: p.path!, profile };
}

interface LaunchRequest { identity: string; headless?: boolean; url?: string; agentAudio?: boolean; extraArgs?: unknown; windowSize?: { width: number; height: number };
  /** With the pages it had, as the browser kept them itself. */ restore?: boolean;
  /** A restarted browser keeps its window id (grants and agents name it) and gets its pages back. */
  windowId?: string }

/** What the rest of this plugin has to do with a window that is open. */
function wire(ctx: PluginContext, w: BrowserWindow) {
  windows.set(w.id, w);
  w.access = () => accessUntil(w);
  w.onAccessOver = () => void refreshAccess();
  w.onEye = (tab, want) => { try { hideTab(w, tab, want === "hide"); } catch { /* the tab is gone */ } };
  w.careful = () => careful(w.identity);
  w.canHand = () => hasDisplay() && !w.options.headless && !w.identity.burn && !apps.ownerOf(w.identity.id);
  w.onHand = () => detached.runInAsyncScope(async () => {
    try { await toHand(current, w.identity.id); }
    catch (error) { if (!hand.get(w.identity.id) && !w.alive) await launch(current, { identity: w.identity.id, restore: true }, "user:local").catch(() => undefined); throw error; }
  });
  w.onHidden = () => { noteHidden(w); void recorder.hidden(w); };
  w.onTabs = () => { jobs.look(); recorder.tabs(w); };
  w.onTab = tab => recorder.tab(w, tab);
  w.onDownload = (d, frame) => { work.look(); recorder.download(w, d, frame); if (frame === null) jobs.files.moves(w, d); else void jobs.files.begins(w, d, frame); };
  if (!w.options.headless) void pidOf(w).then(() => jobs.look());
  w.label.place = placeOf(ctx) ?? w.label.place;
  w.onPlace = place => { for (const x of windows.values()) x.label.place = place; try { fs.writeFileSync(placeFile(ctx), JSON.stringify(place)); } catch { /* the next time */ } };
  if (w.hiddenBefore) setTimeout(() => { if (w.alive) noteHidden(w); }, 16_000).unref?.();
  w.activity = logOf(w.identity.id);
  w.onClosed(() => onWindowClosed(ctx, w));
}

async function launch(ctx: PluginContext, p: LaunchRequest, by: string): Promise<BrowserWindow> {
  let identity = store.get(p.identity);
  if (p.url !== undefined && !navigable(p.url)) throw fail("url must be http(s) or about:blank");
  if (hand.get(identity.id)) throw by.startsWith("user:") ? fail("This browser is open by hand only. Close it first, or let agents help.", "BY_HAND") : byHandOnly(identity.name);
  const running = [...windows.values()].find(w => w.identity.id === identity.id && w.alive);
  if (running) {
    // A plugin's hidden one goes for the user's window, unless there is no screen for it (said below).
    const asked = running.options.headless && !p.headless && !!apps.ownerOf(identity.id), pages = pagesOf(running);
    if (!asked) return running;
    if (hasDisplay()) {
      await apps.leave(running);
      reopen.set(identity.id, pages);
    }
  }
  const pending = starting.get(identity.id);
  if (pending) {
    const w = await pending;
    // A plugin's hidden one was just starting when the user opened it as a window.
    return w.options.headless && !p.headless && apps.ownerOf(identity.id) ? launch(ctx, p, by) : w;
  }
  if (!p.headless && !hasDisplay()) {
    const peers = await portalPeers(ctx);
    throw fail("this PKM runs on a machine without a desktop (for example over Remote-SSH), so it cannot show a browser window here; open it inside PKM instead (hidden, shown on the My browser page). "
      + (peers.length ? `Open it on your own computer through Portal: ${peers.map(x => x.alias).join(", ")}.` : "Connect your own computer's PKM through Portal (Tools › Portal Connections) to open windows there."),
    "NO_DISPLAY", { portal: { peers } });
  }
  const ready = prepared(ctx, identity.id);
  identity = ready.identity;
  const extraArgs = checkExtraArgs(p.extraArgs);
  // Known as starting before anything is waited for: a second click at the same moment gets this one, not another browser on the same profile.
  const started = (async () => {
    await freeProfile(ready.profile, ready.path, programOf(ctx.dataDir, identity).name);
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
      const w = await BrowserWindow.launch(ctx, identity, ready.path, ready.profile, {
        headless: !!p.headless, eye: !p.headless, plain: !!p.headless && !!apps.ownerOf(identity.id), passwordStore: passwordStore(!!p.headless || !!apps.ownerOf(identity.id)), tabCapture: !!p.agentAudio, fakeMicFile: micFile ? `${micFile}%noloop` : undefined, extraArgs, windowSize: p.windowSize, ...(p.restore ? { restore: true } : {}),
      }, bridge, p.windowId, { labelled: true, hiddenBefore: fs.existsSync(hiddenFile(identity.id)) });
      wire(ctx, w);
      // The browser puts its pages back one after another: it is ready when all that are there answer.
      if (p.restore) for (let still = 0, end = Date.now() + 8000; still < 4 && Date.now() < end; await new Promise(r => setTimeout(r, 75))) {
        const tabs = [...w.tabs.values()], answers = await Promise.all(tabs.map(x => x.sessionId ? w.cdp.send("Page.getNavigationHistory", {}, x.sessionId, 2000).then(() => true, () => false) : false));
        still = tabs.length && answers.every(Boolean) ? still + 1 : 0;
      }
      audit.append({ actor: by, op: "window.open", identity: identity.id, window: w.id, outcome: "done", detail: { headless: !!p.headless, agentAudio: !!p.agentAudio } });
      await ctx.publish("realbrowser.window.opened", { windowId: w.id, identityId: identity.id, by }, { durable: false }).catch(() => undefined);
      await apps.launched(w);
      await refreshAccess();
      const again = reopen.get(identity.id);
      reopen.delete(identity.id);
      if (!p.url && again) await openPages(w, again);
      if (p.url && p.url !== "about:blank") {
        await driverOf(w).driver.navigate(p.url).catch(error => ctx.log.warn(`first page: ${(error as Error).message}`));
        w.release("Page", "driver");
      }
      return w;
    } catch (error) {
      await bridge?.close();
      throw error;
    }
  })();
  starting.set(identity.id, started);
  try { return await started; } finally { starting.delete(identity.id); }
}

/** Never two programs on one profile, and none that is older than what is in it. */
async function freeProfile(profile: string, file: string, name: string) {
  // One that was just closed may still be writing.
  for (const end = Date.now() + 4000; inUse(profile); await new Promise(r => setTimeout(r, 50))) if (Date.now() > end) throw fail("This browser is open already, but PKM does not hold it. Close its window first.", "IN_USE");
  clearLeft(profile);
  const back = goesBack(profile, file);
  if (back) throw fail(`This browser was last opened with version ${back.had}, and ${name} here is version ${back.is}. An older version could damage what is kept in it. Update ${name} first.`, "OLDER_VERSION");
}

/**
 * How he gets his own browser when he opens it: by hand only, as plain as the program itself. With control only when that is what he
 * set up: an agent may use it now, it pretends to be somewhere else (that takes the connection), or his own choice in the settings.
 */
async function opensByHand(i: Identity): Promise<boolean> {
  if (!hasDisplay() || apps.ownerOf(i.id) || i.id === searchIdentity()) return false;
  const e = i.emulation;
  if (e.country || e.locale || e.languages?.length || e.timezone || e.geolocation || e.userAgent) return false;
  if ((await settingsOf(current)).ownByHand === false) return false;
  return !grants.covers(i.id, "").agent && ![...permitted.values()].some(ids => ids.has(i.id));
}
const handStarting = new Map<string, Promise<unknown>>();
/** Asked twice at the same moment, it opens once. */
function startByHand(ctx: PluginContext, id: string, o: { restore?: boolean; urls?: string[]; was?: string } = {}): Promise<unknown> {
  const now = handStarting.get(id) ?? openByHand(ctx, id, o).finally(() => handStarting.delete(id));
  handStarting.set(id, now);
  return now;
}
async function openByHand(ctx: PluginContext, id: string, o: { restore?: boolean; urls?: string[]; was?: string }) {
  if (!hasDisplay()) throw fail("this PKM runs on a machine without a desktop, so it cannot show a browser window here", "NO_DISPLAY");
  const { identity, path: file, profile } = prepared(ctx, id), name = programOf(ctx.dataDir, identity).name;
  await freeProfile(profile, file, name);
  // Nothing is pretended: that would take the connection. The proxy he set stays, or sites would see another address.
  preparePreferences({ ...identity, emulation: identity.emulation.webrtc ? { webrtc: identity.emulation.webrtc } : {} }, profile, false);
  const password = identity.proxy ? await getPassword(ctx, id) : undefined, bridge = identity.proxy ? await detached.runInAsyncScope(() => startBridge(identity.proxy!, async () => password, m => ctx.log.warn(m))) : null;
  return hand.start(identity, { path: file, name }, profile, { ...o, bridge, passwordStore: passwordStore(false) });
}
/** Browsers that write down his last sign-ins before they open again. */
const saving = new Set<string>();
/** From a window that agents could use to one that is his alone, with the same pages. No agent has access to it afterwards. */
/** It is not broken off: an update waits until the pages are there. */
async function again<T>(fn: () => Promise<T>): Promise<T> { reopening++; work.look(); try { return await fn(); } finally { reopening--; work.look(); } }
const toHand = (ctx: PluginContext, id: string) => again(() => goByHand(ctx, id));
const toControl = (ctx: PluginContext, id: string, by: string) => again(() => goControlled(ctx, id, by));
async function goByHand(ctx: PluginContext, id: string) {
  const identity = store.get(id), w = runningOf(id);
  if (hand.get(id)) return;
  if (apps.ownerOf(id)) throw fail("this browser belongs to a plugin", "INVALID_ARGUMENT");
  if (!hasDisplay()) throw fail("this PKM runs on a machine without a desktop, so it cannot show a browser window here", "NO_DISPLAY");
  if (w && identity.burn) throw fail("closing this browser deletes it; it cannot be opened again by hand", "INVALID_ARGUMENT");
  await lists.pauseAll(id, "hand");
  // All of it is known here: written down before anything closes.
  let was: PageWindow[] = [];
  if (w && !w.options.headless) {
    const byWindow = new Map<number, PageWindow>();
    for (const p of await w.pages()) { let at = byWindow.get(p.window); if (!at) byWindow.set(p.window, at = { pages: [] }); at.pages.push({ url: p.url, ...(p.active ? { active: true } : {}) }); }
    was = [...byWindow.values()];
    book.write(id, { at: Date.now(), to: "hand", windows: was, missing: null });
  }
  stopAgents({ identityId: id });
  await refreshAccess();
  const urls = w?.options.headless ? pagesOf(w).urls : null;
  if (w) {
    // What was recorded until now is kept.
    await recorder.gone(w, "by hand only");
    repeats.gone(w);
    // The browser keeps its tab groups with its pages: none that speaks of agents may come back.
    for (const tab of control.hiddenTabs(w.id)) control.hide(w.id, tab, false);
    await w.label.changed().catch(() => undefined);
    await signInsWritten(prepared(ctx, id).profile, () => saving.add(id)).finally(() => saving.delete(id));
    await w.close();
    reopen.delete(id);
    await wroteAll(prepared(ctx, id).profile);
  }
  // What the browser itself would not bring back is opened with it.
  const { path: file, profile } = prepared(ctx, id), kept = urls || !w ? null : afterClosing(profile, store.folder(id), false), more = kept ? missing(pagesIn(was), pagesIn(kept)) : [];
  await startByHand(ctx, id, { ...(urls ? { urls } : w ? { restore: true, urls: more.filter(u => /^https?:/i.test(u)) } : {}), ...(w ? { was: w.id } : {}) });
  if (w && !urls) void detached.runInAsyncScope(() => compareByHand(ctx, store.get(id), file, profile, was, !!kept && !more.length)).catch(error => ctx.log.warn(`pages after opening again: ${(error as Error).message}`));
}
/** By hand only: compared by the browser's own file, where that can be read while it runs; what is missing is opened once more. */
async function compareByHand(ctx: PluginContext, identity: Identity, file: string, profile: string, was: PageWindow[], expected: boolean) {
  const program = programOf(ctx.dataDir, identity).id;
  let miss: string[] | null = null;
  for (let n = 0, asked = false; n < 40 && hand.get(identity.id); n++) {
    await new Promise(r => setTimeout(r, 500));
    const now = openNow(profile);
    if (!now) { if (n > 12) break; continue; }
    miss = missing(pagesIn(was), pagesIn(now));
    if (!miss.length) break;
    if (n > 16 && !asked) { asked = true; hand.more(file, identity, miss); }
  }
  const kept = book.get(identity.id);
  if (kept?.to !== "hand") return;
  // (Windows: nobody can read it while the browser runs. What its file held is what it brings back, when it was seen to do so.)
  if (miss?.length === 0 || miss === null && expected && restores()[program]) book.done(identity.id); else book.write(identity.id, { ...kept, missing: miss });
  void ctx.publish("realbrowser.window.opened", { identityId: identity.id, byHand: true }, { durable: false }).catch(() => undefined);
}
/** With control: every tab is known. What is missing is opened by its address, in one more window where a whole one is missing. */
async function compareControlled(w: BrowserWindow, was: PageWindow[] | null) {
  const id = w.identity.id, program = programOf(current.dataDir, w.identity).id;
  if (!was) { book.write(id, { at: Date.now(), to: "control", windows: [], missing: null }); return; }
  const wanted = pagesIn(was), look = async () => missing(wanted, await w.pages());
  let miss = await look();
  for (const end = Date.now() + 5000; miss.length && Date.now() < end; miss = await look()) await new Promise(r => setTimeout(r, 200));
  restored(program, !miss.length);
  if (miss.length) {
    current.log.warn(`${miss.length} of ${wanted.length} pages did not come back by themselves (${program}); opened by their addresses`);
    const left = [...miss];
    for (const one of was) {
      const own = pagesIn([one]).filter(p => { const i = left.indexOf(p.url); if (i >= 0) left.splice(i, 1); return i >= 0; }), whole = was.length > 1 && own.length === pagesIn([one]).length;
      for (const [n, p] of own.entries()) await w.newTab(p.url, n || !whole ? { background: true } : { window: true }).catch(() => undefined);
    }
    for (const end = Date.now() + 5000; (miss = await look()).length && Date.now() < end;) await new Promise(r => setTimeout(r, 200));
  }
  if (miss.length) book.write(id, { at: Date.now(), to: "control", windows: was, missing: miss }); else book.done(id);
}
/** Agents are let in: closed, and opened again with the same pages, so that it can be controlled. */
async function goControlled(ctx: PluginContext, id: string, by: string) {
  if (!hand.get(id)) return null;
  if (store.get(id).burn) throw fail("Closing this browser deletes it, so it cannot open again. Close it yourself first.", "INVALID_ARGUMENT");
  const profile = hand.profileOf(id)!, early: Array<PageWindow[] | null> = [], oneByOne = await hand.close(id, true, () => early.push(openNow(profile)), () => saving.add(id)).finally(() => saving.delete(id));
  let was = afterClosing(profile, store.folder(id), oneByOne);
  // Where its file could be read before: nothing that stood there may be missing in what it left behind.
  for (const list of early) if (list && (!was || missing(pagesIn(list), pagesIn(was)).length)) { const more = was ? missing(pagesIn(list), pagesIn(was)) : null; was = more ? [...was!, { pages: more.map(url => ({ url })) }] : list; }
  if (was) book.write(id, { at: Date.now(), to: "control", windows: was, missing: null });
  const w = await launch(ctx, { identity: id, restore: true }, by);
  await compareControlled(w, was).catch(error => ctx.log.warn(`pages after opening again: ${(error as Error).message}`));
  return w;
}
/** The window to record or repeat steps in: that takes control, so one that was by hand only is opened again, and a closed one is opened. */
async function reachable(ctx: PluginContext, p: { window?: unknown; identity?: unknown }, by: string): Promise<BrowserWindow> {
  if (p.window || !p.identity) return windowOf(p.window);
  const { id } = store.get(String(p.identity));
  return await toControl(ctx, id, by) ?? runningOf(id) ?? launch(ctx, { identity: id, headless: !hasDisplay() }, by);
}
function forgetPrivate(id: string) {
  let i: Identity | null = null;
  try { i = store.get(id); } catch { return; }
  if (i.burn) burnt(current, i);
}

/** Pages of hidden browsers PKM closed or restarted itself, for the next time they open (in memory only). */
interface Pages { urls: string[]; active: number; hidden: boolean[] }
const reopen = new Map<string, Pages>();
const pagesOf = (w: BrowserWindow): Pages => {
  const tabs = w.listTabs().filter(t => navigable(t.url) && t.url !== "about:blank");
  return { urls: tabs.map(t => t.url), active: Math.max(0, tabs.findIndex(t => t.active)), hidden: tabs.map(t => t.hidden) };
};
async function openPages(w: BrowserWindow, { urls, active, hidden }: Pages) {
  for (const [n, url] of urls.entries()) {
    if (n) { await w.newTab(url, { hidden: hidden[n] }); continue; }
    if (hidden[0]) w.hide(w.sessionOf().targetId, true);
    await w.cdp.send("Page.navigate", { url }, w.sessionOf().sessionId, 10_000).catch(() => undefined);
  }
  const front = w.listTabs()[active];
  if (urls.length > 1 && front) await w.activate(front.targetId).catch(() => undefined);
}

/**
 * An update of this plugin while browsers are open. PKM starts the new version in the same run of PKM and leaves the programs of
 * the old one running: they are taken over as they are, with everything the user is signed in to. What cannot go on is opened again.
 */
interface Handover { pkm: number; windows: HandedOver[]; again: Array<{ identity: string; pages: Pages }>; /** By hand, but through PKM's proxy, which ends with this version. */ hand?: string[] }
/** They go on without this version. */
const handed = new Set<string>();
const handoverFile = (ctx: PluginContext) => path.join(ctx.dataDir, "handover.json");
async function handOver(ctx: PluginContext) {
  const file: Handover = { pkm: process.ppid, windows: [], again: [] };
  await Promise.all([...windows.values()].map(async w => {
    if (!apps.ownerOf(w.identity.id)) {
      const h = await w.letGo().catch(() => null);
      if (h) { handed.add(w.id); file.windows.push(h); return; }
      if (w.alive && !w.options.headless) file.again.push({ identity: w.identity.id, pages: pagesOf(w) });
    }
    await w.kill().catch(() => undefined);
  }));
  file.hand = await hand.letGo();
  if (file.windows.length || file.again.length || file.hand.length) fs.writeFileSync(handoverFile(ctx), JSON.stringify(file), { mode: 0o600 });
}
/** Returns the identities whose windows go on. */
async function takeOver(ctx: PluginContext): Promise<Set<string>> {
  let file: Handover | null = null;
  try { file = JSON.parse(fs.readFileSync(handoverFile(ctx), "utf8")); } catch { /* nothing was open */ }
  fs.rmSync(handoverFile(ctx), { force: true });
  const { processes } = await ctx.call<{ processes: Array<{ process: string; running: boolean }> }>("pkm.process", "list", {}, { deadlineMs: 5000 }).catch(() => ({ processes: [] })), kept = new Set<string>();
  const running = new Set(processes.filter(p => p.running).map(p => p.process)), same = file?.pkm === process.ppid;
  const on = (same ? file!.windows : []).filter(h => running.delete(h.process));
  for (const h of on) {
    kept.add(h.identity);
    // Only when this version runs may it read what the browser says. Whoever wants this browser until then waits.
    const taken = new Promise(r => setTimeout(r, 20)).then(() => BrowserWindow.adopt(ctx, store.get(h.identity), h)).then(w => {
      wire(ctx, w);
      audit.append({ actor: "system", op: "window.kept", identity: h.identity, window: w.id, outcome: "done", detail: { why: "update" } });
      void refreshAccess();
      return w;
    });
    starting.set(h.identity, taken);
    void taken.catch(error => ctx.log.warn(`a window could not go on after the update: ${(error as Error).message}`)).finally(() => starting.delete(h.identity));
  }
  // Nobody holds these any more.
  for (const process of running) await ctx.call("pkm.process", "kill", { process, signal: "KILL" }, { deadlineMs: 5000 }).catch(() => undefined);
  if (same && file!.hand?.length) setTimeout(() => { for (const id of file!.hand!) void startByHand(ctx, id, { restore: true }).catch(error => ctx.log.warn(`a window could not be opened again after the update: ${(error as Error).message}`)); }, 500);
  if (same && file!.again.length) setTimeout(() => {
    for (const { identity, pages } of file!.again) {
      reopen.set(identity, pages);
      void launch(ctx, { identity }, "system").catch(error => { reopen.delete(identity); ctx.log.warn(`a window could not be opened again after the update: ${(error as Error).message}`); });
    }
  }, 500);
  return kept;
}

/** What PKM did with a hidden browser on its own, for its Details. */
const notes = new Map<string, { at: number; what: "restarted" | "closed" | "too-large"; bytes: number | null }>();
const restarting = new Set<string>();
const memory = new Map<string, { overSince: number | null; lastRestart: number; settled?: number | null; since?: number }>();

/** Close a hidden browser and open it again with the same profile, window id, grants and pages. */
async function restartHidden(ctx: PluginContext, w: BrowserWindow, bytes: number | null) {
  const identity = w.identity.id, pages = pagesOf(w), session = (await w.cookies()).filter(c => !(c.expires > 0));
  restarting.add(w.id);
  try { await w.close(); } finally { restarting.delete(w.id); }
  reopen.delete(identity);
  const next = await launch(ctx, { identity, headless: true, windowId: w.id, agentAudio: !!w.options.tabCapture }, "system");
  // Sign-ins that last "until the browser closes" survive this: the user did not close it.
  if (session.length) await next.setCookies(session).catch(() => undefined);
  await openPages(next, pages);
  next.lastUse = w.lastUse;
  notes.set(identity, { at: Date.now(), what: "restarted", bytes });
  audit.append({ actor: "system", op: "window.restarted", identity, window: w.id, outcome: "done", detail: { bytes } });
}

async function mayInterrupt(w: BrowserWindow): Promise<boolean> {
  const now = control.state(w.id);
  if (control.busy(w.id).length || now.recording || [...now.tabs.values()].some(a => a.busy) || [...handoffs.keys()].some(k => k.startsWith(`${w.id}:`))
    || [...views.keys()].some(k => k.startsWith(`${w.id}:`)) || [...w.downloads.values()].some(d => d.state === "inProgress")) return false;
  const pages = await Promise.all([...w.tabs.keys()].map(tab => inPage(w, tab, occupied).catch(() => true)));
  return !pages.some(Boolean);
}

/** Hidden browsers must not grow or stay for ever unseen (memory.ts). A private one is never closed for the user: it would be gone. */
async function tendHidden(ctx: PluginContext) {
  for (const w of [...windows.values()]) {
    if (!w.alive || !w.options.headless || w.identity.burn) continue;
    if (apps.keeps(w.identity.id)) { await tendApp(ctx, w); continue; }
    const bytes = await browserMemory(w.cdp, HIDDEN_LIMIT).catch(() => null), now = Date.now(), m = memory.get(w.id) ?? { overSince: null, lastRestart: 0 };
    m.overSince = bytes !== null && bytes > HIDDEN_LIMIT ? m.overSince ?? now : null;
    memory.set(w.id, m);
    const what = judge({ bytes, ...m, lastUse: w.lastUse, granted: accessUntil(w) !== null }, now);
    if (what === "keep" || !await mayInterrupt(w)) continue;
    if (what === "restart") {
      m.lastRestart = now; m.overSince = null;
      await restartHidden(ctx, w, bytes).catch(error => ctx.log.warn(`restart of a hidden browser: ${(error as Error).message}`));
      memory.set(w.id, m);
    } else {
      reopen.set(w.identity.id, pagesOf(w));
      notes.set(w.identity.id, { at: now, what: "closed", bytes });
      await w.close();
    }
  }
}

/** The hidden browser of another plugin: see `judgeApp`. */
async function tendApp(ctx: PluginContext, w: BrowserWindow) {
  const now = Date.now(), m = memory.get(w.id) ?? { overSince: null, lastRestart: 0 };
  memory.set(w.id, m);
  if (m.since !== w.startedAt) { m.since = w.startedAt; m.settled = undefined; m.overSince = null; }
  await apps.tend(w);
  const settle = m.settled === undefined && now - w.startedAt >= SETTLED_MS;
  const bytes = await browserMemory(w.cdp, settle ? 0 : appLimit(m.settled ?? null)).catch(() => null);
  if (settle) m.settled = bytes;
  m.overSince = bytes !== null && bytes > appLimit(m.settled ?? null) ? m.overSince ?? now : null;
  const what = judgeApp(m, now);
  if (what === "keep" || apps.writing(w) || !await mayInterrupt(w)) return;
  notes.set(w.identity.id, { at: now, what: what === "stop" ? "too-large" : "restarted", bytes });
  if (what === "stop") return apps.stop(w, bytes);
  m.lastRestart = now;
  await restartHidden(ctx, w, bytes).catch(error => ctx.log.warn(`restart of a hidden browser: ${(error as Error).message}`));
  memory.set(w.id, m);
}

function onWindowClosed(ctx: PluginContext, w: BrowserWindow) {
  windows.delete(w.id);
  void recorder.gone(w, "the browser was closed");
  repeats.gone(w);
  jobs.look();
  if (!restarting.has(w.id)) memory.delete(w.id);
  for (const key of [...handoffs.keys()]) if (key.startsWith(`${w.id}:`)) handoffs.delete(key);
  for (const key of [...drivers.keys()]) if (key.startsWith(`${w.id}:`)) drivers.delete(key);
  for (const [id, c] of captures) if (c.windowId === w.id) void stopCapture(id);
  if (restarting.has(w.id)) return;
  grants.revoke({ windowId: w.id });
  audit.append({ actor: "system", op: "window.closed", identity: w.identity.id, window: w.id, outcome: "done" });
  void ctx.publish("realbrowser.window.closed", { windowId: w.id, identityId: w.identity.id }, { durable: false }).catch(() => undefined);
  let identity: Identity | null = null;
  try { identity = store.get(w.identity.id); } catch { /* deleted meanwhile */ }
  if (identity?.burn) burnt(ctx, identity);
}
/** Burn after use: the profile, the identity and its proxy secret are gone with the window. */
function burnt(ctx: PluginContext, identity: Identity) {
  try { store.delete(identity.id); } catch { /* already gone */ }
  logs.delete(identity.id);
  marks.delete(identity.id);
  void ctx.call("pkm.secrets", "delete", { key: secretKey(identity.id) }).catch(() => undefined);
  grants.revoke({ identityId: identity.id });
  audit.append({ actor: "system", op: "identity.burned", identity: identity.id, outcome: "done" });
}

let secretService: boolean | null = null;
/** Linux without a Secret Service (servers, minimal desktops) and headless windows: Chromium's basic cookie store. */
function passwordStore(headless: boolean): "basic" | undefined {
  if (process.platform !== "linux") return undefined;
  if (headless) return "basic";
  secretService ??= linuxSecretService((cmd, args) => {
    const r = runProcessSync(cmd, args, { timeoutMs: 2000 });
    return r.status === 0 ? r.stdout.toString("utf8") : null;
  });
  return secretService ? undefined : "basic";
}

/** A short-lived headless instance of a closed identity, for cookie import/export (cookie stores are encrypted). */
async function withIdentity<T>(ctx: PluginContext, id: string, fn: (w: BrowserWindow) => Promise<T>): Promise<T> {
  const running = [...windows.values()].find(w => w.identity.id === id && w.alive);
  if (running) return fn(running);
  if (hand.get(id)) throw fail("This browser is open by hand only, so PKM cannot look into it. Close it first.", "BY_HAND");
  const ready = prepared(ctx, id);
  await freeProfile(ready.profile, ready.path, programOf(ctx.dataDir, ready.identity).name);
  const w = await BrowserWindow.launch(ctx, { ...ready.identity, proxy: null }, ready.path, ready.profile, { headless: true, passwordStore: passwordStore(true) }, null);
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

const lineOf = (i: Identity, kind: GrantKind) => ({ action: "realbrowser.access", resource: namesOf(i)[0], with: { kind } });
/** What a call of an agent needs; from then on it may use the window by that. */
async function need(w: BrowserWindow, kind: GrantKind) {
  apps.refuseAgents(w.identity.id);
  const call = currentCall(), known = kind === "control" ? call?.lease?.permit : undefined, permit = known?.holds() ? known : await mayUse(w.identity, w.id, kind);
  if (permit) { if (call && !call.lease) begin(w, call, permit); return; }
  void w.ctx.publish("realbrowser.access.requested", { windowId: w.id, identityId: w.identity.id, kind }, { durable: false }).catch(() => undefined);
  throw new AccessError(`the user has not let agents ${kind === "control" ? "use" : kind === "audio" ? "use the audio of" : "see the cookies of"} this window; `
    + `PKM asks them (identity "${w.identity.name}")`, { identityId: w.identity.id, windowId: w.id, kind, line: lineOf(w.identity, kind) });
}

/** Longer than any single call of an agent or the user (at most 60 s). */
const DRIVER_HOLD_MS = 90_000;
function driverOf(w: BrowserWindow, targetId?: string) {
  const { targetId: id, sessionId } = w.sessionOf(targetId);
  const key = `${w.id}:${id}`;
  let d = drivers.get(key);
  if (!d || d.sessionId !== sessionId) { d = new Driver(w.cdp, sessionId); drivers.set(key, d); }
  w.hold("Page", "driver", DRIVER_HOLD_MS); // it follows navigations
  return { driver: d, targetId: id, key };
}

const text = (value: unknown, extra: Array<Record<string, unknown>> = []) => ({ content: [{ type: "text", text: JSON.stringify(value) }, ...extra] });

/** Needs of a page in the words of attend.ts. */
const needOf = (kind: string): Need => kind === "captcha" ? "check" : ["consent", "login", "mfa", "payment", "check"].includes(kind) ? kind as Need : "requested";
async function enterHandoff(ctx: PluginContext, w: BrowserWindow, key: string, kind: string, reason: string, d: Driver, other?: { id: string; name: string }, from = currentCall()?.actor) {
  const knownAt = Date.now();
  const info = await d.info().catch(() => ({ url: "", title: "" }));
  const h = { kind, reason, url: info.url, at: Date.now() };
  handoffs.set(key, h);
  // The user is told at once, except when it was him who took the tab.
  if (kind !== "user") await attend.needed({ window: w.id, tab: key.split(":")[1], url: info.url, kind: needOf(kind), ...(needOf(kind) === "requested" ? { reason } : {}), from: whoIs(from ?? "an agent"), knownAt, ...(other ? { other } : {}) });
  await ctx.publish("realbrowser.handoff", { windowId: w.id, tab: key.split(":")[1], ...h }, { durable: false }).catch(() => undefined);
  return h;
}

/**
 * Until 0.9 two settings could switch off, for ever, that he is asked before something is submitted, sent, bought or deleted, and that
 * sign-ins, codes, payments and checks are his. The rule "the user drives, PKM assists" leaves no such setting: both are gone and
 * always on. Who had taken something away is told once, in one sentence, with what to use instead.
 */
const GONE: Record<string, Record<string, [string, string]>> = {
  confirm: { submit: ["submits", "提交"], send: ["sends", "发送"], purchase: ["buys", "购买"], delete: ["deletes", "删除"] },
  takeover: { login: ["signs in", "登录"], mfa: ["enters a code", "输入验证码"], payment: ["pays", "付款"], captcha: ["gets past a check for people", "通过真人验证"] },
};
const ALWAYS = "pkm.realbrowser/always-asked";
async function dropOldSettings(ctx: PluginContext) {
  // What was stored comes back with `settings.changed`, once: then it is gone there too.
  for (const key of Object.keys(GONE)) await ctx.call("pkm.settings", "reset", { key: `${ctx.id}/${key}` }, { deadlineMs: 10_000 }).catch(() => undefined);
}
async function wasSwitchedOff(ctx: PluginContext, key: string, previous: unknown) {
  const words = GONE[key.replace(`${ctx.id}/`, "")];
  if (!words || !Array.isArray(previous)) return;
  const off = Object.keys(words).filter(k => !previous.includes(k));
  if (!off.length) return;
  audit.append({ actor: "system", op: "setting.restored", outcome: "done", detail: { key, restored: off } });
  const list = (i: 0 | 1, and: string, comma: string) => off.map(k => words[k][i]).join(comma).replace(new RegExp(`${comma}([^${comma.trim()}]*)$`), `${and}$1`);
  const en = `PKM asks you again before an agent ${list(0, " or ", ", ")}: no setting can switch that off any more, so that nothing happens without you.`, zh = `智能体${list(1, "或", "、")}之前，PKM 会再次询问你：任何设置都不能再关闭它，这样没有你就不会发生任何事。`;
  const instead = { en: "For fewer questions, allow it on the question itself for one task or for a time, or click “OK for the rest” in a job.", "zh-hans": "想少被询问：在询问时选择允许用于一个任务或一段时间，或在任务中点击“其余都可以”。" };
  await attentionOf(ctx).raise({ key: ALWAYS, view: "pkm.realbrowser/browser", severity: "info", requiresAction: true, reason: { en: en.slice(0, 200), "zh-hans": zh }, todo: instead,
    ask: { kind: "continue", title: { en: "Asking is on again", "zh-hans": "已恢复询问" }, essence: { en, "zh-hans": zh }, from: { name: { en: "Real Browser", "zh-hans": "真实浏览器" } }, context: [{ type: "text", text: instead }],
      actions: [{ id: "ok", label: { en: "OK", "zh-hans": "好的" }, style: "plain", remote: "tap", detailsFirst: false }] } } as AttentionItem);
}

/** Pages whose cookie question was looked for: by when they were made. */
const askedAbout = new Map<string, number>();
/** His standing answer, where an agent opens or works in a page. Null: he gave none, or nothing was asked. */
async function cookiesIn(w: BrowserWindow, tab: string): Promise<Answered | null> {
  const choice = store.get(w.identity.id).cookieAnswer, session = w.tabs.get(tab)?.sessionId, call = currentCall();
  if (!isAnswer(choice) || !session) return null;
  const key = `${w.id}:${tab}`, made = Number((await w.cdp.send("Runtime.evaluate", { expression: "location.protocol.startsWith('http') ? performance.timeOrigin : 0", returnByValue: true }, session, 3000).catch(() => null))?.result?.value) || 0;
  if (!made) return null;
  const known = askedAbout.get(key) === made;
  askedAbout.set(key, made);
  if (askedAbout.size > 500) askedAbout.delete(askedAbout.keys().next().value!);
  const r = await answerCookies(w, tab, choice, { once: known, check: () => call?.lease?.check() });
  // Neither the address nor its words: they are in the result, and in the browser's own history.
  if (r) audit.append({ actor: call?.actor ?? "system", op: "cookies.answered", identity: w.identity.id, window: w.id, tab, outcome: r.closed ? "done" : r.answered ? "failed" : "left", detail: { answer: choice, by: r.by ?? null, closed: r.closed } });
  return r;
}
const COOKIES_ASK = "pkm.realbrowser/cookie-answer:";
/** Once, for the browser that only reads: whether he wants to answer cookie questions there for good. */
async function offerCookies(identity: Identity) {
  let kept: any = {}; try { kept = JSON.parse(fs.readFileSync(searchFile(current), "utf8")); } catch { /* another browser was chosen */ }
  if (identity.id !== searchIdentity() || isAnswer(identity.cookieAnswer) || kept.offered?.includes(identity.id)) return;
  fs.writeFileSync(searchFile(current), JSON.stringify({ ...kept, offered: [...kept.offered ?? [], identity.id] }), { mode: 0o600 });
  const en = `Sites ask about cookies in the browser “${identity.name}”. What shall PKM answer there from now on?`, zh = `在浏览器“${identity.name}”里，网站会询问 Cookie。以后 PKM 该怎么替您回答？`;
  const plain = (id: string, a: string, b: string) => ({ id, label: { en: a, "zh-hans": b }, style: "plain" as const, remote: "tap" as const, detailsFirst: false });
  await attentionOf(current).raise({ key: COOKIES_ASK + identity.id, view: "pkm.realbrowser/browser", severity: "info", requiresAction: true, reason: { en: en.slice(0, 200), "zh-hans": zh }, todo: { en: "You can change it at any time: My browser › Privacy.", "zh-hans": "随时可以更改：我的浏览器 › 隐私。" },
    ask: { kind: "continue", title: { en: "Cookie questions", "zh-hans": "Cookie 询问" }, essence: { en, "zh-hans": zh }, from: { name: { en: "Real Browser", "zh-hans": "真实浏览器" } }, context: [{ type: "text", text: { en: "You can change it at any time: My browser › Privacy.", "zh-hans": "随时可以更改：我的浏览器 › 隐私。" } }],
      actions: [plain("necessary", "Only necessary", "只允许必要的"), plain("all", "Allow all", "全部允许"), plain("ask", "Ask me", "每次问我")] } } as AttentionItem);
}
async function cookiesChosen(key: string, action: string) {
  const id = key.slice(COOKIES_ASK.length);
  await attentionOf(current).clear(key).catch(() => undefined);
  try { store.get(id); } catch { return; }
  if (isAnswer(action)) { store.update(id, { cookieAnswer: action }); audit.append({ actor: "user:local", op: "cookies.answer", identity: id, outcome: "done", detail: { answer: action } }); }
}

const attend = new Attend({
  ctx: () => current,
  front: async (window, tab) => { const w = windowOf(window); if (w.options.headless || !w.tabs.has(tab)) return false; await asPkm(() => w.front(tab)); return true; },
  still: async (window, tab, kind) => {
    const w = windows.get(window), session = w?.tabs.get(tab)?.sessionId;
    if (!w?.alive || !w.tabs.has(tab)) return "gone";
    if (!session || control.isHidden(window, tab) || kind === "requested") return "unknown";
    return asPkm(async () => {
      const d = new Driver(w.cdp, session);
      if (!await d.evaluate(() => document.readyState === "complete" && !!document.body?.innerText.trim())) return "unknown";
      const stop = await d.evaluateRead(stopsHere), page = stop ? null : await d.detect();
      return stop ? needOf(stop.kind === "blocked" ? "check" : stop.kind) : page ? needOf(page.kind) : null;
    });
  },
  over: (window, tab) => { if (handoffs.get(`${window}:${tab}`)?.kind !== "user") handoffs.delete(`${window}:${tab}`); },
  other: id => search.use(id),
  canByHand: window => { const w = windows.get(window); return hasDisplay() && !!w && !w.identity.burn && !apps.ownerOf(w.identity.id); },
  byHand: async window => { const w = windowOf(window); await withDeadline(null, () => toHand(current, w.identity.id)); },
  audit: e => { const w = windows.get(e.window); audit.append({ actor: "system", op: e.op, identity: w?.identity.id, window: e.window, tab: e.tab, outcome: e.outcome, detail: e.detail }); },
});

// ---- web search -------------------------------------------------------------------------------------------------------

/** The one yes for searching the web and reading pages, for one agent: an hour here; for a task, a time or always PKM keeps it. */
const SEARCH_MINUTES = 60;
const searchYes = new Map<string, number>(), searchAsks = new Map<string, { id: string; state: "pending" | "denied"; at: number }>(), searchBy = new Map<By, { identity: string; actor: string }>();
const searchFile = (ctx: PluginContext) => path.join(ctx.dataDir, "search.json");
/** Agents outside share one actor; which of them it is, PKM says as the origin. */
const askerOf = (call: CallInfo) => call.origin ?? actorOf(call);
async function maySearch(call: CallInfo, identity: Identity | null, named: string) {
  const actor = askerOf(call), by = `search:${actor}` as const;
  if (isUser(call)) return { permit: { by, holds: () => true } };
  if (identity && grants.find(identity.id, null, "control")) return { permit: { by: "grant" as const, holds: () => !!grants.find(identity.id, null, "control") } };
  if ((searchYes.get(actor) ?? 0) > Date.now()) return { permit: { by, holds: () => (searchYes.get(actor) ?? 0) > Date.now() } };
  const line = { action: "realbrowser.search", resource: "web", arguments: { reads: "only", browser: identity && named ? identity.name : "Search" } }, home = identity?.id ?? "";
  // Also with an older PKM: a rule of the user's may forbid it.
  if ((await current.call<AuthorizeResult>("pkm.authorize", "check", { ...line, readOnly: false }, { deadlineMs: 5000 }).catch(() => null))?.decision === "deny") throw fail("a rule of the user's does not let you search the web", "ACCESS_DENIED");
  const covered = await permissions.covers(line.action, line.resource, line.arguments);
  if (covered) {
    if (permissions.stoppedHere(home, covered.by)) throw fail("the user stopped agents in this browser; do not ask again now", "ACCESS_ENDED");
    if (covered.by !== "rule") searchBy.set(covered.by, { identity: home, actor });
    return { permit: permissions.permit(home, covered.by) };
  }
  const asked = searchAsks.get(actor), waiting = (id: string) => ({ reply: { status: "approval-required", approvalId: id, reason: "the user is asked once whether you may search the web and read pages", hint: "call again when they allowed it; until then do something else" } });
  if (asked?.state === "pending") return waiting(asked.id);
  if (asked && Date.now() - asked.at < NO_AGAIN_MS) throw fail("the user does not let you search the web; do not ask again now", "ACCESS_DENIED");
  const name = whoIs(actor), own = identity && named;
  const where = { en: own ? `In your browser “${identity.name}”, with the sign-ins it has.` : "In a browser of its own named “Search”, without your sign-ins.", "zh-hans": own ? `使用你的浏览器“${identity.name}”及其中的登录状态。` : "使用一个名为“Search”的独立浏览器，不含你的登录。" };
  const title = `${name} wants to search the web and read pages, for ${SEARCH_MINUTES} min`, a = await current.call<{ id: string }>("pkm.approvals", "request", { ...line, title, timeoutMs: 60 * 60_000,
    detail: { title: { en: title, "zh-hans": `${name} 想要搜索网页并阅读页面，${SEARCH_MINUTES} 分钟` }, feature: { en: "Real Browser", "zh-hans": "真实浏览器" },
      action: { en: `${where.en} Any query; you see each one typed. It only reads: nothing is filled in, sent or bought. Checks for people are left to you.`, "zh-hans": `${where["zh-hans"]}任何搜索词都可以，你能看到每次输入。只读：不填写、不发送、不购买。真人验证由你来做。` },
      kind: "read", grant: "read", askedBy: { kind: "agent", name, names: { en: name, "zh-hans": name } }, lasts: "minutes", lastsMinutes: SEARCH_MINUTES } });
  searchAsks.set(actor, { id: a.id, state: "pending", at: Date.now() });
  return waiting(a.id);
}
async function searchDecided(ctx: PluginContext, a: { id?: string; state?: string }) {
  const [actor] = [...searchAsks].find(([, x]) => x.id === a.id) ?? [];
  if (!actor || !a.state || a.state === "pending") return;
  if (a.state === "denied") { searchAsks.set(actor, { id: a.id!, state: "denied", at: Date.now() }); return; }
  searchAsks.delete(actor);
  if (a.state !== "approved") return;
  const said = await answered(ctx, a.id);
  if (said.permission) return;
  searchYes.set(actor, Date.now() + SEARCH_MINUTES * 60_000);
  permissions.keeps(said.asker, () => endSearch(actor));
}
function endSearch(actor: string) { if (!searchYes.delete(actor)) return; for (const w of windows.values()) leave(w, `search:${actor}`); search.forget(actor); void refreshAccess(); }

const searchHost: SearchHost = {
  cookies: (w, tab) => cookiesIn(w, tab), offerCookies: w => offerCookies(store.get(w.identity.id)), answers: w => isAnswer(store.get(w.identity.id).cookieAnswer),
  settings: async () => settingsOf(current),
  allowed: maySearch,
  identity: async (named, make) => {
    const mine = store.list().filter(i => !apps.ownerOf(i.id));
    if (named.trim()) {
      const i = mine.find(i => i.id === named.trim()) ?? mine.find(i => i.name.toLowerCase() === named.trim().toLowerCase());
      if (!i) throw fail(`the browser "${named.trim()}" the user chose for searching does not exist (Settings › Real Browser)`, "NO_BROWSER");
      return i;
    }
    let id = ""; try { id = JSON.parse(fs.readFileSync(searchFile(current), "utf8")).identity; } catch { /* not made yet */ }
    const there = mine.find(i => i.id === id);
    if (there || !make) return there ?? null;
    const made = store.create({ ...await engineFor(current, false), name: "Search" });
    let kept = {}; try { kept = JSON.parse(fs.readFileSync(searchFile(current), "utf8")); } catch { /* the first */ }
    fs.writeFileSync(searchFile(current), JSON.stringify({ ...kept, identity: made.id }), { mode: 0o600 });
    audit.append({ actor: "system", op: "identity.created", identity: made.id, outcome: "done", detail: { for: "search" } });
    return made;
  },
  window: async (identity, permit, actor) => {
    const open = [...windows.values()].find(x => x.identity.id === identity.id && x.alive), w = open ?? await asPkm(() => launch(current, { identity: identity.id, headless: !hasDisplay() }, actor));
    begin(w, currentCall()!, permit);
    return { w, opened: !open };
  },
  driver: (w, tab) => driverOf(w, tab).driver,
  handoff: async (w, tab, kind, words, from, other) => { await enterHandoff(current, w, `${w.id}:${tab}`, kind === "check" ? "captcha" : kind, words, driverOf(w, tab).driver, other, from); return attend.find(w.id, tab)!; },
  waiting: (w, tab) => attend.find(w.id, tab),
  site: (w, call, url, approval) => siteCheck(current, w, call, url, approval),
  siteAllowed: (identity, host) => siteApprovals.has(identity, siteOf(`http://${host}`) ?? host),
};
const search = new Search(() => current, searchHost);

// ---- lists of pages ---------------------------------------------------------------------------------------------------

const lists: PageLists = new PageLists({
  folder: id => store.folder(id), identities: () => store.list().map(i => i.id),
  window: async l => {
    const open = runningOf(l.identity);
    return open ?? await detached.runInAsyncScope(() => asPkm(() => launch(current, { identity: l.identity, headless: !hasDisplay() }, l.actor)));
  },
  running: id => runningOf(id),
  read: (w, url, how) => detached.runInAsyncScope(() => asPkm(() => search.readOne(w, url, how))),
  local: (l, host, address = "") => !l.actor.startsWith("user:") && (privateHost(host) || !!address && privateHost(address)) && !siteApprovals.has(l.identity, siteOf(`http://${host}`) ?? host),
  here: (w, tab, max) => asPkm(() => search.readHere(w, tab, max)),
  show: async (w, url) => { const tab = await asPkm(() => w.newTab(url)); await asPkm(() => w.front(tab)); return tab; },
  go: async (w, tab, url) => { await asPkm(() => driverOf(w, tab).driver.navigate(url)); },
  close: async (w, tab) => { if (w.tabs.size > 1) await asPkm(() => w.closeTab(tab)); },
  works: (w, l, on) => { if (on) control.attach(w.id, `list-${l.id}`, { plugin: "pkm.realbrowser", actor: l.actor, ms: 60_000, by: `list:${l.id}` }); else control.detach(w.id, `list-${l.id}`, "pkm.realbrowser"); },
  changed: () => work.look(),
  ended: l => {
    const s = lists.summary(l), yours = s.counts.yours;
    audit.append({ actor: l.actor, op: "list.done", identity: l.identity, outcome: "done", detail: { pages: s.pages, ...s.counts } });
    void attentionOf(current).raise({ key: LIST_DONE + l.id, view: "pkm.realbrowser/browser", severity: "info",
      reason: { en: `“${l.name.slice(0, 60)}”: ${s.counts.read} of ${s.pages} pages read${yours ? `, ${yours} wait for you` : ""}.`, "zh-hans": `“${l.name.slice(0, 60)}”：已读 ${s.counts.read}/${s.pages} 个网页${yours ? `，${yours} 个等您处理` : ""}。` },
      todo: { en: "My browser › Lists. What waits can also be skipped.", "zh-hans": "我的浏览器 › 列表。等待处理的也可以跳过。" } } as AttentionItem).catch(() => undefined);
  },
  log: words => current.log.warn(words),
});
const LIST_DONE = "pkm.realbrowser/list:";
const urlsOf = (p: any) => { const { urls, ...rest } = addressesIn(Array.isArray(p.urls) ? p.urls.map(String).join("\n") : String(p.text ?? ""), p.table === true); if (!urls.length) throw fail("there is no web address in it", "INVALID_ARGUMENT"); return { urls, ...rest }; };
const listName = (v: unknown, urls: string[]) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || `${new Date().toISOString().slice(0, 10)}, ${urls.length} pages`;
/** One question for the whole list, bound to exactly these addresses. */
async function mayList(call: CallInfo, identity: Identity | null, browser: string, urls: string[], approval?: string) {
  if (isUser(call) || identity && grants.anySite(identity.id, null)) return null;
  const sites = [...new Set(urls.map(u => siteOf(u)!))], n = urls.length, some = sites.slice(0, 12).join(", ") + (sites.length > 12 ? ` … (+${sites.length - 12})` : ""), name = whoIs(askerOf(call)), own = identity && browser;
  const where = { en: own ? `In your browser “${identity.name}”, with the sign-ins it has.` : "In a browser of its own named “Search”, without your sign-ins.", "zh-hans": own ? `使用您的浏览器“${identity.name}”及其中的登录状态。` : "使用一个名为“Search”的独立浏览器，不含您的登录。" };
  const title = `${name} wants to read ${n} pages on ${sites.length} sites`, line = { pages: n, sites: sites.length, browser: identity?.name ?? "Search" };
  const d = await current.call<AuthorizeResult>("pkm.authorize", "check", { action: "realbrowser.list", resource: createHash("sha256").update([...urls].sort().join("\n")).digest("hex").slice(0, 24), readOnly: false, arguments: line, ...(approval ? { approval } : {}),
    request: { title, detail: { title: { en: title, "zh-hans": `${name} 想要读取 ${sites.length} 个网站上的 ${n} 个网页` }, feature: { en: "Real Browser", "zh-hans": "真实浏览器" }, action: { en: `${where.en} Each page is opened once and only read: ${some}`, "zh-hans": `${where["zh-hans"]}每个网页只打开一次，只读：${some}` }, kind: "read", askedBy: { kind: "agent", name, names: { en: name, "zh-hans": name } } } }, details: line });
  if (d.decision === "allow") return null;
  return { status: d.decision === "deny" ? "denied" : "approval-required", ...(d.approval ? { approvalId: d.approval.id } : {}), pages: n, sites: sites.length, hint: d.decision === "deny" ? "the user does not want this list to be read; do not ask again now" : "the user is asked once for the whole list; call again with the same urls and approval: <approvalId> when he allowed it" };
}
/** Of its own, or in a browser he lets agents use. */
const listFor = (call: CallInfo, id: unknown) => { const l = lists.get(String(id)); if (!isUser(call) && l.actor !== askerOf(call) && !grants.covers(l.identity, "").agent) throw fail("this list is the user's own; he can let agents help in that browser (My browser › Agents)", "ACCESS_DENIED"); return l; };
async function pageList(p: any, call: CallInfo) {
  if (p.list === undefined) {
    if (!Array.isArray(p.urls) || !p.urls.length) return { lists: lists.of().filter(l => l.actor === askerOf(call) || grants.covers(l.identity, "").agent).slice(0, 20).map(l => lists.summary(l)) };
    const { urls, twice, more } = urlsOf(p), browser = String(p.browser ?? "") || (await settingsOf(current)).searchBrowser, there = await searchHost.identity(browser, false);
    if (there && hand.get(there.id)) throw byHandOnly(there.name);
    const ask = await mayList(call, there, browser, urls, p.approval);
    if (ask) return ask;
    const identity = there ?? (await searchHost.identity(browser, true))!, l = lists.create({ name: listName(p.name, urls), identity: identity.id, actor: askerOf(call), urls, max: Math.min(20_000, Math.max(500, Number(p.maxChars) || 6000)) });
    lists.start(l.id);
    return { ...lists.summary(l), ...(twice ? { leftOutTwice: twice } : {}), ...(more ? { leftOutTooMany: more } : {}), hint: `it goes on by itself; call again with list: "${l.id}" (waitMs up to 45000) for the results` };
  }
  const l = listFor(call, p.list);
  if (p.action === "pause") await lists.pause(l.id, "agent");
  else if (p.action === "continue") { if (l.why === "you" || l.why === "stopped") throw fail("the user stopped this list; only he lets it go on", "ACCESS_ENDED"); if (hand.get(l.identity)) throw byHandOnly(store.get(l.identity).name); lists.start(l.id); }
  for (const end = Date.now() + Math.min(45_000, Number(p.waitMs) || 0, (call.deadline ?? Infinity) - Date.now() - 2000); l.state === "running" && Date.now() < end;) await new Promise(r => setTimeout(r, 250));
  const state = STATES.includes(p.state) ? p.state as State : undefined, withText = p.text === true, { total, rows } = lists.rows(l, { state: withText ? state ?? "read" : state, from: p.from, count: Math.min(withText ? 10 : 200, Number(p.count) || (withText ? 5 : 100)) });
  return { ...lists.summary(l), rows: withText ? rows.map(x => ({ ...x, page: lists.text(l, x.n) })) : rows, total, untrusted: UNTRUSTED, ...(lists.summary(l).counts.yours ? { hint: "yours: only the user can go on there (My browser › Lists); he need not, and you do not ask him for it" } : {}) };
}
function listsApi(u: (what: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => unknown) => any) {
  return {
    "lists.get": u("lists.get", async p => ({ lists: lists.of(store.get(p.identity).id).map(l => lists.summary(l)), ...(p.list && lists.of(p.identity).some(l => l.id === p.list) ? lists.rows(lists.get(p.list), p) : { total: 0, rows: [] }) })),
    "lists.look": u("lists.look", async p => { const { urls, twice, more } = urlsOf(p); return { pages: urls.length, sites: new Set(urls.map(u => siteOf(u))).size, twice, more, ...(p.table === true ? { urls } : {}) }; }),
    "lists.create": u("lists.create", async (p, _ctx, call) => {
      const i = store.get(p.identity), { urls } = urlsOf(p);
      if (hand.get(i.id)) throw fail("This browser is open by hand only. Let agents help first, then start the list.", "BY_HAND");
      const l = lists.create({ name: listName(p.name, urls), identity: i.id, actor: actorOf(call), urls, max: 20_000 });
      audit.append({ actor: actorOf(call), op: "list.start", identity: i.id, outcome: "done", detail: { pages: urls.length } });
      lists.start(l.id);
      return lists.summary(l);
    }),
    "lists.start": u("lists.start", async p => { const l = lists.get(p.list); if (hand.get(l.identity)) throw fail("This browser is open by hand only. Let agents help first, then start the list.", "BY_HAND"); return lists.summary(lists.start(l.id)); }),
    "lists.pause": u("lists.pause", async p => { await lists.pause(lists.get(p.list).id, "you"); return lists.summary(lists.get(p.list)); }),
    "lists.visit": u("lists.visit", async p => { if (hand.get(lists.get(p.list).identity)) throw fail("This browser is open by hand only. Let agents help first, then start the list.", "BY_HAND"); return lists.visit(p.list, Number(p.n)); }),
    "lists.again": u("lists.again", async p => { if (hand.get(lists.get(p.list).identity)) throw fail("This browser is open by hand only. Let agents help first, then start the list.", "BY_HAND"); return lists.summary(lists.again(p.list, Number(p.n))); }),
    "lists.skip": u("lists.skip", async p => lists.summary(lists.skip(p.list, p.n === undefined ? undefined : Number(p.n)))),
    "lists.text": u("lists.text", async p => ({ page: lists.text(lists.get(p.list), Number(p.n)) })),
    "lists.delete": u("lists.delete", async p => { await lists.remove(p.list); await attentionOf(current).clear(LIST_DONE + p.list).catch(() => undefined); return { deleted: true }; }),
  };
}

// ---- his steps as a Recipe ----------------------------------------------------------------------------------------------

async function keepRecipe(ctx: PluginContext, id: string, says: string[]) {
  const rec = recorder.get(id), automation = <T = any>(method: string, params: object) => ctx.call<T>("pkm.workflows", `automations.${method}`, params as Record<string, unknown>, { deadlineMs: 20_000 });
  if (recorder.status().recording?.id === id) throw fail("End the recording first.", "RECORDING");
  if (!rec.steps.length) throw fail("There are no steps in it.", "INVALID_ARGUMENT");
  const read = (name: string) => automation<{ automation: { card: { version: string } } | null; draft?: unknown; digest: string | null }>("read", { name }).catch(error => { if (/no automation|not found|no such/i.test((error as Error).message)) return null; throw /no enabled plugin|not enabled/i.test((error as Error).message) ? fail("Automation is switched off in PKM (Marketplace).", "NOT_AVAILABLE") : error; });
  const old = rec.recipe ? await read(rec.recipe.name) : null, taken = new Set<string>();
  let name = rec.recipe && (old?.automation || old?.draft) ? rec.recipe.name : "", site = ""; try { site = new URL(rec.tabs[0]?.url.replace(/\{\{[^{}]*\}\}/g, "x") ?? "").hostname; } catch { /* none */ }
  while (!name) { const n = recipeName(rec.title, site, x => taken.has(x)), there = await read(n); if (there?.automation || there?.draft) taken.add(n); else name = n; }
  const [major, minor] = (old?.automation?.card.version ?? "1.-1").split(".").map(Number), made = recipeOf(rec, { name, version: `${major}.${minor + 1}`, says });
  const saved = await automation<{ name: string; draft: boolean; problems: Array<{ text: string; fix: string }> }>("save", { automation: made.automation, expected_digest: old?.digest ?? null });
  if ((await automation<{ shared?: boolean }>("read", { name })).shared) await automation("share", { name, shared: false });
  audit.append({ actor: "user:local", op: "record.recipe", identity: rec.identityId, outcome: saved.draft ? "draft" : "done", detail: { steps: rec.steps.length, inputs: Object.keys(made.inputs).length } });
  return { name, draft: saved.draft, problems: saved.problems ?? [], inputs: made.inputs, recording: recorder.madeRecipe(id, name) };
}
/** The browser a Recipe was shown in. One that is his by hand is not opened again behind his back. */
async function forRecipe(named: string): Promise<BrowserWindow> {
  const i = store.list().find(x => x.id === named) ?? store.list().find(x => x.name.toLowerCase() === named.trim().toLowerCase());
  if (!i) throw fail(`There is no browser called “${named}” in My browser.`, "NO_BROWSER");
  apps.refuseAgents(i.id);
  if (hand.get(i.id)) throw fail(`The browser “${i.name}” is open by hand only.`, "BY_HAND");
  if (lists.working().some(l => l.identity === i.id)) throw fail(`A list of pages is read in “${i.name}” now.`, "BUSY");
  return runningOf(i.id) ?? await detached.runInAsyncScope(() => asPkm(() => launch(current, { identity: i.id, headless: !hasDisplay() }, "system")));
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
  if (currentCall()?.lease?.permit.by === "grant" && grants.anySite(w.identity.id, w.id) || siteApprovals.has(w.identity.id, site)) return true;
  // A hidden tab does not count: that would tell what is open in it.
  return w.listTabs().some(t => !t.hidden && siteOf(t.url) === site);
}

/** Whether a permission of PKM's names this address: by its host, as the user read it, or its site. */
async function siteAllowed(url: string): Promise<boolean> {
  const u = new URL(url);
  for (const site of new Set([u.host.toLowerCase(), u.hostname.toLowerCase(), siteOf(url)!])) if (await permissions.covers("realbrowser.navigate", site, { site })) return true;
  return false;
}
/** After a yes to one question: whether the user gave a permission with it (then PKM keeps that), or only this. */
async function gavePermission(ctx: PluginContext, approval: string | undefined): Promise<boolean> { return (await answered(ctx, approval)).permission; }
/** `asker`: the agent the user said yes to. */
async function answered(ctx: PluginContext, approval: string | undefined): Promise<{ permission: boolean; asker?: string }> {
  if (!approval || !await permissions.available()) return { permission: false };
  try {
    const a = await ctx.call<{ choice?: { grant?: string } | null; decidedBy?: string; asker?: { key?: string } }>("pkm.approvals", "get", { id: approval }, { deadlineMs: 5000 });
    return { permission: !!a.choice?.grant || ["permission", "allow-all"].includes(a.decidedBy ?? ""), ...(a.asker?.key ? { asker: a.asker.key } : {}) };
  } catch { return { permission: false }; }
}

/** Ask the decision point whether an agent may open `site` (approval bound to the site, not the path). */
async function authorizeSite(ctx: PluginContext, w: BrowserWindow, call: CallInfo, site: string, url: string, approval?: string) {
  if (!approval && await siteAllowed(url)) return { decision: "allow" } as AuthorizeResult;
  const decision = await ctx.call<AuthorizeResult>("pkm.authorize", "check", {
    action: "realbrowser.navigate", resource: site, readOnly: false, arguments: { site }, ...(approval ? { approval } : {}),
    request: { title: `Open ${site} in "${w.identity.name}"`, detail: { windowId: w.id, identity: w.identity.name, actor: actorOf(call), site, url, lasts: "until-ended", endIn: { en: "My browser › Agents", "zh-hans": "我的浏览器 › 智能体" } } },
    details: { windowId: w.id, actor: actorOf(call) },
  });
  // Kept here only when the user said yes to this question; what PKM allows this one agent stays with PKM.
  if (decision.decision === "allow" && !siteApprovals.has(w.identity.id, site)) {
    const a = await answered(ctx, approval);
    if (onlyThis(decision) && !a.permission || !await permissions.available()) {
      siteApprovals.approve(w.identity.id, site);
      permissions.keeps(a.asker, () => siteApprovals.remove(w.identity.id, site));
    }
  }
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
  const before = new Set(w.tabs.keys()), sure = new Set<string>();
  // What the browser says comes outside of the call; who asks PKM is the call's agent.
  const inCall = AsyncLocalStorage.snapshot(), covered = async (url: string) => { const host = new URL(url).host; if (!sure.has(host) && await inCall(() => siteAllowed(url)).catch(() => false)) sure.add(host); return sure.has(host); };
  const known = (site: string) => inCall(() => knownSite(w, site));
  const off = w.cdp.on(e => {
    if (e.sessionId !== d.sessionId || e.method !== "Fetch.requestPaused") return;
    const { requestId, request, frameId, resourceType } = e.params;
    const site = siteOf(request.url), go = () => void d.send("Fetch.continueRequest", { requestId }, 5000).catch(() => undefined);
    if (resourceType !== "Document" || frameId !== targetId || !site || known(site)) return go();
    void covered(request.url).then(ok => {
      if (ok) return go();
      blocked.push({ site, url: request.url });
      // 204 No Content: the navigation is dropped and the page stays where it was (no error page, nothing sent).
      void d.send("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders: [] }, 5000).catch(() => undefined);
    });
  });
  await d.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] });
  return {
    blocked,
    // Also when the call was stopped: a page must not wait for an answer that never comes.
    disarm: () => asPkm(async () => {
      off();
      await d.send("Fetch.disable", {}, 5000).catch(() => undefined);
      for (const [id, tab] of w.tabs) {
        const site = siteOf(tab.url);
        if (before.has(id) || tab.openerId !== targetId || !site || known(site) || await covered(tab.url)) continue;
        blocked.push({ site, url: tab.url });
        await w.closeTab(id).catch(() => undefined);
      }
    }),
  };
}

async function act(ctx: PluginContext, w: BrowserWindow, call: CallInfo, p: { tab?: string; actions?: AgentAction[]; approval?: string }) {
  await need(w, "control");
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

/** Downloads of a hidden tab, or not known of which while one is hidden, and those of jobs: not for agents. */
function notForAgents(w: BrowserWindow, d: { tab?: string; hidden?: boolean; job?: string; aside?: boolean }) {
  const hidden = control.hiddenTabs(w.id);
  return !!d.hidden || !!d.job || !!d.aside || (d.tab ? hidden.includes(d.tab) : hidden.length > 0);
}

/** The usual question before something submits, sends, buys or deletes. Null: the user allowed exactly this. */
async function askStep(ctx: PluginContext, w: BrowserWindow, call: Pick<CallInfo, "actor" | "caller">, tab: string, url: string, risky: Classification[], approval?: string) {
  const actor = actorOf(call as CallInfo), host = (() => { try { return new URL(url).host || url; } catch { return url; } })();
  const preview = risky.map(c => ({ kind: c.kind, label: c.label, url: c.url, form: c.form }));
  // What the page itself says is in the fields now. A yes to other values is none for this: PKM compares them.
  const values = risky.flatMap(c => c.form?.fields ?? []).filter(f => f.type !== "password").map(f => ({ label: f.name, value: f.value }));
  const decision = await ctx.call<AuthorizeResult>("pkm.authorize", "check", {
    action: "realbrowser.submit", resource: host, readOnly: false, arguments: { url, actions: preview, ...(values.length ? { values } : {}) }, ...(approval ? { approval } : {}),
    request: { title: `${risky[0].kind} on ${host}: "${risky[0].label ?? ""}"`, detail: { windowId: w.id, identity: w.identity.name, actor, url, actions: preview } },
    details: { windowId: w.id, actor },
  });
  if (decision.decision === "allow") return null;
  audit.append({ actor, op: "act", identity: w.identity.id, window: w.id, tab, outcome: decision.decision === "deny" ? "denied" : "approval-required", detail: preview });
  return { status: decision.decision === "deny" ? "denied" as const : "approval-required" as const, reason: decision.reasons?.join("; "), ...(decision.approval ? { approvalId: decision.approval.id } : {}) };
}

/**
 * Before a step of the user's own recording that submits, sends, buys or deletes is done again. PKM's rules let through whatever he
 * starts himself, so he is asked here, each time, for this press with these values. Only his own word counts, no rule and no permission.
 */
const askedHim = new Map<string, string>();
async function askHim(w: BrowserWindow, url: string, risk: Classification, approval?: string) {
  const host = (() => { try { return new URL(url).host || url; } catch { return url; } })(), label = (risk.label ?? "").slice(0, 120), kind = risk.kind && KINDS[risk.kind] ? risk.kind : "submit";
  const values = (risk.form?.fields ?? []).filter(f => f.type !== "password").map(f => ({ label: f.name, value: f.value })), what = JSON.stringify([w.id, url, kind, label, values]);
  if (approval) {
    const same = askedHim.get(approval) === what;
    askedHim.delete(approval);
    const a = await current.call<{ state: string; decidedBy?: string | null }>("pkm.approvals", "get", { id: approval }, { deadlineMs: 10_000 }).catch(() => ({ state: "gone", decidedBy: null }));
    if (a.state === "denied") return { status: "denied" as const };
    if (same && a.state === "approved" && !["permission", "allow-all", "rule", "policy"].includes(a.decidedBy ?? "")) return null;
  }
  const [en, zh] = KINDS[kind], title = `Repeating your steps: “${label}” on ${host} ${en}`.slice(0, 480);
  const { id } = await current.call<{ id: string }>("pkm.approvals", "request", { title, action: "realbrowser.repeat", resource: host, arguments: { url, kind, label, ...(values.length ? { values } : {}) }, timeoutMs: 10 * 60_000,
    detail: { title: { en: title, "zh-hans": `重复您的步骤：${host} 上的“${label}”${zh}`.slice(0, 480) }, feature: { en: "Real Browser", "zh-hans": "真实浏览器" }, kind: "command", grant: "once", identityId: w.identity.id, windowId: w.id,
      action: { en: `PKM presses “${label}” once${values.length ? `, with ${values.slice(0, 6).map(v => `${v.label}: ${v.value || "—"}`).join("; ")}` : ""}. You see it in “${w.identity.name}”.`.slice(0, 900), "zh-hans": `PKM 会按一次“${label}”${values.length ? `，内容：${values.slice(0, 6).map(v => `${v.label}：${v.value || "—"}`).join("；")}` : ""}。您可以在“${w.identity.name}”里看到。`.slice(0, 900) } } });
  askedHim.set(id, what);
  audit.append({ actor: "PKM", op: "record.ask", identity: w.identity.id, window: w.id, outcome: "approval-required", detail: { kind, label, host } });
  return { status: "approval-required" as const, approvalId: id };
}
const KINDS: Record<string, [string, string]> = { submit: ["submits something", "会提交内容"], send: ["sends something", "会发送内容"], purchase: ["buys something", "会付款购买"], delete: ["deletes something", "会删除内容"] };

async function runActions(ctx: PluginContext, w: BrowserWindow, call: CallInfo, p: { tab?: string; actions?: AgentAction[]; approval?: string }) {
  const actions = p.actions;
  if (!Array.isArray(actions) || !actions.length || actions.length > 50) throw fail("actions must be a list of 1-50 actions");
  const settings = await settingsOf(ctx);
  const { driver: d, key, targetId } = driverOf(w, p.tab);
  const results: Array<{ index: number; type: string; status: string; error?: string; cookies?: Answered }> = actions.map((a, index) => ({ index, type: String(a?.type), status: "skipped" }));
  if (handoffs.has(key)) return { status: "handoff", handoff: handoffs.get(key), results };
  const risky: Array<{ index: number; c: Classification }> = [];
  for (const [index, a] of actions.entries()) {
    if (a.type === "navigate") break;
    let c: Classification | null = null;
    if (/^(click|double_click|right_click)$/.test(a.type)) {
      const t = a.ref !== undefined || a.selector ? { selector: a.ref !== undefined ? refSelector(a.ref) : a.selector } : { x: a.x, y: a.y };
      c = await d.classify(t).catch(orElse(null));
    } else if (a.type === "keypress" || a.type === "type") {
      const text = a.type === "type" ? String(a.text ?? "") : "", keys: string[] = a.type === "keypress" && Array.isArray(a.keys) ? a.keys.map(String) : [];
      const key = text.includes("\n") || isEnter(keys) ? "enter" as const : text.includes(" ") || keys.some(k => /^( |space)$/i.test(k)) ? "space" as const : null;
      if (key) c = await d.classify({ key }).catch(orElse(null));
    }
    if (c?.risky && c.kind) risky.push({ index, c });
  }
  const refusedStep = async (risky: Array<{ index: number; c: Classification }>) => { const r = await askStep(ctx, w, call, targetId, (await d.info()).url, risky.map(x => x.c), p.approval); return r && { ...r, results }; };
  const no = risky.length ? await refusedStep(risky) : null;
  if (no) return no;
  const before = new Set(w.downloads.keys());
  /** Files that began meanwhile, of this tab or one it opened. */
  const files = () => { const l = [...w.downloads.values()].filter(x => !before.has(x.guid) && !notForAgents(w, x) && (!x.tab || x.tab === targetId)); return l.length ? { downloads: l.map(x => ({ guid: x.guid, name: x.suggestedFilename, state: x.state })) } : {}; };
  for (const [index, a] of actions.entries()) {
    try {
      let instead: Awaited<ReturnType<typeof refusedStep>> = null;
      const pageChanging = /^(click|double_click|keypress|navigate|choose)$/.test(a.type) || (a.type === "type" && String(a.text ?? "").includes("\n"));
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
          case "choose": {
            const selector = a.ref !== undefined ? refSelector(a.ref) : a.selector, words = String(a.option ?? "");
            if (typeof selector !== "string" || !words.trim()) throw fail("choose needs the menu or list (ref or selector) and option: the entry's words");
            let o = await d.option(selector, words);
            if (!o) {
              const pt = await targetPoint(d, a);
              await d.click(pt.x, pt.y);
              for (const end = Date.now() + 3000; !o && Date.now() < end; o = await d.option(selector, words)) await new Promise(r => setTimeout(r, 60));
            }
            if (o && "deletes" in o) {
              if ((instead = await refusedStep([{ index, c: { found: true, risky: true, kind: "delete", label: o.deletes } }]))) break;
              o = await d.option(selector, words, true);
            }
            if (!o) throw fail(`the menu shows no entry "${words}"; read the page to see what it offers`);
            if ("options" in o) throw fail(`no option "${words}"; there are: ${o.options.join(" | ")}`);
            if ("several" in o) throw fail(`${o.several} entries are called "${words}": click the right one by its ref`);
            if (!("selector" in o)) break;
            // Only now it is known what the entry is.
            const c = await d.classify({ selector: o.selector });
            if (c.risky && c.kind && (instead = await refusedStep([{ index, c }]))) break;
            const pt = await d.locate(o.selector);
            await d.click(pt.x, pt.y);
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
      if (instead) return instead;
      results[index].status = "done";
      if (pageChanging) {
        const cookies = await cookiesIn(w, targetId);
        if (cookies) results[index].cookies = cookies;
        const found = await d.detect();
        if (found) {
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
      const code = refused(error) ? (error as { code: string }).code : undefined;
      results[index] = { ...results[index], status: "failed", error: (error as Error).message };
      audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "failed", detail: redact({ actions }) });
      if (code && !results.some(r => r.status === "done")) throw error;
      return { status: "failed", ...(code ? { code } : {}), results };
    }
  }
  audit.append({ actor: actorOf(call), op: "act", identity: w.identity.id, window: w.id, tab: targetId, outcome: "completed", detail: redact({ actions }) });
  return { status: "completed", results, ...files(), ...(await d.info()) };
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

// ---- access through PKM's global approvals --------------------------------------------------------------------------
/** Access an agent asked for, by identity / window / kind: its approval while pending, or the user's recent "no". */
const accessAsks = new Map<string, { approvalId: string; identityId: string; windowId: string | null; kind: GrantKind; minutes: number; state: string; at: number; actor: string }>();
const DEFAULT_GRANT_MINUTES = 30;
const NO_AGAIN_MS = 10 * 60_000;
const ACCESS_WORDS: Record<GrantKind, [string, string]> = {
  control: ["use your browser", "使用你的浏览器"], audio: ["use the sound of your browser", "使用声音：你的浏览器"],
  cookies: ["see the cookies of your browser", "查看 Cookie：你的浏览器"],
};
async function askAccess(ctx: PluginContext, needs: AccessError["needs"], actor: string) {
  const key = `${needs.identityId}|${needs.windowId ?? ""}|${needs.kind}`;
  const prev = accessAsks.get(key);
  if (prev?.state === "pending") return { approvalId: prev.approvalId, denied: false };
  if (prev && prev.state === "denied" && Date.now() - prev.at < NO_AGAIN_MS) return { approvalId: prev.approvalId, denied: true };
  const identity = store.get(needs.identityId);
  const minutes = Math.min(DEFAULT_GRANT_MINUTES, (await settingsOf(ctx)).maxGrantMinutes || DEFAULT_GRANT_MINUTES);
  const who = actor.replace(/^mcp:[^/]*\//, "").replace(/:[0-9a-f-]{6,}$/i, "") || "An agent";
  const [en, zh] = ACCESS_WORDS[needs.kind];
  const program = programOf(ctx.dataDir, identity), company = signsInByItself(program.id), again = hand.get(identity.id) ? careful(identity) ? { en: ` ${MODES.en.careful}`, zh: MODES.zh.careful } : { en: " Its window closes and opens again with the same pages: save what you are writing there first.", zh: "它的窗口会关闭，再带着同样的网页打开：请先保存正在填写的内容。" } : { en: "", zh: "" };
  // The title is all a small notice shows: it says already that the sign-ins come with it.
  const title = `${who} wants to ${en} “${identity.name}” for ${minutes} min, with your sign-ins${company ? " and your Windows account" : ""}`.slice(0, 480);
  // What it means, before the user says yes.
  const means = {
    en: `${who} can then use every site this browser is signed in to, as you.${company ? ` ${program.name} signs in with your Windows account: on a work computer that includes your company's sites and data.` : ""}`,
    "zh-hans": `${who} 将能以你的名义使用这个浏览器已登录的所有网站。${company ? `${program.name} 会用你的 Windows 账号登录：在公司电脑上，这包括公司的网站和数据。` : ""}` };
  const a = await ctx.call<{ id: string }>("pkm.approvals", "request", { title, action: "realbrowser.access", resource: await permissions.available() ? namesOf(identity)[0] : identity.id,
    arguments: { identityId: identity.id, windowId: needs.windowId, kind: needs.kind, minutes }, timeoutMs: 60 * 60_000,
    detail: { title: { en: title, "zh-hans": `${who} 想要${zh}“${identity.name}”${minutes} 分钟，并使用你的登录${company ? "和 Windows 账号" : ""}`.slice(0, 480) },
      feature: { en: "Real Browser", "zh-hans": "真实浏览器" },
      action: { en: `Lets ${who} ${en} “${identity.name}” for ${minutes} min (sites it has not visited still ask).${again.en} ${means.en}`, "zh-hans": `允许 ${who} ${zh}“${identity.name}”${minutes} 分钟（未访问过的网站仍会询问）。${again.zh}${means["zh-hans"]}` },
      kind: needs.kind === "cookies" ? "read" : "command", grant: needs.kind === "cookies" ? "read" : "execute",
      askedBy: { kind: "agent", name: who, names: { en: who, "zh-hans": who } }, identityId: identity.id, windowId: needs.windowId, access: needs.kind, minutes, lasts: "minutes", lastsMinutes: minutes } });
  accessAsks.set(key, { approvalId: a.id, identityId: identity.id, windowId: needs.windowId, kind: needs.kind, minutes, state: "pending", at: Date.now(), actor });
  void ctx.publish("realbrowser.access.changed", { identityId: identity.id }, { durable: false }).catch(() => undefined);
  return { approvalId: a.id, denied: false };
}
/** An access approval decided (anywhere): allowed → the grant for its time; no → remembered for a while. */
async function accessDecided(ctx: PluginContext, approval: { id?: string; state?: string; decidedBy?: string | null }) {
  const entry = [...accessAsks.entries()].find(([, v]) => v.approvalId === approval.id);
  if (!entry || !approval.state || approval.state === "pending") return;
  const [key, ask] = entry;
  // "For this task" or "for a time" on the card: PKM keeps that, for this one agent.
  const said = approval.state === "approved" ? await answered(ctx, approval.id) : null;
  if (said?.permission) accessAsks.delete(key);
  else if (approval.state === "approved") {
    accessAsks.delete(key);
    const settings = await settingsOf(ctx);
    const g = grants.grant({ identityId: ask.identityId, windowId: ask.windowId, kinds: [ask.kind], minutes: ask.minutes, sites: "ask" }, approval.decidedBy ?? "user:local", settings.maxGrantMinutes);
    permissions.keeps(said?.asker, () => { stopAgents({ id: g.id }); void refreshAccess(); });
    audit.append({ actor: approval.decidedBy ?? "user:local", op: "grant", identity: ask.identityId, window: g.windowId ?? undefined, outcome: "done",
      detail: { kinds: g.kinds, expiresAt: g.expiresAt, approval: approval.id } });
    await refreshAccess();
  } else if (approval.state === "denied") accessAsks.set(key, { ...ask, state: "denied", at: Date.now() });
  else accessAsks.delete(key);
  if (approval.state === "approved" && hand.get(ask.identityId)) await withDeadline(null, () => toControl(ctx, ask.identityId, "user:local")).catch(error => ctx.log.warn(`agents could not be let in: ${(error as Error).message}`));
  await ctx.publish("realbrowser.access.changed", { identityId: ask.identityId }, { durable: false }).catch(() => undefined);
}

/** Files of the user's, by path: the browser reads them itself. A folder is allowed once for this browser and site, for an hour. */
async function uploadByPath(ctx: PluginContext, w: BrowserWindow, call: CallInfo, d: Driver, selector: string, files: Array<{ path?: unknown }>, approval?: string) {
  const may = await mayGive(ctx, w, call, (await d.info()).url, files, approval);
  if ("status" in may) return may;
  await d.setFiles(selector, may.files);
  const got = await d.filesOf(selector);
  if (got.length !== may.files.length) throw fail("the page's file field did not take the files");
  if (got.some(f => f.size === 0)) throw fail(`the browser could not read ${got.filter(f => f.size === 0).map(f => f.name).join(", ")}: is it there, and not empty?`);
  audit.append({ actor: actorOf(call), op: "upload", identity: w.identity.id, window: w.id, outcome: "done", detail: { site: may.site, files: got.map(f => f.name) } });
  return { status: "completed", uploaded: got.map(f => f.name), files: got };
}
/** Whether these files may go to the site of this address: the user is asked for their folder, unless he chose them himself. */
async function mayGive(ctx: PluginContext, w: BrowserWindow, call: CallInfo, url: string, files: Array<{ path?: unknown }>, approval?: string) {
  const checked = files.map(f => checkUpload(f?.path)), bad = checked.find(c => !c.ok);
  if (bad && !bad.ok) throw fail(bad.why);
  const good = checked as Array<{ ok: true; file: string; folder: string }>, folder = good[0].folder, site = siteOf(url);
  if (good.some(c => c.folder !== folder)) throw fail("path: files of one folder at a time");
  if (!site) throw fail("upload by path works on a web page only");
  // A link that leads elsewhere: judged by where it leads. (Not readable for this plugin: the browser says below what it got.)
  for (const c of good) { let real: string; try { real = fs.realpathSync(c.file); } catch { continue; } const at = checkUpload(real); if (!at.ok) throw fail(at.why); if (path.dirname(real) !== folder && fs.realpathSync(folder) !== path.dirname(real)) throw fail("path: a link to another folder"); }
  const [named] = namesOf(w.identity), host = new URL(url).host.toLowerCase();
  let allowed = isUser(call) || uploadFolders.has(w.identity.id, site, folder);
  for (const at of new Set([host, site])) allowed ||= !approval && !!await permissions.covers("realbrowser.upload", at, { identity: named, site: at, folder });
  if (!allowed) {
    const who = actorOf(call).replace(/^mcp:[^/]*\//, "").replace(/:[0-9a-f-]{6,}$/i, "") || "An agent";
    const decision = await ctx.call<AuthorizeResult>("pkm.authorize", "check", {
      action: "realbrowser.upload", resource: site, readOnly: false, arguments: { identity: await permissions.available() ? named : w.identity.id, site, folder, minutes: UPLOAD_MINUTES }, ...(approval ? { approval } : {}),
      request: { title: `Upload files from ${folder} to ${site} for ${UPLOAD_MINUTES} min`.slice(0, 480), detail: { windowId: w.id, identity: w.identity.name, actor: actorOf(call), site, folder, first: path.basename(good[0].file),
        action: { en: `${who} can then give any file of this folder (not of folders in it) to ${site} in "${w.identity.name}". PKM and the model do not see what is in the files.`,
          "zh-hans": `${who} 之后可以把这个文件夹里的任何文件（不含子文件夹）在“${w.identity.name}”中上传到 ${site}。PKM 和模型看不到文件内容。` }, lasts: "minutes", lastsMinutes: UPLOAD_MINUTES } },
      details: { windowId: w.id, actor: actorOf(call) } });
    audit.append({ actor: actorOf(call), op: "upload-folder", identity: w.identity.id, window: w.id, outcome: decision.decision === "allow" ? "approved" : decision.decision === "deny" ? "denied" : "approval-required", detail: { site, folder } });
    if (decision.decision !== "allow") return { status: decision.decision === "deny" ? "denied" : "approval-required", code: decision.decision === "deny" ? "UPLOAD_DENIED" : "APPROVAL_REQUIRED",
      reason: decision.decision === "deny" ? "the user does not let agents upload from this folder" : "uploading from this folder needs the user's approval", ...(decision.approval ? { approvalId: decision.approval.id } : {}),
      hint: decision.decision === "deny" ? "do not ask again" : "once the user approved, call upload again with approval: <approvalId>" };
    const a = await answered(ctx, approval);
    if (onlyThis(decision) && !a.permission || !await permissions.available()) {
      uploadFolders.allow(w.identity.id, site, folder, UPLOAD_MINUTES);
      permissions.keeps(a.asker, () => uploadFolders.end(w.identity.id, site, folder));
    }
  }
  return { files: good.map(c => c.file), site };
}

/** Tools that concern the window, not one tab. */
/** For agents: the open tab at this address, brought to the front of its window; `empty`: the tab in front shows nothing yet. Another query of the same page only in a tab an agent opened: the user's own stays where it is. */
async function tabFor(w: BrowserWindow, url: string): Promise<{ tab?: string; empty?: boolean }> {
  const found = (await asPkm(() => openTabs(w, url, { taken: tab => handoffs.has(`${w.id}:${tab}`) }))).find(f => (f.match === "same" ? !["hidden", "yours"].includes(f.why ?? "") : !f.why && w.byAgents.has(f.tab)));
  if (!found) { const at = w.tabs.get(w.activeTarget ?? ""); return { empty: !!at && (!at.url || at.url === "about:blank" || newTabPage(at.url)) && !control.isHidden(w.id, w.activeTarget!) }; }
  if (w.activeTarget !== found.tab) await w.activate(found.tab);
  if (found.match !== "same") await driverOf(w, found.tab).driver.navigate(url);
  return { tab: found.tab };
}
/** A tab that was just opened at an address: its cookie question, answered. */
async function withCookies(w: BrowserWindow, tab: string): Promise<{ cookies?: Answered }> { const cookies = store.get(w.identity.id).cookieAnswer ? await cookiesIn(w, tab).catch(error => { if (refused(error)) throw error; return null; }) : null; return cookies ? { cookies } : {}; }
async function newTab(w: BrowserWindow, url?: string) { const tab = await w.newTab(url); w.byAgents.add(tab); return tab; }

const OF_WINDOW = new Set(["open_window", "close_window", "downloads", "cookies_get", "cookies_set"]);

/**
 * One call of an agent, on `w` or a window it opens (`begin`). Everything it sends to a browser passes acting.ts. It ends at once
 * when the user hides the tab or takes the access back, and then gives nothing, whatever it had found by then.
 */
async function driving<T>(actor: string, op: string, w: BrowserWindow | undefined, tab: string | undefined, fn: () => Promise<T>): Promise<T> {
  const call: Call = { lease: null, actor, op };
  if (w) w.lastUse = Date.now();
  if (w && tab && control.isHidden(w.id, tab)) throw tabHidden();
  try {
    const permit = !w ? null : actor.startsWith("plugin:") && apps.ownerOf(w.identity.id) ? { by: "plugin" as const, holds: () => true } : await mayUse(w.identity, w.id, "control");
    if (w && permit) call.lease = control.lease(w.id, tab ?? null, actor, op, permit);
    // The task runs from here on, also while it only waits: shown first, whatever it is going to do.
    const work = asAgent(call, async () => {
      if (w && call.lease) { const at = tab ?? w.shownTab(); call.lease.touch(at); await w.label.confirm(at); call.lease.check(); }
      return fn();
    });
    work.catch(() => undefined);
    const out = await (call.lease ? Promise.race([work, call.lease.ended]) : work);
    call.lease?.check();
    return out;
  } finally {
    call.lease?.end();
    if (w) w.lastUse = Date.now();
  }
}
/** The call goes on with a window that was not there when it began. */
function begin(w: BrowserWindow, call: Call, permit: Permit) { call.lease = control.lease(w.id, null, call.actor, call.op, permit); }

/** What the activity says of a call. A search says how many, never what: queries are only in the browser's own history. */
const detailOf = (name: string, raw: any) => name === "web_search" ? { queries: [raw?.query].flat().length } : name === "read_pages" || name === "page_list" ? { ...(raw?.list ? { list: raw.list, action: raw.action } : { pages: [raw?.urls].flat().length }) } : redact(raw ?? {});

/** Agent tools (MCP through the kernel gateway). Each one checks the grant and is audited. */
function agentTools() {
  const tool = (name: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => Promise<any>) =>
    async (raw: any, ctx: PluginContext, call: CallInfo) => withDeadline(call.deadline ?? null, async () => {
      const p = { ...(raw ?? {}) };
      // `tabId` is the tab's targetId (the name agents see in tab lists); `tab` / `targetId` are kept for older callers.
      if (typeof p.tabId === "string") { p.tab ??= p.tabId; if (name === "tab") p.targetId ??= p.tabId; }
      const actor = actorOf(call);
      // What the agent does shows in the user's view: the tab it drives (while the call runs, then for a minute) and
      // the identity's activity timeline (who, what, when).
      const w = typeof p.window === "string" ? windows.get(p.window) : undefined;
      const listing = name === "windows" || name === "bookmarks" || (name === "tab" && (p.action ?? "list") === "list");
      const whole = OF_WINDOW.has(name) || (name === "tab" && p.action === "new");
      const target: string | undefined = w && !listing && !whole ? (p.tab ?? (name === "tab" ? p.targetId : undefined) ?? w.activeTarget ?? undefined) : undefined;
      const identity = w?.identity.id ?? (typeof p.identity === "string" ? (() => { try { return store.get(p.identity).id; } catch { return undefined; } })() : undefined);
      try {
        apps.refuseAgents(identity);
        const out = await driving(actor, name, listing ? undefined : w, target, () => fn(p, ctx, call));
        if (!["identities", "windows"].includes(name)) audit.append({ actor, op: name, identity: identity ?? (out?.identityId as string | undefined), window: p.window ?? out?.windowId, tab: target, outcome: "ok", detail: detailOf(name, raw) });
        return out && Array.isArray(out.content) ? out : text(out);
      } catch (thrown) {
        // While he records his steps he is not asked whether an agent may come in.
        const error = thrown instanceof AccessError && recorder.records(thrown.needs.identityId) ? userRecords() : thrown, e = error as Error & { code?: string; needs?: unknown };
        // Access the user has not given: one global approval (Needs You, the notice, the Browser view's banner);
        // allowed, the grant is made for the default time and the agent's next call goes through.
        if (error instanceof AccessError) {
          const asked = await askAccess(ctx, error.needs, actor).catch(failure => { ctx.log.warn(`access approval: ${(failure as Error).message}`); return null; });
          if (asked) {
            e.message = asked.denied ? `${e.message.replace(/; PKM asks them.*$/, "")}; the user said no (approval ${asked.approvalId}); do not ask again now`
              : `${e.message.replace(/; PKM asks them.*$/, "")}; PKM asked them (approval ${asked.approvalId}, shown in PKM and Needs You); call again once they allowed it`;
            (error.needs as { approvalId?: string }).approvalId = asked.approvalId;
          }
        }
        audit.append({ actor, op: name, identity, window: p?.window, tab: target, outcome: e.code ?? "failed", detail: { error: e.message } });
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: e.message, code: e.code ?? "FAILED", ...(e.needs ? { needs: e.needs } : {}) }) }] };
      }
    });
  return {
    identities: tool("identities", async () => ({ identities: store.list().filter(i => !apps.ownerOf(i.id)).map(i => ({ id: i.id, name: i.name, country: i.emulation.country ?? null,
      proxy: i.proxy ? `${i.proxy.scheme}://${i.proxy.host}:${i.proxy.port}` : null, burn: i.burn, ...(hand.get(i.id) ? { byHand: true } : {}),
      access: grants.active().filter(g => g.identityId === i.id).map(g => ({ kinds: g.kinds, windowId: g.windowId, expiresAt: g.expiresAt })) })) })),
    bookmarks: tool("bookmarks", async p => {
      const identity = store.get(p.identity ?? (typeof p.window === "string" ? windowOf(p.window).identity.id : undefined));
      if (!grants.active().some(g => g.identityId === identity.id && g.kinds.includes("control")) && !await mayUse(identity, null, "control"))
        throw new AccessError(`the user has not let agents use identity "${identity.name}"; PKM asks them`, { identityId: identity.id, windowId: null, kind: "control", line: lineOf(identity, "control") });
      const own = flatten(marksOf(identity.id).get()), common = flatten(shared.get(), { bar: "Shared", other: "Shared/Other" }); // i18n-ok: folder names for agents
      const q = typeof p.query === "string" ? p.query.trim().toLowerCase() : "";
      const all = [...own, ...common].filter(b => !q || `${b.title} ${b.url} ${b.folder}`.toLowerCase().includes(q));
      return { identity: identity.id, bookmarks: all.slice(0, Math.min(Number(p.limit) || 200, 2000)), total: all.length };
    }),
    windows: tool("windows", async () => (await syncWindows(), { windows: await Promise.all([...windows.values()].filter(w => w.alive && !apps.ownerOf(w.identity.id)).map(async w => windowSummary(w, !!await mayUse(w.identity, w.id, "control").catch(() => null), true))) })),
    open_window: tool("open_window", async (p, ctx, call) => {
      const identity = store.get(p.identity);
      const permit = await mayUse(identity, null, "control");
      // He uses it by hand: also with a permission he gave before, he is asked, because its window closes for a moment.
      if (hand.get(identity.id)) throw new AccessError(`the user uses the browser "${identity.name}" by hand only; agents cannot see or use this window. PKM asks the user whether to let you in`, { identityId: identity.id, windowId: null, kind: p.audio ? "audio" : "control", line: lineOf(identity, p.audio ? "audio" : "control") });
      if (!permit || (p.audio && !await mayUse(identity, null, "audio")))
        throw new AccessError(`the user has not let agents open windows of identity "${identity.name}"${p.audio ? " with audio" : ""}; PKM asks them`,
          { identityId: identity.id, windowId: null, kind: p.audio ? "audio" : "control", line: lineOf(identity, p.audio ? "audio" : "control") });
      if (p.url !== undefined && (typeof p.url !== "string" || !navigable(p.url))) throw fail("url must be http(s) or about:blank", "INVALID_ARGUMENT");
      const was = [...windows.values()].some(x => x.identity.id === identity.id && x.alive);
      const w = await asPkm(() => launch(ctx, { identity: identity.id, headless: p.headless === true, agentAudio: p.audio === true, ...(isUser(call) ? { extraArgs: p.extraArgs } : {}) }, actorOf(call)));
      begin(w, currentCall()!, permit);
      // The first page goes through the same rules as any navigation (a new site asks the user).
      const there = p.url && p.url !== "about:blank" ? was ? await tabFor(w, p.url) : {} : null;
      // The browser was open: the tab the user is in stays as it is.
      const ask = there && was && !there.tab ? await siteCheck(ctx, w, call, p.url, p.approval) : null;
      const first = ask ?? (!there ? null : there.tab ? { status: "completed", reused: true } : was && !there.empty ? { status: "completed", ...await withCookies(w, await newTab(w, p.url)) } : await act(ctx, w, call, { actions: [{ type: "navigate", url: p.url }], approval: p.approval }));
      return { ...windowSummary(w, true), ...(there?.tab ? { tab: there.tab } : {}), ...(first ? { navigation: first } : {}) };
    }),
    web_search: tool("web_search", async (p, ctx, call) => search.search(p, ctx, call, askerOf(call))),
    page_list: tool("page_list", async (p, _ctx, call) => pageList(p, call)),
    read_pages: tool("read_pages", async (p, ctx, call) => search.read(p, ctx, call, askerOf(call))),
    close_window: tool("close_window", async p => { const w = windowOf(p.window); await need(w, "control"); if (control.hiddenTabs(w.id).length) throw tabHidden(); await w.close(); return { closed: true }; }),
    tab: tool("tab", async (p, ctx, call) => {
      const w = windowOf(p.window);
      await need(w, "control");
      switch (p.action ?? "list") {
        case "list": return { tabs: tabsFor(w, true) };
        case "new": {
          if (p.url !== undefined && !navigable(p.url)) throw fail("url must be http(s) or about:blank", "INVALID_ARGUMENT");
          const there = p.url && p.another !== true ? await tabFor(w, p.url) : {};
          if (there.tab) return { targetId: there.tab, reused: true, tabs: tabsFor(w, true) };
          const ask = p.url ? await siteCheck(ctx, w, call, p.url, p.approval) : null;
          if (ask) return ask;
          const targetId = await newTab(w, p.url), cookies = p.url ? await withCookies(w, targetId) : {};
          return { targetId, ...cookies, tabs: tabsFor(w, true) };
        }
        case "activate": await w.activate(p.targetId); return { tabs: tabsFor(w, true) };
        case "close": await w.closeTab(p.targetId); return { closed: true, tabs: tabsFor(w, true) };
        case "move": w.moveTab(p.targetId, Number(p.index)); return { tabs: tabsFor(w, true) };
        default: throw fail("action is list, new, activate, close or move");
      }
    }),
    navigate: tool("navigate", async (p, ctx, call) => {
      const w = windowOf(p.window);
      await need(w, "control");
      const { driver: d, key } = driverOf(w, p.tab);
      if (handoffs.has(key)) return { status: "handoff", handoff: handoffs.get(key) };
      if (p.action === "back" || p.action === "forward") return d.history(p.action);
      if (p.action === "reload") return d.reload();
      if (typeof p.url !== "string" || !navigable(p.url)) throw fail("url must be http(s) or about:blank (or action back, forward, reload)", "INVALID_ARGUMENT");
      if (!p.tab && !isUser(call)) {
        const front = w.activeTarget, why = front && !w.byAgents.has(front) ? await protectedBy(w, front) : null, there = await tabFor(w, p.url);
        // The one in front is loaded again, as asked, when nothing of the user's is lost by that.
        if (there.tab && (there.tab !== front || why)) return { status: "completed", tab: there.tab, reused: true, results: [], ...await driverOf(w, there.tab).driver.info() };
        // What the user has not sent yet in the tab in front stays there.
        if (!there.tab && why && why !== "hidden") {
          const ask = await siteCheck(ctx, w, call, p.url, p.approval);
          if (ask) return ask;
          const tab = await newTab(w);
          return { ...await act(ctx, w, call, { tab, actions: [{ type: "navigate", url: p.url }], approval: p.approval }), tab, note: "in a new tab: the user has something unfinished in the other one" };
        }
      }
      return act(ctx, w, call, { tab: p.tab, actions: [{ type: "navigate", url: p.url }], approval: p.approval });
    }),
    snapshot: tool("snapshot", async (p, ctx) => {
      const w = windowOf(p.window);
      await need(w, "control");
      const { driver: d, key } = driverOf(w, p.tab);
      const page = await d.read(p.what ?? "snapshot", 50_000);
      const extra: Array<Record<string, unknown>> = [];
      let screenshot: unknown;
      if (p.screenshot === true) {
        const shot = await screenshotBlob(ctx, d);
        screenshot = shot.blob;
        extra.push({ type: "image", data: shot.png.toString("base64"), mimeType: "image/png" });
      }
      return text({ ...page, viewport: await d.viewport(), handoff: handoffs.get(key) ?? null, ...(screenshot ? { screenshot } : {}) }, extra);
    }),
    act: tool("act", async (p, ctx, call) => act(ctx, windowOf(p.window), call, p)),
    wait: tool("wait", async p => {
      const w = windowOf(p.window);
      await need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      const timeout = Math.min(Number(p.timeoutMs) || 10_000, 60_000);
      if (p.navigation) return { navigated: await d.waitNavigation(timeout) };
      if (p.networkIdle) {
        // Requests that started before are not seen: the quiet time has to pass from now on.
        const reason = `idle:${randomUUID()}`;
        w.hold("Network", reason);
        try { return { idle: await d.networkIdle(Math.min(Number(p.idleMs) || 500, 10_000), timeout) }; } finally { w.release("Network", reason); }
      }
      if (!p.selector && !p.text) throw fail("wait for a selector, a text, navigation or networkIdle");
      return { found: await d.waitFor(p.selector ?? null, p.text ?? null, timeout) };
    }),
    read: tool("read", async p => {
      const w = windowOf(p.window);
      await need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      return d.read(p.what === "links" ? "links" : "text", Math.min(Number(p.maxChars) || 50_000, 500_000), p.selector);
    }),
    upload: tool("upload", async (p, ctx, call) => {
      const w = windowOf(p.window);
      await need(w, "control");
      const { driver: d } = driverOf(w, p.tab);
      const selector = p.ref !== undefined ? refSelector(p.ref) : p.selector;
      if (typeof selector !== "string") throw fail("upload needs the file input's ref or selector");
      const files = Array.isArray(p.files) ? p.files : [];
      if (!files.length || files.length > 10) throw fail("files: 1-10 entries of { path }, { name, base64 } or { name, blob }");
      if (files.some((f: any) => f?.path !== undefined)) return uploadByPath(ctx, w, call, d, selector, files, p.approval);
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
      await need(w, "control");
      if (!p.guid) return { downloads: [...w.downloads.values()].filter(d => !notForAgents(w, d)).map(({ path: _p, hidden: _h, aside: _a, ...d }) => d) };
      const d = w.downloads.get(p.guid);
      if (d && notForAgents(w, d)) throw tabHidden();
      if (!d) throw fail(`no download ${p.guid}`);
      if (d.state !== "completed") return { ...d, path: undefined };
      const file = path.join(w.dir, "downloads", d.guid);
      if (!fs.existsSync(file)) throw fail("this download went to the user's own folder (it started before access was granted)");
      // As a value of its own: a file named only inside a text is not handed over.
      const { path: _p, hidden: _h, aside: _a, ...told } = d, file1 = { ...told, blob: await ctx.blobs.create(fs.readFileSync(file)) };
      return { ...text(file1), structuredContent: file1 };
    }),
    cookies_get: tool("cookies_get", async (p, ctx) => {
      const w = windowOf(p.window);
      await need(w, "control");
      let list = await w.cookies();
      if (typeof p.url === "string") list = forHost(list, new URL(p.url).hostname);
      else if (typeof p.domain === "string") list = forHost(list, p.domain);
      const values = p.includeValues === true;
      if (values) await need(w, "cookies");
      // Cookies of a site that is open in a hidden tab would tell what is open there.
      const secret = w.listTabs().filter(t => t.hidden).map(t => { try { return new URL(t.url).hostname; } catch { return ""; } }).filter(Boolean), theirs = new Set(secret.flatMap(h => forHost(list, h)));
      const site = new Set(secret.map(h => siteOf(`https://${h}/`)));
      list = list.filter(c => !theirs.has(c) && !site.has(siteOf(`https://${c.domain.replace(/^\./, "")}/`)));
      return { ...(secret.length ? { note: "cookies of sites in tabs the user hides are left out" } : {}), cookies: list.slice(0, 2000).map(c => values ? c : { ...c, value: `<${c.value.length} characters>` }) };
    }),
    cookies_set: tool("cookies_set", async p => {
      const w = windowOf(p.window);
      await need(w, "cookies");
      const list = parseCookies(JSON.stringify(p.cookies ?? []), "json");
      await w.setCookies(list);
      return { set: list.length };
    }),
    audio_capture: tool("audio_capture", async (p, ctx, call) => {
      const w = windowOf(p.window);
      await need(w, "audio");
      if (!w.options.tabCapture) throw fail("this window was opened without agent audio; open it again with audio (open_window audio: true) or ask the user to", "AUDIO_NOT_ENABLED");
      const settings = await settingsOf(ctx);
      if (p.action === "start") {
        const { driver: d, targetId } = driverOf(w, p.tab), id = randomUUID();
        const info = await d.info();
        // First it is shown, then it begins.
        const { by } = currentCall()!.lease!.permit;
        control.record(w.id, id, actorOf(call), targetId, by);
        const c = await Capture.start(w.cdp, d.sessionId, recordingsDir(ctx), { identityId: w.identity.id, windowId: w.id, url: info.url, format: p.format === "webm" ? "webm" : "wav", startedAt: Date.now(), by: actorOf(call) }, id).catch(error => { control.recorded(w.id, id); throw error; });
        captures.set(c.id, { capture: c, windowId: w.id, tab: targetId, by });
        if (control.isHidden(w.id, targetId) || !currentCall()!.lease!.permit.holds()) { await stopCapture(id, true); throw tabHidden(); }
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
        const { file, meta } = await stopCapture(entry.capture.id) ?? (() => { throw fail("the recording could not be saved"); })();
        const bytes = fs.readFileSync(file);
        const blob = await ctx.blobs.create(bytes);
        const mime = meta.format === "wav" ? "audio/wav" : "audio/webm";
        return text({ recording: meta, blob: { ...blob, mime } }, bytes.length <= 2 * 1024 * 1024 ? [{ type: "audio", data: bytes.toString("base64"), mimeType: mime }] : []);
      }
      throw fail("action is start, read or stop");
    }),
    audio_inject: tool("audio_inject", async (p, ctx) => {
      const w = windowOf(p.window);
      await need(w, "audio");
      if (!w.options.tabCapture) throw fail("this window was opened without agent audio, so its microphone is the real one; open it with audio: true", "AUDIO_NOT_ENABLED");
      const bytes = p.blob ? Buffer.from(await ctx.blobs.bytes(p.blob)) : Buffer.from(String(p.base64 ?? ""), "base64");
      if (bytes.length > 50 * 1024 * 1024) throw fail("audio is at most 50 MB");
      try { parseWav(bytes); } catch (error) { throw fail(`audio must be a PCM WAV file: ${(error as Error).message}`, "INVALID_ARGUMENT"); }
      const { targetId } = driverOf(w, p.tab);
      return { injected: bytes.length, ...(await w.pushMic(targetId, bytes)) };
    }),
    audio_say: tool("audio_say", async (p, ctx) => {
      const w = windowOf(p.window);
      await need(w, "audio");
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

/** Live views by `<window>:<tab>`; one screencast per tab, stopped by `view.stop`, else when the view stops asking for frames. */
const views = new Map<string, { view: LiveView; started: Promise<void> }>();
const NETWORK_HOLD_MS = 15_000;
const VIEW_IDLE_MS = 5000;
const INPUT_WAIT_MS = 50;
let viewSweeper: NodeJS.Timeout | null = null;

/** End the live views of a window (all but `except`); with the last one everything it set in the browser goes too. */
async function stopViews(w: BrowserWindow, except?: string) {
  const work: Array<Promise<unknown>> = [];
  for (const [k, v] of views) if (k.startsWith(`${w.id}:`) && k !== except) { views.delete(k); work.push(v.view.stop()); }
  if (except === undefined) { w.show(false); work.push(w.setFit(null)); }
  await Promise.all(work);
}

function liveView(w: BrowserWindow, targetId: string | undefined, opts: ViewOptions) {
  const { targetId: id, sessionId } = w.sessionOf(targetId);
  const key = `${w.id}:${id}`;
  let entry = views.get(key);
  if (entry && entry.view.sessionId !== sessionId) { void entry.view.stop(); entry = undefined; }
  if (!entry) {
    w.show(true);
    const view = new LiveView(w.cdp, sessionId);
    entry = { view, started: view.start(opts) };
    views.set(key, entry);
    entry.started.catch(() => views.delete(key));
    viewSweeper ??= setInterval(() => {
      for (const [k, v] of views) {
        const of = windows.get(k.split(":")[0]);
        if (!of?.alive) { views.delete(k); void v.view.stop(); }
        else if (Date.now() - v.view.lastPoll > VIEW_IDLE_MS) void stopViews(of);
      }
      if (!views.size && viewSweeper) { clearInterval(viewSweeper); viewSweeper = null; }
    }, 2000);
    viewSweeper.unref?.();
  }
  return { ...entry, targetId: id, key };
}

function cleanupPlan(ctx: PluginContext) {
  const list = store.list();
  return { items: [
    { id: "engine", bytes: engine.status(ctx.dataDir).onDiskBytes },
    { id: "identities", bytes: dirSize(store.dir), count: list.length },
    { id: "recordings", bytes: dirSize(recordingsDir(ctx)) + recorder.roots.reduce((n, r) => n + dirSize(r), 0) },
  ] };
}

async function purge(ctx: PluginContext, items: string[]) {
  const freed: Record<string, number> = {};
  if (items.includes("identities") || items.includes("engine")) { for (const w of [...windows.values()]) await w.close().catch(() => undefined); for (const h of hand.all()) await hand.close(h.identity); }
  if (items.includes("engine")) freed.engine = engine.remove(ctx.dataDir);
  if (items.includes("identities")) {
    for (const i of store.list()) await ctx.call("pkm.secrets", "delete", { key: secretKey(i.id) }).catch(() => undefined);
    freed.identities = dirSize(store.dir);
    fs.rmSync(store.dir, { recursive: true, force: true });
    fs.rmSync(path.join(ctx.dataDir, "windows"), { recursive: true, force: true });
    for (const g of grants.active()) grants.revoke({ id: g.id });
  }
  if (items.includes("recordings")) { await recorder.gone(null, "deleted"); freed.recordings = dirSize(recordingsDir(ctx)) + recorder.roots.reduce((n, r) => n + dirSize(r), 0); for (const dir of [recordingsDir(ctx), ...recorder.roots]) fs.rmSync(dir, { recursive: true, force: true }); }
  return { freed };
}

// ---- the identity inspector (the user's view): cookies, storage, history, downloads, network, permissions, -----------
// ---- emulation and what sites see, audio devices, and the activity timeline -----------------------------------------

type UserFn = (what: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => unknown) => (p: any, ctx: PluginContext, call: CallInfo) => Promise<unknown>;

/** Run a function in a tab's isolated world: the page's own scripts cannot see it or change what it reads. */
async function inPage<T>(w: BrowserWindow, targetId: string, fn: (...args: any[]) => T | Promise<T>, ...args: unknown[]): Promise<T> {
  const { sessionId } = w.sessionOf(targetId);
  const { executionContextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: targetId, worldName: "pkm-inspect" }, sessionId, 5000);
  const r = await w.cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: `(${fn.toString()})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }, sessionId, 10_000);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "page script failed");
  return r.result?.value as T;
}

const originOf = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; } };
const runningOf = (identityId: string) => [...windows.values()].find(w => w.identity.id === identityId && w.alive) ?? null;
/** The first tab of a window showing an origin. */
function tabOf(w: BrowserWindow, origin: string): string | null {
  return w.listTabs().find(t => t.attached && originOf(t.url) === origin)?.targetId ?? null;
}

/** What a site in a tab sees (read in an isolated world; nothing is sent anywhere). */
function fingerprint() {
  const gl = (() => {
    try {
      const c = document.createElement("canvas").getContext("webgl") as WebGLRenderingContext;
      const d = c.getExtension("WEBGL_debug_renderer_info");
      return { vendor: String(c.getParameter(d ? d.UNMASKED_VENDOR_WEBGL : c.VENDOR)), renderer: String(c.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : c.RENDERER)) };
    } catch { return null; }
  })();
  const canvasHash = (() => {
    try {
      const c = document.createElement("canvas"); c.width = 220; c.height = 30;
      const x = c.getContext("2d")!; x.textBaseline = "top"; x.font = "14px sans-serif"; x.fillRect(0, 0, 60, 20); x.fillText("PKM fingerprint 1.0", 2, 2);
      const s = c.toDataURL(); let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return (h >>> 0).toString(16);
    } catch { return null; }
  })();
  const o = Intl.DateTimeFormat().resolvedOptions();
  const nav = navigator as any;
  return Promise.all(["geolocation", "notifications", "camera", "microphone"].map(n => navigator.permissions.query({ name: n as PermissionName }).then(r => [n, r.state], () => [n, null])))
    .then(perms => ({
      userAgent: navigator.userAgent, uaPlatform: nav.userAgentData?.platform ?? null, uaBrands: nav.userAgentData?.brands?.map((b: any) => `${b.brand} ${b.version}`).join(", ") ?? null,
      platform: navigator.platform, language: navigator.language, languages: [...navigator.languages], timezone: o.timeZone, locale: o.locale, offsetMinutes: -new Date().getTimezoneOffset(),
      screen: `${screen.width}×${screen.height}`, colorDepth: screen.colorDepth, viewport: `${innerWidth}×${innerHeight}`, dpr: devicePixelRatio,
      cores: navigator.hardwareConcurrency, memoryGb: nav.deviceMemory ?? null, webdriver: !!navigator.webdriver, cookies: navigator.cookieEnabled, doNotTrack: navigator.doNotTrack ?? null,
      touchPoints: navigator.maxTouchPoints, webgl: gl, canvasHash, permissions: Object.fromEntries(perms), url: location.href,
    }));
}

function storageSummary() {
  const size = (s: Storage) => { let n = 0; for (let i = 0; i < s.length; i++) { const k = s.key(i)!; n += k.length + (s.getItem(k) ?? "").length; } return n; };
  const read = (f: () => Storage) => { try { const s = f(); return { count: s.length, bytes: size(s) * 2 }; } catch { return null; } };
  return (indexedDB.databases ? indexedDB.databases() : Promise.resolve([])).then(d => d, () => []).then(dbs => ({
    origin: location.origin, local: read(() => localStorage), session: read(() => sessionStorage), indexedDb: dbs.map(d => ({ name: d.name ?? "", version: d.version ?? 0 })),
  }));
}

function inspectorApi(u: UserFn) {
  const identityOf = (p: any) => store.get(String(p.id));
  return {
    // Cookies: values stay in the browser until the user reveals or copies one (cookies.value).
    "cookies.list": u("cookies.list", async (p, ctx) => {
      const identity = identityOf(p);
      let list = await withIdentity(ctx, identity.id, w => w.cookies());
      if (typeof p.domain === "string" && p.domain.trim()) list = list.filter(c => c.domain.replace(/^\./, "").includes(p.domain.trim().replace(/^\./, "").toLowerCase()));
      return { running: !!runningOf(identity.id), cookies: list.slice(0, 5000).map(({ value, ...c }) => ({ ...c, valueLength: value.length, size: c.name.length + value.length })), total: list.length };
    }),
    "cookies.value": u("cookies.value", async (p, ctx, call) => {
      secretsHere(call);
      const identity = identityOf(p);
      const c = (await withIdentity(ctx, identity.id, w => w.cookies())).find(x => x.name === p.name && x.domain === p.domain && x.path === (p.path ?? "/"));
      if (!c) throw fail(`no cookie ${p.name} for ${p.domain}`);
      audit.append({ actor: actorOf(call), op: p.copy ? "cookies.copy" : "cookies.reveal", identity: identity.id, outcome: "done", detail: { name: c.name, domain: c.domain } });
      return { value: c.value };
    }),
    "cookies.set": u("cookies.set", async (p, ctx, call) => {
      const identity = identityOf(p);
      const [cookie] = parseCookies(JSON.stringify([p.cookie ?? {}]), "json");
      await withIdentity(ctx, identity.id, async w => {
        // An edit without a new value keeps the old one (the view never had it).
        if (p.keepValue && p.replace) cookie.value = (await w.cookies()).find(x => x.name === p.replace.name && x.domain === p.replace.domain && x.path === (p.replace.path ?? "/"))?.value ?? cookie.value;
        if (p.replace && (p.replace.name !== cookie.name || p.replace.domain !== cookie.domain || (p.replace.path ?? "/") !== cookie.path)) await w.deleteCookie(p.replace);
        await w.setCookies([cookie]);
      });
      audit.append({ actor: actorOf(call), op: p.replace ? "cookies.edit" : "cookies.add", identity: identity.id, outcome: "done", detail: { name: cookie.name, domain: cookie.domain } });
      return { set: true };
    }),
    "cookies.delete": u("cookies.delete", async (p, ctx, call) => {
      const identity = identityOf(p);
      const list: Array<{ name: string; domain: string; path?: string }> = Array.isArray(p.cookies) ? p.cookies : [{ name: p.name, domain: p.domain, path: p.path }];
      await withIdentity(ctx, identity.id, async w => { for (const c of list.slice(0, 5000)) await w.deleteCookie(c); });
      audit.append({ actor: actorOf(call), op: "cookies.delete", identity: identity.id, outcome: "done", detail: { count: list.length } });
      return { deleted: list.length };
    }),
    "cookies.preview": u("cookies.preview", async p => {
      const list = parseCookies(String(p.text ?? ""), p.format);
      return { count: list.length, domains: [...new Set(list.map(c => c.domain.replace(/^\./, "")))].slice(0, 50) };
    }),
    // Everything a site stored in this identity: cookies, storage, caches, service workers.
    "site.clear": u("site.clear", async (p, ctx, call) => {
      const identity = identityOf(p);
      const origin = originOf(String(p.origin ?? "")) ?? originOf(`https://${String(p.origin ?? "").replace(/^\./, "")}`);
      if (!origin) throw fail("give a site (https://host)", "INVALID_ARGUMENT");
      const host = new URL(origin).hostname;
      let cookies = 0;
      await withIdentity(ctx, identity.id, async w => {
        await w.cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" }).catch(() => undefined);
        const http = origin.replace(/^https:/, "http:");
        if (http !== origin) await w.cdp.send("Storage.clearDataForOrigin", { origin: http, storageTypes: "all" }).catch(() => undefined);
        const list = forHost(await w.cookies(), host);
        for (const c of list) await w.deleteCookie(c);
        cookies = list.length;
        for (const t of w.listTabs()) if (originOf(t.url) === origin) await inPage(w, t.targetId, () => sessionStorage.clear()).catch(() => undefined);
      });
      audit.append({ actor: actorOf(call), op: "site.clear", identity: identity.id, outcome: "done", detail: { site: origin, cookies } });
      return { cleared: origin, cookies };
    }),

    // Storage of the sites open in the window: localStorage, sessionStorage, IndexedDB, and what each origin uses.
    "storage.summary": u("storage.summary", async p => {
      const w = runningOf(identityOf(p).id);
      if (!w) return { running: false, origins: [] };
      const origins = [...new Set(w.listTabs().map(t => originOf(t.url)).filter((o): o is string => !!o))];
      return { running: true, origins: await Promise.all(origins.map(async origin => {
        const tab = tabOf(w, origin);
        const seen: any = tab ? await inPage(w, tab, storageSummary).catch(() => null) : null;
        const usage = await w.cdp.send("Storage.getUsageAndQuota", { origin }, undefined, 5000).catch(() => null);
        return { origin, tab, local: seen?.local ?? null, session: seen?.session ?? null, indexedDb: seen?.indexedDb ?? [],
          usage: usage ? { bytes: usage.usage, quota: usage.quota, breakdown: (usage.usageBreakdown ?? []).filter((b: any) => b.usage > 0) } : null };
      })) };
    }),
    "storage.items": u("storage.items", async p => {
      const w = runningOf(identityOf(p).id);
      const tab = w && tabOf(w, String(p.origin));
      if (!w || !tab) throw fail("open a page of this site to see its storage");
      const items = await inPage(w, tab, (kind: string) => {
        const s = kind === "session" ? sessionStorage : localStorage;
        return Array.from({ length: Math.min(s.length, 1000) }, (_, i) => { const key = s.key(i) ?? ""; return { key, size: (s.getItem(key) ?? "").length }; });
      }, p.kind === "session" ? "session" : "local");
      return { origin: p.origin, kind: p.kind === "session" ? "session" : "local", items };
    }),
    "storage.value": u("storage.value", async (p, _ctx, call) => {
      secretsHere(call);
      const identity = identityOf(p);
      const w = runningOf(identity.id);
      const tab = w && tabOf(w, String(p.origin));
      if (!w || !tab) throw fail("open a page of this site to see its storage");
      const value = await inPage(w, tab, (kind: string, key: string) => (kind === "session" ? sessionStorage : localStorage).getItem(key), p.kind === "session" ? "session" : "local", String(p.key));
      audit.append({ actor: actorOf(call), op: "storage.reveal", identity: identity.id, outcome: "done", detail: { site: p.origin, key: String(p.key).slice(0, 100) } });
      return { value: value === null ? null : String(value).slice(0, 200_000) };
    }),
    "storage.clear": u("storage.clear", async (p, _ctx, call) => {
      const identity = identityOf(p);
      const w = runningOf(identity.id);
      if (!w) throw fail("open this browser first");
      const origin = originOf(String(p.origin));
      if (!origin) throw fail("give a site (https://host)", "INVALID_ARGUMENT");
      const kinds: string[] = Array.isArray(p.kinds) && p.kinds.length ? p.kinds : ["local", "session", "indexeddb"];
      const types = kinds.map(k => ({ local: "local_storage", indexeddb: "indexeddb", cache: "cache_storage", workers: "service_workers" } as Record<string, string>)[k]).filter(Boolean);
      if (types.length) await w.cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: types.join(",") });
      if (kinds.includes("session")) for (const t of w.listTabs()) if (originOf(t.url) === origin) await inPage(w, t.targetId, () => sessionStorage.clear()).catch(() => undefined);
      audit.append({ actor: actorOf(call), op: "storage.clear", identity: identity.id, outcome: "done", detail: { site: origin, kinds } });
      return { cleared: kinds };
    }),

    "history.list": u("history.list", async p => {
      const log = logOf(identityOf(p).id);
      const q = String(p.q ?? "").trim().toLowerCase();
      const list = log.visits.filter(v => (!p.tab || v.tab === p.tab) && (!q || `${v.url} ${v.title}`.toLowerCase().includes(q)));
      return { visits: list.slice(-Math.min(Number(p.limit) || 500, 2000)).reverse().map(v => ({ ...v, url: keptUrl(v.url), title: pageName(v) })), total: list.length };
    }),
    "history.clear": u("history.clear", async (p, _ctx, call) => {
      const identity = identityOf(p);
      logOf(identity.id).clearHistory();
      audit.append({ actor: actorOf(call), op: "history.clear", identity: identity.id, outcome: "done" });
      return { cleared: true };
    }),

    "downloads.list": u("downloads.list", async p => {
      const identity = identityOf(p);
      const w = runningOf(identity.id);
      return { downloads: [...logOf(identity.id).downloads].reverse().map(d => ({ ...d, file: undefined,
        saved: !!(w && d.state === "completed" && fs.existsSync(path.join(w.dir, "downloads", d.guid))) })) };
    }),
    // A copy of a download kept by a window shown inside PKM, for the view to save on the user's computer.
    "downloads.get": u("downloads.get", async p => {
      const w = runningOf(identityOf(p).id);
      const file = w && path.join(w.dir, "downloads", path.basename(String(p.guid)));
      if (!file || !fs.existsSync(file)) throw fail("this download is no longer kept (only while its window is open)");
      const bytes = fs.readFileSync(file);
      if (bytes.length > 50 * 1024 * 1024) throw fail("the file is larger than 50 MB; open this browser in its own window to download it");
      const d = logOf(w.identity.id).downloads.find(x => x.guid === p.guid);
      return { name: d?.name || "download", base64: bytes.toString("base64") };
    }),
    "downloads.clear": u("downloads.clear", async p => { logOf(identityOf(p).id).clearDownloads(); return { cleared: true }; }),

    "network.list": u("network.list", async p => {
      const w = runningOf(identityOf(p).id);
      if (!w) return { running: false, requests: [] };
      // Recorded while somebody looks: from the first question until the view stops asking.
      w.hold("Network", "inspector", NETWORK_HOLD_MS);
      const q = String(p.q ?? "").trim().toLowerCase();
      const list = w.network.list().filter(e => (!p.tab || e.tab === p.tab) && (!p.type || e.type === p.type) && (!q || e.url.toLowerCase().includes(q) || e.method.toLowerCase() === q || String(e.status) === q));
      return { running: true, total: list.length, requests: list.slice(-Math.min(Number(p.limit) || 300, 1000)).reverse().map(({ requestHeaders: _q, responseHeaders: _r, ...e }) => e) };
    }),
    "network.stop": u("network.stop", async p => { runningOf(identityOf(p).id)?.release("Network", "inspector"); return { stopped: true }; }),
    "network.clear": u("network.clear", async p => { runningOf(identityOf(p).id)?.network.clear(p.tab); return { cleared: true }; }),
    "network.har": u("network.har", async (p, ctx, call) => {
      if (p.secrets === true) secretsHere(call);
      const identity = identityOf(p);
      const w = runningOf(identity.id);
      if (!w) throw fail("open this browser first");
      const list = w.network.list().filter(e => !p.tab || e.tab === p.tab);
      const pages = w.listTabs().filter(t => !p.tab || t.targetId === p.tab).map(t => ({ id: t.targetId, title: t.title || t.url, startedDateTime: new Date(w.startedAt).toISOString(), pageTimings: {} }));
      audit.append({ actor: actorOf(call), op: "network.export", identity: identity.id, outcome: "done", detail: { count: list.length, secrets: p.secrets === true } });
      return { count: list.length, text: JSON.stringify(toHar(list, { secrets: p.secrets === true, creator: "PKM Real Browser", version: ctx.manifest.version, pages }), null, 1) };
    }),

    // Permissions per site: what the identity decided, and what the pages open now report.
    "permissions.list": u("permissions.list", async p => {
      const identity = identityOf(p);
      const configured: SitePermissionChoice[] = [...(identity.permissions ?? []),
        ...identity.audio.sites.flatMap(s => [...(s.microphone && s.microphone !== "ask" ? [{ origin: s.origin, name: "microphone" as const, setting: s.microphone }] : []),
          ...(s.camera && s.camera !== "ask" ? [{ origin: s.origin, name: "camera" as const, setting: s.camera }] : [])])];
      const w = runningOf(identity.id);
      const live: Array<{ origin: string; states: Record<string, string | null> }> = [];
      if (w) for (const origin of [...new Set(w.listTabs().map(t => originOf(t.url)).filter((o): o is string => !!o))]) {
        const tab = tabOf(w, origin);
        if (!tab) continue;
        const states = await inPage(w, tab, (names: string[]) => Promise.all(names.map(n => navigator.permissions.query({ name: n as PermissionName }).then(r => [n, r.state], () => [n, null])))
          .then(Object.fromEntries), [...PERMISSION_NAMES]).catch(() => null);
        if (states) live.push({ origin, states });
      }
      return { names: PERMISSION_NAMES, defaults: { microphone: identity.audio.microphone, camera: identity.audio.camera }, configured, live, running: !!w };
    }),
    "permissions.set": u("permissions.set", async (p, _ctx, call) => {
      const identity = identityOf(p);
      const origin = originOf(String(p.origin ?? ""));
      if (!origin) throw fail("give a site (https://host)", "INVALID_ARGUMENT");
      if (!PERMISSION_NAMES.includes(p.name)) throw fail(`permission is one of ${PERMISSION_NAMES.join(", ")}`, "INVALID_ARGUMENT");
      if (!["ask", "allow", "block"].includes(p.setting)) throw fail("setting is ask, allow or block", "INVALID_ARGUMENT");
      let next;
      if (p.name === "microphone" || p.name === "camera") {
        const sites = identity.audio.sites.filter(s => s.origin !== origin);
        const old = identity.audio.sites.find(s => s.origin === origin) ?? { origin };
        const entry = { ...old, [p.name]: p.setting };
        next = store.update(identity.id, { audio: { ...identity.audio, sites: [...sites, ...(entry.microphone && entry.microphone !== "ask" || entry.camera && entry.camera !== "ask" ? [entry] : [])] } });
      } else {
        const list = (identity.permissions ?? []).filter(x => !(x.origin === origin && x.name === p.name));
        next = store.update(identity.id, { permissions: p.setting === "ask" ? list : [...list, { origin, name: p.name, setting: p.setting }] });
      }
      const w = runningOf(identity.id);
      if (w) await w.resetSitePermissions(next);
      audit.append({ actor: actorOf(call), op: "permission", identity: identity.id, outcome: "done", detail: { site: origin, name: p.name, setting: p.setting } });
      return { ok: true };
    }),

    // The emulation in effect and, with a window open, what a site in its active tab sees.
    "inspect.emulation": u("inspect.emulation", async p => {
      const identity = identityOf(p);
      const w = runningOf(identity.id);
      const e = identity.emulation;
      const effective = { proxy: identity.proxy ? proxyLabel(identity.proxy) : null, exit: identity.lastCheck?.ok ? { ip: identity.lastCheck.ip, country: identity.lastCheck.country } : null,
        country: e.country ?? null, locale: e.locale ?? null, languages: e.languages ?? (e.locale ? [e.locale] : []), timezone: e.timezone ?? null, geolocation: e.geolocation ?? null,
        userAgent: e.userAgent || w?.engineUserAgent || null, uaPlatform: e.uaPlatform ?? null, webrtc: e.webrtc ?? (identity.proxy ? "disable_non_proxied_udp" : "default"),
        viewport: w?.fit ? `${w.fit.width}×${w.fit.height} @${w.fit.dpr}x` : null, headless: w ? !!w.options.headless : null };
      let seen: any = null;
      if (w && p.seen !== false) {
        const tab = w.activeTarget ?? w.listTabs()[0]?.targetId;
        if (tab) seen = await inPage(w, tab, fingerprint).catch(() => null);
      }
      const checks = consistency(e, { exitCountry: identity.lastCheck?.ok ? identity.lastCheck.country : null, proxy: !!identity.proxy });
      const compare = seen ? [
        { id: "timezone", want: e.timezone ?? null, got: seen.timezone },
        { id: "language", want: effective.languages[0] ?? null, got: seen.languages[0] ?? seen.language },
        { id: "userAgent", want: e.userAgent || null, got: seen.userAgent },
        ...(e.uaPlatform && e.userAgent ? [{ id: "platform", want: e.uaPlatform, got: seen.uaPlatform }] : []),
      ].map(c => ({ ...c, ok: !c.want || c.want === c.got })) : [];
      return { running: !!w, effective, seen, compare, checks };
    }),
    "audio.devices": u("audio.devices", async p => {
      const identity = identityOf(p);
      const list = (kind: "sinks" | "sources") => {
        if (process.platform !== "linux") return null;
        const r = runProcessSync("pactl", ["list", "short", kind], { timeoutMs: 2000 });
        return r.status === 0 ? r.stdout.toString("utf8").split("\n").filter(Boolean).map(l => l.split("\t")[1]).filter(n => n && (kind === "sinks" || !n.endsWith(".monitor"))) : null;
      };
      const w = runningOf(identity.id);
      let page: Array<{ kind: string; label: string }> | null = null;
      const tab = w && (w.activeTarget ?? w.listTabs()[0]?.targetId);
      if (w && tab) page = await inPage(w, tab, () => navigator.mediaDevices?.enumerateDevices().then(d => d.map(x => ({ kind: x.kind, label: x.label }))) ?? []).catch(() => null);
      return { configured: { output: identity.audio.outputDevice ?? null, input: identity.audio.inputDevice ?? null, mute: identity.audio.mute, microphone: identity.audio.microphone, camera: identity.audio.camera },
        system: { outputs: list("sinks"), inputs: list("sources") }, page, muted: w?.muted ?? null, agentMic: w ? !!w.options.fakeMicFile : null };
    }),

    // One timeline: what agents did with this identity (tool calls: who, what, when) next to the user's own browsing.
    "activity.list": u("activity.list", async p => {
      const identity = identityOf(p);
      const windowIds = new Set(audit.list(2000).filter(a => a.identity === identity.id && a.window).map(a => a.window));
      const entries = audit.list(2000).filter(a => a.identity === identity.id || (!a.identity && a.window && windowIds.has(a.window)));
      const log = logOf(identity.id);
      return { items: timeline({ audit: entries, visits: log.visits, downloads: log.downloads }, { who: p.who, tab: p.tab, limit: Number(p.limit) || 300 }) };
    }),
  };
}

// ---- bookmarks ------------------------------------------------------------------------------------------------------

const isShared = (id: unknown) => typeof id === "string" && (id === SHARED || id.startsWith("s:"));

function bookmarksApi(u: UserFn) {
  const own = (p: any) => marksOf(store.get(String(p.id)).id);
  const storeFor = (p: any, id: unknown) => isShared(id) ? shared : own(p);
  const view = (p: any) => {
    const identity = store.get(String(p.id));
    return { identityId: identity.id, showBar: identity.bookmarksBar !== false, ...marksOf(identity.id).get(), shared: shared.get() };
  };
  const importTree = (p: any, tree: Tree) => {
    const target = p.target === "shared" ? shared : own(p);
    const folder = typeof p.folder === "string" && p.folder.trim() ? p.folder.trim() : null;
    let n = 0;
    if (folder) {
      const root = target.add({ parentId: p.target === "shared" ? SHARED : "other", folder: true, title: folder });
      n += target.put(root.id, [...(tree.bar.length ? [{ id: "", title: "Bookmarks bar", children: tree.bar, addedAt: Date.now() }] : []), ...tree.other]); // i18n-ok: imported folder name
    } else { n += target.put(p.target === "shared" ? SHARED : "bar", tree.bar); n += target.put(p.target === "shared" ? SHARED : "other", tree.other); }
    return n;
  };
  const count = (t: Tree) => flatten(t).length;
  return {
    "bookmarks.get": u("bookmarks.get", async p => view(p)),
    "bookmarks.add": u("bookmarks.add", async p => {
      const s = storeFor(p, p.parentId);
      const node = s.add({ parentId: p.parentId, title: p.title, url: p.url, folder: p.folder === true, index: p.index });
      return { bookmark: node, ...view(p) };
    }),
    "bookmarks.update": u("bookmarks.update", async p => { storeFor(p, p.bookmark).update(String(p.bookmark), { title: p.title, url: p.url }); return view(p); }),
    "bookmarks.remove": u("bookmarks.remove", async p => { storeFor(p, p.bookmark).remove(String(p.bookmark)); return view(p); }),
    "bookmarks.move": u("bookmarks.move", async p => {
      const from = storeFor(p, p.bookmark), to = storeFor(p, p.parentId ?? "bar");
      if (from === to) from.move(String(p.bookmark), p.parentId, Number(p.index));
      else to.put(p.parentId, [from.take(String(p.bookmark))], Number.isInteger(p.index) ? p.index : undefined);
      return view(p);
    }),
    "bookmarks.search": u("bookmarks.search", async p => ({ results: [...searchBookmarks(own(p).get(), String(p.q ?? "")), ...searchBookmarks(shared.get(), String(p.q ?? "")).map(b => ({ ...b, shared: true }))] })),
    "bookmarks.export": u("bookmarks.export", async (p, _ctx, call) => {
      const tree = p.scope === "shared" ? shared.get() : own(p).get();
      audit.append({ actor: actorOf(call), op: "bookmarks.export", identity: String(p.id), outcome: "done", detail: { count: count(tree), scope: p.scope ?? "identity" } });
      return { count: count(tree), text: toHtml(tree) };
    }),
    // Import: `dryRun` says what the file holds; the view asks the user, then imports.
    "bookmarks.import": u("bookmarks.import", async (p, _ctx, call) => {
      const { tree, skipped } = parseHtml(String(p.html ?? ""));
      if (p.dryRun) return { count: count(tree), skipped };
      const n = importTree(p, tree);
      audit.append({ actor: actorOf(call), op: "bookmarks.import", identity: String(p.id), outcome: "done", detail: { count: n } });
      return { imported: n, skipped, ...view(p) };
    }),
    // Chrome / Edge / Chromium / Brave bookmark files of this computer's user: listed first, read only when the user picks one.
    "bookmarks.sources": u("bookmarks.sources", async () => ({ sources: browserBookmarkFiles() })),
    "bookmarks.importBrowser": u("bookmarks.importBrowser", async (p, _ctx, call) => {
      const source = browserBookmarkFiles().find(s => s.path === p.path);
      if (!source) throw fail("pick one of the bookmark files PKM found (bookmarks.sources)", "INVALID_ARGUMENT");
      if (source.bytes > 20 * 1024 * 1024) throw fail("the bookmarks file is larger than 20 MB");
      const { tree, skipped } = parseChrome(fs.readFileSync(source.path, "utf8"));
      if (p.dryRun) return { count: count(tree), skipped, source };
      const n = importTree({ ...p, folder: p.folder ?? `${source.browser} (${source.profile})` }, tree);
      audit.append({ actor: actorOf(call), op: "bookmarks.import", identity: String(p.id), outcome: "done", detail: { count: n, from: `${source.browser} ${source.profile}` } });
      return { imported: n, skipped, ...view(p) };
    }),
  };
}

/** What agents may do in the browsers, for the view: grants here, permissions of PKM's in use, and jobs. */
const grantsShown = () => [...grants.active(),
  ...[...permitted].flatMap(([by, ids]) => [...ids].map(identityId => ({ id: `${by} ${identityId}`, identityId, windowId: null, kinds: ["control"], sites: "ask", expiresAt: null, from: "permission" as const }))),
  ...[...searchYes].filter(([, until]) => until > Date.now()).map(([actor, until]) => ({ id: `search:${actor}`, identityId: searchIdentity(), windowId: null, kinds: ["search"], sites: "any", expiresAt: until, from: "search" as const })),
  ...[...searchBy].filter(([by]) => permissions.permit("", by).holds()).map(([by, x]) => ({ id: `${by} search`, identityId: x.identity || searchIdentity(), windowId: null, kinds: ["search"], sites: "any", expiresAt: null, from: "search" as const })),
  ...lists.working().map(l => ({ id: `list:${l.id}`, identityId: l.identity, windowId: null, kinds: ["search"], sites: "any", expiresAt: null, from: "list" as const, title: l.name })),
  ...jobs.shown()];
const searchIdentity = () => { try { return String(JSON.parse(fs.readFileSync(searchFile(current), "utf8")).identity); } catch { return ""; } };
/** The user stops agents in a browser, whatever allowed them. */
function stopAgents(sel: { id?: string; identityId?: string; windowId?: string }): number {
  let n = grants.revoke(sel);
  for (const g of grantsShown()) {
    if (!("from" in g) || !(sel.id === g.id || sel.identityId === g.identityId || sel.windowId && windows.get(sel.windowId)?.identity.id === g.identityId)) continue;
    n++;
    if (g.from === "job") jobs.stop(g.id);
    else if (g.from === "list") void lists.pause(g.id.slice(5), "stopped");
    else if (g.id.startsWith("search:")) endSearch(g.id.slice(7));
    else { const by = g.id.split(" ")[0] as By; permissions.stopHere(g.identityId, by); permissionOver(by, g.identityId); }
  }
  return n;
}

/** How the user arranged the view (a view has no storage of its own): `layout.json`. The Inspector is closed until opened. */
interface Layout { inspector: boolean; inspectorWidth: number | null; /** Which states of a browser he was told about once. */ seen: Array<"hand" | "help">; /** Of PKM's pages; the browser's frame says it in the same. */ lang: string }
const layoutFile = (ctx: PluginContext) => path.join(ctx.dataDir, "layout.json");
function layoutOf(ctx: PluginContext): Layout {
  let saved: any = null;
  try { saved = JSON.parse(fs.readFileSync(layoutFile(ctx), "utf8")); } catch { /* never arranged */ }
  const width = Math.round(Number(saved?.inspectorWidth));
  return { inspector: saved?.inspector === true, inspectorWidth: width >= 200 && width <= 2000 ? width : null, seen: (["hand", "help"] as const).filter(x => saved?.seen?.includes?.(x)), lang: typeof saved?.lang === "string" ? saved.lang.slice(0, 20) : "" };
}
function setLayout(ctx: PluginContext, p: any): Layout {
  const was = layoutOf(ctx), next: Layout = { ...was, ...(typeof p.inspector === "boolean" ? { inspector: p.inspector } : {}), ...(Number.isFinite(p.inspectorWidth) ? { inspectorWidth: Math.round(p.inspectorWidth) } : {}),
    ...(p.seen === "hand" || p.seen === "help" ? { seen: [...new Set([...was.seen, p.seen as "hand" | "help"])] } : {}), ...(typeof p.lang === "string" ? { lang: p.lang.slice(0, 20) } : {}) };
  const tmp = `${layoutFile(ctx)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, layoutFile(ctx));
  return layoutOf(ctx);
}

function userApi() {
  const u = (what: string, fn: (p: any, ctx: PluginContext, call: CallInfo) => unknown) => async (p: any, ctx: PluginContext, call: CallInfo) => {
    userOnly(call, what);
    return withDeadline(call.deadline ?? null, () => fn(p ?? {}, ctx, call));
  };
  return {
    state: u("state", async (p, ctx, call) => {
      await syncWindows();
      // The browser's frame speaks as PKM does here, on the screen it stands on.
      if (typeof p.lang === "string" && !(call as { device?: unknown }).device && p.lang !== layoutOf(ctx).lang) {
        setLayout(ctx, { lang: p.lang });
        if (speak(p.lang)) for (const w of windows.values()) void w.label.changed();
      }
      return {
      engine: engine.status(ctx.dataDir), systemBrowsers: engine.systemBrowsers(), programs: programs(ctx.dataDir).map(p => ({ ...p, signsIn: signsInByItself(p.id) })), display: hasDisplay(), platform: `${process.platform}-${process.arch}`,
      identities: store.list().map(i => identitySummary(ctx, i)), windows: [...windows.values()].filter(w => w.alive).map(w => windowSummary(w, true)),
      grants: grantsShown(), accessRequests: [...accessAsks.values()].filter(a => a.state === "pending").map(a => ({ approvalId: a.approvalId, identityId: a.identityId, kind: a.kind, minutes: a.minutes, actor: a.actor })),
      countries: COUNTRIES.map(c => ({ code: c.code, name: c.name, languages: c.languages, timezones: c.timezones })),
      recordings: listRecordings(recordingsDir(ctx), (await settingsOf(ctx)).recordingRetentionDays), layout: layoutOf(ctx), eye: eyes.here,
        // Seen from a phone or another computer: the windows on this one's screen are out of sight.
        remote: !!(call as { device?: unknown }).device,
      };
    }),
    "layout.set": u("layout.set", async (p, ctx) => setLayout(ctx, p)),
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
    "identities.create": u("identities.create", async (p, ctx) => identitySummary(ctx, store.create({ ...(p.program ? { engine: p.program === "bundled" ? "bundled" : "system" } : p.engine ? {} : await engineFor(ctx, separate({ ...p, emulation: p.emulation ?? { country: p.country } }))), ...p,
      ...(p.country && !p.emulation ? { emulation: presetFor(p.country) } : {}) }))),
    "identities.update": u("identities.update", async (p, ctx) => {
      const { id, ...patch } = p;
      // Its program by the older names (engine, systemBrowser): the same as identities.program.
      if (patch.program === undefined && (patch.engine !== undefined || patch.systemBrowser !== undefined)) patch.program = programId({ ...store.get(id), ...patch, program: undefined });
      delete patch.profileOf;
      const before = store.get(id), next = store.update(id, patch);
      // Languages written into the profile by a version that did not note them go with the setting too.
      const languages = (preferencesPatch(before) as any).intl.accept_languages, noted = languagesFile(path.join(store.folder(id), "profile"));
      if (languages && !fs.existsSync(noted)) fs.writeFileSync(noted, languages);
      for (const w of windows.values()) if (w.identity.id === id && w.alive) await w.reapply(next);
      return identitySummary(ctx, next);
    }),
    // Another program opens it from now on, with its own profile: the one before keeps its sign-ins for when it is chosen again.
    // An open window is closed for it (`reopen`: and opened again with its pages, in the new program).
    "identities.program": u("identities.program", async (p, ctx) => {
      const identity = store.get(p.id), to = programs(ctx.dataDir).find(x => x.id === p.program);
      if (!to) throw fail(`no program ${String(p.program)} on this computer`, "INVALID_ARGUMENT");
      const w = [...windows.values()].find(x => x.identity.id === identity.id && x.alive), pages = w ? pagesOf(w) : null, headless = !!w?.options.headless;
      if (w && identity.burn) throw fail("closing this browser deletes it; it cannot be switched while it is open", "INVALID_ARGUMENT");
      if (hand.get(identity.id)) throw fail("This browser is open by hand only. Close it first.", "WINDOW_OPEN");
      if (w && !p.reopen) throw fail("close the browser first, or ask to open it again", "WINDOW_OPEN");
      if (w) await w.close();
      reopen.delete(identity.id);
      const next = store.update(identity.id, { program: to.id, engine: to.id === "bundled" ? "bundled" : "system", systemBrowser: "" });
      if (w && to.path) {
        if (pages?.urls.length) reopen.set(identity.id, pages);
        await launch(ctx, { identity: identity.id, headless }, "user:local");
      }
      return identitySummary(ctx, next);
    }),
    "identities.rename": u("identities.rename", async (p, ctx) => identitySummary(ctx, store.rename(p.id, p.name))),
    "identities.clone": u("identities.clone", async (p, ctx) => {
      const copy = store.clone(p.id, p.name);
      const pw = await getPassword(ctx, p.id);
      if (pw) await ctx.call("pkm.secrets", "set", { key: secretKey(copy.id), value: pw });
      return identitySummary(ctx, copy);
    }),
    // What deleting it would lose.
    "identities.holds": u("identities.holds", async p => {
      const i = store.get(p.id);
      return { bytes: dirSize(store.folder(i.id)), visits: logOf(i.id).visits.length, bookmarks: marksOf(i.id).size() };
    }),
    "identities.delete": u("identities.delete", async (p, ctx) => {
      for (const w of [...windows.values()]) if (w.identity.id === p.id) await w.close().catch(() => undefined);
      await hand.close(p.id);
      lists.forget(p.id);
      for (const name of store.profiles(p.id)) await wroteAll(path.join(store.folder(p.id), name));
      store.delete(p.id);
      await apps.forget(p.id);
      logs.delete(p.id);
      marks.delete(p.id);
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
      return identitySummary(ctx, store.update(p.id, { proxy: proxy ? { ...proxy, hasPassword } : null }));
    }),
    "proxy.check": u("proxy.check", async (p, ctx) => {
      const identity = store.get(p.id);
      if (!identity.proxy) throw fail("this browser has no proxy");
      const settings = await settingsOf(ctx);
      const r = await checkExit(identity.proxy, await getPassword(ctx, identity.id), String(p.echoUrl ?? settings.ipEcho));
      const next = store.update(identity.id, { lastCheck: { ...r, at: Date.now() } });
      return { ...r, identity: identitySummary(ctx, next) };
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
    /** His own browser, when he opens it himself: by hand only, unless he set it up otherwise. `url`: also into the one that is open. */
    open: u("open", async (p, ctx, call) => {
      const identity = store.get(p.identity), w = runningOf(identity.id);
      if (p.url !== undefined && !navigable(p.url)) throw fail("url must be http(s)", "INVALID_ARGUMENT");
      if (w || !hand.get(identity.id) && (p.agentAudio === true || !await opensByHand(identity))) return windowSummary(await launch(ctx, { identity: identity.id, agentAudio: p.agentAudio === true, ...(p.url ? { url: p.url } : {}) }, actorOf(call)), true);
      if (!hand.get(identity.id)) await startByHand(ctx, identity.id, { urls: p.url ? [p.url] : [] });
      return { byHand: true, identityId: identity.id };
    }),
    /** "By hand only (whole browser)", and back: "Agents can help". */
    byhand: u("byhand", async (p, ctx) => { await toHand(ctx, store.get(p.identity).id); return { byHand: true }; }),
    control: u("control", async (p, ctx, call) => { const w = await toControl(ctx, store.get(p.identity).id, actorOf(call)); return w ? windowSummary(w, true) : { byHand: false }; }),
    /** Pages that did not come back when the window opened again, or may not have: their addresses, for the user only. */
    "pages.get": u("pages.get", async p => { const k = book.get(store.get(p.identity).id); return { urls: k ? k.missing ?? pagesIn(k.windows).map(x => x.url) : [], sure: !!k?.missing }; }),
    "pages.open": u("pages.open", async (p, ctx) => {
      const i = store.get(p.identity), w = runningOf(i.id), k = book.get(i.id), urls = (Array.isArray(p.urls) ? p.urls.map(String) : k?.missing ?? []).filter((u: string) => navigable(u));
      if (w) for (const url of urls) await w.newTab(url, { background: true }); else if (hand.get(i.id)) hand.more(prepared(ctx, i.id).path, i, urls); else throw fail("Open this browser first.", "NO_WINDOW");
      return { opened: urls.length };
    }),
    "pages.done": u("pages.done", async p => { book.done(store.get(p.identity).id); return { done: true }; }),
    ...listsApi(u),
    close: u("close", async p => { await lists.pauseAll(p.identity ? store.get(p.identity).id : windowOf(p.window).identity.id, "closed"); if (p.identity) await hand.close(store.get(p.identity).id); else await windowOf(p.window).close(); return { closed: true }; }),
    mute: u("mute", async p => { const w = windowOf(p.window); await w.setMute(p.on !== false); return windowSummary(w, true); }),
    "cookies.export": u("cookies.export", async (p, ctx, call) => {
      secretsHere(call);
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
    "grants.list": u("grants.list", async () => ({ grants: grantsShown() })),
    "grants.grant": u("grants.grant", async (p, ctx, call) => {
      const identity = store.get(p.identityId);
      apps.refuseAgents(identity.id);
      const settings = await settingsOf(ctx);
      // sites: "ask" (default) | "any" | a list of sites approved up front (the rest asks).
      const preset = Array.isArray(p.sites) ? p.sites.map(parseSite) : [];
      const g = grants.grant({ identityId: identity.id, windowId: p.windowId ?? null, kinds: p.kinds, minutes: Number(p.minutes), sites: p.sites === "any" ? "any" : "ask" }, actorOf(call), settings.maxGrantMinutes);
      permissions.goOn(identity.id);
      for (const site of preset) siteApprovals.approve(identity.id, site);
      audit.append({ actor: actorOf(call), op: "grant", identity: identity.id, window: g.windowId ?? undefined, outcome: "done", detail: { kinds: g.kinds, expiresAt: g.expiresAt } });
      await refreshAccess();
      try { await toControl(ctx, identity.id, actorOf(call)); } catch (error) { grants.revoke({ id: g.id }); throw error; }
      await ctx.publish("realbrowser.access.changed", { identityId: identity.id }, { durable: false }).catch(() => undefined);
      return g;
    }),
    "grants.revoke": u("grants.revoke", async (p, ctx, call) => {
      const n = stopAgents({ id: p.id, identityId: p.identityId, windowId: p.windowId });
      if (p.identityId) { siteApprovals.remove(p.identityId); uploadFolders.forget(p.identityId); }
      for (const [id, c] of captures) if (!grants.find(windows.get(c.windowId)?.identity.id ?? "", c.windowId, "audio")) await stopCapture(id);
      audit.append({ actor: actorOf(call), op: "revoke", identity: p.identityId, window: p.windowId, outcome: "done", detail: { revoked: n } });
      await refreshAccess();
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
    // The user takes a window from the agents until they hand it back: every agent call on it answers "handoff".
    "handoff.take": u("handoff.take", async (p, ctx, call) => {
      const w = windowOf(p.window), tab = await w.visibleTab();
      if (!tab) throw fail("this window has no tab");
      const h = await enterHandoff(ctx, w, `${w.id}:${tab}`, "user", "the user took over", driverOf(w, tab).driver);
      audit.append({ actor: actorOf(call), op: "handoff", identity: w.identity.id, window: w.id, tab, outcome: "done" });
      return h;
    }),
    "handoff.resume": u("handoff.resume", async p => {
      const key = `${p.window}:${p.tab}`, had = handoffs.has(key);
      await attend.end(String(p.window), String(p.tab), "user");
      handoffs.delete(key);
      return { resumed: had };
    }),
    // The user hides a tab from agents, or lets them see it again. Nothing else ends it.
    "tab.hide": u("tab.hide", async (p, _ctx, call) => { const w = windowOf(p.window); hideTab(w, String(p.tab), p.on !== false, actorOf(call)); await w.label.changed(); return { tabs: w.listTabs() }; }),
    // Live view: the latest screencast frame of a tab (long poll with `since`), the user's input, navigation.
    "view.frame": u("view.frame", async p => {
      const w = windowOf(p.window);
      // Without a tab: the window's active tab. Only that one streams; the others' screencasts stop at once.
      const opts = { quality: p.quality, maxWidth: p.maxWidth, maxHeight: p.maxHeight, scale: Number(p.scale) || 1 };
      w.lastUse = Date.now();
      const { view, started, targetId } = liveView(w, p.tab, opts);
      void stopViews(w, `${w.id}:${targetId}`);
      await started;
      if (p.maxWidth && view.differs(opts)) await view.resize(opts).catch(() => undefined);
      // Nothing new: no frame (the view keeps the one it has). Only a view that never got one asks for a still.
      let frame = await view.next(typeof p.since === "number" ? p.since : undefined, Math.min(Number(p.waitMs) || 1000, 5000));
      if (!view.frame && !view.stopped) { await view.still().catch(() => undefined); frame = view.frame; }
      const tab = w.tabs.get(targetId);
      return { window: w.id, tab: targetId, url: tab?.url ?? "", title: tab?.title ?? "", handoff: handoffs.get(`${w.id}:${targetId}`) ?? null,
        agent: accessUntil(w) !== null, frame, tabs: w.listTabs(), closed: w.closedTabs.length, fit: w.fit };
    }),
    "view.input": u("view.input", async p => {
      const w = windowOf(p.window);
      const { targetId, sessionId } = w.sessionOf(p.tab);
      const commands = inputCommands(p.events);
      // Written at once, in order. The browser answers when the page has handled an event: a slow page must not hold the
      // user's next keys back, so its answers are waited for only briefly.
      const sent = Promise.allSettled(commands.map(([method, params]) => w.cdp.send(method, params, sessionId)));
      await Promise.race([sent, new Promise(r => setTimeout(r, INPUT_WAIT_MS))]);
      if (commands.some(([, params]) => params.type !== "mouseMoved" || params.buttons)) views.get(`${w.id}:${targetId}`)?.view.expect();
      return { dispatched: commands.length };
    }),
    // The view shows this window no longer (another part, another page of PKM, the view was closed).
    "view.stop": u("view.stop", async p => {
      const w = windows.get(String(p.window));
      if (w?.alive) await stopViews(w);
      return { stopped: true };
    }),
    // The user's own window: what it shows, and to the front with it.
    "window.current": u("window.current", async p => {
      const w = windowOf(p.window), tab = (await w.sync(), await w.visibleTab()), info = tab ? w.tabs.get(tab) : undefined;
      return { tab, title: info?.title ?? "", url: info?.url ?? "", tabs: w.tabs.size, hidden: !!tab && control.isHidden(w.id, tab) };
    }),
    "window.memory": u("window.memory", async p => ({ bytes: await browserMemory(windowOf(p.window).cdp).catch(() => null) })),
    // Start a hidden browser afresh with the same profile and pages (PKM does this itself when it grew too large).
    "window.restart": u("window.restart", async (p, ctx) => {
      const w = windowOf(p.window);
      if (!w.options.headless || w.identity.burn) throw fail("only a hidden browser that is kept can be restarted", "INVALID_ARGUMENT");
      await restartHidden(ctx, w, await browserMemory(w.cdp).catch(() => null));
      return windowSummary(windowOf(w.id), true);
    }),
    "window.front": u("window.front", async p => { await windowOf(p.window).front(typeof p.tab === "string" ? p.tab : undefined); return { ok: true }; }),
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
      const userUrl = (raw: unknown) => {
        let url = String(raw ?? "").trim();
        if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
        if (url && !navigable(url)) throw fail("enter an http(s) address", "INVALID_ARGUMENT");
        return url || undefined;
      };
      switch (p.action) {
        case "new": {
          const id = await w.newTab(userUrl(p.url), p.index !== undefined ? { index: Number(p.index) } : {});
          if (p.background) { const prev = w.listTabs().find(x => x.targetId !== id && x.active); if (prev) await w.activate(prev.targetId).catch(() => undefined); }
          return { targetId: id, tabs: w.listTabs() };
        }
        case "duplicate": {
          const from = w.tabs.get(String(p.targetId));
          if (!from) throw fail(`no tab ${p.targetId}`);
          const index = w.order.indexOf(String(p.targetId)) + 1;
          return { targetId: await w.newTab(navigable(from.url) ? from.url : undefined, { index, hidden: control.isHidden(w.id, String(p.targetId)) }), tabs: w.listTabs() };
        }
        case "activate": await w.activate(String(p.targetId)); return { tabs: w.listTabs() };
        case "close": await w.closeTab(String(p.targetId)); return { tabs: w.listTabs() };
        case "move": w.moveTab(String(p.targetId), Number(p.index)); return { tabs: w.listTabs() };
        case "restore": { const id = await w.restoreTab(); if (id) await w.activate(id).catch(() => undefined); return { targetId: id, tabs: w.listTabs() }; }
        default: throw fail("action is new, duplicate, activate, close, move or restore", "INVALID_ARGUMENT");
      }
    }),
    // The live view's size: pages of a window without a screen are laid out at the pane's size and pixel ratio (fit), or
    // keep their own size and are shown letterboxed (fit: false). The user's own window keeps its size, always.
    "view.fit": u("view.fit", async p => {
      const w = windowOf(p.window);
      await w.setFit(p.fit === false ? null : { width: Number(p.width), height: Number(p.height), dpr: Number(p.dpr) || 1 });
      return { fit: w.fit };
    }),
    // The page's selected text, so the view can copy it (Ctrl+C in the live view).
    "view.selection": u("view.selection", async p => {
      const w = windowOf(p.window);
      const { targetId } = w.sessionOf(p.tab);
      return { text: String(await inPage(w, targetId, () => String(getSelection?.() ?? "").slice(0, 100_000)).catch(() => "")) };
    }),
    // His own steps: begun by his click only, never by an agent or another plugin.
    "record.start": u("record.start", async (p, ctx, call) => { const i = p.window ? windowOf(p.window).identity : store.get(p.identity); apps.refuseAgents(i.id); recorder.ready(i); if (lists.working().some(l => l.identity === i.id)) throw fail("A list of pages is read in this browser. Pause it first.", "BUSY"); return recorder.start(await reachable(ctx, p, actorOf(call)), p); }),
    "record.state": u("record.state", async () => ({ ...recorder.status(), run: repeats.now() })),
    "record.pause": u("record.pause", () => recorder.pause()),
    "record.resume": u("record.resume", () => recorder.resume()),
    "record.undo": u("record.undo", () => recorder.undo()),
    "record.mic": u("record.mic", p => recorder.mic(p.on)),
    /** `{ yes }`: his answer whether another computer of his may listen. */
    "record.there": u("record.there", p => recorder.there(p.yes)),
    /** The test of his microphone in the bar: `{ do: "start" | "next" | "again" | "end" }`. */
    "record.test": u("record.test", p => recorder.test(p.do)),
    "record.stop": u("record.stop", () => recorder.stop()),
    "record.list": u("record.list", async () => ({ recordings: recorder.list() })),
    "record.get": u("record.get", async p => recorder.get(p.id)),
    "record.picture": u("record.picture", async (p, ctx) => { const b = recorder.picturesOf(p.id, p.step); return b ? { blob: await ctx.blobs.create(b), mime: "image/jpeg", ...(b.length < 400_000 ? { data: b.toString("base64") } : {}) } : { blob: null }; }),
    "record.rename": u("record.rename", async p => recorder.rename(p.id, p.title)),
    "record.step.remove": u("record.step.remove", async p => recorder.removeStep(p.id, p.step)),
    "record.note": u("record.note", async p => p.note === undefined ? recorder.say(p.id, p.step, p.text) : recorder.setNote(p.id, p.note, p)),
    "record.input": u("record.input", async p => recorder.input(p.id, p.was, p)),
    "record.step.address": u("record.step.address", async p => recorder.change(p.id, p.step, p.address)),
    /** His steps as a Recipe: private, like everything new there. Made again after a change it is the next version of the same. */
    "record.recipe": u("record.recipe", async (p, ctx) => keepRecipe(ctx, String(p.id), Array.isArray(p.says) ? p.says.map(String) : [])),
    "record.delete": u("record.delete", async p => recorder.delete(p.id)),
    // The steps again, with other values: runs on by itself; `record.run` says how far it is.
    "record.replay": u("record.replay", async (p, ctx, call) => { if (p.id) recorder.get(p.id); const w = await reachable(ctx, p, actorOf(call)); return { ...repeats.start({ ...p, window: w.id }), window: w.id }; }),
    "record.run": u("record.run", async p => repeats.state(String(p.run), Math.min(Number(p.waitMs) || 0, 20_000))),
    "record.run.stop": u("record.run.stop", async p => repeats.stop(String(p.run))),
    ...inspectorApi(u),
    ...bookmarksApi(u),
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
async function sweepLeftovers(ctx: PluginContext, kept: Set<string>) {
  for (const i of store.list().filter(x => x.burn && !kept.has(x.id))) {
    try { store.delete(i.id); } catch { /* already gone */ }
    await ctx.call("pkm.secrets", "delete", { key: secretKey(i.id) }, { deadlineMs: 5000 }).catch(() => undefined);
    audit.append({ actor: "system", op: "identity.burned", identity: i.id, outcome: "done", detail: { leftover: true } });
  }
  const left = path.join(ctx.dataDir, "windows");
  if (!kept.size) fs.rmSync(left, { recursive: true, force: true });
  for (const name of (() => { try { return fs.readdirSync(left); } catch { return []; } })()) if (!kept.has(name)) fs.rmSync(path.join(left, name), { recursive: true, force: true });
  for (const name of (() => { try { return fs.readdirSync(recordingsDir(ctx)); } catch { return []; } })())
    if (name.endsWith(".wav.part")) fs.rmSync(path.join(recordingsDir(ctx), name), { force: true });
}

/** `pkm.realbrowser.control` v1, for PKM's own plugins that drive a window of this browser by other ways (Desktop Control). */
function controlApi() {
  const m = <T>(fn: (plugin: string, p: any, call: CallInfo) => Promise<T>) => async (p: any, _ctx: PluginContext, call: CallInfo) => {
    if (!call.caller || !/^pkm\.[a-z0-9-]+$/.test(call.caller)) throw fail("this is for PKM's own plugins", "PLUGINS_ONLY");
    return fn(call.caller, p ?? {}, call);
  };
  const hiddenHost: HiddenHost = { windows: () => [...windows.values()].filter(w => w.alive), hand: () => hand.all() };
  return {
    /** "Agent Controlled" while a job holds the window; attach again before `until`. Refused when the tab in front is hidden, or when it cannot be shown. */
    attach: m(async (plugin, p) => {
      const w = windowOf(p.window), tab = await w.visibleTab(), job = String(p.job ?? ""), by = `plugin:${plugin}`;
      if (tab && control.isHidden(w.id, tab)) throw tabHidden();
      const until = control.attach(w.id, job, { plugin: by, ms: Number(p.ms) || 60_000, tab });
      try { await w.label.confirm(tab); } catch (error) { control.detach(w.id, job, by); throw error; }
      return { until };
    }),
    detach: m(async (plugin, p) => ({ detached: control.detach(String(p.window), String(p.job ?? ""), `plugin:${plugin}`) })),
    /** The browser windows that show a hidden tab: process and place on the screen, no titles. */
    hidden: m(async () => ({ windows: await hiddenWindows(hiddenHost) })),
  };
}

/**
 * `pkm.realbrowser.record` v1, for Voice: what the user says while he records, and his spoken commands. They are the functions of the
 * buttons. To begin a recording is not among them: that takes his click. No agent gets here, not through Voice either.
 */
function recordApi() {
  const m = <T>(fn: (p: any) => T | Promise<T>) => async (p: any, _ctx: PluginContext, call: CallInfo) => {
    if (call.caller !== "pkm.voice") throw fail("this is for PKM's Voice", "VOICE_ONLY");
    if (/^(mcp|agent):/.test(call.origin ?? call.actor ?? "")) throw fail("only the user himself says this", "USER_ONLY");
    return fn(p ?? {});
  };
  return {
    status: m(() => recorder.status()),
    /** He turned the microphone on for his recording, by his own click: Voice may listen for it. */
    listening: m(async () => ({ on: recorder.hears(), ...(recorder.asked() ? { asked: true } : {}), names: await recorder.names() })), note: m(p => recorder.addNote(p)),
    pause: m(() => recorder.pause()), resume: m(() => recorder.resume()), undo: m(() => recorder.undo()), drop: m(p => recorder.drop(p.at === undefined ? undefined : Number(p.at))), stop: m(() => recorder.stop()),
  };
}

export { readWebPage, searchWeb } from "./automations.js";
export default definePlugin({
  async activate(ctx) {
    current = ctx;
    store = new IdentityStore(ctx.dataDir);
    shared = new BookmarkStore(path.join(ctx.dataDir, "bookmarks-shared.json"), "s:");
    audit = new Audit(ctx.dataDir);
    // Profiles from before 0.8.1 get their owner noted once; nothing in them is touched.
    for (const i of store.list()) if (!i.profileOf && used(store.profileDir(i.id))) store.update(i.id, adopt(ctx.dataDir, i, store.profileDir(i.id)));
    await apps.load();
    speak(layoutOf(ctx).lang);
    lists.load();
    for (const i of store.list()) hand.find(i, store.profileDir(i.id, i.program ?? ""));
    const kept = await takeOver(ctx);
    for (const h of hand.all()) kept.add(h.identity);
    // When this version runs: PKM delivers its events only then.
    setTimeout(() => void dropOldSettings(ctx), 500).unref?.();
    recorder.sweep();
    await sweepLeftovers(ctx, kept).catch(error => ctx.log.warn(`cleanup of leftovers: ${(error as Error).message}`));
    sweeper = setInterval(() => { void refreshAccess(); work.look(); }, 5000);
    sweeper.unref?.();
    tender = setInterval(() => { tending ??= tendHidden(ctx).catch(error => ctx.log.warn(`hidden browsers: ${(error as Error).message}`)).finally(() => { tending = null; }); }, CHECK_MS);
    tender.unref?.();
  },
  events: {
    "settings.changed": async (event: PkmEvent<{ key?: string; plugin?: string; previous?: unknown }>, ctx) => { if (event.payload?.plugin === ctx.id) await wasSwitchedOff(ctx, String(event.payload.key), event.payload.previous); },
    "pkm.permission.changed": async (event: PkmEvent<{ id?: string; state?: string; asker?: string }>) => {
      const by = permissions.changed(event.payload ?? {});
      if (by) permissionOver(by);
    },
    "pkm.approval.changed": async (event: PkmEvent<{ id?: string; owner?: string; state?: string; decidedBy?: string | null }>, ctx) => {
      if (event.payload?.owner !== ctx.id) return;
      await accessDecided(ctx, event.payload);
      await searchDecided(ctx, event.payload);
      if (event.payload.state !== "pending") { repeats.decided(event.payload.id, event.payload.state); await apps.decided(event.payload.id); }
    },
  },
  async deactivate() {
    lists.shutdown();
    await work.end();
    eyes.closeAll();
    apps.shutdown();
    attend.stop();
    await jobs.closeAll();
    repeats.stopAll();
    await recorder.gone(null, "PKM was updated or ended");
    if (sweeper) clearInterval(sweeper);
    if (tender) clearInterval(tender);
    if (viewSweeper) clearInterval(viewSweeper);
    for (const v of views.values()) void v.view.stop();
    views.clear();
    // Nothing an agent was allowed outlives this version.
    for (const g of grantsShown()) grants.revoke({ id: g.id });
    permitted.clear();
    await refreshAccess().catch(() => undefined);
    // One that is just starting is treated like the others. When it takes too long, the open ones go first, and it ends as soon as it is there.
    const late = [...starting.values()].map(p => p.then(w => w, () => null));
    if (late.length) await Promise.race([Promise.all(late), new Promise(r => setTimeout(r, 1500))]);
    if (current) await handOver(current);
    await Promise.all(late.map(async p => { const w = await p; if (w && !handed.has(w.id) && w.alive) await w.kill().catch(() => undefined); }));
    windows.clear();
    for (const l of logs.values()) l.flush();
  },
  commands: {
    windows: async () => ({ windows: [...windows.values()].filter(w => w.alive).map(w => windowSummary(w, false)) }),
    "revoke-all": async (_p, ctx, call) => {
      userOnly(call, "revoke-all");
      let n = 0;
      for (const g of grantsShown()) n += stopAgents({ id: g.id });
      for (const i of store.list()) siteApprovals.remove(i.id);
      await refreshAccess();
      return { revoked: n };
    },
  },
  // Only so that this plugin runs while such a browser is open.
  timers: { [EYE_TIMER]: () => undefined },
  tools: agentTools(),
  capabilities: {
    "pkm.realbrowser": { ...userApi(),
      // Actions of PKM's Recipes (`contributes.automations`, automations.ts).
      "automations.search_web": (p: any, ctx: PluginContext, call: CallInfo) => withDeadline(call.deadline ?? null, () => searchWeb(q => search.search(q, ctx, call, askerOf(call)), p)),
      "automations.repeat_shown_steps": (p: any, ctx: PluginContext) => repeats.action(p, { window: forRecipe, call: (c, m, x) => ctx.call(c, m, x as Record<string, unknown>, { deadlineMs: 5000 }) }),
      "automations.read_web_page": (p: any, ctx: PluginContext, call: CallInfo) => withDeadline(call.deadline ?? null, () => readWebPage(q => search.read(q, ctx, call, askerOf(call)), p)) },
    "pkm.realbrowser.app": appApi(apps, appHost),
    "pkm.realbrowser.control": controlApi(),
    "pkm.realbrowser.job": jobs.api(),
    "pkm.realbrowser.record": recordApi(),
    "pkm.attention.owner": attentionOwner<PluginContext>(async (a, ctx) => a.key.startsWith(COOKIES_ASK) ? (await cookiesChosen(a.key, a.action), { state: "done" }) : a.key === ALWAYS ? (await attentionOf(ctx).clear(ALWAYS), { state: "done" }) : a.key.startsWith(LIST_DONE) ? (await attentionOf(ctx).clear(a.key), { state: "done" }) : attend.respond(a)),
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
        apps.refuseAgents(identity.id);
        const running = [...windows.values()].find(w => w.identity.id === identity.id && w.alive);
        if (!running && !await mayUse(identity, null, "control")) throw new AccessError(`the user has not let agents open "${identity.name}"`, { identityId: identity.id, windowId: null, kind: "control", line: lineOf(identity, "control") });
        const w = running ?? await launch(ctx, { identity: identity.id }, actorOf(call));
        await need(w, "control");
        return driving(actorOf(call), "session.open", w, undefined, async () => {
          const targetId = await w.newTab();
          const { width, height } = await new Driver(w.cdp, w.sessionOf(targetId).sessionId).viewport();
          return { sessionId: `${w.id}:${targetId}`, display: { width, height } };
        });
      },
      observe: async (p: any, ctx: PluginContext, call: CallInfo) => {
        const { w, targetId } = computerSession(p?.sessionId);
        await need(w, "control");
        return driving(actorOf(call), "observe", w, targetId, async () => {
          const { driver: d } = driverOf(w, targetId);
          const [{ blob }, info, vp] = await Promise.all([screenshotBlob(ctx, d), d.info(), d.viewport()]);
          return { screenshot: blob, width: vp.width, height: vp.height, cursor: d.cursor, url: info.url, focus: info.title };
        });
      },
      act: async (p: any, ctx: PluginContext, call: CallInfo) => {
        const { w, targetId } = computerSession(p?.sessionId);
        await need(w, "control");
        return driving(actorOf(call), "act", w, targetId, async () => {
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
        });
      },
      "session.close": async (p: any, _ctx: PluginContext, call: CallInfo) => {
        const { w, targetId } = computerSession(p?.sessionId);
        await need(w, "control");
        await driving(actorOf(call), "session.close", w, targetId, () => w.closeTab(targetId)).catch(error => { if (["TAB_HIDDEN", "ACCESS_ENDED"].includes(error.code)) throw error; });
        return { closed: true };
      },
    },
  },
});

export type { RecordingMeta };
