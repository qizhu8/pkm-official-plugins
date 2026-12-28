/**
 * The connection: Microsoft Teams on the web, kept open without a window by the Real Browser plugin (`pkm.realbrowser.app`,
 * which asks the user, holds the browser and lets only this plugin read the page). DESIGN.md, "Connection".
 *
 * `step` looks at what is, and does the next thing. It runs every second while something is under way, else once a minute.
 */
import type { PluginContext } from "@pkm/sdk";
import pkg from "../package.json" with { type: "json" };
import { inspect, leaks, ready, WORDS, type Report } from "./check.js";

const TIMER = "look", LOOK_MS = 60_000, SOON_MS = 1000;
/** On a sign-in page for this long: Teams wants something of the user. Single sign-on passes through in seconds. */
const SIGN_IN_MS = 15_000;
/** In Teams for this long: the user is done in the window PKM opened, and it goes away. */
const DONE_MS = 8_000;
const NO_LIST_MS = 90_000, CONNECTING_MS = 15 * 60_000, OPEN_AGAIN_MS = [5_000, 30_000, 5 * 60_000], MEMORY_MS = 5 * 60_000;

/** How one start went, for the check: hidden before and after signing in, or as a window. */
export interface Start { at: number; hidden: boolean; end: "list" | "sign-in" | "no list" | "other page"; ms: number; afterSignIn: boolean }
interface Kept { on: boolean; since: number; account?: string; starts: Start[]; most?: number }
interface Browser {
  access: "off" | "asked" | "allowed" | "denied"; browser: { id: string; name: string } | null; window: "closed" | "hidden" | "yours"; page: "app" | "sign-in" | "other" | "loading" | null;
  since?: number; forSignIn?: boolean; blocked?: boolean; memory?: number | null; cpuSeconds?: number | null;
}
/**
 * `off`; `asked`: waits for the user's yes; `starting`; `on`: Teams shows its chats; `sign-in`: Teams wants the user;
 * `window`: the user has it open; `refused`: signed in with a window but not without one; `no-list`: Teams is open without
 * chats; `failed`.
 */
export type Phase = "off" | "asked" | "starting" | "on" | "sign-in" | "window" | "refused" | "no-list" | "failed";

export interface Options { now?: () => number; /** Tests: only `step` moves on. */ manual?: boolean; platform?: string }
export class TeamsError extends Error { constructor(readonly reason: string, message: string) { super(message); } }

const FRESH = (): Kept => ({ on: false, since: 0, starts: [] });

export class Connection {
  private readonly now: () => number;
  private kept: Kept | null = null;
  private phase: Phase = "off";
  private denied = false;
  private why = "";
  private seen: Browser | null = null;
  /** The page's kind and since when it is that. */
  private at: { key: string; since: number } = { key: "", since: 0 };
  private counted = "";
  private shown = false;
  private switching = false;
  private noWindow = false;
  private failures = 0;
  private nextOpen = 0;
  private measured = 0;
  private stepping: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(readonly ctx: PluginContext, private readonly o: Options = {}) { this.now = o.now ?? Date.now; }

  private browser = <T>(method: string, params: Record<string, unknown> = {}, deadlineMs = 90_000) => this.ctx.call<T>("pkm.realbrowser.app", method, params, { deadlineMs });
  private async run<T>(fn: (...args: any[]) => Promise<T>, args: unknown[], timeoutMs: number): Promise<T> {
    return (await this.browser<{ result: T }>("run", { script: fn.toString(), args, timeoutMs }, timeoutMs + 15_000)).result;
  }
  private async all(): Promise<Kept> { return this.kept ??= (await this.ctx.store.get<Kept>("connection")).value ?? FRESH(); }
  private save = () => this.ctx.store.commit({ changes: [{ key: "connection", value: this.kept }] });
  private changed() { void this.ctx.publish("teams.changed", {}, { durable: false }).catch(() => undefined); }
  private go(phase: Phase, why = "") {
    if (this.phase === phase && this.why === why) return;
    this.phase = phase;
    this.why = why;
    this.changed();
  }

  /** From 0.2.0 and 0.3.x (cards through OneDrive; the own chat through the Teams window): nothing of them is used any more. */
  async migrate() {
    if ((await this.ctx.store.get("form")).value === 4) return;
    const changes: Array<{ key: string; value: unknown }> = [];
    for (let after: string | undefined; ;) {
      const page = await this.ctx.store.list({ limit: 500, ...(after ? { after } : {}) });
      changes.push(...page.entries.map(e => ({ key: e.key, value: null })));
      if (!page.next) break;
      after = page.next;
    }
    if (changes.length) await this.ctx.timers.cancel(TIMER);
    await this.ctx.store.commit({ changes: [...changes, { key: "form", value: 4 }] });
  }

  async start() {
    this.stopped = false;
    if ((await this.all()).on) { this.go("starting"); this.soon(); }
  }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private soon(ms = SOON_MS) {
    if (this.stopped || this.o.manual) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.step(); }, ms);
    this.timer.unref?.();
  }

  // ---- what the user does ----------------------------------------------------------------------------------------------------

  /** `browser`: one of the user's; without it PKM makes one. */
  async connect(browser?: string) {
    this.denied = false;
    const { access } = await this.browser<{ access: string }>("ask", { site: "teams", ...(browser ? { browser } : {}) });
    this.kept = { ...FRESH(), on: true, since: this.now() };
    await this.save();
    await this.ctx.timers.set(TIMER, { everyMs: LOOK_MS });
    this.shown = this.switching = false;
    this.failures = this.nextOpen = 0;
    this.go(access === "allowed" ? "starting" : "asked");
    this.soon(0);
  }
  /** Gives the browser back. It stays the user's, with its sign-in. */
  async disconnect() {
    await this.browser("end").catch(async error => { if (await this.installed()) throw error; });
    await this.off();
  }
  private async off() {
    this.kept = FRESH();
    await this.save();
    await this.ctx.timers.cancel(TIMER);
    this.stopTimer();
    this.seen = null;
    this.go("off");
    this.changed();
  }
  private stopTimer() { if (this.timer) clearTimeout(this.timer); this.timer = null; }
  /** Teams as a window. `account`: to change the account there; then only the user closes it. */
  async show(account: boolean) {
    this.shown = true;
    this.switching = account;
    try { await this.browser("show"); this.noWindow = false; }
    catch (error) {
      this.noWindow = (error as { reason?: string }).reason === "NO_DISPLAY";
      throw this.noWindow ? new TeamsError("no-window", "This computer cannot show a window") : error;
    }
    if (account) { (await this.all()).account = undefined; await this.save(); }
    this.at = { key: "", since: 0 };
    this.soon(0);
  }
  /** The Real Browser plugin, new enough. */
  private installed = async () => (await this.ctx.providers("pkm.realbrowser.app").catch(() => ({ providers: [] }))).providers.length > 0;

  // ---- the next thing ---------------------------------------------------------------------------------------------------------

  step(): Promise<void> {
    return this.stepping ??= this.next().catch(error => {
      this.ctx.log.warn(`Teams: ${(error as Error).message}`);
      this.go("failed", String((error as Error).message).slice(0, 200));
      return this.o.manual ? undefined : this.soon(LOOK_MS);
    }).finally(() => { this.stepping = null; });
  }

  private async next(): Promise<void> {
    const kept = await this.all();
    if (!kept.on) return;
    const now = this.now(), b = this.seen = await this.browser<Browser>("state", now - this.measured > MEMORY_MS ? { memory: true } : {}, 20_000);
    if (b.memory !== undefined) {
      this.measured = now;
      if ((b.memory ?? 0) > (kept.most ?? 0)) { kept.most = b.memory!; await this.save(); }
    }
    if (b.access === "asked") return this.go("asked");
    if (b.access !== "allowed") {
      this.denied = b.access === "denied";
      return this.off();
    }
    const key = `${b.window}:${b.since ?? ""}:${b.page}`;
    if (this.at.key !== key) this.at = { key, since: now };
    const here = now - this.at.since, whole = now - (b.since ?? now);
    if (b.window === "closed") {
      if (now < this.nextOpen) return this.soon();
      this.go("starting");
      // A browser that keeps going away is not started again and again at once.
      this.nextOpen = now + OPEN_AGAIN_MS[Math.min(this.failures++, OPEN_AGAIN_MS.length - 1)];
      await this.browser("open");
      return this.soon();
    }
    if (b.window === "yours") {
      if (!b.forSignIn || this.switching) { this.go("window"); return this.soon(); }
      this.go("sign-in");
      if (b.page === "app" && here >= DONE_MS) {
        await this.count(kept, b, "list", whole);
        this.go("starting");
        await this.browser("open");
      }
      return this.soon();
    }
    this.switching = false;
    if (b.page === "app") {
      const r = await this.run(ready, [], 15_000).catch(() => null);
      if (r && (r.lines > 0 || r.chats > 0)) {
        await this.count(kept, b, "list", whole);
        this.failures = 0;
        if (r.account && r.account !== kept.account) { kept.account = String(r.account).slice(0, 120); await this.save(); this.changed(); }
        this.go("on");
        // The name may come a little later than the list.
        return whole < 60_000 && !kept.account ? this.soon() : undefined;
      }
      if (whole > NO_LIST_MS) { await this.count(kept, b, "no list", whole); return this.go("no-list"); }
    } else if (b.page === "sign-in" && here >= SIGN_IN_MS) {
      const before = kept.starts.some(s => !s.hidden && s.end === "list");
      await this.count(kept, b, "sign-in", whole);
      if (before) return this.go("refused");
      if (!this.shown && now - kept.since < CONNECTING_MS) await this.show(false).catch(error => this.ctx.log.warn(`Teams: no window: ${(error as Error).message}`));
      this.go("sign-in", this.noWindow ? "no-window" : "");
      return this.soon();
    } else if (whole > NO_LIST_MS && b.page !== "sign-in") { await this.count(kept, b, "other page", whole); return this.go("no-list"); }
    if (this.phase !== "on" || b.page !== "app") this.go("starting");
    this.soon();
  }

  /** Each start of the browser counts once. */
  private async count(kept: Kept, b: Browser, end: Start["end"], ms: number) {
    const key = `${b.window}:${b.since}`;
    if (this.counted === key) return;
    this.counted = key;
    const hidden = b.window === "hidden";
    kept.starts = [...kept.starts, { at: this.now(), hidden, end, ms: Math.round(ms), afterSignIn: kept.starts.some(s => !s.hidden && s.end === "list") }].slice(-8);
    await this.save();
    this.changed();
  }

  // ---- what the page shows ----------------------------------------------------------------------------------------------------

  async state() {
    const kept = await this.all();
    let browser: "ok" | "missing" = "ok", own: Array<{ id: string; name: string }> = [];
    if (!kept.on) {
      // On Linux a browser that had windows keeps its cookies in the desktop's key store, which a hidden one cannot use.
      if (await this.installed()) own = (this.o.platform ?? process.platform) === "linux" ? [] : (await this.browser<{ browsers: typeof own }>("browsers", {}, 30_000)).browsers.filter(b => /teams/i.test(b.name)).slice(0, 3);
      else browser = "missing";
    }
    const last = kept.starts.filter(s => s.hidden && s.end === "list").at(-1);
    return { browser, phase: this.phase, why: this.why, denied: this.denied, account: kept.account ?? "", own, open: this.seen?.window === "yours", uses: this.seen?.browser?.name ?? "",
      canCheck: kept.on && this.seen?.window === "hidden" && this.seen.page === "app", listMs: last?.ms ?? null, memory: this.seen?.memory ?? kept.most ?? null };
  }

  /** The check: a text to copy. It holds no name, text, id or address; what looks like one stops it. */
  async check(): Promise<{ text: string }> {
    const kept = await this.all();
    const b = this.seen = await this.browser<Browser>("state", { memory: true }, 30_000);
    if (b.window !== "hidden" || b.page !== "app") throw new TeamsError("not-open", "Teams is not open in PKM now");
    const report = tidy(await this.run(inspect, [WORDS], 60_000)), bad = leaks(report);
    if (bad.length) {
      this.ctx.log.warn(`Teams check: ${bad.length} lines did not look like structure`);
      throw new TeamsError("not-plain", `The result is not shown: ${bad.length} lines did not look like plain structure. Tell PKM's developers this number.`);
    }
    return { text: textOf(report, kept, b, pkg.version, this.now()) };
  }
}

/** Only what a report may hold, whatever the page gave. */
function tidy(r: Report): Report {
  const list = (v: unknown) => Array.isArray(v) ? v.slice(0, 200).map(String) : [];
  const flat = (v: unknown) => Object.fromEntries(Object.entries((v ?? {}) as object).slice(0, 80).map(([k, x]) => [k, typeof x === "number" || typeof x === "boolean" ? x : String(x)]));
  return { page: flat(r?.page), databases: list(r?.databases), stores: list(r?.stores), marks: list(r?.marks), facts: flat(r?.facts) as Report["facts"],
    shapes: Object.fromEntries(["conversations", "folders", "replychains"].map(k => [k, list(r?.shapes?.[k])])) };
}

const mb = (n: number | null | undefined) => n ? `${Math.round(n / 1e6)} MB` : "unknown";
function textOf(r: Report, kept: Kept, b: Browser, version: string, now: number): string {
  const part = (title: string, lines: string[]) => [`## ${title}`, ...(lines.length ? lines : ["nothing found"]), ""];
  const flat = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}: ${v}`);
  return [
    `PKM Teams check ${version}, ${process.platform}. Counts, field names and kinds of values only.`, "",
    ...part("Starts", kept.starts.map(s => `${s.hidden ? "without a window" : "as a window"}${s.afterSignIn ? ", after signing in" : ""}: ${s.end}, ${(s.ms / 1000).toFixed(1)} s, ${Math.round((now - s.at) / 60_000)} minutes ago`)),
    ...part("Browser", [`memory now: ${mb(b.memory)}, most seen: ${mb(Math.max(kept.most ?? 0, b.memory ?? 0))}`,
      `open for: ${Math.round((now - (b.since ?? now)) / 60_000)} minutes, processor time: ${typeof b.cpuSeconds === "number" ? `${Math.round(b.cpuSeconds)} s` : "unknown"}`, `another site was stopped: ${b.blocked ? "yes" : "no"}`]),
    ...part("Page", flat(r.page)), ...part("Can the list be made", flat(r.facts)), ...part("Databases", r.databases), ...part("Stores", r.stores),
    ...Object.entries(r.shapes).flatMap(([name, lines]) => part(`Fields of ${name}`, lines)), ...part("Parts of the page", r.marks),
  ].join("\n");
}
