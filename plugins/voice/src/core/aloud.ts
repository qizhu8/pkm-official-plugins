/**
 * One text read aloud because the user clicked for it: at once, over the one before. Nothing else speaks outside of a call.
 * It knows no sound: an `Output` says the sentences. The text waits in memory only, and is gone when it was said.
 */
import type { Lang } from "./language.js";

/** `sentences` are said in order. */
export interface Speech { id: string; sentences: string[]; lang: Lang; title?: string; /** The window where the user pressed the button. */ window?: string; /** How a voice of this PKM sounds. */ own?: true }
/** How it ended. `not-here`: nothing was heard, another output may try. `unknown`: it may have been heard, so nobody repeats it. */
export type Ended = "done" | "stopped" | "not-here" | "unknown";
export interface Output {
  readonly id: string;
  /** Resolves when it was said, or at once with `not-here`. `at` tells which sentence is being said. */
  play(speech: Speech, control: { signal: AbortSignal; at(index: number): void; paused(): Promise<void> | null }): Promise<Ended>;
}
export interface Now { id: string; text: string; title?: string; index: number; total: number; paused: boolean; where: string }
export interface AloudDeps { /** Where to say it, the best first. */ outputs(speech: Speech): Promise<Output[]> | Output[]; changed(): void }

export class Aloud {
  private running: { abort: AbortController; now: Now; resume: (() => void) | null; gate: Promise<void> | null } | null = null;
  private count = 0;
  /** Raised by Stop: what was to be said before it is not said any more. */
  private stops = 0;
  private busy: Promise<void> = Promise.resolve();
  /** Why the last thing was not heard. */
  problem: "nowhere" | null = null;
  constructor(private readonly deps: AloudDeps) {}
  get now(): Now | null { return this.running?.now ?? null; }

  read(sentences: string[], lang: Lang, options: { title?: string; window?: string; own?: true } = {}): Promise<Ended | "nowhere"> {
    if (!sentences.length) return Promise.resolve("done");
    this.stop();
    const speech: Speech = { id: `v${++this.count}-${Math.random().toString(36).slice(2, 8)}`, sentences, lang, ...options }, stops = this.stops;
    const work = this.busy.then(async (): Promise<Ended | "nowhere"> => {
      if (stops !== this.stops) return "stopped";
      const abort = new AbortController();
      const now: Now = { id: speech.id, text: sentences[0], ...(speech.title ? { title: speech.title } : {}), index: 0, total: sentences.length, paused: false, where: "" };
      const run = this.running = { abort, now, resume: null as (() => void) | null, gate: null as Promise<void> | null };
      let ended: Ended | "nowhere" = "nowhere";
      try {
        for (const output of await this.deps.outputs(speech)) {
          if (abort.signal.aborted) break;
          now.where = output.id;
          const e = await output.play(speech, { signal: abort.signal, at: i => { now.index = i; now.text = sentences[i] ?? now.text; this.deps.changed(); }, paused: () => run.gate }).catch(() => "not-here" as const);
          // Only when nothing was heard may the next one try: never twice.
          if (e !== "not-here") { ended = e; break; }
        }
        if (abort.signal.aborted) ended = "stopped";
        this.problem = ended === "nowhere" ? "nowhere" : null;
      } finally { if (this.running === run) this.running = null; this.deps.changed(); }
      return ended;
    });
    this.busy = work.then(() => undefined, () => undefined);
    return work;
  }
  stop() { this.stops++; const r = this.running; if (r) { r.resume?.(); r.abort.abort(); } }
  pause(on: boolean) {
    const r = this.running;
    if (!r || r.now.paused === on) return;
    r.now.paused = on;
    if (on) r.gate = new Promise(resolve => { r.resume = resolve; }); else { r.resume?.(); r.resume = r.gate = null; }
    this.deps.changed();
  }
}
