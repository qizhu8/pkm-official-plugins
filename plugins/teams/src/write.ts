/**
 * Sends one message through the hidden Teams page and finds out what became of it. DESIGN.md, "Writing".
 *
 * Real Browser types the text and lets out exactly this message (`pkm.realbrowser.app` `write.*`); this file finds the parts
 * in the page. It touches nothing of the user's: a box with something in it is left as it is. Nothing is ever sent again by
 * itself: when it is not certain, the result is `unknown`.
 */
import type { PluginContext } from "@pkm/sdk";
import { CHAT_APP, menu, messages, parts, type Messages, type Parts } from "./page.js";
import { QUIET_PAGES } from "./read.js";

/**
 * `not-sent`: certain that nothing left. `why`: `not-allowed`, `not-ready`, `no-line` (the chat is not in Teams' list), `changed` (a part is
 * missing), `draft` (the user has something in the box), `newer`, `not-filled`, `stopped` (the message was not exactly ours), `failed`.
 */
export interface Written { state: "sent" | "unknown" | "not-sent"; why?: string; part?: string; id?: number }
/** For the check: how far it came and what it met. No text, no chat. */
export interface WriteNote { at: number; own: boolean; state: string; why?: string; part?: string; steps: Array<[string, number]>; passed: number; stopped: number; status: number | null; seen: number; woke: boolean }
interface Gate { passed: number; stopped: number; why: string | null; status: number | null; message: number | null }

export interface Tools {
  ctx: PluginContext;
  now(): number;
  sleep(ms: number): Promise<void>;
  browser<T>(method: string, params?: Record<string, unknown>, deadlineMs?: number): Promise<T>;
  run<T>(fn: (...args: any[]) => T | Promise<T>, args: unknown[], timeoutMs: number): Promise<T>;
}
const POLL_MS = 250, LIST_MS = 6000, OPEN_MS = 10_000, SETTLE_MS = 1500, FILL_MS = 4000, RESULT_MS = 25_000;

export class Writer {
  readonly notes: WriteNote[] = [];
  constructor(private readonly t: Tools) {}

  private async until(ms: number, look: () => Promise<Parts>, good: (p: Parts) => boolean): Promise<Parts> {
    for (const end = this.t.now() + ms; ;) {
      const p = await look();
      if (good(p) || this.t.now() >= end) return p;
      await this.t.sleep(POLL_MS);
    }
  }
  private at = (id: string, ours = "", old = "", act?: string) => this.t.run(parts, [{ id, ours, old, app: CHAT_APP, act }], 10_000);

  /** The list with this chat's line, without opening the chat. */
  private async list(id: string): Promise<{ parts: Parts; woke: boolean; problem?: "no-line" | "changed"; part?: string }> {
    let p: Parts = await this.at(id), woke = false;
    if (p.line) return { parts: p, woke };
    if (p.chatApp !== 1) return { parts: p, woke, problem: "changed", part: "the Chat button" };
    await this.at(id, "", "", "list");
    p = await this.until(LIST_MS, () => this.at(id), x => x.line > 0);
    // A hidden page may not build its list; it counts as shown for a moment then.
    if (!p.line) { woke = true; await this.t.browser("wake", { on: true }).catch(() => undefined); p = await this.until(LIST_MS, () => this.at(id), x => x.line > 0); }
    return p.line ? { parts: p, woke } : { parts: p, woke, problem: p.lines ? "no-line" : "changed", part: p.lines ? undefined : "the list of chats" };
  }
  /** Opens the menu of a chat's line. */
  private async menuOf(id: string, want: "read" | "unread") {
    const look = (act?: string) => this.t.run(menu, [{ id, want, act }], 10_000);
    await look("open");
    let m = await look();
    for (const end = this.t.now() + LIST_MS / 2; !m.items && this.t.now() < end; m = await look()) await this.t.sleep(POLL_MS);
    return { m, look };
  }
  /** For the check: how many entries the menu has, and which. Nothing is pressed. */
  async menuParts(id: string) {
    const l = await this.list(id);
    if (l.problem) return null;
    const { m, look } = await this.menuOf(id, "unread");
    await look("close");
    return m;
  }
  /**
   * Marks a chat as read up to `message`, or as unread, with Teams' own menu. The chat is not opened. `changed`: Teams' data says so now.
   * Real Browser lets out this one mark and no other.
   */
  async mark(to: string, kind: "read" | "unread", message: number, changed: () => Promise<boolean>): Promise<Written> {
    let mark = "", pressed = false;
    try {
      const l = await this.list(to);
      if (l.problem) return { state: "not-sent", why: l.problem, ...(l.part ? { part: l.part } : {}) };
      const { m, look } = await this.menuOf(to, kind);
      if (m.fits !== 1) { await look("close"); return { state: "not-sent", why: "changed", part: m.items ? "the entry in the menu" : "the menu" }; }
      mark = (await this.t.browser<{ id: string }>("mark.start", { to, kind, message })).id;
      pressed = (await look("press")).did;
      if (!pressed) return { state: "not-sent", why: "changed", part: "the entry in the menu" };
      for (const end = this.t.now() + RESULT_MS / 2; ;) {
        const g = await this.t.browser<{ passed: number; stopped: number; why: string | null; status: number | null }>("mark.state", { id: mark });
        if (g.status !== null && g.status >= 200 && g.status < 300 && await changed()) return { state: "sent" };
        if (g.status !== null && g.status >= 400) return { state: "not-sent", why: "failed", part: `Teams answered ${g.status}` };
        if (this.t.now() >= end) return g.passed ? { state: "unknown" } : { state: "not-sent", why: g.stopped ? "stopped" : "failed", ...(g.why ? { part: g.why } : {}) };
        await this.t.sleep(POLL_MS);
      }
    } catch (error) {
      const e = error as Error & { reason?: string };
      this.t.ctx.log.warn(`marking in Teams: ${String(e.message).slice(0, 200)}`);
      return pressed ? { state: "unknown" } : { state: "not-sent", why: e.reason === "NOT_ALLOWED" ? "not-allowed" : e.reason === "NOT_READY" ? "not-ready" : "failed" };
    } finally {
      if (mark) await this.t.browser("mark.state", { id: mark, end: true }).catch(() => undefined);
      await this.leave();
    }
  }

  /** Shows a chat in the hidden page. Nobody is told that it was read: Real Browser does not let that out. */
  async open(id: string, step: (name: string) => void = () => undefined): Promise<{ parts: Parts; woke: boolean; problem?: "no-line" | "changed"; part?: string }> {
    let p: Parts = await this.at(id), woke = false;
    const thread = id.includes(";messageid="), there = (x: Parts) => x.header && (thread ? x.post : x.boxes === 1);
    if (!there(p)) {
      const wake = async () => { if (!woke) { woke = true; await this.t.browser("wake", { on: true }).catch(() => undefined); } };
      const l = await this.list(id);
      if (l.problem) return l;
      ({ parts: p, woke } = l);
      step("list");
      await this.at(id, "", "", "open");
      p = await this.until(OPEN_MS, () => this.at(id), x => there(x) && (thread || x.sends === 1));
      if (!there(p)) { await wake(); await this.at(id, "", "", "open"); p = await this.until(OPEN_MS, () => this.at(id), there); }
    }
    if (!p.header) return { parts: p, woke, problem: "changed", part: p.headers ? "the chat's id" : "the chat's header" };
    if (thread && !p.post) return { parts: p, woke, problem: "no-line" };
    if (thread && !p.boxes) {
      if (p.replies !== 1) return { parts: p, woke, problem: "changed", part: "the button to reply" };
      await this.at(id, "", "", "reply");
      p = await this.until(LIST_MS, () => this.at(id), x => x.boxes === 1);
    }
    if (p.boxes !== 1) return { parts: p, woke, problem: "changed", part: thread ? "the reply box" : "the box" };
    step("open");
    return { parts: p, woke };
  }
  /** Back to a page without a chat. */
  async leave() {
    await this.t.run((ids: string[]) => { for (const id of ids) { const e = document.getElementById(id) ?? document.querySelector<HTMLElement>(`[data-tid$="${id}"]`); if (e) { e.click(); return; } } }, [QUIET_PAGES], 10_000).catch(() => undefined);
    await this.t.browser("wake", { on: false }).catch(() => undefined);
  }

  /** `newer`: after this message the text no longer fits. `began`: called when it may leave from now on. */
  async send(to: string, text: string, o: { newerThan?: number; began?: () => Promise<void> } = {}): Promise<Written> {
    const start = this.t.now(), steps: WriteNote["steps"] = [], step = (name: string) => { steps.push([name, this.t.now() - start]); };
    const note: WriteNote = { at: start, own: to === "48:notes", state: "", steps, passed: 0, stopped: 0, status: null, seen: 0, woke: false };
    let write = "", mayHaveLeft = false, typed = false;
    const done = (r: Written) => { Object.assign(note, { state: r.state, why: r.why, part: r.part }); return r; };
    const stored = async () => (await this.t.ctx.store.get<string>("leftover")).value ?? "";
    try {
      const before = await this.t.run<Messages>(messages, [{ id: to, mode: "written", after: 0, text }], 15_000);
      if (!before.ok) return done({ state: "not-sent", why: "changed", part: before.why });
      if (o.newerThan && before.newest && before.newest.id > o.newerThan) return done({ state: "not-sent", why: "newer" });
      write = (await this.t.browser<{ id: string }>("write.start", { to, text })).id;
      const { parts: first, woke, problem, part } = await this.open(to, step);
      note.woke = woke;
      if (problem) return done({ state: "not-sent", why: problem, ...(part ? { part } : {}) });
      // A draft of the user may come a moment later than the box.
      const old = await stored();
      let p = first;
      for (let since = this.t.now(); this.t.now() - since < SETTLE_MS;) { await this.t.sleep(POLL_MS); const next = await this.at(to, text, old); if (next.box !== p.box) since = this.t.now(); p = next; if (p.box === "other") break; }
      const clear = async () => { await this.at(to, text, old, "focus"); await this.t.browser("write.clear", { id: write }); return (await this.until(2000, () => this.at(to, text, old), x => x.box === "empty")).box === "empty"; };
      if (p.box === "old" || p.box === "ours") { if (!await clear()) return done({ state: "not-sent", why: "draft" }); }
      else if (p.box !== "empty") return done({ state: "not-sent", why: p.box === "none" ? "changed" : "draft", ...(p.box === "none" ? { part: "the box" } : {}) });
      if (!(await this.at(to, text, "", "focus")).did) return done({ state: "not-sent", why: "changed", part: "the box takes no focus" });
      // From here on there may be a text of ours in the box, also after a restart.
      await this.t.ctx.store.commit({ changes: [{ key: "leftover", value: text }] });
      typed = true;
      await this.t.browser("write.type", { id: write });
      p = await this.until(FILL_MS, () => this.at(to, text), x => x.box === "ours" && x.sendOn);
      step("typed");
      if (p.box !== "ours" || !p.sendOn) {
        const kept = p.box === "ours" || p.box === "part" ? !await clear() : true;
        if (!kept) typed = false;
        return done(p.box === "ours" ? { state: "not-sent", why: "changed", part: p.sends === 1 ? "the Send button is off" : "the Send button" } : { state: "not-sent", why: "not-filled" });
      }
      await o.began?.();
      mayHaveLeft = true;
      if (!(await this.at(to, text, "", "send")).did) { mayHaveLeft = false; if (await clear()) typed = false; return done({ state: "not-sent", why: "not-filled" }); }
      step("pressed");
      const earlier = new Set(before.list.map(m => m.id));
      let g: Gate = { passed: 0, stopped: 0, why: null, status: null, message: null };
      for (const end = this.t.now() + RESULT_MS; ;) {
        g = await this.t.browser<Gate>("write.state", { id: write });
        const now = await this.t.run<Messages>(messages, [{ id: to, mode: "written", after: 0, text }], 15_000).catch(() => null);
        const mine = now?.ok ? now.list.filter(m => !earlier.has(m.id)) : [];
        Object.assign(note, { passed: g.passed, stopped: g.stopped, status: g.status, seen: mine.length });
        const taken = g.status !== null && g.status >= 200 && g.status < 300;
        // Teams took it and shows it; or took it, and shows it too late for us.
        if (taken && mine.length || !g.passed && !g.stopped && mine.length || taken && this.t.now() >= end - RESULT_MS / 2) { typed = false; step("sent"); return done({ state: "sent", id: g.message ?? mine.at(-1)?.id }); }
        if (g.stopped && !g.passed) { if (await clear()) typed = false; return done({ state: "not-sent", why: "stopped", part: g.why ?? undefined }); }
        // Teams said no.
        if (g.status !== null && g.status >= 400 && g.status < 500) { typed = false; return done({ state: "not-sent", why: "failed", part: `Teams answered ${g.status}` }); }
        if (this.t.now() >= end) return done({ state: "unknown" });
        await this.t.sleep(POLL_MS * 2);
      }
    } catch (error) {
      const e = error as Error & { reason?: string };
      this.t.ctx.log.warn(`writing in Teams: ${String(e.message).slice(0, 200)}`);
      return done(mayHaveLeft ? { state: "unknown" } : { state: "not-sent", why: e.reason === "NOT_ALLOWED" ? "not-allowed" : e.reason === "NOT_READY" ? "not-ready" : "failed", part: e.reason });
    } finally {
      if (write) await this.t.browser("write.state", { id: write, end: true }).catch(() => undefined);
      if (!typed) await this.t.ctx.store.commit({ changes: [{ key: "leftover", value: null }] }).catch(() => undefined);
      await this.leave();
      step("left");
      this.notes.push(note);
      if (this.notes.length > 6) this.notes.shift();
    }
  }
}
