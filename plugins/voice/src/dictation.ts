/**
 * Dictation: the sound of one microphone becomes text for an input field of PKM. The shell brings the sound in pieces and
 * takes the words from each answer: nothing is published, so no other plugin hears of it. Sound and text are only here in
 * memory, and only until the dictation ends. It never sends anything anywhere: what happens with the text is the user's Enter.
 */
import { Gain } from "./core/gain.js";
import { WAIT_MS } from "./hearing.js";
import type { Ear, EarEvent } from "./engine/client.js";

export type Expect = "auto" | "zh" | "en";
export const expectOf = (v: unknown): Expect => v === "zh" || v === "en" ? v : "auto";
export type Word = { ev: "partial" | "final"; text: string } | { ev: "speech" } | { ev: "problem"; reason: "engine" };
interface Tool { start(): Promise<void>; listen(on: (event: EarEvent) => void, mode: "free", options?: object, wait?: number): Ear }
/** Without sound for this long the page is gone. A minute of sound may wait while the model loads. */
const GONE_MS = 20_000, WAIT_BYTES = 60 * 32_000, LAST_MS = 8000;

export class Dictation {
  readonly id = crypto.randomUUID();
  private ear: Ear | null = null;
  private early: Buffer[] = [];
  private readonly gain = new Gain();
  private words: Word[] = [];
  private next = 0;
  private timer: NodeJS.Timeout | null = null;
  private flushed: (() => void) | null = null;
  private failed = false;
  private readonly ready: Promise<void>;
  over = false;

  constructor(tool: Tool, private lang: Expect, private readonly onEnd: () => void, private readonly log: (line: string) => void = () => undefined, private readonly goneMs = GONE_MS) {
    this.ready = tool.start().then(() => {
      if (this.over) return;
      this.ear = tool.listen(e => this.hears(e), "free", undefined, WAIT_MS.dictation);
      this.ear.language(this.lang);
      for (const pcm of this.early.splice(0)) this.ear.push(pcm);
    }).catch(error => { this.log(`dictation: ${(error as Error).message}`); this.problem(); });
    this.touch();
  }
  private problem() { this.failed = true; this.early = []; this.words.push({ ev: "problem", reason: "engine" }); this.flushed?.(); }
  private hears(e: EarEvent) {
    if (e.ev === "gone") return this.problem();
    if (e.ev === "flushed") return void this.flushed?.();
    if (e.ev === "start") this.words.push({ ev: "speech" });
    // Of a sentence that grows only the last state counts.
    else { if (this.words.at(-1)?.ev === "partial") this.words.pop(); this.words.push({ ev: e.ev, text: e.text }); }
  }
  private touch() { if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => this.end(), this.goneMs); this.timer.unref?.(); }
  private take() { return this.words.splice(0); }

  /** The model is there: until then sound is only kept. */
  get listening() { return this.ear !== null || this.failed; }
  /** The next piece (16 kHz, 16 bit, mono); answers with the words since the last one. Pieces come in order, one at a time. */
  push(n: number, pcm: Buffer): Word[] {
    this.touch();
    if (n !== this.next) return this.take();
    this.next++;
    if (this.failed || !pcm.length) return this.take();
    pcm = this.gain.apply(pcm);
    if (this.ear) this.ear.push(pcm);
    else { this.early.push(pcm); while (this.early.reduce((sum, b) => sum + b.length, 0) > WAIT_BYTES) this.early.shift(); }
    return this.take();
  }
  /** From now on; what is written stays. */
  expect(lang: Expect) { this.lang = lang; this.ear?.language(lang); }
  /** The end: the last words, at once, without a pause. */
  async close(): Promise<Word[]> {
    if (this.over) return [];
    await this.ready;
    if (this.ear && !this.failed) await new Promise<void>(resolve => { const t = setTimeout(resolve, LAST_MS); this.flushed = () => { clearTimeout(t); resolve(); }; this.ear!.flush(); });
    const words = this.take();
    this.end();
    return words;
  }
  /** Without its last words. */
  end() {
    if (this.over) return;
    this.over = true;
    if (this.timer) clearTimeout(this.timer);
    this.early = [];
    this.ear?.language("auto");
    this.ear?.close(); this.ear = null;
    this.onEnd();
  }
}
