/**
 * Pages of this browser for a job of Desktop Control (`pkm.realbrowser.job` v1). The job, its questions and the user's one yes are
 * Desktop Control's; here is what the job may touch: tabs it opened itself, on the sites and with the folders it named, from
 * `allow` until `end`. It works in the background: the user's tab stays in front. When the user clicks or types in the job's tab,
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
import { jobPage, userWatch, type Aim } from "./jobpage.js";
import { isEnter, navigable } from "./keys.js";
import { who } from "./label.js";
import { classifyElement, type Classification } from "./page.js";
import { checkUpload } from "./uploads.js";
import type { BrowserWindow } from "./window.js";

export interface JobHost {
  windows(): BrowserWindow[];
  /** A browser of another plugin. */
  owned(w: BrowserWindow): boolean;
  driver(w: BrowserWindow, tab: string): Driver;
  /** The user took this tab over in My browser. */
  taken(w: BrowserWindow, tab: string): boolean;
  handBack(w: BrowserWindow, tab: string): void;
  /** Kinds of pages that are the user's (sign-in and the like). */
  takeover(): Promise<string[]>;
  audit(entry: { actor: string; op: string; identity?: string; window?: string; tab?: string; outcome: string; detail?: unknown }): void;
  changed(): void;
}
type TabState = "ok" | "hidden" | "user" | "closed";
type Stop = { status: "hidden" | "user" | "gone" } | { status: "handoff"; kind: string } | { status: "ended"; why: string };
interface Result { status: "done" | "failed" | "skipped"; sent: "yes" | "no" | "unknown"; error?: string }
interface Action { type: string; ref?: string; text?: string; option?: string; on?: boolean; keys?: string[] }
interface Reviewed { id: string; approval?: string; by?: string; label: string; values: Array<{ ref: string; value: string }>; shown?: Array<{ label: string; value: string }> }
interface JobTab { window: BrowserWindow; user: boolean; told: TabState; blocked: string | null; /** Until when the page may be doing what the job set off. */ ours: number; expected: Array<{ x?: number; y?: number; key?: string; until: number }>; context?: number; script?: string; off(): void }
interface Job {
  id: string; title: string; actor: string; asker?: string; windows: Map<string, BrowserWindow>; sites: Set<string>; folders: Set<string>;
  allowed: boolean; until: number; ended: string | null; tabs: Map<string, JobTab>; used: Set<string>; turn: Promise<unknown>;
}

/** How long an element may still move, fade in or be covered before a click on it is given up. Nothing is sent meanwhile. */
const SETTLE_MS = 3000, STEADY_MS = 40;
const DESKTOP = "pkm.desktop", WAITS_MS = 30 * 60_000, FIRST_MS = 90_000, MOST_MS = 120_000, WORLD = "pkm-job", WATCH = "pkm-user";
const fail = (code: string, words: string) => Object.assign(new Error(`${code}: ${words}`), { code });
const hostOf = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host.toLowerCase() : null; } catch { return null; } };
const flat = (t: unknown) => String(t ?? "").replace(/\s+/g, " ").trim();
const words = (error: unknown) => String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200);
const SOURCE = `(${jobPage.toString()})(${classifyElement.toString()})`;

export class Jobs {
  private readonly jobs = new Map<string, Job>();
  /** Jobs that ended without Desktop Control, and why: so it hears it also when it asks. */
  private readonly over = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private blindSaid = "[]";
  constructor(private readonly ctx: () => PluginContext, private readonly host: JobHost) {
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
    const job: Job = { id, title: flat(p.title).slice(0, 200), actor, ...(asker ? { asker } : {}), windows, sites: new Set(sites), folders: new Set(folders), allowed: false, until: Date.now() + WAITS_MS, ended: null, tabs: new Map(), used: new Set(), turn: Promise.resolve() };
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

  private allow(job: Job, by: unknown) {
    if (typeof by !== "string" || !by || by.length > 200) throw fail("INVALID_ARGUMENT", "by says who allowed it: user:screen, user:click or approval:<id>");
    job.allowed = true;
    this.audit(job, "job.allow", "done", { by });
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
    await asPkm(() => Promise.all([...job.tabs].map(async ([tab, t]) => {
      t.off();
      const session = t.window.tabs.get(tab)?.sessionId;
      if (!session) return;
      if (!keepTabs) return t.window.closeTab(tab).catch(() => undefined);
      const send = (m: string, p = {}) => t.window.cdp.send(m, p, session, 5000).catch(() => undefined);
      await Promise.all([send("Fetch.disable"), send("Emulation.setFocusEmulationEnabled", { enabled: false }), t.script ? send("Page.removeScriptToEvaluateOnNewDocument", { identifier: t.script }) : null]);
    })));
    for (const tab of job.tabs.keys()) this.tell(job, tab, "ended");
    this.host.changed();
  }
  /** The user stopped agents in this browser (`job:<id>`, as `shown` names it). */
  stop(id: string) { const job = this.jobs.get(id.replace(/^job:/, "")); if (job) void this.end(job, "the user stopped it"); }
  closeAll() { for (const job of [...this.jobs.values()]) void this.end(job, "PKM stops"); }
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
    let e: { x?: number; y?: number; key?: string; frame?: boolean };
    try { e = JSON.parse(payload); } catch { return; }
    if (!t) return;
    const now = Date.now();
    t.expected = t.expected.filter(x => x.until > now);
    const i = t.expected.findIndex(x => e.key !== undefined ? x.key === e.key : x.x !== undefined && (e.frame || Math.abs(x.x - e.x!) < 2 && Math.abs(x.y! - e.y!) < 2));
    if (i >= 0) { if (!e.frame) t.expected.splice(i, 1); return; }
    if (e.frame && now < t.ours) return;
    this.isUsers(job, tab);
  }
  private isUsers(job: Job, tab: string) { const t = job.tabs.get(tab); if (t && !t.user) { t.user = true; this.sync(job); } }

  private async adopt(job: Job, w: BrowserWindow, tab: string): Promise<JobTab> {
    const session = w.sessionOf(tab).sessionId, send = <T = any>(m: string, p: Record<string, unknown> = {}) => w.cdp.send<T>(m, p, session, 5000);
    const listen = async () => {
      const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: tab, worldName: WATCH });
      await send("Runtime.addBinding", { name: "pkmUser", executionContextId });
      await send("Runtime.evaluate", { contextId: executionContextId, expression: `(${userWatch.toString()})().flush()` });
    };
    const off = w.cdp.on((e: CdpEvent) => {
      if (e.sessionId !== session) return;
      if (e.method === "Runtime.bindingCalled" && e.params.name === "pkmUser") this.heard(job, tab, String(e.params.payload));
      else if (e.method === "Page.frameNavigated" && !e.params.frame.parentId) { t.context = undefined; void asPkm(listen).catch(() => undefined); }
      else if (e.method === "Fetch.requestPaused") void this.leads(job, tab, t, session, e.params);
    });
    const t: JobTab = { window: w, user: false, told: "ok", blocked: null, ours: Date.now() + 5000, expected: [], off };
    job.tabs.set(tab, t);
    w.hold("Page", this.by(job));
    const [script] = await Promise.all([send("Page.addScriptToEvaluateOnNewDocument", { source: `(${userWatch.toString()})()`, worldName: WATCH }), listen(), this.fence(w, session),
      // In the background, but alive: as if it were in front.
      send("Emulation.setFocusEmulationEnabled", { enabled: true })]);
    t.script = script.identifier;
    return t;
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
            if (found && (await this.host.takeover()).includes(found.kind)) return { status: "handoff" as const, kind: found.kind };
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

  /** Something of jobpage.ts in the tab's page. */
  private async page<T>(d: Driver, tab: string, t: JobTab, call: string, how: Record<string, unknown> = { returnByValue: true, awaitPromise: true }): Promise<T> {
    for (let n = 0; ; n++) {
      try {
        if (t.context === undefined) {
          const { executionContextId } = await d.send("Page.createIsolatedWorld", { frameId: tab, worldName: WORLD });
          await d.send("Runtime.evaluate", { contextId: executionContextId, expression: SOURCE, returnByValue: false });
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
    let [tab] = [...job.tabs].find(([id, t]) => t.window === w && w.tabs.has(id)) ?? [], fresh = false;
    if (!tab) {
      fresh = true;
      tab = await asPkm(() => w.newTab(undefined, { background: true }));
      await asPkm(() => this.adopt(job, w, tab!));
      this.hold(job, w);
    }
    const id = tab, r = await this.inTab(job, id, "job.open", async (d, t) => {
      t.blocked = null;
      t.ours = Date.now() + 60_000;
      await this.fence(w, d.sessionId);
      const info = await d.navigate(url).catch(error => { if (t.blocked) return null; throw error; });
      t.ours = Date.now() + 1500;
      return t.blocked || !info ? { status: "site" as const, site: t.blocked ?? host } : { status: "ok" as const, tab: id, ...info };
    }, { any: true });
    if (r.status === "site" && fresh) { job.tabs.get(id)?.off(); job.tabs.delete(id); await asPkm(() => w.closeTab(id)).catch(() => undefined); this.hold(job, w); }
    this.audit(job, "job.open", r.status, { site: host }, r.status === "ok" ? id : undefined);
    return r;
  }

  private do(job: Job, tab: string, actions: Action[], reviewed?: Reviewed) {
    if (!Array.isArray(actions) || !actions.length || actions.length > 50 || actions.some(a => !a || !["click", "fill", "choose", "check", "press", "scroll"].includes(a.type))) throw fail("INVALID_ARGUMENT", "actions: 1 to 50 of click, fill, choose, check, press, scroll");
    if (reviewed && (actions.length !== 1 || !reviewed.id || !Array.isArray(reviewed.values))) throw fail("INVALID_ARGUMENT", "reviewed is for one action, with id, label and values");
    if (reviewed && job.used.has(String(reviewed.id))) throw fail("USED", "this yes was used already");
    return this.inTab(job, tab, "job.do", async (d, t) => {
      const results: Result[] = actions.map(() => ({ status: "skipped", sent: "no" }));
      await this.fence(t.window, d.sessionId);
      for (const [index, a] of actions.entries()) {
        const answer = async (status: string, more = {}) => ({ status, index, results, ...more, url: (await d.info().catch(() => ({ url: "" }))).url });
        const step = { sent: "no" as Result["sent"] };
        try {
          const no = this.stopped(job, tab);
          if (no) throw fail("STOPPED", no.status);
          t.blocked = null;
          t.ours = Date.now() + 30_000;
          const said = await this.one(job, tab, d, t, a, step, reviewed);
          if (said) { if (said.status !== "review") results[index] = { status: "failed", sent: "no" }; return answer(said.status, said); }
          results[index] = { status: "done", sent: step.sent };
        } catch (error) {
          // A yes that was not used still counts for the same values.
          if (step.sent === "no" && reviewed) job.used.delete(reviewed.id);
          // Nothing was done at all: say whose the tab is.
          if (step.sent === "no" && index === 0 && this.stopped(job, tab)) throw error;
          results[index] = { status: "failed", sent: step.sent, error: words(error) };
          return answer("failed");
        } finally { t.ours = Date.now() + 1500; }
        const away = t.blocked ?? await this.popups(job, tab, t);
        if (away) return answer("site", { site: away });
      }
      return { status: "ok", results, url: (await d.info()).url };
    });
  }

  /** One action. Says why it is not done (`review`, `changed`); an error is a failure, `step.sent` how far it came. */
  private async one(job: Job, tab: string, d: Driver, t: JobTab, a: Action, step: { sent: Result["sent"] }, reviewed?: Reviewed): Promise<{ status: "review" | "changed"; [k: string]: unknown } | null> {
    const page = <T>(name: string, ...args: unknown[]) => this.page<T>(d, tab, t, `${name}(${args.map(x => JSON.stringify(x) ?? "undefined").join(", ")})`), ref = String(a.ref ?? "");
    const now = () => { const no = this.stopped(job, tab); if (no) throw fail("STOPPED", no.status); };
    const send = async (work: () => Promise<unknown>) => { now(); step.sent = "unknown"; await work(); step.sent = "yes"; };
    const expect = (x: { x?: number; y?: number; key?: string }) => { t.expected.push({ ...x, until: Date.now() + 5000 }); };
    const click = async (at: Aim) => {
      await page("arm", ref);
      expect(at);
      const b = { x: at.x, y: at.y, button: "left", clickCount: 1 };
      // All at once: a press is never left without its release, and in the background a move by itself is answered only after a second.
      await send(() => Promise.all([d.mouse("mouseMoved", at.x, at.y), d.send("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...b }), d.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...b })]));
      // Another page may be there already: then it was not missed.
      if (await page<boolean>("missed").catch(() => false)) { step.sent = "no"; throw new Error("it moved away under the click; nothing was pressed"); }
    };
    /** Where it is once it holds still and nothing covers it. */
    const aim = async (settle = SETTLE_MS) => {
      for (let end = Date.now() + settle, last: Aim | null = null; ; await new Promise(r => setTimeout(r, STEADY_MS))) {
        now();
        const at = await page<Aim | { why: string }>("aim", ref);
        if (at.why === undefined) { const a = at as Aim; if (last && Math.abs(last.x - a.x) < 1 && Math.abs(last.y - a.y) < 1) return a; last = a; }
        else if (Date.now() > end || at.why.startsWith("it is not in the page")) throw new Error(at.why);
        else last = null;
        if (Date.now() > end + STEADY_MS) throw new Error("it does not hold still");
      }
    };
    const review = (c: Classification, name: string) => ({ status: "review" as const, kind: c.kind!, label: name || c.label || "" });

    switch (a.type) {
      case "scroll": if (!await page("scroll", ref)) throw new Error("it is not in the page any more"); return null;
      case "choose": { now(); const r = await page<{ why?: string }>("choose", ref, String(a.option ?? "")); if (r.why) throw new Error(r.why); step.sent = "yes"; return null; }
      case "fill": {
        const text = String(a.text ?? ""), r = await page<{ why?: string; set?: boolean }>("ready", ref, text);
        if (r.why) throw new Error(r.why);
        if (r.set) { step.sent = "yes"; return null; }
        if (!text) expect({ key: "Backspace" });
        await send(() => text ? d.send("Input.insertText", { text }) : d.press(["Backspace"]));
        await page("leave", ref);
        return null;
      }
      case "check": {
        const is = async () => (await page<Array<{ value: string | null }>>("values", [ref]))[0].value;
        if (await is() === String(a.on !== false)) { step.sent = "yes"; return null; }
        const at = await aim();
        await d.withNavigation(() => click(at));
        if (await is() !== String(a.on !== false)) throw new Error("the box did not change");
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
    const differs = async () => {
      const now = await page<Array<{ ref: string; value: string | null }>>("values", r.values.map(v => v.ref)), same = r.values.every((v, i) => now[i].value === String(v.value)) && (await names()).includes(flat(r.label));
      return same ? null : { status: "changed" as const, now };
    };
    const before = await differs();
    if (before) return before;
    const { url } = await d.info(), host = new URL(url).host;
    // PKM uses up the user's yes and counts it. A yes given on Desktop Control's own card is not known there: that is no "no".
    const said = await this.ctx().call<AuthorizeResult>("pkm.authorize", "check", { action: "realbrowser.submit", resource: host, readOnly: false, arguments: { url, actions: [{ kind: c?.kind ?? "submit", label: flat(r.label) }], ...(r.shown ? { values: r.shown } : {}) },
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

  private async upload(job: Job, p: any) {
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
    return this.host.windows().filter(w => !w.options.headless).flatMap(w => {
      const pid = w.pid, any = control.hiddenTabs(w.id).length > 0, fronts = [...w.label.frame?.fronts.values() ?? []];
      if (!pid) return [];
      const one = (tab: string | null) => { const hidden = any && (!tab || control.isHidden(w.id, tab)); return { pid, title: hidden || !tab ? "" : w.tabs.get(tab)?.title ?? "", hidden }; };
      return fronts.length ? fronts.map(one) : [one(w.tabs.size === 1 ? [...w.tabs.keys()][0] : null)];
    });
  }
  noteBlind() {
    const now = JSON.stringify(this.blind());
    if (now === this.blindSaid) return;
    this.blindSaid = now;
    void this.ctx()?.publish("realbrowser.blind.changed", {}, { durable: false }).catch(() => undefined);
  }

  private async windows() {
    return { windows: await Promise.all(this.host.windows().filter(w => !this.host.owned(w)).map(async w => {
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
      allow: m(p => this.allow(this.find(p.job), p.by)),
      allowSite: m(p => { const job = this.find(p.job), site = this.site(p.site); job.sites.add(site); this.audit(job, "job.site", "done", { site, by: p.by }); return {}; }),
      open: mine((job, p) => this.open(job, p)),
      renew: m(p => { const why = this.over.get(String(p.job)); if (why) return { until: 0, ended: why, tabs: [] }; const job = this.find(p.job), r = this.renew(job, p.ms); return { ...r, tabs: [...job.tabs].map(([tab, t]) => ({ tab, window: t.window.id, state: this.stateOf(tab, t) })) }; }),
      resume: m(p => { const job = this.find(p.job), t = job.tabs.get(String(p.tab)); if (t) { t.user = false; this.host.handBack(t.window, String(p.tab)); this.sync(job); } return { state: t ? this.stateOf(String(p.tab), t) : "closed" }; }),
      end: m(async p => { const job = this.jobs.get(String(p.job)); this.over.delete(String(p.job)); if (job) await this.end(job, "done", p.keepTabs !== false); return { ended: true }; }),
      see: mine((job, p) => { const tab = String(p.tab), limit = Math.min(5000, Math.max(1, Number(p.limit) || 1500)); return this.inTab(job, tab, "job.see", async (d, t) => ({ status: "ok", ...await this.page<object>(d, tab, t, `see(${limit})`) }), { race: true }); }),
      do: mine((job, p) => this.do(job, String(p.tab), p.actions, p.reviewed)),
      upload: mine((job, p) => this.upload(job, p)),
      wait: mine((job, p) => this.wait(job, String(p.tab), Number(p.ms))),
      blind: m(() => ({ windows: this.blind() })),
    };
  }
}
