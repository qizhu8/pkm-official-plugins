/**
 * A list of pages, read to its end: a few hundred addresses, each opened once, behind, and closed again. No page stops the others. One that wants to know
 * whether a person is there, or asks for a sign-in, is put aside for the user, and with a check so are the other addresses of the same host, unopened: once he
 * has done it there, they go on. PKM never does a check itself, does not load such a page again and does not hide what it is (README, "What PKM does not do").
 *
 * So that few checks come up at all: always the same browser with its own cookies, one page of a site at a time, an even pace, robots.txt, and a site that
 * refuses three times or asks for a pause is left alone.
 *
 * Kept in the browser's own folder, readable by this user only, deleted with the browser: list.json (addresses and results) and one file per page read.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Reading } from "./search.js";
import { EVERYTHING, NOTHING, robotsOf, type Robots } from "./robots.js";
import { siteOf } from "./sites.js";
import type { BrowserWindow } from "./window.js";

export type State = "waiting" | "reading" | "read" | "yours" | "refused" | "failed" | "skipped";
export const STATES: State[] = ["read", "yours", "refused", "failed", "skipped", "reading", "waiting"];
/** Why it is so: words for these are in the view. `http`, `net`: with `detail`. */
export type Why = "check" | "login" | "consent" | "robots" | "blocked" | "refused-before" | "pause" | "http" | "net" | "file" | "local" | "other";
export interface Item { url: string; state: State; why?: Why; detail?: string; /** Not opened: another page of the same host waits for him. */ behind?: true; cookies?: "answered" | "asked"; /** A check that let the browser in by itself. */ passed?: true; guard?: string; title?: string; finalUrl?: string; chars?: number; at?: number; ms?: number; tries?: number }
/** Why it rests: he said so, agents were stopped, the browser was closed or is his by hand, PKM ended, no way to the internet, or its own words. */
export interface List { id: string; name: string; identity: string; actor: string; createdAt: number; endedAt?: number; state: "running" | "paused" | "done"; why?: "you" | "agent" | "stopped" | "closed" | "hand" | "restart" | "offline" | "proxy" | "error"; detail?: string; max: number; /** He was told once that it is done. */ told?: true; items: Item[] }

export interface ListHost {
  /** The browser's own folder. */
  folder(identity: string): string;
  identities(): string[];
  window(l: List): Promise<BrowserWindow>;
  running(identity: string): BrowserWindow | null;
  read(w: BrowserWindow, url: string, how: Reading): Promise<any>;
  /** Addresses of this computer and its network, when they are not to be read. */
  local(l: List, host: string, address?: string): boolean;
  here(w: BrowserWindow, tab: string, max: number): Promise<{ stop: { kind: string } | null; url: string; page?: any }>;
  show(w: BrowserWindow, url: string): Promise<string>;
  go(w: BrowserWindow, tab: string, url: string): Promise<void>;
  close(w: BrowserWindow, tab: string): Promise<void>;
  /** PKM works in this window (its frame says so); null: no more. */
  works(w: BrowserWindow, l: List, on: boolean): void;
  changed(): void;
  ended(l: List): void;
  log(words: string): void;
}

export const MOST = 2000;
const AT_ONCE = 3, STEP_MS = 400, CHECK_MS = Number(process.env.PKM_REALBROWSER_LIST_CHECK_MS) || 10_000, GAP_MS = Number(process.env.PKM_REALBROWSER_LIST_GAP_MS) || 3000, LONGEST_DELAY_MS = 60_000, LONGEST_PAUSE_MS = 600_000, BEAT_MS = 20_000, ENDING_MS = 3000;
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const hostOf = (url: string) => { try { return new URL(url).host.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
/** Worth one more try later; everything else is what the site or the address is. */
const PASSING = /ERR_(TIMED_OUT|CONNECTION_(RESET|CLOSED|TIMED_OUT|ABORTED)|NETWORK_CHANGED|EMPTY_RESPONSE|HTTP2_\w+|QUIC_\w+)|^timeout/i;

/** The addresses in what he pasted or in a file: one a line, or anywhere in a table. Each once. */
export function addressesIn(text: string, table = false): { urls: string[]; twice: number; more: number } {
  const urls = new Map<string, string>();
  let twice = 0, more = 0;
  const add = (raw: string) => {
    let u: URL;
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return; }
    u.hash = "";
    if (urls.has(u.href)) twice++; else if (urls.size >= MOST) more++; else urls.set(u.href, u.href);
  };
  for (const line of text.split(/\r\n|\r|\n/)) {
    const quoted: string[] = [], rest = line.replace(/"\s*(https?:\/\/[^"\s]+)\s*"/gi, (_m, u) => { quoted.push(u); return " "; });
    for (const u of quoted) add(u);
    const found = rest.match(table ? /https?:\/\/[^\s"'<>,;|]+/gi : /https?:\/\/[^\s"'<>|]+/gi) ?? [];
    for (const u of found) add(table ? u : u.replace(/[.,;:)\]]+$/, ""));
    if (!found.length && !quoted.length) for (const cell of table ? rest.split(/[,;\t|]/) : [rest]) { const c = cell.trim(); if (/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i.test(c)) { add(c); break; } }
  }
  return { urls: [...urls.values()], twice, more };
}

interface Host { nextAt: number; gap: number; robots?: Robots; refusals: number }
interface Run { stop: AbortController; reading: Map<Item, Promise<void>>; hosts: Map<string, Host>; w: BrowserWindow | null; wake: () => void; ended: Promise<void>; over?: true }
interface Visit { list: string; n: number; w: BrowserWindow; tab: string; clear: number; back: boolean }

export class PageLists {
  private readonly lists = new Map<string, List>();
  private readonly runs = new Map<string, Run>();
  private readonly visits = new Map<string, Visit>();
  private readonly dirty = new Map<string, NodeJS.Timeout>();
  private timer: NodeJS.Timeout | null = null;
  private looking = false;
  constructor(private readonly host: ListHost) {}

  // ---- kept ----
  private folder(l: { identity: string; id: string }) { return path.join(this.host.folder(l.identity), "lists", l.id); }
  load() {
    this.lists.clear();
    for (const identity of this.host.identities()) {
      let ids: string[] = []; try { ids = fs.readdirSync(path.join(this.host.folder(identity), "lists")); } catch { continue; }
      for (const id of ids) try {
        const l = JSON.parse(fs.readFileSync(path.join(this.folder({ identity, id }), "list.json"), "utf8")) as List;
        if (l.state === "running") { l.state = "paused"; l.why = "restart"; }
        for (const x of l.items) if (x.state === "reading") x.state = "waiting";
        this.lists.set(id, l);
      } catch { /* not one, or half deleted */ }
    }
  }
  private write(l: List) {
    clearTimeout(this.dirty.get(l.id)); this.dirty.delete(l.id);
    if (!this.lists.has(l.id)) return;
    const dir = this.folder(l), file = path.join(dir, "list.json"), tmp = `${file}.tmp`;
    try { fs.mkdirSync(path.join(dir, "pages"), { recursive: true, mode: 0o700 }); fs.writeFileSync(tmp, JSON.stringify(l), { mode: 0o600 }); fs.renameSync(tmp, file); } catch (error) { this.host.log(`a list could not be kept: ${(error as Error).message}`); }
  }
  private touch(l: List, now = false) {
    if (now) this.write(l); else if (!this.dirty.has(l.id)) { const t = setTimeout(() => this.write(l), 1000); t.unref?.(); this.dirty.set(l.id, t); }
    this.host.changed();
  }
  get(id: string): List { const l = this.lists.get(String(id)); if (!l) throw fail("NOT_FOUND", "there is no such list"); return l; }
  of(identity?: string): List[] { return [...this.lists.values()].filter(l => !identity || l.identity === identity).sort((a, b) => b.createdAt - a.createdAt); }
  /** Those that read now. */
  working(): List[] { return [...this.runs.keys()].map(id => this.lists.get(id)!).filter(Boolean); }
  forget(identity: string) { for (const l of this.of(identity)) { void this.pause(l.id, "closed"); this.lists.delete(l.id); } }
  async remove(id: string) { const l = this.get(id); await this.pause(id, "you"); this.lists.delete(id); clearTimeout(this.dirty.get(id)); this.dirty.delete(id); fs.rmSync(this.folder(l), { recursive: true, force: true }); this.host.changed(); }
  text(l: List, n: number): any { try { return JSON.parse(fs.readFileSync(path.join(this.folder(l), "pages", `${n}.json`), "utf8")); } catch { return null; } }

  // ---- begin, rest, go on ----
  create(p: { name: string; identity: string; actor: string; urls: string[]; max: number }): List {
    const l: List = { id: randomUUID().slice(0, 13), name: p.name, identity: p.identity, actor: p.actor, createdAt: Date.now(), state: "paused", max: p.max, items: p.urls.map(url => ({ url, state: "waiting" })) };
    this.lists.set(l.id, l);
    this.touch(l, true);
    return l;
  }
  start(id: string) {
    const l = this.get(id), was = this.runs.get(id);
    if (was && !was.stop.signal.aborted && !was.over) { was.wake(); return l; }
    if (!l.items.some(x => x.state === "waiting")) return l;
    delete l.why; delete l.detail; delete l.endedAt;
    l.state = "running";
    const run: Run = { stop: new AbortController(), reading: new Map(), hosts: new Map(), w: null, wake: () => undefined, ended: Promise.resolve() };
    run.ended = (was?.ended ?? Promise.resolve()).then(() => this.work(l, run)).catch(async error => { await this.ending(run); this.rest(l, "error", String((error as Error).message).slice(0, 300)); }).finally(() => {
      if (this.runs.get(id) === run) this.runs.delete(id);
      if (run.w) this.host.works(run.w, l, false);
      for (const x of l.items) if (x.state === "reading") x.state = "waiting";
      this.touch(l, true);
    });
    this.runs.set(id, run);
    this.touch(l, true);
    return l;
  }
  private rest(l: List, why: NonNullable<List["why"]>, detail?: string) { if (l.state !== "running") return; l.state = "paused"; l.why = why; if (detail) l.detail = detail; }
  /** The window is gone and nobody asked for that here. When PKM itself ends, its browser can end first: only when PKM is still there after a moment was it the window. Until then the list counts as working, also in its file. */
  private async ending(run: Run) {
    const { signal } = run.stop;
    if (!signal.aborted) await new Promise<void>(r => { const t = setTimeout(r, ENDING_MS); signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });
  }
  /** At once: what is just being read is read again when it goes on. */
  async pause(id: string, why: NonNullable<List["why"]>) {
    const l = this.lists.get(id), run = this.runs.get(id);
    if (!l) return;
    this.rest(l, why);
    if (run) { run.stop.abort(); run.wake(); await run.ended; }
    this.touch(l, true);
  }
  async pauseAll(identity: string | null, why: NonNullable<List["why"]>) { await Promise.all(this.working().filter(l => !identity || l.identity === identity).map(l => this.pause(l.id, why))); }
  shutdown() { if (this.timer) clearInterval(this.timer); this.timer = null; for (const [id, run] of this.runs) { const l = this.lists.get(id)!; this.rest(l, "restart"); run.stop.abort(); run.wake(); for (const x of l.items) if (x.state === "reading") x.state = "waiting"; this.write(l); } for (const id of [...this.dirty.keys()]) this.write(this.lists.get(id)!); }

  private async work(l: List, run: Run) {
    if (run.stop.signal.aborted) return;
    const w = run.w = await this.host.window(l);
    this.host.works(w, l, true);
    const beat = setInterval(() => this.host.works(w, l, true), BEAT_MS);
    beat.unref?.();
    let last = 0;
    try {
      while (!run.stop.signal.aborted) {
        if (!w.alive) { await this.ending(run); this.rest(l, "closed"); break; }
        const now = Date.now(), busy = new Set([...run.reading.keys()].map(x => siteOf(x.url))), left = l.items.filter(x => x.state === "waiting");
        if (!left.length && !run.reading.size) { run.over = true; break; }
        const next = run.reading.size < AT_ONCE && now - last >= STEP_MS ? left.find(x => !busy.has(siteOf(x.url)) && (run.hosts.get(siteOf(x.url)!)?.nextAt ?? 0) <= now) : undefined;
        if (next) { last = now; next.state = "reading"; run.reading.set(next, this.one(l, run, w, next).finally(() => { run.reading.delete(next); run.wake(); })); this.touch(l); continue; }
        await Promise.race([wait(200), new Promise<void>(r => { run.wake = r; })]);
      }
      await Promise.allSettled(run.reading.values());
    } finally { clearInterval(beat); run.over = true; }
    if (l.state === "running" && !run.stop.signal.aborted) { l.state = "done"; l.endedAt = Date.now(); this.touch(l, true); if (!l.told) { l.told = true; this.host.ended(l); } }
  }

  private async one(l: List, run: Run, w: BrowserWindow, x: Item) {
    const site = siteOf(x.url)!, at = run.hosts.get(site) ?? { nextAt: 0, gap: GAP_MS, refusals: 0 } as Host, begun = Date.now(), saw = { status: 0, headers: {} as Record<string, string> }, host = hostOf(x.url);
    run.hosts.set(site, at);
    const set = (state: State, why?: Why, detail?: string) => { x.state = state; if (why) x.why = why; if (detail) x.detail = detail.slice(0, 200); };
    delete x.why; delete x.detail; delete x.behind;
    try {
      if (this.host.local(l, new URL(x.url).hostname)) { set("refused", "local"); return; }
      const r = await this.host.read(w, x.url, { max: l.max, local: (h, a) => this.host.local(l, h, a), checkMs: CHECK_MS, signal: run.stop.signal, saw, before: async (send, tab) => {
        const robots = await this.robots(run, x.url, send, tab);
        if (robots.delay) at.gap = Math.max(GAP_MS, Math.min(LONGEST_DELAY_MS, robots.delay * 1000));
        return robots.allows(x.url) ? null : { status: "robots" };
      } });
      if (r.guard) x.guard = r.guard;
      if (r.cookies) x.cookies = r.cookies.answered && r.cookies.closed ? "answered" : "asked";
      if (r.passed) x.passed = true;
      if (r.finalUrl) x.finalUrl = r.finalUrl;
      if (r.title) x.title = String(r.title).slice(0, 200);
      const pause = Number(saw.headers["retry-after"] ?? saw.headers["Retry-After"]) * 1000 || 60_000;
      if (r.status === "robots") set("refused", "robots");
      else if (r.status === "check") { set("yours", "check"); for (const y of l.items) if (y.state === "waiting" && hostOf(y.url) === host) { y.state = "yours"; y.why = "check"; y.behind = true; if (x.guard) y.guard = x.guard; } }
      else if (saw.status === 429 || saw.status === 503 && (saw.headers["retry-after"] ?? saw.headers["Retry-After"])) {
        if (x.tries || pause > LONGEST_PAUSE_MS) { set("refused", "pause"); this.leave(l, host, "pause"); } else { x.tries = 1; set("waiting"); at.nextAt = Date.now() + pause; }
      } else if (r.status === "blocked" || [401, 403, 451].includes(saw.status)) { set("refused", r.status === "blocked" && saw.status < 400 ? "blocked" : "http", r.status === "blocked" && saw.status < 400 ? undefined : String(saw.status)); if (++at.refusals >= 3) this.leave(l, host, "refused-before"); }
      else if (r.status === "login" || r.status === "consent") set("yours", r.status);
      else if (r.status === "ok") { at.refusals = 0; this.keep(l, x, r); set("read"); }
      else {
        const e = String(r.error ?? "");
        if (!w.alive || run.stop.signal.aborted) set("waiting");
        else if (/ERR_INTERNET_DISCONNECTED/.test(e)) { set("waiting"); this.rest(l, "offline"); run.stop.abort(); }
        else if (/ERR_(PROXY|TUNNEL)/.test(e)) { set("waiting"); this.rest(l, "proxy"); run.stop.abort(); }
        else if (PASSING.test(e) && !x.tries) { x.tries = 1; set("waiting"); at.nextAt = Date.now() + Math.max(at.gap, GAP_MS * 5); }
        else if (/is a file/.test(e)) set("failed", "file");
        else if (/leads to this computer/.test(e)) set("refused", "local");
        else if (saw.status >= 400) set("failed", "http", String(saw.status));
        else set("failed", /^net::/.test(e) ? "net" : "other", e.replace(/^net::ERR_/, ""));
      }
    } catch (error) {
      if (run.stop.signal.aborted) set("waiting");
      else if (!w.alive) set("waiting");
      else set("failed", "other", String((error as Error).message));
    } finally {
      if (x.state !== "waiting") { x.at = Date.now(); x.ms = Date.now() - begun; }
      at.nextAt = Math.max(at.nextAt, Date.now() + at.gap);
      this.touch(l);
    }
  }
  /** The other pages of a host that does not want us, unopened. */
  private leave(l: List, host: string, why: Why) { for (const y of l.items) if (y.state === "waiting" && hostOf(y.url) === host) { y.state = "refused"; y.why = why; } }
  private keep(l: List, x: Item, r: any) {
    const { status: _s, cookies: _c, guard: _g, passed: _p, ...page } = r;
    x.chars = String(page.text ?? "").length;
    fs.writeFileSync(path.join(this.folder(l), "pages", `${l.items.indexOf(x)}.json`), JSON.stringify(page), { mode: 0o600 });
  }
  /** Asked through the browser itself, without its cookies: the same way and the same name as the pages. */
  private async robots(run: Run, url: string, send: (method: string, params?: Record<string, unknown>, ms?: number) => Promise<any>, tab: string): Promise<Robots> {
    const origin = new URL(url).origin, known = run.hosts.get(origin)?.robots;
    if (known) return known;
    let robots = EVERYTHING;
    try {
      const { resource: r } = await send("Network.loadNetworkResource", { frameId: tab, url: `${origin}/robots.txt`, options: { disableCache: false, includeCredentials: false } });
      if (r?.stream) {
        let text = "";
        for (let n = 0; n < 20; n++) { const c = await send("IO.read", { handle: r.stream, size: 65_536 }); text += c.base64Encoded ? Buffer.from(c.data, "base64").toString("utf8") : c.data; if (c.eof || !c.data) break; }
        await send("IO.close", { handle: r.stream }).catch(() => undefined);
        if (!/^\s*</.test(text)) robots = robotsOf(text);
      } else if (r?.httpStatusCode >= 500) robots = NOTHING;
    } catch (error) { if (run.stop.signal.aborted) throw error; }
    run.hosts.set(origin, { nextAt: 0, gap: 0, refusals: 0, robots });
    return robots;
  }

  // ---- what waits for him ----
  /** He looks at one himself. When it no longer asks for him, PKM reads it, closes it, and the others of that host go on. */
  async visit(id: string, n: number) {
    const l = this.get(id), x = l.items[n];
    if (x?.state !== "yours") throw fail("INVALID_ARGUMENT", "this page does not wait for you");
    const w = this.host.running(l.identity) ?? await this.host.window(l), old = [...this.visits.values()].find(v => v.list === id && v.n === n && v.w === w && w.tabs.has(v.tab));
    if (old) { await w.front(old.tab); return { window: w.id, tab: old.tab }; }
    const tab = await this.host.show(w, x.url);
    this.visits.set(tab, { list: id, n, w, tab, clear: 0, back: false });
    this.timer ??= setInterval(() => void this.look(), 700);
    this.timer.unref?.();
    return { window: w.id, tab };
  }
  private async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      for (const v of [...this.visits.values()]) {
        const l = this.lists.get(v.list), x = l?.items[v.n];
        if (!l || x?.state !== "yours" || !v.w.alive || !v.w.tabs.has(v.tab)) { this.visits.delete(v.tab); continue; }
        const r = await this.host.here(v.w, v.tab, l.max).catch(() => null);
        if (!r) { v.clear = 0; continue; }
        if (r.stop) { v.clear = 0; if (["check", "login", "consent"].includes(r.stop.kind) && r.stop.kind !== x.why) { x.why = r.stop.kind as Why; this.touch(l); } continue; }
        if (!r.page || r.page.text.length < 20 || ++v.clear < 2) continue;
        // After a sign-in it may stand somewhere else.
        const same = (a: string, b: string) => { const u = new URL(a), t = new URL(b); return hostOf(a) === hostOf(b) && u.pathname.replace(/\/$/, "") === t.pathname.replace(/\/$/, ""); };
        if (!v.back && x.why === "login" && !same(r.url, x.url)) { v.back = true; v.clear = 0; await this.host.go(v.w, v.tab, x.url).catch(() => undefined); continue; }
        this.visits.delete(v.tab);
        const { ready: _r, url, ...page } = r.page;
        this.keep(l, x, { url: x.url, ...(url !== x.url ? { finalUrl: url } : {}), readAt: new Date().toISOString(), ...page });
        Object.assign(x, { state: "read", at: Date.now(), title: String(page.title ?? "").slice(0, 200) }); delete x.why; delete x.behind;
        await this.host.close(v.w, v.tab).catch(() => undefined);
        this.release(l, hostOf(x.url));
      }
      if (!this.visits.size && this.timer) { clearInterval(this.timer); this.timer = null; }
    } finally { this.looking = false; }
  }
  private release(l: List, host: string) {
    let any = false;
    for (const y of l.items) if (y.behind && y.state === "yours" && hostOf(y.url) === host) { y.state = "waiting"; delete y.why; delete y.behind; any = true; }
    this.touch(l, true);
    if (any && l.state !== "paused") this.start(l.id);
  }
  /** Once more, because he says so (for example after he did the check by hand only). */
  again(id: string, n: number) {
    const l = this.get(id), x = l.items[n];
    if (!x || !["yours", "refused", "failed", "skipped"].includes(x.state)) throw fail("INVALID_ARGUMENT", "this page is not one to read again");
    x.state = "waiting"; delete x.why; delete x.detail; delete x.tries; delete x.behind;
    this.release(l, hostOf(x.url));
    return this.start(id);
  }
  /** Never mind these: one with the others of its host, or all that wait for him. */
  skip(id: string, n?: number) {
    const l = this.get(id), host = n === undefined ? null : hostOf(l.items[n]?.url ?? "");
    for (const [i, x] of l.items.entries()) if (x.state === "yours" && (n === undefined || i === n || x.behind && hostOf(x.url) === host && !l.items[n].behind)) { x.state = "skipped"; }
    this.touch(l, true);
    return l;
  }

  // ---- seen ----
  summary(l: List) {
    const counts = Object.fromEntries(STATES.map(s => [s, 0])) as Record<State, number>, guards = new Map<string, { pages: number; sites: Set<string>; held: number }>();
    for (const x of l.items) {
      counts[x.state]++;
      for (const g of x.guard?.split(", ") ?? []) { const e = guards.get(g) ?? { pages: 0, sites: new Set<string>(), held: 0 }; e.pages++; e.sites.add(siteOf(x.url)!); if (x.state !== "read") e.held++; guards.set(g, e); }
    }
    return { id: l.id, name: l.name, identity: l.identity, actor: l.actor, createdAt: l.createdAt, endedAt: l.endedAt ?? null, state: l.state, why: l.why ?? null, detail: l.detail ?? null, pages: l.items.length, sites: new Set(l.items.map(x => siteOf(x.url))).size, counts,
      cookies: l.items.filter(x => x.cookies === "answered").length, asks: new Set(l.items.filter(x => x.state === "yours" && !x.behind).map(x => hostOf(x.url))).size, minutes: this.minutes(l),
      guards: [...guards].map(([name, g]) => ({ name, pages: g.pages, sites: g.sites.size, held: g.held })).sort((a, b) => b.held - a.held || b.pages - a.pages) };
  }
  /** About how long it still takes: the site with the most pages, or all of them together. */
  private minutes(l: List) {
    const left = l.items.filter(x => x.state === "waiting" || x.state === "reading"), done = l.items.filter(x => x.ms), each = done.length ? done.reduce((s, x) => s + x.ms!, 0) / done.length : 5000, sites = new Map<string, number>();
    for (const x of left) sites.set(siteOf(x.url)!, (sites.get(siteOf(x.url)!) ?? 0) + 1);
    const gap = (s: string) => this.runs.get(l.id)?.hosts.get(s)?.gap ?? GAP_MS;
    return left.length ? Math.max(1, Math.round(Math.max(left.length * each / AT_ONCE, ...[...sites].map(([s, n]) => n * (each + gap(s)))) / 60_000)) : 0;
  }
  rows(l: List, p: { state?: State; from?: number; count?: number } = {}) {
    const all = l.items.map((x, n) => ({ n, ...x })).filter(x => !p.state || x.state === p.state), from = Math.max(0, Number(p.from) || 0);
    return { total: all.length, rows: all.slice(from, from + Math.min(MOST, Math.max(1, Number(p.count) || 100))) };
  }
}
