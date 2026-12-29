/**
 * Real Browser as a way to act (optional): pages of one of its windows without the mouse and without pictures, in a tab of the
 * job's own. The contract is realbrowser-job-interface.md. The job, its questions and its one permission stay here; Real
 * Browser says what it cannot do now (`status`), and then nothing was done.
 */
import type { PluginContext } from "@pkm/sdk";
import path from "node:path";
import type { Page } from "./routine.js";

export const WEB = "pkm.realbrowser.job";
/** The job is held also while it waits and between its steps; the lease is much longer than the pause between renewals. */
const RENEW_MS = 20_000, LEASE_MS = 90_000;

export interface WebWindow { window: string; browser: string; title: string; pid?: number; tabs: Array<{ tab: string; url: string; title: string; active?: boolean; hidden?: boolean }> }
/** What the job may do in Real Browser, as the card says it. */
export interface WebPlan { window: string; browser: string; url: string; sites: string[]; folders: string[] }
export type TabState = "ok" | "hidden" | "user" | "closed";
export type Stop = { status: "hidden" } | { status: "user" } | { status: "handoff"; kind?: string } | { status: "gone" } | { status: "ended"; why?: string };
export interface Result { status: "done" | "failed" | "skipped"; sent: "yes" | "no" | "unknown"; error?: string }
export type Did = { status: "ok" | "failed" | "review" | "changed" | "site"; results?: Result[]; index?: number; kind?: string; /** page-dialog: what the page asks. file-dialog: the field that takes the file. */ text?: string; ref?: string; missing?: string[]; said?: string[]; label?: string; site?: string; now?: Array<{ ref: string; value: string }>; url?: string };
export type Uploaded = { status: "ok"; files: Array<{ name: string; size: number }> } | { status: "folder"; folder: string } | { status: "failed"; error: string };
export const stopped = (r: { status: string }): r is Stop => ["hidden", "user", "handoff", "gone", "ended"].includes(r.status);
export type WebAction = { type: "click"; ref: string; accept?: string } | { type: "fill"; ref: string; text: string } | { type: "choose"; ref: string; option: string } | { type: "check"; ref: string; on: boolean } | { type: "press"; keys: string[] } | { type: "scroll"; ref: string };
export interface Reviewed { id: string; approval?: string; by: string; at: number; label: string; values: Array<{ ref: string; value: string }>; shown: Array<{ label: string; value: string; earlier?: boolean }> }
export type Mark = "click" | "fill" | "choose" | "check" | "upload" | "submit";
export interface Place { x: number; y: number; width: number; height: number; scale: number }

const siteOf = (url: string) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.host : ""; } catch { return ""; } };
export const noProvider = (error: unknown) => /no enabled plugin provides|no provider/i.test((error as Error)?.message ?? "");
const folderOf = (file: string) => (/^[A-Za-z]:[\\/]|^\\\\/.test(file) ? path.win32 : path.posix).dirname(file);

/**
 * Where the job works. `browser`: a window's id or its browser's name; without one the window that shows the site, else the
 * only one (`shown`: only a window that shows it). An error tells the agent which there are.
 */
export async function planWeb(ctx: PluginContext, asked: { url: string; browser?: string }, urls: string[], files: string[], shown = false): Promise<WebPlan> {
  const sites = [...new Set([asked.url, ...urls].map(siteOf))];
  if (sites.some(s => !s)) throw new Error("web.url and every open step need a whole address (https://…)");
  let windows: WebWindow[];
  try { ({ windows } = await ctx.call<{ windows: WebWindow[] }>(WEB, "windows", {}, { deadlineMs: 5000 })); } catch (error) {
    throw new Error(noProvider(error) ? "web needs Real Browser 0.9.2-beta.4 or later (plugin pkm.realbrowser), which is not here; leave web out to work with the mouse" : `Real Browser does not answer: ${(error as Error).message}`);
  }
  const wanted = asked.browser?.trim().toLowerCase();
  const named = wanted ? windows.filter(w => w.window === asked.browser || w.browser.toLowerCase() === wanted) : windows;
  const there = named.filter(w => w.tabs.some(t => siteOf(t.url) === sites[0]));
  if (shown && !there.length) throw new Error("no window shows this site");
  const w = there.length === 1 ? there[0] : named.length === 1 ? named[0] : there[0];
  if (!w) throw new Error(windows.length ? `name the browser in web.browser: ${windows.map(x => `“${x.browser}” (${x.window})`).join(", ")}` : "no window of Real Browser is open; open one with pkm.realbrowser open_window first");
  return { window: w.window, browser: w.browser, url: asked.url, sites, folders: [...new Set(files.map(folderOf))] };
}

export class Web {
  tab = "";
  private timer: NodeJS.Timeout | undefined;
  private stateNow: TabState = "ok";
  private live = false;
  constructor(private readonly ctx: PluginContext, readonly job: string, readonly plan: WebPlan, private readonly onState: (state: TabState) => void) {}

  private call<T>(method: string, args: Record<string, unknown> = {}, deadlineMs = 15_000): Promise<T> { return this.ctx.call<T>(WEB, method, { job: this.job, ...args }, { deadlineMs }); }

  /** While the agent's own call is running: Real Browser takes from the kernel who asks. It gives no access yet. */
  async begin(title: string) { await this.call("begin", { title: title.slice(0, 200), windows: [this.plan.window], sites: this.plan.sites, folders: this.plan.folders }); }

  /** After the user's yes on the card. */
  async allow(by: string) {
    await this.call("allow", { by, at: Date.now() });
    this.live = true;
    const renew = async () => {
      if (!this.live) return;
      await this.look().catch(error => this.ctx.log.warn(`Real Browser, holding the job: ${(error as Error).message}`));
      if (this.live) { this.timer = setTimeout(() => void renew(), RENEW_MS); this.timer.unref?.(); }
    };
    void renew();
  }
  /** Holds the job, and asks how its tab is. */
  async look(): Promise<TabState> {
    const r = await this.call<{ tabs?: Array<{ tab: string; state: TabState; pressed?: { label: string; kind?: string } }> }>("renew", { ms: LEASE_MS }, 5000);
    const t = this.tab ? r.tabs?.find(t => t.tab === this.tab) : undefined;
    if (t?.pressed) this.pressed = t.pressed;
    return this.is(!this.tab ? "ok" : t?.state ?? "closed");
  }
  /** Also from Real Browser's event. */
  is(state: TabState): TabState {
    if (state !== this.stateNow) { this.stateNow = state; this.onState(state); }
    return state;
  }
  get state() { return this.stateNow; }

  /** Where the job's page is to be seen: a window of its own there. Without it, in a tab behind the user's. */
  place: Place | null = null;
  /** The window it got: where it is and whose. */
  shown: { bounds?: { x: number; y: number; width: number; height: number }; pid?: number } | null = null;
  async open(url: string): Promise<{ status: "ok" } | { status: "site"; site: string }> {
    const r = await this.call<{ status: "ok"; tab: string; where?: string; bounds?: { x: number; y: number; width: number; height: number }; pid?: number } | { status: "site"; site: string } | Stop>("open", { window: this.plan.window, url, ...(this.place ? { where: "window", place: this.place } : {}) }, 30_000);
    if (r.status === "ok") { this.tab = r.tab; this.stateNow = "ok"; this.shown = r.where === "window" ? { bounds: r.bounds, pid: r.pid } : null; return { status: "ok" }; }
    if (r.status !== "site") throw new Error(`the job's page cannot be opened now (${r.status})`);
    return r;
  }
  allowSite(site: string, by: string) { return this.call("allowSite", { site, by, at: Date.now() }); }
  see() { return this.call<({ status: "ok" } & Page) | Stop>("see", { tab: this.tab, limit: 1500 }); }
  do(actions: WebAction[], reviewed?: Reviewed) { return this.call<Did | Stop>("do", { tab: this.tab, actions, ...(reviewed ? { reviewed } : {}) }, 30_000); }
  upload(ref: string, files: string[]) { return this.call<Uploaded | Stop>("upload", { tab: this.tab, ref, files }, 60_000); }
  wait(ms: number) { return this.call<{ status: "ok"; changed: boolean } | Stop>("wait", { tab: this.tab, ms }, ms + 5000); }
  /** Frames what comes next, or what is about to be sent, for `ms`. Only for the eyes: when it cannot be done nothing is lost. */
  async point(refs: string | string[] | null, kind: Mark | "review" = "click", ms = 0) {
    if (!this.tab || !this.shown && refs !== null) return;
    await this.call("point", { tab: this.tab, ...(Array.isArray(refs) ? { refs, kind: "review" } : { ref: refs, ...(refs ? { kind, ms } : {}) }) }, ms + 5000).catch(() => undefined);
  }
  /** Where something is not as expected: brought into view and framed in red, with what is there and what was expected beside it. */
  async problem(where: { ref: string } | { text: string } | null, say: string[]) {
    if (!this.tab) return;
    if (where) await this.call("point", { tab: this.tab, ...where, kind: "different", say: say.map(t => t.slice(0, 120)).slice(0, 3) }, 5000).catch(() => undefined);
    await this.inView("task:problem");
  }
  /** Into view without the focus: a browser would take it, so its window is raised by the helper (`raise`). */
  async inView(by: string) {
    const r = await this.show(by).catch(() => null) as { minimized?: boolean; bounds?: { x: number; y: number; width: number; height: number }; pid?: number; front?: boolean } | null;
    if (r?.pid && r.front === false) await this.raise?.({ pid: r.pid, ...(r.bounds ?? this.shown?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }), minimized: r.minimized === true }).catch(() => undefined);
  }
  raise: ((at: Record<string, unknown>) => Promise<unknown>) | null = null;
  /** What he pressed in the tab while it was his: something that submits, sends or deletes. */
  pressed: { label: string; kind?: string } | null = null;
  /** A small picture of the page with the frame, for the list on this computer. Never kept. */
  picture(maxEdge: number) { return this.call<{ status: string; mime?: string; data?: string; width?: number; height?: number }>("picture", { tab: this.tab, maxEdge, highlight: true }, 5000); }
  show(by: string) { return this.call("show", { tab: this.tab, by }, 5000); }
  /** The user clicked Resume: what they did in the tab until now is fine. */
  async resume() { const r = await this.call<{ pressed?: { label: string; kind?: string } }>("resume", { tab: this.tab }); if (r?.pressed) this.pressed = r.pressed; return r; }
  async end() {
    this.live = false;
    clearTimeout(this.timer);
    await this.call("end", {}, 5000).catch(error => { if (!noProvider(error)) this.ctx.log.warn(`Real Browser, ending the job: ${(error as Error).message}`); });
  }
}
