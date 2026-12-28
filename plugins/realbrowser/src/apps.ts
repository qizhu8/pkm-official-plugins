/**
 * A browser for one plugin and one web app (`pkm.realbrowser.app` v1): pkm.teams keeps Microsoft Teams open in it, without a
 * window, while the user works in their own. The plugin names a site of the list below, never an address.
 *
 * - The user allows it once, on PKM's approval card, for one browser: a new one made for it, or one they chose.
 * - Hidden, its page opens only that app and Microsoft's sign-in pages. Everything else is stopped before it is sent.
 * - `run` gives the plugin's own code to the page, in a world of its own the page cannot see, and only while the app itself
 *   is shown, never on a sign-in page. Answers are small, plain data, and refused when a sign-in token is in them. Cookies,
 *   the profile, pictures of the page and other browsers are not to be had here.
 * - Agents cannot use such a browser, whatever the user granted before.
 * - One process per profile. When the user opens it as a window, the hidden one goes; when that window closes, it comes back.
 */
import { createHash } from "node:crypto";
import type { CallInfo, PluginContext } from "@pkm/sdk";
import type { CdpEvent } from "./cdp.js";
import type { Memory } from "./memory.js";
import type { Identity } from "./model.js";
import type { BrowserWindow } from "./window.js";

export interface Site {
  /** The name of the browser made for it, and what it is called on the card. */
  name: string;
  start: string;
  hosts: string[];
  /** Hosts (with everything below them) where one signs in. */
  signIn: string[];
  /** Requests that would tell others that the user read something: never sent from the hidden page. */
  readMarks: string[];
  /** Where the user ends it. */
  place: { en: string; "zh-hans": string };
}
const START_TEAMS = "https://teams.cloud.microsoft/";
export const SITES: Record<string, Site> = {
  teams: { name: "Microsoft Teams", start: START_TEAMS, hosts: ["teams.cloud.microsoft", "teams.microsoft.com"], signIn: ["microsoftonline.com", "login.microsoft.com", "login.live.com", "sts.microsoft.com"],
    readMarks: ["*consumptionhorizon*"], place: { en: "Settings › Teams", "zh-hans": "设置 › Teams" } },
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
const MAX_SCRIPT = 200_000, MAX_RESULT = 400_000, MAX_RUN_MS = 60_000, ASK_MS = 15 * 60_000;

export interface App { site: string; /** None yet: it is made when the user allowed it. */ browser: string | null; approval?: string; allowedAt?: number; /** To be kept open. */ wanted?: boolean; /** PKM closed it: it needed too much memory. */ stopped?: { at: number; bytes: number | null } }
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
  audit(entry: { actor: string; op: string; identity?: string; window?: string; outcome: string; detail?: unknown }): void;
}

const cpuSeconds = (w: BrowserWindow) => w.cdp.send<{ processInfo: Array<{ cpuTime: number }> }>("SystemInfo.getProcessInfo", {}, undefined, 5000)
  .then(r => r.processInfo.reduce((n, p) => n + p.cpuTime, 0), () => null);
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
    const marks = site.readMarks.map(urlPattern => ({ urlPattern, requestStage: "Request" })), patterns = [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }, ...marks];
    const isMark = site.readMarks.map(p => new RegExp(p.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"), "i"));

    const send = (method: string, params: Record<string, unknown>, session?: string) => w.cdp.send(method, params, session, 10_000).catch(() => undefined);
    w.cdp.on((e: CdpEvent) => {
      if (e.method === "Fetch.requestPaused") {
        const { requestId, request, frameId } = e.params;
        if (isMark.some(r => r.test(String(request?.url ?? "")))) {
          this.unread.set(w.id, (this.unread.get(w.id) ?? 0) + 1);
          // Answered here as if it had worked, so that the app does not try again and again.
          const origin = String(request.headers?.Origin ?? request.headers?.origin ?? "");
          void send("Fetch.fulfillRequest", { requestId, responseCode: 200, body: Buffer.from("{}").toString("base64"), responseHeaders: [{ name: "content-type", value: "application/json" },
            ...(origin ? [{ name: "access-control-allow-origin", value: origin }, { name: "access-control-allow-credentials", value: "true" }] : [])] }, e.sessionId);
          return;
        }
        const main = w.tabs.has(frameId), kind = kindOf(site, String(request?.url ?? ""));
        if (!main || kind === "app" || kind === "sign-in") void send("Fetch.continueRequest", { requestId }, e.sessionId);
        else {
          this.blocked.add(w.id);
          void send("Fetch.fulfillRequest", { requestId, responseCode: 204 }, e.sessionId);
        }
      } else if (e.method === "Target.attachedToTarget" && e.params.targetInfo?.type === "page") {
        if (w.tabs.size > 1) void w.closeTab(e.params.targetInfo.targetId).catch(() => undefined);
        else void send("Fetch.enable", { patterns }, e.params.sessionId);
      }
    });
    await Promise.all(w.pageSessions().map(s => send("Fetch.enable", { patterns }, s)));
    // A page's own workers send through the page; service and shared workers on their own.
    await w.guardWorkers(session => send("Fetch.enable", { patterns: marks }, session));
  }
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
    const page = w ? kindOf(SITES[app.site], w.listTabs().find(t => t.active)?.url ?? "") : null;
    return { access, ...(app.allowedAt ? { allowedAt: app.allowedAt } : {}), ...(app.stopped ? { stopped: app.stopped } : {}), browser: { id: browser.id, name: browser.name }, window: !w ? "closed" : w.options.headless ? "hidden" : "yours", page,
      ...(w ? { since: w.startedAt, forSignIn: this.forSignIn.has(w.id), blocked: this.blocked.has(w.id), readMarksStopped: this.unread.get(w.id) ?? 0 } : {}), ...(w && memory ? { memory: await this.host.memory(w).catch(() => null), cpuSeconds: await cpuSeconds(w) } : {}) };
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

  /** Hidden and kept open. A window the user has open stays theirs; one PKM opened for signing in is put away. */
  open(plugin: string) {
    return this.inTurn(plugin, async () => {
      const app = await this.allowed(plugin), site = SITES[app.site], ctx = this.host.ctx();
      if (!app.wanted || app.stopped) { app.wanted = true; delete app.stopped; await this.save(); }
      let w = this.host.running(app.browser);
      if (w && !w.options.headless) {
        if (!this.forSignIn.has(w.id)) return;
        await this.leave(w);
        w = undefined;
      }
      if (!w) {
        w = await this.host.launch(ctx, { identity: app.browser, headless: true }, `plugin:${plugin}`);
        // The user was faster and has it as a window.
        if (!w.options.headless) return;
      }
      await w.sync();
      const kind = kindOf(site, w.listTabs()[0]?.url ?? "");
      if (kind === "loading" || kind === "other") await w.cdp.send("Page.navigate", { url: site.start }, w.sessionOf().sessionId, 30_000);
    });
  }

  /** Hidden with an empty page: Teams ends, the browser stays. `open` brings it back. */
  rest(plugin: string) {
    return this.inTurn(plugin, async () => {
      const app = await this.allowed(plugin), w = this.host.running(app.browser);
      if (w?.options.headless) await w.cdp.send("Page.navigate", { url: "about:blank" }, w.sessionOf().sessionId, 30_000);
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
    const ms = Math.min(Math.max(Number(p.timeoutMs) || 20_000, 1000), MAX_RUN_MS);
    const { executionContextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: targetId, worldName: "pkm-app" }, sessionId, 10_000);
    const r = await w.cdp.send("Runtime.evaluate", { contextId: executionContextId, expression: `(${p.script})(...${args})`, returnByValue: true, awaitPromise: true, timeout: ms }, sessionId, ms);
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
    state: m((plugin, p) => apps.state(plugin, p.memory === true)),
    /** The user's browsers, to choose one: names only. */
    browsers: m(async plugin => ({ browsers: host.identities().filter(i => !i.burn && [null, plugin].includes(apps.ownerOf(i.id))).map(i => ({ id: i.id, name: i.name })) })),
    ask: m(async (plugin, p, name) => apps.ask(plugin, await name(), p)),
    open: m(async plugin => { await apps.open(plugin); return after(plugin); }),
    rest: m(async plugin => { await apps.rest(plugin); return after(plugin); }),
    show: m(async plugin => { await apps.show(plugin); return after(plugin); }),
    close: m(async plugin => { await apps.close(plugin); return after(plugin); }),
    end: m(async plugin => { await apps.end(plugin); return after(plugin); }),
    run: m(async (plugin, p) => ({ result: await apps.run(plugin, p) })),
  };
}
