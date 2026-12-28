/**
 * The chats, channels and threads the user switched on, and what is new in them. Kept: the chosen ones (id, name, kind, how; of a
 * thread its first words as its name), and for seven days who wrote where and when. No other text, and never the chats that are off.
 */
import { createHash } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { attentionOf } from "@pkm/sdk/contracts/attention";
import type { Messages } from "./page.js";
import type { Chat, Kind, Look } from "./read.js";
import type { Auto } from "./rules.js";

const NEW = "pkm.teams/new", KEEP_MS = 7 * 86_400_000, MOST = 500, MOST_CHOSEN = 100;
/** Told only when it is still unread after this: whoever reads along in Teams is not told what they see. */
const UNREAD_MS = 12_000;
/** One notice for a chat until it was read, or this long: a busy group does not ring all the time. */
const QUIET_MS = 10 * 60_000;
/** Found this late (the computer slept): not news any more. */
const LATE_MS = 12 * 60 * 60_000;
const BLIND_MS = 3 * 60_000;

export type Mode = "tell" | "draft" | "auto";
/** What the user may set for one of them. `mention`: only what mentions the user; `all`: or the channel, the team, everybody. `scope`: of a channel all threads, or the user's. */
export interface How { mode: Mode; mention: boolean; all: boolean; scope: "mine" | "all"; auto?: Auto }
/** Before 0.5.0-beta.2 there was only "tell": then all of it is missing. */
export interface Chosen extends Partial<How> { name: string; kind: Kind; since: number; /** "Answer by PKM" from a version that could not send: waits for the user to start it. */ paused?: boolean; /** Time of the last message that is dealt with. */ last?: number; /** A new one was seen at. */ fresh?: number; /** The last notice, and its message. */ told?: { at: number; message: number } }
/** `chat`: the chosen one. `to`: where an answer goes, in a channel its thread. */
export interface Heard { chat: string; to?: string; name: string; kind: Kind; from: string; at: number }
export const THREAD = ";messageid=";
export const baseOf = (id: string) => id.split(THREAD)[0];
/** In busy places only mentions, until the user says otherwise. A thread was chosen by hand: all of it. */
/** Does the user want to hear of this message, by who is mentioned in it? */
export const wants = (how: Pick<How, "mention" | "all">, m: { me?: boolean; all?: boolean }) => !how.mention || m.me === true || how.all && m.all === true;
export const usual = (kind: Kind, thread: boolean): How => ({ mode: "tell", mention: kind !== "person" && !thread, all: false, scope: "mine" });
type Lang = "en" | "zh-hans";
const SAY = {
  en: (h: Heard) => h.kind === "person" ? `New message from ${h.name || h.from || "somebody"}` : `${h.from || "Somebody"} wrote in “${h.name}”`,
  "zh-hans": (h: Heard) => h.kind === "person" ? `${h.name || h.from || "有人"} 发来新消息` : `${h.from || "有人"} 在“${h.name}”中发了消息`,
};

export class Listener {
  private kept: { chosen: Record<string, Chosen>; heard: Heard[]; seen: number; /** Chosen with a version that can send. */ sends?: boolean } | null = null;
  constructor(private readonly ctx: PluginContext, private readonly now: () => number, private readonly changed: () => void) {}

  private async all() {
    if (!this.kept) {
      const k = (await this.ctx.store.get<NonNullable<Listener["kept"]>>("listen")).value ?? { chosen: {}, heard: [], seen: 0, sends: true };
      // Until 0.5.0-beta.2 nothing could be sent: it must not begin to answer people with an update.
      if (!k.sends) { for (const c of Object.values(k.chosen)) if (c.mode === "auto") c.paused = true; k.sends = true; await this.ctx.store.commit({ changes: [{ key: "listen", value: k }] }); }
      this.kept ??= k;
    }
    return this.kept;
  }
  /** The user lets PKM answer in a paused chat, from now on. */
  async begin(id: string, yes: boolean) {
    const k = await this.all(), c = k.chosen[id];
    if (!c?.paused) return;
    delete c.paused;
    if (yes) { c.last = Math.max(c.last ?? 0, this.now()); delete c.fresh; } else c.mode = "tell";
    await this.save();
  }
  private save = () => this.ctx.store.commit({ changes: [{ key: "listen", value: this.kept }] });
  /** Of the chats and channels to look at. */
  async ids() { return [...new Set(Object.keys((await this.all()).chosen).map(baseOf))]; }
  /** Something was seen that is told only a little later. */
  async fresh() { return Object.values((await this.all()).chosen).some(c => c.fresh); }
  /** How the user wants it at a place: of a thread its own choice, else that of its channel. */
  async at(to: string): Promise<{ id: string; how: How; name: string; kind: Kind } | null> {
    const { chosen } = await this.all(), id = chosen[to] ? to : baseOf(to), c = chosen[id];
    return c ? { id, name: c.name, kind: c.kind, how: howOf(c) } : null;
  }

  /** `chat` null: off. Else with what is to change. */
  async put(id: string, chat: { name: string; kind: Kind } | null, how: Partial<How> = {}) {
    const k = await this.all();
    if (!chat) {
      delete k.chosen[id];
      k.heard = k.heard.filter(h => h.chat !== id);
    } else {
      if (!k.chosen[id] && Object.keys(k.chosen).length >= MOST_CHOSEN) throw new Error(`at most ${MOST_CHOSEN} chats`);
      k.chosen[id] = { ...(k.chosen[id] ?? { ...chat, since: this.now(), ...usual(chat.kind, id.includes(THREAD)) }), ...how };
      if (how.mode) delete k.chosen[id].paused;
    }
    await this.save();
    await this.notice();
  }
  /** A name may have changed since. */
  async rename(list: Chat[]) {
    const k = await this.all();
    let some = false;
    for (const c of list) { const own = k.chosen[c.id]; if (own && c.name && own.name !== c.name) { own.name = c.name; some = true; } }
    if (some) await this.save();
  }
  /** Everything about chats goes. */
  async clear() { this.kept = { chosen: {}, heard: [], seen: 0, sends: true }; await this.save(); await this.notice(); }
  async forget() { const k = await this.all(); k.heard = []; await this.save(); await this.notice(); }
  /** The user looks at the page. */
  async seen() { const k = await this.all(); if (k.heard.some(h => h.at > k.seen)) { k.seen = this.now(); await this.save(); } await this.notice(); }

  /** Gives back what is new where an answer is to be written. `detail`: who wrote since then, without texts; read only where it matters. */
  async hear(looks: Look[], detail: (id: string, after: number) => Promise<Messages>): Promise<Heard[]> {
    const k = await this.all(), now = this.now(), told: Heard[] = [], draft: Heard[] = [];
    let some = false;
    for (const [id, c] of Object.entries(k.chosen)) {
      const l = looks.find(x => x.id === baseOf(id));
      if (!l?.at) continue;
      const how = howOf(c), channel = c.kind === "channel", done = (at = l.at) => { c.last = at; delete c.fresh; some = true; };
      if (c.last === undefined) { done(); continue; }
      if (l.at <= c.last) { if (c.fresh) { delete c.fresh; some = true; } continue; }
      // In a channel the newest message may be in another thread than the one that matters.
      if (!channel && l.mine || l.read >= l.at || now - l.at > LATE_MS) { done(); continue; }
      if (!c.fresh) { c.fresh = now; some = true; continue; }
      if (now - c.fresh < UNREAD_MS) continue;
      let news: Heard[] = [{ chat: id, name: c.name, kind: c.kind, from: l.from, at: l.at }];
      if (channel || how.mention) {
        const m = await detail(id, Math.max(c.last, l.read)).catch((): Messages => ({ ok: false, why: "failed" }));
        // Who is mentioned cannot be seen: after a while one notice too many is better than none.
        if (!m.ok) { if (now - c.fresh < BLIND_MS) continue; how.mode = "tell"; }
        else {
        const own = new Set(m.threads?.filter(t => t.mine).map(t => t.root)), last = new Map<string, Heard>();
        for (const x of m.list) {
          if (x.mine || now - x.id > LATE_MS || !wants(how, x)) continue;
          if (channel && !id.includes(THREAD) && (k.chosen[`${id}${THREAD}${x.root}`] || how.scope === "mine" && !own.has(x.root!) && !x.me)) continue;
          const to = channel ? `${baseOf(id)}${THREAD}${x.root}` : id;
          last.set(to, { chat: id, ...(to === id ? {} : { to }), name: c.name, kind: c.kind, from: x.from || l.from, at: x.id });
        }
        // Whoever wrote there after it has seen it.
        news = [...last].filter(([, h]) => !m.list.some(x => x.mine && x.id > h.at && (!x.root || h.to === undefined || h.to.endsWith(`${THREAD}${x.root}`)))).map(([, h]) => h).slice(-5);
        done(Math.max(l.at, m.newest?.id ?? 0));
        if (!news.length) continue;
        }
      }
      if (c.fresh) done();
      const h = news.at(-1)!;
      k.heard.unshift(...news);
      if (how.mode !== "tell") draft.push(...news);
      const quiet = c.told && l.read < c.told.message && now - c.told.at < QUIET_MS;
      if (!quiet) { c.told = { at: now, message: h.at }; told.push(h); }
    }
    const old = k.heard.length;
    k.heard = k.heard.filter(h => now - h.at < KEEP_MS).slice(0, MOST);
    if (!some && k.heard.length === old) return draft;
    await this.save();
    if (told.length) { await this.notice(); for (const h of told.slice(0, 3)) await this.phone(h); }
    this.changed();
    return draft;
  }

  /** The mark on the Teams page, for what came since the user looked. Other plugins and agents can read such marks: only a number. */
  private async notice() {
    const k = await this.all(), fresh = k.heard.filter(h => h.at > k.seen), needs = attentionOf(this.ctx);
    if (!fresh.length) return needs.clear(NEW);
    await needs.raise({ key: NEW, view: "pkm.teams/teams", surface: "auto", severity: "info", count: fresh.length,
      reason: { en: "New in the Teams chats you chose", "zh-hans": "你选择的 Teams 聊天有新消息" } });
  }
  private async phone(h: Heard) {
    const { value } = await this.ctx.call<{ value?: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 5000 }).catch(() => ({ value: "en" }));
    const lang: Lang = /^zh/i.test(String(value)) ? "zh-hans" : "en";
    const requestId = `teams-${createHash("sha256").update(`${h.chat} ${h.at}`).digest("hex").slice(0, 20)}`;
    // Without the plugin, a phone, or the user's OK for it there is no push. That is not an error.
    await this.ctx.call("pkm.notify.phone", "send", { title: "Teams", body: SAY[lang](h), group: "teams", requestId }, { deadlineMs: 30_000 }).catch(() => undefined);
  }

  async state() {
    const k = await this.all();
    return { chosen: Object.entries(k.chosen).map(([id, c]) => ({ id, name: c.name, kind: c.kind, thread: id.includes(THREAD), ...howOf(c), ...(c.paused ? { mode: "auto" as const, paused: true } : {}) })), heard: k.heard.slice(0, 50).map(({ chat: _, to: _t, ...h }) => h) };
  }
}
const howOf = (c: Chosen): How => ({ mode: c.paused ? "tell" : c.mode ?? "tell", mention: c.mention === true, all: c.all === true, scope: c.scope ?? "all", ...(c.auto ? { auto: c.auto } : {}) });
