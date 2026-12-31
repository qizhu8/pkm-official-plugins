/**
 * One microphone (or any other 16 kHz mono sound): finds the sentences in it and gives them to the recognizer.
 * Sound is only in this buffer, and is dropped with the sentence.
 *
 * One model does the live text and the final text: it is fast enough (5 s of speech in 0.2 s) to read the sentence again
 * while it grows. The first look happens early in a pause, so when the pause is long enough the text is usually ready.
 *
 * A model that streams (`along`) gets each piece of sound once instead, and has the words while one speaks.
 */
import { EchoGate } from "../core/echo-gate.js";
import { join } from "../core/language.js";
import type { Fixed } from "../core/named.js";
import { TURN, TurnTaker, type TurnOptions } from "../core/turns.js";

export const RATE = 16_000;
export const WINDOW = 512;
const WINDOW_MS = WINDOW / RATE * 1000;
/** A model that streams loses the first word when it starts cold; not while PKM speaks, or it would write down PKM's own words. */
const PREROLL = Math.ceil(400 / WINDOW_MS), RUNUP = Math.ceil(1500 / WINDOW_MS), LIVE_MS = 700, COMMIT_MS = 18_000, MAX_MS = 40_000;

/** What the recognizer read; some also tell the language. */
export interface Read { text: string; lang?: string; /** The word it was least sure of, 0 to 1. */ sure?: number; /** What a short answer may have been, the likeliest first, when that is not sure. */ readings?: string[]; /** Names put right (`core/named.ts`), and the sentence as it was read before that. */ fixed?: Fixed[]; heard?: string }
export interface Heard extends Read { /** Length of the sentence, the pause that ended it, and what the recognizer still took after that. */ audioMs: number; pauseMs: number; asrMs: number }
/** One sentence, read while it is spoken. `settle`: everything up to now is read, as if silence came next; more may still come. */
export interface Along { feed(samples: Float32Array): void; settle(): Promise<Read>; close(): void }
export interface ListenDeps {
  voice(window: Float32Array): boolean;
  /** Only for a model that streams; `on` gets the words each time there are more. */
  along?(on: (text: string) => void): Along;
  /** `live`: only to show words while he still speaks. */
  recognize(samples: Float32Array, live?: boolean): Promise<Read>;
  /** Another computer reads: not asked for live words as often. */
  liveMs?: number;
  /** Somebody who reads a finished sentence better (a model on the graphics card). null: not now, `first` counts. It never throws and never takes long. */
  second?(samples: Float32Array, first: Read): Promise<Read | null>;
  on(event: { ev: "start" } | { ev: "partial"; text: string } | ({ ev: "final" } & Heard)): void;
  now?(): number;
}

export class Listener {
  private left = new Float32Array(0);
  private pre: Float32Array[] = [];
  private sound: Float32Array[] = [];
  /** Text of the parts already read for good (long speech). */
  private done = "";
  /** Of the parts of a long sentence: how they were read, and which names were put right. */
  private heard = "";
  private fixed: Fixed[] = [];
  private read: Read & { windows: number } = { windows: 0, text: "" };
  private stream: Along | null = null;
  /** What the second reader makes of the sentence, asked early in the pause. */
  private better: { windows: number; read: Promise<Read | null> } | null = null;
  private lang: string | undefined;
  private busy: Promise<void> | null = null;
  private sinceLive = 0;
  private spoke = false;
  private held = false;
  /** Raised when a turn ends or is dropped: late results of the old one are ignored. */
  private turn = 0;
  speaking = false;
  private readonly gate = new EchoGate();
  readonly taker: TurnTaker;
  constructor(private readonly deps: ListenDeps, private mode: "free" | "hold" = "free", options: TurnOptions = TURN) { this.taker = new TurnTaker(options); }

  setMode(mode: "free" | "hold") { if (mode !== this.mode) { this.mode = mode; this.drop(); } }
  /** Forget what was heard so far (mute, mode change, hang up). */
  drop() { this.turn++; this.line = []; this.stream?.close(); this.stream = null; this.better = null; this.taker.reset(); this.sound = []; this.pre = []; this.left = new Float32Array(0); this.done = ""; this.heard = ""; this.fixed = []; this.lang = undefined; this.read = { windows: 0, text: "" }; this.spoke = this.held = false; this.sinceLive = 0; }

  push(samples: Float32Array) {
    if (this.mode === "hold" && !this.held) return;
    let all = samples;
    if (this.left.length) { all = new Float32Array(this.left.length + samples.length); all.set(this.left); all.set(samples, this.left.length); }
    let i = 0;
    for (; i + WINDOW <= all.length; i += WINDOW) this.line.push(all.slice(i, i + WINDOW));
    this.left = all.slice(i);
    this.follow();
  }
  /** Sound that came while a sentence was being finished: the next one begins after it, however slow the recognizer is. */
  private line: Float32Array[] = [];
  private follow() { while (this.line.length && !this.finishing) this.window(this.line.shift()!); }
  private finishing = 0;

  hold(down: boolean) {
    if (this.mode !== "hold" || down === this.held) return;
    if (down) { this.drop(); this.held = true; this.deps.on({ ev: "start" }); return; }
    this.held = false;
    if (this.spoke) void this.finish(0); else { this.drop(); this.deps.on({ ev: "final", text: "", audioMs: 0, pauseMs: 0, asrMs: 0 }); }
  }

  /** Dictation is stopped: what was said until now is a sentence, without waiting for a pause. Resolves when its text was given. */
  async flush(): Promise<void> {
    while (this.finishing) await this.ending;
    if (this.mode === "free" && this.taker.talking) { const pause = this.taker.pause; this.taker.reset(); await this.finish(pause); }
  }
  private ending: Promise<void> = Promise.resolve();

  private window(w: Float32Array) {
    const voice = this.deps.voice(w);
    if (this.mode === "hold") {
      this.spoke ||= voice;
      this.take(w);
      this.live();
      if (!this.stream && this.sound.length * WINDOW_MS >= MAX_MS) this.commit();
      return;
    }
    const was = this.taker.talking, his = this.gate.passes(w, WINDOW_MS, this.speaking), event = this.taker.frame(voice && (was || his), WINDOW_MS, this.speaking);
    if (voice && was) this.gate.talks(w, this.speaking);
    if (event === "end") this.gate.ends();
    if (event === "start") { this.gate.begins(); for (const p of [...this.pre, w]) this.take(p); this.pre = []; this.deps.on({ ev: "start" }); return; }
    if (!was) { this.pre.push(w); this.pre = this.pre.slice(-(this.deps.along && !this.speaking ? RUNUP : PREROLL)); return; }
    this.take(w);
    if (event === "end") return void this.finish(this.pauseBefore);
    this.pauseBefore = this.taker.pause;
    if (event === "peek") {
      if (this.sound.length * WINDOW_MS >= COMMIT_MS) this.commit(); else void this.look(true);
    } else if (voice) this.live();
    // A model that streams has no longest sentence: no need to cut in a word.
    if (!this.stream && this.sound.length * WINDOW_MS >= MAX_MS) this.commit();
  }
  private pauseBefore = 0;
  private take(w: Float32Array) {
    this.sound.push(w);
    if (!this.deps.along) return;
    const turn = this.turn;
    this.stream ??= this.deps.along(text => { if (turn !== this.turn) return; if (this.read.windows) this.read.text = text; this.words(text); });
    this.stream.feed(w);
  }
  private words(text: string) { this.taker.words = join(this.done, text); if (this.taker.words) this.deps.on({ ev: "partial", text: this.taker.words }); }

  private live() {
    if (this.stream) return;
    this.sinceLive += WINDOW_MS;
    if (this.sinceLive >= (this.deps.liveMs ? Math.max(this.deps.liveMs, this.sound.length * WINDOW_MS / 5) : LIVE_MS) && !this.busy) { this.sinceLive = 0; this.look(); }
  }

  private samples(windows = this.sound.length): Float32Array {
    const out = new Float32Array(windows * WINDOW);
    for (let i = 0; i < windows; i++) out.set(this.sound[i], i * WINDOW);
    return out;
  }

  /** Read what is there now (live text, and the words that decide how long the pause must be). */
  private look(pause = false): Promise<void> {
    const turn = this.turn, before = this.busy ?? Promise.resolve();
    const work = before.then(async () => {
      if (turn !== this.turn) return;
      const windows = this.sound.length, { text, lang, sure } = await (this.stream ? this.stream.settle() : this.deps.recognize(this.samples(windows), !pause));
      if (turn !== this.turn || windows < this.read.windows) return;
      this.read = { windows, text, lang, sure };
      this.words(text);
      if (pause && this.deps.second && text.trim()) this.better = { windows, read: this.deps.second(this.samples(windows), this.read) };
    }).catch(() => undefined).finally(() => { if (this.busy === work) this.busy = null; });
    return this.busy = work;
  }

  /** Long speech: this part is read for good and its sound dropped. */
  private commit() {
    const turn = this.turn, sound = this.samples(), stream = this.stream;
    this.stream = null;
    this.sound = []; this.read = { windows: 0, text: "" }; this.better = null; this.sinceLive = 0;
    const work = (this.busy ?? Promise.resolve()).then(async () => {
      const first = await (stream ? stream.settle() : this.deps.recognize(sound));
      stream?.close();
      const { text, lang, fixed, heard } = first.text.trim() && await this.deps.second?.(sound, first) || first;
      if (turn !== this.turn) return;
      this.heard = join(this.heard, heard ?? text); this.fixed.push(...fixed ?? []);
      this.done = join(this.done, text); this.lang ??= lang;
      this.deps.on({ ev: "partial", text: this.done });
    }).catch(() => undefined).finally(() => { if (this.busy === work) this.busy = null; });
    this.busy = work;
  }

  private finish(pauseMs: number): Promise<void> { this.finishing++; return this.ending = this.finishNow(pauseMs).finally(() => { this.finishing--; this.follow(); }); }
  private async finishNow(pauseMs: number) {
    const turn = this.turn, windows = this.sound.length, began = this.now(), quiet = Math.floor(pauseMs / WINDOW_MS);
    const audioMs = Math.round(Math.max(0, windows - quiet) * WINDOW_MS);
    const sound = this.samples(Math.max(1, windows - Math.max(0, quiet - 8))), stream = this.stream;
    this.sound = []; this.stream = null;
    await this.busy;
    if (turn !== this.turn) return stream?.close();
    // Everything up to the pause was read during the pause: that is the text.
    const first: Read = quiet && this.read.windows >= windows - quiet ? this.read : await (stream ? stream.settle() : this.deps.recognize(sound)).catch(() => this.read);
    stream?.close();
    if (turn !== this.turn) return;
    const early = this.better;
    this.better = null;
    const { text, lang, sure, readings, fixed = [], heard } = first.text.trim() && this.deps.second && await (early && quiet && early.windows >= windows - quiet ? early.read : this.deps.second(sound, first)) || first;
    if (turn !== this.turn) return;
    const words = join(this.done, text), language = this.lang ?? lang, put = [...this.fixed, ...fixed], before = join(this.heard, heard ?? text);
    this.heard = ""; this.fixed = [];
    this.turn++;
    this.done = ""; this.lang = undefined; this.read = { windows: 0, text: "" }; this.spoke = false; this.sinceLive = 0;
    this.deps.on({ ev: "final", text: words, ...(language ? { lang: language } : {}), ...(sure !== undefined ? { sure } : {}), ...(readings ? { readings } : {}), ...(put.length ? { fixed: put, heard: before } : {}), audioMs, pauseMs: Math.round(pauseMs), asrMs: Math.round(this.now() - began) });
  }
  private now() { return this.deps.now?.() ?? performance.now(); }
}

/** Some recognizers write a space after Chinese punctuation, an English comma between Chinese words, or in the middle of a Japanese sentence. */
export const tidy = (text: string) => text.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー，。！？、；：])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー，。！？、；：])/gu, "$1").replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]),(?:\s+|$)/gu, "，").replace(/([，。！？、；：])\s+/g, "$1").replace(/\s+([，。！？、；：])/g, "$1").replace(/\s{2,}/g, " ").trim();
