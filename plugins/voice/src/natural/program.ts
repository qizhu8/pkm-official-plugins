/**
 * The program that speaks or listens on the graphics card (`native/`), as a process of PKM's kernel (`pkm.process`): only such a process
 * can be given the card, and it has no network. It is started when something is said, looks for a card that is free, and
 * ends seconds after the talk, or at once when somebody else needs the card. The card's memory is free as soon as it is gone.
 */
import type { PluginContext, Stream } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import path from "node:path";
import { Decoder, encode } from "../engine/frames.js";
import { BUSY, cardMs, type Card, type CardProblem, judge, nvidia, ours, permitted, together, type Verdict } from "./card.js";

export interface Piece { pcm: Buffer; rate: number }
export interface Said { stopped: boolean; /** It was stopped because it became too long. */ cut: boolean }
export interface Speaking { text: string; language: string; options: Record<string, string>; /** The file of a designed voice. */ voice?: string; mostMs: number }
export interface Listening { pcm: Buffer; context: string; options: Record<string, string> }
/** A text to write anew: the instructions before it (they stay in memory), and what ends it. */
export interface Writing { before: string; text: string; after: string; most: number }
/** The next step of the manager: a prompt in pieces, and the grammar its answer keeps to. */
export interface Thinking { parts: Array<{ text: string; sign?: true; mark?: true }>; grammar: string; most: number }
export interface Loading { program: string; model: string; family: string; session?: Record<string, string>; needMb: number; /** The first thing of all, which nobody waits for: something to say, or to listen to. */ warm: Speaking | Listening | Writing | Thinking; /** How long a text it can see, in tokens. */ context?: number }
export class NoCard extends Error { constructor(readonly problem: CardProblem, readonly verdict: Verdict) { super(`no graphics card for it: ${problem}`); } }
/** Our programs that run now. A card that is busy with one of them (the voice, while another one listens) is not busy. */
const running = new Set<Program>();
const OURS_MS = 3000;
/** Until then the work of one that ended may still count. */
let echoes = 0;
ours.work = () => Date.now() < echoes || [...running].some(p => p.works);

/** After the last word of a call, a dictation or a click. While somebody talks: not after a pause, but not all day either. */
const IDLE_MS = 15_000, TALK_MS = 10 * 60_000, WATCH_MS = 10_000, START_MS = 90_000;
/** To load a model and try it once, on a card of today. */
const USUAL_MS = 6000;
const outside = new AsyncResource("pkm.voice.natural");
/** Outside of the call that began it: that one may end long before the process does. */
const detached = <T>(work: () => T) => outside.runInAsyncScope(work);

export class Program {
  state: "off" | "starting" | "ready" = "off";
  card: Card | null = null;
  /** The last error, for the log and the page. */
  problem: string | null = null;
  readyMs = 0;
  private begunAt = 0;
  /** Until it can work, in ms: how long it took the last time, less what is over. 0: it is ready. */
  get left() { return this.state === "ready" ? 0 : Math.max(500, (this.readyMs || USUAL_MS) - (this.ready && this.begunAt ? Date.now() - this.begunAt : 0)); }
  private id: string | null = null;
  private ready: Promise<void> | null = null;
  private next = 1;
  private readonly waiting = new Map<string, { group: string; resolve(v: any): void; reject(e: Error): void; on?(p: any): void }>();
  private used = 0;
  private timer: NodeJS.Timeout | null = null;
  private last = "";
  private ended: Promise<unknown> = Promise.resolve();
  /** Somebody is listening or in a call: it stays although nothing is said for a while, but not all day (VS Code's Voice Mode can be open for hours). */
  needed = false;
  /** The same, asked by the program itself. */
  wanted: () => boolean = () => false;
  constructor(private readonly ctx: PluginContext, private readonly what: () => Loading | null, private readonly times = { idle: IDLE_MS, watch: WATCH_MS }, private readonly name = "the natural voice") {}

  /** Now, or a moment ago. */
  get works() { return this.waiting.size > 0 || !!this.card && Date.now() - this.used < this.echo; }
  private get echo() { return Math.min(OURS_MS, cardMs()); }

  start(): Promise<void> {
    this.used = Date.now();
    if (!this.ready) this.begunAt = Date.now();
    return this.ready ??= detached(() => this.boot().catch(error => { this.ready = null; this.problem = (error as Error).message; if (!(error instanceof NoCard)) this.ctx.log.warn(`${this.name}: ${this.problem}`); this.kill(); throw error; }));
  }
  /** Which card it would take now. Without `program` only what can be known without it. */
  async look(needMb: number, program?: string): Promise<Verdict> {
    // It is on a card, or just going there.
    if (this.ready) try { await this.ready; return { card: this.card!, needMb }; } catch (error) { if (error instanceof NoCard) return error.verdict; }
    return this.see(needMb, program);
  }
  private async see(needMb: number, program?: string): Promise<Verdict> {
    const p = await permitted(this.ctx);
    if (!p.available) return { problem: "none", needMb };
    const smi = p.granted ? (await nvidia(this.ctx)) : null;
    if (smi) return judge(smi, needMb);
    if (!program || !p.granted) return { unknown: true, needMb };
    try { await detached(() => this.open(program)); return judge(together(await this.devices(), null), needMb); } catch { return { problem: "none", needMb }; } finally { this.kill(); }
  }
  private async devices() { return (await this.ask({ op: "devices" }, "devices", START_MS)).list as Parameters<typeof together>[0]; }
  private async open(program: string) {
    this.last = "";
    const { process: id } = await this.ctx.call<{ process: string }>("pkm.process", "spawn", { argv: [program], stdin: true, cwd: this.ctx.dataDir });
    this.id = id; running.add(this);
    const input = new Decoder((m, bytes) => this.message(m, bytes));
    this.ended = Promise.all([this.pump(id, "stdout", d => input.push(Buffer.from(d))), this.pump(id, "stderr", d => { this.last = (this.last + Buffer.from(d).toString()).slice(-600); })]).then(() => this.gone(id));
  }
  /** Reads until the process is gone; one `output` call ends before its deadline and the next goes on. */
  private async pump(id: string, stream: "stdout" | "stderr", on: (data: Uint8Array) => void) {
    for (;;) {
      try {
        const s: Stream<{ eof: boolean }> = this.ctx.callStream("pkm.process", "output", { process: id, stream }, { deadlineMs: 120_000, priority: "interactive" });
        s.result.catch(() => undefined);
        for await (const data of s) on(data);
        if ((await s.result).eof) return;
      } catch (error) { this.last ||= (error as Error).message; void this.ctx.call("pkm.process", "kill", { process: id, signal: "KILL" }).catch(() => undefined); return; }
    }
  }
  private async boot(): Promise<void> {
    const w = this.what();
    if (!w) throw Object.assign(new Error("This is not set up yet. Open Settings › Voice."), { reason: "needs-setup" });
    const began = performance.now(), first = await this.see(w.needMb);
    if (first.problem) throw new NoCard(first.problem, first);
    this.state = "starting"; this.problem = null;
    await this.open(w.program);
    const [list, smi] = [await this.devices(), first.unknown ? null : (await nvidia(this.ctx))], v = judge(together(list, smi?.map(c => c.id === first.card?.id ? { ...c, busy: first.card.busy } : c) ?? null), w.needMb);
    if (!v.card) throw new NoCard(v.problem!, v);
    this.card = v.card;
    await this.ask({ op: "load", family: w.family, model: w.model, device: v.card.index, threads: 4, compiled: path.join(this.ctx.dataDir, "voice", `compiled-${w.family}-${(v.card.id || String(v.card.index)).replace(/\W/g, "-")}.bin`), session: w.session ?? {}, ...(w.context ? { context: w.context } : {}), ...("pcm" in w.warm ? { task: "asr" } : {}) }, "ready", START_MS);
    // The first sentence of all is slow: the card's driver translates the programs for this card, once.
    await ("parts" in w.warm ? this.think(w.warm, "", () => undefined, START_MS) : "before" in w.warm ? this.write(w.warm, START_MS) : "pcm" in w.warm ? this.hear(w.warm.pcm, w.warm.context, w.warm.options, START_MS) : this.ask({ op: "say", ...w.warm }, undefined, START_MS));
    this.state = "ready"; this.readyMs = Math.round(performance.now() - began); this.used = Date.now();
    this.watch();
  }
  private message(m: any, bytes: Buffer) {
    const key = m.n ?? (m.ev === "failed" ? [...this.waiting.keys()].find(k => k === "ready" || k === "devices") : m.ev), w = this.waiting.get(key);
    if (!w) return;
    if (m.ev === "sound") return w.on?.({ pcm: Buffer.from(bytes), rate: m.rate });
    if (m.ev === "part") return w.on?.(m.text);
    this.waiting.delete(key); this.used = Date.now();
    m.ev === "failed" || m.ev === "error" ? w.reject(new Error(m.message)) : w.resolve(m);
  }
  private ask(message: Record<string, unknown>, key?: string, ms?: number, on?: (p: any) => void, group = "", bytes?: Uint8Array): Promise<any> {
    const n = key ?? String(this.next++);
    return new Promise((resolve, reject) => {
      const t = ms ? setTimeout(() => { this.waiting.delete(n); reject(new Error("it does not answer")); }, ms) : undefined, end = <T>(f: (v: T) => void) => (v: T) => { clearTimeout(t); f(v); };
      this.waiting.set(n, { group, resolve: end(resolve), reject: end(reject), on });
      this.send(key ? message : { ...message, n }, bytes);
    });
  }
  private send(message: object, bytes?: Uint8Array) {
    const id = this.id;
    if (id) detached(() => void this.ctx.call("pkm.process", "write", { process: id, base64: encode(message, bytes).toString("base64") }).catch(() => this.gone(id)));
    else this.gone(null);
  }
  private gone(id: string | null) {
    if (id !== this.id) return;
    const wanted = this.state === "off", why = this.last.trim().split("\n").pop() || "it ended";
    running.delete(this);
    // One that was only asked for the cards has not worked.
    if (this.card) echoes = Math.max(echoes, this.used + this.echo);
    this.id = null; this.ready = null; this.state = "off"; this.card = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!wanted) { this.problem = why; this.ctx.log.warn(`${this.name} stopped: ${why}`); }
    for (const w of this.waiting.values()) w.reject(new Error(`${this.name} stopped: ${why}`));
    this.waiting.clear();
  }
  /** While nothing is said: gone after a while, and at once when somebody else works on this card. */
  private watch() {
    this.timer = setInterval(() => void (async () => {
      if (this.waiting.size) return;
      const idle = Date.now() - this.used, card = this.card;
      if (idle >= (this.needed || this.wanted() ? Math.max(TALK_MS, this.times.idle) : this.times.idle)) return void this.stop();
      if (!card?.id || idle < Math.min(3000, this.times.watch)) return;
      const now = (await nvidia(this.ctx))?.find(c => c.id === card.id);
      if (!this.waiting.size && now && ((now.busy ?? 0) >= BUSY || now.freeMb < 300)) { this.ctx.log.info?.(`${this.name} leaves the graphics card to another program`); void this.stop(); }
    })().catch(() => undefined), Math.min(this.times.watch, this.times.idle));
    this.timer.unref?.();
  }

  /**
   * A sentence will come soon: somebody talks in a call, or waits for the answer. A card that has nothing to do for two or
   * three seconds slows down, and its next first sound comes a quarter of a second later. So it gets a tiny task (40 ms) now
   * and then, for at most ten seconds.
   */
  async soon(): Promise<void> {
    this.expected = Date.now() + 10_000;
    await this.start();
    const w = this.what();
    if (this.nudging || !w || !("mostMs" in w.warm)) return;
    const warm = w.warm;
    const nudge = () => {
      if (Date.now() > this.expected || this.state !== "ready") { clearInterval(this.nudging!); this.nudging = null; }
      else if (!this.waiting.size) this.ask({ op: "say", ...warm, mostMs: 1 }, undefined, undefined, undefined, "nudge").catch(() => undefined);
    };
    this.nudging = setInterval(nudge, 1300); this.nudging.unref?.();
    nudge();
  }
  private expected = 0;
  private nudging: NodeJS.Timeout | null = null;
  /** Says it; `on` gets the sound as it is made. */
  async say(what: Speaking, group: string, on: (p: Piece) => void): Promise<Said> { await this.start(); this.expected = 0; this.hush("nudge"); this.used = Date.now(); return this.ask({ op: "say", ...what }, undefined, undefined, on, group); }
  /** The text of one sentence, 16 kHz and 16 bit. `context`: what the model should know. */
  async hear(pcm: Uint8Array, context: string, options: Record<string, string>, ms: number): Promise<{ text: string; language: string; ms: number }> { this.used = Date.now(); return this.ask({ op: "hear", context, options }, undefined, ms, undefined, "", pcm); }
  async write(what: Writing, ms: number): Promise<{ text: string; whole: boolean; ms: number }> { this.used = Date.now(); return this.ask({ op: "write", ...what }, undefined, ms); }
  /** `on` gets the text as it comes. `read`: tokens of the prompt, `kept`: those that were still in memory. */
  async think(what: Thinking, group: string, on: (text: string) => void, ms = 60_000): Promise<{ text: string; whole: boolean; tokens: number; read: number; kept: number; /** ms until it began to write. */ first: number; ms: number }> { this.used = Date.now(); return this.ask({ op: "think", ...what }, undefined, ms, on, group); }
  hush(group: string) { for (const [n, w] of this.waiting) if (w.group === group) this.send({ op: "hush", n }); }
  private kill() { const id = this.id; this.state = "off"; if (id) { detached(() => void this.ctx.call("pkm.process", "kill", { process: id, signal: "KILL" }).catch(() => undefined)); this.gone(id); } }
  /** Resolves when the process is gone: only then are its files free, and the card. */
  async stop(): Promise<void> { const ended = this.ended; this.kill(); await Promise.race([ended, new Promise(r => setTimeout(r, 5000).unref?.())]); }
}
