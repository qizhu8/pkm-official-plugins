/**
 * Pages of this browser for a job of Desktop Control (`pkm.realbrowser.job` v1). The job, its questions and the user's one yes are
 * Desktop Control's; here is what the job may touch: tabs it opened itself, on the sites and with the folders it named, from
 * `allow` until `end`. It works in a window of its own in sight, or in a tab behind the user's, and never takes the focus. When the user clicks or types in the job's tab,
 * or hides it, nothing is done there. What sends, submits, buys or deletes comes back as `review`; with the user's word on exactly
 * those values it is done once, after they were read again. Nothing is ever tried twice.
 */
import type { AuthorizeResult, CallInfo, PluginContext } from "@pkm/sdk";
import fs from "node:fs";
import path from "node:path";
import { asAgent, asPkm } from "./acting.js";
import type { CdpEvent } from "./cdp.js";
import { control, type By } from "./control.js";
import { withDeadline } from "./deadline.js";
import type { Driver } from "./driver.js";
import { pidOf } from "./hidden.js";
import { Fetching } from "./fetching.js";
import { Highlight, type Look, type Picture } from "./highlight.js";
import { jobPage, userWatch, type Aim, type Box, type Click } from "./jobpage.js";
import { isEnter, navigable } from "./keys.js";
import { who } from "./label.js";
import { classifyElement, drawn, type Classification } from "./page.js";
import { openPages, protectedBy, workIn, type OpenPage, type Why } from "./pages.js";
import { checkUpload } from "./uploads.js";
import type { BrowserWindow } from "./window.js";

export interface JobHost {
  windows(): BrowserWindow[];
  hand(): Array<{ identity: string; pid: number | null }>;
  /** A browser of another plugin. */
  owned(w: BrowserWindow): boolean;
  driver(w: BrowserWindow, tab: string): Driver;
  /** The user took this tab over in My browser. */
  taken(w: BrowserWindow, tab: string): boolean;
  handBack(w: BrowserWindow, tab: string): void;
  audit(entry: { actor: string; op: string; identity?: string; window?: string; tab?: string; outcome: string; detail?: unknown }): void;
  changed(): void;
}
type TabState = "ok" | "hidden" | "user" | "closed";
type Stop = { status: "hidden" | "user" | "gone" } | { status: "handoff"; kind: string } | { status: "ended"; why: string };
interface Result { status: "done" | "failed" | "skipped"; sent: "yes" | "no" | "unknown"; error?: string; kind?: string; [more: string]: unknown }
/** `accept`: the question of the page itself (confirm) that may be answered with yes. */
interface Action { type: string; ref?: string; text?: string; option?: string; on?: boolean; keys?: string[]; accept?: string }
interface Line { label: string; value: string; /** Entered on a page before this one. */ earlier?: boolean }
interface Reviewed { id: string; approval?: string; by?: string; label: string; values: Array<{ ref: string; value: string }>; shown?: Line[] }
interface JobTab { window: BrowserWindow; user: boolean; told: TabState; blocked: string | null; /** Until when the page may be doing what the job set off. */ ours: number; expected: Array<{ x?: number; y?: number; key?: string; until: number }>; context?: number; script?: string; off(): void;
  /** In a window of its own. */ apart: boolean;
  /** Clicks are made in the page: a real press could take the focus. */ soft: boolean;
  /** A tab that was open already: where it was, to go back to. */ was?: string; taken: boolean;
  since: number; needs?: NodeJS.Timeout;
  /** The page itself says that leaving it would lose something. */ leaving?: "asked" | "refused"; marks: Highlight; /** Something is wrong there and the user is told: it stays while they look into it. */ noted: boolean; /** The user's own steps are told (`did`). */ watched: boolean;
  /** What the user pressed himself while the tab was his: he may have done the row. */ pressed?: { label: string; kind: string };
  /** While an action runs: a question of the page or the file dialog it opened. */ doing: { accept?: string; asked?: string; chooser?: number } | null; said: string[]; /** The click that is on its way, as the page reports it. */ click: { id: number; state: "" | Click } }
interface Job {
  id: string; title: string; actor: string; asker?: string; windows: Map<string, BrowserWindow>; sites: Set<string>; folders: Set<string>;
  allowed: boolean; until: number; ended: string | null; tabs: Map<string, JobTab>; used: Set<string>; turn: Promise<unknown>;
  /** Folders the user chose to save into. */ saveTo: Set<string>;
  /** Only looks: nothing is sent, given or saved, whatever anybody says. */ look: boolean;
}

/** How long an element may still move, fade in or be covered before a click on it is given up. Nothing is sent meanwhile. */
const SETTLE_MS = 3000, STEADY_MS = 40;
const DESKTOP = "pkm.desktop", WAITS_MS = 30 * 60_000, FIRST_MS = 90_000, MOST_MS = 120_000, WORLD = "pkm-job", WATCH = "pkm-user";
const fail = (code: string, words: string) => Object.assign(new Error(`${code}: ${words}`), { code });
const hostOf = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host.toLowerCase() : null; } catch { return null; } };
const flat = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim();
const words = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200);
/** Why an action could not work, for Desktop Control to go on in another way. */
const cannot = (kind: string, error: string, more: Record<string, unknown> = {}) => Object.assign(new Error(error), { cannot: { kind, ...more } });
/** Whether a line shown to the user says what is there: it may be cut ("…"), and a code in it masked ("••••"). */
export function says(line: string, value: string) {
  const want = flat(line), is = flat(value), end = want.endsWith("…") && !is.endsWith("…");
  if (!end && !want.includes("••••")) return want === is;
  return new RegExp(`^${(end ? want.slice(0, -1) : want).split("••••").map(x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+?")}${end ? "" : "$"}`).test(is);
}
const SOURCE = `(${jobPage.toString()})(${classifyElement.toString()}, ${drawn.toString()})`;

export class Jobs {
  private readonly jobs = new Map<string, Job>();
  /** Jobs that ended without Desktop Control, and why: so it hears it also when it asks. */
  private readonly over = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  /** Tabs that jobs left open, and what was filled in there then: the next job on that site goes on in it. */
  private readonly left = new Map<string, { window: BrowserWindow; apart: boolean; filled: string[]; was?: string; taken: boolean }>();
  readonly files: Fetching;
  private blindSaid = "[]";
  constructor(private readonly ctx: () => PluginContext, private readonly host: JobHost) {
    this.files = new Fetching(ctx, (id, url) => {
      const job = this.jobs.get(id), host = hostOf(url.replace(/^blob:/, ""));
      return !job || !host || job.sites.has(host) ? null : host;
    });
    control.onChange(() => { for (const job of this.jobs.values()) this.sync(job); this.noteBlind(); });
  }

  // ---- the job itself ------------------------------------------------------------------------------------------------------

  private live(job: Job) { return !job.ended && job.allowed && job.until > Date.now(); }
  private by(job: Job): By { return `job:${job.id}`; }
  private find(id: unknown): Job { const job = this.jobs.get(String(id)); if (!job) throw fail("NO_JOB", "this job is not known here, or it is over"); return job; }
  private window(id: unknown): BrowserWindow {
    const w = this.host.windows().find(w => w.id === id);
    if (!w) throw fail("NO_WINDOW", `no open window ${String(id)}`);
    if (this.host.owned(w)) throw fail("OWNED", "this browser belongs to another plugin");
    return w;
  }

  private async begin(p: any, ctx: PluginContext, call: CallInfo) {
    const id = String(p.job ?? ""), ids: unknown[] = Array.isArray(p.windows) ? p.windows : [];
    if (!/^[\w.:-]{1,100}$/.test(id) || !ids.length) throw fail("INVALID_ARGUMENT", "job and windows are required");
    const windows = new Map(ids.map(w => this.window(w)).map(w => [w.id, w]));
    const sites = (Array.isArray(p.sites) ? p.sites : []).map((s: unknown) => this.site(s));
    const folders = (Array.isArray(p.folders) ? p.folders : []).map((f: unknown) => this.folder(f));
    if (this.jobs.has(id)) await this.end(this.jobs.get(id)!, "asked for again");
    // Who asks: the agent whose call this is, as the kernel says.
    const actor = call.origin ?? call.actor ?? `plugin:${DESKTOP}`;
    const asker = await ctx.call<{ asker: string }>("pkm.permissions", "task.asker", {}, { deadlineMs: 5000 }).then(r => r.asker, () => undefined);
    const job: Job = { id, title: flat(p.title).slice(0, 200), actor, ...(asker ? { asker } : {}), windows, sites: new Set(sites), folders: new Set(folders), allowed: false, until: Date.now() + WAITS_MS, ended: null, tabs: new Map(), used: new Set(), turn: Promise.resolve(), saveTo: new Set(), look: p.look === true };
    this.jobs.set(id, job);
    this.over.delete(id);
    this.timer ??= setInterval(() => { for (const j of [...this.jobs.values()]) if (j.until <= Date.now()) void this.end(j, "it was not held any more"); }, 2000);
    this.timer.unref?.();
    this.audit(job, "job.begin", "asked", { title: job.title, sites, folders: folders.length });
    return { who: { actor, label: who(actor) }, windows: [...windows.values()].map(w => ({ window: w.id, browser: w.identity.name })), expiresAt: job.until };
  }
  private site(s: unknown) {
    const host = typeof s === "string" ? hostOf(/^https?:\/\//i.test(s) ? s : `https://${s}`) : null;
    if (!host) throw fail("INVALID_ARGUMENT", `not a site: ${String(s).slice(0, 100)}`);
    return host;
  }
  private folder(f: unknown) {
    const p = process.platform === "win32" ? path.win32 : path.posix, c = checkUpload(typeof f === "string" ? p.join(f, "file") : f);
    if (!c.ok) throw fail("BAD_FOLDER", c.why.replace(/^path: /, ""));
    return c.folder;
  }

  private async allow(job: Job, by: unknown, saveTo: unknown) {
    if (typeof by !== "string" || !by || by.length > 200) throw fail("INVALID_ARGUMENT", "by says who allowed it: user:screen, user:click or approval:<id>");
    const folders = await Promise.all((Array.isArray(saveTo) ? saveTo : []).slice(0, 10).map((f: unknown) => this.files.folder(f)));
    if (folders.length && job.look) throw fail("LOOK_ONLY", "this job only looks");
    if (job.ended) return { until: 0, ended: job.ended };
    for (const f of folders) job.saveTo.add(f);
    job.allowed = true;
    this.audit(job, "job.allow", "done", { by, ...(folders.length ? { saveTo: folders } : {}) });
    const r = this.renew(job, FIRST_MS);
    this.host.changed();
    return r;
  }
  private renew(job: Job, ms: number) {
    if (job.allowed) {
      job.until = Date.now() + Math.min(MOST_MS, Math.max(1000, Number(ms) || FIRST_MS));
      this.hold(job);
    }
    return { until: job.until };
  }
  /** The windows say "Agent Controlled" while the job may work in them. */
  private hold(job: Job, only?: BrowserWindow) {
    for (const w of only ? [only] : job.windows.values()) {
      if (!w.alive) continue;
      const tab = [...job.tabs].find(([id, t]) => t.window === w && w.tabs.has(id))?.[0] ?? null;
      if (tab && control.isHidden(w.id, tab)) continue;
      control.attach(w.id, job.id, { plugin: DESKTOP, actor: job.actor, ms: job.until - Date.now(), tab, by: this.by(job) });
    }
  }

  async end(job: Job, why: string, keepTabs = true) {
    if (job.ended) return;
    job.ended = why;
    this.jobs.delete(job.id);
    if (why !== "done") { this.over.set(job.id, why); if (this.over.size > 50) this.over.delete(this.over.keys().next().value!); }
    if (!this.jobs.size && this.timer) { clearInterval(this.timer); this.timer = null; }
    for (const w of job.windows.values()) { control.release(w.id, this.by(job)); w.release("Page", this.by(job)); }
    this.audit(job, "job.end", "done", { why });
    await this.files.dropAll(job.id);
    await asPkm(() => Promise.all([...job.tabs].map(async ([tab, t]) => {
      t.marks.dark();
      const session = t.window.tabs.get(tab)?.sessionId;
      if (!session) { t.off(); return; }
      const mine = !t.user && !control.isHidden(t.window.id, tab);
      await Promise.all([this.clear(tab, t), t.marks.close()]);
      if (!keepTabs && !t.taken) { t.off(); return t.window.closeTab(tab).catch(() => undefined); }
      if (why === "done" && mine) {
        await this.tidy(t, tab);
        if (t.was && t.window.tabs.get(tab)!.url !== t.was) {
          // The user's own page again. What the job left in its page goes with it.
          t.doing = {};
          await t.window.cdp.send("Page.navigate", { url: t.was }, session, 8000).catch(() => undefined);
          t.was = undefined;
          await new Promise(r => setTimeout(r, 100));
        }
      }
      t.off();
      if (!control.isHidden(t.window.id, tab)) {
        this.left.delete(tab);
        this.left.set(tab, { window: t.window, apart: t.apart, taken: t.taken, ...(t.was ? { was: t.was } : {}), filled: mine ? (await workIn(t.window, tab))?.filled ?? [] : [] });
        while (this.left.size > 20) this.left.delete(this.left.keys().next().value!);
      }
      const send = (m: string, p = {}) => t.window.cdp.send(m, p, session, 5000).catch(() => undefined);
      await Promise.all([send("Fetch.disable"), send("Emulation.setFocusEmulationEnabled", { enabled: false }), t.script ? send("Page.removeScriptToEvaluateOnNewDocument", { identifier: t.script }) : null]);
    })));
    for (const tab of job.tabs.keys()) this.tell(job, tab, "ended");
    this.host.changed();
  }
  /** Pages the job's page opened beside it: closed, unless the user looks at one. */
  private async tidy(t: JobTab, tab: string) {
    const fronts = [...t.window.label.frame?.fronts.values() ?? []];
    for (const [id, x] of [...t.window.tabs]) if (x.openerId === tab && x.createdAt > t.since && !this.host.taken(t.window, id) && !fronts.includes(id) && t.window.activeTarget !== id && !await protectedBy(t.window, id)) await t.window.closeTab(id).catch(() => undefined);
  }
  /** The user stopped agents in this browser (`job:<id>`, as `shown` names it). */
  stop(id: string) { const job = this.jobs.get(id.replace(/^job:/, "")); if (job) void this.end(job, "the user stopped it"); }
  async closeAll() { await Promise.all([...this.jobs.values()].map(job => this.end(job, "PKM stops"))); }
  /** For My browser: jobs that may use a browser now. */
  shown() {
    return [...this.jobs.values()].filter(j => this.live(j)).flatMap(j => [...new Set([...j.windows.values()].map(w => w.identity.id))]
      .map(identityId => ({ id: `job:${j.id}`, identityId, windowId: null, kinds: ["control"], sites: "ask", expiresAt: null, from: "job" as const, title: j.title })));
  }

  private audit(job: Job, op: string, outcome: string, detail?: unknown, tab?: string) {
    const w = (tab && job.tabs.get(tab)?.window) || [...job.windows.values()][0];
    this.host.audit({ actor: job.actor, op, identity: w?.identity.id, window: w?.id, ...(tab ? { tab } : {}), outcome, detail: { job: job.id, ...(detail as object ?? {}) } });
  }

  // ---- its tabs, and whose they are now ------------------------------------------------------------------------------------

  private stateOf(tab: string, t: JobTab): TabState {
    if (!t.window.alive || !t.window.tabs.has(tab)) return "closed";
    if (control.isHidden(t.window.id, tab)) return "hidden";
    return t.user || this.host.taken(t.window, tab) ? "user" : "ok";
  }
  private tell(job: Job, tab: string, state: TabState | "ended") {
    void this.ctx().publish("realbrowser.job.changed", { job: job.id, tab, state }, { durable: false }).catch(() => undefined);
  }
  /** After anything that may have changed whose a tab is. */
  private sync(job: Job) {
    for (const [tab, t] of job.tabs) {
      const now = this.stateOf(tab, t);
      if (now === t.told) continue;
      const before = t.told;
      t.told = now;
      if (now === "hidden") void this.files.stop(job.id, tab);
      if (now !== "ok") { t.marks.dark(); if (now !== "closed" && !(now === "user" && t.noted)) void this.clear(tab, t); }
      this.tell(job, tab, now);
      // Shown again: the window is held again.
      if (before === "hidden" && this.live(job)) queueMicrotask(() => { if (this.live(job)) this.hold(job, t.window); });
    }
  }
  /** A tab opened, closed or moved somewhere. */
  look() { for (const job of this.jobs.values()) this.sync(job); this.noteBlind(); }

  private stopped(job: Job, tab: string): Stop | null {
    if (!this.live(job)) return { status: "ended", why: job.ended ?? (job.allowed ? "it was not held any more" : "the user has not allowed it") };
    const t = job.tabs.get(tab), state = t ? this.stateOf(tab, t) : "closed";
    return state === "ok" ? null : { status: state === "closed" ? "gone" : state };
  }

  /** The user's own click or key in the tab: told from the job's by what it sent. */
  private heard(job: Job, tab: string, payload: string) {
    const t = job.tabs.get(tab);
    let e: { x?: number; y?: number; key?: string; frame?: boolean; did?: object; click?: { id: number; state: Click }; pressed?: { label: string; kind: string } };
    try { e = JSON.parse(payload); } catch { return; }
    if (!t) return;
    if (e.click) { if (e.click.id === t.click.id) t.click.state = e.click.state; return; }
    if (e.did) { if (t.watched && this.live(job) && this.stateOf(tab, t) === "user") void this.ctx().publish("realbrowser.job.changed", { job: job.id, tab, state: "user", did: e.did }, { durable: false }).catch(() => undefined); return; }
    if (e.pressed) {
      if (this.live(job) && this.stateOf(tab, t) === "user") { t.pressed = e.pressed; void this.ctx().publish("realbrowser.job.changed", { job: job.id, tab, state: "user", pressed: e.pressed }, { durable: false }).catch(() => undefined); }
      return;
    }
    const now = Date.now();
    t.expected = t.expected.filter(x => x.until > now);
    const i = t.expected.findIndex(x => e.key !== undefined ? x.key === e.key : x.x !== undefined && (e.frame || Math.abs(x.x - e.x!) < 2 && Math.abs(x.y! - e.y!) < 2));
    if (i >= 0) { if (!e.frame) t.expected.splice(i, 1); return; }
    if (e.frame && now < t.ours) return;
    this.isUsers(job, tab);
  }
  private isUsers(job: Job, tab: string) { const t = job.tabs.get(tab); if (t && !t.user) { t.user = true; this.sync(job); if (t.context === undefined) void this.watching(tab, t).catch(() => undefined); } }

  private async adopt(job: Job, w: BrowserWindow, tab: string, apart: boolean, taken = false): Promise<JobTab> {
    const session = w.sessionOf(tab).sessionId, send = <T = any>(m: string, p: Record<string, unknown> = {}) => w.cdp.send<T>(m, p, session, 5000);
    const listen = async () => {
      const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: tab, worldName: WATCH });
      await send("Runtime.addBinding", { name: "pkmUser", executionContextId });
      await send("Runtime.evaluate", { contextId: executionContextId, expression: `(${userWatch.toString()})().flush()` });
    };
    const off = w.cdp.on((e: CdpEvent) => {
      if (e.sessionId !== session) return;
      if (e.method === "Runtime.bindingCalled" && e.params.name === "pkmUser") this.heard(job, tab, String(e.params.payload));
      else if (e.method === "Page.frameNavigated" && !e.params.frame.parentId) { t.context = undefined; t.marks.gone(); void asPkm(listen).catch(() => undefined); if (t.watched || t.user) void this.watching(tab, t).catch(() => undefined); }
      else if (e.method === "Page.javascriptDialogOpening") this.asked(job, tab, t, session, e.params);
      else if (e.method === "Page.fileChooserOpened" && t.doing) t.doing.chooser = e.params.backendNodeId;
      else if (e.method === "Fetch.requestPaused") void this.leads(job, tab, t, session, e.params);
    });
    const t: JobTab = { window: w, user: false, told: "ok", blocked: null, ours: Date.now() + 5000, expected: [], off, apart, soft: !w.options.headless && (apart || taken), taken, since: Date.now(), marks: new Highlight(w, tab), noted: false, watched: false, doing: null, said: [], click: { id: 0, state: "" } };
    job.tabs.set(tab, t);
    w.hold("Page", this.by(job));
    const [script] = await Promise.all([send("Page.addScriptToEvaluateOnNewDocument", { source: `(${userWatch.toString()})()`, worldName: WATCH }), listen(), this.fence(w, session),
      // In the background, but alive: as if it were in front.
      send("Emulation.setFocusEmulationEnabled", { enabled: true })]);
    t.script = script.identifier;
    return t;
  }
  /** A question of the page's own, set off by the job: a mere message is closed, anything else is answered No unless the user said yes to it. */
  private asked(job: Job, tab: string, t: JobTab, session: string, e: { type: string; message: string; defaultPrompt?: string }) {
    if (this.stateOf(tab, t) !== "ok" || !t.doing && Date.now() > t.ours) return;
    if (e.type === "beforeunload" && t.leaving) {
      t.leaving = "refused";
      void asPkm(() => t.window.cdp.send("Page.handleJavaScriptDialog", { accept: false }, session, 5000)).catch(() => undefined);
      return;
    }
    const text = flat(e.message).slice(0, 2000), plain = e.type === "alert" || e.type === "beforeunload", accept = plain || !!t.doing?.accept && flat(t.doing.accept) === text;
    if (plain && text) t.said.push(text); else if (!accept && t.doing) t.doing.asked = text;
    void asPkm(() => t.window.cdp.send("Page.handleJavaScriptDialog", { accept, ...(accept && e.defaultPrompt ? { promptText: e.defaultPrompt } : {}) }, session, 5000)).catch(() => undefined);
  }
  private async watching(tab: string, t: JobTab) {
    await asPkm(async () => {
      const d = this.host.driver(t.window, tab);
      await this.page(d, tab, t, `watch(${t.watched})`);
    });
  }

  private fence(w: BrowserWindow, session: string) { return w.cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Request" }] }, session, 5000); }
  /** The page goes to another address: only to the job's sites, unless it is the user who goes there. */
  private leads(job: Job, tab: string, t: JobTab, session: string, e: any) {
    const answer = (method: string, params = {}) => asPkm(() => t.window.cdp.send(method, { requestId: e.requestId, ...params }, session, 5000)).catch(() => undefined);
    const host = hostOf(e.request.url);
    if (e.frameId !== tab || !host || job.sites.has(host) || t.user) return answer("Fetch.continueRequest");
    if (Date.now() > t.ours) { this.isUsers(job, tab); return answer("Fetch.continueRequest"); }
    t.blocked = host;
    return answer("Fetch.fulfillRequest", { responseCode: 204, responseHeaders: [] });
  }

  /** One step of the job in its tab, one after the other. What the user did in the meantime comes back as a status. */
  /** A page that waits for a server answers nothing, not even whether the badge is shown. What it still loads is not wanted any more. */
  private async stopLoading(w: BrowserWindow, tab: string) {
    const session = w.tabs.get(tab)?.sessionId;
    if (w.alive && session) await asPkm(() => w.cdp.send("Page.stopLoading", {}, session, 2000)).catch(() => undefined);
  }
  private inTab<T>(job: Job, tab: string, op: string, fn: (d: Driver, t: JobTab) => Promise<T>, more: { any?: boolean; race?: boolean } = {}): Promise<T | Stop | { status: "site"; site: string }> {
    const work = async (): Promise<T | Stop | { status: "site"; site: string }> => {
      const no = this.stopped(job, tab);
      if (no) return no;
      const t = job.tabs.get(tab)!, w = t.window, lease = control.lease(w.id, tab, job.actor, op, { by: this.by(job), holds: () => this.live(job) });
      try {
        const run = asAgent({ lease, actor: job.actor, op }, async () => {
          lease.touch(tab);
          await w.label.confirm(tab);
          lease.check();
          const d = this.host.driver(w, tab);
          if (!more.any) {
            const host = hostOf((await d.info()).url);
            if (host && !job.sites.has(host)) return { status: "site" as const, site: host };
            const found = await d.detect();
            if (found) { this.untilDone(job, tab, t, found.kind); return { status: "handoff" as const, kind: found.kind }; }
          }
          return fn(d, t);
        });
        run.catch(() => undefined);
        return await (more.race ? Promise.race([run, lease.ended]) : run);
      } catch (error) {
        const state = this.stopped(job, tab);
        if (state) return state;
        const code = (error as { code?: string }).code;
        throw code && !words(error).startsWith(`${code}:`) ? fail(code, words(error)) : error;
      } finally { lease.end(); }
    };
    const next = job.turn.then(work, work);
    job.turn = next.catch(() => undefined);
    return next;
  }

  /** Only the user can go on there, and Desktop Control tells him. When it is done it hears so at once, without asking again and again. */
  private untilDone(job: Job, tab: string, t: JobTab, kind: string) {
    if (t.needs) return;
    t.needs = setInterval(() => void (async () => {
      const over = !this.live(job) || !t.window.alive || !t.window.tabs.has(tab);
      const now = over ? null : await asPkm(async () => { const d = this.host.driver(t.window, tab); return await d.evaluate(() => document.readyState === "complete" && !!document.body?.innerText.trim()) ? await d.detect() : { kind }; }).catch(() => ({ kind }));
      if (now || !t.needs) return;
      clearInterval(t.needs);
      t.needs = undefined;
      if (over) return;
      // What he did there was his part, not a take-over.
      t.user = false;
      t.told = this.stateOf(tab, t);
      void this.ctx().publish("realbrowser.job.changed", { job: job.id, tab, state: t.told, done: kind }, { durable: false }).catch(() => undefined);
    })(), 1000);
    t.needs.unref?.();
  }

  /** Something of jobpage.ts in the tab's page. */
  private async page<T>(d: Driver, tab: string, t: JobTab, call: string, how: Record<string, unknown> = { returnByValue: true, awaitPromise: true }): Promise<T> {
    for (let n = 0; ; n++) {
      try {
        if (t.context === undefined) {
          const { executionContextId } = await d.send("Page.createIsolatedWorld", { frameId: tab, worldName: WORLD });
          await d.send("Runtime.evaluate", { contextId: executionContextId, expression: SOURCE, returnByValue: false });
          await d.send("Runtime.addBinding", { name: "pkmUser", executionContextId });
          t.context = executionContextId;
        }
        const r = await d.send("Runtime.evaluate", { contextId: t.context, expression: `__pkmJob.${call}`, ...how });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "the page could not be read");
        return (how.returnByValue ? r.result?.value : r.result?.objectId) as T;
      } catch (error) {
        if (n || !/context|navigated/i.test(words(error))) throw error;
        t.context = undefined;
      }
    }
  }

  // ---- what it does --------------------------------------------------------------------------------------------------------

  private async open(job: Job, p: any) {
    const w = job.windows.get(String(p.window)), url = String(p.url ?? ""), host = hostOf(url);
    if (!w?.alive) throw fail("NO_WINDOW", "this window is not of the job, or it is closed");
    if (!host || !navigable(url)) throw fail("INVALID_ARGUMENT", "url must be http(s)");
    if (!this.live(job)) return { status: "ended", why: job.ended ?? "the user has not allowed it" };
    if (!job.sites.has(host)) return { status: "site", site: host };
    let [tab] = [...job.tabs].find(([id, t]) => t.window === w && w.tabs.has(id)) ?? [], fresh = false, came: OpenPage | null = null, where: string | undefined = p.where, again: string | null = null;
    if (!tab && where === "open") {
      const found = await this.open_(job, w, url);
      came = found.find(f => !f.why) ?? null;
      if (!came && found.length) return { status: "protected", why: found[0].why, ...(found[0].why === "hidden" ? {} : { tab: found[0].tab, title: found[0].title }) };
      if (came) {
        const l = this.left.get(came.tab);
        this.left.delete(came.tab);
        const t = await asPkm(() => this.adopt(job, w, came!.tab, !!l?.apart, l ? l.taken : !w.byAgents.has(came!.tab)));
        t.was = l?.was ?? (t.taken && came.match !== "same" ? came.url : undefined);
        tab = came.tab;
        this.hold(job, w);
      } else where = p.else === "tab" ? "tab" : "window";
    }
    if (!tab && p.reuse !== false) { again = await this.leftOpen(job, w, host, where === "window" && !w.options.headless); if (again) { tab = again; this.hold(job, w); } }
    if (!tab) {
      fresh = true;
      const apart = where === "window" && !w.options.headless ? this.place(p.place) ?? await asPkm(() => w.roomApart()) : undefined;
      tab = await asPkm(() => w.newTab(undefined, { background: true, ...(apart ? { apart } : {}) }));
      w.byAgents.add(tab);
      await asPkm(() => this.adopt(job, w, tab!, !!apart));
      this.hold(job, w);
    }
    const id = tab;
    if (!fresh && !came && !again) await this.stopLoading(w, id);
    const r = await this.inTab(job, id, "job.open", async (d, t) => {
      t.blocked = null;
      t.ours = Date.now() + 60_000;
      await this.fence(w, d.sessionId);
      const about = () => ({ ...(again || came && !t.taken ? { reused: true } : {}), ...(t.taken || p.where === "open" ? { title: w.tabs.get(id)?.title ?? "" } : {}) });
      // Open already at this address: nothing is loaded, he sees his own page go on.
      if (came?.match === "same") { t.ours = Date.now() + 1500; return { status: "ok" as const, tab: id, navigated: false, ...await d.info(), ...about(), ...await this.stands(t, id) }; }
      if (came && t.taken) t.leaving = "asked";
      const info = await d.navigate(url).catch(error => { if (t.blocked || t.leaving === "refused") return null; throw error; }), refused = (t.leaving as string | undefined) === "refused";
      t.leaving = undefined;
      if (refused) return { status: "protected" as const, why: "unsaved" as Why, tab: id, title: w.tabs.get(id)?.title ?? "" };
      t.ours = Date.now() + 1500;
      return t.blocked || !info ? { status: "site" as const, site: t.blocked ?? host } : { status: "ok" as const, tab: id, navigated: true, ...info, ...about(), ...await this.stands(t, id) };
    }, { any: true });
    if (r.status === "site" && fresh) { job.tabs.get(id)?.off(); job.tabs.delete(id); await asPkm(() => w.closeTab(id)).catch(() => undefined); this.hold(job, w); }
    if (came && (r.status === "protected" || r.status === "site")) { const t = job.tabs.get(id); t?.off(); job.tabs.delete(id); this.hold(job, w); }
    this.audit(job, "job.open", r.status, { site: host }, r.status === "ok" ? id : undefined);
    return r;
  }

  private open_(job: Job | null, w: BrowserWindow, url: string) {
    return openPages(w, url, { left: this.left, taken: tab => this.host.taken(w, tab) || [...this.jobs.values()].some(j => j !== job && j.tabs.has(tab)) });
  }
  /** For the card, before anything is allowed: which open tabs show this page already. */
  private async pages(url: unknown) {
    if (typeof url !== "string" || !hostOf(url)) throw fail("INVALID_ARGUMENT", "url must be http(s)");
    const all = await Promise.all(this.host.windows().filter(w => !this.host.owned(w)).map(async w => (await this.open_(null, w, url)).map(({ why, ...f }) => ({ window: w.id, browser: w.identity.name, ...(why === "hidden" ? { tab: f.tab, url: "", title: "" } : { tab: f.tab, url: f.url, title: f.title }), match: f.match, front: f.front, free: !why, ...(why ? { why } : {}) }))));
    return { pages: all.flat().sort((a, b) => Number(b.free) - Number(a.free) || Number(b.match === "same") - Number(a.match === "same") || Number(b.front) - Number(a.front)) };
  }

  /** The page an ended or stopped job left on this site: used again, unless the user hides it or has typed something there since. */
  private async leftOpen(job: Job, w: BrowserWindow, host: string, apart: boolean): Promise<string | null> {
    for (const [tab, l] of [...this.left].reverse()) {
      if (!w.alive || l.window !== w || l.apart !== apart || !w.tabs.has(tab)) { if (!l.window.alive || !l.window.tabs.has(tab)) this.left.delete(tab); continue; }
      if (control.isHidden(w.id, tab) || this.host.taken(w, tab) || hostOf(w.tabs.get(tab)!.url) !== host || [...this.jobs.values()].some(j => j.tabs.has(tab))) continue;
      try {
        if (await protectedBy(w, tab, l.filled)) continue;
        this.left.delete(tab);
        const t = await asPkm(() => this.adopt(job, w, tab, apart, l.taken));
        t.was = l.was;
        return tab;
      } catch { job.tabs.get(tab)?.off(); job.tabs.delete(tab); }
    }
    return null;
  }

  /** Pixels of the screen, as Desktop Control counts them, in the browser's units. */
  private place(p: any) {
    if (!p || typeof p !== "object") return undefined;
    const scale = Number(p.scale) > 0 ? Number(p.scale) : 1, [left, top, width, height] = [p.x, p.y, p.width, p.height].map(v => Math.round(Number(v) / scale));
    if (![left, top, width, height].every(Number.isFinite) || width < 200 || height < 200) throw fail("INVALID_ARGUMENT", "place: x, y, width and height (at least 200) in pixels, and scale");
    return { left, top, width, height };
  }
  /** The one in sight in its window. Not known (no eye, several windows): as far as this plugin was told. */
  private isFront(t: JobTab, tab: string) { const fronts = [...t.window.label.frame?.fronts.values() ?? []]; return t.apart && !fronts.length || (fronts.length && !fronts.includes(null) ? fronts.includes(tab) : fronts.includes(tab) || t.window.activeTarget === tab); }
  private async stands(t: JobTab, tab: string) {
    if (!t.soft) return { where: t.taken ? "open" as const : "tab" as const, window: t.window.id, front: this.isFront(t, tab) };
    const at = await asPkm(() => t.window.cdp.send("Browser.getWindowForTarget", { targetId: tab }, undefined, 5000)).catch(() => null);
    return { where: t.taken ? "open" as const : "window" as const, window: t.window.id, front: this.isFront(t, tab), pid: await asPkm(() => pidOf(t.window)), ...(at ? { bounds: { x: at.bounds.left, y: at.bounds.top, width: at.bounds.width, height: at.bounds.height }, minimized: at.bounds.windowState === "minimized" } : {}) };
  }

  /** In sight; in front only when it is the user who asked. */
  private async show(job: Job, tab: string, by: unknown) {
    const no = this.stopped(job, tab), t = job.tabs.get(tab);
    if (!t || no && no.status !== "user") return no;
    const front = typeof by === "string" && by.startsWith("user:");
    if (front) await asPkm(() => t.window.front(tab));
    // Out of the task bar or above other windows without the focus: a browser cannot do that for itself, Desktop Control can (`minimized`, `bounds`, `pid`).
    return { status: "ok" as const, ...await this.stands(t, tab), raised: front };
  }

  private async clear(tab: string, t: JobTab) {
    const was = t.noted;
    t.noted = false;
    await Promise.all([t.marks.clear(), was ? asPkm(() => this.page(this.host.driver(t.window, tab), tab, t, "note(null, [])")).catch(() => undefined) : null]);
  }
  /** The frame and PKM's pointer on what comes next, or frames around what is about to be sent, until the next call. */
  private point(job: Job, tab: string, p: any): Promise<object> {
    const review = p.kind === "review", differs = p.kind === "different" || p.kind === "problem", note = (Array.isArray(p.say) ? p.say : p.note ? [p.note] : []).map((l: unknown) => flat(l).slice(0, 200)).filter(Boolean).slice(0, 3);
    if (!p.ref && !p.text && !p.refs?.length) return asPkm(async () => {
      const t = job.tabs.get(tab);
      if (t && t.window.tabs.has(tab)) await this.clear(tab, t);
      return this.stopped(job, tab) ?? { status: "ok" as const };
    });
    let refs: string[] = (Array.isArray(p.refs) ? p.refs : p.ref ? [p.ref] : []).map(String).slice(0, 40);
    return this.inTab(job, tab, "job.point", async (d, t) => {
      if (t.noted) await this.clear(tab, t);
      if (typeof p.text === "string" && !refs.length) {
        const ref = await this.page<string | null>(d, tab, t, `around(${JSON.stringify(p.text)}, ${JSON.stringify(p.in)})`);
        if (!ref) { await this.clear(tab, t); return { status: "failed" as const, error: "these words are not in the page" }; }
        refs = [ref];
      }
      const look: Look = review ? "review" : differs ? "different" : p.kind === "submit" ? "submit" : "act";
      const places = (come: boolean) => this.page<{ boxes: Array<Box | null>; view: { width: number; height: number }; screen: object; still: boolean }>(d, tab, t, `places(${JSON.stringify(refs)}, ${come})`);
      let now = await places(true);
      // Once it holds still.
      for (let n = 0, last = ""; n < 25 && JSON.stringify(now.boxes) !== last; n++) { last = JSON.stringify(now.boxes); await new Promise(r => setTimeout(r, STEADY_MS)); now = await places(false); }
      if (!now.boxes.some(Boolean)) { await t.marks.clear(); return { status: "failed" as const, error: "it is not in the page, or not visible" }; }
      t.noted = differs && note.length > 0 && p.draw !== false;
      if (p.draw === false) { t.noted = false; await t.marks.clear(); }
      const noted = () => t.noted ? this.page(d, tab, t, `note(${JSON.stringify(refs[0])}, ${JSON.stringify(note)})`) : null;
      await noted();
      if (p.draw !== false) await t.marks.show(now.boxes, look, !review && !differs, async () => { await noted(); return (await places(false)).boxes; }, now.still ? 0 : Math.min(400, Math.max(0, Number(p.glide ?? 320))));
      for (const end = Date.now() + Math.min(20_000, Math.max(0, Number(p.ms) || 0)); Date.now() < end && !this.stopped(job, tab); ) await new Promise(r => setTimeout(r, Math.min(50, end - Date.now())));
      return this.stopped(job, tab) ?? { status: "ok" as const, ...(refs.length === 1 && !p.refs ? { ref: refs[0], rect: now.boxes[0] } : { rects: now.boxes }), view: now.view, screen: now.screen, still: now.still, front: this.isFront(t, tab) };
    }, { race: true });
  }

  /** Where they are now, for who draws over the page himself. Beside the job's steps, so also while one runs. */
  private async places(job: Job, tab: string, refs: unknown) {
    const no = this.stopped(job, tab), t = job.tabs.get(tab);
    if (!t || no && no.status !== "user") return no;
    const now = await asPkm(() => this.page<{ boxes: Array<Box | null>; view: object; screen: object; still: boolean }>(this.host.driver(t.window, tab), tab, t, `places(${JSON.stringify((Array.isArray(refs) ? refs : []).map(String).slice(0, 40))}, false)`));
    return { status: "ok" as const, rects: now.boxes, view: now.view, screen: now.screen, still: now.still, front: this.isFront(t, tab) };
  }

  /** Beside the job's steps, not one of them: for the list on this computer's screen, and kept nowhere. */
  private async picture(job: Job, tab: string, edge: unknown): Promise<Stop | { status: "ok" | "failed"; error?: string; front?: boolean } & Partial<Picture>> {
    const no = this.stopped(job, tab);
    if (no) return no;
    const picture = await job.tabs.get(tab)!.marks.picture(Math.min(1200, Math.max(120, Number(edge) || 480)));
    return this.stopped(job, tab) ?? (picture ? { status: "ok", front: this.isFront(job.tabs.get(tab)!, tab), ...picture } : { status: "failed", error: "the browser draws nothing now" });
  }

  private async watch(job: Job, tab: string, on: boolean) {
    const no = this.stopped(job, tab), t = job.tabs.get(tab);
    if (!t || no && no.status !== "user") return no;
    t.watched = on;
    await this.watching(tab, t);
    return { status: "ok" as const };
  }

  private do(job: Job, tab: string, actions: Action[], reviewed?: Reviewed) {
    if (!Array.isArray(actions) || !actions.length || actions.length > 50 || actions.some(a => !a || !["click", "fill", "choose", "check", "press", "scroll"].includes(a.type))) throw fail("INVALID_ARGUMENT", "actions: 1 to 50 of click, fill, choose, check, press, scroll");
    if (reviewed && (actions.length !== 1 || !reviewed.id || !Array.isArray(reviewed.values))) throw fail("INVALID_ARGUMENT", "reviewed is for one action, with id, label and values");
    if (reviewed && job.look) throw fail("LOOK_ONLY", "this job only looks: nothing is sent");
    if (reviewed && job.used.has(String(reviewed.id))) throw fail("USED", "this yes was used already");
    return this.inTab(job, tab, "job.do", async (d, t) => {
      const results: Result[] = actions.map(() => ({ status: "skipped", sent: "no" }));
      await Promise.all([this.fence(t.window, d.sessionId), d.send("Page.setInterceptFileChooserDialog", { enabled: true })]);
      try { return await this.steps(job, tab, d, t, actions, results, reviewed); }
      finally { t.doing = null; await asPkm(() => t.window.cdp.send("Page.setInterceptFileChooserDialog", { enabled: false }, d.sessionId, 5000)).catch(() => undefined); }
    });
  }
  private async steps(job: Job, tab: string, d: Driver, t: JobTab, actions: Action[], results: Result[], reviewed?: Reviewed) {
      const said = () => t.said.length ? { said: t.said.splice(0) } : {};
      for (const [index, a] of actions.entries()) {
        const answer = async (status: string, more = {}) => ({ status, index, results, ...said(), ...more, url: (await d.info().catch(() => ({ url: "" }))).url });
        const step = { sent: "no" as Result["sent"] };
        try {
          const no = this.stopped(job, tab);
          if (no) throw fail("STOPPED", no.status);
          t.blocked = null;
          t.ours = Date.now() + 30_000;
          const doing: NonNullable<JobTab["doing"]> = t.doing = { ...(a.accept ? { accept: String(a.accept) } : {}) };
          const no2 = await this.one(job, tab, d, t, a, step, reviewed);
          if (no2) { if (no2.status !== "review") results[index] = { status: "failed", sent: "no" }; return answer(no2.status, no2); }
          if (doing.asked !== undefined) { step.sent = "no"; throw cannot("page-dialog", "the page asked a question, answered with No", { text: doing.asked }); }
          if (doing.chooser) { step.sent = "no"; throw cannot("file-dialog", "it opens the file dialog: use upload", await this.refOf(d, t, doing.chooser)); }
          results[index] = { status: "done", sent: step.sent, ...(step.sent === "unknown" ? { note: "it was pressed, but changed before the click was complete: look whether it worked" } : {}) };
        } catch (error) {
          // A yes that was not used still counts for the same values.
          if (step.sent === "no" && reviewed) job.used.delete(reviewed.id);
          // Nothing was done at all: say whose the tab is.
          if (step.sent === "no" && index === 0 && this.stopped(job, tab)) throw error;
          results[index] = { status: "failed", sent: step.sent, error: words(error), ...(error as { cannot?: object }).cannot };
          return answer("failed", (error as { cannot?: object }).cannot);
        } finally { t.ours = Date.now() + 1500; }
        const away = t.blocked ?? await this.popups(job, tab, t);
        if (away) return answer("site", { site: away });
      }
      return { status: "ok", results, ...said(), url: (await d.info()).url };
  }
  private async refOf(d: Driver, t: JobTab, backendNodeId: number): Promise<{ ref?: string }> {
    try {
      const { object } = await d.send("DOM.resolveNode", { backendNodeId, executionContextId: t.context });
      return { ref: (await d.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function () { return __pkmJob.refOf(this); }", returnByValue: true })).result.value };
    } catch { return {}; }
  }

  /** One action. Says why it is not done (`review`, `changed`); an error is a failure, `step.sent` how far it came. */
  private async one(job: Job, tab: string, d: Driver, t: JobTab, a: Action, step: { sent: Result["sent"] }, reviewed?: Reviewed): Promise<{ status: "review" | "changed"; [k: string]: unknown } | null> {
    const page = <T>(name: string, ...args: unknown[]) => this.page<T>(d, tab, t, `${name}(${args.map(x => JSON.stringify(x) ?? "undefined").join(", ")})`), ref = String(a.ref ?? "");
    const now = () => { const no = this.stopped(job, tab); if (no) throw fail("STOPPED", no.status); };
    const send = async (work: () => Promise<unknown>) => { now(); step.sent = "unknown"; await work(); step.sent = "yes"; };
    const expect = (x: { x?: number; y?: number; key?: string }) => { t.expected.push({ ...x, until: Date.now() + 5000 }); };
    /** "yes" only when the element itself got the click. */
    const came = (at: Aim) => {
      const { state } = t.click;
      if (state === "no") { step.sent = "no"; throw cannot("covered", "it moved away under the click; nothing was pressed"); }
      if (state !== "yes") step.sent = "unknown";
      if (!state) throw cannot("not-seen", "the page did not show that it got the click; look before you press again");
      t.marks.pressed(at);
    };
    const click = async (at: Aim) => {
      const { id } = t.click = { id: t.click.id + 1, state: "" };
      if (t.soft) {
        // In a window of its own a real press would take the focus from the user. Never asked twice: another page may have come.
        await send(async () => {
          const r = await d.send("Runtime.evaluate", { contextId: t.context, expression: `__pkmJob.tap(${JSON.stringify(ref)}, ${id})`, returnByValue: true, userGesture: true }).catch(error => {
            if (/cannot find context/i.test(words(error))) return { result: { value: "no" } };
            // Gone in the middle: what it reported until then counts.
            if (/context|navigated|closed/i.test(words(error))) return null;
            throw error;
          });
          if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "the click failed");
          if (r) t.click.state = r.result.value;
        });
        return came(at);
      }
      if (!await page<boolean>("arm", ref, id)) throw new Error("it is not in the page any more; nothing was pressed");
      expect(at);
      const b = { x: at.x, y: at.y, button: "left", clickCount: 1 };
      // All at once: a press is never left without its release, and in the background a move by itself is answered only after a second.
      await send(() => Promise.all([d.mouse("mouseMoved", at.x, at.y), d.send("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...b }), d.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...b })]));
      for (const end = Date.now() + 500; !/yes|no/.test(t.click.state) && !t.doing?.asked && Date.now() < end; ) await new Promise(r => setTimeout(r, 10));
      return came(at);
    };
    /** Where it is once it holds still and nothing covers it. */
    const aim = async (settle = SETTLE_MS) => {
      for (let end = Date.now() + settle, last: Aim | null = null; ; await new Promise(r => setTimeout(r, STEADY_MS))) {
        now();
        const at = await page<Aim | { why: string }>("aim", ref);
        if (at.why === undefined) { const a = at as Aim; if (last && Math.abs(last.x - a.x) < 1 && Math.abs(last.y - a.y) < 1) return a; last = a; }
        else if (Date.now() > end || at.why.startsWith("it is not in the page")) throw at.why === "something covers it" ? cannot("covered", at.why) : new Error(at.why);
        else last = null;
        if (Date.now() > end + STEADY_MS) throw new Error("it does not hold still");
      }
    };
    const review = (c: Classification, name: string) => ({ status: "review" as const, kind: c.kind!, label: name || c.label || "" });

    switch (a.type) {
      case "scroll": if (!await page("scroll", ref)) throw new Error("it is not in the page any more"); return null;
      case "choose": { now(); const r = await page<{ why?: string }>("choose", ref, String(a.option ?? "")); if (r.why) throw new Error(r.why); step.sent = "yes"; return null; }
      case "fill": {
        const text = String(a.text ?? ""), value = async () => (await page<Array<{ value: string | null }>>("values", [ref]))[0].value, was = await value(), r = await page<{ why?: string; set?: boolean }>("ready", ref, text);
        if (r.why) throw new Error(r.why);
        if (r.set) { step.sent = "yes"; return null; }
        if (!text) expect({ key: "Backspace" });
        await send(() => text ? d.send("Input.insertText", { text }) : d.press(["Backspace"]));
        await page("leave", ref);
        // A field may write it in its own way; the old value means that it was not taken.
        const is = await value();
        if (is !== null && is === was && flat(is) !== flat(text)) throw cannot("not-accepted", "the field did not take it", { value: is });
        return null;
      }
      case "check": {
        const is = async () => (await page<Array<{ value: string | null }>>("values", [ref]))[0].value;
        if (await is() === String(a.on !== false)) { step.sent = "yes"; return null; }
        const at = await aim();
        await d.withNavigation(() => click(at));
        if (!t.doing?.asked && await is() === String(a.on !== false)) step.sent = "yes"; else if (!t.doing?.asked) throw cannot("not-accepted", "the box did not change");
        return null;
      }
      case "press": {
        const keys = (Array.isArray(a.keys) ? a.keys : []).map(String), key = isEnter(keys) ? "enter" as const : keys.some(k => /^( |space)$/i.test(k)) ? "space" as const : null;
        if (!keys.length) throw new Error("press needs keys");
        const c = key ? await page<Classification>("pressed", key) : null;
        if (c?.risky && !reviewed) return review(c, "");
        if (reviewed) { const no = await this.confirmed(job, d, page, reviewed, async () => [flat((await page<Classification>("pressed", key ?? "enter")).label)], c); if (no) return no; job.used.add(reviewed.id); }
        for (const k of keys) expect({ key: /^space$/i.test(k) ? " " : /^return$/i.test(k) ? "Enter" : k.length === 1 ? k : k[0].toUpperCase() + k.slice(1) });
        await d.withNavigation(() => send(() => d.press(keys)));
        return null;
      }
      default: {
        let at = await aim();
        if (at.risk.risky && !reviewed) return review(at.risk, at.name);
        if (reviewed) {
          const no = await this.confirmed(job, d, page, reviewed, async () => { at = await aim(); return [at.name, flat(at.risk.label)]; }, at.risk);
          if (no) return no;
          job.used.add(reviewed.id);
          this.audit(job, "job.submit", "sent", { label: at.name, kind: at.risk.kind, by: reviewed.by, fields: reviewed.values.length }, tab);
        }
        await d.withNavigation(() => click(at));
        return null;
      }
    }
  }

  /** The user saw these values and said yes. Read again, told to the kernel, read again: then the click. */
  private async confirmed(job: Job, d: Driver, page: <T>(name: string, ...args: unknown[]) => Promise<T>, r: Reviewed, names: () => Promise<string[]>, c: Classification | null) {
    // Every line the user saw must be what the page has now, in one of these fields or in its text, and every field in a line.
    const lines = r.shown?.filter(l => !l.earlier);
    const differs = async () => {
      const now = await page<Array<{ ref: string; value: string | null }>>("values", r.values.map(v => v.ref)), same = r.values.every((v, i) => now[i].value === String(v.value)) && (await names()).includes(flat(r.label));
      if (!same) return { status: "changed" as const, now };
      if (!lines) return null;
      const open = lines.filter(l => !now.some(v => says(l.value, v.value ?? ""))), unseen = now.filter(v => !lines.some(l => says(l.value, v.value ?? "")));
      const text = open.length ? await page<string>("text") : "", missing = open.filter(l => !l.value.split(/…|••••/).every(x => text.includes(flat(x))));
      return missing.length || unseen.length ? { status: "changed" as const, now, ...(missing.length ? { missing: missing.map(l => l.label) } : {}), ...(unseen.length ? { unseen: unseen.map(v => v.ref) } : {}) } : null;
    };
    const before = await differs();
    if (before) return before;
    const { url } = await d.info(), host = new URL(url).host;
    // PKM uses up the user's yes and counts it. A yes given on Desktop Control's own card is not known there: that is no "no".
    const said = await this.ctx().call<AuthorizeResult>("pkm.authorize", "check", { action: "realbrowser.submit", resource: host, readOnly: false, arguments: { url, actions: [{ kind: c?.kind ?? "submit", label: flat(r.label) }], ...(r.shown ? { values: r.shown.map(l => ({ label: l.label, value: l.value })) } : {}) },
      ...(job.asker ? { asker: job.asker } : {}), ...(r.approval ? { approval: r.approval } : {}) } as any, { deadlineMs: 5000 }).catch(() => null);
    if (said?.decision === "deny") throw new Error("a rule of the user forbids this");
    if (said?.reasons?.some(x => /^permission \S+: (paused|ended|reported)$/.test(x))) throw new Error("the user paused or ended this task in PKM");
    return differs();
  }

  /** Pages the job's page opened in new tabs: on another site they are closed. The job does not get the others either. */
  private async popups(job: Job, tab: string, t: JobTab): Promise<string | null> {
    for (const [id, x] of t.window.tabs) {
      const host = x.openerId === tab && !job.tabs.has(id) ? hostOf(x.url) : null;
      if (host && !job.sites.has(host) && Date.now() - x.createdAt < 5000) { await asPkm(() => t.window.closeTab(id)).catch(() => undefined); return host; }
    }
    return null;
  }

  /** Before it is allowed only names and sizes, for the card. */
  private async lookFor(job: Job, p: any) {
    const names: string[] = Array.isArray(p.names) ? p.names.map(String) : [], folder = await this.files.folder(p.folder);
    if (names.length > 2000) throw fail("INVALID_ARGUMENT", "names: at most 2000");
    return { status: "ok" as const, files: await this.files.look(folder, names, p.lines === true && this.live(job) && job.saveTo.has(folder)) };
  }
  private async expect(job: Job, p: any) {
    const tab = String(p.tab), no = this.stopped(job, tab), t = job.tabs.get(tab);
    if (!t || no && no.status !== "user") return no;
    if (job.look) throw fail("LOOK_ONLY", "this job only looks: nothing is saved");
    const folder = await this.files.folder(p.folder);
    if (![...job.saveTo].some(f => process.platform === "win32" ? f.toLowerCase() === folder.toLowerCase() : f === folder)) return { status: "folder" as const, folder };
    const r = await this.files.expect(job.id, t.window, tab, folder, String(p.name ?? ""), p.overwrite === true);
    this.audit(job, "job.expect", r.status, { name: String(p.name ?? "").slice(0, 200), folder, ...(p.overwrite === true ? { overwrite: true } : {}) }, tab);
    return r;
  }
  private async got(job: Job, p: any) {
    const a = this.files.find(job.id, p.expect), r = await this.files.got(a, Math.min(25_000, Math.max(0, Number(p.ms) || 0)), { ...(p.overwrite === true ? { overwrite: true } : {}), ...(typeof p.name === "string" ? { name: p.name } : {}) });
    const over = !this.live(job) ? { status: "ended" as const, why: job.ended ?? "it was not held any more" } : control.isHidden(a.window.id, a.tab) ? { status: "hidden" as const } : null;
    if (over) return over;
    if (r.site) return { status: "site" as const, site: r.site, suggested: r.suggested };
    if (r.state === "saved" && !a.said) { a.said = true; this.audit(job, "job.saved", "done", { name: r.name, folder: a.folder, size: r.size }, a.tab); }
    return { status: "ok" as const, ...r };
  }

  private async upload(job: Job, p: any) {
    if (job.look) throw fail("LOOK_ONLY", "this job only looks: no file is given");
    const files: unknown[] = Array.isArray(p.files) ? p.files : [];
    if (!files.length || files.length > 100) throw fail("INVALID_ARGUMENT", "files: 1 to 100 paths");
    const good: string[] = [];
    for (const f of files) {
      const c = checkUpload(f);
      if (!c.ok) return { status: "failed", error: c.why };
      let real = { file: c.file, folder: c.folder };
      // Where a link leads counts. (Not readable for this plugin: the browser says below what it got.)
      try { const at = checkUpload(fs.realpathSync(c.file)); if (!at.ok) return { status: "failed", error: at.why }; if (at.folder !== fs.realpathSync(c.folder)) real = at; } catch { /* said below */ }
      if (![...job.folders].some(x => process.platform === "win32" ? x.toLowerCase() === real.folder.toLowerCase() : x === real.folder)) return { status: "folder", folder: real.folder };
      good.push(c.file);
    }
    const r = await this.inTab(job, String(p.tab), "job.upload", async (d, t) => {
      const ref = JSON.stringify(String(p.ref ?? "")), page = <T>(call: string, how?: Record<string, unknown>) => this.page<T>(d, String(p.tab), t, call, how);
      const objectId = await page<string | undefined>(`file(${ref})`, { returnByValue: false });
      if (!objectId) return { status: "failed", error: "it is not a file field, or it is gone" };
      t.ours = Date.now() + 5000;
      await d.send("DOM.setFileInputFiles", { files: good, objectId });
      // A page may take the files and empty its field at once.
      const got = await page<Array<{ name: string; size: number }>>(`files(${ref})`), empty = got.filter(f => f.size === 0).map(f => f.name);
      if (empty.length) return { status: "failed", error: `the browser could not read ${empty.join(", ")}: is it there, and not empty?` };
      return { status: "ok", files: got.length ? got : good.map(f => ({ name: path.basename(f), size: -1 })) };
    });
    this.audit(job, "job.upload", (r as { status: string }).status, { files: good.map(f => path.basename(f)) }, String(p.tab));
    return r;
  }

  private wait(job: Job, tab: string, ms: number) {
    const most = Math.min(30_000, Math.max(0, ms || 0));
    return this.inTab(job, tab, "job.wait", async (d, t) => {
      const end = Date.now() + most;
      try {
        if (!await this.page<boolean>(d, tab, t, `moved(${most})`)) return { status: "ok", changed: false };
        for (let last = -1, quiet = 0; quiet < 2 && Date.now() < end; ) { const now = await this.page<number>(d, tab, t, "changes()"); if (now === last) quiet++; else { quiet = 0; last = now; } await new Promise(r => setTimeout(r, 15)); }
        return { status: "ok", changed: true };
      }
      catch (error) {
        if (!/context|navigated|destroyed/i.test(words(error))) throw error;
        // Another page came.
        t.context = undefined;
        while (Date.now() < end && await d.evaluate(() => document.readyState === "loading").catch(() => true)) await new Promise(r => setTimeout(r, 20));
        return { status: "ok", changed: true };
      }
    }, { race: true });
  }

  // ---- hidden tabs on the screen -------------------------------------------------------------------------------------------

  /** From memory. A window whose tab in front is not known counts as hidden while any of its browser's tabs is. */
  blind() {
    return [...this.host.hand().flatMap(h => h.pid ? [{ pid: h.pid, title: "", hidden: true }] : []), ...this.host.windows().filter(w => !w.options.headless).flatMap(w => {
      const pid = w.pid, any = control.hiddenTabs(w.id).length > 0, fronts = [...w.label.frame?.fronts.values() ?? []];
      if (!pid) return [];
      const one = (tab: string | null) => { const hidden = any && (!tab || control.isHidden(w.id, tab)); return { pid, title: hidden || !tab ? "" : w.tabs.get(tab)?.title ?? "", hidden }; };
      return fronts.length ? fronts.map(one) : [one(w.tabs.size === 1 ? [...w.tabs.keys()][0] : null)];
    })];
  }
  noteBlind() {
    const now = JSON.stringify(this.blind());
    if (now === this.blindSaid) return;
    this.blindSaid = now;
    void this.ctx()?.publish("realbrowser.blind.changed", {}, { durable: false }).catch(() => undefined);
  }

  private async windows() {
    return { features: ["window", "different", "value", "reuse", "draw", "places", "pages", "open", "download"], windows: await Promise.all(this.host.windows().filter(w => !this.host.owned(w)).map(async w => {
      await w.sync();
      const tabs = w.listTabs(), front = tabs.find(t => t.active);
      return { window: w.id, browser: w.identity.name, title: front && !front.hidden ? front.title : "", pid: await pidOf(w), hiddenShown: !!front?.hidden,
        tabs: tabs.map(t => ({ tab: t.targetId, url: t.hidden ? "" : t.url, title: t.hidden ? "" : t.title, active: t.active, hidden: t.hidden })) };
    })) };
  }

  /** `pkm.realbrowser.job` v1. */
  api() {
    const mine = <T>(fn: (job: Job, p: any) => T | Promise<T>) => m((p): T | Promise<T> | Stop => { const why = this.over.get(String(p.job)); return why ? { status: "ended", why } : fn(this.find(p.job), p); });
    const m = <T>(fn: (p: any, ctx: PluginContext, call: CallInfo) => T | Promise<T>) => (p: any, ctx: PluginContext, call: CallInfo) => {
      if (call.caller !== DESKTOP) throw fail("NOT_DESKTOP", "this is for Desktop Control");
      return withDeadline(call.deadline ?? null, async () => fn(p ?? {}, ctx, call));
    };
    return {
      windows: m(() => this.windows()),
      begin: m((p, ctx, call) => this.begin(p, ctx, call)),
      allow: m(p => this.allow(this.find(p.job), p.by, p.saveTo)),
      allowSite: m(p => { const job = this.find(p.job), site = this.site(p.site); job.sites.add(site); this.audit(job, "job.site", "done", { site, by: p.by }); return {}; }),
      open: mine((job, p) => this.open(job, p)),
      renew: m(p => { const why = this.over.get(String(p.job)); if (why) return { until: 0, ended: why, tabs: [] }; const job = this.find(p.job), r = this.renew(job, p.ms); return { ...r, tabs: [...job.tabs].map(([tab, t]) => ({ tab, window: t.window.id, state: this.stateOf(tab, t), ...(t.pressed ? { pressed: t.pressed } : {}) })) }; }),
      resume: m(p => { const job = this.find(p.job), t = job.tabs.get(String(p.tab)), pressed = t?.pressed; if (t) { t.pressed = undefined; t.user = false; this.host.handBack(t.window, String(p.tab)); this.sync(job); } return { state: t ? this.stateOf(String(p.tab), t) : "closed", ...(pressed ? { pressed } : {}) }; }),
      end: m(async p => { const job = this.jobs.get(String(p.job)); this.over.delete(String(p.job)); if (job) await this.end(job, "done", p.keepTabs !== false); return { ended: true }; }),
      see: mine((job, p) => { const tab = String(p.tab), limit = Math.min(5000, Math.max(1, Number(p.limit) || 1500)); return this.inTab(job, tab, "job.see", async (d, t) => ({ status: "ok", ...await this.page<object>(d, tab, t, `see(${limit})`) }), { race: true }); }),
      pages: m(p => this.pages(p.url)),
      places: mine((job, p) => this.places(job, String(p.tab), p.refs)),
      show: mine((job, p) => this.show(job, String(p.tab), p.by)),
      point: mine((job, p) => this.point(job, String(p.tab), p)),
      picture: mine((job, p) => this.picture(job, String(p.tab), p.maxEdge)),
      watch: mine((job, p) => this.watch(job, String(p.tab), p.on !== false)),
      value: mine((job, p) => { const tab = String(p.tab); return this.inTab(job, tab, "job.value", async (d, t) => this.page<{ status: string }>(d, tab, t, `value(${JSON.stringify(String(p.label ?? ""))}, ${JSON.stringify(p.in)})`), { race: true }); }),
      do: mine((job, p) => this.do(job, String(p.tab), p.actions, p.reviewed)),
      upload: mine((job, p) => this.upload(job, p)),
      files: mine((job, p) => this.lookFor(job, p)),
      expect: mine((job, p) => this.expect(job, p)),
      got: mine((job, p) => this.got(job, p)),
      drop: mine(async (job, p) => { const { id, window, tab } = this.files.find(job.id, p.expect); await this.files.drop(id); await this.stopLoading(window, tab); return { status: "ok" as const }; }),
      wait: mine((job, p) => this.wait(job, String(p.tab), Number(p.ms))),
      blind: m(() => ({ windows: this.blind() })),
    };
  }
}
