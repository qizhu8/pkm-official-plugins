/**
 * pkm.voice: PKM speaks and listens. What needs the user, what finished or failed, a text read aloud: shortened by rules
 * (`core/brief.ts`), spoken on the user's computer (`outputs.ts`). And a voice call with a Chat or a room, on a page in the
 * user's browser (`calls.ts`), the only place with a microphone. Everything is computed on the user's own machines.
 *
 * `pkm.speech` v1 for other plugins: text → sound (`synthesize`), sound → text (`transcribe`), `voices`, `status`.
 * `pkm.voice` v1: `announce` for other plugins (after the user's yes, once for each), the rest for the user only.
 */
import { definePlugin, isLocalUser, PkmCallError, SetupError, setupProvider, type CallInfo, type Localized, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { type ChatParams, modelError } from "@pkm/sdk/contracts/model";
import { speakText, transcribeAudio } from "./automations.js";
import { Dictation, type Expect, expectOf } from "./dictation.js";
import fs from "node:fs";
import path from "node:path";
import { Announcer, type Output, type Speech, within } from "./core/announcer.js";
import { cut, type Item, type Kind, secret, toRead } from "./core/brief.js";
import { codeOf, type Lang, languageOf, speaksLanguage, voiceLanguage } from "./core/language.js";
import { PHRASED, phrase } from "./core/phrases.js";
import { plain } from "./core/text.js";
import { Calls, lookOf } from "./calls.js";
import type { CallTools } from "./call.js";
import { Engine } from "./engine/client.js";
import { hasManager, ManagerCallee, PKM_NAME } from "./manager.js";
import { actsUnasked, ChatCallee, nameOf, RoomCallee, type Member, type Target } from "./minds.js";
import { Here, type Machine, machines, OtherMachine, Windows } from "./outputs.js";
import { askFar, type Chosen, Far, type FarTimes } from "./far/far.js";
import { type Can, Lend } from "./far/lend.js";
import { Hearing } from "./hearing.js";
import { Names } from "./names.js";
import { ask, nvidia, permitted, type Verdict } from "./natural/card.js";
import { fromAdpcm } from "./natural/shape.js";
import { CardEar, type EarTimes } from "./natural/ear.js";
import { Tidy } from "./natural/tidy.js";
import { description, Thinker } from "./think/thinker.js";
import { type Left, NaturalVoice, type Times, type Why } from "./natural/voice.js";
import { bytesOf, catalog, complete, install, mb, type Model, missingFor, modelOf, MODELS, naturalFor, offered, programFor, type Part, partsOf, pathsFor, possible, remove, type Use } from "./parts.js";
import { Sources } from "./sources.js";
import { speakerOf } from "./speakers.js";
import { leveler, LocalVoice, MacHost, NoVoice, type Player, type Voice, type VoiceInfo, WindowsHost } from "./voices.js";
import type { Wanted } from "./brain.js";
import { type Kept, VsCodeDoor } from "./vscode/door.js";
import { fromWav, louder, msOf, resample, toWav, type Pcm } from "./wav.js";

export interface Settings {
  on: boolean; silent: boolean; needs: boolean; done: boolean; others: boolean; machines: boolean; /** His other computers may use the graphics card here. */ lend: boolean; /** His other computer that listens and speaks for this one: his click. */ far?: Chosen;
  quiet: { from: string; to: string } | null; speed: number; volume: number; /** The voice that is asked first; another one speaks what it cannot. `auto`: the computer's own, else a downloaded one. */
  voice: "auto" | "system" | Model["id"]; listen: Model["id"]; /** The light recognizer that works with the better one. */ light?: Model["id"]; where: string; locale?: string;
  chats: Array<{ id: string; title: string }>;
  /** The user answered the offer to let PKM speak, or found the switch: it is not offered again. */
  offered?: boolean;
  /** The model and context the user chose last in a call. */
  wanted?: Wanted;
  /** What the user speaks, chosen beside the lit microphone: the recognizer expects it, and answers are read in it. */
  spoken: Expect;
  /** How the user wants his words written, in his own words: for the clean-up. */
  wishes?: string;
  /** Since 0.3.0-beta.2 all voices are equally loud and 60 % is where one begins. */
  leveled: boolean;
  /** VS Code's own Voice Mode and dictation use PKM on this computer (src/vscode). Off until he switches it on. */
  vscode?: Kept;
  /** The person who speaks, for each model. */
  speakers?: Partial<Record<Model["id"], string>>;
}
const DEFAULTS: Settings = { spoken: "auto", on: false, silent: false, needs: true, done: true, others: true, machines: true, lend: true, quiet: { from: "22:00", to: "08:00" }, speed: 1, volume: 0.6, leveled: true, voice: "auto", listen: "x-asr", where: "auto", chats: [] };
interface Source { id: string; label: string; state: "pending" | "allowed" | "blocked"; approval?: string }
const PER_MINUTE = 6;

export interface Options { platform?: NodeJS.Platform; host?: (Voice & Player) | null; /** Pretend engines, by model: these count as installed. */ engines?: Partial<Record<Model["id"], Engine>>; /** A pretend program for the graphics card, and shorter times. */ natural?: { models: Array<Model["id"]>; program: string; assets?: string; times?: Partial<Times>; ear?: Partial<EarTimes>; idle?: { idle: number; watch: number } }; far?: Partial<FarTimes>; takeBackMs?: number; holdMs?: number; /** Hands-free with the manager: the silence that ends a message. */ gatherMs?: number; fetch?: typeof fetch; machines?: () => Promise<Machine[]>; joinMs?: number; windowTimes?: { take: number; start: number; silent: number } }
let options: Options = {};
/** For tests. */
export const useOptions = (o: Options) => { options = o; };
export { speakText, transcribeAudio } from "./automations.js";
export { Announcer, within } from "./core/announcer.js";
export { firstSentence, joined, secret, toRead } from "./core/brief.js";
export { codeOf, languageOf, speaksLanguage, voiceLanguage, weigh } from "./core/language.js";
export { phrase } from "./core/phrases.js";
export { lastSentence, ReadBack, saysDone } from "./core/readback.js";
export { leastSure } from "./engine/sure.js";
export { ManagerCallee } from "./manager.js";
export { Dictation } from "./dictation.js";
export { Gain } from "./core/gain.js";
export { plain, Sentences } from "./core/text.js";
export { speakNumbers } from "./core/numbers.js";
export { Front } from "./engine/front.js";
export { Engine } from "./engine/client.js";
export { Brain, dearer, onThisComputer } from "./brain.js";
export { Call, delays } from "./call.js";
export { lookOf, PORTS } from "./calls.js";
export { Conversation, echo } from "./core/conversation.js";
export { goesAfter, pauseFor, TURN, TurnTaker } from "./core/turns.js";
export { Listener, tidy, WINDOW } from "./engine/listen.js";
export { ChatCallee, RoomCallee } from "./minds.js";
export { Here, OtherMachine, Windows } from "./outputs.js";
export { judge, parseSmi, together } from "./natural/card.js";
export { about, fromAdpcm, longest, Stretch, toAdpcm, Trim } from "./natural/shape.js";
export { SPEAKERS, speakerOf } from "./speakers.js";
export { change } from "./timbre.js";
export { NaturalVoice, rest } from "./natural/voice.js";
export { digitsIn } from "./core/digits.js";
export { Terms } from "./core/terms.js";
export { merge } from "./core/cleanup.js";
export { Far } from "./far/far.js";
export { Lend } from "./far/lend.js";
export { connect, Owner } from "./far/seal.js";
export { grammar, prompt, Reader } from "./think/form.js";
export { soundsLike } from "./core/sound.js";
export { contextFor, echoes, written } from "./core/vocabulary.js";
export { bytesOf, catalog, install, modelOf, MODELS, partsOf, remove, untar } from "./parts.js";
export { LocalVoice, MacHost, NoVoice, pick, WindowsHost } from "./voices.js";
export { Leveler, limit, loudness, TARGET } from "./level.js";
export { fromWav, louder, resample, toWav } from "./wav.js";
export { addressOf, newSecret, VsCodeVoice, VSCODE_PORT } from "./vscode/service.js";
export { CHECKED, settingsFor, VsCodeDoor } from "./vscode/door.js";
export { named, spokenAnswer, wish } from "./vscode/brain.js";

export class Service {
  settings: Settings = DEFAULTS;
  private sources: Source[] = [];
  private readonly recent = new Map<string, number[]>();
  readonly host: (Voice & Player) | null;
  /** The voices that can be downloaded. */
  readonly locals: Array<LocalVoice | NaturalVoice>;
  /** The recognizers, each in a process of its own, only during a call or a `transcribe`. */
  private readonly ears = new Map<Model["id"], Engine>();
  /** The better ear, on the graphics card; it works together with one of them. */
  readonly better: CardEar | null;
  /** Puts right what was heard, on the graphics card. */
  readonly tidy: Tidy | null;
  /** The manager's model on the graphics card. */
  readonly thinker: Thinker | null;
  readonly names: Names;
  /** His other computer with a graphics card, when he chose one. */
  far: Far | null = null;
  readonly lend: Lend;
  private hearing: Hearing | null = null;
  /** Languages of the last thing said that nobody here speaks. */
  private missing: Lang[] = [];
  readonly calls: Calls;
  readonly vscode: VsCodeDoor;
  private get assets() { return options.natural?.assets ?? path.join(this.ctx.pluginDir, "assets"); }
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
    const engine = (m: Model) => options.engines?.[m.id] ?? new Engine(path.join(dist, "engine.js"), () => pathsFor(ctx, m), line => ctx.log.warn(line));
    this.locals = offered().filter(m => m.use === "voice").map(m => m.card
      ? new NaturalVoice(m, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, m), this.assets, leveler, () => this.settings.speakers?.[m.id], options.natural?.times, options.natural?.idle)
      : new LocalVoice(m, engine(m), () => this.settings.speakers?.[m.id]));
    this.names = new Names(ctx);
    for (const m of MODELS) if (m.use === "listen" && !m.card) this.ears.set(m.id, engine(m));
    const m = (options.natural ? MODELS : offered()).find(x => x.use === "listen" && x.card);
    this.better = m ? new CardEar(m, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, m), () => { const pcm = fromAdpcm(fs.readFileSync(path.join(this.assets, "sample-qwen3-tts-zh.adpcm"))); return resample({ pcm, rate: 24_000 }, 16_000); }, () => this.names.terms, options.natural?.ear, options.natural?.idle) : null;
    const w = (options.natural ? MODELS : offered()).find(x => x.use === "write");
    this.tidy = w ? new Tidy(w, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, w), () => this.names.terms, () => this.settings.wishes ?? "", options.natural?.idle) : null;
    const b = (options.natural ? MODELS : offered()).find(x => x.use === "think");
    this.thinker = b ? new Thinker(b, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, b), options.natural?.idle) : null;
    this.lend = new Lend(ctx.dataDir, {
      allowed: () => this.settings.lend, can: () => this.canLend(), better: () => this.lent().better, tidy: () => this.lent().tidy,
      wakeVoice: () => { const v = this.lent().voice; if (v && !v.off) void v.engine.soon().catch(() => undefined); },
      speak: async (text, { lang, speed, patient }, group, on) => {
        const v = this.lent().voice;
        if (!v || !speaksLanguage(v.model.languages, lang)) return { text, why: "none" };
        if (patient && !v.off) await v.engine.start().catch(() => undefined);
        return v.stream(text, group, { speed, lang }, on);
      }, hush: group => this.lent().voice?.engine.hush(group),
    });
    this.calls = new Calls(ctx, { changed: active => { if (this.thinker) this.thinker.engine.needed = active; }, heard: () => this.heardOn(), tools: () => this.callTools(), voiceReady: () => this.canSpeak(), warm: () => this.warm(), wanted: { get: () => this.settings.wanted, set: async wanted => { this.settings = { ...this.settings, wanted }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); } }, takeBackMs: options.takeBackMs, holdMs: options.holdMs, joinMs: options.gatherMs });
    this.vscode = new VsCodeDoor(ctx, () => this.callTools(), { get: () => this.settings.vscode, set: async vscode => { this.settings = { ...this.settings, vscode }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); } },
      async () => await this.managed() ? ManagerCallee.open(ctx, "PKM") : null);
    const first = (ms: number) => { this.firstSoundMs = Math.round(ms); };
    this.windows = new Windows((topic, payload) => void ctx.publish(topic, payload, { durable: false }).catch(() => undefined),
      { can: lang => !!this.preview || !!this.localFor(lang), wav: async (text, lang) => toWav(this.preview?.text === text ? await this.preview.make() : await this.whole(this.localFor(lang)!, text, lang, this.settings.speed)).toString("base64"), missing: lang => this.lacks(lang), speed: () => this.settings.speed, volume: () => this.settings.volume }, options.windowTimes, first);
    this.announcer = new Announcer({
      manners: () => this.settings, outputs: s => this.outputs(s, first), inCall: async () => this.calls.active || this.dictation || this.vscode.talking ? true : this.host ? this.host.micInUse() : null, joinMs: options.joinMs,
      changed: () => void ctx.publish("voice.state", {}, { durable: false }).catch(() => undefined),
    });
    this.events = new Sources(ctx, async () => this.uiLang(), item => this.add(item), key => this.announcer.drop(key));
  }

  /** While others may still join the sentence, the local voice gets ready: two seconds less until the first sound. */
  private add(item: Item) {
    const taken = this.announcer.add(item);
    if (taken === "queued" && !this.host && !this.machinesNow.list.some(m => m.online)) void this.localFor(item.lang)?.engine.start().catch(() => undefined);
    return taken;
  }

  load(): Promise<void> {
    return this.loaded ??= (async () => {
      const [s, src] = await Promise.all([this.ctx.store.get<Partial<Settings>>("settings"), this.ctx.store.get<Source[]>("sources")]);
      this.settings = { ...DEFAULTS, ...(s.value ?? {}) };
      // Until then 100 % was the beginning: who had that never moved it.
      if (s.value && !s.value.leveled && this.settings.volume === 1) this.settings.volume = DEFAULTS.volume;
      // Until 0.2 there was one local voice.
      if (this.settings.voice as string === "local") this.settings.voice = "matcha";
      this.sources = src.value ?? [];
      this.farIs(this.settings.far);
      void this.vscode.open();
    })();
  }
  /** The language of PKM's pages, as the page last told it: PKM's shell keeps it in the window, no plugin can ask for it. */
  uiLang(): Lang | null { return this.settings.locale ? codeOf(this.settings.locale.replace(/^zh.*/i, "zh")) : null; }
  async seen(locale: unknown) {
    if (typeof locale !== "string" || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(locale) || locale === this.settings.locale) return;
    this.settings = { ...this.settings, locale };
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
  }

  // ---- models -------------------------------------------------------------------------------------------------------
  has(m: Model) { return m.card && options.natural ? options.natural.models.includes(m.id) : options.engines ? !!options.engines[m.id] : complete(this.ctx, m); }
  private local(id: unknown) { return this.locals.find(v => v.model.id === id); }
  /** What runs on the graphics card for this model. */
  onCard(m: Model): NaturalVoice | CardEar | Tidy | Thinker | null { return m.use === "think" ? this.thinker : m.use === "write" ? this.tidy : m.use === "listen" ? this.better?.model === m ? this.better : null : this.natural(m.id); }
  natural(id: unknown): NaturalVoice | null { const v = this.local(id); return v instanceof NaturalVoice ? v : null; }
  /** What has to be there for this model. A voice for the graphics card needs one that can take its place at any moment. */
  partsFor(m: Model): Part[] {
    if (m.card && m.use === "listen") return this.listening() ? partsOf(m) : [...partsOf(m), ...partsOf(modelOf("x-asr")!)];
    const spare = m.card && !this.host && !this.locals.some(v => v instanceof LocalVoice && this.has(v.model));
    return spare ? [...partsOf(m), ...partsOf(modelOf("matcha")!)] : partsOf(m);
  }
  /** Is there a graphics card for this voice? `click`: the user just asked for it, which is his yes to use the card. */
  async card(m: Model, click = false): Promise<Verdict> {
    if (click && !(await permitted(this.ctx)).granted) await ask(this.ctx, m.use !== "voice");
    // The other natural voice may be sitting on the card.
    if (m.use === "voice") for (const v of this.locals) if (v instanceof NaturalVoice && v.model !== m) await v.stop();
    return this.onCard(m)!.engine.look(m.card!.needMb, options.natural?.program ?? programFor(this.ctx, m) ?? undefined);
  }
  private cardThere: { at: number; there: boolean } | null = null;
  private async anyCard() {
    if (!this.cardThere || Date.now() - this.cardThere.at > 60_000) this.cardThere = { at: Date.now(), there: (await permitted(this.ctx)).available };
    return this.cardThere.there;
  }
  /** Whether the manager thinks with the model here. */
  async thinksHere(): Promise<boolean> {
    if (!this.thinker || !this.has(this.thinker.model) || this.thinker.model === this.leaving) return false;
    const model = await this.managerModel().catch(() => undefined) ?? this.settings.wanted?.model;
    return model?.provider === this.ctx.id && model.id === this.thinker.model.id;
  }
  /** What he chose for the manager, or a new choice; `undefined`: there is no manager here. */
  private async managerModel(set?: { provider: string; id: string } | null): Promise<{ provider: string; id: string } | null | undefined> {
    if (!await hasManager(this.ctx)) return undefined;
    const { chatId } = await this.ctx.call<{ chatId?: string | null }>("pkm.chat", set === undefined ? "manager.get" : "manager.open", {});
    if (!chatId) return null;
    if (set !== undefined) { await this.ctx.call("pkm.chat", "configure", { chatId, model: set }); return set; }
    return (await this.ctx.call<any>("pkm.chat", "get", { chatId, light: true })).chat.model ?? null;
  }
  private async thinkHere(on: boolean) {
    const key = on ? { provider: this.ctx.id, id: this.thinker!.model.id } : null;
    if (await this.managerModel(key) !== undefined) return;
    this.settings = { ...this.settings, wanted: { model: key } };
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
  }
  /** The recognizer in use: the chosen one, else one that is there. */
  private listening(): Model | null { const all = MODELS.filter(m => m.use === "listen" && !m.card && this.has(m) && m !== this.leaving), rather = this.settings.listen === this.better?.model.id ? this.settings.light : this.settings.listen; return all.find(m => m.id === rather) ?? all[0] ?? null; }
  /** The one the user chose: the light one, or the better ear that works with it. */
  private chosenEar(): Model | null { const light = this.listening(); return light && this.better && this.better.model !== this.leaving && this.settings.listen === this.better.model.id && this.has(this.better.model) ? this.better.model : light; }
  ear(): Hearing | null {
    const m = this.listening(), engine = m && this.ears.get(m.id)!;
    if (!engine) return this.hearing = null;
    const better = this.chosenEar() === this.better?.model ? this.better : null, tidy = this.tidy && this.tidy.model !== this.leaving && this.has(this.tidy.model) ? this.tidy : null, h = this.hearing;
    return h?.engine === engine && h.better === better && h.tidy === tidy && h.far === this.far ? h : this.hearing = new Hearing(engine, better, tidy, this.names, this.far, () => this.settings.wishes ?? "");
  }
  /** The local voices that are there, the chosen one first. */
  private voicesHere() { const all = this.locals.filter(v => this.has(v.model) && v.model !== this.leaving), chosen = all.find(v => v.model.id === this.settings.voice); return chosen ? [chosen, ...all.filter(v => v !== chosen)] : all; }
  private localFor(lang: Lang) { const all = this.voicesHere(), fit = (n: number) => all.find(v => speaksLanguage(v.model.languages, lang) === n); return fit(2) ?? fit(1); }
  /** The voice that is asked first: a model, `system`, or null when there is none at all. */
  private speaking(): string | null { const all = this.voicesHere(); return all[0] && (all[0].model.id === this.settings.voice || !this.host) ? all[0].model.id : this.host ? "system" : null; }
  /** Both lists for the page: what can be chosen, what is there, what is in use. */
  async models() {
    const listening = this.chosenEar()?.id, speaking = this.speaking(), parts = catalog(), cards = await this.anyCard(), thinks = await this.thinksHere(), smi = cards ? await nvidia(this.ctx).catch(() => null) : null, biggest = smi ? Math.max(0, ...smi.map(c => c.totalMb)) : Infinity;
    const row = (m: Model) => { const own = parts.find(p => p.id === m.part)!, needed = this.partsFor(m), missing = missingFor(this.ctx, m, needed), have = this.has(m);
      return { id: m.id, use: m.use, languages: m.languages, installed: have, inUse: m.use === "think" ? thinks : m.use === "write" ? have : m.id === (m.use === "listen" ? listening : speaking), bytes: bytesOf(missing), megabytes: mb(bytesOf(have ? [own] : missing)), name: own.name, by: m.by, licence: own.licence, licenceUrl: m.licenceUrl, source: own.source, limits: m.limits === true, rough: m.rough === true,
        ...(m.card ? { card: { there: cards && (m.use !== "think" || biggest >= m.card.needMb), needGb: gb(m.card.needMb) } } : {}), ...(m.use === "listen" && !m.card && this.better && listening === this.better.model.id && m === this.listening() ? { helps: true } : {}), ...speakers(this.local(m.id)) }; }, speakers = (v?: LocalVoice | NaturalVoice) => v ? { speakers: v.speakers.map(({ id, name, sounds }) => ({ id, name, sounds })), speaker: v.chosen().id } : {};
    const host = this.host && await this.host.voices().catch(error => { this.hostFails(error); return []; });
    return { possible: possible(), offer: !this.settings.on && !this.settings.offered && !!speaking && (speaking !== "system" || !!host?.length), system: host ? { languages: [...new Set(host.flatMap(v => v.langs.map(codeOf)))], inUse: speaking === "system", problem: this.hostProblem } : null, models: offered().map(row) };
  }
  /** Use this model from now on, also in a running call. */
  async choose(id: Model["id"] | "system", /** Only for the manager's model: no longer. */ on = true) {
    const m = modelOf(id);
    if (id !== "system" && (!m || !this.has(m))) throw new PkmCallError("failed", "This model is not here.", "not-installed");
    const before = this.ear(), voice = this.natural(id);
    voice?.again(); this.fallback = null;
    if (m && (m === this.better?.model || m.use === "write")) this.onCard(m)?.again();
    if (m?.use === "think") { await this.thinkHere(on); return this.changed(); }
    // Only one natural voice may be on the card.
    for (const v of this.locals) if ((!m || m.use === "voice") && v instanceof NaturalVoice && v !== voice) void v.stop();
    this.settings = m?.use === "write" ? this.settings : m?.use === "listen" ? { ...this.settings, listen: m.id, ...(m.card ? {} : { light: m.id }) } : { ...this.settings, voice: id, ...(this.settings.far ? { far: { ...this.settings.far, voice: false } } : {}) };
    if (this.settings.far && this.settings.far.voice !== this.far?.to.voice) this.farIs(this.settings.far);
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
    // A voice changes with the next sentence by itself; a page that had none is told.
    if (!m || m.use === "voice" || this.ear() !== before || !this.calls.active?.listens) await this.renew(); else this.changed();
  }
  async removeModel(id: unknown) {
    const m = modelOf(id);
    if (!m) throw new PkmCallError("failed", "There is no such model.", "invalid");
    // Its process has the files open: first the call moves on to another model, then it ends, then they go.
    if (m.use === "think" && await this.thinksHere()) await this.thinkHere(false);
    this.leaving = m;
    try {
      if (m.use === "voice") this.announcer.stop(); else if (m.use !== "think") this.dictation?.end();
      await this.calls.active?.renew();
      await (m.card ? this.onCard(m)!.engine : m.use === "listen" ? this.ears.get(m.id)! : this.locals.find(v => v.model === m)!.engine).stop();
      await remove(this.ctx, m);
      if (m.card) for (const f of fs.readdirSync(path.join(this.ctx.dataDir, "voice"))) if (f.startsWith(`compiled-${m.card.family}-`)) fs.rmSync(path.join(this.ctx.dataDir, "voice", f), { force: true });
      this.leaving = null;
      this.changed();
    } catch (error) { this.leaving = null; await this.renew(); throw error; }
  }
  private leaving: Model | null = null;
  /** What was installed, chosen or removed counts at once. */
  private async renew() {
    await this.calls.active?.renew();
    const now = this.listening();
    for (const [id, e] of this.ears) if (id !== now?.id) void e.stop();
    if (this.chosenEar() !== this.better?.model) void this.better?.stop();
    this.changed();
  }
  private hostFails(error: unknown) { const text = (error as Error).message; if (text !== this.hostProblem) this.ctx.log.warn(`the computer's own voice: ${text}`); this.hostProblem = text; }
  private changed() { void this.ctx.publish("voice.state", {}, { durable: false }).catch(() => undefined); }
  private lacks(lang: Lang) { if (!this.missing.includes(lang)) this.missing.push(lang); }

  // ---- a call -------------------------------------------------------------------------------------------------------
  /** The same voices as for announcements; the sound goes to the call page, where the user talks. */
  private callTools(): CallTools {
    return { ear: () => this.ear(), voice: {
      speak: async (text, lang, group, on) => {
        const speed = this.settings.speed, out = (s: Pcm) => on(louder(s, this.settings.volume).pcm, s.rate);
        if (this.far?.speaks(lang)) {
          const left = await this.far.stream(text, group, { speed, lang }, (pcm, rate) => out({ pcm, rate }));
          if (!left) return void (this.fallback = null);
          if (left.why !== "cold") this.otherVoice(left.away ? "away" : left.why);
          text = left.text;
        }
        let v = await this.voiceFor(lang), voice: string | undefined;
        const chosen = v instanceof NaturalVoice ? v.chosen() : null;
        if (v instanceof NaturalVoice) {
          const left = await v.stream(text, group, { speed, lang }, (pcm, rate) => out({ pcm, rate }));
          if (!left) return void (this.fallback = null);
          v = await this.instead(left, lang); text = left.text; voice = idOfInstead(chosen);
        }
        if (v instanceof LocalVoice) return v.stream(text, group, { speed, lang, voice }, (pcm, rate) => out({ pcm, rate })); out(await v.speak(text, { speed, lang }));
      },
      hush: group => { this.far?.hush(group); for (const v of this.locals) v.engine.hush(group); }, ready: () => this.canSpeak(), warm: () => { this.far?.soon(); const v = this.speaking() !== "system" ? this.voicesHere()[0] : null; if (v instanceof NaturalVoice && !v.off) void v.engine.soon().catch(() => undefined); } } };
  }
  /** Why another voice speaks than the chosen one: shown in Settings and, once, in the call. */
  private fallback: Why | "away" | null = null;
  private otherVoice(why: Why | "away") { if (this.fallback === why) return; this.fallback = why; this.ctx.log.info?.(`the natural voice cannot speak now (${why}): the other one does`); this.calls.active?.otherVoice(); this.changed(); }
  /** The voice from before, for what the natural one could not say in time. */
  private async instead(left: Left, lang: Lang): Promise<Voice> {
    if (left.why !== "cold") this.otherVoice(left.why);
    return this.voiceFor(lang, true);
  }
  /** One sentence with this voice, or with the one from before. */
  private async whole(v: Voice, text: string, lang: Lang, speed: number, voice?: string): Promise<Pcm> {
    if (!(v instanceof NaturalVoice)) return v.speak(text, { speed, lang, voice });
    const r = await v.whole(text, { speed, lang, voice });
    if (!("why" in r)) { this.fallback = null; return r; }
    return (await this.instead(r, lang)).speak(text, { speed, lang, voice: idOfInstead(v.chosen(speakerOf(voice)?.id)) });
  }
  private async canSpeak() { return !!this.far?.speaks(this.uiLang() ?? "en") || (await this.voices()).length > 0; }
  /** The user opened the page: the models take two seconds to load. */
  private warm() {
    void this.thinksHere().then(yes => { if (yes) this.thinker!.start(); });
    void this.ear()?.start().catch(() => undefined);
    // The language of the call is not known yet: the voice that is asked first.
    if (this.speaking() !== "system") void this.voicesHere()[0]?.engine.start().catch(() => undefined);
  }
  /** Who can be called now. */
  async partners() {
    const [chats, rooms, manager] = await Promise.all([
      this.ctx.call<any>("pkm.chat", "list", {}).then(r => (r.chats as any[]).filter(c => !c.trashedAt && !c.worker).slice(0, 60).map(c => ({ id: String(c.id), title: String(c.title ?? "") })), () => null),
      this.ctx.call<any>("pkm.chatroom", "rooms.overview", {}).then(r => Promise.all((r.connections as any[]).slice(0, 20).map(async c => ({ id: String(c.connection), name: String(c.room), members: (await this.ctx.call<{ members: Member[] }>("pkm.chatroom", "members.list", { connection: c.connection }).catch(() => ({ members: [] as Member[] }))).members
        .filter(m => m.participantId !== c.participantId && nameOf(m) !== c.user && m.present !== false).map(m => ({ name: nameOf(m), agent: m.kind === "agent" })) }))), () => []), hasManager(this.ctx)]);
    return { chats, rooms, manager };
  }
  managed() { return hasManager(this.ctx); }
  async openCall(p: Record<string, unknown>) {
    await this.seen(p.locale);
    const raw = (p.target ?? {}) as { kind?: unknown; id?: unknown; member?: unknown }, id = str(raw.id, 200), zh = (this.uiLang() ?? (String(p.locale ?? "").startsWith("zh") ? "zh" : "en")) === "zh";
    // Whom he always talks to: nothing to choose. It cannot be set to act without asking.
    if (raw.kind === "manager") {
      if (!await hasManager(this.ctx)) throw new PkmCallError("failed", "PKM itself cannot be called here yet: update PKM.", "no-manager");
      return this.calls.open({ kind: "manager" }, PKM_NAME[zh ? "zh" : "en"], lookOf(p.look), str(p.locale, 20) || (zh ? "zh-hans" : "en"));
    }
    if (raw.kind !== "room" && raw.kind !== "chat" || raw.kind === "room" && !id) throw new PkmCallError("failed", "target: a Chat or a room", "invalid");
    const who = await this.partners(), at = new Date().toLocaleString(zh ? "zh-CN" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    if (raw.kind === "chat" && !who.chats) throw new PkmCallError("failed", "PKM Chat is not there.", "no-chat");
    const target: Target = raw.kind === "room" ? { kind: "room", id, ...(str(raw.member, 200) ? { member: str(raw.member, 200) } : {}) } : { kind: "chat", ...(id ? { id } : {}) };
    const name = target.kind === "room" ? who.rooms.find(r => r.id === id)?.name : id ? who.chats!.find(c => c.id === id)?.title || (await this.ctx.call<any>("pkm.chat", "get", { chatId: id, light: true })).chat.title : zh ? `通话 ${at}` : `Call, ${at}`;
    if (!name) throw new PkmCallError("failed", "It is not there any more.", "gone");
    if (target.kind === "chat" && id && await actsUnasked(this.ctx, id)) {
      if (p.askFirst !== true) return { ask: "allow-all" as const, name: String(name) };
      await this.ctx.call("pkm.chat", "configure", { chatId: id, permissionMode: "protective" });
    }
    return this.calls.open(target, String(name), lookOf(p.look), str(p.locale, 20) || (zh ? "zh-hans" : "en"));
  }
  /** The page where the microphone is tried, without a call. */
  async openMicTest(p: Record<string, unknown>) {
    await this.seen(p.locale);
    if (this.calls.active) throw new PkmCallError("failed", "You are in a call. Hang up first.", "in-call");
    return this.calls.open(null, "", lookOf(p.look), str(p.locale, 20) || "en");
  }
  // ---- dictation ----------------------------------------------------------------------------------------------------
  private dictation: Dictation | null = null;
  /** `hint`: the model can be told which language to expect; without it the choice only changes the voice of answers. */
  dictates() { const on = this.heardOn(); return { ready: this.ear() !== null, ...(on ? { on } : {}), lang: this.settings.spoken, hint: this.listening()?.id === "sense-voice" }; }
  startDictation() {
    const ear = this.ear();
    if (!ear) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
    if (this.calls.active) throw new PkmCallError("failed", "You are in a call. Hang up first.", "in-call");
    this.dictation?.end();
    this.announcer.stop();
    const d: Dictation = this.dictation = new Dictation(ear, this.settings.spoken, () => { if (this.dictation === d) this.dictation = null; }, line => this.ctx.log.warn(line));
    return { id: d.id, ...this.dictates() };
  }
  /** The dictation of this id; it may have ended in the meantime. */
  dictationOf(id: unknown) { if (!this.dictation || this.dictation.id !== id) throw new PkmCallError("failed", "This dictation has ended.", "ended"); return this.dictation; }
  async speaks(lang: Expect) {
    this.settings = { ...this.settings, spoken: lang };
    this.dictation?.expect(lang);
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
    return this.dictates();
  }
  callState() { return { ...this.calls.state(), listens: this.listening()?.languages ?? [] }; }
  async transcribe(wav: Buffer) {
    const ear = this.ear();
    if (!ear) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
    const sound = fromWav(wav), r = await ear.read(sound.rate === 16_000 ? sound.pcm : resample(sound, 16_000));
    return { text: r.text, ...(r.lang ? { lang: r.lang } : {}), ms: Math.round(msOf(sound)), tookMs: r.ms };
  }

  // ---- the voice ---------------------------------------------------------------------------------------------------
  /** The voice for a language here: the one that is asked first, else another that speaks it, else one that speaks a language much like it. */
  private async voiceFor(lang: Lang, plain = false): Promise<Voice> {
    const here = this.voicesHere().filter(v => !plain || v instanceof LocalVoice), all: Array<{ voice: Voice; langs: string[] }> = here.map(v => ({ voice: v, langs: v.model.languages }));
    if (this.host) {
      try { const own = { voice: this.host as Voice, langs: (await this.host.voices()).flatMap(v => v.langs) }; all.splice(this.speaking() === "system" || here[0]?.model.id !== this.settings.voice ? 0 : 1, 0, own); this.hostProblem = null; } catch (error) { this.hostFails(error); }
    }
    if (!all.length) throw new PkmCallError("failed", "No voice is set up on this computer. Get one in Settings › Voice.", "needs-setup");
    const fit = (n: number) => all.find(v => speaksLanguage(v.langs, lang) === n)?.voice, voice = fit(2) ?? fit(1);
    if (!voice) throw new NoVoice(lang);
    return voice;
  }
  async synth(text: string, lang: Lang, speed = this.settings.speed, voice?: string): Promise<Pcm> {
    if (this.preview?.text === text) return this.preview.make();
    const named = this.voicesHere().find(v => v.model.id === (voice === "local" ? "matcha" : speakerOf(voice)?.model));
    if (named && speaksLanguage(named.model.languages, lang)) return this.whole(named, text, lang, speed, voice);
    if (!named && this.settings.far?.voice && await this.far!.fresh(2000) && this.far!.speaks(lang)) { const r = await this.far!.whole(text, { speed, lang }); if (r) return r; }
    return this.whole(await this.voiceFor(lang), text, lang, speed, voice);
  }
  async voices(): Promise<VoiceInfo[]> { return [...this.host ? await this.host.voices().catch(() => []) : [], ...(await Promise.all(this.voicesHere().map(v => v.voices()))).flat()]; }

  // ---- where -------------------------------------------------------------------------------------------------------
  async machines(fresh = false): Promise<Machine[]> {
    if (fresh || Date.now() - this.machinesNow.at > 30_000) this.machinesNow = { at: Date.now(), list: await (options.machines ?? (() => machines(this.ctx)))() };
    return this.machinesNow.list;
  }
  private async outputs(speech: Speech, first: (ms: number) => void): Promise<Output[]> {
    this.missing = [];
    const here = this.host ? [new Here(this.host, { speak: (t, lang) => this.synth(t, lang), volume: () => this.settings.volume, missing: lang => this.lacks(lang) }, first)] : [], where = this.settings.where;
    // How a voice of this PKM sounds: the voice of another computer would be no answer.
    if (speech.own) return speech.window ? [this.windows, ...here] : [...here, this.windows];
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

  // ---- a graphics card in another of his computers -----------------------------------------------------------------
  /** What this computer lends: whatever is set up here, also when its own settings use something else. */
  private lent() {
    const there = <T extends CardEar | Tidy | NaturalVoice>(x: T | null | undefined): x is T => !!x && x.model !== this.leaving && this.has(x.model), voices = this.locals.filter((v): v is NaturalVoice => v instanceof NaturalVoice && there(v));
    return { better: there(this.better) ? this.better : null, tidy: there(this.tidy) ? this.tidy : null, voice: voices.find(v => v.model.id === this.settings.voice) ?? voices[0] ?? null };
  }
  private async canLend(): Promise<Can> { const l = this.lent(); return { ear: !!l.better && !l.better.off, tidy: !!l.tidy && !l.tidy.off, voice: l.voice && !l.voice.off ? { name: l.voice.chosen().name, languages: l.voice.model.languages } : null, card: await this.anyCard() }; }
  private farIs(to: Chosen | undefined) { this.far?.close(); this.far = to ? new Far(to, this.ctx, () => { this.calls.heard(); this.changed(); }, options.far) : null; }
  /** The computer that hears him now, when it is not this one. */
  private heardOn(): string | null { return this.far?.up && this.far.can.ear ? this.far.to.alias : null; }
  private readonly looked = new Map<string, { at: number; can: Can | null }>();
  private looking: Promise<void> | null = null;
  /** Asks his other computers what they can do; the page hears when there is an answer. */
  private lookAround() {
    this.looking ??= (async () => {
      const old = JSON.stringify([...this.looked.values()].map(l => l.can)), all = (await this.machines()).filter(m => m.online && Date.now() - (this.looked.get(m.hostId)?.at ?? 0) > 60_000);
      await Promise.all([this.far?.fresh(4000), ...all.slice(0, 12).map(async m => this.looked.set(m.hostId, { at: Date.now(), can: await askFar(this.ctx, m.hostId, { op: "look" }, 4000).then(r => r.state === "ok" ? r.can as Can : null, () => null) }))]);
      if (JSON.stringify([...this.looked.values()].map(l => l.can)) !== old) this.changed();
    })().catch(() => undefined).finally(() => { this.looking = null; });
  }
  private farState() {
    void this.lookAround();
    const f = this.far, to = this.settings.far, others = this.machinesNow.list.filter(m => m.online && m.hostId !== to?.hostId).map(m => ({ hostId: m.hostId, alias: m.alias, can: this.looked.get(m.hostId)?.can ?? null }));
    return { chosen: to && f ? { hostId: to.hostId, alias: to.alias, voice: to.voice, up: f.up, changed: f.changed, ear: f.can.ear, speaker: f.can.voice?.name ?? null } : null,
      offers: others.filter(o => o.can?.ear || o.can?.voice).map(o => ({ hostId: o.hostId, alias: o.alias, ear: o.can!.ear, speaker: o.can!.voice?.name ?? null })), empty: others.filter(o => o.can?.card && !o.can.ear && !o.can.voice).map(o => o.alias) };
  }
  /** His click: that computer listens and speaks for this one, or no longer. */
  async useFar(p: Record<string, unknown>) {
    let far = this.settings.far;
    if (p.on === false) far = undefined;
    else if (typeof p.hostId === "string") {
      const m = (await this.machines(true)).find(x => x.hostId === p.hostId);
      if (!m) throw new PkmCallError("failed", "It is not one of your own computers in Portal.", "invalid");
      const r = await askFar(this.ctx, m.hostId, { op: "look" }, 6000).catch(() => null);
      if (r?.state !== "ok" || typeof r.key !== "string") throw new PkmCallError("failed", `${m.alias} does not answer.`, "away");
      far = { hostId: m.hostId, alias: m.alias, key: r.key, voice: true };
    }
    if (far && typeof p.voice === "boolean") far = { ...far, voice: p.voice };
    this.settings = { ...this.settings, far };
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
    this.fallback = null;
    this.farIs(far);
    await this.far?.look();
    await this.renew();
    return this.state();
  }

  // ---- from another machine ----------------------------------------------------------------------------------------
  private readonly theirs = new Map<string, string>();
  async fromMachine(p: Record<string, unknown>): Promise<{ state: string }> {
    const peer = (p.portalPeer as { hostId: string }).hostId, id = `${peer}:${String(p.id ?? "").slice(0, 80)}`;
    if (p.op === "stop") { if (this.theirs.has(id)) { this.theirs.delete(id); this.announcer.stop(); } return { state: "taken" }; }
    const m = this.settings;
    if (!m.on || !m.machines || !this.host) return { state: "off" };
    if (m.silent) return { state: "silent" };
    const sentences = (Array.isArray(p.sentences) ? p.sentences : []).filter((s): s is string => typeof s === "string" && !!s.trim()).slice(0, 2000).map(s => s.slice(0, 600)), lang: Lang = typeof p.lang === "string" && /^[a-z]{2,3}$/.test(p.lang) ? p.lang : "en";
    if (!sentences.length) return { state: "known" };
    // None of it can be said here: a window over there may.
    if (!(await Promise.all(sentences.slice(0, 40).map(s => this.voiceFor(voiceLanguage(s, lang)).then(() => true, () => false)))).includes(true)) return { state: "no-voice" };
    if (this.theirs.size > 200) this.theirs.clear();
    this.theirs.set(id, "");
    if (p.kind === "reading") { void this.announcer.read(sentences, lang, typeof p.title === "string" ? { title: p.title.slice(0, 200) } : {}); return { state: "taken" }; }
    const keys = (Array.isArray(p.keys) ? p.keys : []).map(String), state = this.announcer.add({ kind: "say", key: keys.length === 1 ? keys[0].slice(0, 200) : id, text: sentences.join(" "), lang, at: Date.now(), source: peer });
    return { state: state === "queued" ? "taken" : state };
  }

  // ---- the user -----------------------------------------------------------------------------------------------------
  async set(p: Record<string, unknown>) {
    const next = { ...this.settings }, wasOn = next.on && next.needs;
    for (const k of ["on", "silent", "needs", "done", "others", "machines", "lend"] as const) if (typeof p[k] === "boolean") next[k] = p[k];
    if (p.quiet === null) next.quiet = null;
    else if (p.quiet) { const q = p.quiet as { from?: unknown; to?: unknown }, ok = (t: unknown): t is string => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t); if (!ok(q.from) || !ok(q.to)) throw new PkmCallError("failed", "quiet hours: from and to as HH:MM", "invalid"); next.quiet = { from: q.from, to: q.to }; }
    if (typeof p.speed === "number") next.speed = Math.min(2, Math.max(0.6, p.speed));
    if (typeof p.volume === "number") next.volume = Math.min(1, Math.max(0.1, p.volume));
    if (typeof p.wishes === "string") next.wishes = p.wishes.trim().slice(0, 1500);
    if (p.offer === false || typeof p.on === "boolean") next.offered = true;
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
    const lang = this.uiLang() ?? "en", hello = phrase("hello", lang);
    const ended = await this.announcer.read([hello], languageOf(hello, lang), window ? { window } : {});
    return { ended, where: this.announcer.lastWhere, needsClick: this.windows.needsClick, firstSoundMs: this.firstSoundMs, noVoice: this.missing };
  }
  /** After the volume, the speed or the voice was changed: one short sentence, over the one before. Not into a call, not into Silence. */
  async sample(window?: string) {
    const minute = new Date().getHours() * 60 + new Date().getMinutes(), hint = this.settings.silent ? "silent" : within(this.settings.quiet, minute) ? "quiet" : this.calls.active || await this.host?.micInUse() ? "call" : null;
    if (hint) return { hint };
    // The voice in use is to be heard: in the page's language when it speaks that.
    const ui = this.uiLang() ?? "en", id = this.speaking(), langs = id === "system" ? (await this.host!.voices().catch(() => [])).flatMap(v => v.langs) : modelOf(id)?.languages ?? [], lang = [ui, "en", ...PHRASED].find(l => speaksLanguage(langs, l)) ?? ui;
    const ended = await this.announcer.read([phrase("loud", lang)], lang, window ? { window } : {});
    return { ended, where: this.announcer.lastWhere };
  }
  /** While this sentence is said, its sound comes from here. */
  private preview: { text: string; make(): Promise<Pcm> } | null = null;
  /** "Hear it": a speaker of a natural voice; before the download, a recording the model made. */
  async hearVoice(p: Record<string, unknown>) {
    const m = modelOf(p.id), v = m && this.local(m.id);
    if (!v || !this.has(m) && !m.card) throw new PkmCallError("failed", "There is no such voice.", "invalid");
    if (this.calls.active || await this.host?.micInUse()) return { hint: "call" };
    const there = this.has(m), ui = this.uiLang() ?? "en", lang = there ? speaksLanguage(m.languages, ui) ? ui : "en" : ui === "zh" ? "zh" : "en", text = there ? phrase("hello", lang) : SAMPLE[lang];
    let sound: Promise<Pcm> | null = null, why: Why | null = null;
    const make = async (): Promise<Pcm> => {
      if (!there) return { pcm: fromAdpcm(fs.readFileSync(path.join(this.assets, `sample-${m.id}-${lang}.adpcm`))), rate: 24_000 };
      const how = { speed: this.settings.speed, lang, voice: `${m.id}/${str(p.speaker, 40)}` };
      if (v instanceof LocalVoice) return v.speak(text, how);
      v.again();
      const r = await v.whole(text, how);
      if ("why" in r) { why = r.why; throw new Error(r.why); }
      return r;
    }, mine = { text, make: () => sound ??= make() };
    this.announcer.stop();
    this.preview = mine;
    try { const ended = await this.announcer.read([text], lang, { own: true, ...(str(p.window, 60) ? { window: str(p.window, 60) } : {}) }); return { ended, ...(why ? { why } : {}) }; } finally { if (this.preview === mine) this.preview = null; }
  }
  async chooseSpeaker(p: Record<string, unknown>) {
    const v = this.local(p.id);
    if (!v?.speakers.some(s => s.id === p.speaker)) throw new PkmCallError("failed", "There is no such voice.", "invalid");
    this.settings = { ...this.settings, speakers: { ...this.settings.speakers, [v.model.id]: String(p.speaker) } };
    await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] });
    this.changed();
  }
  async state() {
    return {
      fallback: this.fallback,
      settings: { ...this.settings, vscode: undefined, far: undefined }, far: this.farState(), now: this.announcer.now, problem: this.announcer.problem, needsClick: this.windows.needsClick,
      ...await this.models(), here: this.host ? { problem: this.hostProblem } : null, noVoice: this.missing,
      call: this.callState(), machines: await this.machines(), sources: this.sources.map(({ id, label, state }) => ({ id, label, state })),
      quietNow: within(this.settings.quiet, new Date().getHours() * 60 + new Date().getMinutes()), microphone: this.host && process.platform === "win32" ? "known" : "unknown", firstSoundMs: this.firstSoundMs,
    };
  }
  /** What every PKM window shows while something is said. */
  /** What a Chat answers in a call was just said there. */
  inCallWith(chatId: unknown) { const c = this.calls.active?.callee; return (c instanceof ChatCallee || c instanceof ManagerCallee) && c.id === chatId; }
  brief() { const now = this.announcer.now; return { now, silent: this.settings.silent, on: this.settings.on }; }
  async dispose() { this.far?.close(); this.announcer.silence(); this.dictation?.end(); await this.vscode.close(true); await this.calls.close(); void this.host?.stop(); await Promise.all([...this.locals.map(v => v.stop()), ...[...this.ears.values()].map(e => e.stop()), this.better?.stop(), this.tidy?.stop(), this.thinker?.stop()]); }
}

const gb = (mb: number) => Math.ceil((mb + 400) / 1024);
/** What the recordings in `assets/` say. */
export const SAMPLE: Record<string, string> = { zh: "你好，我是 PKM，今天做什么？", en: "Hi, this is PKM. What's next?" };
/** Why a natural voice cannot be used here, in one sentence. */
export function cardWords(why: Why, v?: Verdict, ear = false): [en: string, zh: string] {
  const need = Math.ceil((v?.needMb ?? 0) / 1024), have = Math.floor((v?.haveMb ?? 0) / 1024), [it, zh, keeps, rest] = ear ? ["Better understanding", "更准的听写", "PKM keeps listening as before.", "PKM 照旧听。"] : ["This voice", "这个声音", "PKM keeps the voice you have.", "PKM 继续用你原来的声音。"];
  return why === "none" ? [`${it} needs a graphics card with at least ${need} GB of memory of its own. This computer has none that PKM can use.`, `${zh}需要一块至少有 ${need} GB 显存的独立显卡。这台电脑上没有 PKM 能用的显卡。`]
    : why === "small" ? [`${it} needs a graphics card with at least ${need} GB of memory. The one here has ${have} GB.`, `${zh}需要显存至少 ${need} GB 的显卡，这台电脑的显卡只有 ${have} GB。`]
    : why === "full" ? [`The memory of the graphics card is in use: ${need} GB are needed, ${have} GB are free. Close the program that uses it, then try again.`, `显存被占用了：需要 ${need} GB，现在只剩 ${have} GB。请关闭占用显卡的程序再试。`]
    : why === "busy" ? ["Another program is using the graphics card. Try again when it is finished.", "显卡正被别的程序使用，等它用完再试。"]
    : why === "slow" ? [ear ? `This graphics card is too slow for it. ${keeps}` : `This graphics card is too slow for this voice: it would stutter. ${keeps}`, ear ? `这块显卡太慢了。${rest}` : `这块显卡跑不动这个声音，说话会卡顿。${rest}`]
    : [`${it} does not run on this graphics card. ${keeps} A newer driver for the card may help.`, `${zh}在这块显卡上运行不了。${rest}更新显卡驱动也许有用。`];
}
const idOfInstead = (s: { instead?: string } | null) => s?.instead && `matcha/${s.instead}`;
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
/** For PKM on his own machines, through Portal: it stamps who asks. */
const mineOnly = (work: (s: Service, p: Params, peer: string) => Promise<object>) => async (args: unknown, ctx: PluginContext, call: CallInfo) => {
  const p = (args ?? {}) as Params, peer = p.portalPeer as { ownership?: string; hostId?: string } | undefined;
  const answer = (v: object, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
  if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || !peer.hostId) return answer({ state: "refused", message: "Only PKM on your own machines uses this." }, true);
  return answer(await work(await serviceOf(ctx), p, peer.hostId));
};
const str = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max) : "";
const event = (work: (s: Service, e: PkmEvent) => unknown) => async (e: PkmEvent, ctx: PluginContext) => { const s = await serviceOf(ctx); if (s.settings.on && !s.settings.silent) await work(s, e); };
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
/** What the user is told when a download fails; the exact error is in the log. */
function told(error: unknown): { error: SetupError; words: [en: string, zh: string] } {
  const e = error as { code?: string; message?: string; need?: number; free?: number; host?: string; cause?: { code?: string } }, code = e.code ?? e.cause?.code ?? "";
  const text = code === "SPACE" ? [`There is not enough room on the disk: ${e.need} MB are needed, ${e.free} MB are free.`, `磁盘空间不够：需要 ${e.need} MB，还剩 ${e.free} MB。`]
    : code === "ENOSPC" ? ["The disk is full.", "磁盘已满。"]
    : code === "DAMAGED" || /^Z_/.test(code) ? ["What arrived is not the published file, so it was thrown away. Try again.", "下载到的不是发布的文件，已经删除。请重试。"]
    : code === "BLOCKED" || /CERT|SELF_SIGNED/.test(code) ? [`This computer or its network does not let PKM fetch the file from ${e.host ?? "the publisher"}. If your company blocks it, only your administrator can change that.`, `这台电脑或它的网络不让 PKM 从 ${e.host ?? "发布者"} 下载。如果是公司的限制，只有管理员能改。`]
    : code === "HTTP" ? ["The publisher's server does not give the file now. Try again later.", "发布者的服务器现在没有提供这个文件。请稍后重试。"]
    : /^(?:EBUSY|EPERM|EACCES|ENOTEMPTY)$/.test(code) ? ["Another program has a file of it open, perhaps the virus scanner. Try again in a minute.", "有别的程序正在使用其中的文件，可能是杀毒软件。请过一分钟重试。"]
    : /^(?:E[A-Z]+|UND_ERR_\w+)$/.test(code) || /fetch failed|terminated|network/i.test(e.message ?? "") ? ["The connection broke off, or this network does not allow it. Check the internet and try again.", "连接中断，或者这个网络不允许下载。请检查网络后重试。"]
    : ["Something went wrong. Try again.", "出了点问题，请重试。"];
  const words: [string, string] = [text[0]!, text[1]!];
  return { error: new SetupError(words[0], undefined, "download", L(...words)), words };
}
const bytesIn = async (stream: AsyncIterable<Uint8Array>) => { const parts: Uint8Array[] = []; for await (const part of stream) parts.push(part); return Buffer.concat(parts); };
/** The model being fetched, or whose download failed last: the step itself names the one in use, which may be another. */
const fetches = new Map<string, { choice: Model["id"]; failed?: Localized }>(), fetchKey = (ctx: PluginContext, use: string) => `${ctx.dataDir}|${use}`;
/** One step of Set up: a model of the list. What was fetched is used at once. */
const step = (use: Use, have: Localized): Parameters<typeof setupProvider>[0][string] => {
  const missing = async (ctx: PluginContext, id: unknown) => { const m = offered().find(x => x.id === id); return m?.use === use ? missingFor(ctx, m, (await serviceOf(ctx)).partsFor(m)) : []; };
  const refuse = (why: Why, v?: Verdict) => { const [en, zh] = cardWords(why, v, use !== "voice"); return Object.assign(new SetupError(en, undefined, "card", L(en, zh)), { words: [en, zh] as [string, string] }); };
  return {
    async check(ctx) {
      if (!possible()) return { done: false, problem: { message: L("There is none for this kind of computer.", "这种电脑没有可用的版本。") } };
      const s = await serviceOf(ctx), all = (await s.models()).models, now = all.filter(m => m.use === use), declared = (ctx.manifest.setup?.steps?.find(x => x.id === use)?.choices ?? []).filter(c => all.some(m => m.id === c.id));
      return { done: now.some(m => m.installed), ...(now.some(m => m.installed) ? { detail: have } : {}), choice: now.find(m => m.inUse)?.id ?? null, choices: await Promise.all(declared.map(async c => ({ ...c, downloadBytes: bytesOf(await missing(ctx, c.id)), ...(now.find(m => m.id === c.id)?.card?.there === false ? { unavailable: L("No graphics card for it was found here.", "这台电脑上没有找到合适的显卡。") } : {}) }))) };
    },
    downloadBytes: async (choice, ctx) => bytesOf(await missing(ctx, choice)),
    // The click on a natural voice is the yes to use the graphics card, and nothing is fetched for a card that cannot do it.
    async prepare({ choice, context }) {
      const m = modelOf(choice);
      if (!m?.card) return;
      const v = await (await serviceOf(context)).card(m, true);
      if (v.problem) throw refuse(v.problem, v);
    },
    async run({ choice, context, signal, report }) {
      const m = modelOf(choice)!;
      fetches.set(fetchKey(context, use), { choice: m.id });
      const s = await serviceOf(context), parts = missingFor(context, m, s.partsFor(m)), fetchThem = (some: Part[]) => install(context, some, { signal, report: (done, total) => report(done, total, L(`${mb(done)} of ${mb(total)} MB`, `${mb(done)} / ${mb(total)} MB`)), fetch: options.fetch });
      try {
        // First the small program: it can look at every card, before some GB are fetched.
        if (m.card) { await fetchThem(parts.filter(p => p.id === "natural" || p.id === "writer")); const v = await s.card(m); if (!v.card) throw refuse(v.problem ?? "none", v); }
        await fetchThem(parts);
        if (m.card) { report(0.99, undefined, L("Trying it out…", "正在试用…")); const why = await s.onCard(m)!.trial(); if (why && why !== "cold") throw refuse(why, await s.card(m).catch(() => undefined)); }
      } catch (error) {
        fetches.delete(fetchKey(context, use));
        if (signal.aborted) throw error;
        context.log.warn(`the download of ${m.id}: ${(error as Error).message}`);
        const why = error instanceof SetupError && "words" in error ? { error, words: error.words as [string, string] } : told(error);
        fetches.set(fetchKey(context, use), { choice: m.id, failed: L(...why.words) });
        throw why.error;
      }
      fetches.delete(fetchKey(context, use));
      await s.choose(m.id);
    },
  };
};
const setUp: ReturnType<typeof setupProvider> = (() => {
  const provider = setupProvider({
    voice: step("voice", L("The local voice is here.", "本地语音已就绪。")),
    listen: step("listen", L("PKM can listen.", "可以听你说话了。")),
    write: step("write", L("What was heard is put right.", "听写的文字会自动校正。")),
    think: step("think", L("PKM can think on this computer.", "PKM 可以在这台电脑上思考。")),
  });
  type Call = (params: unknown, ctx: PluginContext, call: CallInfo) => Promise<unknown>;
  const about = (method: unknown): Call => async (params, ctx, call) => {
    const status = await (method as Call)(params, ctx, call) as { steps: Array<{ id: string; state: string }> };
    return { ...status, steps: status.steps.map(s => {
      const f = fetches.get(fetchKey(ctx, s.id));
      return !f ? s : s.state === "running" ? { ...s, choice: f.choice } : f.failed ? { ...s, state: "failed", progress: null, choice: f.choice, error: { message: f.failed, code: "download" } } : s;
    }) };
  };
  const run = about(provider.run), named = Object.fromEntries(Object.entries(provider).map(([name, method]) => [name, about(method)])) as ReturnType<typeof setupProvider>;
  return { ...named, async run(params, ctx, call) {
    // The user may have agreed to another number: PKM's Set up shows the manifest's (Linux) as long as it has no answer from
    // here, and a page can be older than what is there. Less, or hardly more, than what was shown needs no new question.
    const p = (params ?? {}) as Params, m = modelOf(p.choice), agreed = Number(p.confirmBytes), bytes = m ? bytesOf(missingFor(ctx, m, (await serviceOf(ctx)).partsFor(m))) : 0;
    return run(agreed > 0 && bytes <= agreed * 1.05 ? { ...p, confirmBytes: bytes } : p, ctx, call);
  } };
})();
/** Sound as it comes from another plugin (a meeting, a recording) → text. */
async function hearStream(s: Service, call: CallInfo) {
  const engine = s.ear();
  if (!engine) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
  await engine.start();
  const texts: string[] = [];
  let writing: Promise<unknown> = Promise.resolve(), odd: Uint8Array | null = null;
  const ear = engine.listen(e => { if (e.ev === "final" && e.text) texts.push(e.text); writing = writing.then(() => call.stream!.write(`${JSON.stringify(e)}\n`)).catch(() => undefined); }, "free");
  try {
    for await (const chunk of call.input!) { const all: Uint8Array = odd ? Buffer.concat([odd, chunk]) : chunk, even = all.length & ~1; odd = even < all.length ? all.slice(even) : null; ear.push(all.subarray(0, even)); }
    // Two seconds of silence end the last sentence.
    ear.push(new Uint8Array(64_000));
    await engine.engine.memory();
    for (let i = 0, n = -1; i < 40 && n !== texts.length; i++) { n = texts.length; await new Promise(r => setTimeout(r, 1200)); }
    await writing;
    return { text: texts.join(" ") };
  } finally { ear.close(); }
}

/** `{ text, lang?, voice?, speed? }` → `{ blob, mime, rate, ms, voice }`. `voice`: an id from `voices`; the answer names who really spoke: another one while the graphics card is busy, or when that person does not speak the language. */
async function synthesize(p: unknown, ctx: PluginContext, call: CallInfo) {
  const a = (p ?? {}) as Params, text = str(a.text, 5001).trim();
  if (!text || text.length > 5000) throw new PkmCallError("failed", "text: 1 to 5000 characters", "invalid");
  if (a.format !== undefined && a.format !== "wav") throw new PkmCallError("failed", "format: wav", "invalid");
  const s = await serviceOf(ctx), hint = typeof a.lang === "string" && /^[a-z]{2,3}(?:[-_]|$)/i.test(a.lang) ? codeOf(a.lang) : languageOf(text), { sentences } = toRead(text, undefined, hint), sounds: Pcm[] = [];
  for (const sentence of sentences) { if (call.signal?.aborted) throw new PkmCallError("cancelled", "cancelled"); sounds.push(await s.synth(sentence, voiceLanguage(sentence, hint), typeof a.speed === "number" ? Math.min(2, Math.max(0.6, a.speed)) : 1, str(a.voice, 300) || undefined).catch(error => { throw error instanceof NoVoice ? new PkmCallError("failed", `${error.message} Get one in Settings › Voice.`, "no-voice") : error; })); }
  if (!sounds.length) throw new PkmCallError("failed", "There is nothing to say in this text.", "nothing");
  // Two system voices may have two rates (Chinese and English): the first one's counts, the others are fitted.
  const rate = sounds[0].rate, by = sounds[0].voice, whole = { pcm: Buffer.concat(sounds.map(x => x.rate === rate ? x.pcm : resample(x, rate))), rate };
  const blob = await ctx.blobs.create(toWav(whole), { memory: true, ttlMs: 60_000 }).catch(() => ctx.blobs.create(toWav(whole)));
  return { blob, mime: "audio/wav", rate, ms: Math.round(msOf(whole)), ...(by ? { voice: by } : {}) };
}

export default definePlugin({
  async activate(ctx) { await serviceOf(ctx); },
  async deactivate(ctx?: PluginContext) { for (const [dir, s] of services) if (!ctx || dir === ctx.dataDir) { services.delete(dir); await s.dispose(); } },
  capabilities: {
    "pkm.speech": {
      // Actions of PKM's Recipes (`contributes.automations`, automations.ts).
      "automations.transcribe_audio": async (p, ctx) => transcribeAudio(ctx, { transcribe: async wav => (await serviceOf(ctx)).transcribe(wav) }, p as { sound: string }),
      "automations.speak_text": async (p, ctx, call) => speakText(ctx, async a => await synthesize(a, ctx, call) as never, p as { text: string; voice?: string }),
      synthesize,
      /** `{ blob | base64 }` (WAV, 16 bit, at most ten minutes) → `{ text, ms, tookMs }`; as a duplex call: 16 kHz mono 16-bit sound in, NDJSON `{ ev: "start" | "partial" | "final", text? }` out. */
      async transcribe(p, ctx, call) {
        const a = (p ?? {}) as Params, s = await serviceOf(ctx);
        if (call.input && call.stream) return hearStream(s, call);
        const wav = typeof a.base64 === "string" ? Buffer.from(a.base64, "base64") : a.blob ? await bytesIn(ctx.blobs.read(a.blob as never)) : null;
        if (!wav?.length || wav.length > 60e6) throw new PkmCallError("failed", "blob or base64: a WAV file of at most 60 MB", "invalid");
        try { return await s.transcribe(wav); } catch (error) { throw error instanceof PkmCallError ? error : new PkmCallError("failed", (error as Error).message, "invalid"); }
      },
      /** Everybody who can speak here now, the same list and ids as long as nothing is installed or removed: `{ id, name, languages, sounds?: { en, "zh-hans" }, kind }`. Give `id` as `voice` to `synthesize`; persons of one model change from sentence to sentence without loading anything. */
      voices: async (_p, ctx) => ({ voices: (await (await serviceOf(ctx)).voices()).map(v => ({ ...v, languages: [...new Set(v.langs.map(codeOf))] })) }),
/** `languages`: what can be spoken; `listens`: what can be understood. Codes like "fr". */
      status: async (_p, ctx) => { const s = await serviceOf(ctx), voices = await s.voices(); return { ready: voices.length > 0, languages: [...new Set(voices.flatMap(v => v.langs.map(codeOf)))], local: voices.some(v => v.kind === "local"), transcribe: !!s.ear(), listens: s.callState().listens }; },
    },
    "pkm.voice": {
      announce: async (p, ctx, call) => (await serviceOf(ctx)).announce((p ?? {}) as Params, call),
      state: user(async (s, p) => { await s.seen(p.locale); return s.state(); }),
      now: user(s => s.brief()),
      set: user((s, p) => s.set(p)),
      /** `{ hostId }`: his other computer listens and speaks for this one; `{ voice }`: speaks too; `{ on: false }`: no longer. */
      far: user((s, p) => s.useFar(p)),
      test: user(async (s, p) => { await s.seen(p.locale); return s.test(str(p.window, 60) || undefined); }),
      read: user((s, p) => s.read(str(p.text, 400_000), { ...(p.title ? { title: str(p.title, 200) } : {}), ...(p.window ? { window: str(p.window, 60) } : {}) })),
      stop: user(s => { s.announcer.stop(); return s.brief(); }),
      pause: user((s, p) => { s.announcer.pause(p.on !== false); return s.brief(); }),
      silence: user(async (s, p) => { await s.set({ silent: p.on !== false }); return s.brief(); }),
      source: user(async (s, p) => { await s.source(str(p.id, 200), str(p.state, 20)); return s.state(); }),
      chats: user(async s => ({ chats: ((await s.ctx.call<any>("pkm.chat", "list", {})).chats as any[]).filter(c => !c.trashedAt).slice(0, 60).map(c => ({ id: c.id, title: String(c.title ?? "") })) })),
      models: user(s => s.models()),
      sample: user(async (s, p) => { await s.seen(p.locale); return s.sample(str(p.window, 60) || undefined); }),
      "card": user(async (s, p) => { const m = modelOf(p.id); if (!m?.card) throw new PkmCallError("failed", "There is no such voice.", "invalid"); const v = await s.card(m, true), [en, zh] = v.problem ? cardWords(v.problem, v, m.use !== "voice") : ["", ""]; return { ok: !v.problem, ...(v.problem ? { problem: v.problem, text: L(en, zh) } : {}) }; }),
      hear: user(async (s, p) => { await s.seen(p.locale); return s.hearVoice(p); }),
      speaker: user(async (s, p) => { await s.chooseSpeaker(p); return s.models(); }),
      "models.use": user(async (s, p) => { await s.choose(str(p.id, 40) as Model["id"], p.on !== false); return s.models(); }),
      "models.remove": user(async (s, p) => { await s.removeModel(p.id); return s.models(); }),
      // Dictation for an input of PKM (the shell only, after the user's click): sound in, words out in the answers.
      "dictate.state": user(s => s.dictates()),
      "dictate.open": user(s => s.startDictation()),
      "dictate.push": user((s, p) => {
        const pcm = Buffer.from(str(p.pcm, 1_400_000), "base64");
        const d = s.dictationOf(p.id);
        return { words: d.push(Number(p.n), pcm.subarray(0, pcm.length & ~1)), ready: d.listening, on: s.dictates().on ?? null };
      }),
      "dictate.language": user((s, p) => s.speaks(expectOf(p.lang))),
      "dictate.close": user(async (s, p) => ({ words: await s.dictationOf(p.id).close() })),
      "call.partners": user(s => s.partners()),
      /** Whether there is a manager to talk to (the button in PKM Chat). */
      "call.manager": user(async s => ({ there: await s.managed() })),
      "call.open": user((s, p) => s.openCall(p)),
      "call.test": user((s, p) => s.openMicTest(p)),
      "call.state": user(s => s.callState()),
      "call.end": user(async s => { await s.calls.hangUp(); return s.callState(); }),
      /** VS Code's own Voice Mode and dictation: `{ on }` switches it, `{ talk }` also Voice Mode, `{ renew: true }` makes another address. */
      "vscode.state": user(s => s.vscode.state()),
      /** What PKM's extension sees in VS Code's settings (framework/hosts/vscode/src/vscode-voice.ts). */
      "vscode.seen": user((s, p) => s.vscode.seen(p)),
      "vscode.set": user((s, p) => s.vscode.set(p)),
      take: user((s, p) => s.windows.take(str(p.id, 80), str(p.window, 60), { audio: (p.can as Params)?.audio === true, any: (p.can as Params)?.any === true, langs: ((p.can as Params)?.langs as unknown[] ?? []).map(String).slice(0, 60) })),
      piece: user(async (s, p) => ({ piece: await s.windows.piece(str(p.id, 80), str(p.window, 60), Number(p.index)) })),
      report: user((s, p) => { s.windows.report(str(p.id, 80), str(p.window, 60), p.state === "started" ? "started" : p.state === "done" ? "done" : "failed", Number(p.index)); return {}; }),
    },
    "pkm.setup": setUp,
    /** The model on the graphics card, for the manager and for every other Chat that chooses it. */
    "pkm.model": {
      describe: async (_p, ctx) => { const s = await serviceOf(ctx); return description(!!s.thinker && s.has(s.thinker.model)); },
      models: async (_p, ctx) => { const s = await serviceOf(ctx); return { models: s.thinker && s.has(s.thinker.model) ? [s.thinker.info()] : [] }; },
      chat: async (p, ctx, call) => { const s = await serviceOf(ctx); if (!s.thinker || !s.has(s.thinker.model) || (p as ChatParams)?.model !== s.thinker.model.id) throw modelError({ kind: "invalid-request", message: "This model is not here. Get it in Settings › Voice." }); return s.thinker.chat(p as ChatParams, call); },
    },
  },
  tools: {
    voice_say: mineOnly((s, p) => s.fromMachine(p)),
    voice_far: mineOnly((s, p, peer) => s.lend.answer(peer, p)),
  },
  commands: {
    stop: async (_a, ctx, call) => { if (isLocalUser(call)) (await serviceOf(ctx)).announcer.stop(); return {}; },
    silence: async (_a, ctx, call) => { if (!isLocalUser(call)) return {}; const s = await serviceOf(ctx); await s.set({ silent: !s.settings.silent }); return { silent: s.settings.silent }; },
  },
  events: {
    "attention.changed": event((s, e) => s.settings.needs && e.kind === "event" ? s.events.needs() : undefined),
    "pkm.chatroom.message": (e: PkmEvent) => RoomCallee.event(e),
    "pkm.chat.reply.end": (e: PkmEvent) => ManagerCallee.event(e),
    "chat.manager.say": (e: PkmEvent) => ManagerCallee.event(e),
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
