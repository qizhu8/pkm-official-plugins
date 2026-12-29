/**
 * The chats, channels and threads the user switched on, and what is new in them. Kept: the chosen ones (id, name, kind, how; of a
 * thread its first words as its name), and for seven days who wrote where and when. No other text, and never the chats that are off.
 *
 * A rule for a section of Teams' list holds for the chats that are in it now, also for those that come later; a chat's own choice goes first.
 * It never answers by itself: that is given for one chat at a time, and always with an end (`rules.ts`, `lasts`).
 */
import { createHash } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import { attentionOf } from "@pkm/sdk/contracts/attention";
import type { Messages } from "./page.js";
import type { Chat, Group, Kind, Look } from "./read.js";
import { pace } from "./pace.js";
import { lasts, termOf, type Auto, type Term } from "./rules.js";

const NEW = "pkm.teams/new", KEEP_MS = 7 * 86_400_000, MOST = 500, MOST_CHOSEN = 100, /** Together with those of sections. */ MOST_ALL = 200;
const ENDED = "pkm.teams/ended";
/** Told only when it is still unread after this: whoever reads along in Teams is not told what they see. */
const UNREAD_MS = pace(12_000);
/** One notice for a chat until it was read, or this long: a busy group does not ring all the time. */
const QUIET_MS = 10 * 60_000;
/** Found this late (the computer slept): not news any more. */
const LATE_MS = 12 * 60 * 60_000;
const BLIND_MS = 3 * 60_000;

export type Mode = "tell" | "draft" | "auto";
/** What the user may set for one of them. `mention`: only what mentions the user; `all`: or the channel, the team, everybody. `scope`: of a channel all threads, or the user's. */
export interface How { mode: Mode; mention: boolean; all: boolean; scope: "mine" | "all"; auto?: Auto;
  /** It was "Answer by PKM", and its time is over: a draft now. */ ended?: boolean }
/** Before 0.5.0-beta.2 there was only "tell": then all of it is missing. */
export interface Chosen extends Partial<How> { name: string; kind: Kind; since: number; /** "Answer by PKM" from a version that could not send: waits for the user to start it. */ paused?: boolean; /** Time of the last message that is dealt with. */ last?: number; /** A new one was seen at. */ fresh?: number; /** The last notice, and its message. */ told?: { at: number; message: number };
  /** Of "Answer by PKM": how long it may. */ term?: Term; /** The user was told that it ended. */ over?: boolean; /** From the rule of this section, not chosen by itself. */ section?: string }
/** `off`: chats in it that the user switched off all the same. `left`: more than PKM looks at. */
export interface Section { name: string; pinned?: boolean; mode: "tell" | "draft"; members: string[]; off: string[]; left?: number }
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
  private kept: { chosen: Record<string, Chosen>; heard: Heard[]; seen: number; /** Chosen with a version that can send. */ sends?: boolean; sections?: Record<string, Section>; /** Automatic answers from before there was an end got one; until the user has read that. */ given?: boolean } | null = null;
  constructor(private readonly ctx: PluginContext, private readonly now: () => number, private readonly changed: () => void) {}

  private async all() {
    if (!this.kept) {
      const k = (await this.ctx.store.get<NonNullable<Listener["kept"]>>("listen")).value ?? { chosen: {}, heard: [], seen: 0, sends: true };
      // Until 0.5.0-beta.2 nothing could be sent: it must not begin to answer people with an update.
      if (!k.sends) { for (const c of Object.values(k.chosen)) if (c.mode === "auto") c.paused = true; k.sends = true; await this.ctx.store.commit({ changes: [{ key: "listen", value: k }] }); }
      // Until 0.5.0-beta.3 automatic answers had no end: they get one, once. Noted apart: an old record that comes back later gets none, and does not answer.
      if (!(await this.ctx.store.get("terms")).value) {
        for (const c of Object.values(k.chosen)) if (c.mode === "auto" && !c.term && !c.paused) { c.term = termOf(this.now()); k.given = true; }
        await this.ctx.store.commit({ changes: [...(k.given ? [{ key: "listen", value: k }] : []), { key: "terms", value: { since: this.now() } }] });
      }
      this.kept ??= k;
    }
    return this.kept;
  }
  /** Automatic answers got an end at the update: does the user still have to read that? */
  async given() { return (await this.all()).given === true; }
  async read() { const k = await this.all(); if (k.given) { delete k.given; await this.save(); } }
  /** The user's click: from now, for so many days. */
  async extend(id: string, days: number): Promise<boolean> {
    const c = (await this.all()).chosen[id];
    if (c?.mode !== "auto" || c.paused) return false;
    c.term = termOf(this.now(), days);
    delete c.over;
    await this.save();
    await this.over();
    return true;
  }
  /** Those whose time is over: told once, each. */
  async ends(): Promise<string[]> {
    const over = Object.values((await this.all()).chosen).filter(c => c.mode === "auto" && !c.paused && !c.over && !lasts(c.term, this.now()));
    if (!over.length) return [];
    for (const c of over) c.over = true;
    await this.save();
    await this.over(over.map(c => c.name));
    this.changed();
    return over.map(c => c.name);
  }
  /** The mark in Needs You for it; without `names` it goes. */
  private async over(names: string[] = []) {
    const needs = attentionOf(this.ctx);
    if (!names.length) return needs.clear(ENDED);
    await needs.raise({ key: ENDED, view: "pkm.teams/teams", surface: "auto", severity: "info", count: names.length, localOnly: true, reason: { en: `PKM no longer answers by itself in ${names[0]}${names.length > 1 ? " and more" : ""}: the time is over`.slice(0, 200), "zh-hans": `期限已到，PKM 不再自动回复 ${names[0]}${names.length > 1 ? " 等" : ""}`.slice(0, 200) } });
  }

  // ---- sections of Teams' list ----------------------------------------------------------------------------------------------------

  async sections() { return (await this.all()).sections ?? {}; }
  /** What stands in the sections now is not what PKM knows. */
  async moved(groups: Group[]) { return Object.entries(await this.sections()).some(([id, s]) => (groups.find(g => g.id === id)?.ids ?? []).join() !== s.members.join()); }
  /** A rule for one section, or none. Gives back the chats PKM no longer looks at. */
  async rule(id: string, mode: "off" | "tell" | "draft", groups: Group[], chats: Chat[]): Promise<string[]> {
    const k = await this.all(), g = groups.find(g => g.id === id), all = k.sections ??= {};
    if (mode === "off") delete all[id]; else if (g) all[id] = { ...all[id] ?? { off: [], members: [] }, name: g.name, ...(g.pinned ? { pinned: true } : {}), mode };
    return this.follow(groups, chats);
  }
  /** Puts the rules on the chats that are in the sections now. The first section of a chat counts, in Teams' order. */
  async follow(groups: Group[], chats: Chat[]): Promise<string[]> {
    const k = await this.all(), all = k.sections ?? {}, by = new Map(chats.map(c => [c.id, c])), taken = new Set<string>(), order = Object.keys(all).toSorted((a, b) => groups.findIndex(g => g.id === a) - groups.findIndex(g => g.id === b));
    for (const id of order) {
      const s = all[id], g = groups.find(g => g.id === id);
      s.members = [...g?.ids ?? []];
      if (g) s.name = g.name;
      let left = 0;
      for (const chat of s.members) {
        const c = by.get(chat), had = k.chosen[chat];
        if (!c || taken.has(chat) || s.off.includes(chat) || had && !had.section) continue;
        if (!had && Object.keys(k.chosen).length >= MOST_ALL) { left++; continue; }
        taken.add(chat);
        k.chosen[chat] = { ...(had ?? { kind: c.kind, since: this.now(), ...usual(c.kind, false) }), name: c.name || had?.name || "", mode: s.mode, section: id };
      }
      if (left) s.left = left; else delete s.left;
    }
    const gone = Object.entries(k.chosen).filter(([id, c]) => c.section && !taken.has(id)).map(([id]) => id);
    for (const id of gone) delete k.chosen[id];
    k.heard = k.heard.filter(h => !gone.includes(h.chat));
    await this.save();
    await this.notice();
    this.changed();
    return gone;
  }
  /** One chat of a section: as the section again, or off although the section is on. */
  async apart(id: string, how: "section" | "off") {
    const k = await this.all();
    for (const s of Object.values(k.sections ?? {})) if (s.members.includes(id)) s.off = [...s.off.filter(x => x !== id), ...(how === "off" ? [id] : [])];
    if (how === "section" && k.chosen[id]) delete k.chosen[id];
    await this.save();
  }
  /** The user lets PKM answer in a paused chat, from now on. */
  async begin(id: string, yes: boolean) {
    const k = await this.all(), c = k.chosen[id];
    if (!c?.paused) return;
    delete c.paused;
    if (yes) { c.last = Math.max(c.last ?? 0, this.now()); delete c.fresh; c.term = termOf(this.now()); } else c.mode = "tell";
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
    return c ? { id, name: c.name, kind: c.kind, how: howOf(c, this.now()) } : null;
  }

  /** `chat` null: off. Else with what is to change. "Answer by PKM" begins its time here, and nothing but `extend` gives it more. */
  async put(id: string, chat: { name: string; kind: Kind } | null, how: Partial<How> = {}) {
    const k = await this.all();
    if (!chat) {
      delete k.chosen[id];
      k.heard = k.heard.filter(h => h.chat !== id);
    } else {
      if (!k.chosen[id] && Object.keys(k.chosen).length >= MOST_CHOSEN) throw new Error(`at most ${MOST_CHOSEN} chats`);
      const before = k.chosen[id], went = before?.mode === "auto" && !before.paused && lasts(before.term, this.now());
      k.chosen[id] = { ...(k.chosen[id] ?? { ...chat, since: this.now(), ...usual(chat.kind, id.includes(THREAD)) }), ...how };
      const c = k.chosen[id];
      delete c.section;
      if (how.mode) { delete c.paused; if (how.mode !== "auto") delete c.term; else if (!went) c.term = termOf(this.now()); delete c.over; }
    }
    for (const s of Object.values(k.sections ?? {})) s.off = s.off.filter(x => x !== id);
    await this.save();
    if (how.mode || !chat) await this.over();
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
  async seen() { await this.over(); const k = await this.all(); if (k.heard.some(h => h.at > k.seen)) { k.seen = this.now(); await this.save(); } await this.notice(); }

  /** Gives back what is new where an answer is to be written. `detail`: who wrote since then, without texts; read only where it matters. */
  async hear(looks: Look[], detail: (id: string, after: number) => Promise<Messages>): Promise<Heard[]> {
    const k = await this.all(), now = this.now(), told: Heard[] = [], draft: Heard[] = [];
    let some = false;
    for (const [id, c] of Object.entries(k.chosen)) {
      const l = looks.find(x => x.id === baseOf(id));
      if (!l?.at) continue;
      const how = howOf(c, now), channel = c.kind === "channel", done = (at = l.at) => { c.last = at; delete c.fresh; some = true; };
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
    return { chosen: Object.entries(k.chosen).map(([id, c]) => ({ id, name: c.name, kind: c.kind, thread: id.includes(THREAD), ...howOf(c, this.now()), ...(c.paused ? { mode: "auto" as const, paused: true } : {}), ...(c.mode === "auto" && !c.paused ? { until: c.term?.until ?? null } : {}), ...(c.section ? { section: c.section } : Object.values(k.sections ?? {}).some(s => s.members.includes(id)) ? { ruled: true } : {}) })),
      sections: Object.entries(k.sections ?? {}).map(([id, s]) => ({ id, name: s.name, pinned: s.pinned === true, mode: s.mode, n: s.members.length, off: s.off.filter(x => s.members.includes(x)), left: s.left ?? 0 })), heard: k.heard.slice(0, 50).map(({ chat: _, to: _t, ...h }) => h) };
  }
}
const howOf = (c: Chosen, now: number): How => ({ mode: c.paused ? "tell" : c.mode !== "auto" ? c.mode ?? "tell" : lasts(c.term, now) ? "auto" : "draft", ...(c.mode === "auto" && !c.paused && !lasts(c.term, now) ? { ended: true } : {}), mention: c.mention === true, all: c.all === true, scope: c.scope ?? "all", ...(c.auto ? { auto: c.auto } : {}) });
