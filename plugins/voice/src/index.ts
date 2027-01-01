/**
 * pkm.voice: talking with PKM. It speaks and listens only in a call (`calls.ts`, or VS Code's Voice Mode, `vscode/`), listens while the
 * user has clicked a microphone (`dictation.ts`), and reads one text aloud when he clicks that (`core/aloud.ts`). By itself it says
 * nothing: no event of PKM leads here. Outside of these no model and no program of it runs. Everything is computed on the user's own machines.
 *
 * `pkm.speech` v1 for other plugins: text → sound (`synthesize`), sound → text (`transcribe`), only for something the user started;
 * `voices`, `status`. `pkm.voice` v1 is for the user only.
 */
import { definePlugin, isLocalUser, PkmCallError, SetupError, setupProvider, type CallInfo, type Localized, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { type ChatParams, modelError } from "@pkm/sdk/contracts/model";
import { SAY, Trial, type Verdict as Tried } from "./trial.js";
import { fromRecipe, speakText, transcribeAudio } from "./automations.js";
import { Dictation, type Expect, expectOf } from "./dictation.js";
import fs from "node:fs";
import path from "node:path";
import { Aloud, type Output, type Speech } from "./core/aloud.js";
import { toRead } from "./core/brief.js";
import { codeOf, type Lang, languageOf, speaksLanguage, voiceLanguage } from "./core/language.js";
import { phrase } from "./core/phrases.js";
import { Calls, lookOf } from "./calls.js";
import type { CallTools } from "./call.js";
import { Engine } from "./engine/client.js";
import { hasManager, ManagerCallee, PKM_NAME } from "./manager.js";
import { actsUnasked, ChatCallee, nameOf, RoomCallee, type Member, type Target } from "./minds.js";
import { Here, type Machine, machines, unmarked, Windows } from "./outputs.js";
import { askFar, type Chosen, Far, type FarTimes } from "./far/far.js";
import { type Can, Lend } from "./far/lend.js";
import { Hearing } from "./hearing.js";
import { sayable, withDone } from "./core/named.js";
import { Names } from "./names.js";
import { ask, nvidia, permitted, type Verdict } from "./natural/card.js";
import { fromAdpcm } from "./natural/shape.js";
import { CardEar, type EarTimes } from "./natural/ear.js";
import { Tidy } from "./natural/tidy.js";
import { description, Thinker } from "./think/thinker.js";
import { type Left, NaturalVoice, type Times, type Why } from "./natural/voice.js";
import { bytesOf, catalog, complete, install, mb, type Model, missingFor, modelOf, MODELS, naturalFor, offered, programFor, type Part, partsOf, pathsFor, possible, remove, type Use } from "./parts.js";
import { speakerOf } from "./speakers.js";
import { leveler, LocalVoice, MacHost, NoVoice, type Player, type Voice, type VoiceInfo, WindowsHost } from "./voices.js";
import type { Wanted } from "./brain.js";
import { type Kept, VsCodeDoor } from "./vscode/door.js";
import { fromWav, louder, msOf, resample, toWav, type Pcm } from "./wav.js";

export interface Settings {
  /** His other computers may use the graphics card here. */ lend: boolean; /** His other computer that listens and speaks for this one: his click. */ far?: Chosen;
  /** Why this computer has no recognizer of its own. */ here?: Ending;
  speed: number; volume: number; /** The voice that is asked first; another one speaks what it cannot. `auto`: the computer's own, else a downloaded one. */
  voice: "auto" | "system" | Model["id"]; listen: Model["id"]; /** The light recognizer that works with the better one. */ light?: Model["id"]; locale?: string;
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
  /** Memory of the biggest graphics card, as it was seen after his last click. */
  cardMb?: number;
}
const DEFAULTS: Settings = { spoken: "auto", lend: true, speed: 1, volume: 0.6, leveled: true, voice: "auto", listen: "x-asr" };
/** Until 0.4.0-beta.7 PKM also spoke outside of a call: when something needed the user or was finished. */
const GONE = ["on", "silent", "needs", "done", "others", "machines", "quiet", "where", "chats", "offered"];

export interface Options { platform?: NodeJS.Platform; host?: (Voice & Player) | null; /** Pretend engines, by model: these count as installed. */ engines?: Partial<Record<Model["id"], Engine>>; /** A pretend engine that only finds the pauses. */ alone?: Engine; /** A pretend program for the graphics card, and shorter times. */ natural?: { models: Array<Model["id"]>; program: string; assets?: string; times?: Partial<Times>; ear?: Partial<EarTimes>; idle?: { idle: number; watch: number } }; far?: Partial<FarTimes>; takeBackMs?: number; holdMs?: number; /** Hands-free with the manager: the silence that ends a message. */ gatherMs?: number; fetch?: typeof fetch; machines?: () => Promise<Machine[]>; windowTimes?: { take: number; start: number; silent: number } }
let options: Options = {};
/** For tests. */
export const useOptions = (o: Options) => { options = o; };
export { Trial } from "./trial.js";
export { fromRecipe, speakText, transcribeAudio } from "./automations.js";
export { Aloud } from "./core/aloud.js";
export { firstSentence, secret, toRead } from "./core/brief.js";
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
export { Here, Windows } from "./outputs.js";
export { judge, parseSmi, together } from "./natural/card.js";
export { about, fromAdpcm, longest, Stretch, toAdpcm, Trim } from "./natural/shape.js";
export { SPEAKERS, speakerOf } from "./speakers.js";
export { change } from "./timbre.js";
export { NaturalVoice, rest } from "./natural/voice.js";
export { digitsIn } from "./core/digits.js";
export { Terms } from "./core/terms.js";
export { merge } from "./core/cleanup.js";
export { answerIn, readAnswer } from "./core/answers.js";
export { Far } from "./far/far.js";
export { Lend } from "./far/lend.js";
export { connect, Owner } from "./far/seal.js";
export { grammar, prompt, Reader } from "./think/form.js";
export { soundsLike } from "./core/sound.js";
export { contextFor, echoes, written } from "./core/vocabulary.js";
export { MOST_UNLIKE, sayable, unlike, withDone, withNames } from "./core/named.js";
export { Hearing } from "./hearing.js";
export { bytesOf, catalog, install, modelOf, MODELS, partsOf, remove, untar } from "./parts.js";
export { LocalVoice, MacHost, NoVoice, pick, WindowsHost } from "./voices.js";
export { Leveler, limit, loudness, TARGET } from "./level.js";
export { fromWav, louder, resample, toWav } from "./wav.js";
export { addressOf, newSecret, VsCodeVoice, VSCODE_PORT } from "./vscode/service.js";
export { CHECKED, settingsFor, VsCodeDoor } from "./vscode/door.js";
export { named, spokenAnswer, wish } from "./vscode/brain.js";

export class Service {
  settings: Settings = DEFAULTS;
  readonly host: (Voice & Player) | null;
  /** The voices that can be downloaded. */
  readonly locals: Array<LocalVoice | NaturalVoice>;
  /** The recognizers, each in a process of its own, only during a call or a `transcribe`. */
  private readonly ears = new Map<Model["id"], Engine>();
  /** Without any download: finds the pauses, and his other computer reads. */
  private readonly lone: Engine;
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
  readonly aloud: Aloud;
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
    this.lone = options.alone ?? new Engine(path.join(dist, "engine.js"), () => ({ runtime: "", alone: path.join(ctx.pluginDir, "assets", "silero-vad.f16") }), line => ctx.log.warn(line), 1, true);
    const m = (options.natural ? MODELS : offered()).find(x => x.use === "listen" && x.card);
    this.better = m ? new CardEar(m, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, m), () => { const pcm = fromAdpcm(fs.readFileSync(path.join(this.assets, "sample-qwen3-tts-zh.adpcm"))); return resample({ pcm, rate: 24_000 }, 16_000); }, () => this.names.terms, options.natural?.ear, options.natural?.idle) : null;
    const w = (options.natural ? MODELS : offered()).find(x => x.use === "write");
    this.tidy = w ? new Tidy(w, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, w), () => this.names.terms, () => this.settings.wishes ?? "", options.natural?.idle) : null;
    const b = (options.natural ? MODELS : offered()).find(x => x.use === "think");
    this.thinker = b ? new Thinker(b, ctx, () => options.natural ? { program: options.natural.program, model: "model.gguf" } : naturalFor(ctx, b), options.natural?.idle) : null;
    this.lend = new Lend(ctx.dataDir, {
      allowed: () => this.settings.lend, can: () => this.canLend(), better: () => this.lent().better, tidy: () => this.lent().tidy,
      awake: () => { this.lentUntil = Date.now() + 60_000; }, asleep: () => { this.lentUntil = 0; },
      wakeVoice: () => { const v = this.lent().voice; if (v && !v.off) void v.engine.soon().catch(() => undefined); },
      speak: async (text, { lang, speed, patient }, group, on) => {
        const v = this.lent().voice;
        if (!v || !speaksLanguage(v.model.languages, lang)) return { text, why: "none" };
        if (patient && !v.off) await v.engine.start().catch(() => undefined);
        return v.stream(text, group, { speed, lang }, on);
      }, hush: group => this.lent().voice?.engine.hush(group),
    });
    this.calls = new Calls(ctx, { heard: () => this.where(), tools: () => this.callTools(), voiceReady: () => this.canSpeak(), warm: () => this.warm(), wanted: { get: () => this.settings.wanted, set: async wanted => { this.settings = { ...this.settings, wanted }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); } }, takeBackMs: options.takeBackMs, holdMs: options.holdMs, joinMs: options.gatherMs });
    this.vscode = new VsCodeDoor(ctx, () => this.callTools(), { get: () => this.settings.vscode, set: async vscode => { this.settings = { ...this.settings, vscode }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); } },
      async () => await this.managed() ? ManagerCallee.open(ctx, "PKM") : null);
    const first = (ms: number) => { this.firstSoundMs = Math.round(ms); };
    this.windows = new Windows((topic, payload) => void ctx.publish(topic, payload, { durable: false }).catch(() => undefined),
      { can: lang => !!this.preview || !!this.localFor(lang), wav: async (text, lang) => toWav(this.preview?.text === text ? await this.preview.make() : await this.whole(this.localFor(lang)!, text, lang, this.settings.speed)).toString("base64"), missing: lang => this.lacks(lang), speed: () => this.settings.speed, volume: () => this.settings.volume }, options.windowTimes, first);
    this.aloud = new Aloud({ outputs: s => this.outputs(s, first), changed: () => void ctx.publish("voice.state", {}, { durable: false }).catch(() => undefined) });
    // Asleep unless somebody talks: a program stays while one of these is true, and ends seconds after.
    const now = () => this.talking || Date.now() < this.lentUntil;
    for (const e of [...this.locals.map(v => v.engine), this.better?.engine, this.tidy?.engine, this.thinker?.engine]) if (e) e.wanted = now;
  }
  /** He is in a call, here or in VS Code. */
  get talking(): boolean { return !!this.calls.active || this.vscode.talking; }
  /** Another computer of his is in a call or dictates and uses the card here. */
  private lentUntil = 0;

  load(): Promise<void> {
    return this.loaded ??= (async () => {
      const s = await this.ctx.store.get<Partial<Settings>>("settings"), kept = Object.fromEntries(Object.entries(s.value ?? {}).filter(([k]) => !GONE.includes(k)));
      this.settings = { ...DEFAULTS, ...kept };
      // What made PKM speak outside of a call is gone, also from the store.
      if (s.value && Object.keys(kept).length < Object.keys(s.value).length) await this.ctx.store.commit({ changes: [{ key: "settings", value: kept }, { key: "sources", value: null }, { key: "told", value: null }] }).catch(error => this.ctx.log.warn(`old settings: ${(error as Error).message}`));
      // Until then 100 % was the beginning: who had that never moved it.
      if (s.value && !s.value.leveled && this.settings.volume === 1) this.settings.volume = DEFAULTS.volume;
      // Until 0.2 there was one local voice.
      if (this.settings.voice as string === "local") this.settings.voice = "matcha";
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
    if (click && (await permitted(this.ctx)).granted) await nvidia(this.ctx, true);
    // The other natural voice may be sitting on the card.
    if (m.use === "voice") for (const v of this.locals) if (v instanceof NaturalVoice && v.model !== m) await v.stop();
    const v = await this.onCard(m)!.engine.look(m.card!.needMb, options.natural?.program ?? programFor(this.ctx, m) ?? undefined), all = v.card || v.problem ? await nvidia(this.ctx) : null, most = all && Math.max(...all.map(c => c.totalMb));
    if (most && most !== this.settings.cardMb) { this.settings = { ...this.settings, cardMb: most }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); }
    return v;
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
  /** There is no recognizer here, and he chose a computer that has one. While it is away this stays so: only what he says waits or is refused. */
  private onlyThere() { return !!this.far && !this.listening() && (this.far.up ? this.far.can.ear : this.far.to.ear !== false); }
  /** How getting a recognizer for this computer ended. */
  async hereFailed(how: Ending | null) { if (this.settings.here === (how ?? undefined)) return; this.settings = { ...this.settings, here: how ?? undefined }; await this.ctx.store.commit({ changes: [{ key: "settings", value: this.settings }] }); this.changed(); }
  /** One line for each computer: what was tried, and how it ended. The same words wherever PKM says that somebody else listens. */
  private lines(name: string, there: "ready" | "away" | "changed" = "ready"): Localized[] {
    const own = this.listening(), [en, zh] = own ? [`has ${partName(own)}`, `有 ${partName(own)}`] : ENDED[this.settings.here ?? "none"], ear = partName(modelOf("qwen3-asr")!);
    return [L(`This computer · ${en}`, `这台电脑 · ${zh}`), there === "ready" ? L(`${name} · ready (${ear})`, `${name} · 可以用（${ear}）`) : there === "away" ? L(`${name} · cannot be reached`, `${name} · 连不上`) : L(`${name} · not the same as before`, `${name} · 和之前不一样了`)];
  }
  /** Where he is heard now, for the sign beside a microphone. null: he did not choose another computer. */
  where(): Where | null {
    if (!this.far) return null;
    const on = this.heardOn(), f = this.far, lines = this.lines(f.to.alias, f.changed ? "changed" : f.up ? "ready" : "away");
    return on ? { at: "server", name: on, lines, ...(f.tookMs !== null ? { ms: f.tookMs } : {}), ...(!this.listening() && f.left > SOON_MS ? { left: f.left } : {}) } : { at: this.listening() ? "here" : "nowhere", name: f.to.alias, lines };
  }
  listensThere(): string | null { return this.onlyThere() ? this.far!.to.alias : null; }
  ear(): Hearing | null {
    const m = this.listening(), engine = m ? this.ears.get(m.id)! : this.onlyThere() ? this.lone : null;
    if (!engine) return this.hearing = null;
    const better = m && this.chosenEar() === this.better?.model ? this.better : null, tidy = m && this.tidy && this.tidy.model !== this.leaving && this.has(this.tidy.model) ? this.tidy : null, h = this.hearing;
    return h?.engine === engine && h.better === better && h.tidy === tidy && h.far === this.far ? h : this.hearing = new Hearing(engine, better, tidy, this.names, this.far, () => this.settings.wishes ?? "");
  }
  /** The local voices that are there, the chosen one first. */
  private voicesHere() { const all = this.locals.filter(v => this.has(v.model) && v.model !== this.leaving), chosen = all.find(v => v.model.id === this.settings.voice); return chosen ? [chosen, ...all.filter(v => v !== chosen)] : all; }
  private localFor(lang: Lang) { const all = this.voicesHere(), fit = (n: number) => all.find(v => speaksLanguage(v.model.languages, lang) === n); return fit(2) ?? fit(1); }
  /** The voice that is asked first: a model, `system`, or null when there is none at all. */
  private speaking(): string | null { const all = this.voicesHere(); return all[0] && (all[0].model.id === this.settings.voice || !this.host) ? all[0].model.id : this.host ? "system" : null; }
  /** Both lists for the page: what can be chosen, what is there, what is in use. */
  async models() {
    const listening = this.chosenEar()?.id, speaking = this.speaking(), parts = catalog(), cards = await this.anyCard(), thinks = await this.thinksHere(), biggest = this.settings.cardMb ?? Infinity;
    const row = (m: Model) => { const own = parts.find(p => p.id === m.part)!, needed = this.partsFor(m), missing = missingFor(this.ctx, m, needed), have = this.has(m);
      return { id: m.id, use: m.use, languages: m.languages, installed: have, inUse: m.use === "think" ? thinks : m.use === "write" ? have : m.id === (m.use === "listen" ? listening : speaking), bytes: bytesOf(missing), megabytes: mb(bytesOf(have ? [own] : missing)), name: own.name, by: m.by, licence: own.licence, licenceUrl: m.licenceUrl, source: own.source, limits: m.limits === true, rough: m.rough === true,
        ...(m.card ? { card: { there: cards && (m.use !== "think" || biggest >= m.card.needMb), needGb: gb(m.card.needMb) } } : {}), ...(m.use === "listen" && !m.card && this.better && listening === this.better.model.id && m === this.listening() ? { helps: true } : {}), ...speakers(this.local(m.id)) }; }, speakers = (v?: LocalVoice | NaturalVoice) => v ? { speakers: v.speakers.map(({ id, name, sounds }) => ({ id, name, sounds })), speaker: v.chosen().id } : {};
    const host = this.host && await this.host.voices().catch(error => { this.hostFails(error); return []; });
    return { possible: possible(), system: host ? { languages: [...new Set(host.flatMap(v => v.langs.map(codeOf)))], inUse: speaking === "system", problem: this.hostProblem } : null, models: offered().map(row) };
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
      if (m.use === "voice") this.aloud.stop(); else if (m.use !== "think") this.dictation?.end();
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
    if (!this.onlyThere()) void this.lone.stop();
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
  dictates() { const on = this.heardOn(), where = this.where(); return { ready: this.ear() !== null, ...(on ? { on } : {}), ...(where ? { where } : {}), lang: this.settings.spoken, hint: this.listening()?.id === "sense-voice" }; }
  startDictation() {
    const ear = this.ear();
    if (!ear) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
    if (this.calls.active) throw new PkmCallError("failed", "You are in a call. Hang up first.", "in-call");
    this.dictation?.end();
    this.aloud.stop();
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
  callState() { return { ...this.calls.state(), listens: this.hears() }; }
  /** The languages that are understood, here or there. */
  private hears(): readonly Lang[] { return this.listening()?.languages ?? (this.onlyThere() ? modelOf("qwen3-asr")!.languages : []); }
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
    if (fresh || Date.now() - this.machinesNow.at > (this.machinesNow.list.length ? 30_000 : 5_000)) this.machinesNow = { at: Date.now(), list: await (options.machines ?? (() => machines(this.ctx)))() };
    return this.machinesNow.list;
  }
  private async outputs(speech: Speech, first: (ms: number) => void): Promise<Output[]> {
    this.missing = [];
    const here = this.host ? [new Here(this.host, { speak: (t, lang) => this.synth(t, lang), volume: () => this.settings.volume, missing: lang => this.lacks(lang) }, first)] : [];
    // The button was pressed in a window: the user is there. How a voice sounds is heard here first.
    return speech.window && !speech.own ? [this.windows, ...here] : [...here, this.windows];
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
  private lookAround(): Promise<void> {
    this.looking ??= (async () => {
      const old = JSON.stringify([...this.looked.values()].map(l => l.can)), all = (await this.machines()).filter(m => m.online && Date.now() - (this.looked.get(m.hostId)?.at ?? 0) > (this.looked.get(m.hostId)?.can ? 60_000 : 8_000));
      await Promise.all([this.far?.fresh(4000), ...all.slice(0, 12).map(async m => this.looked.set(m.hostId, { at: Date.now(), can: await askFar(this.ctx, m.hostId, { op: "look" }, 4000).then(r => r.state === "ok" ? r.can as Can : null, () => null) }))]);
      if (JSON.stringify([...this.looked.values()].map(l => l.can)) !== old) this.changed();
    })().catch(() => undefined).finally(() => { this.looking = null; });
    return this.looking;
  }
  private notMine: string[] = [];
  private notMineAt = 0;
  private async lookForMine() { if (Date.now() - this.notMineAt < 5000) return; this.notMineAt = Date.now(); const now = await unmarked(this.ctx); if (now.join() !== this.notMine.join()) { this.notMine = now; this.changed(); } }
  private offers() { return this.machinesNow.list.filter(m => m.online && m.hostId !== this.settings.far?.hostId).map(m => ({ hostId: m.hostId, alias: m.alias, can: this.looked.get(m.hostId)?.can ?? null })); }
  private farState() {
    void this.lookAround();
    const f = this.far, to = this.settings.far, others = this.offers();
    const nobody = !this.ear();
    if (nobody) void this.lookForMine();
    return { alone: this.onlyThere() || nobody, lines: to ? this.where()?.lines : undefined, ...(nobody ? { unmarked: this.notMine, silent: others.filter(o => this.looked.has(o.hostId) && !o.can).map(o => o.alias) } : {}), chosen: to && f ? { hostId: to.hostId, alias: to.alias, voice: to.voice, up: f.up, changed: f.changed, ear: f.can.ear, speaker: f.can.voice?.name ?? null } : null,
      offers: others.filter(o => o.can?.ear || o.can?.voice).map(o => ({ hostId: o.hostId, alias: o.alias, ear: o.can!.ear, speaker: o.can!.voice?.name ?? null, text: goesTo(o.alias), lines: this.lines(o.alias) })), empty: others.filter(o => o.can?.card && !o.can.ear && !o.can.voice).map(o => o.alias) };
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
      far = { hostId: m.hostId, alias: m.alias, key: r.key, voice: true, ear: r.can?.ear === true };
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

  /**
   * For another plugin that has a microphone: can it begin now, and where is he heard? `offer`: nobody listens here, but another of his computers would after his click.
   */
  async listensNow(): Promise<{ transcribe: boolean; listensOn?: { at: "here" | "server"; name?: string; lines?: Localized[] }; offer?: { at: "server"; id: string; name: string; text: Localized; lines: Localized[] } }> {
    if (this.listening()) { const name = this.heardOn(); return { transcribe: true, listensOn: name ? { at: "server", name, lines: this.where()!.lines } : { at: "here" } }; }
    if (this.onlyThere()) { const far = this.far!; if (!far.up) await far.look(); return { transcribe: far.up && far.can.ear, listensOn: { at: "server", name: far.to.alias, lines: this.where()!.lines } }; }
    if (this.settings.far) return { transcribe: false };
    await Promise.race([this.lookAround(), new Promise(r => setTimeout(r, 4500).unref?.())]);
    const o = this.offers().find(x => x.can?.ear);
    return { transcribe: false, ...(o ? { offer: { at: "server" as const, id: o.hostId, name: o.alias, text: goesTo(o.alias), lines: this.lines(o.alias) } } : {}) };
  }

  // ---- the user -----------------------------------------------------------------------------------------------------
  async set(p: Record<string, unknown>) {
    const next = { ...this.settings };
    if (typeof p.lend === "boolean") next.lend = p.lend;
    if (typeof p.speed === "number") next.speed = Math.min(2, Math.max(0.6, p.speed));
    if (typeof p.volume === "number") next.volume = Math.min(1, Math.max(0.1, p.volume));
    if (typeof p.wishes === "string") next.wishes = p.wishes.trim().slice(0, 1500);
    this.settings = next;
    await this.ctx.store.commit({ changes: [{ key: "settings", value: next }] });
    return this.state();
  }
  async read(text: string, more: { title?: string; window?: string }) {
    const { sentences, lang } = toRead(text);
    if (!sentences.length) throw new PkmCallError("failed", "There is nothing to read aloud in this text.", "nothing");
    // Answers at once; the state tells the rest.
    void this.aloud.read(sentences, lang, more).then(e => { if (e === "nowhere") this.ctx.log.warn("nothing could read the text aloud"); });
    return { sentences: sentences.length };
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
    this.aloud.stop();
    this.preview = mine;
    try { const ended = await this.aloud.read([text], lang, { own: true, ...(str(p.window, 60) ? { window: str(p.window, 60) } : {}) }); return { ended, ...(why ? { why } : {}) }; } finally { if (this.preview === mine) this.preview = null; }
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
      settings: { ...this.settings, vscode: undefined, far: undefined }, far: this.farState(), now: this.aloud.now, problem: this.aloud.problem, needsClick: this.windows.needsClick,
      ...await this.models(), here: this.host ? { problem: this.hostProblem } : null, noVoice: this.missing,
      call: this.callState(), firstSoundMs: this.firstSoundMs,
    };
  }
  /** What every PKM window shows while a text is read. `on`, `silent`: for windows of an older PKM. */
  brief() { return { now: this.aloud.now, silent: false, on: true }; }
  async dispose() { this.far?.close(); this.aloud.stop(); this.dictation?.end(); await this.vscode.close(true); await this.calls.close(); void this.host?.stop(); await Promise.all([...this.locals.map(v => v.stop()), ...[...this.ears.values(), this.lone].map(e => e.stop()), this.better?.stop(), this.tidy?.stop(), this.thinker?.stop()]); }
}

/** Shorter is not worth a word. */
const SOON_MS = 700;
/** How it ended when this computer was to get a recognizer; nothing is known: it has none. */
export type Ending = "blocked" | "broken";
const ENDED: Record<Ending | "none", [en: string, zh: string]> = { none: ["Voice model not found", "没有找到语音模型"], blocked: ["download blocked by your administrator", "下载被管理员拦截"], broken: ["the download broke off", "下载中断"] };
export interface Where { at: "here" | "server" | "nowhere"; name: string; lines: Localized[]; /** From a sentence to its text, the last time. */ ms?: number; /** Its models are still loading: about so many ms. */ left?: number }
const goesTo = (name: string) => L(`Your voice goes from this computer to ${name}, is written down there and not kept. Nothing goes to anybody else.`, `你的声音会从这台电脑传到 ${name}，在那里写成文字，不保存。不会传给别人。`);
const partName = (m: Model) => catalog("linux-x64").find(p => p.id === m.part)!.name.replace(/ \(.*$/, "").replace(/ (?:zh-en|[\d.]+B)$/, "");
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
/** Sound and text for other plugins only for what the user started: his click behind it (also a recipe he ran), or a call he is in. */
async function started(ctx: PluginContext, call: CallInfo): Promise<Service> {
  const s = await serviceOf(ctx), who = call.origin ?? call.actor ?? "";
  if (isLocalUser(call) || /^user:/.test(who) || s.talking) return s;
  throw new PkmCallError("rejected", "PKM speaks and listens only when the user asked for it: in a call, or after his click.", "not-asked");
}
const RECORDERS: Record<string, string | undefined> = { "pkm.realbrowser": "pkm.realbrowser.record", "pkm.desktop": "pkm.desktop.record" };
/**
 * He shows Real Browser or Desktop Control a job and talks beside it: his click on the microphone in the bar of the recording is not a call, so that plugin says whether it is on
 * now. Only live sound becomes text for it; nothing is spoken, no agent is behind it, and it ends with that microphone.
 */
async function besideRecording(ctx: PluginContext, call: CallInfo, /** A test, before anything is recorded. */ test = false): Promise<{ names(): Promise<readonly unknown[]> } | null> {
  const records = RECORDERS[call.caller ?? ""];
  if (!records || !call.input || [call.origin, call.actor].some(who => /^(mcp|agent):/.test(who ?? ""))) return null;
  const ask = (deadlineMs: number) => ctx.call<{ on?: boolean; asked?: boolean; names?: unknown[] }>(records, "listening", {}, { deadlineMs }).catch(() => null);
  // What stands on the page at that moment, for words that were heard wrong. Only in memory, for this one sentence.
  const now = await ask(5000);
  return now?.on === true || test && now?.asked === true ? { names: async () => { const names = (await ask(800))?.names; return Array.isArray(names) ? names : []; } } : null;
}
/**
 * His Yes in the bar of a recording: another of his computers listens from now on. The plugin that shows the question says that he just clicked; an agent cannot be behind it.
 */
async function listenAt(p: unknown, ctx: PluginContext, call: CallInfo) {
  const a = (p ?? {}) as Params, records = RECORDERS[call.caller ?? ""];
  const clicked = isLocalUser(call) || !!records && ![call.origin, call.actor].some(who => /^(mcp|agent):/.test(who ?? "")) && (await ctx.call<{ asked?: boolean }>(records, "listening", {}, { deadlineMs: 5000 }).catch(() => null))?.asked === true;
  if (!clicked) throw new PkmCallError("rejected", "Only the user decides where PKM listens, with a click.", "not-asked");
  if (a.at !== "server" || typeof a.id !== "string") throw new PkmCallError("failed", 'at: "server", id: from the offer', "invalid");
  const s = await serviceOf(ctx);
  await s.useFar({ hostId: a.id, voice: false });
  return s.listensNow();
}
/** A step of a Recipe makes or reads a file; nothing is played and no microphone is opened. Whether it may run, PKM decided before it called. */
const stepOf = (ctx: PluginContext, call: CallInfo): Promise<Service> => fromRecipe(call) ? serviceOf(ctx) : started(ctx, call);
/** For PKM on his own machines, through Portal: it stamps who asks. */
const mineOnly = (work: (s: Service, p: Params, peer: string) => Promise<object>) => async (args: unknown, ctx: PluginContext, call: CallInfo) => {
  const p = (args ?? {}) as Params, peer = p.portalPeer as { ownership?: string; hostId?: string } | undefined;
  const answer = (v: object, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) });
  if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || !peer.hostId) return answer({ state: "refused", message: "Only PKM on your own machines uses this." }, true);
  return answer(await work(await serviceOf(ctx), p, peer.hostId));
};
const str = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max) : "";
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
/** Nothing but this one address does not answer, while others do: somebody keeps it away. */
async function keptAway(error: unknown): Promise<boolean> {
  const e = error as { code?: string; host?: string; message?: string; cause?: { code?: string } }, code = e.code ?? e.cause?.code ?? "", other = "registry.npmjs.org";
  if (code === "BLOCKED" || /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return true;
  if (!e.host || e.host === other || ["SPACE", "DAMAGED", "HTTP"].includes(code) || !/^(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EACCES|ENOTFOUND|EAI_AGAIN|UND_ERR_\w+)$/.test(code)) return false;
  return (options.fetch ?? fetch)(`https://${other}/`, { method: "HEAD", signal: AbortSignal.timeout(8000) }).then(r => r.status < 500, () => false);
}
/** What the user is told when a download fails; the exact error is in the log. */
function told(error: unknown): { error: SetupError; words: [en: string, zh: string] } {
  const e = error as { code?: string; message?: string; need?: number; free?: number; host?: string; cause?: { code?: string; message?: string } }, net = /^pkm egress/.test(e.cause?.message ?? e.message ?? ""), code = net ? "ENETWORK" : e.code ?? e.cause?.code ?? "";
  const text = code === "SPACE" ? [`There is not enough room on the disk: ${e.need} MB are needed, ${e.free} MB are free.`, `磁盘空间不够：需要 ${e.need} MB，还剩 ${e.free} MB。`]
    : code === "ENOSPC" ? ["The disk is full.", "磁盘已满。"]
    : code === "DAMAGED" || /^Z_/.test(code) ? ["What arrived is not the published file, so it was thrown away. Try again.", "下载到的不是发布的文件，已经删除。请重试。"]
    : code === "BLOCKED" ? [`Your administrator blocks ${e.host ?? "the publisher"}, or this network does. Only they can allow it.`, `管理员或这个网络拦截了 ${e.host ?? "发布者"}，只有他们能放行。`]
    : code === "HTTP" ? ["The publisher's server does not give the file now. Try again later.", "发布者的服务器现在没有提供这个文件。请稍后重试。"]
    : (e as { held?: boolean }).held ? ["Everything is downloaded, but another program has a file of it open, perhaps the virus scanner. Try again in a minute; nothing is downloaded twice.", "已经下载完了，但有别的程序正在使用其中的文件，可能是杀毒软件。请过一分钟重试，不用重新下载。"]
    : /^(?:EBUSY|EPERM|EACCES|ENOTEMPTY)$/.test(code) ? ["Another program has a file of it open, perhaps the virus scanner. Try again in a minute.", "有别的程序正在使用其中的文件，可能是杀毒软件。请过一分钟重试。"]
    : /^(?:E[A-Z]+|UND_ERR_\w+)$/.test(code) || /fetch failed|terminated|network/i.test(e.message ?? "") ? ["The connection broke off, or this network does not allow it. Check the internet and try again.", "连接中断，或者这个网络不允许下载。请检查网络后重试。"]
    : ["Something went wrong. Try again.", "出了点问题，请重试。"];
  const bring = (error as { bring?: string }).bring;
  const words: [string, string] = bring ? [`${text[0]} You can also bring the files yourself, from a source your company allows: which ones is written in ${bring}`, `${text[1]}也可以自己从公司允许的来源拿到这些文件放进去，需要哪些写在这个文件夹里：${bring}`] : [text[0]!, text[1]!];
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
      const there = use === "listen" && !now.some(m => m.installed) ? s.listensThere() : null;
      return { done: now.some(m => m.installed) || !!there, ...(now.some(m => m.installed) ? { detail: have } : there ? { detail: L(`${there} listens.`, `由 ${there} 来听。`) } : {}), choice: now.find(m => m.inUse)?.id ?? null, choices: await Promise.all(declared.map(async c => ({ ...c, downloadBytes: bytesOf(await missing(ctx, c.id)), ...(now.find(m => m.id === c.id)?.card?.there === false ? { unavailable: L("No graphics card for it was found here.", "这台电脑上没有找到合适的显卡。") } : {}) }))) };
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
        const known = error instanceof SetupError && "words" in error, blocked = !known && await keptAway(error), why = known ? { error, words: error.words as [string, string] } : told(blocked ? Object.assign(new Error((error as Error).message), { code: "BLOCKED", host: (error as { host?: string }).host }) : error);
        if (use === "listen" && !known) await s.hereFailed(blocked ? "blocked" : "broken");
        fetches.set(fetchKey(context, use), { choice: m.id, failed: L(...why.words) });
        throw why.error;
      }
      fetches.delete(fetchKey(context, use));
      if (use === "listen") await s.hereFailed(null);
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
/** `{ ev: "preparing", ms }` about once a second while the models of the other computer load: he may wait with speaking. Then `{ ev: "prepared" }`. What he says meanwhile is not lost. */
function preparing(engine: Hearing, tell: (e: object) => void) {
  let said = 0, shown = 0;
  return () => {
    const { left } = engine;
    if (left > SOON_MS) { if (Date.now() - said > 900) { said = Date.now(); shown++; tell({ ev: "preparing", ms: Math.ceil(left / 1000) * 1000 }); } } else if (shown) { shown = 0; tell({ ev: "prepared" }); }
  };
}
/** Sound as it comes from another plugin (a meeting, a recording) → text. When it is another computer, first and each time it changes: `{ ev: "where", at, name?, lines?, ms? }`. */
async function hearStream(s: Service, call: CallInfo, names?: () => Promise<readonly unknown[]>) {
  const engine = s.ear();
  if (!engine) throw new PkmCallError("failed", "Listening is not set up. Get it in Settings › Voice.", "needs-setup");
  const away = () => new PkmCallError("failed", engine.away().message, "server-gone");
  await engine.start().catch(error => { throw (error as { reason?: string }).reason === "server-gone" ? away() : error; });
  const texts: string[] = [];
  let writing: Promise<unknown> = Promise.resolve(), odd: Uint8Array | null = null, over: () => void = () => undefined, gone: () => void = () => undefined;
  const flushed = new Promise<void>(r => { over = r; }), lost = new Promise<"lost">(r => { gone = () => r("lost"); });
  const ear = engine.listen(e => { if (e.ev === "flushed") return over(); if (e.ev === "gone" && e.away) return gone(); if (e.ev === "final" && e.text) texts.push(e.text); writing = writing.then(() => call.stream!.write(`${JSON.stringify(e)}\n`)).catch(() => undefined); }, "free", ...(names ? [undefined, undefined, undefined, names] as const : []));
  // He talks into nothing, and should know it now: not one sound in the first six seconds, or none arrives any more. Later silence is no fault: a browser takes the hiss out.
  let sign = "", told = false, since = Date.now(), before = 0;
  const trial = new Trial();
  const quiet = () => {
    if (trial.size !== before) { before = trial.size; if (trial.mute === null) { since = Date.now(); told = false; } }
    if (told || Date.now() - since < SILENT_MS) return;
    told = true;
    const v = new Trial(); if (trial.mute === "silent") v.add(Buffer.alloc(2));
    writing = writing.then(() => call.stream!.write(`${JSON.stringify({ ev: "silent", ...v.verdict(null, "ready") })}\n`)).catch(() => undefined);
  };
  const place = () => { const { left: _left, ...w } = s.where() ?? { at: "here" as const, left: 0 }, now = `${w.at}|${"lines" in w ? JSON.stringify(w.lines) : ""}`; if (now === (sign || "here|")) return; sign = now; writing = writing.then(() => call.stream!.write(`${JSON.stringify({ ev: "where", ...w })}\n`)).catch(() => undefined); };
  place();
  const patience = preparing(engine, e => { writing = writing.then(() => call.stream!.write(`${JSON.stringify(e)}\n`)).catch(() => undefined); });
  const watching = setInterval(() => { place(); quiet(); patience(); }, 500);
  const ready = names && !engine.alone ? engine.engine.readWith(new Uint8Array(0), []).catch(() => undefined) : null;
  try {
    const input = call.input![Symbol.asyncIterator]();
    for (;;) {
      const next = await Promise.race([input.next(), lost]);
      if (next === "lost") throw away();
      if (next.done) break;
      const chunk = next.value, all: Uint8Array = odd ? Buffer.concat([odd, chunk]) : chunk, even = all.length & ~1; odd = even < all.length ? all.slice(even) : null; ear.push(all.subarray(0, even)); trial.add(Buffer.from(all.buffer, all.byteOffset, even));
    }
    // Two seconds of silence end the last sentence.
    ear.push(new Uint8Array(64_000));
    // Read far away it can take longer than any pause between two results.
    if (engine.alone) { ear.flush(); if (await Promise.race([flushed, lost]) === "lost") throw away(); }
    await engine.engine.memory();
    await ready;
    for (let i = 0, n = -1; i < 40 && n !== texts.length && !engine.alone; i++) { n = texts.length; await new Promise(r => setTimeout(r, 1200)); }
    await writing;
    return { text: texts.join(" ") };
  } finally { clearInterval(watching); ear.close(); }
}

const SILENT_MS = 6000, TRY_MS = 15_000;
/**
 * The test of a microphone, with the very microphone and the very way that are used afterwards: sound in as for `transcribe`; out `{ ev: "say", text }` first, then
 * `where`, `{ ev: "level", level }`, `partial`, and at the end `{ ev: "verdict", ok, broken?, trouble?, text, heard? }`. It ends with his first sentence, when the caller ends it, or after 15 s.
 */
async function tryMicrophone(s: Service, call: CallInfo): Promise<Tried> {
  const write = (e: object) => call.stream!.write(`${JSON.stringify(e)}\n`).catch(() => undefined), trial = new Trial(), hearing = s.ear(), waiting: Uint8Array[] = [], input = call.input![Symbol.asyncIterator]();
  let ears: "ready" | "away" | "none" = hearing ? "ready" : "none", ear: ReturnType<Hearing["listen"]> | null = null, over: () => void = () => undefined, said = false;
  const enough = new Promise<"over">(r => { over = () => r("over"); }), began = Date.now(), timer = setInterval(() => { if (Date.now() - began > TRY_MS + (hearing?.left ?? 0)) over(); }, 500);
  void write({ ev: "say", text: SAY });
  void write({ ev: "where", ...(s.where() ?? { at: "here" }) });
  const patience = hearing && preparing(hearing, e => void write(e)), waits = setInterval(() => patience?.(), 500);
  const ready = hearing?.start().then(() => {
    ear = hearing.listen(e => {
      if (e.ev === "partial") void write(e);
      else if (e.ev === "final" && e.text.trim()) { trial.understood(e.text, e.asrMs); said = true; over(); }
      else if (e.ev === "flushed") over();
      else if (e.ev === "gone") { ears = "away"; over(); }
    }, "free");
    for (const x of waiting.splice(0)) ear.push(x);
  }).catch(() => { ears = "away"; });
  try {
    for (let odd: Uint8Array | null = null; ;) {
      const next = await Promise.race([input.next(), enough]);
      if (next === "over" || next.done) break;
      const all: Uint8Array = odd ? Buffer.concat([odd, next.value]) : next.value, even = all.length & ~1, piece = Buffer.from(all.subarray(0, even));
      odd = even < all.length ? all.slice(even) : null;
      void write({ ev: "level", level: Math.round(trial.add(piece) * 100) / 100 });
      if (ear) (ear as ReturnType<Hearing["listen"]>).push(piece); else if (ears === "ready") waiting.push(piece);
    }
    await ready;
    // He ended it himself, perhaps in the middle of a sentence.
    if (!said && ears === "ready" && !trial.mute && ear) { const last = setTimeout(over, 8000), done = new Promise<void>(r => { const was = over; over = () => { was(); r(); }; }); (ear as ReturnType<Hearing["listen"]>).push(new Uint8Array(32_000)); (ear as ReturnType<Hearing["listen"]>).flush(); await Promise.race([done, new Promise(r => setTimeout(r, 8000).unref?.())]); clearTimeout(last); }
    const verdict = trial.verdict(s.where(), ears);
    await write({ ev: "verdict", ...verdict });
    return verdict;
  } finally { clearInterval(timer); clearInterval(waits); (ear as ReturnType<Hearing["listen"]> | null)?.close(); }
}

/** A text as one sound, for whoever may have it (`started`, `stepOf`). It is only made here, never played. */
async function soundOf(s: Service, p: unknown, ctx: PluginContext, call: CallInfo) {
  const a = (p ?? {}) as Params, text = str(a.text, 5001).trim();
  if (!text || text.length > 5000) throw new PkmCallError("failed", "text: 1 to 5000 characters", "invalid");
  if (a.format !== undefined && a.format !== "wav") throw new PkmCallError("failed", "format: wav", "invalid");
  const hint = typeof a.lang === "string" && /^[a-z]{2,3}(?:[-_]|$)/i.test(a.lang) ? codeOf(a.lang) : languageOf(text), { sentences } = toRead(text, undefined, hint), sounds: Pcm[] = [];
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
      "automations.transcribe_audio": async (p, ctx, call) => { const s = await stepOf(ctx, call); return transcribeAudio(ctx, s, p as { sound: string }); },
      "automations.speak_text": async (p, ctx, call) => { const s = await stepOf(ctx, call); return speakText(ctx, a => soundOf(s, a, ctx, call), p as { text: string; voice?: string }); },
      /** `{ text, lang?, voice?, speed? }` → `{ blob, mime, rate, ms, voice }`. `voice`: an id from `voices`; the answer names who really spoke: another one while the graphics card is busy, or when that person does not speak the language. */
      async synthesize(p, ctx, call) { return soundOf(await started(ctx, call), p, ctx, call); },
      /** `{ blob | base64 }` (WAV, 16 bit, at most ten minutes) → `{ text, ms, tookMs }`; as a duplex call: 16 kHz mono 16-bit sound in, NDJSON `{ ev: "start" | "partial" | "final", text? }` out; beside a recording also `fixed: [{ was, now }]` and `heard`, where a name of the page was put right. */
      async transcribe(p, ctx, call) {
        const a = (p ?? {}) as Params, beside = await besideRecording(ctx, call), s = beside ? await serviceOf(ctx) : await started(ctx, call);
        if (call.input && call.stream) return hearStream(s, call, beside?.names);
        const wav = typeof a.base64 === "string" ? Buffer.from(a.base64, "base64") : a.blob ? await bytesIn(ctx.blobs.read(a.blob as never)) : null;
        if (!wav?.length || wav.length > 60e6) throw new PkmCallError("failed", "blob or base64: a WAV file of at most 60 MB", "invalid");
        try { return await s.transcribe(wav); } catch (error) { throw error instanceof PkmCallError ? error : new PkmCallError("failed", (error as Error).message, (error as { reason?: string }).reason === "server-gone" ? "server-gone" : "invalid"); }
      },
      /**
       * He opened a page where he is about to talk (Desktop Control, Real Browser), or turned the microphone on: the models get ready, here or on his other computer. Nothing is
       * heard. They end by themselves when he does not talk.
       */
      async warm(_p, ctx, call) {
        if (!isLocalUser(call) && (!RECORDERS[call.caller ?? ""] || [call.origin, call.actor].some(who => /^(mcp|agent):/.test(who ?? "")))) throw new PkmCallError("rejected", "Only for a page the user opened to talk.", "not-asked");
        const s = await serviceOf(ctx);
        void s.ear()?.start().catch(() => undefined);
        return {};
      },
      /** The test of a microphone: `tryMicrophone` above. Same callers as a stream of `transcribe`; before a recording `listening` answers `asked: true`. */
      async try(_p, ctx, call) {
        const s = await besideRecording(ctx, call, true) ? await serviceOf(ctx) : await started(ctx, call);
        if (!call.input || !call.stream) throw new PkmCallError("failed", "a duplex call: 16 kHz mono 16-bit sound in", "invalid");
        return tryMicrophone(s, call);
      },
      /** `{ text, done, known? }` → `{ text, fixed: [{ was, now }] }`: a sentence, and the names of what the user pressed beside it (`done`). One that he said and that was heard as something that sounds like it is put right; `known` are other names there, which stay. Only words are compared; no model, no sound. */
      put: async p => { const a = (p ?? {}) as Params, names = (v: unknown) => sayable(Array.isArray(v) ? v : []); return withDone(str(a.text, 2000), names(a.done).slice(0, 20), names(a.known)); },
      /** Everybody who can speak here now, the same list and ids as long as nothing is installed or removed: `{ id, name, languages, sounds?: { en, "zh-hans" }, kind }`. Give `id` as `voice` to `synthesize`; persons of one model change from sentence to sentence without loading anything. */
      voices: async (_p, ctx) => ({ voices: (await (await serviceOf(ctx)).voices()).map(v => ({ ...v, languages: [...new Set(v.langs.map(codeOf))] })) }),
      /** `languages`: what can be spoken; `listens`: what can be understood. Codes like "fr". `transcribe`: it works now; `listensOn: { at: "here" | "server", name? }`: where. `offer: { at, id, name }`: nobody listens yet, but this computer of his would (`listenAt`). */
      status: async (_p, ctx) => { const s = await serviceOf(ctx), voices = await s.voices(); return { ready: voices.length > 0, languages: [...new Set(voices.flatMap(v => v.langs.map(codeOf)))], local: voices.some(v => v.kind === "local"), ...await s.listensNow(), listens: s.callState().listens }; },
      /** `{ at: "server", id }` with the `offer` of `status`: his Yes, from Real Browser or Desktop Control. */
      listenAt,
    },
    "pkm.voice": {
      /** Until 0.4.0-beta.7 other plugins could let PKM say something. It says nothing by itself any more. */
      announce: async () => ({ state: "off" }),
      state: user(async (s, p) => { await s.seen(p.locale); return s.state(); }),
      now: user(s => s.brief()),
      set: user((s, p) => s.set(p)),
      /** `{ hostId }`: his other computer listens and speaks for this one; `{ voice }`: speaks too; `{ on: false }`: no longer. */
      far: user((s, p) => s.useFar(p)),
      read: user((s, p) => s.read(str(p.text, 400_000), { ...(p.title ? { title: str(p.title, 200) } : {}), ...(p.window ? { window: str(p.window, 60) } : {}) })),
      stop: user(s => { s.aloud.stop(); return s.brief(); }),
      pause: user((s, p) => { s.aloud.pause(p.on !== false); return s.brief(); }),
      /** The third button of the reading bar in an older PKM window: it stops. */
      silence: user(s => { s.aloud.stop(); return s.brief(); }),
      models: user(s => s.models()),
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
    voice_far: mineOnly((s, p, peer) => s.lend.answer(peer, p)),
  },
  commands: {
    stop: async (_a, ctx, call) => { if (isLocalUser(call)) (await serviceOf(ctx)).aloud.stop(); return {}; },
  },
  events: {
    "pkm.chatroom.message": (e: PkmEvent) => RoomCallee.event(e),
    "pkm.chat.reply.end": (e: PkmEvent) => ManagerCallee.event(e),
    "chat.manager.say": (e: PkmEvent) => ManagerCallee.event(e),
    // A member's answer in a room is a message for others: it may wait for the user.
    "pkm.approval.changed": async (e, ctx) => { const a = e.payload as { owner?: string; state?: string } | undefined, call = (await serviceOf(ctx)).calls.active; if (e.kind === "event" && a?.owner === "pkm.outbound" && a.state === "pending" && call?.callee.kind === "room") call.talk.needsClick(); },
  },
});
export type { Speech };
