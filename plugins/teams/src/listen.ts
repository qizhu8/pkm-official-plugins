/**
 * The chats the user switched on, and what is new in them: "Only tell me". Kept: the chosen chats (id, name, kind), and for
 * seven days who wrote where and when. Never a text, and never the chats that are off.
 */
import { createHash } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { attentionOf } from "@pkm/sdk/contracts/attention";
import type { Chat, Kind, Look } from "./read.js";

const NEW = "pkm.teams/new", KEEP_MS = 7 * 86_400_000, MOST = 500, MOST_CHOSEN = 100;
/** Told only when it is still unread after this: whoever reads along in Teams is not told what they see. */
const UNREAD_MS = 12_000;
/** One notice for a chat until it was read, or this long: a busy group does not ring all the time. */
const QUIET_MS = 10 * 60_000;
/** Found this late (the computer slept): not news any more. */
const LATE_MS = 12 * 60 * 60_000;

export interface Chosen { name: string; kind: Kind; since: number; /** Answers are drafted too; else only told. */ draft?: boolean; /** Time of the last message that is dealt with. */ last?: number; /** A new one was seen at. */ fresh?: number; /** The last notice, and its message. */ told?: { at: number; message: number } }
export interface Heard { chat: string; name: string; kind: Kind; from: string; at: number }
type Lang = "en" | "zh-hans";
const SAY = {
  en: (h: Heard) => h.kind === "person" ? `New message from ${h.name || h.from || "somebody"}` : `${h.from || "Somebody"} wrote in “${h.name}”`,
  "zh-hans": (h: Heard) => h.kind === "person" ? `${h.name || h.from || "有人"} 发来新消息` : `${h.from || "有人"} 在“${h.name}”中发了消息`,
};

export class Listener {
  private kept: { chosen: Record<string, Chosen>; heard: Heard[]; seen: number } | null = null;
  constructor(private readonly ctx: PluginContext, private readonly now: () => number, private readonly changed: () => void) {}

  private async all() { return this.kept ??= (await this.ctx.store.get<NonNullable<Listener["kept"]>>("listen")).value ?? { chosen: {}, heard: [], seen: 0 }; }
  private save = () => this.ctx.store.commit({ changes: [{ key: "listen", value: this.kept }] });
  async ids() { return Object.keys((await this.all()).chosen); }

  /** Which of the chosen ones get drafts. */
  async drafted() { return Object.entries((await this.all()).chosen).filter(([, c]) => c.draft).map(([id]) => id); }
  async put(id: string, chat: Chat | null, draft = false) {
    const k = await this.all();
    if (!chat) {
      delete k.chosen[id];
      k.heard = k.heard.filter(h => h.chat !== id);
    } else if (!k.chosen[id]) {
      if (Object.keys(k.chosen).length >= MOST_CHOSEN) throw new Error(`at most ${MOST_CHOSEN} chats`);
      k.chosen[id] = { name: chat.name, kind: chat.kind, since: this.now(), ...(draft ? { draft } : {}) };
    } else if (draft) k.chosen[id].draft = true;
    else delete k.chosen[id].draft;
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
  async clear() { this.kept = { chosen: {}, heard: [], seen: 0 }; await this.save(); await this.notice(); }
  async forget() { const k = await this.all(); k.heard = []; await this.save(); await this.notice(); }
  /** The user looks at the page. */
  async seen() { const k = await this.all(); if (k.heard.some(h => h.at > k.seen)) { k.seen = this.now(); await this.save(); } await this.notice(); }

  /** Gives back what is new in chats with drafts. */
  async hear(looks: Look[]): Promise<Heard[]> {
    const k = await this.all(), now = this.now(), told: Heard[] = [], draft: Heard[] = [];
    let some = false;
    for (const l of looks) {
      const c = k.chosen[l.id];
      if (!c || !l.at) continue;
      const done = () => { c.last = l.at; delete c.fresh; some = true; };
      if (c.last === undefined) { done(); continue; }
      if (l.at <= c.last) { if (c.fresh) { delete c.fresh; some = true; } continue; }
      if (l.mine || l.read >= l.at || now - l.at > LATE_MS) { done(); continue; }
      if (!c.fresh) { c.fresh = now; some = true; continue; }
      if (now - c.fresh < UNREAD_MS) continue;
      done();
      const h: Heard = { chat: l.id, name: c.name, kind: c.kind, from: l.from, at: l.at };
      k.heard.unshift(h);
      if (c.draft) draft.push(h);
      const quiet = c.told && l.read < c.told.message && now - c.told.at < QUIET_MS;
      if (!quiet) { c.told = { at: now, message: l.at }; told.push(h); }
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
    await needs.raise({ key: NEW, view: "pkm.teams/teams", severity: "info", count: fresh.length,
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
    return { chosen: Object.entries(k.chosen).map(([id, c]) => ({ id, name: c.name, kind: c.kind, mode: c.draft ? "draft" : "tell" })), heard: k.heard.slice(0, 50).map(({ chat: _, ...h }) => h) };
  }
}
