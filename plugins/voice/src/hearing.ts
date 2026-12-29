/** How PKM listens in a call, a dictation and for other plugins: the light recognizer, the better one if there is one, and the known words. */
import type { Ear, EarEvent, Engine } from "./engine/client.js";
import { written } from "./core/vocabulary.js";
import type { Names } from "./names.js";
import type { CardEar } from "./natural/ear.js";
import type { Tidy } from "./natural/tidy.js";
import type { Second } from "./engine/client.js";
import { alike } from "./core/vocabulary.js";

/** The longest he waits for a better text than the first one: in a call, and while he dictates. */
export const WAIT_MS = { call: 1500, dictation: 3000 };

export class Hearing {
  private open = 0;
  constructor(readonly engine: Engine, readonly better: CardEar | null, readonly tidy: Tidy | null, private readonly names: Names) {}
  start(): Promise<void> { void this.names.refresh(); this.better?.start(); this.tidy?.start(); return this.engine.start(); }
  private second(wait: number): Second | undefined {
    if (!this.better && !this.tidy) return undefined;
    return async (pcm, first) => {
      const until = Date.now() + wait, read = await this.better?.read(pcm, first, wait) ?? null, now = read ?? { ...first, text: written(first.text, this.names.terms) };
      const text = await this.tidy?.clean(now.text, until - Date.now()) ?? now.text;
      return text === now.text ? read : { ...now, text, ...(alike(text, now.text) ? {} : { sure: 0 }) };
    };
  }
  private need(more: number) { this.open += more; for (const c of [this.better, this.tidy]) if (c) c.engine.needed = this.open > 0; }
  listen(on: (event: EarEvent) => void, mode: "free" | "hold", options?: object, wait = WAIT_MS.call): Ear {
    const ear = this.engine.listen(e => on("text" in e ? { ...e, text: written(e.text, this.names.terms) } : e), mode, options, this.second(wait));
    this.need(1);
    let closed = false;
    return { ...ear, close: () => { ear.close(); if (!closed) this.need(-1); closed = true; } };
  }
  /** A whole recording. */
  async read(pcm: Uint8Array): Promise<any> {
    await this.names.refresh();
    const first = await this.engine.read(pcm), better = await this.second(WAIT_MS.dictation)?.(Buffer.from(pcm), first).catch(() => null);
    return { ...first, text: better?.text ?? written(first.text, this.names.terms) };
  }
}
