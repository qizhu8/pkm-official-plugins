/**
 * pkm.voice: PKM speaks and listens. What needs the user, what finished or failed, a text read aloud: shortened by rules
 * (`core/brief.ts`), spoken on the user's computer (`outputs.ts`). And a voice call with a Chat or a room, on a page in the
 * user's browser (`calls.ts`), the only place with a microphone. Everything is computed on the user's own machines.
 *
 * `pkm.speech` v1 for other plugins: text → sound (`synthesize`), sound → text (`transcribe`), `voices`, `status`.
 * `pkm.voice` v1: `announce` for other plugins (after the user's yes, once for each), the rest for the user only.
 */
import { definePlugin, isLocalUser, PkmCallError, setupProvider, type CallInfo, type Localized, type PkmEvent, type PluginContext } from "@pkm/sdk";
import path from "node:path";
import { Announcer, type Output, type Speech, within } from "./core/announcer.js";
import { cut, type Item, type Kind, type Lang, languageOf, secret, toRead } from "./core/brief.js";
import { plain } from "./core/text.js";
import { Calls, lookOf } from "./calls.js";
import type { CallTools } from "./call.js";
import { Engine } from "./engine/client.js";
import { ChatCallee, nameOf, RoomCallee, type Member, type Target } from "./minds.js";
import { Here, type Machine, machines, OtherMachine, Windows } from "./outputs.js";
import { bytesOf, install, installed, mb, partsFor, pathsFor, possible, remove, type Use } from "./parts.js";
import { Sources } from "./sources.js";
import { earPaths, langFor, localPaths, LocalVoice, MacHost, pick, type Player, type Voice, type VoiceInfo, WindowsHost } from "./voices.js";
import { fromWav, msOf, resample, toWav, type Pcm } from "./wav.js";

export interface Settings {
  on: boolean; silent: boolean; needs: boolean; done: boolean; others: boolean; machines: boolean;
  quiet: { from: string; to: string } | null; speed: number; volume: number; voice: "auto" | "system" | "local"; where: string;
  chats: Array<{ id: string; title: string }>;
}
const DEFAULTS: Settings = { on: false, silent: false, needs: true, done: true, others: true, machines: true, quiet: { from: "22:00", to: "08:00" }, speed: 1, volume: 1, voice: "auto", where: "auto", chats: [] };
interface Source { id: string; label: string; state: "pending" | "allowed" | "blocked"; approval?: string }
const PER_MINUTE = 6;

export interface Options { platform?: NodeJS.Platform; host?: (Voice & Player) | null; engine?: Engine; ears?: Engine; takeBackMs?: number; holdMs?: number; fetch?: typeof fetch; machines?: () => Promise<Machine[]>; joinMs?: number; windowTimes?: { take: number; start: number; silent: number } }
let options: Options = {};
/** For tests. */
export const useOptions = (o: Options) => { options = o; };
export { Announcer, within } from "./core/announcer.js";
export { firstSentence, joined, secret, toRead } from "./core/brief.js";
export { plain, Sentences } from "./core/text.js";
export { speakNumbers } from "./core/numbers.js";
export { Front } from "./engine/front.js";
export { Engine } from "./engine/client.js";
export { Call, delays } from "./call.js";
export { lookOf, PORTS } from "./calls.js";
export { Conversation, echo } from "./core/conversation.js";
export { pauseFor, TURN, TurnTaker } from "./core/turns.js";
export { Listener, tidy, WINDOW } from "./engine/listen.js";
export { ChatCallee, RoomCallee } from "./minds.js";
export { Here, OtherMachine, Windows } from "./outputs.js";
export { bytesOf, catalog, install, partsFor, remove, untar } from "./parts.js";
export { MacHost, pick, WindowsHost } from "./voices.js";
export { fromWav, louder, toWav } from "./wav.js";

export class Service {
  settings: Settings = DEFAULTS;
  private sources: Source[] = [];
  private readonly recent = new Map<string, number[]>();
  readonly host: (Voice & Player) | null;
  readonly local: LocalVoice;
  /** Listening: a process of its own, only during a call or a `transcribe`. */
  readonly ears: Engine;
  readonly calls: Calls;
  readonly windows: Windows;
  readonly announcer: Announcer;
  readonly events: Sources;
  private hostProblem: string | null = null;
  private machinesNow: { at: number; list: Machine[] } = { at: 0, list: [] };
  /** From the start of an announcement to its first sound, the last one. For the page, and to measure. */
  firstSoundMs: number | null = null;
  private loaded: Promise<void> | null = null;

  constructor(readonly ctx: PluginContext) {
    const platform = options.platform ?? process.platform, dist = path.join(ctx.pluginDir, "dist");
    this.host = options.host !== undefined ? options.host : platform === "win32" ? new WindowsHost(path.join(dist, "voice.ps1")) : platform === "darwin" ? new MacHost(path.join(ctx.dataDir, "now")) : null;
    this.local = new LocalVoice(options.engine ?? new Engine(path.join(dist, "engine.js"), () => localPaths(ctx), line => ctx.log.warn(line)));
    this.ears = options.ears ?? new Engine(path.join(dist, "engine.js"), () => earPaths(ctx), line => ctx.log.warn(line));
    this.calls = new Calls(ctx, { tools: () => this.callTools(), voiceReady: () => this.canSpeak(), warm: () => this.warm(), takeBackMs: options.takeBackMs, holdMs: options.holdMs });
    const first = (ms: number) => { this.firstSoundMs = Math.round(ms); };
    this.windows = new Windows((topic, payload) => void ctx.publish(topic, payload, { durable: false }).catch(() => undefined),
      { local: () => this.hasLocal() && this.settings.voice !== "system", wav: async text => toWav(await this.local.speak(text, { speed: this.settings.speed })).toString("base64"), speed: () => this.settings.speed, volume: () => this.settings.volume }, options.windowTimes, first);
    this.announcer = new Announcer({
      manners: () => this.settings, outputs: s => this.outputs(s, first), inCall: async () => this.calls.active ? true : this.host ? this.host.micInUse() : null, joinMs: options.joinMs,
      changed: () => void ctx.publish("voice.state", {}, { durable: false }).catch(() => undefined),
    });
    this.events = new Sources(ctx, () => this.uiLang(), item => this.add(item), key => this.announcer.drop(key));
  }

  /** While others may still join the sentence, the local voice gets ready: two seconds less until the first sound. */
  private add(item: Item) {
    const taken = this.announcer.add(item);
    if (taken === "queued" && !this.host && this.hasLocal() && this.settings.voice !== "system" && !this.machinesNow.list.some(m => m.online)) void this.local.engine.start().catch(() => undefined);
    return taken;
  }

  load(): Promise<void> {
    return this.loaded ??= (async () => {
      const [s, src] = await Promise.all([this.ctx.store.get<Partial<Settings>>("settings"), this.ctx.store.get<Source[]>("sources")]);
      this.settings = { ...DEFAULTS, ...(s.value ?? {}) };
      this.sources = src.value ?? [];
    })();
  }
  async uiLang(): Promise<Lang | null> {
    const v = await this.ctx.call<{ value?: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 5000 }).catch(() => ({ value: "auto" }));
    return typeof v.value === "string" && v.value !== "auto" ? v.value.toLowerCase().startsWith("zh") ? "zh" : "en" : null;
  }
  hasLocal() { return options.engine ? true : !!localPaths(this.ctx); }
  hasEars() { return options.ears ? true : !!earPaths(this.ctx); }

  // ---- a call -------------------------------------------------------------------------------------------------------
  /** The same voices as for announcements; the sound goes to the call page, where the user talks. */
  private callTools(): CallTools {
    return { ear: this.hasEars() ? this.ears : null, voice: {
      speak: async (text, group, on) => { const v = await this.voiceFor(text); if (v === this.local) return this.local.stream(text, group, this.settings.speed, on); const s = await v.speak(text, { speed: this.settings.speed }); on(s.pcm, s.rate); },
      hush: group => this.local.engine.hush(group) } };
  }
  private async canSpeak() { return (await this.voices()).length > 0; }
  /** The user opened the page: the models take two seconds to load. */
  private warm() {
    if (this.hasEars()) void this.ears.start().catch(() => undefined);
    void this.voiceFor("好").then(async v => { if (v === this.local) await this.local.engine.start(); }).catch(() => undefined);
  }
  /** Who can be called now. */
  async partners() {
    const [chats, rooms] = await Promise.all([
      this.ctx.call<any>("pkm.chat", "list", {}).then(r => (r.chats as any[]).filter(c => !c.trashedAt && !c.worker).slice(0, 60).map(c => ({ id: String(c.id), title: String(c.title ?? "") })), () => null),
      this.ctx.call<any>("pkm.chatroom", "rooms.overview", {}).then(r => Promise.all((r.connections as any[]).slice(0, 20).map(async c => ({ id: String(c.connection), name: String(c.room), members: (await this.ctx.call<{ members: Member[] }>("pkm.chatroom", "members.list", { connection: c.connection }).catch(() => ({ members: [] as Member[] }))).members
        .filter(m => m.participantId !== c.participantId && nameOf(m) !== c.user && m.present !== false).map(m => ({ name: nameOf(m), agent: m.kind === "agent" })) }))), () => [])]);
    return { chats, rooms };
  }
  async openCall(p: Record<string, unknown>) {
    const raw = (p.target ?? {}) as { kind?: unknown; id?: unknown; member?: unknown }, id = str(raw.id, 200), zh = (await this.uiLang() ?? (String(p.locale ?? "").startsWith("zh") ? "zh" : "en")) === "zh";
    if (raw.kind !== "room" && raw.kind !== "chat" || raw.kind === "room" && !id) throw new PkmCallError("failed", "target: a Chat or a room", "invalid");
    const who = await this.partners(), at = new Date().toLocaleString(zh ? "zh-CN" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    if (raw.kind === "chat" && !who.chats) throw new PkmCallError("failed", "PKM Chat is not there.", "no-chat");
    const target: Target = raw.kind === "room" ? { kind: "room", id, ...(str(raw.member, 200) ? { member: str(raw.member, 200) } : {}) } : { kind: "chat", ...(id ? { id } : {}) };
    const name = target.kind === "room" ? who.rooms.find(r => r.id === id)?.name : id ? who.chats!.find(c => c.id === id)?.title || (await this.ctx.call<any>("pkm.chat", "get", { chatId: id, light: true })).chat.title : zh ? `通话 ${at}` : `Call, ${at}`;
    if (!name) throw new PkmCallError("failed", "It is not there any more.", "gone");
    return this.calls.open(target, String(name), lookOf(p.look), str(p.locale, 20) || (zh ? "zh-hans" : "en"));
  }
  callState() { const parts = partsFor("listen"), have = this.hasEars(); return { ...this.calls.state(), listen: { installed: have, available: possible(), megabytes: mb(bytesOf(have ? parts : parts.filter(x => !installed(this.ctx, x)))) } }; }
  async transcribe(wav: Buffer) {
    if (!this.hasEars()) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
    const sound = fromWav(wav), r = await this.ears.read(sound.rate === 16_000 ? sound.pcm : resample(sound, 16_000));
    return { text: r.text, ms: Math.round(msOf(sound)), tookMs: r.ms };
  }

  // ---- the voice ---------------------------------------------------------------------------------------------------
  /** The voice for this text here: the chosen one, else the one that can. */
  private async voiceFor(text: string): Promise<Voice> {
    const local = this.hasLocal() ? this.local : null;
    if (this.settings.voice === "local" && local) return local;
    if (this.host) {
      try { if (pick(await this.host.voices(), text)) { this.hostProblem = null; return this.host; } } catch (error) { this.hostProblem = (error as Error).message; }
    }
    if (local) return local;
    throw new PkmCallError("failed", this.host ? `This computer has no voice for ${langFor(text) === "zh" ? "Chinese" : "English"}. Get the local voice in Settings › Voice.` : "No voice is set up on this computer. Get one in Settings › Voice.", "needs-setup");
  }
  async synth(text: string, speed = this.settings.speed, voice?: string): Promise<Pcm> {
    if (voice === "local" && this.hasLocal()) return this.local.speak(text, { speed });
    return (await this.voiceFor(text)).speak(text, { speed, voice });
  }
  async voices(): Promise<VoiceInfo[]> { return [...this.host ? await this.host.voices().catch(() => []) : [], ...this.hasLocal() ? await this.local.voices() : []]; }

  // ---- where -------------------------------------------------------------------------------------------------------
  async machines(fresh = false): Promise<Machine[]> {
    if (fresh || Date.now() - this.machinesNow.at > 30_000) this.machinesNow = { at: Date.now(), list: await (options.machines ?? (() => machines(this.ctx)))() };
    return this.machinesNow.list;
  }
  private async outputs(speech: Speech, first: (ms: number) => void): Promise<Output[]> {
    const here = this.host ? [new Here(this.host, { speak: t => this.synth(t), volume: () => this.settings.volume }, first)] : [], where = this.settings.where;
    // The button was pressed in a window: the user is there.
    if (speech.window) return [this.windows, ...here];
    if (where === "here") return here;
    if (where === "window") return [this.windows];
    const all = (await this.machines()).filter(m => m.online);
    if (where.startsWith("machine:")) return all.filter(m => m.hostId === where.slice(8)).map(m => new OtherMachine(this.ctx, m));
    // This is the user's own computer: here. A server: the user's computer, then a PKM window.
    return here.length ? [...here, this.windows] : [...all.filter(m => /win|mac|darwin/i.test(m.os ?? "")).slice(0, 1).map(m => new OtherMachine(this.ctx, m)), this.windows];
  }

  // ---- other plugins and agents -----------------------------------------------------------------------------------
  private async sourceOf(call: CallInfo): Promise<{ id: string; label: string } | null> {
    if (isLocalUser(call)) return null;
    const actor = call.actor ?? "", origin = call.origin && !call.origin.startsWith("plugin:") && !call.origin.startsWith("user:") ? call.origin : null;
    // An agent behind a plugin stays that agent: no plugin lends it its yes.
    const id = (origin ?? (call.caller ? `plugin:${call.caller}` : actor)).split("/")[0];
    if (!/^(?:plugin|mcp|agent|program):/.test(id)) throw new PkmCallError("rejected", "Only you, your plugins and your agents may let PKM speak.", "user-only");
    return { id, label: id.slice(id.indexOf(":") + 1) };
  }
  private save() { return this.ctx.store.commit({ changes: [{ key: "sources", value: this.sources }] }); }
  async announce(p: Record<string, unknown>, call: CallInfo): Promise<{ state: string; approval?: string }> {
    const raw = typeof p.text === "string" ? p.text.trim() : "";
    if (!raw || raw.length > 600) throw new PkmCallError("failed", "text: 1 to 600 characters", "invalid");
    if (secret(raw)) throw new PkmCallError("failed", "The text looks like it has a key or a password in it. It is not said.", "secret");
    const source = await this.sourceOf(call);
    if (!this.settings.on) return { state: "off" };
    if (source) {
      if (!this.settings.others) return { state: "off" };
      const s = this.sources.find(x => x.id === source.id);
      if (s?.state === "blocked") return { state: "blocked" };
      if (s?.state !== "allowed") return this.ask(source, s);
      const now = Date.now(), last = (this.recent.get(source.id) ?? []).filter(t => now - t < 60_000);
      if (last.length >= PER_MINUTE) return { state: "limited" };
      this.recent.set(source.id, [...last, now]);
    }
    const kind = (["needs", "failed", "done"] as const).find(k => k === p.kind) ?? "say", text = cut(plain(raw.replace(/\s+/g, " ")).text, 160);
    if (!text) return { state: "nothing" };
    const key = `${source?.id ?? "you"}:${typeof p.key === "string" && p.key ? p.key.slice(0, 120) : text}`;
    return { state: this.add({ kind, key, text, lang: languageOf(text), at: Date.now(), ...(source ? { source: source.id } : {}) }) };
  }
  private async ask(source: { id: string; label: string }, known?: Source): Promise<{ state: string; approval?: string }> {
    if (known?.approval) return { state: "waiting-for-you", approval: known.approval };
    const who = source.id.startsWith("plugin:") ? `The plugin “${source.label}”` : `The agent or program “${source.label}”`;
    const a = await this.ctx.call<{ id: string }>("pkm.approvals", "request", { title: `${who} wants to speak through PKM`, action: "voice.source", resource: source.id, allowRemote: false, timeoutMs: 7 * 86_400_000,
      detail: { summary: `It may then say short sentences aloud on your computer, at most ${PER_MINUTE} a minute, not in quiet hours. You can take it back in Settings › Voice.` }, operationId: `voice-source:${source.id}` });
    this.sources = [...this.sources.filter(s => s.id !== source.id), { ...source, state: "pending", approval: a.id }];
    await this.save();
    return { state: "waiting-for-you", approval: a.id };
  }
  async decided(event: PkmEvent) {
    const a = event.payload as { id?: string; state?: string; owner?: string } | undefined, s = a && this.sources.find(x => x.approval === a.id);
    if (event.kind !== "event" || !s || a!.owner !== this.ctx.id || a!.state === "pending") return;
    this.sources = a!.state === "approved" ? this.sources.map(x => x === s ? { id: s.id, label: s.label, state: "allowed" } : x) : a!.state === "denied" ? this.sources.map(x => x === s ? { id: s.id, label: s.label, state: "blocked" } : x) : this.sources.filter(x => x !== s);
    await this.save();
  }
  async source(id: string, state: string) {
    this.sources = state === "forget" ? this.sources.filter(s => s.id !== id) : this.sources.map(s => s.id === id && (state === "allowed" || state === "blocked") ? { id: s.id, label: s.label, state } : s);
    await this.save();
  }

  // ---- from another machine ----------------------------------------------------------------------------------------
  private readonly theirs = new Map<string, string>();
  fromMachine(p: Record<string, unknown>): { state: string } {
    const peer = (p.portalPeer as { hostId: string }).hostId, id = `${peer}:${String(p.id ?? "").slice(0, 80)}`;
    if (p.op === "stop") { if (this.theirs.has(id)) { this.theirs.delete(id); this.announcer.stop(); } return { state: "taken" }; }
    const m = this.settings;
    if (!m.on || !m.machines || !this.host) return { state: "off" };
    if (m.silent) return { state: "silent" };
    const sentences = (Array.isArray(p.sentences) ? p.sentences : []).filter((s): s is string => typeof s === "string" && !!s.trim()).slice(0, 2000).map(s => s.slice(0, 600)), lang: Lang = p.lang === "zh" ? "zh" : "en";
    if (!sentences.length) return { state: "known" };
    if (this.theirs.size > 200) this.theirs.clear();
    this.theirs.set(id, "");
    if (p.kind === "reading") { void this.announcer.read(sentences, lang, typeof p.title === "string" ? { title: p.title.slice(0, 200) } : {}); return { state: "taken" }; }
    const keys = (Array.isArray(p.keys) ? p.keys : []).map(String), state = this.announcer.add({ kind: "say", key: keys.length === 1 ? keys[0].slice(0, 200) : id, text: sentences.join(" "), lang, at: Date.now(), source: peer });
    return { state: state === "queued" ? "taken" : state };
  }

  // ---- the user -----------------------------------------------------------------------------------------------------
  async set(p: Record<string, unknown>) {
    const next = { ...this.settings }, wasOn = next.on && next.needs;
    for (const k of ["on", "silent", "needs", "done", "others", "machines"] as const) if (typeof p[k] === "boolean") next[k] = p[k];
    if (p.quiet === null) next.quiet = null;
    else if (p.quiet) { const q = p.quiet as { from?: unknown; to?: unknown }, ok = (t: unknown): t is string => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t); if (!ok(q.from) || !ok(q.to)) throw new PkmCallError("failed", "quiet hours: from and to as HH:MM", "invalid"); next.quiet = { from: q.from, to: q.to }; }
    if (typeof p.speed === "number") next.speed = Math.min(2, Math.max(0.6, p.speed));
    if (typeof p.volume === "number") next.volume = Math.min(1, Math.max(0.1, p.volume));
    if (p.voice === "auto" || p.voice === "system" || p.voice === "local") next.voice = p.voice;
    if (typeof p.where === "string" && /^(?:auto|here|window|machine:[\w.:-]{1,100})$/.test(p.where)) next.where = p.where;
    if (p.chat && typeof p.chat === "object") { const c = p.chat as { id?: unknown; title?: unknown; on?: unknown }, id = String(c.id ?? "").slice(0, 128); next.chats = [...next.chats.filter(x => x.id !== id), ...(c.on === true && id ? [{ id, title: String(c.title ?? "").slice(0, 200) }] : [])].slice(-20); }
    this.settings = next;
    await this.ctx.store.commit({ changes: [{ key: "settings", value: next }] });
    if (!next.on || next.silent) this.announcer.silence();
    // What waited before is on the screen already: only new things are told.
    if (next.on && next.needs && !wasOn) await this.events.needs(true);
    return this.state();
  }
  async read(text: string, more: { title?: string; window?: string }) {
    const { sentences, lang } = toRead(text);
    if (!sentences.length) throw new PkmCallError("failed", "There is nothing to read aloud in this text.", "nothing");
    // Answers at once; the state tells the rest.
    void this.announcer.read(sentences, lang, more).then(e => { if (e === "nowhere") this.ctx.log.warn("nothing could read the text aloud"); });
    return { sentences: sentences.length };
  }
  async test(window?: string) {
    const zh = (await this.uiLang() ?? "en") === "zh";
    const ended = await this.announcer.read([zh ? "你好，我是 PKM。有事需要你的时候，我会这样告诉你。" : "Hello, this is PKM. I will tell you like this when something needs you."], zh ? "zh" : "en", window ? { window } : {});
    return { ended, where: this.announcer.lastWhere, needsClick: this.windows.needsClick, firstSoundMs: this.firstSoundMs };
  }
  async state() {
    const parts = partsFor("voice"), missing = parts.filter(p => !installed(this.ctx, p)), local = this.hasLocal();
    return {
      settings: this.settings, now: this.announcer.now, problem: this.announcer.problem, needsClick: this.windows.needsClick,
      here: this.host ? { voices: (await this.host.voices().catch(error => { this.hostProblem = (error as Error).message; return []; })).map(v => ({ name: v.name, langs: v.langs })), problem: this.hostProblem } : null,
      local: { installed: local, available: possible(), megabytes: mb(bytesOf(local ? parts : missing)) },
      call: this.callState(), machines: await this.machines(), sources: this.sources.map(({ id, label, state }) => ({ id, label, state })),
      quietNow: within(this.settings.quiet, new Date().getHours() * 60 + new Date().getMinutes()), microphone: this.host && process.platform === "win32" ? "known" : "unknown", firstSoundMs: this.firstSoundMs,
    };
  }
  /** What every PKM window shows while something is said. */
  /** What a Chat answers in a call was just said there. */
  inCallWith(chatId: unknown) { const c = this.calls.active?.callee; return c instanceof ChatCallee && c.id === chatId; }
  brief() { const now = this.announcer.now; return { now, silent: this.settings.silent, on: this.settings.on }; }
  async dispose() { this.announcer.silence(); await this.calls.close(); this.host?.stop(); this.local.stop(); this.ears.stop(); }
}

const services = new Map<string, Service>();
export async function serviceOf(ctx: PluginContext): Promise<Service> {
  let s = services.get(ctx.dataDir);
  if (!s || s.ctx !== ctx) { void s?.dispose(); services.set(ctx.dataDir, s = new Service(ctx)); }
  await s.load();
  return s;
}
type Params = Record<string, unknown>;
const user = (work: (s: Service, p: Params) => unknown) => async (p: unknown, ctx: PluginContext, call: CallInfo) => {
  // No agent, plugin or paired phone: they cannot make it read, switch it on, or lift its silence.
  if (!isLocalUser(call)) throw new PkmCallError("rejected", "Only you, in PKM on this computer, can do this.", "user-only");
  return work(await serviceOf(ctx), (p ?? {}) as Params);
};
const str = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max) : "";
const event = (work: (s: Service, e: PkmEvent) => unknown) => async (e: PkmEvent, ctx: PluginContext) => { const s = await serviceOf(ctx); if (s.settings.on && !s.settings.silent) await work(s, e); };
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
const bytesIn = async (stream: AsyncIterable<Uint8Array>) => { const parts: Uint8Array[] = []; for await (const part of stream) parts.push(part); return Buffer.concat(parts); };
/** One download of Set up. */
const step = (use: Use, have: Localized, renew: (s: Service) => void): Parameters<typeof setupProvider>[0][string] => ({
  async check(ctx) { return pathsFor(ctx, use) ? { done: true, detail: have } : possible() ? { done: false } : { done: false, problem: { message: L("There is none for this kind of computer.", "这种电脑没有可用的版本。") } }; },
  downloadBytes: async (_choice, ctx) => bytesOf(partsFor(use).filter(p => !installed(ctx, p))),
  async run({ context, signal, report }) {
    await install(context, partsFor(use), { signal, report: (done, total) => report(done, total, L(`${mb(done)} of ${mb(total)} MB`, `${mb(done)} / ${mb(total)} MB`)), fetch: options.fetch });
    renew(await serviceOf(context));
  },
});
/** Sound as it comes from another plugin (a meeting, a recording) → text. */
async function hearStream(s: Service, call: CallInfo) {
  if (!s.hasEars()) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
  await s.ears.start();
  const texts: string[] = [];
  let writing: Promise<unknown> = Promise.resolve(), odd: Uint8Array | null = null;
  const ear = s.ears.listen(e => { if (e.ev === "final" && e.text) texts.push(e.text); writing = writing.then(() => call.stream!.write(`${JSON.stringify(e)}\n`)).catch(() => undefined); }, "free");
  try {
    for await (const chunk of call.input!) { const all: Uint8Array = odd ? Buffer.concat([odd, chunk]) : chunk, even = all.length & ~1; odd = even < all.length ? all.slice(even) : null; ear.push(all.subarray(0, even)); }
    // Two seconds of silence end the last sentence.
    ear.push(new Uint8Array(64_000));
    await s.ears.memory();
    for (let i = 0, n = -1; i < 40 && n !== texts.length; i++) { n = texts.length; await new Promise(r => setTimeout(r, 1200)); }
    await writing;
    return { text: texts.join(" ") };
  } finally { ear.close(); }
}

export default definePlugin({
  async activate(ctx) { await serviceOf(ctx); },
  async deactivate(ctx?: PluginContext) { for (const [dir, s] of services) if (!ctx || dir === ctx.dataDir) { services.delete(dir); await s.dispose(); } },
  capabilities: {
    "pkm.speech": {
      async synthesize(p, ctx, call) {
        const a = (p ?? {}) as Params, text = str(a.text, 5001).trim();
        if (!text || text.length > 5000) throw new PkmCallError("failed", "text: 1 to 5000 characters", "invalid");
        if (a.format !== undefined && a.format !== "wav") throw new PkmCallError("failed", "format: wav", "invalid");
        const s = await serviceOf(ctx), { sentences } = toRead(text), sounds: Pcm[] = [];
        for (const sentence of sentences) { if (call.signal?.aborted) throw new PkmCallError("cancelled", "cancelled"); sounds.push(await s.synth(sentence, typeof a.speed === "number" ? Math.min(2, Math.max(0.6, a.speed)) : 1, str(a.voice, 300) || undefined)); }
        if (!sounds.length) throw new PkmCallError("failed", "There is nothing to say in this text.", "nothing");
        // Two system voices may have two rates (Chinese and English): the first one's counts, the others are fitted.
        const rate = sounds[0].rate, whole = { pcm: Buffer.concat(sounds.map(x => x.rate === rate ? x.pcm : resample(x, rate))), rate };
        const blob = await ctx.blobs.create(toWav(whole), { memory: true, ttlMs: 60_000 }).catch(() => ctx.blobs.create(toWav(whole)));
        return { blob, mime: "audio/wav", rate, ms: Math.round(msOf(whole)) };
      },
      /** `{ blob | base64 }` (WAV, 16 bit, at most ten minutes) → `{ text, ms, tookMs }`; as a duplex call: 16 kHz mono 16-bit sound in, NDJSON `{ ev: "start" | "partial" | "final", text? }` out. */
      async transcribe(p, ctx, call) {
        const a = (p ?? {}) as Params, s = await serviceOf(ctx);
        if (call.input && call.stream) return hearStream(s, call);
        const wav = typeof a.base64 === "string" ? Buffer.from(a.base64, "base64") : a.blob ? await bytesIn(ctx.blobs.read(a.blob as never)) : null;
        if (!wav?.length || wav.length > 60e6) throw new PkmCallError("failed", "blob or base64: a WAV file of at most 60 MB", "invalid");
        try { return await s.transcribe(wav); } catch (error) { throw error instanceof PkmCallError ? error : new PkmCallError("failed", (error as Error).message, "invalid"); }
      },
      voices: async (_p, ctx) => ({ voices: await (await serviceOf(ctx)).voices() }),
      status: async (_p, ctx) => { const s = await serviceOf(ctx), voices = await s.voices(); return { ready: voices.length > 0, languages: [...new Set(voices.flatMap(v => v.langs.map(l => l.slice(0, 2).toLowerCase())))].filter(l => l === "zh" || l === "en"), local: s.hasLocal(), transcribe: s.hasEars() }; },
    },
    "pkm.voice": {
      announce: async (p, ctx, call) => (await serviceOf(ctx)).announce((p ?? {}) as Params, call),
      state: user(s => s.state()),
      now: user(s => s.brief()),
      set: user((s, p) => s.set(p)),
      test: user((s, p) => s.test(str(p.window, 60) || undefined)),
      read: user((s, p) => s.read(str(p.text, 400_000), { ...(p.title ? { title: str(p.title, 200) } : {}), ...(p.window ? { window: str(p.window, 60) } : {}) })),
      stop: user(s => { s.announcer.stop(); return s.brief(); }),
      pause: user((s, p) => { s.announcer.pause(p.on !== false); return s.brief(); }),
      silence: user(async (s, p) => { await s.set({ silent: p.on !== false }); return s.brief(); }),
      source: user(async (s, p) => { await s.source(str(p.id, 200), str(p.state, 20)); return s.state(); }),
      chats: user(async s => ({ chats: ((await s.ctx.call<any>("pkm.chat", "list", {})).chats as any[]).filter(c => !c.trashedAt).slice(0, 60).map(c => ({ id: c.id, title: String(c.title ?? "") })) })),
      removeVoice: user(async s => { s.local.stop(); await remove(s.ctx, "voice"); return s.state(); }),
      removeListening: user(async s => { await s.calls.hangUp(); s.ears.stop(); await remove(s.ctx, "listen"); return s.state(); }),
      "call.partners": user(s => s.partners()),
      "call.open": user((s, p) => s.openCall(p)),
      "call.state": user(s => s.callState()),
      "call.end": user(async s => { await s.calls.hangUp(); return s.callState(); }),
      take: user((s, p) => s.windows.take(str(p.id, 80), str(p.window, 60), { audio: (p.can as Params)?.audio === true, langs: ((p.can as Params)?.langs as unknown[] ?? []).map(String).slice(0, 60) })),
      piece: user(async (s, p) => ({ piece: await s.windows.piece(str(p.id, 80), str(p.window, 60), Number(p.index)) })),
      report: user((s, p) => { s.windows.report(str(p.id, 80), str(p.window, 60), p.state === "started" ? "started" : p.state === "done" ? "done" : "failed", Number(p.index)); return {}; }),
    },
    "pkm.setup": setupProvider({
      voice: step("voice", L("The local voice is here.", "本地语音已就绪。"), s => s.local.stop()),
      listen: step("listen", L("PKM can listen.", "可以听你说话了。"), s => s.ears.stop()),
    }),
  },
  tools: {
    voice_say: async (args, ctx, call) => {
      const p = (args ?? {}) as Params, peer = p.portalPeer as { ownership?: string; hostId?: string } | undefined;
      const answer = (v: object, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
      if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || !peer.hostId) return answer({ state: "refused", message: "Only PKM on your own machines uses this." }, true);
      return answer((await serviceOf(ctx)).fromMachine(p));
    },
  },
  commands: {
    stop: async (_a, ctx, call) => { if (isLocalUser(call)) (await serviceOf(ctx)).announcer.stop(); return {}; },
    silence: async (_a, ctx, call) => { if (!isLocalUser(call)) return {}; const s = await serviceOf(ctx); await s.set({ silent: !s.settings.silent }); return { silent: s.settings.silent }; },
  },
  events: {
    "attention.changed": event((s, e) => s.settings.needs && e.kind === "event" ? s.events.needs() : undefined),
    "pkm.chatroom.message": (e: PkmEvent) => RoomCallee.event(e),
    "pkm.approval.changed": async (e, ctx) => { const s = await serviceOf(ctx), a = e.payload as { owner?: string; state?: string } | undefined;
      // A member's answer in a room is a message for others: it may wait for the user.
      if (e.kind === "event" && a?.owner === "pkm.outbound" && a.state === "pending" && s.calls.active?.callee.kind === "room") s.calls.active.talk.needsClick();
      await s.decided(e); if (s.settings.on && !s.settings.silent && s.settings.needs) s.events.approval(e); },
    "chat.session.idle": event((s, e) => s.inCallWith((e.payload as { sessionId?: unknown } | undefined)?.sessionId) ? undefined : s.events.chat(e, { done: s.settings.done, replies: new Set(s.settings.chats.map(c => c.id)), readReply: (title, text) => { const { sentences, lang } = toRead(text, 40); if (s.settings.quiet && within(s.settings.quiet, new Date().getHours() * 60 + new Date().getMinutes())) return; void s.announcer.read(sentences, lang, { title }); } })),
    "workflows.actions.run": event((s, e) => s.settings.done ? s.events.action(e) : undefined),
    "agent.session.message": event((s, e) => s.settings.done ? s.events.job(e) : undefined),
  },
});
export type { Kind, Speech };
