/**
 * pkm.voice: PKM speaks. What needs the user, what finished or failed, a text read aloud. No microphone, no cloud, no
 * tokens: texts are shortened by rules (`core/brief.ts`) and spoken on the user's computer (`outputs.ts`).
 *
 * `pkm.speech` v1 for other plugins: text → sound (`synthesize`), `voices`, `status`. `pkm.voice` v1: `announce` for other
 * plugins (after the user's yes, once for each), the rest for the user's own page and PKM's windows.
 */
import { definePlugin, isLocalUser, PkmCallError, setupProvider, type CallInfo, type Localized, type PkmEvent, type PluginContext } from "@pkm/sdk";
import path from "node:path";
import { Announcer, type Output, type Speech, within } from "./core/announcer.js";
import { cut, type Item, type Kind, type Lang, languageOf, secret, toRead } from "./core/brief.js";
import { plain } from "./core/text.js";
import { Engine } from "./engine/client.js";
import { Here, type Machine, machines, OtherMachine, Windows } from "./outputs.js";
import { bytesOf, catalog, install, installed, mb, remove } from "./parts.js";
import { Sources } from "./sources.js";
import { langFor, localPaths, LocalVoice, MacHost, pick, type Player, type Voice, type VoiceInfo, WindowsHost } from "./voices.js";
import { msOf, toWav, type Pcm } from "./wav.js";

export interface Settings {
  on: boolean; silent: boolean; needs: boolean; done: boolean; others: boolean; machines: boolean;
  quiet: { from: string; to: string } | null; speed: number; volume: number; voice: "auto" | "system" | "local"; where: string;
  chats: Array<{ id: string; title: string }>;
}
const DEFAULTS: Settings = { on: false, silent: false, needs: true, done: true, others: true, machines: true, quiet: { from: "22:00", to: "08:00" }, speed: 1, volume: 1, voice: "auto", where: "auto", chats: [] };
interface Source { id: string; label: string; state: "pending" | "allowed" | "blocked"; approval?: string }
const PER_MINUTE = 6;

export interface Options { platform?: NodeJS.Platform; host?: (Voice & Player) | null; engine?: Engine; fetch?: typeof fetch; machines?: () => Promise<Machine[]>; joinMs?: number; windowTimes?: { take: number; start: number; silent: number } }
let options: Options = {};
/** For tests. */
export const useOptions = (o: Options) => { options = o; };
export { Announcer, within } from "./core/announcer.js";
export { firstSentence, joined, secret, toRead } from "./core/brief.js";
export { plain, Sentences } from "./core/text.js";
export { speakNumbers } from "./core/numbers.js";
export { Front } from "./engine/front.js";
export { Engine } from "./engine/client.js";
export { Here, OtherMachine, Windows } from "./outputs.js";
export { catalog, install, untar } from "./parts.js";
export { MacHost, pick, WindowsHost } from "./voices.js";
export { fromWav, louder, toWav } from "./wav.js";

export class Service {
  settings: Settings = DEFAULTS;
  private sources: Source[] = [];
  private readonly recent = new Map<string, number[]>();
  readonly host: (Voice & Player) | null;
  readonly local: LocalVoice;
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
    const first = (ms: number) => { this.firstSoundMs = Math.round(ms); };
    this.windows = new Windows((topic, payload) => void ctx.publish(topic, payload, { durable: false }).catch(() => undefined),
      { local: () => this.hasLocal() && this.settings.voice !== "system", wav: async text => toWav(await this.local.speak(text, { speed: this.settings.speed })).toString("base64"), speed: () => this.settings.speed, volume: () => this.settings.volume }, options.windowTimes, first);
    this.announcer = new Announcer({
      manners: () => this.settings, outputs: s => this.outputs(s, first), inCall: async () => this.host ? this.host.micInUse() : null, joinMs: options.joinMs,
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
    const parts = catalog(), missing = parts.filter(p => !installed(this.ctx, p)), local = this.hasLocal();
    return {
      settings: this.settings, now: this.announcer.now, problem: this.announcer.problem, needsClick: this.windows.needsClick,
      here: this.host ? { voices: (await this.host.voices().catch(error => { this.hostProblem = (error as Error).message; return []; })).map(v => ({ name: v.name, langs: v.langs })), problem: this.hostProblem } : null,
      local: { installed: local, available: parts.some(p => p.id === "runtime"), megabytes: mb(bytesOf(local ? parts : missing)) },
      machines: await this.machines(), sources: this.sources.map(({ id, label, state }) => ({ id, label, state })),
      quietNow: within(this.settings.quiet, new Date().getHours() * 60 + new Date().getMinutes()), microphone: this.host && process.platform === "win32" ? "known" : "unknown", firstSoundMs: this.firstSoundMs,
    };
  }
  /** What every PKM window shows while something is said. */
  brief() { const now = this.announcer.now; return { now, silent: this.settings.silent, on: this.settings.on }; }
  dispose() { this.announcer.silence(); this.host?.stop(); this.local.stop(); }
}

const services = new Map<string, Service>();
export async function serviceOf(ctx: PluginContext): Promise<Service> {
  let s = services.get(ctx.dataDir);
  if (!s || s.ctx !== ctx) { s?.dispose(); services.set(ctx.dataDir, s = new Service(ctx)); }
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

export default definePlugin({
  async activate(ctx) { await serviceOf(ctx); },
  deactivate(ctx?: PluginContext) { for (const [dir, s] of services) if (!ctx || dir === ctx.dataDir) { s.dispose(); services.delete(dir); } },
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
      voices: async (_p, ctx) => ({ voices: await (await serviceOf(ctx)).voices() }),
      status: async (_p, ctx) => { const s = await serviceOf(ctx), voices = await s.voices(); return { ready: voices.length > 0, languages: [...new Set(voices.flatMap(v => v.langs.map(l => l.slice(0, 2).toLowerCase())))].filter(l => l === "zh" || l === "en"), local: s.hasLocal(), transcribe: false }; },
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
      removeVoice: user(async s => { s.local.stop(); await remove(s.ctx); return s.state(); }),
      take: user((s, p) => s.windows.take(str(p.id, 80), str(p.window, 60), { audio: (p.can as Params)?.audio === true, langs: ((p.can as Params)?.langs as unknown[] ?? []).map(String).slice(0, 60) })),
      piece: user(async (s, p) => ({ piece: await s.windows.piece(str(p.id, 80), str(p.window, 60), Number(p.index)) })),
      report: user((s, p) => { s.windows.report(str(p.id, 80), str(p.window, 60), p.state === "started" ? "started" : p.state === "done" ? "done" : "failed", Number(p.index)); return {}; }),
    },
    "pkm.setup": setupProvider({
      voice: {
        async check(ctx) {
          const parts = catalog(), have = parts.length === 2 && parts.every(p => installed(ctx, p));
          return have ? { done: true, detail: L("The local voice is here.", "本地语音已就绪。") } : parts.length < 2 ? { done: false, problem: { message: L("There is no local voice for this kind of computer.", "这种电脑没有本地语音。") } } : { done: false };
        },
        downloadBytes: async (_choice, ctx) => bytesOf(catalog().filter(p => !installed(ctx, p))),
        async run({ context, signal, report }) {
          await install(context, catalog(), { signal, report: (done, total) => report(done, total, L(`${mb(done)} of ${mb(total)} MB`, `${mb(done)} / ${mb(total)} MB`)), fetch: options.fetch });
          (await serviceOf(context)).local.stop();
        },
      },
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
    "pkm.approval.changed": async (e, ctx) => { const s = await serviceOf(ctx); await s.decided(e); if (s.settings.on && !s.settings.silent && s.settings.needs) s.events.approval(e); },
    "chat.session.idle": event((s, e) => s.events.chat(e, { done: s.settings.done, replies: new Set(s.settings.chats.map(c => c.id)), readReply: (title, text) => { const { sentences, lang } = toRead(text, 40); if (s.settings.quiet && within(s.settings.quiet, new Date().getHours() * 60 + new Date().getMinutes())) return; void s.announcer.read(sentences, lang, { title }); } })),
    "workflows.actions.run": event((s, e) => s.settings.done ? s.events.action(e) : undefined),
    "agent.session.message": event((s, e) => s.settings.done ? s.events.job(e) : undefined),
  },
});
function resample({ pcm, rate }: Pcm, to: number): Buffer {
  const n = Math.floor(pcm.length / 2 * to / rate), out = Buffer.alloc(n * 2), last = pcm.length / 2 - 1;
  for (let i = 0; i < n; i++) { const x = i * rate / to, a = Math.min(last, Math.floor(x)), f = x - a; out.writeInt16LE(Math.round(pcm.readInt16LE(a * 2) * (1 - f) + pcm.readInt16LE(Math.min(last, a + 1) * 2) * f), i * 2); }
  return out;
}
export type { Kind, Speech };
