/**
 * What a window shows about its agents, kept true. `control.ts` says what is so; this file has it shown, in the browser's frame
 * (frame.ts) or in the page (badge.ts), and knows for each tab what was read back.
 *
 * - One painting of a window at a time, each with the state of the moment it is sent. What a tab showed is forgotten before a
 *   painting starts, so a call that begins meanwhile waits for the next one: "Agents can help" never comes last while one works.
 * - `confirm` (asked before every command of an agent) is satisfied only by "Agent Controlled", read back, and still valid.
 * - What is shown is valid for VALID_MS and renewed while it is so. When PKM is gone, it runs out by itself.
 */
import { asPkm } from "./acting.js";
import { BADGE_WORLD, badgeSource, type BadgeLook, type BadgeState, type Place } from "./badge.js";
import { control, WORDS, type State } from "./control.js";
import type { Frame, Painted } from "./frame.js";
import { modes } from "./modes.js";
import type { BrowserWindow } from "./window.js";

export const VALID_MS = Number(process.env.PKM_REALBROWSER_VALID_MS) || 30_000;
const RENEW_MS = VALID_MS / 3, MARGIN_MS = VALID_MS / 10, CONFIRM_MS = 3000;
/** How long after an agent's input a press on the badge that would show the tab again is not taken for the user's. */
const INPUT_ECHO_MS = 400;

export interface View { state: State; words: string; title: string; /** Its tab carries the words in the frame. */ group: boolean }
const keyOf = (v: View | null) => v && JSON.stringify([v.state, v.words, v.group]);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
export const who = (actor: string) => actor.replace(/^(mcp|agent|plugin):/, "").replace(/^[^/]*\//, "").replace(/:[0-9a-f-]{6,}$/i, "").slice(0, 80) || "an agent";
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** What a tab of a window shows. Null: nothing, PKM adds nothing to it. */
export function viewOf(window: string, tab: string | null, access: number | null): View {
  const s = control.state(window), recording = s.recording ? " · Recording" : "", M = modes(), title = (first: string, more: string) => `${first}\n${more}\n${M.click}`;
  if (tab && s.hidden.has(tab)) return { state: "hidden", words: WORDS.hidden, title: title(M.blind, M.unseen), group: true };
  if (s.controlled) return { state: "controlled", words: WORDS.controlled + recording, title: title(WORDS.controlled + recording, M.by(s.who.map(who).join(", "))), group: !!tab && s.tabs.has(tab) };
  if (control.isKept(window)) return { state: "none", words: WORDS.none, title: title(M.kept, M.out), group: false };
  return { state: "none", words: WORDS.none, title: title(M.help, `${M.none} ${access ? access === Infinity ? M.task : M.until(clock(access)) : M.ask}`), group: false };
}

interface Shown { key: string | null; title: string; until: number; by: "frame" | "page"; rect: BadgeLook["rect"] }

export class Label {
  frame: Frame | null = null;
  place: Place = { edge: "bottom", at: .5 };
  private shown = new Map<string, Shown>();
  private failed = new Map<string, string>();
  private want = 1;
  private done = 0;
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private relocate = false;
  private redraws: number[] = [];
  private scripts = new Map<string, string>();
  private contexts = new Map<string, number>();
  private inputs = new Map<string, { open: number; last: number }>();
  /** Measured: how often a call had to wait for the label, and how long. */
  readonly stats = { confirmed: 0, waited: 0, ms: 0 };
  private off: () => void;

  constructor(private readonly w: BrowserWindow) { this.off = control.onChange(id => { if (id === w.id) this.changed(); }); }

  /** Windows of other plugins without a screen, and those only opened to read cookies, show nothing. */
  private get mute() { return !!this.w.options.plain || !this.w.labelled; }

  private view(tab: string): View | null {
    const access = this.w.access(), v = viewOf(this.w.id, tab, access);
    // In the page only while agents have access (or drive it): otherwise nothing is added to the user's pages.
    return this.frame && !this.frame.off || access || v.state === "controlled" ? v : null;
  }
  /** Whether new pages have to wait for their badge. */
  get inPages() { return !this.mute && (!this.frame || !!this.frame.off) && (!!this.w.access() || control.state(this.w.id).controlled); }

  /** Something may be different: show it. */
  changed(): Promise<void> {
    if (this.stopped || this.mute) return Promise.resolve();
    this.want++;
    return asPkm(() => this.run());
  }
  /** Tabs came, went or moved, or the user changed a group. Not answered without end: someone else may be at it too. */
  moved() {
    const now = Date.now();
    this.redraws = this.redraws.filter(t => now - t < 10_000);
    this.relocate = true;
    if (this.redraws.length >= 10) return;
    this.redraws.push(now);
    this.shown.clear();
    void this.changed();
  }
  /** A tab shows another page now: what is in the page is not known. */
  navigated(tab: string) {
    this.contexts.delete(tab);
    if (!this.scripts.has(tab)) return;
    this.shown.delete(tab);
    void this.changed();
  }
  gone(tab: string) { this.shown.delete(tab); this.contexts.delete(tab); this.scripts.delete(tab); this.failed.delete(tab); this.inputs.delete(tab); }
  stop() { this.stopped = true; this.off(); if (this.timer) clearTimeout(this.timer); }

  private run(): Promise<void> {
    return this.running ??= (async () => {
      // Let everything that changes now be one painting.
      await null;
      try { while (this.done !== this.want && !this.stopped) { const n = this.want; await this.paint().catch(() => undefined); this.done = n; } }
      finally { this.running = null; this.plan(); }
    })();
  }
  /** The next moment something has to be done: a renewal, or the state changes by itself. */
  private plan() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped) return;
    const s = control.state(this.w.id), access = this.w.access(), now = Date.now();
    const at = Math.min(s.until ?? Infinity, access ?? Infinity, [...this.shown.values()].some(x => x.until !== Infinity) ? now + RENEW_MS : Infinity);
    if (at === Infinity) return;
    this.timer = setTimeout(() => { if (access && !this.w.access()) this.w.onAccessOver?.(); for (const [tab, x] of this.shown) if (x.until !== Infinity) this.shown.delete(tab); void this.changed(); }, Math.max(20, Math.min(at - now + 5, 2 ** 31 - 1)));
    this.timer.unref?.();
  }

  private async paint() {
    // What is said below is true for a time from now, not from before the browser was ready for it.
    await this.frame?.ready;
    const { w } = this, views = new Map([...w.tabs].filter(([, t]) => t.sessionId).map(([tab]) => [tab, this.view(tab)]));
    const stale = [...views].filter(([tab, v]) => { const x = this.shown.get(tab); return !x || x.key !== keyOf(v) || x.title !== (v?.title ?? "") || x.until < Date.now() + MARGIN_MS; }).map(([tab]) => tab);
    if (!stale.length) return;
    for (const tab of stale) this.shown.delete(tab);
    const until = Date.now() + VALID_MS, note = (tab: string, by: Shown["by"], p: Painted, rect: Shown["rect"] = null) => {
      const v = views.get(tab)!;
      if (p.ok) { this.failed.delete(tab); this.shown.set(tab, { key: keyOf(v), title: v?.title ?? "", until: v && v.state !== "none" ? until : Infinity, by, rect }); } else this.failed.set(tab, p.why ?? "it could not be read back");
    };
    let rest = stale;
    if (this.frame && !this.frame.off) {
      const all = viewOf(w.id, null, w.access()), some = [...views.values()].some(v => v && v.state !== "none"), fresh = this.relocate;
      this.relocate = false;
      const r = await this.frame.show(new Map([...views].map(([tab, v]) => [tab, v ?? all])), { state: all.state, title: all.title }, some ? until : null, stale, fresh);
      for (const [tab, p] of r) note(tab, "frame", p);
      rest = stale.filter(tab => !r.has(tab));
      if (this.frame.off) { void w.labelMoved(); for (const tab of rest) views.set(tab, this.view(tab)); }
      // A page without a place in the frame: only while agents have to do with it.
      else for (const tab of rest) if (!w.access() && views.get(tab)?.state !== "controlled") views.set(tab, null);
    }
    if (rest.some(tab => views.get(tab))) w.hold("Page", "badge");
    await Promise.all(rest.map(async tab => { const r = await this.inPage(tab, views.get(tab)!, until); if (r) note(tab, "page", r, r.rect); }));
    if (!this.scripts.size) w.release("Page", "badge");
  }

  private stateOf(v: View | null, until: number): BadgeState | null {
    return v && { state: v.state, words: v.words, title: v.title.split("\n").slice(0, -1).join("\n"), until: v.state === "none" ? null : until, none: WORDS.none, place: this.place };
  }
  private async inPage(tab: string, v: View | null, until: number): Promise<BadgeLook | null> {
    await this.adding.get(tab);
    const { w } = this, session = w.tabs.get(tab)?.sessionId, old = this.scripts.get(tab), state = this.stateOf(v, until);
    if (!session) return null;
    const send = <T = any>(method: string, params: Record<string, unknown> = {}) => w.cdp.send<T>(method, params, session, CONFIRM_MS);
    try {
      if (!state) {
        if (old) { this.scripts.delete(tab); await Promise.all([send("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }).catch(() => undefined), this.inWorld(tab, session, badgeSource(null)).catch(() => undefined)]); }
        return { ok: true, words: "", rect: null };
      }
      const source = badgeSource(state), added = this.addScript(tab, session, source, old);
      const [look] = await Promise.all([this.inWorld<BadgeLook | null>(tab, session, source), added]);
      return look?.ok && look.words !== v!.words ? { ...look, ok: false, why: "it says something else" } : look ?? { ok: false, why: "the page has no place for it", words: "", rect: null };
    } catch (error) { return { ok: false, why: (error as Error).message, words: "", rect: null }; }
  }
  private async addScript(tab: string, session: string, source: string, old?: string) {
    // The new one first: a page that loads in between has one of the two, the later one wins.
    const { identifier } = await this.w.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source, worldName: BADGE_WORLD }, session, CONFIRM_MS);
    this.scripts.set(tab, identifier);
    if (old) await this.w.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: old }, session, CONFIRM_MS).catch(() => undefined);
  }
  private async inWorld<T>(tab: string, session: string, expression: string): Promise<T> {
    for (let n = 0; ; n++) {
      let contextId = this.contexts.get(tab);
      if (contextId === undefined) {
        contextId = (await this.w.cdp.send("Page.createIsolatedWorld", { frameId: tab, worldName: BADGE_WORLD }, session, CONFIRM_MS)).executionContextId as number;
        // Only for the world as it is now: with Runtime off, the next document's does not get it by itself.
        await this.w.cdp.send("Runtime.addBinding", { name: "pkmEye", executionContextId: contextId }, session, CONFIRM_MS);
        this.contexts.set(tab, contextId);
      }
      try {
        const r = await this.w.cdp.send("Runtime.evaluate", { contextId, expression, returnByValue: true }, session, CONFIRM_MS);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] ?? "the badge failed");
        return r.result?.value as T;
      } catch (error) {
        this.contexts.delete(tab);
        if (n || !/context/i.test((error as Error).message)) throw error;
      }
    }
  }
  /** A page just came: its badge is on the way before its first script runs. */
  first(tab: string, session: string): Promise<unknown> {
    const adding = this.firstScript(tab, session);
    this.adding.set(tab, adding);
    return adding.finally(() => this.adding.delete(tab));
  }
  private adding = new Map<string, Promise<unknown>>();
  private firstScript(tab: string, session: string): Promise<unknown> {
    if (!this.inPages) return Promise.resolve();
    const state = this.stateOf(this.view(tab), Date.now() + VALID_MS);
    return state ? asPkm(() => this.addScript(tab, session, badgeSource(state), this.scripts.get(tab))).catch(() => undefined) : Promise.resolve();
  }

  /** Null when `tab` shows "Agent Controlled" for sure. Else wait: it is shown and read back, or this fails and nothing is done. */
  confirm(tab: string | null): Promise<void> | null {
    // Hidden by the user, or no tab at all: there is nothing to show it on, and nothing is done to a page.
    if (this.mute || tab === null || control.isHidden(this.w.id, tab)) return null;
    if (this.sure(tab)) { this.stats.confirmed++; return null; }
    return asPkm(() => this.waitFor(tab));
  }
  private sure(tab: string) {
    const x = this.shown.get(tab), v = this.view(tab);
    return !!x && v?.state === "controlled" && x.key === keyOf(v) && x.until > Date.now() + MARGIN_MS;
  }
  private async waitFor(tab: string) {
    await this.frame?.ready;
    const start = performance.now();
    for (let n = 0; ; n++) {
      this.want++;
      await this.run();
      if (this.sure(tab)) break;
      if (!this.w.alive) throw new Error("the window was closed");
      if (control.isHidden(this.w.id, tab) || !control.state(this.w.id).controlled) return; // The gate says what happened.
      if (performance.now() - start > CONFIRM_MS) throw Object.assign(new Error(`PKM could not show "${WORDS.controlled}" for this tab (${this.failed.get(tab) ?? "no answer"}), so nothing was done; try again, or use another tab`), { code: "LABEL_NOT_SHOWN" });
      await wait(Math.min(250, 30 * (n + 1)));
    }
    this.stats.waited++;
    this.stats.ms += performance.now() - start;
  }

  /** An agent's mouse goes to `tab`: never onto the badge. */
  agentInput(tab: string, method: string, params: Record<string, unknown>) {
    const r = this.shown.get(tab)?.rect, x = Number(params.x), y = Number(params.y);
    if (r && /Mouse|Drag|Touch|Pinch|Scroll/.test(method) && params.type !== "mouseMoved" && x > r[0] - 4 && x < r[0] + r[2] + 4 && y > r[1] - 4 && y < r[1] + r[3] + 4)
      throw Object.assign(new Error("PKM's own label is at that point; scroll the page or use a ref"), { code: "LABEL_THERE" });
    const i = this.inputs.get(tab) ?? { open: 0, last: 0 };
    i.open++;
    this.inputs.set(tab, i);
  }
  agentInputDone(tab: string) { const i = this.inputs.get(tab); if (i) { i.open--; i.last = Date.now(); } }

  /** What the badge in a page says: pressed, or moved. */
  said(tab: string, payload: string) {
    let m: any;
    try { m = JSON.parse(payload); } catch { return; }
    if (m.place && ["bottom", "top", "left", "right"].includes(m.place.edge) && m.place.at >= 0 && m.place.at <= 1) {
      this.place = { edge: m.place.edge, at: Number(m.place.at) };
      this.w.onPlace?.(this.place);
      this.shown.clear();
      void this.changed();
      return;
    }
    // Hiding is always taken. Showing again only when no agent's input can have done it.
    const i = this.inputs.get(tab);
    if (m.want === "hide") this.w.onEye?.(tab, "hide");
    else if (m.want === "show" && !(i && (i.open > 0 || Date.now() - i.last < INPUT_ECHO_MS))) this.w.onEye?.(tab, "show");
  }

  /** For the Browser view: where it is shown, and why not in the frame. */
  where() { return this.mute ? null : this.frame && !this.frame.off ? { in: "frame" as const } : { in: "page" as const, why: this.frame?.off ?? null }; }
}
