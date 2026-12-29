/**
 * One microphone (or any other 16 kHz mono sound): finds the sentences in it and gives them to the recognizer.
 * Sound is only in this buffer, and is dropped with the sentence.
 *
 * One model does the live text and the final text: it is fast enough (5 s of speech in 0.2 s) to read the sentence again
 * while it grows. The first look happens early in a pause, so when the pause is long enough the text is usually ready.
 */
import { EchoGate } from "../core/echo-gate.js";
import { NO_SPACES } from "../core/language.js";
import { TURN, TurnTaker, type TurnOptions } from "../core/turns.js";

export const RATE = 16_000;
export const WINDOW = 512;
const WINDOW_MS = WINDOW / RATE * 1000;
const PREROLL = Math.ceil(400 / WINDOW_MS), LIVE_MS = 700, COMMIT_MS = 18_000, MAX_MS = 40_000;

/** What the recognizer read; some also tell the language. */
export interface Read { text: string; lang?: string; /** The word it was least sure of, 0 to 1. */ sure?: number }
export interface Heard extends Read { /** Length of the sentence, the pause that ended it, and what the recognizer still took after that. */ audioMs: number; pauseMs: number; asrMs: number }
export interface ListenDeps {
  voice(window: Float32Array): boolean;
  recognize(samples: Float32Array): Promise<Read>;
  on(event: { ev: "start" } | { ev: "partial"; text: string } | ({ ev: "final" } & Heard)): void;
  now?(): number;
}

export class Listener {
  private left = new Float32Array(0);
  private pre: Float32Array[] = [];
  private sound: Float32Array[] = [];
  /** Text of the parts already read for good (long speech). */
  private done = "";
  private read: Read & { windows: number } = { windows: 0, text: "" };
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
  drop() { this.turn++; this.line = []; this.taker.reset(); this.sound = []; this.pre = []; this.left = new Float32Array(0); this.done = ""; this.lang = undefined; this.read = { windows: 0, text: "" }; this.spoke = this.held = false; this.sinceLive = 0; }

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
      this.sound.push(w);
      this.live();
      if (this.sound.length * WINDOW_MS >= MAX_MS) this.commit();
      return;
    }
    const was = this.taker.talking, his = this.gate.passes(w, WINDOW_MS, this.speaking), event = this.taker.frame(voice && (was || his), WINDOW_MS, this.speaking);
    if (voice && was) this.gate.talks(w, this.speaking);
    if (event === "end") this.gate.ends();
    if (event === "start") { this.gate.begins(); this.sound = [...this.pre, w]; this.pre = []; this.deps.on({ ev: "start" }); return; }
    if (!was) { this.pre.push(w); if (this.pre.length > PREROLL) this.pre.shift(); return; }
    this.sound.push(w);
    if (event === "end") return void this.finish(this.pauseBefore);
    this.pauseBefore = this.taker.pause;
    if (event === "peek") {
      if (this.sound.length * WINDOW_MS >= COMMIT_MS) this.commit(); else this.look();
    } else if (voice) this.live();
    if (this.sound.length * WINDOW_MS >= MAX_MS) this.commit();
  }
  private pauseBefore = 0;

  private live() {
    this.sinceLive += WINDOW_MS;
    if (this.sinceLive >= LIVE_MS && !this.busy) { this.sinceLive = 0; this.look(); }
  }

  private samples(windows = this.sound.length): Float32Array {
    const out = new Float32Array(windows * WINDOW);
    for (let i = 0; i < windows; i++) out.set(this.sound[i], i * WINDOW);
    return out;
  }

  /** Read what is there now (live text, and the words that decide how long the pause must be). */
  private look(): Promise<void> {
    const turn = this.turn, before = this.busy ?? Promise.resolve();
    const work = before.then(async () => {
      if (turn !== this.turn) return;
      const windows = this.sound.length, { text, lang, sure } = await this.deps.recognize(this.samples(windows));
      if (turn !== this.turn || windows < this.read.windows) return;
      this.read = { windows, text, lang, sure };
      this.taker.words = join(this.done, text);
      if (this.taker.words) this.deps.on({ ev: "partial", text: this.taker.words });
    }).catch(() => undefined).finally(() => { if (this.busy === work) this.busy = null; });
    return this.busy = work;
  }

  /** Long speech: this part is read for good and its sound dropped. */
  private commit() {
    const turn = this.turn, sound = this.samples();
    this.sound = []; this.read = { windows: 0, text: "" }; this.sinceLive = 0;
    const work = (this.busy ?? Promise.resolve()).then(async () => {
      const { text, lang } = await this.deps.recognize(sound);
      if (turn !== this.turn) return;
      this.done = join(this.done, text); this.lang ??= lang;
      this.deps.on({ ev: "partial", text: this.done });
    }).catch(() => undefined).finally(() => { if (this.busy === work) this.busy = null; });
    this.busy = work;
  }

  private finish(pauseMs: number): Promise<void> { this.finishing++; return this.ending = this.finishNow(pauseMs).finally(() => { this.finishing--; this.follow(); }); }
  private async finishNow(pauseMs: number) {
    const turn = this.turn, windows = this.sound.length, began = this.now(), quiet = Math.floor(pauseMs / WINDOW_MS);
    const audioMs = Math.round(Math.max(0, windows - quiet) * WINDOW_MS);
    const sound = this.samples(Math.max(1, windows - Math.max(0, quiet - 8)));
    this.sound = [];
    await this.busy;
    if (turn !== this.turn) return;
    // Everything up to the pause was read during the pause: that is the text.
    const { text, lang, sure } = quiet && this.read.windows >= windows - quiet ? this.read : await this.deps.recognize(sound).catch(() => this.read);
    if (turn !== this.turn) return;
    const words = join(this.done, text), language = this.lang ?? lang;
    this.turn++;
    this.done = ""; this.lang = undefined; this.read = { windows: 0, text: "" }; this.spoke = false; this.sinceLive = 0;
    this.deps.on({ ev: "final", text: words, ...(language ? { lang: language } : {}), ...(sure !== undefined ? { sure } : {}), audioMs, pauseMs: Math.round(pauseMs), asrMs: Math.round(this.now() - began) });
  }
  private now() { return this.deps.now?.() ?? performance.now(); }
}

const join = (a: string, b: string) => !a ? b.trim() : !b.trim() ? a : NO_SPACES.test(a.slice(-1)) ? a + b.trim() : `${a} ${b.trim()}`;
/** Some recognizers write a space after Chinese punctuation, or in the middle of a Japanese sentence. */
export const tidy = (text: string) => text.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー，。！？、；：])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー，。！？、；：])/gu, "$1").replace(/([，。！？、；：])\s+/g, "$1").replace(/\s+([，。！？、；：])/g, "$1").replace(/\s{2,}/g, " ").trim();
