/** How PKM listens in a call, a dictation and for other plugins: the light recognizer, the better one if there is one, and the known words. */
import type { Ear, EarEvent, Engine } from "./engine/client.js";
import { written } from "./core/vocabulary.js";
import type { Names } from "./names.js";
import type { CardEar } from "./natural/ear.js";
import type { Tidy } from "./natural/tidy.js";
import type { Second } from "./engine/client.js";
import { alike } from "./core/vocabulary.js";
import { ANSWER_S, readAnswer } from "./core/answers.js";
import type { Terms } from "./core/terms.js";
import type { Read } from "./engine/listen.js";
import type { Far } from "./far/far.js";

/** The longest he waits for a better text than the first one: in a call, and while he dictates. */
export const WAIT_MS = { call: 1500, dictation: 3000 };

/** Read again on the graphics card and put right, all within `wait`. null: the first text counts. Also for his other computer (`far/lend.ts`). */
export async function readAgain(better: CardEar | null, tidy: Tidy | null, pcm: Buffer, first: Read, terms: Terms, wishes: string, wait: number): Promise<Read | null> {
  const until = Date.now() + wait, read = await better?.read(pcm, first, wait, terms) ?? null, now = read ?? { ...first, text: written(first.text, terms) };
  const text = await tidy?.clean(now.text, until - Date.now(), terms, wishes) ?? now.text;
  return text === now.text ? read : { ...now, text, ...(alike(text, now.text) ? {} : { sure: 0 }) };
}

/** Short enough to be an answer, when one is waited for. */
export const isShort = (pcm: Buffer) => pcm.length <= ANSWER_S * 32_000;
/** An answer to a question of PKM: no clean-up, no other words. */
export function readShort(better: CardEar | null, pcm: Buffer, first: Read, wait: number): Promise<Read | null> {
  const until = Date.now() + wait;
  return readAnswer(first, better && (told => better.short(pcm, told, until - Date.now())));
}

export class Hearing {
  private open = 0;
  constructor(readonly engine: Engine, readonly better: CardEar | null, readonly tidy: Tidy | null, private readonly names: Names, /** His other computer with a graphics card, asked first. */ readonly far: Far | null = null, private readonly wishes: () => string = () => "") {}
  start(): Promise<void> { void this.names.refresh(); this.better?.start(); this.tidy?.start(); return this.engine.start(); }
  private second(wait: number, answering?: () => boolean): Second | undefined {
    if (!this.better && !this.tidy && !this.far && !answering) return undefined;
    return async (pcm, first) => {
      if (answering?.() && isShort(pcm)) return await this.far?.read(pcm, first, [], "", wait, true) ?? readShort(this.better, pcm, first, wait);
      const until = Date.now() + wait, there = await this.far?.read(pcm, first, this.names.terms.all, this.wishes(), wait) ?? null;
      return there ?? (this.better || this.tidy ? readAgain(this.better, this.tidy, pcm, first, this.names.terms, this.wishes(), until - Date.now()) : null);
    };
  }
  private need(more: number) { this.open += more; this.far?.need(more); for (const c of [this.better, this.tidy]) if (c) c.engine.needed = this.open > 0; }
  listen(on: (event: EarEvent) => void, mode: "free" | "hold", options?: object, wait = WAIT_MS.call, answering?: () => boolean): Ear {
    const ear = this.engine.listen(e => on("text" in e ? { ...e, text: written(e.text, this.names.terms) } : e), mode, options, this.second(wait, answering));
    this.need(1);
    let closed = false;
    return { ...ear, close: () => { ear.close(); if (!closed) this.need(-1); closed = true; } };
  }
  /** A whole recording. */
  async read(pcm: Uint8Array): Promise<any> {
    await Promise.all([this.names.refresh(), this.far?.fresh(2000)]);
    const first = await this.engine.read(pcm), better = await this.second(WAIT_MS.dictation)?.(Buffer.from(pcm), first).catch(() => null);
    return { ...first, text: better?.text ?? written(first.text, this.names.terms) };
  }
}
