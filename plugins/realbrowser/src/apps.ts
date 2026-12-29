/**
 * A browser for one plugin and one web app (`pkm.realbrowser.app` v1): pkm.teams keeps Microsoft Teams open in it, without a
 * window, while the user works in their own. The plugin names a site of the list below, never an address.
 *
 * - The user allows it once, on PKM's approval card, for one browser: a new one made for it, or one they chose.
 * - Hidden, its page opens only that app and Microsoft's sign-in pages. Everything else is stopped before it is sent.
 * - `run` gives the plugin's own code to the page, in a world of its own the page cannot see, and only while the app itself
 *   is shown, never on a sign-in page. It cannot send anything there: gate.ts stops the app's own request for that.
 * - Sending needs a second yes of the user (`ask.write`). Then `write.*` lets one message out at a time: the plugin says chat and
 *   text first, this file types exactly that text, and only that message passes. Answers are small, plain data, and refused when a sign-in token is in them. Cookies,
 *   the profile, pictures of the page and other browsers are not to be had here.
 * - `picture.*` gives one picture that stands in a message, by the app's id of it (picture.ts).
 * - Agents cannot use such a browser, whatever the user granted before.
 * - One process per profile. When the user opens it as a window, the hidden one goes; when that window closes, it comes back.
 */
import { createHash, randomUUID } from "node:crypto";
import type { CallInfo, PluginContext } from "@pkm/sdk";
import type { CdpEvent } from "./cdp.js";
import { judge, judgeMark, type Mark, type Write } from "./gate.js";
import type { Memory } from "./memory.js";
import { leanPatterns, skipOf } from "./lean.js";
import type { Identity } from "./model.js";
import { kindOfPicture, MAX_PICTURE, MOST_WANTED, PICTURE_MS, pictureOf, type PictureSites, type Wanted } from "./picture.js";
import type { BrowserWindow } from "./window.js";

export interface Site {
  /** The name of the browser made for it, and what it is called on the card. */
  name: string;
  start: string;
  hosts: string[];
  /** Pages of these hosts that would hand over to the program installed on this computer: never opened. */
  handOver: RegExp;
  /** Hosts (with everything below them) where one signs in. */
  signIn: string[];
  /** Requests that would tell others that the user read something: never sent from the hidden page. */
  readMarks: string[];
  /** The requests that send something: see gate.ts. */
  sends: string[];
  /** Where the app keeps the pictures of its messages. */
  pictures: PictureSites;
  /** Where the user ends it. */
  place: { en: string; "zh-hans": string };
}
const START_TEAMS = "https://teams.cloud.microsoft/";
export const SITES: Record<string, Site> = {
  teams: { name: "Microsoft Teams", start: START_TEAMS, hosts: ["teams.cloud.microsoft", "teams.microsoft.com"], handOver: /^\/(l|dl)(\/|$)/i, signIn: ["microsoftonline.com", "login.microsoft.com", "login.live.com", "sts.microsoft.com"],
    // The browser compares capital letters: `consumptionhorizon` and `consumptionHorizonBookmark`.
    readMarks: ["*onsumption?orizon*"], sends: ["*/conversations/*/messages*"],
    pictures: { hosts: ["teams.cloud.microsoft", "teams.microsoft.com", "asm.skype.com"], path: /\/objects\/([\w-]{5,200})\/(?:views|content)\//i, patterns: ["*/objects/*/views/*", "*/objects/*/content/*"] }, place: { en: "the Teams page", "zh-hans": "Teams 页面" } },
};
export type PageKind = "app" | "sign-in" | "other" | "loading";
export function kindOf(site: Site, url: string): PageKind {
  let u: URL;
  try { u = new URL(url); } catch { return "loading"; }
  if (u.protocol === "about:") return "loading";
  if (u.protocol !== new URL(site.start).protocol) return "other";
  if (site.hosts.includes(u.hostname)) return "app";
  return site.signIn.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`)) ? "sign-in" : "other";
}

/** A JSON Web Token, or a long bearer-like code: no read of an app needs one. */
const TOKEN = /eyJ[\w-]{8,}\.[\w-]{8,}|[\w+/-]{200,}/;
const MAX_SCRIPT = 200_000, MAX_RESULT = 400_000, MAX_RUN_MS = 60_000, ASK_MS = 15 * 60_000, WRITE_MS = 90_000, MAX_TEXT = 4000;

export interface App { site: string; /** None yet: it is made when the user allowed it. */ browser: string | null; approval?: string; allowedAt?: number; /** To be kept open. */ wanted?: boolean; /** PKM closed it: it needed too much memory. */ stopped?: { at: number; bytes: number | null }; /** It may send messages too. */ write?: { approval?: string; allowedAt?: number } }
export type WriteAccess = "off" | "asked" | "allowed" | "denied";
/** By plugin. `made`: the browser made for it, used again when it asks again. */
interface Kept { apps: Record<string, App>; made: Record<string, string> }

/** What this file needs of the rest of the plugin. */
export interface Host {
  ctx(): PluginContext;
  identities(): Identity[];
  create(ctx: PluginContext, name: string): Promise<Identity>;
  running(identity: string): BrowserWindow | undefined;
  launch(ctx: PluginContext, p: { identity: string; headless: boolean }, by: string): Promise<BrowserWindow>;
  /** Ends what agents may do with this browser. */
  revoke(identity: string): void;
  memory(w: BrowserWindow): Promise<Memory | null>;
  /** Reading or typing in its page, as every other use by something that is not the user: refused, and ended, when the user hides the tab. */
  drive<T>(w: BrowserWindow, plugin: string, op: string, fn: () => Promise<T>): Promise<T>;
  /** The user hides its page from everyone. */
  hides(w: BrowserWindow): boolean;
  audit(entry: { actor: string; op: string; identity?: string; window?: string; outcome: string; detail?: unknown }): void;
}

const cpuSeconds = (w: BrowserWindow) => w.cdp.send<{ processInfo: Array<{ cpuTime: number }> }>("SystemInfo.getProcessInfo", {}, undefined, 5000)
  .then(r => r.processInfo.reduce((n, p) => n + p.cpuTime, 0), () => null);
/** What a paused request would send. */
function bodyOf(request: { postData?: string; postDataEntries?: Array<{ bytes?: string }> }): string | null {
  return request.postDataEntries?.length ? Buffer.concat(request.postDataEntries.map(p => Buffer.from(p.bytes ?? "", "base64"))).toString("utf8") : request.postData ?? null;
}
const refuse = (code: string, message: string) => Object.assign(new Error(message), { name: "PkmCallError", outcome: "rejected", reason: code, code });
type Cookies = Awaited<ReturnType<BrowserWindow["cookies"]>>;

export class PluginApps {
  private kept: Kept | null = null;
  private settling = new Map<string, Promise<unknown>>();
  private ended = false;
  private queue = new Map<string, Promise<unknown>>();
  /** Sign-ins that last "until the browser closes", from one window of a profile to the next. */
  private carried = new Map<string, Cookies>();
  /** Windows PKM opened for signing in, not the user on their own. */
  private forSignIn = new Set<string>();
  private stopped = new Set<string>();
  private told = new Set<string>();
  /** Asked and refused, until it asks again. */
  private denied = new Set<string>();

  constructor(private readonly host: Host) {}

  private async all(): Promise<Record<string, App>> {
    this.kept ??= (await this.host.ctx().store.get<Kept>("apps")).value ?? { apps: {}, made: {} };
    return this.kept.apps;
  }
  private async save() { await this.host.ctx().store.commit({ changes: [{ key: "apps", value: this.kept }] }); }
  private changed(plugin: string) { void this.host.ctx().publish("realbrowser.app.changed", { plugin }, { durable: false }).catch(() => undefined); }

  // ---- for the rest of the plugin ------------------------------------------------------------------------------------------

  /** The plugin a browser belongs to. Known after `load`. */
  ownerOf(identity: string): string | null {
    return Object.entries(this.kept?.apps ?? {}).find(([, a]) => a.browser === identity)?.[0] ?? null;
  }
  /** Not to be closed for being unused. */
  keeps(identity: string) { return Object.values(this.kept?.apps ?? {}).some(a => a.browser === identity && a.allowedAt && a.wanted); }
  async load() { this.ended = false; await this.all(); }
  /** The plugin stops: no window comes back. */
  shutdown() { this.ended = true; }
  /** For every way an agent or another plugin comes to a browser. */
  refuseAgents(identity: string | undefined) {
    const owner = identity && this.ownerOf(identity);
    if (owner) throw refuse("BELONGS_TO_PLUGIN", `this browser is only for the plugin ${owner}; agents cannot use it`);
  }
  async forget(identity: string) {
    const apps = await this.all();
    for (const [plugin, a] of Object.entries(apps)) if (a.browser === identity) { delete apps[plugin]; await this.save(); this.changed(plugin); }
  }

  /** Closed to open the same profile in another way. */
  async leave(w: BrowserWindow) {
    const cookies = await w.cookies().then(all => all.filter(c => !(c.expires > 0)), () => [] as Cookies);
    if (cookies.length) this.carried.set(w.identity.id, cookies);
    this.stopped.add(w.id);
    await w.close();
  }
  /** A new window of any browser, before it shows its pages. */
  async launched(w: BrowserWindow) {
    const identity = w.identity.id, plugin = this.ownerOf(identity);
    if (!plugin) return;
    // A restarted one keeps its id.
    this.blocked.delete(w.id);
    this.unread.delete(w.id);
    this.sendsStopped.delete(w.id);
    this.writes.delete(w.id);
    this.marks.delete(w.id);
    this.counts.delete(w.id);
    this.wanted.delete(w.id);
    const cookies = this.carried.get(identity);
    this.carried.delete(identity);
    if (cookies) await w.setCookies(cookies).catch(() => undefined);
    if (w.options.headless) {
      await this.guard(w, SITES[this.kept!.apps[plugin].site]);
      // Minimized before Teams is in it: a hidden page draws nothing, and an app does not take its messages for read.
      w.sleeps = true;
      await w.minimize(true).catch(error => this.host.ctx().log.warn(`browser of ${plugin}: ${(error as Error).message}`));
    }
    w.onClosed(() => {
      this.forSignIn.delete(w.id);
      this.changed(plugin);
      if (this.stopped.delete(w.id) || w.options.headless || this.ended) return;
      // The user closed the window: back to hidden, once the profile is free.
      setTimeout(() => void (this.ended ? Promise.resolve() : this.open(plugin)).catch(error => this.host.ctx().log.warn(`browser of ${plugin}: ${(error as Error).message}`)), 1500).unref?.();
    });
    this.changed(plugin);
  }

  /** Hidden pages go nowhere but to the app and its sign-in; a page they open in a new tab is closed. */
  private async guard(w: BrowserWindow, site: Site) {
    const marks = [...site.readMarks, ...site.sends, ...site.pictures.patterns].map(urlPattern => ({ urlPattern, requestStage: "Request" })), patterns = [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }, ...marks, ...leanPatterns()], workers = [...marks, { urlPattern: "*", requestStage: "Request" }];
    const like = (list: string[]) => list.map(p => new RegExp(p.split("*").map(x => x.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, ".")).join(".*"), "i")), isMark = like(site.readMarks), isSend = like(site.sends);
    const send = (method: string, params: Record<string, unknown>, session?: string) => w.cdp.send(method, params, session, 10_000).catch(() => undefined);
    w.cdp.on((e: CdpEvent) => {
      if (e.method === "Fetch.requestPaused") {
        const { requestId, request, frameId } = e.params;
        const answer = (responseCode: number, body: string) => {
          const origin = String(request.headers?.Origin ?? request.headers?.origin ?? "");
          void send("Fetch.fulfillRequest", { requestId, responseCode, body: Buffer.from(body).toString("base64"), responseHeaders: [{ name: "content-type", value: "application/json" },
            ...(origin ? [{ name: "access-control-allow-origin", value: origin }, { name: "access-control-allow-credentials", value: "true" }] : [])] }, e.sessionId);
        };
        if (isMark.some(r => r.test(String(request?.url ?? "")))) {
          void this.marking(w, e, answer);
          return;
        }
        if (isSend.some(r => r.test(String(request?.url ?? "")))) { void this.sending(w, e, answer); return; }
        if (this.picturing(w, e, site)) return;
        const skip = skipOf(String(e.params.resourceType ?? ""), String(request?.url ?? ""), String(request?.headers?.Accept ?? request?.headers?.accept ?? ""));
        if (skip) {
          if (this.full.has(w.identity.id)) return void send("Fetch.continueRequest", { requestId }, e.sessionId);
          this.count(w, "skipped");
          return skip.answer === "ok" ? answer(200, "{}") : void send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, e.sessionId);
        }
        const main = w.tabs.has(frameId), kind = kindOf(site, String(request?.url ?? ""));
        const away = main && kind === "app" && site.handOver.test(new URL(request.url).pathname);
        if (!main || kind === "app" && !away || kind === "sign-in") void send("Fetch.continueRequest", { requestId }, e.sessionId);
        else {
          this.blocked.add(w.id);
          void send("Fetch.fulfillRequest", { requestId, responseCode: 204 }, e.sessionId);
        }
      } else if (e.method === "Network.loadingFinished") this.count(w, "bytes", Number(e.params.encodedDataLength) || 0);
      else if (e.method === "Target.attachedToTarget" && e.params.targetInfo?.type === "page") {
        if (w.tabs.size > 1) void w.closeTab(e.params.targetInfo.targetId).catch(() => undefined);
        else void send("Fetch.enable", { patterns }, e.params.sessionId);
      }
    });
    await Promise.all(w.pageSessions().map(s => send("Fetch.enable", { patterns }, s)));
    // A page's own workers send through the page; service and shared workers on their own.
    await w.guardWorkers(session => send("Fetch.enable", { patterns: workers }, session));
  }
  /** The app wants to send something: gate.ts decides. What passes is followed until its server has answered. */
  private async sending(w: BrowserWindow, e: CdpEvent, answer: (code: number, body: string) => void) {
    const { requestId, request, responseStatusCode, responseErrorReason } = e.params, write = this.writes.get(w.id) ?? null;
    const go = (method: string, params: Record<string, unknown> = {}) => w.cdp.send<any>(method, { requestId, ...params }, e.sessionId, 10_000).catch(() => null);
    const body = bodyOf(request);
    if (responseStatusCode !== undefined || responseErrorReason) {
      // Only of the message that passed.
      if (write) {
        const status: number = responseStatusCode ?? 0;
        write.status = status;
        if (status >= 200 && status < 300) {
          const r = await go("Fetch.getResponseBody");
          try { const at = Number(JSON.parse(r.base64Encoded ? Buffer.from(r.body, "base64").toString("utf8") : r.body).OriginalArrivalTime); if (at > 1.2e12) write.message = at; } catch { /* the plugin looks in the app's data */ }
        }
      }
      await go("Fetch.continueRequest");
      return;
    }
    const v = judge(write, String(request.method), String(request.url), body, Date.now());
    if (v.do === "read") return void go("Fetch.continueRequest");
    if (v.do === "quiet") return answer(201, JSON.stringify({ OriginalArrivalTime: Date.now() }));
    if (v.do === "stop") {
      if (write) { write.stopped++; write.why ??= v.why; }
      this.sendsStopped.set(w.id, (this.sendsStopped.get(w.id) ?? 0) + 1);
      return answer(403, "{}");
    }
    if (v.do !== "pass") return;
    write!.passed++;
    write!.key = v.key;
    await go("Fetch.continueRequest", { interceptResponse: true });
  }
  /** Pictures that may come in, by window and then by id. */
  private wanted = new Map<string, Map<string, Wanted>>();
  /** True: this request was for one of them, or its answer. */
  private picturing(w: BrowserWindow, e: CdpEvent, site: Site): boolean {
    const { requestId, request, responseStatusCode, responseErrorReason, responseHeaders } = e.params, answered = responseStatusCode !== undefined || !!responseErrorReason;
    const ref = pictureOf(site.pictures, String(request?.url ?? "")), p = [...this.wanted.get(w.id)?.values() ?? []].find(p => p.ref === ref && p.state === "waiting" && Date.now() < p.until);
    const go = (method: string, params: Record<string, unknown> = {}) => w.cdp.send<any>(method, { requestId, ...params }, e.sessionId, 20_000).catch(() => null);
    // A script that asks with a key of its own is asked by the browser first whether it may (OPTIONS): that brings no picture.
    if (p && !answered && /^OPTIONS$/i.test(String(request?.method))) { void go("Fetch.continueRequest"); return true; }
    if (!p || !/^GET$/i.test(String(request?.method))) { if (answered) void go("Fetch.continueRequest"); return answered; }
    if (!answered) { void go("Fetch.continueRequest", { interceptResponse: true }); return true; }
    const fail = (why: string) => Object.assign(p, { state: "failed", why });
    const size = Number((responseHeaders as Array<{ name: string; value: string }> | undefined)?.find(h => /^content-length$/i.test(h.name))?.value) || 0;
    void (async () => {
      // The app may ask again, with its key or at another address of the same picture: until its time is over.
      if (responseStatusCode !== 200) { p.why = `answer ${responseStatusCode ?? "none"}`; return void go("Fetch.continueRequest"); }
      if (size > MAX_PICTURE) fail("too large");
      else {
        const r = await go("Fetch.getResponseBody"), bytes = r ? Buffer.from(r.body, r.base64Encoded ? "base64" : "utf8") : null, mime = bytes && kindOfPicture(bytes);
        if (!bytes) fail("not received"); else if (bytes.length > MAX_PICTURE) fail("too large"); else if (!mime) fail("another kind of picture"); else if (p.state === "waiting") Object.assign(p, { state: "done", bytes, mime, why: undefined });
      }
      // The page itself goes without it, as always.
      await go("Fetch.failRequest", { errorReason: "BlockedByClient" });
    })();
    return true;
  }
  /** Lets one picture of a message in. `url`: the address that stands in the message, to ask for it now; without it the app does that itself when it shows the message. */
  async startPicture(plugin: string, p: { ref?: unknown; url?: unknown }) {
    const { app, w } = await this.hidden(plugin), site = SITES[app.site];
    if (typeof p.ref !== "string" || !/^[\w-]{5,200}$/.test(p.ref) || p.url !== undefined && (typeof p.url !== "string" || p.url.length > 1000 || pictureOf(site.pictures, p.url) !== p.ref)) throw refuse("INVALID_ARGUMENT", "ref, and as url only the app's own address of it");
    await w.sync();
    const { targetId, sessionId } = w.sessionOf();
    if (kindOf(site, w.tabs.get(targetId)?.url ?? "") !== "app") throw refuse("NOT_READY", `${site.name} is not shown`);
    const all = this.wanted.get(w.id) ?? new Map<string, Wanted>(), now = Date.now(), id = randomUUID();
    this.wanted.set(w.id, all);
    for (const [k, x] of all) if (now > x.until + PICTURE_MS) all.delete(k);
    if (all.size >= MOST_WANTED) throw refuse("NOT_READY", "enough pictures at once");
    all.set(id, { id, ref: p.ref, until: now + PICTURE_MS, state: "waiting" });
    if (p.url) {
      const { executionContextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: targetId, worldName: "pkm-app" }, sessionId, 10_000);
      await w.cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: `void (new Image().src = ${JSON.stringify(p.url)})` }, sessionId, 10_000);
    }
    return { id };
  }
  /** `end`: nothing comes in any more, and `picture` has what came: its bytes, in PKM's memory for a minute, never on disk. */
  async statePicture(plugin: string, id: unknown, end: boolean) {
    const { w } = await this.hidden(plugin), p = this.wanted.get(w.id)?.get(String(id));
    if (!p) throw refuse("NOT_READY", "this picture is over");
    const { bytes, mime } = p, state = p.state === "waiting" && Date.now() >= p.until ? "failed" as const : p.state;
    const picture = end && bytes && mime ? { image: await this.host.ctx().blobs.create(bytes, { memory: true, ttlMs: 60_000 }), mime, size: bytes.length } : null;
    if (end) {
      this.wanted.get(w.id)?.delete(p.id);
      this.host.audit({ actor: `plugin:${plugin}`, op: "app.picture", identity: w.identity.id, window: w.id, outcome: picture ? "done" : "not had", detail: { picture: createHash("sha256").update(p.ref).digest("hex").slice(0, 16), ...(p.why ? { why: p.why } : {}) } });
    }
    return { state, why: p.why ?? null, picture };
  }
  /** Browsers whose hidden page loads everything, to compare. */
  private full = new Set<string>();
  /** Since the app was opened last: requests left out, and what the page loaded, when that is measured. */
  private counts = new Map<string, { skipped: number; bytes: number }>();
  private count(w: BrowserWindow, what: "skipped" | "bytes", n = 1) { const c = this.counts.get(w.id) ?? { skipped: 0, bytes: 0 }; c[what] += n; this.counts.set(w.id, c); }

  /** The app wants to say that something was read. */
  private async marking(w: BrowserWindow, e: CdpEvent, answer: (code: number, body: string) => void) {
    const { requestId, request, responseStatusCode, responseErrorReason } = e.params, mark = this.marks.get(w.id) ?? null;
    const go = (params: Record<string, unknown> = {}) => w.cdp.send("Fetch.continueRequest", { requestId, ...params }, e.sessionId, 10_000).catch(() => null);
    if (responseStatusCode !== undefined || responseErrorReason) { if (mark) mark.status = responseStatusCode ?? 0; return void go(); }
    const v = judgeMark(mark, String(request.method), String(request.url), bodyOf(request), Date.now());
    if (v.do === "pass") { mark!.passed++; return void go({ interceptResponse: true, ...(v.body ? { postData: Buffer.from(v.body).toString("base64") } : {}) }); }
    this.unread.set(w.id, (this.unread.get(w.id) ?? 0) + 1);
    if (mark) { mark.stopped++; if (v.why !== "a second mark") mark.why ??= v.why; }
    // Answered here as if it had worked, so that the app does not try again and again.
    answer(200, "{}");
  }
  private marks = new Map<string, Mark>();
  /** One chat as read up to a message, or as unread, because the user wants it or PKM has to put it back. The app sends it; only it gets out. */
  async startMark(plugin: string, p: { to?: unknown; kind?: unknown; message?: unknown }) {
    const { app, w } = await this.hidden(plugin);
    if (await this.writeAccess(app) !== "allowed") throw refuse("NOT_ALLOWED", "the user did not allow sending, or ended it");
    if (typeof p.to !== "string" || !p.to || p.to.length > 300 || p.kind !== "read" && p.kind !== "unread" || typeof p.message !== "number" || !(p.message > 1.2e12 && p.message < 4e12)) throw refuse("INVALID_ARGUMENT", "to, kind (read, unread) and message are required");
    if (this.writing(w)) throw refuse("NOT_READY", "something else is on its way");
    const id = randomUUID();
    this.marks.set(w.id, { id, to: p.to, kind: p.kind, message: p.message, until: Date.now() + WRITE_MS / 2, passed: 0, stopped: 0 });
    return { id };
  }
  async stateMark(plugin: string, id: unknown, end: boolean) {
    const { w } = await this.hidden(plugin), mark = this.marks.get(w.id);
    if (!mark || mark.id !== id) throw refuse("NOT_READY", "this mark is over");
    if (end) {
      this.marks.delete(w.id);
      this.host.audit({ actor: `plugin:${plugin}`, op: "app.mark", identity: w.identity.id, window: w.id, outcome: mark.status && mark.status < 300 ? "done" : mark.passed ? "unknown" : "not sent", detail: { chat: createHash("sha256").update(mark.to).digest("hex").slice(0, 16), kind: mark.kind, ...(mark.why ? { why: mark.why } : {}) } });
    }
    return { passed: mark.passed, stopped: mark.stopped, why: mark.why ?? null, status: mark.status ?? null };
  }
  private writes = new Map<string, Write>();
  private sendsStopped = new Map<string, number>();
  /** A message is on its way: no restart now. */
  writing(w: BrowserWindow) { const now = Date.now(); return [this.writes, this.marks].some(l => (l.get(w.id)?.until ?? 0) > now); }

  /** Read marks that were not sent, by window. */
  private unread = new Map<string, number>();
  private collected = new Set<string>();

  /** Once a minute, for a hidden one: the start's garbage goes, and an Edge that put its page to sleep goes on. */
  async tend(w: BrowserWindow) {
    const session = w.pageSessions()[0], start = `${w.id}:${w.startedAt}`;
    if (!session) return;
    await w.cdp.send("Page.setWebLifecycleState", { state: "active" }, session, 5000).catch(() => undefined);
    if (this.collected.has(start) || Date.now() - w.startedAt < 3 * 60_000) return;
    this.collected.add(start);
    await w.cdp.send("HeapProfiler.collectGarbage", {}, session, 30_000).catch(() => undefined);
  }
  /** It needs too much memory: closed until the user opens it again. */
  async stop(w: BrowserWindow, bytes: number | null) {
    const plugin = this.ownerOf(w.identity.id);
    if (!plugin) return;
    const app = (await this.all())[plugin];
    app.wanted = false;
    app.stopped = { at: Date.now(), bytes };
    await this.save();
    this.stopped.add(w.id);
    await w.close();
  }
  private blocked = new Set<string>();

  // ---- for the plugin ------------------------------------------------------------------------------------------------------

  /** One thing after the other for a plugin's browser. */
  private inTurn<T>(plugin: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queue.get(plugin) ?? Promise.resolve()).then(work, work);
    this.queue.set(plugin, next.catch(() => undefined));
    return next;
  }

  /** An approval was decided: settle it and tell the plugin. */
  async decided(approval: string | undefined) {
    const found = Object.entries(await this.all()).find(([, a]) => a.approval && a.approval === approval);
    if (found) { await this.access(found[0]); this.changed(found[0]); }
    const writer = Object.entries(await this.all()).find(([, a]) => a.write?.approval && a.write.approval === approval);
    if (writer) { await this.writeAccess(writer[1]); this.changed(writer[0]); }
  }
  /** The second permission: sending. */
  private async writeAccess(app: App | undefined): Promise<WriteAccess> {
    if (!app?.allowedAt || !app.write) return "off";
    if (app.write.allowedAt) return "allowed";
    if (!app.write.approval) return "denied";
    const { state } = await this.host.ctx().call<{ state: string }>("pkm.approvals", "get", { id: app.write.approval }, { deadlineMs: 10_000 }).catch(() => ({ state: "gone" }));
    if (state === "pending") return "asked";
    app.write = state === "approved" ? { allowedAt: Date.now() } : {};
    await this.save();
    return state === "approved" ? "allowed" : "denied";
  }
  private access(plugin: string) {
    // One at a time: an allowed one may just be getting its browser.
    const next = (this.settling.get(plugin) ?? Promise.resolve()).then(() => this.settle(plugin), () => this.settle(plugin));
    this.settling.set(plugin, next.catch(() => undefined));
    return next;
  }
  private async settle(plugin: string): Promise<{ access: "off" | "asked" | "allowed" | "denied"; app?: App }> {
    const apps = await this.all(), app = apps[plugin];
    if (!app) return { access: this.denied.has(plugin) ? "denied" : "off" };
    if (app.browser && !this.host.identities().some(i => i.id === app.browser)) { delete apps[plugin]; await this.save(); return { access: "off" }; }
    if (app.allowedAt) return { access: "allowed", app };
    const { state } = await this.host.ctx().call<{ state: string }>("pkm.approvals", "get", { id: app.approval }, { deadlineMs: 10_000 }).catch(() => ({ state: "gone" }));
    if (state === "pending") return { access: "asked", app };
    if (state === "approved") {
      const made = this.kept!.made[plugin];
      const browser = app.browser ?? (this.host.identities().some(i => i.id === made) ? made : (await this.host.create(this.host.ctx(), SITES[app.site].name)).id);
      if (!app.browser) this.kept!.made[plugin] = browser;
      apps[plugin] = { site: app.site, browser, allowedAt: Date.now() };
      await this.save();
      this.host.revoke(browser);
      return { access: "allowed", app: apps[plugin] };
    }
    delete apps[plugin];
    await this.save();
    this.denied.add(plugin);
    return { access: "denied" };
  }
  private async allowed(plugin: string): Promise<App & { browser: string }> {
    const { access, app } = await this.access(plugin);
    if (access !== "allowed") throw refuse("NOT_ALLOWED", "the user did not allow this, or ended it");
    return app as App & { browser: string };
  }

  async state(plugin: string, memory: boolean) {
    const { access, app } = await this.access(plugin);
    const browser = app && this.host.identities().find(i => i.id === app.browser);
    const w = app?.browser ? this.host.running(app.browser) : undefined;
    if (!app || !browser) return { access, browser: null, window: "closed", page: null };
    if (w) await w.sync().catch(() => undefined);
    const page = w && !this.host.hides(w) ? kindOf(SITES[app.site], w.listTabs().find(t => t.active)?.url ?? "") : null;
    return { access, ...(app.allowedAt ? { allowedAt: app.allowedAt } : {}), ...(app.stopped ? { stopped: app.stopped } : {}), write: await this.writeAccess(app), ...(app.write?.allowedAt ? { writeSince: app.write.allowedAt } : {}), browser: { id: browser.id, name: browser.name }, window: !w ? "closed" : w.options.headless ? "hidden" : "yours", page,
      ...(w ? { since: w.startedAt, forSignIn: this.forSignIn.has(w.id), blocked: this.blocked.has(w.id), readMarksStopped: this.unread.get(w.id) ?? 0, sendsStopped: this.sendsStopped.get(w.id) ?? 0, ...(this.counts.get(w.id) ?? {}) } : {}), ...(w && memory ? { memory: await this.host.memory(w).catch(() => null), cpuSeconds: await cpuSeconds(w) } : {}) };
  }

  /** Ask the user. `browser`: one of theirs; without it one is made for this app once they allowed it. */
  async ask(plugin: string, name: string, p: { site?: unknown; browser?: unknown }) {
    const key = String(p.site ?? ""), site = Object.hasOwn(SITES, key) ? SITES[key] : null;
    if (!site) throw refuse("INVALID_ARGUMENT", `site is one of ${Object.keys(SITES).join(", ")}`);
    const now = await this.access(plugin);
    const wanted = p.browser === undefined || p.browser === null ? null : this.host.identities().find(i => i.id === p.browser && !i.burn);
    if (wanted === undefined) throw refuse("INVALID_ARGUMENT", "no such browser");
    if (wanted && this.ownerOf(wanted.id) && this.ownerOf(wanted.id) !== plugin) throw refuse("INVALID_ARGUMENT", "another plugin uses this browser");
    if ((now.access === "asked" || now.access === "allowed") && (wanted?.id ?? null) === (now.app!.browser === this.kept!.made[plugin] ? null : now.app!.browser)) return { access: now.access };
    if (now.app) await this.end(plugin);
    this.denied.delete(plugin);
    const ctx = this.host.ctx(), browser = wanted?.name ?? site.name, by = `${name} (${plugin})`;
    const title = { en: `${by} wants a browser of its own for ${site.name}`, "zh-hans": `${by} 想要一个专用浏览器来打开 ${site.name}` };
    const approval = await ctx.call<{ id: string }>("pkm.approvals", "request", {
      title: title.en, action: "realbrowser.app", resource: wanted?.id ?? key, arguments: { plugin, site: key, browser: wanted?.id ?? null }, operationId: `app:${plugin}:${Date.now()}`, timeoutMs: ASK_MS,
      detail: {
        title, feature: { en: "Real Browser", "zh-hans": "真实浏览器" }, kind: "read", grant: "read", lasts: "until-ended", endIn: site.place,
        action: {
          en: `Keeps ${site.name} open in the browser “${browser}”, without a window, signed in as you. ${name} can read what ${site.name} shows you there. Nothing but ${site.name} and Microsoft's sign-in opens in it. Agents and other plugins cannot use it, and nobody gets its passwords or cookies. Until you end it in ${site.place.en}.`,
          "zh-hans": `在浏览器“${browser}”里保持打开 ${site.name}，不显示窗口，用你的账号登录。${name} 可以读取 ${site.name} 在那里显示给你的内容。它只会打开 ${site.name} 和 Microsoft 登录页。智能体和其他插件不能使用它，也没有人能得到其中的密码和 Cookie。直到你在“${site.place["zh-hans"]}”中结束为止。`,
        },
        target: { en: `The browser “${browser}”`, "zh-hans": `浏览器“${browser}”` },
        askedBy: { kind: "plugin", name: by, names: { en: by, "zh-hans": by } }, task: { kind: "adhoc" },
      } });
    (await this.all())[plugin] = { site: key, browser: wanted?.id ?? null, approval: approval.id };
    await this.save();
    return { access: "asked" as const };
  }

  /** Ask the user whether it may send too. */
  async askWrite(plugin: string, name: string) {
    const app = await this.allowed(plugin), site = SITES[app.site], now = await this.writeAccess(app);
    if (now === "asked" || now === "allowed") return { write: now };
    const by = `${name} (${plugin})`, title = { en: `${by} wants to send messages in ${site.name} as you`, "zh-hans": `${by} 想以你的名义在 ${site.name} 里发送消息` };
    const approval = await this.host.ctx().call<{ id: string }>("pkm.approvals", "request", {
      title: title.en, action: "realbrowser.app.write", resource: app.browser, arguments: { plugin, site: app.site, write: true }, operationId: `app-write:${plugin}:${Date.now()}`, timeoutMs: ASK_MS,
      detail: {
        title, feature: { en: "Real Browser", "zh-hans": "真实浏览器" }, kind: "send", grant: "write", lasts: "until-ended", endIn: site.place,
        action: {
          en: `${name} may send messages: the ones you approve, PKM's answers in your own chat, and automatic answers in chats where you switched them on. It may mark a chat as read or unread when you ask, or to put it back as it was. Real Browser lets out one at a time, only to the chat and with the text ${name} said before. No files, nothing changed or deleted. Until you end it in ${site.place.en}.`,
          "zh-hans": `${name} 可以发送消息：你确认的消息、PKM 在你自己聊天里的回答，以及你开启了自动回复的聊天里的自动回复。它也可以按你的要求把聊天标为已读或未读，或恢复原来的状态。真实浏览器每次只放行一条，而且聊天和文字必须与 ${name} 事先说明的一致。不发送文件，不修改也不删除任何内容。直到你在“${site.place["zh-hans"]}”中结束为止。`,
        },
        target: { en: site.name, "zh-hans": site.name }, askedBy: { kind: "plugin", name: by, names: { en: by, "zh-hans": by } }, task: { kind: "adhoc" },
      } });
    app.write = { approval: approval.id };
    await this.save();
    return { write: "asked" as const };
  }
  /** Reading stays allowed. */
  async endWrite(plugin: string) {
    const app = (await this.all())[plugin];
    if (!app?.write) return;
    if (app.write.approval) await this.host.ctx().call("pkm.approvals", "cancel", { id: app.write.approval }, { deadlineMs: 5000 }).catch(() => undefined);
    delete app.write;
    if (app.browser) { const w = this.host.running(app.browser); if (w) { this.writes.delete(w.id); this.marks.delete(w.id); } }
    await this.save();
  }

  private async hidden(plugin: string) {
    const app = await this.allowed(plugin), w = this.host.running(app.browser);
    if (!w || !w.options.headless) throw refuse("NOT_READY", w ? "the user has this browser open" : "the browser is not open");
    return { app, w };
  }
  /** One message: to whom and what. From now on it can leave, for a short time; nothing else can. */
  async startWrite(plugin: string, p: { to?: unknown; text?: unknown }) {
    const { app, w } = await this.hidden(plugin);
    if (await this.writeAccess(app) !== "allowed") throw refuse("NOT_ALLOWED", "the user did not allow sending, or ended it");
    if (typeof p.to !== "string" || !p.to || p.to.length > 300 || typeof p.text !== "string" || !p.text.trim() || p.text.length > MAX_TEXT || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(p.text)) throw refuse("INVALID_ARGUMENT", "to and text (plain, at most 4000 characters) are required");
    if (this.writing(w)) throw refuse("NOT_READY", "another message is on its way");
    const id = randomUUID();
    this.writes.set(w.id, { id, to: p.to, text: p.text, until: Date.now() + WRITE_MS, passed: 0, stopped: 0 });
    return { id };
  }
  private async write(plugin: string, id: unknown) {
    const { w } = await this.hidden(plugin), write = this.writes.get(w.id);
    if (!write || write.id !== id) throw refuse("NOT_READY", "this write is over");
    return { w, write };
  }
  /** Types the text into what the plugin gave the focus in the page. A line break is Shift+Enter: Enter alone would send. */
  async typeWrite(plugin: string, id: unknown) {
    const { w, write } = await this.write(plugin, id);
    return this.host.drive(w, plugin, "app.write", () => this.typeInto(w, write));
  }
  private async typeInto(w: BrowserWindow, write: Write) {
    const { sessionId } = w.sessionOf();
    const enter = (type: string, more = {}) => w.cdp.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8, ...more }, sessionId, 5000);
    for (const [n, line] of write.text.split("\n").entries()) {
      if (n) { await enter("rawKeyDown"); await enter("char", { text: "\r" }); await enter("keyUp"); }
      if (line) await w.cdp.send("Input.insertText", { text: line }, sessionId, 5000);
    }
  }
  /** Empties what has the focus: for the plugin to take its own text back. */
  async clearWrite(plugin: string, id: unknown) {
    const { w } = await this.write(plugin, id);
    return this.host.drive(w, plugin, "app.write", () => this.clearIn(w));
  }
  private async clearIn(w: BrowserWindow) {
    const { sessionId } = w.sessionOf();
    const key = (type: string, key: string, code: string, vk: number, more = {}) => w.cdp.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, ...more }, sessionId, 5000);
    await key("rawKeyDown", "a", "KeyA", 65, { modifiers: 2, commands: ["selectAll"] });
    await key("keyUp", "a", "KeyA", 65, { modifiers: 2 });
    await new Promise(r => setTimeout(r, 150));
    await key("rawKeyDown", "Backspace", "Backspace", 8, { commands: ["deleteBackward"] });
    await key("keyUp", "Backspace", "Backspace", 8);
  }
  /** What became of it. `end`: nothing can leave any more. */
  async stateWrite(plugin: string, id: unknown, end: boolean) {
    const { w, write } = await this.write(plugin, id), { passed, stopped, why, status, message } = write;
    if (end) {
      this.writes.delete(w.id);
      this.host.audit({ actor: `plugin:${plugin}`, op: "app.write", identity: w.identity.id, window: w.id, outcome: status && status < 300 ? "done" : passed ? "unknown" : "not sent",
        detail: { chat: createHash("sha256").update(write.to).digest("hex").slice(0, 16), text: createHash("sha256").update(write.text).digest("hex").slice(0, 16), characters: write.text.length, passed, stopped, ...(status !== undefined ? { status } : {}), ...(why ? { why } : {}) } });
    }
    return { passed, stopped, why: why ?? null, status: status ?? null, message: message ?? null };
  }
  /** The hidden page counts as shown for a while: an app may build a part of itself only then. */
  async wake(plugin: string, on: boolean) {
    const { w } = await this.hidden(plugin);
    clearTimeout(this.waking.get(w.id));
    this.waking.delete(w.id);
    if (on) { const t = setTimeout(() => void w.stayAwake(false).catch(() => undefined), WRITE_MS); t.unref?.(); this.waking.set(w.id, t); }
    await w.stayAwake(on);
  }
  private waking = new Map<string, NodeJS.Timeout>();

  /**
   * Hidden and kept open. A window the user has open stays theirs; one PKM opened for signing in is put away. `full`: with pictures and
   * the like (lean.ts), `measure`: count what the page loads. Both from the next time the app is opened.
   */
  open(plugin: string, how: { full?: boolean; measure?: boolean } = {}) {
    return this.inTurn(plugin, async () => {
      const app = await this.allowed(plugin), site = SITES[app.site], ctx = this.host.ctx();
      if (!app.wanted || app.stopped) { app.wanted = true; delete app.stopped; await this.save(); }
      let w = this.host.running(app.browser);
      if (w && !w.options.headless) {
        if (!this.forSignIn.has(w.id)) return;
        await this.leave(w);
        w = undefined;
      }
      if (how.full) this.full.add(app.browser); else if (how.full === false) this.full.delete(app.browser);
      if (!w) {
        // Its windows are closing because PKM stops: whoever sees that and asks for a new one would leave a browser behind.
        if (this.ended) throw refuse("NOT_READY", "PKM is stopping");
        w = await this.host.launch(ctx, { identity: app.browser, headless: true }, `plugin:${plugin}`);
        // The user was faster and has it as a window.
        if (!w.options.headless) return;
      }
      await w.sync();
      const kind = kindOf(site, w.listTabs()[0]?.url ?? "");
      if (kind !== "loading" && kind !== "other") return;
      this.counts.delete(w.id);
      const { sessionId } = w.sessionOf(), shown = w;
      await this.host.drive(shown, plugin, "app.open", async () => {
        // Nothing of what was loaded is kept for this.
        await shown.cdp.send(how.measure ? "Network.enable" : "Network.disable", how.measure ? { maxTotalBufferSize: 0, maxResourceBufferSize: 0 } : {}, sessionId, 10_000).catch(() => undefined);
        await shown.cdp.send("Page.navigate", { url: site.start }, sessionId, 30_000);
      });
    });
  }

  /** Hidden with an empty page: Teams ends, the browser stays. `open` brings it back. */
  rest(plugin: string) {
    return this.inTurn(plugin, async () => {
      const app = await this.allowed(plugin), w = this.host.running(app.browser);
      if (w?.options.headless) await this.host.drive(w, plugin, "app.rest", () => w.cdp.send("Page.navigate", { url: "about:blank" }, w.sessionOf().sessionId, 30_000));
    });
  }

  /** The same browser as a window, for the user: Teams wants something of them. */
  show(plugin: string) {
    return this.inTurn(plugin, async () => {
      const app = await this.allowed(plugin), site = SITES[app.site];
      let w = this.host.running(app.browser);
      if (!w || w.options.headless) {
        w = await this.host.launch(this.host.ctx(), { identity: app.browser, headless: false }, `plugin:${plugin}`).catch(error => {
          throw (error as { code?: string }).code === "NO_DISPLAY" ? refuse("NO_DISPLAY", "this computer cannot show a window") : error;
        });
        this.forSignIn.add(w.id);
        await w.sync();
        if (kindOf(site, w.listTabs()[0]?.url ?? "") !== "app") await w.cdp.send("Page.navigate", { url: site.start }, w.sessionOf().sessionId, 30_000);
      }
      await w.front().catch(() => undefined);
    });
  }

  /** Closed until `open`. A window of the user's stays. */
  close(plugin: string) {
    return this.inTurn(plugin, async () => {
      const { app } = await this.access(plugin);
      if (!app) return;
      if (app.wanted) { app.wanted = false; await this.save(); }
      const w = app.browser ? this.host.running(app.browser) : undefined;
      if (w && (w.options.headless || this.forSignIn.has(w.id))) { this.stopped.add(w.id); await w.close(); }
    });
  }
  /** The permission is given back. The browser stays the user's, with its sign-in. */
  async end(plugin: string) {
    await this.close(plugin);
    const apps = await this.all(), app = apps[plugin];
    if (!app) return;
    delete apps[plugin];
    await this.save();
    for (const id of [app.write?.approval]) if (id) await this.host.ctx().call("pkm.approvals", "cancel", { id }, { deadlineMs: 5000 }).catch(() => undefined);
    if (app.approval) await this.host.ctx().call("pkm.approvals", "cancel", { id: app.approval }, { deadlineMs: 5000 }).catch(() => undefined);
  }

  /** The plugin's own read of the app's page. */
  async run(plugin: string, p: { script?: unknown; args?: unknown; timeoutMs?: unknown }): Promise<unknown> {
    const app = await this.allowed(plugin), site = SITES[app.site];
    if (typeof p.script !== "string" || !p.script || p.script.length > MAX_SCRIPT) throw refuse("INVALID_ARGUMENT", "script must be the text of a function");
    const args = JSON.stringify(Array.isArray(p.args) ? p.args : []);
    const w = this.host.running(app.browser);
    if (!w || !w.options.headless) throw refuse("NOT_READY", w ? "the user has this browser open" : "the browser is not open");
    await w.sync();
    const { targetId, sessionId } = w.sessionOf();
    if (kindOf(site, w.tabs.get(targetId)?.url ?? "") !== "app") throw refuse("NOT_READY", `${site.name} is not shown`);
    const hash = createHash("sha256").update(p.script).digest("hex").slice(0, 16), first = `${w.id}:${hash}`;
    if (!this.told.has(first)) {
      this.told.add(first);
      this.host.audit({ actor: `plugin:${plugin}`, op: "app.run", identity: app.browser, window: w.id, outcome: "ok", detail: { script: hash } });
    }
    return this.host.drive(w, plugin, "app.run", () => this.read(w, targetId, sessionId, p.script as string, args, p.timeoutMs));
  }
  private async read(w: BrowserWindow, targetId: string, sessionId: string, script: string, args: string, timeoutMs: unknown): Promise<unknown> {
    const ms = Math.min(Math.max(Number(timeoutMs) || 20_000, 1000), MAX_RUN_MS);
    const { executionContextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: targetId, worldName: "pkm-app" }, sessionId, 10_000);
    const r = await w.cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: `(${script})(...${args})`, returnByValue: true, awaitPromise: true, timeout: ms }, sessionId, ms);
    if (r.exceptionDetails) throw refuse("FAILED", `the read failed: ${String(r.exceptionDetails.exception?.className ?? "error").slice(0, 60)}`);
    const text = JSON.stringify(r.result?.value ?? null);
    if (text.length > MAX_RESULT) throw refuse("FAILED", "the read gave too much");
    if (TOKEN.test(text)) throw refuse("FAILED", "the read was refused: it holds what looks like a sign-in token");
    return r.result?.value ?? null;
  }
}

/** `pkm.realbrowser.app` v1. Only plugins of PKM (`pkm.*`, which nobody else may call themselves) and only for themselves. */
export function appApi(apps: PluginApps, host: Host) {
  const m = <T>(fn: (plugin: string, p: any, name: () => Promise<string>) => Promise<T>) => async (p: any, ctx: PluginContext, call: CallInfo) => {
    const plugin = call.caller;
    if (!plugin || !/^pkm\.[a-z0-9-]+$/.test(plugin)) throw refuse("PLUGINS_ONLY", "this is for PKM's own plugins");
    return fn(plugin, p ?? {}, async () => {
      const { plugins } = await ctx.call<{ plugins: Array<{ id: string; name?: string }> }>("pkm.kernel", "plugins", {}, { deadlineMs: 10_000 });
      return String(plugins.find(x => x.id === plugin)?.name ?? plugin).replace(/[\p{Cc}\p{Cf}]+/gu, " ").slice(0, 40);
    });
  };
  const after = (plugin: string) => apps.state(plugin, false);
  return {
    state: m(async (plugin, p) => ({ ...await apps.state(plugin, p.memory === true), version: host.ctx().manifest.version, pictures: true })),
    /** The user's browsers, to choose one: names only. */
    browsers: m(async plugin => ({ browsers: host.identities().filter(i => !i.burn && [null, plugin].includes(apps.ownerOf(i.id))).map(i => ({ id: i.id, name: i.name })) })),
    ask: m(async (plugin, p, name) => apps.ask(plugin, await name(), p)),
    open: m(async (plugin, p) => { await apps.open(plugin, { ...(typeof p.full === "boolean" ? { full: p.full } : {}), measure: p.measure === true }); return after(plugin); }),
    rest: m(async plugin => { await apps.rest(plugin); return after(plugin); }),
    show: m(async plugin => { await apps.show(plugin); return after(plugin); }),
    close: m(async plugin => { await apps.close(plugin); return after(plugin); }),
    end: m(async plugin => { await apps.end(plugin); return after(plugin); }),
    "ask.write": m(async (plugin, _p, name) => apps.askWrite(plugin, await name())),
    "end.write": m(async plugin => { await apps.endWrite(plugin); return after(plugin); }),
    wake: m(async (plugin, p) => { await apps.wake(plugin, p.on === true); return {}; }),
    "write.start": m(async (plugin, p) => apps.startWrite(plugin, p)),
    "picture.start": m(async (plugin, p) => apps.startPicture(plugin, p)),
    "picture.state": m(async (plugin, p) => apps.statePicture(plugin, p.id, p.end === true)),
    "mark.start": m(async (plugin, p) => apps.startMark(plugin, p)),
    "mark.state": m(async (plugin, p) => apps.stateMark(plugin, p.id, p.end === true)),
    "write.type": m(async (plugin, p) => { await apps.typeWrite(plugin, p.id); return {}; }),
    "write.clear": m(async (plugin, p) => { await apps.clearWrite(plugin, p.id); return {}; }),
    "write.state": m(async (plugin, p) => apps.stateWrite(plugin, p.id, p.end === true)),
    run: m(async (plugin, p) => ({ result: await apps.run(plugin, p) })),
  };
}
