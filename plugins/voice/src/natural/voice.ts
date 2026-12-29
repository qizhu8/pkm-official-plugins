/**
 * A natural voice as one of PKM's voices. It never leaves a hole: what it cannot say in time goes back to the caller as
 * `left`, and the voice used before says that. A speaker always sounds the same: a preset of the model or a fixed recording
 * in `assets/`, one seed, one setting.
 */
import path from "node:path";
import { type Lang, speaksLanguage } from "../core/language.js";
import { clauses } from "../core/text.js";
import type { Leveler } from "../level.js";
import type { Model } from "../parts.js";
import type { Pcm } from "../wav.js";
import type { Voice, VoiceInfo } from "../voices.js";
import type { CardProblem } from "./card.js";
import { type Loading, NoCard, type Piece, Program, type Said, type Speaking } from "./program.js";
import { about, longest, Stretch, Trim } from "./shape.js";
import { idOf, type Speaker, speakerOf, speakersOf } from "../speakers.js";

/** Why another voice speaks. `cold`: it was not awake yet, the next sentence has it. */
export type Why = CardProblem | "cold" | "slow" | "failed";
export interface Left { text: string; why: Why }
export interface Times { /** A call waits so long for a voice that wakes up. */ wake: number; /** So much sound before the first is heard: it shows how fast the card is. */ lead: number; /** The longest wait for the first sound. */ first: number; /** After a failure it is left alone for so long. */ rest: number }
const TIMES: Times = { wake: 1200, lead: 240, first: 1500, rest: 60_000 };
/** Slower than this (time to make / time to hear) it would stutter soon. */
const TOO_SLOW = 0.85;
const SEED = "7";

export class NaturalVoice implements Voice {
  readonly kind = "local" as const;
  readonly engine: Program;
  readonly speakers: readonly Speaker[];
  private resting: { until: number; why: Why } | null = null;
  private bad = 0;
  private readonly times: Times;
  constructor(readonly model: Model, private readonly ctx: ConstructorParameters<typeof Program>[0], files: () => { program: string; model: string } | null, private readonly assets: string, private readonly leveler: Leveler, private readonly speaker: () => string | undefined, times: Partial<Times> = {}, idle?: ConstructorParameters<typeof Program>[2]) {
    this.times = { ...TIMES, ...times };
    this.speakers = speakersOf(model.id);
    this.engine = new Program(ctx, (): Loading | null => { const f = files(); return f && { ...f, family: model.card!.family, session: model.card!.session, needMb: model.card!.needMb, warm: this.request("好的，我看一下。", "zh", this.chosen()) }; }, idle);
  }
  chosen(id?: string): Speaker { return this.speakers.find(s => s.id === id) ?? this.speakers.find(s => s.id === this.speaker()) ?? this.speakers[0]; }
  async voices() { return this.speakers.map((s): VoiceInfo => ({ id: idOf(s), name: s.name, langs: this.model.languages, kind: "local", sounds: s.sounds })); }

  private lang(lang: Lang) { return this.model.languages.find(l => l === lang) ?? this.model.languages.find(l => speaksLanguage([l], lang)) ?? ""; }
  private request(text: string, lang: Lang, s: Speaker): Speaking {
    // "800 000" is one number. VoxCPM2 reads what is in brackets at the beginning as a wish how to speak, never aloud.
    let words = text.replace(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)/g, m => m.replace(/\D/g, ""));
    if (this.model.id === "voxcpm2") words = words.replace(/[(（[【]/g, "，").replace(/[)）\]】]/g, "，").replace(/^[\s，,]+/, "");
    return { text: words, language: this.model.id === "voxcpm2" ? "" : this.lang(lang), options: { seed: SEED, ...(s.preset ? { voice_id: s.preset } : {}), ...this.model.card!.options }, ...(s.file ? { voice: path.join(this.assets, s.file) } : {}), mostMs: longest(words) };
  }
  /** Not asked for a while after a failure: each sentence would wait for it again. */
  get off(): Why | null { return this.resting && Date.now() < this.resting.until ? this.resting.why : null; }
  /** The user chose it (again): it gets a new chance. */
  again() { this.resting = null; this.bad = 0; }
  private failed(why: Why): Why {
    // One slow sentence can be a coincidence; the next one gets its chance.
    if (why !== "cold" && (++this.bad > 1 || why !== "slow")) this.resting = { why, until: Date.now() + this.times.rest * (this.bad > 3 ? 60 : 1) };
    return why;
  }
  private whyOf(error: unknown): Why {
    if (error instanceof NoCard) return error.problem;
    this.ctx.log.warn(`${this.model.id}: ${(error as Error).message}`);
    return "failed";
  }

  /**
   * In pieces, as it is made. The first piece leaves when it is clear that the rest comes in time; when it does not, what was
   * not heard yet is given back at once. `null`: all of it was said.
   */
  async stream(text: string, group: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }, on: (pcm: Buffer, rate: number) => void): Promise<Left | null> {
    if (this.off) return { text, why: this.off };
    let why: Why | null = null;
    const awake = this.engine.start().then(() => true, error => { why = this.whyOf(error); return false; }), late = new Promise<null>(r => setTimeout(() => r(null), this.times.wake).unref?.());
    const up = await Promise.race([awake, late]);
    if (!up) return { text, why: this.failed(why ?? "cold") };
    const s = this.chosen(speakerOf(voice)?.id), what = this.request(text, lang, s), began = performance.now(), out = this.outlet(s, speed);
    let firstAt = 0, firstMs = 0, heardFrom = 0, made = 0, sent = 0, over = false;
    return new Promise(resolve => {
      const end = (left: Left | null) => { if (over) return; over = true; clearInterval(poll); if (left) this.engine.hush(group); resolve(left); };
      const behind = () => end({ text: heardFrom ? rest(text, sent / about(text)) : text, why: this.failed("slow") });
      const give = (pcm: Buffer, rate: number) => { if (!pcm.length) return; heardFrom ||= performance.now(); sent += pcm.length / 2 / rate * 1000; on(pcm, rate); };
      const poll = setInterval(() => { const now = performance.now(); if (heardFrom ? now - heardFrom > sent + out.madeMs + 60 : now - began > this.times.first + this.times.lead) behind(); }, 50);
      this.engine.say(what, group, p => {
        if (over) return;
        const now = performance.now();
        made += p.pcm.length / 2 / p.rate * 1000;
        out.push(p);
        if (out.stuck) { this.engine.hush(group); return; }
        if (!firstAt) { firstAt = now; firstMs = made; }
        // How long all after the first piece took, against how long it lasts.
        if (!heardFrom) { if (out.ms < this.times.lead) return; if (made > firstMs && (now - firstAt) / (made - firstMs) > TOO_SLOW * speedLoad(speed)) return behind(); }
        // Later ones are larger, except when little is left to hear.
        if (!heardFrom || out.ms >= 600 || sent - (now - heardFrom) < 200) give(out.take(), p.rate);
      }).then((said: Said) => {
        if (over) return;
        give(out.end(), out.rate);
        if (!said.stopped) this.bad = 0;
        end(null);
      }, error => end({ text: heardFrom ? rest(text, sent / about(text)) : text, why: this.failed(this.whyOf(error)) }));
    });
  }
  /** The whole sentence at once: nobody waits for its first sound. One that ran away is made once more, a little differently. */
  async whole(text: string, { speed, lang, voice }: { speed: number; lang: Lang; voice?: string }): Promise<Pcm | Left> {
    if (this.off) return { text, why: this.off };
    const s = this.chosen(speakerOf(voice)?.id), what = this.request(text, lang, s);
    try {
      for (let i = 0; i < 2; i++) {
        const out = this.outlet(s, speed), group = `whole-${Math.random()}`;
        let stuck = false;
        const said = await this.engine.say({ ...what, options: { ...what.options, seed: String(Number(SEED) + i) } }, group, p => { if (stuck) return; out.push(p); if (out.stuck) { stuck = true; this.engine.hush(group); } });
        const pcm = out.end();
        if (!said.cut && pcm.length) { this.bad = 0; return { pcm, rate: out.rate, voice: idOf(s) }; }
      }
      return { text, why: this.failed("failed") };
    } catch (error) { return { text, why: this.failed(this.whyOf(error)) }; }
  }
  async speak(text: string, options: { speed: number; lang: Lang; voice?: string }): Promise<Pcm> {
    const r = await this.whole(text, options);
    if ("why" in r) throw new Error(`The natural voice cannot speak now: ${r.why}`);
    return r;
  }
  /** After the download: does it run here, and faster than one can listen? */
  async trial(): Promise<Why | null> {
    this.again();
    try {
      await this.engine.start();
      // A long one first: the driver translates what long sentences need too, and keeps it for all later starts.
      const long = "Your report is ready, and the three open questions are listed at the end of it, together with the names of the people who can answer them before the meeting on Thursday.";
      let ms = 0;
      await this.engine.say(this.request(long, "en", this.chosen()), "trial", () => undefined);
      const began = performance.now();
      await this.engine.say(this.request("今天的会议改到下午三点，我已经把资料放在桌面上了。", "zh", this.chosen()), "trial", p => { ms += p.pcm.length / 2 / p.rate * 1000; });
      return ms > 500 && (performance.now() - began) / ms < TOO_SLOW ? null : "slow";
    } catch (error) { return this.whyOf(error); }
  }
  /** Silence cut, speed, loudness: the same for every way out. */
  private outlet(s: Speaker, speed: number) {
    let trim: Trim | null = null, stretch: Stretch | null = null, kept: Buffer[] = [], size = 0, rate = 24_000;
    const add = (b: Buffer) => { if (b.length) { kept.push(b); size += b.length; } }, level = (pcm: Buffer) => pcm.length ? this.leveler.level(idOf(s), { pcm, rate }).pcm : pcm;
    const take = () => { const all = Buffer.concat(kept); kept = []; size = 0; return level(all); };
    return {
      push: (p: Piece) => { rate = p.rate; trim ??= new Trim(rate); stretch ??= new Stretch(rate, speed); add(stretch.push(trim.push(p.pcm))); },
      get ms() { return size / 2 / rate * 1000; }, /** All that is made and not given out: a pause inside a sentence is no delay. */ get madeMs() { return size / 2 / rate * 1000 + (trim?.waitingMs ?? 0); }, get rate() { return rate; }, get stuck() { return trim?.stuck === true; }, take,
      end: () => { if (trim && stretch) { add(stretch.push(trim.end(260))); add(stretch.end()); } return take(); },
    };
  }
  stop() { return this.engine.stop(); }
}
/** Faster speech is used up faster. */
const speedLoad = (speed: number) => 1 / Math.max(1, speed);
/** What was not said yet, from the beginning of the part in which it stopped. */
export function rest(text: string, done: number): string {
  const parts = clauses(text, 1, 1);
  let at = 0;
  for (let i = 0; i < parts.length; i++) { at += parts[i].length / text.length; if (at > done || i === parts.length - 1) return parts.slice(i).join(" "); }
  return text;
}
