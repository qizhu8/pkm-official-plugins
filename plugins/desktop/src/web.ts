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
export interface WebPlan {
  window: string; browser: string; url: string; sites: string[]; folders: string[];
  /** The user has this page open: the job works there, in place. `why`: it is protected (`unsaved` input, …), then in a window of its own. */
  open?: { title: string; why?: string };
  /** Where it works then: in the user's open tab, or apart from it. */
  in?: "open" | "window";
  features?: string[];
}
interface OpenPage { window: string; browser: string; tab: string; title: string; url: string; free: boolean; why?: string }
export type TabState = "ok" | "hidden" | "user" | "closed";
export type Stop = { status: "hidden" } | { status: "user" } | { status: "handoff"; kind?: string } | { status: "gone" } | { status: "ended"; why?: string };
export interface Result { status: "done" | "failed" | "skipped"; sent: "yes" | "no" | "unknown"; error?: string }
export type Did = { status: "ok" | "failed" | "review" | "changed" | "site"; results?: Result[]; index?: number; kind?: string; /** page-dialog: what the page asks. file-dialog: the field that takes the file. */ text?: string; ref?: string; missing?: string[]; said?: string[]; label?: string; site?: string; now?: Array<{ ref: string; value: string }>; url?: string };
export type Uploaded = { status: "ok"; files: Array<{ name: string; size: number }> } | { status: "folder"; folder: string } | { status: "failed"; error: string };
export interface Got { status: "ok"; state: "waiting" | "running" | "saved" | "failed"; suggested?: string; received?: number; total?: number; name?: string; size?: number; lines?: number | null; kind?: string; error?: string }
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
  let windows: WebWindow[], features: string[] | undefined;
  try { ({ windows, features } = await ctx.call<{ windows: WebWindow[]; features?: string[] }>(WEB, "windows", {}, { deadlineMs: 5000 })); } catch (error) {
    throw new Error(noProvider(error) ? "web needs Real Browser 0.9.2-beta.4 or later (plugin pkm.realbrowser), which is not here; leave web out to work with the mouse" : `Real Browser does not answer: ${(error as Error).message}`);
  }
  const wanted = asked.browser?.trim().toLowerCase();
  const named = wanted ? windows.filter(w => w.window === asked.browser || w.browser.toLowerCase() === wanted) : windows;
  const there = named.filter(w => w.tabs.some(t => siteOf(t.url) === sites[0]));
  if (shown && !there.length) throw new Error("no window shows this site");
  // The page the user has open already, in whichever of these windows.
  const { pages } = features?.includes("pages") ? await ctx.call<{ pages: OpenPage[] }>(WEB, "pages", { url: asked.url }, { deadlineMs: 5000 }).catch(() => ({ pages: [] })) : { pages: [] as OpenPage[] };
  const open = pages.find(p => named.some(w => w.window === p.window));
  const w = open ? named.find(w => w.window === open.window)! : there.length === 1 ? there[0] : named.length === 1 ? named[0] : there[0];
  if (!w) throw new Error(windows.length ? `name the browser in web.browser: ${windows.map(x => `“${x.browser}” (${x.window})`).join(", ")}` : "no window of Real Browser is open; open one with pkm.realbrowser open_window first");
  return { window: w.window, browser: w.browser, url: asked.url, sites, folders: [...new Set(files.map(folderOf))], ...(features?.length ? { features } : {}),
    ...(open ? { open: { title: open.title.slice(0, 120), ...(open.free ? {} : { why: open.why ?? "yours" }) } } : {}) };
}

const inDialog = (p: { status: string } & Partial<Page>) => !!p.elements?.some(e => e.role === "dialog" || e.in?.some(a => a.role === "dialog"));

export class Web {
  tab = "";
  private timer: NodeJS.Timeout | undefined;
  private stateNow: TabState = "ok";
  private live = false;
  constructor(private readonly ctx: PluginContext, readonly job: string, readonly plan: WebPlan, private readonly onState: (state: TabState) => void) {}

  private call<T>(method: string, args: Record<string, unknown> = {}, deadlineMs = 15_000): Promise<T> { return this.ctx.call<T>(WEB, method, { job: this.job, ...args }, { deadlineMs }); }

  /** While the agent's own call is running: Real Browser takes from the kernel who asks. It gives no access yet. */
  async begin(title: string, look = false) { await this.call("begin", { title: title.slice(0, 200), ...(look && this.can("download") ? { look } : {}), windows: [this.plan.window], sites: this.plan.sites, folders: this.plan.folders }); }

  /** After the user's yes on the card. */
  async allow(by: string, saveTo?: string) {
    await this.call("allow", { by, at: Date.now(), ...(saveTo ? { saveTo: [saveTo] } : {}) });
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
  /** In a window of its own, not in one of the user's. */
  own = false;
  /** The page was the user's and could not be taken after all: why. It works in a window of its own then. */
  kept: string | null = null;
  async open(url: string): Promise<{ status: "ok" } | { status: "site"; site: string }> {
    type At = { x: number; y: number; width: number; height: number };
    const apart = this.place ? "window" : "tab", can = this.can("open");
    const ask = (where: string) => this.call<{ status: "ok"; tab: string; where?: string; bounds?: At; pid?: number; front?: boolean; navigated?: boolean } | { status: "site"; site: string } | { status: "protected"; why: string } | Stop>("open",
      { window: this.plan.window, url, where, ...(where === "open" ? { else: apart } : {}), ...(this.place ? { place: this.place } : {}) });
    let r = await ask(can && this.plan.in !== "window" && !this.kept ? "open" : apart);
    // Typed there since the card: his page stays as it is.
    if (r.status === "protected") { this.kept = r.why; r = await ask(apart); }
    if (r.status === "ok") {
      const first = !this.tab;
      this.tab = r.tab;
      this.loaded = r.navigated !== false;
      this.stateNow = "ok";
      this.own = r.where === "window";
      this.shown = r.pid || r.where === "window" ? { bounds: r.bounds, pid: r.pid } : null;
      // In the user's own window it is the tab in front, right after their yes.
      if (first && r.where === "open") await this.show("user:card").catch(() => undefined);
      // As he has it open, nothing is loaded. A dialog that is open there would be over everything (often left by a job that was stopped).
      if (first && !this.loaded) {
        const p = await this.see().catch(() => null);
        if (p && inDialog(p)) { const again = await ask("open"); this.loaded = again.status === "ok" && again.navigated !== false; }
      }
      return { status: "ok" };
    }
    if (r.status !== "site") throw new Error(`the job's page cannot be opened now (${r.status})`);
    return r;
  }
  /**
   * The job was stopped in the middle of a row, and nothing of it was sent: a dialog PKM opened and filled in would stay over the page,
   * and somebody might send it half done. The page is loaded anew. What the user typed there, or a tab they have now, stays.
   */
  async leaves(): Promise<void> {
    if (!this.tab || await this.look() !== "ok" || !inDialog(await this.see())) return;
    await this.call("open", { window: this.plan.window, url: this.plan.url, where: this.can("open") && this.plan.in !== "window" && !this.kept ? "open" : this.own ? "window" : "tab", ...(this.own && this.place ? { place: this.place } : {}) });
  }
  /** The page was loaded by the last `open`, not only used as it was. */
  loaded = true;
  can(feature: string) { return this.plan.features?.includes(feature) === true; }
  allowSite(site: string, by: string) { return this.call("allowSite", { site, by, at: Date.now() }); }
  see(deadlineMs?: number) { return this.call<({ status: "ok" } & Page) | Stop>("see", { tab: this.tab, limit: 1500 }, deadlineMs); }
  do(actions: WebAction[], reviewed?: Reviewed, deadlineMs = 30_000) { return this.call<Did | Stop>("do", { tab: this.tab, actions, ...(reviewed ? { reviewed } : {}) }, deadlineMs); }
  upload(ref: string, files: string[]) { return this.call<Uploaded | Stop>("upload", { tab: this.tab, ref, files }, 60_000); }
  /** The folder the user named, and which of these names are taken there. It is not looked into. */
  files(folder: string, names: string[], lines = false) { return this.call<{ status: "ok"; files: Array<{ name: string; exists: boolean; size?: number; lines?: number | null; bad?: string | null }> }>("files", { folder, names, lines }, 60_000); }
  saveInto(folder: string, by: string) { return this.call("allow", { by, at: Date.now(), saveTo: [folder] }); }
  /** The next file this tab begins goes there. `got`: how far it is; `saved` only when all of it is at its place. */
  expect(folder: string, name: string) { return this.call<{ status: "ok"; expect: string } | { status: "exists"; size?: number } | { status: "folder"; folder: string } | Stop>("expect", { tab: this.tab, folder, name }, 30_000); }
  got(expect: string, ms: number, name?: string) { return this.call<Got | { status: "site"; site: string } | Stop>("got", { expect, ms, ...(name ? { name } : {}) }, ms + 60_000); }
  drop(expect: string) { return this.call("drop", { expect }, 5000).catch(() => undefined); }
  wait(ms: number) { return this.call<{ status: "ok"; changed: boolean } | Stop>("wait", { tab: this.tab, ms }, ms + 5000); }
  /** The helper draws PKM's pointer over the page: `page.point`. Null: the user does not see that place, and why does not matter. */
  hand: ((p: Record<string, unknown>) => Promise<{ shown: boolean; ms?: number }>) | null = null;
  /** What was pointed at last, for the small picture of the page. */
  last: { view: number[]; rect: number[]; origin: number[]; clicked?: boolean } | null = null;
  private at: { view: number[]; rect: number[]; origin: number[] } | null = null;
  private framed = false;
  /** Shows what comes next, or what is about to be sent, for `ms`. Only for the eyes: when it cannot be done nothing is lost. */
  async point(refs: string | string[] | null, kind: Mark | "review" = "click", ms = 0) {
    if (!this.tab || !this.shown && refs !== null) return;
    this.at = this.last = null;
    if (typeof refs === "string" && this.hand && this.can("draw")) {
      if (this.framed) await this.call("point", { tab: this.tab, ref: null }, 5000).catch(() => undefined);
      this.framed = false;
      const p = await this.call<{ status: string; rect?: { x: number; y: number; width: number; height: number }; view?: { width: number; height: number }; screen?: { x: number; y: number; scale: number }; front?: boolean }>("point", { tab: this.tab, ref: refs, kind, draw: false }, 8000).catch(() => null);
      if (p?.status !== "ok" || !p.rect || !p.view) return;
      const { rect: r, screen: o } = p;
      this.at = this.last = { view: [p.view.width, p.view.height], rect: [r.x, r.y, r.width, r.height], origin: o ? [o.x * o.scale, o.y * o.scale, o.scale] : [0, 0, 0] };
      const drawn = p.front === false ? null : await this.hand({ ...this.where, ...this.at, ms: Math.max(120, Math.min(400, ms || 400)) }).catch(() => null);
      await new Promise(r => setTimeout(r, Math.max(ms, (drawn?.ms ?? 0) + (drawn?.shown ? 80 : 0))));
      if (!drawn?.shown) this.at = null;
      return;
    }
    if (refs === null) await this.hand?.({}).catch(() => undefined);
    this.framed = refs !== null;
    await this.call("point", { tab: this.tab, ...(Array.isArray(refs) ? { refs, kind: "review" } : { ref: refs, ...(refs ? { kind, ms } : {}) }) }, ms + 5000).catch(() => undefined);
  }
  /** It was done there: marked for a moment. `text`: what was typed or chosen, or the file's name. */
  async did(kind: Mark, text = "") {
    if (this.last) this.last.clicked = true;
    if (!this.at || !this.hand) return;
    const act = kind === "fill" || kind === "choose" ? { kind: "type", text } : kind === "upload" ? { kind: "file", text } : { kind: "click" };
    await this.hand({ ...this.where, ...this.at, act }).catch(() => undefined);
  }
  private get where() { return { pid: this.shown?.pid ?? 0, ...(this.shown?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }) }; }
  /** Where something is not as expected: brought into view and framed in red, with what is there and what was expected beside it. */
  async problem(where: { ref: string } | { text: string } | null, say: string[]) {
    if (!this.tab) return;
    this.last = null;
    this.framed = true;
    await this.hand?.({}).catch(() => undefined);
    if (where) await this.call("point", { tab: this.tab, ...where, kind: "different", say: say.map(t => t.slice(0, 120)).slice(0, 3) }, 5000).catch(() => undefined);
    await this.inView("task:problem");
  }
  /** Into view without the focus: a browser would take it, so its window is raised by the helper (`raise`). */
  async inView(by: string) {
    const r = await this.show(by).catch(() => null) as { minimized?: boolean; bounds?: { x: number; y: number; width: number; height: number }; pid?: number; front?: boolean; raised?: boolean } | null;
    // `raised`: Real Browser did it itself; before beta.9 that was `front`.
    if (r?.pid && (r.raised ?? r.front) === false) await this.raise?.({ pid: r.pid, ...(r.bounds ?? this.shown?.bounds ?? { x: 0, y: 0, width: 0, height: 0 }), minimized: r.minimized === true }).catch(() => undefined);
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
