/**
 * His other computer has the graphics card: it reads each finished sentence again and speaks with a natural voice for this one.
 * This computer still finds the pauses, shows the words at once and has a voice of its own: when the other one does not answer,
 * the sentence counts as it was read here, and the next ones do not wait for it until it is back.
 */
import type { PluginContext } from "@pkm/sdk";
import { type Lang, speaksLanguage } from "../core/language.js";
import { encode } from "../engine/frames.js";
import type { Read } from "../engine/listen.js";
import { about, type Coder, fromAdpcm, toAdpcm } from "../natural/shape.js";
import { type Left, rest } from "../natural/voice.js";
import type { Pcm } from "../wav.js";
import { type Can, parse, PIECE, POLL_MS } from "./lend.js";
import { connect, type Line } from "./seal.js";

/** The computer he chose with a click, and its key at that moment: with another key it is not that one any more. */
export interface Chosen { hostId: string; alias: string; key: string; /** It could listen when he chose it. */ ear?: boolean; /** Its voice speaks too. */ voice: boolean }
export interface FarTimes { /** An answer to a short question. */ answer: number; /** After it was gone, it is asked again so soon while he talks. */ again: number; /** While he talks it is kept awake. */ keep: number; /** One message of a voice. */ sound: number; /** Known to be there, or gone, for so long. */ fresh: number; /** After so long its models have ended: when he was done there, and when it was woken and nothing came. */ over: number; rest: number; /** A sentence that nobody here can read waits. */ longest: number }
/** When only that computer can listen, a sentence waits for it so long. Its model needs some seconds to load the first time. */
const LONGEST_MS = 25_000, LATELY_MS = 60_000, COLD_MS = 7000;
const TIMES: FarTimes = { answer: 4000, again: 5000, keep: 40_000, sound: POLL_MS + 1000, fresh: 20_000, over: 13_000, rest: 70_000, longest: LONGEST_MS };
const PATIENT_MS = 12_000, NAMES = 160;

export async function askFar(ctx: PluginContext, node: string, args: object, ms: number): Promise<any> {
  let t: NodeJS.Timeout | undefined;
  const work = ctx.call<{ result: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call", { node, tool: "voice_far", arguments: args, waitMs: Math.max(1000, Math.ceil(ms)) }, { deadlineMs: Math.max(1000, ms) + 2000 });
  work.catch(() => undefined);
  try {
    const r = await Promise.race([work, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error("no answer in time")), ms); })]);
    return JSON.parse(r.result?.content?.[0]?.text ?? "{}");
  } finally { clearTimeout(t); }
}

export class Far {
  can: Can = { ear: false, tidy: false, voice: null, card: false };
  /** It answered the last time, and can do something. */
  up = false;
  /** Its key is not the one from his click: nothing is sent until he clicks again. */
  changed = false;
  private at = 0;
  private line: { asker: string; line: Line } | null = null;
  private open = 0;
  private timer: NodeJS.Timeout | null = null;
  private asking: Promise<void> | null = null;
  private next = 1;
  private asked = 1;
  private voiceToo = false;
  private readonly saying = new Map<string, string>();
  private readonly times: FarTimes;
  private readonly prefix = Math.random().toString(36).slice(2, 10);
  constructor(readonly to: Chosen, private readonly ctx: PluginContext, private readonly onChange: () => void = () => undefined, times: Partial<FarTimes> = {}) { this.times = { ...TIMES, ...times }; }

  private async do(m: Record<string, unknown>, ms: number, bytes?: Uint8Array): Promise<{ m: any; bytes: Buffer }> {
    if (this.changed) throw new Error("it has another key than before");
    const { asker, line } = this.line ??= connect(this.to.key), q = this.asked++, r = await askFar(this.ctx, this.to.hostId, { op: "do", asker, ...line.seal(encode({ ...m, q }, bytes)) }, ms);
    if (r.state !== "ok") throw new Error(`it answers: ${r.state ?? "nothing"}`);
    const back = parse(line.open(r));
    if (back.m.re !== q) throw new Error("this is the answer to another question");
    return back;
  }
  private set(up: boolean, can = this.can) { const was = JSON.stringify([this.up, this.can, this.changed]); this.at = Date.now(); this.can = can; this.up = up && !this.changed; if (JSON.stringify([this.up, this.can, this.changed]) !== was) this.onChange(); }
  private once(work: () => Promise<void>): Promise<void> { return this.asking ??= work().finally(() => { this.asking = null; }); }
  /** Is it there, and what can it do? Loads nothing there. */
  look(): Promise<void> {
    return this.once(async () => {
      try {
        const r = await askFar(this.ctx, this.to.hostId, { op: "look" }, this.times.answer), was = this.changed;
        this.changed = r.state === "ok" && r.key !== this.to.key;
        if (was !== this.changed) this.line = null;
        this.set(r.state === "ok" && (r.can.ear || !!r.can.voice), r.can ?? this.can);
      } catch { this.set(false); }
    });
  }
  /** As `look`, unless that was asked a moment ago. */
  async fresh(ms: number): Promise<boolean> {
    if (Date.now() - this.at > this.times.fresh) await Promise.race([this.look(), new Promise(r => setTimeout(r, ms).unref?.())]);
    return this.up;
  }
  /** He will talk in a moment, but does not yet. That computer keeps its models for a minute. */
  async soonHeard() { if (!this.up) await this.look(); if (this.up) await this.wake(); }
  /** Gets its models ready. */
  wake(): Promise<void> {
    if (this.changed) return this.look();
    return this.once(async () => {
      try {
        const { m } = await this.do({ op: "wake", voice: this.voiceToo && this.to.voice }, this.times.answer);
        const now = Date.now();
        // Its models end some seconds after he was done, or a minute after it was woken for nothing: then they load again.
        if (!this.wokenAt || (this.overAt ? now - this.overAt > this.times.over : now - this.busyAt > this.times.rest)) this.wokenAt = now;
        this.busyAt = now; this.overAt = 0;
        this.readyAt = typeof m.left === "number" ? now + m.left : null;
        this.set(m.can.ear || !!m.can.voice, m.can);
        if (this.left > 0) this.onChange();
      }
      catch (error) { this.ctx.log.info?.(`${this.to.alias}: ${(error as Error).message}`); this.set(false); }
    });
  }
  private lost(error: unknown) {
    this.ctx.log.warn(`${this.to.alias} did not help, this computer goes on alone: ${(error as Error).message}`);
    this.set(false); this.watch();
  }
  /** He begins (1) or ends (-1) to talk. */
  need(more: number) {
    this.open += more;
    if (more > 0) void (this.at ? Promise.resolve() : this.look()).then(() => this.wake());
    if (this.open <= 0) { this.voiceToo = false; this.overAt = Date.now(); if (this.up) void this.do({ op: "over" }, 2000).catch(() => undefined); }
    this.watch();
  }
  /** Somebody waits for an answer that is spoken. */
  soon() { if (!this.to.voice || this.voiceToo) return; this.voiceToo = true; void this.wake(); }
  private watch() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = this.open > 0 ? setTimeout(() => void (this.up ? this.wake() : this.look().then(() => this.up ? this.wake() : undefined)).then(() => this.watch()), this.up ? this.times.keep : this.times.again) : null;
    this.timer?.unref?.();
  }

  /** The better text, already put right there. null: this computer's own counts. */
  async read(pcm: Buffer, first: Read, names: readonly string[], wishes: string, wait: number, answer = false): Promise<Read | null> {
    if (!this.up || !this.can.ear) return null;
    const small = toAdpcm(pcm.subarray(0, pcm.length & ~3)), of = Math.max(1, Math.ceil(small.length / PIECE)), id = `${this.prefix}-${this.next++}`, until = Date.now() + wait;
    try {
      const all = await Promise.all(Array.from({ length: of }, (_, part) => this.do({ op: "hear", id, part, of, first, names: names.slice(0, NAMES), wishes, wait: Math.max(200, wait - 150), ...(answer ? { answer } : {}) }, until - Date.now(), small.subarray(part * PIECE, (part + 1) * PIECE))));
      const read = all.map(a => a.m.read).find(r => r !== undefined);
      this.tookMs = Math.round(Date.now() - (until - wait));
      return typeof read?.text === "string" && read.text.trim() ? { text: read.text, ...(typeof read.lang === "string" ? { lang: read.lang } : {}), ...(typeof read.sure === "number" ? { sure: read.sure } : {}), ...(Array.isArray(read.readings) ? { readings: read.readings.map(String).slice(0, 2) } : {}) } : null;
    } catch (error) { this.lost(error); return null; }
  }

  private readAt = 0;
  /** He talked there, or it was woken. */
  private busyAt = 0;
  /** When its models can work, as it said itself; an older one does not say it. */
  private readyAt: number | null = null;
  private wokenAt = 0;
  private overAt = 0;
  /** Until a sentence is read there without waiting for the model, in ms. */
  get left(): number {
    if (!this.up || !this.can.ear) return 0;
    if (this.readyAt !== null) return Math.max(0, this.readyAt - Date.now());
    return this.readAt > this.wokenAt || !this.wokenAt ? 0 : Math.max(0, this.wokenAt + COLD_MS - Date.now());
  }
  /** From the end of a sentence here to its text from there, the last one. */
  tookMs: number | null = null;
  /**
   * This computer has no recognizer: the sentence is read there. It is kept and asked again until there is an answer. null: that computer is away.
   * `before`: how it was read a moment ago, while he still spoke; "" at the beginning.
   */
  async hear(pcm: Buffer, before: string, names: readonly string[], wishes: string, wait: number, how: { live: boolean; answer: boolean }): Promise<Read | null> {
    // That computer throws away what is much longer than the first reading. There is none: about as much as one can say in this time.
    const first: Read = { text: how.answer ? "" : before || "·".repeat(Math.min(24, Math.ceil(pcm.length / 5000))) }, until = Date.now() + (how.live ? 0 : this.times.longest);
    for (let tries = 1; ; tries++) {
      if (!this.up && !how.live) await this.look();
      const read = await this.read(pcm, first, names, wishes, wait, how.answer), there = this.up && this.can.ear;
      if (read) { this.readAt = this.busyAt = Date.now(); this.readyAt = null; const { sure: _s, readings: _r, ...plain } = read; return how.answer ? read : plain; }
      // It answers, and finds no words in it: a noise.
      if (there && tries > 1 && Date.now() - this.readAt < LATELY_MS) return { text: "" };
      if (this.changed || Date.now() >= until) return there && !how.live ? { text: "" } : null;
      await new Promise(r => setTimeout(r, there ? 300 : Math.min(1000, this.times.again)));
    }
  }

  speaks(lang: Lang) { return this.to.voice && this.up && !!this.can.voice && speaksLanguage(this.can.voice.languages, lang) > 0; }
  /** As `NaturalVoice.stream`: what could not be said there comes back. `away`: it did not answer. */
  async stream(text: string, group: string, { speed, lang, patient = false }: { speed: number; lang: Lang; patient?: boolean }, on: (pcm: Buffer, rate: number) => void): Promise<Left & { away?: boolean } | null> {
    const id = `${this.prefix}-${this.next++}`, coder: Coder = { value: 0, index: 0 }, asked = performance.now(), mine = () => this.saying.get(group) === id;
    let ms = 0, began = 0;
    this.saying.set(group, id);
    try {
      for (let r = await this.do({ op: "say", id, text, lang, speed, patient }, this.times.sound); ; r = await this.do({ op: "more", id }, this.times.sound)) {
        if (!mine()) return null;
        if (r.bytes.length) { const pcm = fromAdpcm(r.bytes, coder); began ||= performance.now(); ms += pcm.length / 2 / r.m.rate * 1000; on(pcm, r.m.rate); }
        if (r.m.over) return r.m.left;
        // A hole he would hear, or no beginning at all.
        if (!patient && began && performance.now() - began > ms + 1000 || !began && performance.now() - asked > (patient ? PATIENT_MS : 2 * this.times.sound)) throw new Error("its voice stopped");
      }
    } catch (error) {
      if (!mine()) return null;
      this.lost(error);
      return { text: ms ? rest(text, ms / about(text)) : text, why: "slow", away: true };
    } finally { if (mine()) this.saying.delete(group); }
  }
  /** The whole sentence, or null: another voice says it. */
  async whole(text: string, how: { speed: number; lang: Lang }): Promise<Pcm | null> {
    const parts: Buffer[] = [];
    let rate = 24_000;
    return await this.stream(text, `whole-${this.next++}`, { ...how, patient: true }, (pcm, r) => { parts.push(pcm); rate = r; }) || !parts.length ? null : { pcm: Buffer.concat(parts), rate };
  }
  hush(group: string) { const id = this.saying.get(group); if (!id) return; this.saying.delete(group); void this.do({ op: "hush", id }, 2000).catch(() => undefined); }
  close() { this.open = 0; this.watch(); }
}
