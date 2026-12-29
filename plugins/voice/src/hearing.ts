/** How PKM listens in a call, a dictation and for other plugins: the light recognizer, the better one if there is one, and the known words. */
import type { Ear, EarEvent, Engine } from "./engine/client.js";
import { written } from "./core/vocabulary.js";
import type { Names } from "./names.js";
import type { CardEar } from "./natural/ear.js";

export class Hearing {
  private open = 0;
  constructor(readonly engine: Engine, readonly better: CardEar | null, private readonly names: Names) {}
  start(): Promise<void> { void this.names.refresh(); this.better?.start(); return this.engine.start(); }
  listen(on: (event: EarEvent) => void, mode: "free" | "hold", options?: object): Ear {
    const b = this.better, ear = this.engine.listen(e => on("text" in e ? { ...e, text: written(e.text, this.names.terms) } : e), mode, options, b ? (pcm, first) => b.read(pcm, first) : undefined);
    if (b) { this.open++; b.engine.needed = true; }
    let closed = false;
    return { ...ear, close: () => { ear.close(); if (!closed && b && --this.open === 0) b.engine.needed = false; closed = true; } };
  }
  /** A whole recording. */
  async read(pcm: Uint8Array): Promise<any> {
    await this.names.refresh();
    const first = await this.engine.read(pcm), better = this.better && await this.better.read(Buffer.from(pcm), first).catch(() => null);
    return { ...first, text: better?.text ?? written(first.text, this.names.terms) };
  }
}
