/**
 * What is said, when, and where: one voice, one thing after the other. It knows no events and no sound: things to say
 * come in, and an `Output` says them. Everything waits in memory only, and is gone when it was said.
 */
import { joined, type Item, type Lang } from "./brief.js";

export interface Quiet { from: string; to: string }
export interface Manners { on: boolean; silent: boolean; quiet: Quiet | null }
/** One thing being said. `sentences` are said in order. */
export interface Speech { id: string; sentences: string[]; lang: Lang; title?: string; kind: "announcement" | "reading"; /** The window where the user pressed the button. */ window?: string; /** Only a voice of this PKM may say it, not another computer's. */ own?: true; keys: string[] }
/** How it ended. `not-here`: nothing was heard, another output may try. `unknown`: it may have been heard, so nobody repeats it. */
export type Ended = "done" | "stopped" | "not-here" | "unknown";
export interface Output {
  readonly id: string;
  /** Resolves when it was said, or at once with `not-here`. `at` tells which sentence is being said. */
  play(speech: Speech, control: { signal: AbortSignal; at(index: number): void; paused(): Promise<void> | null }): Promise<Ended>;
}
export interface Now { id: string; text: string; kind: Speech["kind"]; title?: string; index: number; total: number; paused: boolean; where: string }
export interface AnnouncerDeps {
  manners(): Manners;
  /** Where to say it, the best first. */
  outputs(speech: Speech): Promise<Output[]> | Output[];
  /** Whether the microphone is in use (a call); null: not known. */
  inCall(): Promise<boolean | null>;
  changed(): void;
  now?(): number;
  minutes?(at: number): number;
  timers?: { set(work: () => void, ms: number): unknown; clear(t: unknown): void };
  joinMs?: number;
}
export type Taken = "queued" | "off" | "silent" | "quiet" | "known";

const JOIN_MS = 1500, CALL_RETRY_MS = 15_000, KNOWN_MS = 10 * 60_000, OLD: Record<Item["kind"], number> = { needs: 15 * 60_000, failed: 10 * 60_000, done: 5 * 60_000, reply: 5 * 60_000, say: 5 * 60_000 };
export function within(quiet: Quiet | null, minute: number): boolean {
  if (!quiet) return false;
  const of = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
  const from = of(quiet.from), to = of(quiet.to);
  return from === to ? false : from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

export class Announcer {
  private waiting: Item[] = [];
  private readonly known = new Map<string, number>();
  private timer: unknown = null;
  private running: { speech: Speech; abort: AbortController; now: Now; resume: (() => void) | null; gate: Promise<void> | null } | null = null;
  private count = 0;
  /** Raised by Stop: what was to be said before it is not said any more. */
  private stops = 0;
  private busy: Promise<void> = Promise.resolve();
  /** Why the last thing was not heard. */
  problem: "nowhere" | null = null;
  /** The output that said the last thing. */
  lastWhere: string | null = null;
  private readonly t: NonNullable<AnnouncerDeps["timers"]>;
  constructor(private readonly deps: AnnouncerDeps) {
    this.t = deps.timers ?? { set: (work, ms) => { const t = setTimeout(work, ms); t.unref?.(); return t; }, clear: t => clearTimeout(t as NodeJS.Timeout) };
  }
  private time() { return this.deps.now?.() ?? Date.now(); }
  private minute() { const at = this.time(); return this.deps.minutes?.(at) ?? new Date(at).getHours() * 60 + new Date(at).getMinutes(); }
  get now(): Now | null { return this.running?.now ?? null; }
  get queued(): number { return this.waiting.length; }

  /** Something happened. The same `key` is said once in ten minutes, whoever tells. */
  add(item: Item): Taken {
    const m = this.deps.manners();
    if (!m.on) return "off";
    if (m.silent) return "silent";
    // Later is no use: what waits is on the screen in the morning.
    if (within(m.quiet, this.minute())) return "quiet";
    const at = this.time();
    for (const [k, t] of this.known) if (at - t > KNOWN_MS) this.known.delete(k);
    if (this.known.has(item.key)) return "known";
    this.known.set(item.key, at);
    this.waiting.push(item);
    if (this.waiting.length > 50) this.waiting.shift();
    this.later(this.deps.joinMs ?? JOIN_MS);
    return "queued";
  }
  /** It is settled (answered, read): no word about it any more. */
  drop(key: string) { this.waiting = this.waiting.filter(i => i.key !== key); }

  private later(ms: number) { if (this.timer !== null) this.t.clear(this.timer); this.timer = this.t.set(() => { this.timer = null; void this.flush(); }, ms); }
  private async flush(): Promise<void> {
    if (this.running || !this.waiting.length) return;
    if (await this.deps.inCall()) {
      const at = this.time();
      this.waiting = this.waiting.filter(i => at - i.at < OLD[i.kind]);
      if (this.waiting.length) this.later(CALL_RETRY_MS);
      return;
    }
    if (this.running) return;
    const at = this.time(), m = this.deps.manners(), items = this.waiting.filter(i => at - i.at < OLD[i.kind]);
    this.waiting = [];
    if (!items.length || !m.on || m.silent || within(m.quiet, this.minute())) return;
    const { sentences, lang } = joined(items);
    await this.speak({ id: this.id(), sentences, lang, kind: "announcement", keys: items.map(i => i.key) });
  }
  private id() { return `v${++this.count}-${Math.random().toString(36).slice(2, 8)}`; }

  /** The user asked for this: at once, over everything else, also in quiet hours. Resolves when it ended. */
  async read(sentences: string[], lang: Lang, options: { title?: string; window?: string; own?: true } = {}): Promise<Ended | "nowhere"> {
    if (!sentences.length) return "done";
    this.stop();
    return this.speak({ id: this.id(), sentences, lang, kind: "reading", keys: [], ...options });
  }

  private speak(speech: Speech): Promise<Ended | "nowhere"> {
    const stops = this.stops;
    const work = this.busy.then(async (): Promise<Ended | "nowhere"> => {
      if (stops !== this.stops) return "stopped";
      const abort = new AbortController();
      const now: Now = { id: speech.id, text: speech.sentences[0], kind: speech.kind, ...(speech.title ? { title: speech.title } : {}), index: 0, total: speech.sentences.length, paused: false, where: "" };
      const run = this.running = { speech, abort, now, resume: null as (() => void) | null, gate: null as Promise<void> | null };
      let ended: Ended | "nowhere" = "nowhere";
      try {
        for (const output of await this.deps.outputs(speech)) {
          if (abort.signal.aborted) { ended = "stopped"; break; }
          now.where = output.id;
          const e = await output.play(speech, { signal: abort.signal, at: i => { now.index = i; now.text = speech.sentences[i] ?? now.text; this.deps.changed(); }, paused: () => run.gate }).catch(() => "not-here" as const);
          // Only when nothing was heard may the next one try: never twice.
          if (e !== "not-here") { ended = e; this.lastWhere = output.id; break; }
        }
        if (abort.signal.aborted) ended = "stopped";
        this.problem = ended === "nowhere" ? "nowhere" : null;
      } finally { if (this.running === run) this.running = null; this.deps.changed(); }
      if (this.waiting.length && this.timer === null) this.later(300);
      return ended;
    });
    this.busy = work.then(() => undefined, () => undefined);
    return work;
  }

  stop() { this.stops++; const r = this.running; if (r) { r.resume?.(); r.abort.abort(); } }
  /** Not a word more, and what waits is forgotten. */
  silence() { this.waiting = []; if (this.timer !== null) { this.t.clear(this.timer); this.timer = null; } this.stop(); }
  pause(on: boolean) {
    const r = this.running;
    if (!r || r.now.paused === on) return;
    r.now.paused = on;
    if (on) r.gate = new Promise(resolve => { r.resume = resolve; }); else { r.resume?.(); r.resume = r.gate = null; }
    this.deps.changed();
  }
}
