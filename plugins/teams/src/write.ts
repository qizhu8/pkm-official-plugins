/**
 * Sends one message through the hidden Teams page and finds out what became of it. DESIGN.md, "Writing".
 *
 * Real Browser types the text and lets out exactly this message (`pkm.realbrowser.app` `write.*`); this file finds the parts
 * in the page. It touches nothing of the user's: a box with something in it is left as it is. Nothing is ever sent again by
 * itself: when it is not certain, the result is `unknown`.
 */
import type { PluginContext } from "@pkm/sdk";
import { CHANNEL_APPS, CHAT_APPS, menu, messages, parts, reach, type Messages, type Parts, type Way } from "./page.js";
import { pace } from "./pace.js";
import { QUIET_PAGES } from "./read.js";

/** What was missing in Teams' page, in words for the user. */
export const PART = {
  "chat-button": { en: "PKM did not find the way to your chats", "zh-hans": "PKM 找不到进入聊天的入口" },
  list: { en: "the list of chats did not appear", "zh-hans": "聊天列表没有出现" },
  open: { en: "the chat did not open", "zh-hans": "聊天没有打开" },
  "other-chat": { en: "another chat opened", "zh-hans": "打开的是另一个聊天" },
  box: { en: "the message box was not there", "zh-hans": "没有找到输入框" },
  focus: { en: "the message box could not be used", "zh-hans": "输入框无法使用" },
  "send-button": { en: "the Send button was not there", "zh-hans": "没有找到发送按钮" },
  "send-off": { en: "the Send button stayed off", "zh-hans": "发送按钮一直不可用" },
  post: { en: "the thread did not appear", "zh-hans": "话题没有出现" },
  "reply-box": { en: "the box for a reply was not there", "zh-hans": "没有找到回复框" },
  menu: { en: "the chat's menu did not open", "zh-hans": "聊天的菜单没有打开" },
  "menu-entry": { en: "the menu has no such entry", "zh-hans": "菜单里没有这一项" },
  storage: { en: "Teams stores its messages in another way", "zh-hans": "Teams 存储消息的方式变了" },
} as const;
export type Part = keyof typeof PART;
export const partIn = (p?: string) => p && p in PART ? PART[p as Part] : null;
/**
 * `not-sent`: certain that nothing left. `why`: `not-allowed`, `not-ready`, `no-line` (the chat is not in Teams' list), `changed` (a part is
 * missing), `draft` (the user has something in the box), `newer`, `not-filled`, `stopped` (the message was not exactly ours), `held` (`may` said no), `failed`.
 */
export interface Written { state: "sent" | "unknown" | "not-sent"; why?: string; part?: Part; /** For developers: what Teams or the gate said. */ said?: string; id?: number }
/** One way that was tried, and how it ended. */
export interface Try { way: Way; ms: number; end: "open" | "no button" | "nothing opened" | "another chat" | "not in the list" }
/** What was done and how far it came. No text, no chat. */
export interface WriteNote { at: number; what: "send" | "open" | "load" | "mark"; own: boolean; kind: string; state: string; why?: string; part?: string; said?: string; steps: Array<[string, number]>; tries: Try[]; seenParts?: string; passed: number; stopped: number; status: number | null; seen: number }
interface Gate { passed: number; stopped: number; why: string | null; status: number | null; message: number | null }
interface Opened { parts: Parts; problem?: "no-line" | "changed"; part?: Part; tries: Try[] }

export interface Tools {
  ctx: PluginContext;
  now(): number;
  sleep(ms: number): Promise<void>;
  browser<T>(method: string, params?: Record<string, unknown>, deadlineMs?: number): Promise<T>;
  run<T>(fn: (...args: any[]) => T | Promise<T>, args: unknown[], timeoutMs: number): Promise<T>;
}
const POLL_MS = pace(250, 100), ADDRESS_MS = pace(9000, 3500), LIST_MS = pace(6000, 2500), OPEN_MS = pace(7000, 3500), RELOAD_MS = pace(45_000, 9000), SETTLE_MS = pace(1500, 1000), FILL_MS = 4000, RESULT_MS = pace(25_000, 12_000);
export const WAYS: Way[] = ["address", "button", "label", "more", "reload"];
/** Teams' own addresses for its pages (the form of its links), as a route inside the open page. Without the `#` they would open Teams' launcher page. */
export function routesOf(id: string, ids: { tenant?: string; group?: string } = {}): string[] {
  const [base, root] = id.split(";messageid="), q = new URLSearchParams({ ...(ids.group ? { groupId: ids.group } : {}), ...(ids.tenant ? { tenantId: ids.tenant } : {}) });
  const to = encodeURIComponent(base).replace(/%3A/g, ":").replace(/%40/g, "@");
  if (!/@thread\.(tacv2|skype)$/.test(base)) return [`#/l/chat/${to}/conversations`];
  const channel = `#/l/channel/${to}/x${q.size ? `?${q}` : ""}`;
  if (!root) return [channel];
  q.set("parentMessageId", root);
  return [`#/l/message/${to}/${root}?${q}`, channel];
}
export const kindOfId = (id: string) => id === "48:notes" ? "own chat" : id.includes(";messageid=") ? "thread" : /@thread\.(tacv2|skype)$/.test(id) ? "channel" : /@unq\./.test(id) ? "person" : /^19:meeting_/.test(id) ? "meeting" : "group";

export class Writer {
  readonly notes: WriteNote[] = [];
  private way: Way | null = null;
  /** Of the user's company and of a channel's team: some addresses need them. */
  ids: (id: string) => Promise<{ tenant?: string; group?: string }> = async () => ({});
  constructor(private readonly t: Tools) {}

  private async until(ms: number, look: () => Promise<Parts>, good: (p: Parts) => boolean): Promise<Parts> {
    for (const end = this.t.now() + ms; ;) {
      const p = await look();
      if (good(p) || this.t.now() >= end) return p;
      await this.t.sleep(POLL_MS);
    }
  }
  private at = (id: string, ours = "", old = "", act?: string) => this.t.run(parts, [{ id, ours, old, apps: this.appsOf(id), act }], 10_000);
  private appsOf = (id: string) => /@thread\.(tacv2|skype)/.test(id) ? CHANNEL_APPS : CHAT_APPS;
  private wake = (on: boolean) => this.t.browser("wake", { on }).catch(() => undefined);

  /** Presses what leads to the list of chats. The bar's menu needs a moment to open. */
  private async press(way: Way, id: string): Promise<boolean> {
    const go = () => this.t.run(reach, [{ route: "", way, apps: this.appsOf(id) }], 10_000);
    let r = await go();
    for (const end = this.t.now() + 2500; way === "more" && r.found && !r.did && this.t.now() < end; r = await go()) await this.t.sleep(POLL_MS);
    return r.did;
  }
  /** The ways in their order, the one that worked last time first. */
  private async order(): Promise<Way[]> {
    this.way ??= (await this.t.ctx.store.get<Way>("way")).value ?? "address";
    return [...new Set([this.way, ...WAYS])].filter(w => WAYS.includes(w));
  }
  /** The way that worked last. */
  async best(): Promise<Way> { return (await this.order())[0]; }
  async worked(way: Way) { if (this.way !== way) { this.way = way; await this.t.ctx.store.commit({ changes: [{ key: "way", value: way }] }); } }

  /**
   * Shows a chat, channel or thread in the hidden page, on the first way that leads there. `read`: its messages are enough, no box is needed.
   * Nobody is told that it was read: Real Browser does not let that out. Whoever is written to is checked again by Real Browser.
   */
  async open(id: string, o: { read?: boolean; only?: Way; step?: (name: string) => void } = {}): Promise<Opened> {
    const thread = id.includes(";messageid="), tries: Try[] = [];
    // Teams may open the last chat by itself: one without any id in the page only counts right after its own address was used.
    const there = (x: Parts, asked: boolean) => (x.whose === "this" || asked && x.whose === "unknown") && (thread ? x.post : o.read ? x.panes > 0 || x.boxes === 1 : x.boxes === 1);
    let p: Parts = await this.at(id), other = false;
    if (!there(p, false)) {
      const routes = routesOf(id, await this.ids(id).catch(() => ({})));
      const address = async () => {
        for (const route of routes) {
          await this.t.run(reach, [{ route, way: "address", apps: [] }], 10_000);
          p = await this.until(ADDRESS_MS, () => this.at(id), x => there(x, true));
          // The channel is there, its thread is further up.
          for (let i = 0; thread && p.panes && !p.post && p.whose !== "other" && route === routes.at(-1) && i < 6; i++) { await this.t.run(olderPosts, [], 10_000); await this.t.sleep(pace(1500, 400)); p = await this.at(id); }
          if (there(p, true)) return true;
        }
        return false;
      };
      for (const way of o.only ? [o.only] : await this.order()) {
        const start = this.t.now(), end = (e: Try["end"]) => { tries.push({ way, ms: this.t.now() - start, end: e }); };
        // A page that is not shown may not build a part of itself.
        await this.wake(true);
        let open = false;
        if (way === "address") open = await address();
        else if (way === "reload") {
          await this.t.run(reach, [{ route: routes.at(-1)!, way, apps: [] }], 10_000).catch(() => undefined);
          await this.t.sleep(2000);
          for (const until = this.t.now() + RELOAD_MS; !open && this.t.now() < until;) { const now = await this.at(id).catch(() => null); if (now) { p = now; open = there(now, true); } if (!open) await this.t.sleep(POLL_MS * 2); }
          open ||= await address();
        } else {
          if (!await this.press(way, id)) { end("no button"); continue; }
          p = await this.until(LIST_MS, () => this.at(id), x => x.line > 0 || there(x, false));
          if (!there(p, false) && p.line && !thread) { await this.at(id, "", "", "line"); p = await this.until(OPEN_MS, () => this.at(id), x => there(x, false)); }
          // A click by a program on a line is not always taken: now that the chats are shown, the address may be.
          open = there(p, false) || await address();
        }
        if (open) { end("open"); if (!o.only) await this.worked(way); break; }
        other ||= p.whose === "other";
        end(p.whose === "other" ? "another chat" : way !== "address" && way !== "reload" && p.lines && !p.line ? "not in the list" : "nothing opened");
      }
    }
    o.step?.("open");
    const done = (problem?: Opened["problem"], part?: Part): Opened => ({ parts: p, tries, ...(problem ? { problem, part } : {}) });
    if (tries.length && tries.at(-1)!.end !== "open") {
      if (other) return done("changed", "other-chat");
      if (p.panes || p.headers) return done("changed", thread ? "post" : "box");
      return p.lines && !p.line ? done("no-line") : done("changed", tries.every(t => t.end === "no button" || t.way === "address" || t.way === "reload") ? "chat-button" : "open");
    }
    if (o.read) return done();
    if (thread && !p.boxes) {
      if (p.replies !== 1) return done("changed", "reply-box");
      await this.at(id, "", "", "reply");
      p = await this.until(LIST_MS, () => this.at(id), x => x.boxes === 1);
    }
    return p.boxes === 1 ? done() : done("changed", thread ? "reply-box" : "box");
  }
  /** The list with this chat's line, without opening the chat. */
  private async list(id: string): Promise<{ problem?: "no-line" | "changed"; part?: Part }> {
    let p: Parts = await this.at(id);
    if (p.line) return {};
    await this.wake(true);
    for (const way of ["button", "label", "more", "address"] as const) {
      // The user's own chat: opening it changes nothing, and the list stands beside it.
      if (way === "address") await this.t.run(reach, [{ route: routesOf("48:notes")[0], way, apps: [] }], 10_000); else if (!await this.press(way, id)) continue;
      p = await this.until(LIST_MS, () => this.at(id), x => x.line > 0);
      if (p.line) return {};
      if (p.lines) return { problem: "no-line" };
    }
    return { problem: "changed", part: "list" };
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
    if ((await this.list(id)).problem) return null;
    const { m, look } = await this.menuOf(id, "unread");
    await look("close");
    return m;
  }
  /**
   * Marks a chat as read up to `message`, or as unread, with Teams' own menu. The chat is not opened. `changed`: Teams' data says so now.
   * Real Browser lets out this one mark and no other.
   */
  async mark(to: string, kind: "read" | "unread", message: number, changed: () => Promise<boolean>): Promise<Written> {
    const note = this.note("mark", to), done = (r: Written) => this.end(note, r);
    let mark = "", pressed = false;
    try {
      const l = await this.list(to);
      if (l.problem) return done({ state: "not-sent", why: l.problem, ...(l.part ? { part: l.part } : {}) });
      const { m, look } = await this.menuOf(to, kind);
      if (m.fits !== 1) { await look("close"); return done({ state: "not-sent", why: "changed", part: m.items ? "menu-entry" : "menu" }); }
      mark = (await this.t.browser<{ id: string }>("mark.start", { to, kind, message })).id;
      pressed = (await look("press")).did;
      if (!pressed) return done({ state: "not-sent", why: "changed", part: "menu-entry" });
      for (const end = this.t.now() + RESULT_MS / 2; ;) {
        const g = await this.t.browser<{ passed: number; stopped: number; why: string | null; status: number | null }>("mark.state", { id: mark });
        Object.assign(note, { passed: g.passed, stopped: g.stopped, status: g.status });
        if (g.status !== null && g.status >= 200 && g.status < 300 && await changed()) return done({ state: "sent" });
        if (g.status !== null && g.status >= 400) return done({ state: "not-sent", why: "failed", said: `Teams answered ${g.status}` });
        if (this.t.now() >= end) return done(g.passed ? { state: "unknown" } : { state: "not-sent", why: g.stopped ? "stopped" : "failed", ...(g.why ? { said: g.why } : {}) });
        await this.t.sleep(POLL_MS);
      }
    } catch (error) { return done(pressed ? { state: "unknown" } : this.failed(error)); }
    finally {
      if (mark) await this.t.browser("mark.state", { id: mark, end: true }).catch(() => undefined);
      await this.leave();
    }
  }
  private failed(error: unknown): Written {
    const e = error as Error & { reason?: string };
    return { state: "not-sent", why: e.reason === "NOT_ALLOWED" ? "not-allowed" : e.reason === "NOT_READY" ? "not-ready" : "failed", said: String(e.reason ?? e.message).replace(/19:\S+/g, "…").slice(0, 120) };
  }
  // ---- what was done, for the page, the log and the check
  note(what: WriteNote["what"], id: string): WriteNote { return { at: this.t.now(), what, own: id === "48:notes", kind: kindOfId(id), state: "", steps: [], tries: [], passed: 0, stopped: 0, status: null, seen: 0 }; }
  /** One line in the log for what did not work: no name, no text, no id. */
  end<T extends { state: string; why?: string; part?: Part; said?: string }>(n: WriteNote, r: T): T {
    Object.assign(n, { state: r.state, why: r.why, part: r.part, said: r.said });
    this.notes.push(n);
    if (this.notes.length > 12) this.notes.shift();
    if (r.state !== "sent" && r.state !== "loaded") this.t.ctx.log.warn(`Teams: ${lineOf(n)}`);
    return r;
  }

  /** Back to a page without a chat. */
  async leave() {
    await this.t.run((ids: string[]) => { for (const id of ids) { const e = document.getElementById(id) ?? document.querySelector<HTMLElement>(`[data-tid$="${id}"]`); if (e) { e.click(); return; } } }, [QUIET_PAGES], 10_000).catch(() => undefined);
    await this.t.browser("wake", { on: false }).catch(() => undefined);
  }

  /** `newerThan`: after this message the text no longer fits. `may`: asked right before Send is pressed. */
  async send(to: string, text: string, o: { newerThan?: number; may?: () => Promise<boolean> } = {}): Promise<Written> {
    const note = this.note("send", to), start = note.at, step = (name: string) => { note.steps.push([name, this.t.now() - start]); };
    let write = "", mayHaveLeft = false, typed = false;
    const done = (r: Written) => this.end(note, r);
    const stored = async () => (await this.t.ctx.store.get<string>("leftover")).value ?? "";
    try {
      const before = await this.t.run<Messages>(messages, [{ id: to, mode: "written", after: 0, text }], 15_000);
      if (!before.ok) return done({ state: "not-sent", why: "changed", part: "storage", said: before.why });
      if (o.newerThan && before.newest && before.newest.id > o.newerThan) return done({ state: "not-sent", why: "newer" });
      const { parts: first, problem, part, tries } = await this.open(to, { step });
      Object.assign(note, { tries, seenParts: partsOf(first) });
      if (problem) return done({ state: "not-sent", why: problem, ...(part ? { part } : {}) });
      // From now on Real Browser lets out exactly this message, to exactly this chat.
      write = (await this.t.browser<{ id: string }>("write.start", { to, text })).id;
      // A draft of the user may come a moment later than the box.
      const old = await stored();
      let p = first;
      for (let since = this.t.now(); this.t.now() - since < SETTLE_MS;) { await this.t.sleep(POLL_MS); const next = await this.at(to, text, old); if (next.box !== p.box) since = this.t.now(); p = next; if (p.box === "other") break; }
      const clear = async () => { await this.at(to, text, old, "focus"); await this.t.browser("write.clear", { id: write }); return (await this.until(2000, () => this.at(to, text, old), x => x.box === "empty")).box === "empty"; };
      if (p.box === "old" || p.box === "ours") { if (!await clear()) return done({ state: "not-sent", why: "draft" }); }
      else if (p.box !== "empty") return done({ state: "not-sent", why: p.box === "none" ? "changed" : "draft", ...(p.box === "none" ? { part: "box" as const } : {}) });
      if (!(await this.at(to, text, "", "focus")).did) return done({ state: "not-sent", why: "changed", part: "focus" });
      // From here on there may be a text of ours in the box, also after a restart.
      await this.t.ctx.store.commit({ changes: [{ key: "leftover", value: text }] });
      typed = true;
      await this.t.browser("write.type", { id: write });
      p = await this.until(FILL_MS, () => this.at(to, text), x => x.box === "ours" && x.sendOn);
      step("typed");
      if (p.box !== "ours" || !p.sendOn) {
        const kept = p.box === "ours" || p.box === "part" ? !await clear() : true;
        if (!kept) typed = false;
        return done(p.box === "ours" ? { state: "not-sent", why: "changed", part: p.sends === 1 ? "send-off" : "send-button" } : { state: "not-sent", why: "not-filled" });
      }
      if (o.may && !await o.may()) { if (await clear()) typed = false; return done({ state: "not-sent", why: "held" }); }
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
        if (g.stopped && !g.passed) { if (await clear()) typed = false; return done({ state: "not-sent", why: "stopped", said: g.why ?? undefined }); }
        // Teams said no.
        if (g.status !== null && g.status >= 400 && g.status < 500) { typed = false; return done({ state: "not-sent", why: "failed", said: `Teams answered ${g.status}` }); }
        if (this.t.now() >= end) return done({ state: "unknown" });
        await this.t.sleep(POLL_MS * 2);
      }
    } catch (error) {
      return done(mayHaveLeft ? { state: "unknown", said: "interrupted" } : this.failed(error));
    } finally {
      if (write) await this.t.browser("write.state", { id: write, end: true }).catch(() => undefined);
      if (!typed) await this.t.ctx.store.commit({ changes: [{ key: "leftover", value: null }] }).catch(() => undefined);
      await this.leave();
    }
  }
}

/** The channel's list of posts, a little further up. Runs in the page. */
function olderPosts() { const v = document.querySelector<HTMLElement>("[data-tid=channel-pane-viewport]"); if (v) { v.scrollTop = 0; v.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })); } }
const partsOf = (p: Parts) => `chat buttons ${p.chatApp}, lines ${p.lines}/${p.line}, headers ${p.headers} (${p.whose}), panes ${p.panes}, boxes ${p.boxes}, send ${p.sends}${p.sendOn ? " on" : ""}, box ${p.box === "other" ? "has something" : p.box}${p.post ? ", post" : ""}${p.replies ? `, reply ${p.replies}` : ""}`;
const triesOf = (l: Try[]) => l.map(t => `${t.way}: ${t.end} ${(t.ms / 1000).toFixed(1)} s`).join("; ");
/** One note in one line. */
export const lineOf = (n: WriteNote) => [`${n.what} (${n.kind}): ${n.state}`, n.why, n.part, n.said, triesOf(n.tries), n.seenParts, n.steps.length ? n.steps.map(([s, ms]) => `${s} ${(ms / 1000).toFixed(1)} s`).join(", ") : "", n.what === "send" || n.what === "mark" ? `let out ${n.passed}, stopped ${n.stopped}, answer ${n.status ?? "none"}${n.what === "send" ? `, found ${n.seen}` : ""}` : ""].filter(Boolean).join("; ");
