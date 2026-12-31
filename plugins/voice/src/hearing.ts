/** How PKM listens in a call, a dictation and for other plugins: the light recognizer, the better one if there is one, and the known words. */
import type { Ear, EarEvent, Engine } from "./engine/client.js";
import { written } from "./core/vocabulary.js";
import { sayable, withNames } from "./core/named.js";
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
  /** Only his other computer can listen: nothing was downloaded here. */
  get alone() { return this.engine.alone; }
  /** Until the first sentence can be read without waiting for a model, in ms, as far as it is known. */
  get left() { return this.alone ? this.far?.left ?? 0 : 0; }
  async start(): Promise<void> {
    void this.names.refresh();
    if (this.alone) { if (!this.far!.up) await this.far!.look(); if (!this.far!.up || !this.far!.can.ear) throw this.away(); }
    // Its models need some seconds: they load while he takes a breath.
    void this.far?.soonHeard();
     this.better?.start(); this.tidy?.start();
    return this.engine.start();
  }
  away() { const name = this.far?.to.alias ?? ""; return Object.assign(new Error(`${name} does not answer. It listens for this computer.`), { reason: "server-gone" }); }
  /** Each sentence is read there; `lost`: that computer is away, and the sentence could not wait any longer. */
  private there(wait: number, lost: () => void, answering?: () => boolean, names?: () => Promise<readonly unknown[]>): Second {
    let before = "", size = 0;
    return async (pcm, _first, live = false) => {
      // Shorter than a moment ago: it is another sentence.
      if (pcm.length < size) before = "";
      size = pcm.length;
      const own = names && !live ? sayable(await names().catch(() => [])) : [], read = await this.far!.hear(pcm, before, [...own, ...this.names.terms.all], this.wishes(), wait, { live, answer: !live && !!answering?.() && isShort(pcm) });
      if (read) before = read.text; else if (!live) lost();
      return read;
    };
  }
  private second(wait: number, answering?: () => boolean): Second | undefined {
    if (!this.better && !this.tidy && !this.far && !answering) return undefined;
    return async (pcm, first) => {
      if (answering?.() && isShort(pcm)) return await this.far?.read(pcm, first, [], "", wait, true) ?? readShort(this.better, pcm, first, wait);
      const until = Date.now() + wait, there = await this.far?.read(pcm, first, this.names.terms.all, this.wishes(), wait) ?? null;
      return there ?? (this.better || this.tidy ? readAgain(this.better, this.tidy, pcm, first, this.names.terms, this.wishes(), until - Date.now()) : null);
    };
  }
  /** `names`: what stands on the page he works on. One of them that was heard wrong is put right; everything else stays (`core/named.ts`). */
  private withNames(names: () => Promise<readonly unknown[]>, second?: Second): Second {
    return async (pcm, first) => {
      const [better, there] = await Promise.all([second?.(pcm, first) ?? null, names().catch(() => [])]), told = sayable(there), text = better?.text ?? written(first.text, this.names.terms);
      if (!told.length) return better;
      const r = withNames(text, await this.engine.readWith(pcm, told).catch(() => ""), told);
      return r.fixed.length ? { ...better ?? first, ...r, heard: text } : better;
    };
  }
  private need(more: number) { this.open += more; this.far?.need(more); for (const c of [this.better, this.tidy]) if (c) c.engine.needed = this.open > 0; }
  listen(on: (event: EarEvent) => void, mode: "free" | "hold", options?: object, wait = WAIT_MS.call, answering?: () => boolean, names?: () => Promise<readonly unknown[]>): Ear {
    if (this.alone) {
      let closed = false;
      const mine = this.engine.listen(e => { if (!closed) on("text" in e ? { ...e, text: written(e.text, this.names.terms) } : e); }, mode, options, this.there(wait, () => { if (closed) return; end(); on({ ev: "gone", away: this.far!.to.alias }); }, answering, names)), end = () => { if (closed) return; closed = true; mine.close(); this.need(-1); };
      this.need(1);
      return { ...mine, close: end };
    }
    const ear = this.engine.listen(e => on("text" in e && !("fixed" in e) ? { ...e, text: written(e.text, this.names.terms) } : e), mode, options, names ? this.withNames(names, this.second(wait, answering)) : this.second(wait, answering));
    this.need(1);
    let closed = false;
    return { ...ear, close: () => { ear.close(); if (!closed) this.need(-1); closed = true; } };
  }
  /** A whole recording. */
  async read(pcm: Uint8Array): Promise<any> {
    await Promise.all([this.names.refresh(), this.far?.fresh(2000)]);
    if (this.alone) {
      if (!this.far!.up || !this.far!.can.ear) throw this.away();
      let lost = false;
      const r = await this.engine.read(pcm, this.there(WAIT_MS.dictation, () => { lost = true; })).catch(error => { throw lost ? this.away() : error; });
      return { ...r, text: written(r.text, this.names.terms) };
    }
    const first = await this.engine.read(pcm), better = await this.second(WAIT_MS.dictation)?.(Buffer.from(pcm), first).catch(() => null);
    return { ...first, text: better?.text ?? written(first.text, this.names.terms) };
  }
}
