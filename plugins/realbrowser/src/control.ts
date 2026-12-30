/**
 * Who drives a window, and which tabs the user hides from agents: the one place that knows. Everything that shows it
 * (the browser's frame, the badge in a page, the tab list, the Browser view) asks here, and everything an agent sends to a
 * browser passes `acting.ts`, which asks here first. Pure: no browser, no timers.
 *
 * - A lease is one call of an agent. It counts from the first thing it sends to the browser (`touch`) until it ends, and for
 *   `shownMs` after that: an agent thinks between its calls.
 * - A job is something longer (Desktop Control on this window): it counts until it is detached or no longer renewed.
 * - A recording counts until it stops.
 * - Everything says by what it is allowed (`by`): the user's grant here, a permission of PKM's, a job, or being a plugin's own.
 *   When that ends, what it allowed ends, and nothing else.
 * - Hiding a tab, or taking the access back, ends the calls it concerns at once: they send nothing more and get nothing.
 */
export const AGENT_SHOWN_MS = Number(process.env.PKM_REALBROWSER_SHOWN_MS) || 60_000;
export const MAX_JOB_MS = 120_000;

export type State = "controlled" | "none" | "hidden";
export const WORDS: Record<State, string> = { controlled: "Agent Controlled", none: "Agents can help", hidden: "Agent Blind" };

const fail = (message: string, code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { code }, extra);
export const tabHidden = () => fail("the user hides this tab; do not ask or work around it; use another tab or wait", "TAB_HIDDEN");
export const userRecords = () => fail("the user records his own steps in this window now; nobody else works in it until he stops; do not ask, use another browser or wait", "USER_RECORDS");
export const accessEnded = () => fail("the user ended the access to this window", "ACCESS_ENDED");

export type By = "grant" | "plugin" | "rule" | `search:${string}` | `list:${string}` | `permission:${string}` | `job:${string}`;
/** By what a call may use the window, and whether that still holds. */
export interface Permit { by: By; holds(): boolean }
const GRANT: Permit = { by: "grant", holds: () => true };

export interface Agent { actor: string; op: string; at: number; busy: boolean }

export class Lease {
  /** Tabs it was used on. */
  readonly tabs = new Set<string>();
  touched = false;
  private error: Error | null = null;
  private reject!: (e: Error) => void;
  /** Rejects when the call must stop. */
  readonly ended = new Promise<never>((_, reject) => { this.reject = reject; });
  constructor(private readonly control: Control, readonly window: string, readonly tab: string | null, readonly actor: string, readonly op: string, readonly since: number, readonly permit: Permit) {
    this.ended.catch(() => undefined);
  }
  /** From now on this call drives `tab` (null: the window). Before anything is sent. */
  touch(tab: string | null) {
    this.check();
    const news = !this.touched || (tab !== null && !this.tabs.has(tab));
    this.touched = true;
    if (tab) this.tabs.add(tab);
    if (news) this.control.changed(this.window);
  }
  check() { if (!this.error && !this.permit.holds()) this.stop(accessEnded()); if (this.error) throw this.error; }
  concerns(tab: string) { return this.tab === tab || this.tabs.has(tab) || this.tab === null; }
  /** Not for `Lease.end`: the call is stopped. */
  stop(error: Error) { this.error ??= error; this.reject(this.error); }
  end() { this.control.end(this); }
}

/** `plugin`: which holds it. `actor`: for whom, the agent whose task it is. */
export interface Job { plugin: string; actor: string; until: number; tab: string | null; by: By }
interface Entry {
  leases: Set<Lease>;
  last: Map<string, { actor: string; op: string; at: number; by: By }>;
  lastAny: { actor: string; at: number; by: By } | null;
  jobs: Map<string, Job>;
  recordings: Map<string, { actor: string; tab: string; by: By }>;
  hidden: Set<string>;
}

export interface WindowState {
  controlled: boolean; recording: boolean;
  /** Who: agents and jobs, each once. */
  who: string[];
  /** Tabs driven now or a moment ago. */
  tabs: Map<string, Agent>;
  hidden: ReadonlySet<string>;
  /** When this changes by itself, if nothing happens. */
  until: number | null;
}

export class Control {
  private entries = new Map<string, Entry>();
  private listeners = new Set<(window: string) => void>();
  constructor(private readonly now: () => number = Date.now, private readonly shownMs = AGENT_SHOWN_MS) {}

  onChange(fn: (window: string) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed(window: string) { for (const fn of this.listeners) fn(window); }
  private entry(window: string): Entry {
    let e = this.entries.get(window);
    if (!e) { e = { leases: new Set(), last: new Map(), lastAny: null, jobs: new Map(), recordings: new Map(), hidden: new Set() }; this.entries.set(window, e); }
    return e;
  }

  /** A call of an agent begins. It counts once it touches the window. */
  lease(window: string, tab: string | null, actor: string, op: string, permit: Permit = GRANT): Lease {
    const lease = new Lease(this, window, tab, actor, op, this.now(), permit);
    this.entry(window).leases.add(lease);
    return lease;
  }
  end(lease: Lease) {
    const e = this.entries.get(lease.window);
    if (!e?.leases.delete(lease)) return;
    // One that was stopped leaves nothing behind: the user ended it.
    if (lease.touched) {
      const at = this.now(), { actor, op, permit: { by } } = lease;
      e.lastAny = { actor, at, by };
      for (const tab of lease.tabs) if (!e.hidden.has(tab)) e.last.set(tab, { actor, op, at, by });
      this.changed(lease.window);
    }
  }

  /** Something longer holds the window, for `ms` unless attached again. */
  attach(window: string, job: string, p: { plugin: string; actor?: string; ms: number; tab?: string | null; by?: By }) {
    if (!job || job.length > 100) throw fail("job must be a short name", "INVALID_ARGUMENT");
    const jobs = this.entry(window).jobs, key = `${p.plugin} ${job}`, before = jobs.get(key);
    const until = this.now() + Math.min(MAX_JOB_MS, Math.max(1000, Number(p.ms) || 0));
    jobs.set(key, { plugin: p.plugin, actor: p.actor ?? before?.actor ?? p.plugin, until, tab: p.tab === undefined ? before?.tab ?? null : p.tab, by: p.by ?? `job:${job}` });
    this.changed(window);
    return until;
  }
  job(window: string, job: string, plugin: string): Job | null { const j = this.entries.get(window)?.jobs.get(`${plugin} ${job}`); return j && j.until > this.now() ? j : null; }
  detach(window: string, job: string, plugin: string) {
    const gone = !!this.entries.get(window)?.jobs.delete(`${plugin} ${job}`);
    if (gone) this.changed(window);
    return gone;
  }
  record(window: string, id: string, actor: string, tab: string, by: By = "grant") { this.entry(window).recordings.set(id, { actor, tab, by }); this.changed(window); }
  recorded(window: string, id: string) {
    const e = this.entries.get(window), r = e?.recordings.get(id);
    if (!e || !r) return;
    e.recordings.delete(id);
    e.lastAny = { actor: r.actor, at: this.now(), by: r.by };
    if (!e.hidden.has(r.tab)) e.last.set(r.tab, { actor: r.actor, op: "audio_capture", at: this.now(), by: r.by });
    this.changed(window);
  }

  /** What `by` allowed is over: its calls stop, and it drives the window no more. */
  release(window: string, by: By) {
    const e = this.entries.get(window);
    if (!e) return;
    let any = false;
    const drop = <K, V extends { by: By }>(m: Map<K, V>) => { for (const [k, v] of m) if (v.by === by) { m.delete(k); any = true; } };
    for (const lease of e.leases) if (lease.permit.by === by) { lease.stop(accessEnded()); e.leases.delete(lease); any = true; }
    drop(e.last); drop(e.jobs); drop(e.recordings);
    if (e.lastAny?.by === by) { e.lastAny = null; any = true; }
    if (any) this.changed(window);
  }
  /** By what the window is, or was a moment ago, used. */
  usedBy(window: string): By[] {
    const e = this.entries.get(window);
    return e ? [...new Set([...[...e.leases].map(l => l.permit.by), ...[...e.last.values(), ...e.jobs.values(), ...e.recordings.values()].map(x => x.by), ...(e.lastAny ? [e.lastAny.by] : [])])] : [];
  }

  /** Only for the user (and to be on the safe side when it is not known): calls on this tab stop at once. */
  hide(window: string, tab: string, on: boolean): boolean {
    const e = this.entry(window);
    if (e.hidden.has(tab) === on) return false;
    if (on) {
      e.hidden.add(tab);
      e.last.delete(tab);
      for (const lease of e.leases) if (lease.concerns(tab)) { lease.stop(tabHidden()); e.leases.delete(lease); }
      for (const [id, r] of e.recordings) if (r.tab === tab) e.recordings.delete(id);
      for (const [id, j] of e.jobs) if (j.tab === tab) e.jobs.delete(id);
      if (!e.leases.size && !e.last.size) e.lastAny = null;
    } else e.hidden.delete(tab);
    this.changed(window);
    return true;
  }
  /** The user records what he does in this window: it is his alone meanwhile. Only the plugin calls this, for the user. */
  keep(window: string, on: boolean) {
    if (!on) { this.kept.delete(window); this.changed(window); return; }
    this.kept.add(window);
    const e = this.entries.get(window);
    for (const lease of e?.leases ?? []) { lease.stop(userRecords()); e!.leases.delete(lease); }
    // Nor does it look as if somebody still worked there.
    if (e) { e.last.clear(); e.lastAny = null; }
    this.changed(window);
  }
  isKept(window: string) { return this.kept.has(window); }
  private readonly kept = new Set<string>();
  isHidden(window: string, tab: string) { return !!this.entries.get(window)?.hidden.has(tab); }
  hiddenTabs(window: string): string[] { return [...this.entries.get(window)?.hidden ?? []]; }

  /** The tab, or the window, is gone. */
  forget(window: string, tab?: string) {
    if (tab === undefined) { this.kept.delete(window); for (const l of this.entries.get(window)?.leases ?? []) l.stop(fail("the window was closed", "NO_WINDOW")); this.entries.delete(window); return; }
    const e = this.entries.get(window);
    e?.hidden.delete(tab);
    e?.last.delete(tab);
  }

  /** Something runs there now, an agent's call, a job or a recording. */
  working(window: string): boolean { const e = this.entries.get(window), now = this.now(); return !!e && (this.busy(window).length > 0 || e.recordings.size > 0 || [...e.jobs.values()].some(j => j.until > now)); }
  /** Calls running now that reached the window. */
  busy(window: string): Lease[] { return [...this.entries.get(window)?.leases ?? []].filter(l => l.touched); }

  state(window: string): WindowState {
    const e = this.entries.get(window), now = this.now(), tabs = new Map<string, Agent>(), who = new Set<string>();
    if (!e) return { controlled: false, recording: false, who: [], tabs, hidden: new Set(), until: null };
    let until = Infinity;
    const recent = (at: number) => { const end = at + this.shownMs; if (end <= now) return false; until = Math.min(until, end); return true; };
    if (e.lastAny && recent(e.lastAny.at)) who.add(e.lastAny.actor); else e.lastAny = null;
    for (const [tab, a] of e.last) if (recent(a.at)) { tabs.set(tab, { actor: a.actor, op: a.op, at: a.at, busy: false }); who.add(a.actor); } else e.last.delete(tab);
    for (const [id, j] of e.jobs) {
      if (j.until <= now) { e.jobs.delete(id); continue; }
      until = Math.min(until, j.until);
      who.add(j.actor);
      if (j.tab && !e.hidden.has(j.tab)) tabs.set(j.tab, { actor: j.actor, op: "job", at: now, busy: true });
    }
    for (const r of e.recordings.values()) { who.add(r.actor); tabs.set(r.tab, { actor: r.actor, op: "audio_capture", at: now, busy: true }); }
    for (const l of e.leases) if (l.touched) { who.add(l.actor); for (const tab of l.tabs) if (!e.hidden.has(tab)) tabs.set(tab, { actor: l.actor, op: l.op, at: l.since, busy: true }); }
    return { controlled: who.size > 0, recording: e.recordings.size > 0, who: [...who], tabs, hidden: e.hidden, until: until === Infinity ? null : until };
  }
}

/** Of this plugin. */
export const control = new Control();
