/** The plugin's side of an engine process (one for the voice, one for listening): starts it when needed, stops it when idle. */
import type { ChildProcess } from "node:child_process";
import { AsyncResource } from "node:async_hooks";
import { spawnProcess } from "@pkm/sdk/process";
import os from "node:os";
import { Decoder, encode } from "./frames.js";
import type { Paths } from "./main.js";
import type { Heard, Read } from "./listen.js";
import type { Speaker } from "../speakers.js";

export interface Sound { pcm: Buffer; rate: number; ms: number; madeMs: number }
export type EarEvent = { ev: "start" } | /** The process ended, or his other computer, which alone listens, is `away`: no more from this one. */ { ev: "gone"; away?: string } | /** All that was said before `flush` has its text. */ { ev: "flushed" } | { ev: "partial"; text: string } | ({ ev: "final" } & Heard);
export interface Ear { push(pcm16: Uint8Array): void; mode(mode: "free" | "hold"): void; hold(down: boolean): void; /** PKM's own voice is playing. */ speaking(on: boolean): void; drop(): void; /** The end, without waiting for a pause: answered by `flushed`. */ flush(): void; /** What to expect from now on; "auto": the model finds out. For all ears of this model. */ language(lang: string): void; close(): void }
/** The models take about two seconds to load: worth keeping for the next sentence. */
const IDLE_MS = 15_000;
const outside = new AsyncResource("pkm.voice.engine");
/** Reads a sentence again, better; null: it cannot now. `live`: set when nobody here has read it before; true while he still speaks. */
export type Second = (pcm: Buffer, first: Read, live?: boolean) => Promise<Read | null>;
export const threadsHere = (cores = os.availableParallelism?.() ?? os.cpus().length) => Math.min(4, Math.max(2, Math.floor(cores / 2)));

export class Engine {
  state: "off" | "starting" | "ready" | "failed" = "off";
  problem: string | null = null;
  readyMs = 0;
  /** Somebody is in a call: it stays although nothing is said for a while. */
  wanted: () => boolean = () => false;
  /** It has no recognizer: each sentence is read by the `second` of its microphone. */
  readonly alone: boolean;
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private next = 1;
  private readonly waiting = new Map<string, { resolve(v: any): void; reject(e: Error): void; on?(sound: Sound): void }>();
  private readonly ears = new Map<string, (event: EarEvent) => void>();
  private readonly seconds = new Map<string, Second>();
  private idle: NodeJS.Timeout | null = null;
  private last = "";
  constructor(private readonly script: string, private readonly paths: () => Paths | null, private readonly log: (line: string) => void = () => undefined, private readonly threads = threadsHere(), alone = false) { this.alone = alone; }

  get pid() { return this.child?.pid; }
  start(): Promise<void> {
    this.touch();
    return this.ready ??= outside.runInAsyncScope(() => this.boot());
  }
  private async boot(): Promise<void> {
    const paths = this.paths();
    if (!paths) { this.ready = null; throw Object.assign(new Error("This is not set up yet. Open Settings › Voice."), { reason: "needs-setup" }); }
    this.state = "starting"; this.problem = null; this.last = "";
    const child = this.child = spawnProcess(process.execPath, ["--max-old-space-size=384", this.script], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } });
    const input = new Decoder((m, bytes) => this.message(m, bytes));
    child.stderr!.on("data", (d: Buffer) => { this.last = (this.last + d.toString()).slice(-600); });
    child.stdin!.on("error", () => undefined);
    await new Promise<void>((resolve, reject) => {
      this.waiting.set("ready", { resolve, reject });
      child.stdout!.on("data", (d: Buffer) => { try { input.push(d); } catch (error) { this.gone(child, (error as Error).message); child.kill(); } });
      child.on("error", error => this.gone(child, error.message));
      child.on("exit", (code, signal) => this.gone(child, `it ended (${signal ?? code})${this.last.trim() ? `: ${this.last.trim().split("\n").pop()}` : ""}`));
      this.send({ op: "init", paths, threads: this.threads });
    });
    this.state = "ready";
    this.touch();
  }
  private gone(child: ChildProcess, why: string) {
    if (this.child !== child) return;
    const wanted = this.state === "off";
    this.child = null; this.ready = null;
    if (!wanted) { this.state = "failed"; this.problem = why; this.log(`the voice engine stopped: ${why}`); }
    const error = new Error(`The voice stopped: ${why}`);
    for (const w of this.waiting.values()) w.reject(error);
    this.waiting.clear();
    const ears = [...this.ears.values()];
    this.ears.clear(); this.seconds.clear();
    if (!wanted) for (const ear of ears) ear({ ev: "gone" });
  }
  private message(m: any, bytes: Buffer) {
    if (m.ev === "second") {
      const back = (read: Read | null) => this.send({ op: "second", second: m.second, read });
      return void (this.seconds.get(m.id)?.(Buffer.from(bytes), m.first, m.live) ?? Promise.resolve(null)).then(back, () => back(null));
    }
    if (m.id !== undefined) return void this.ears.get(m.id)?.(m);
    const w = this.waiting.get(m.ev === "ready" || m.ev === "failed" ? "ready" : m.n);
    if (!w) return;
    if (m.ev === "sound") return w.on?.({ pcm: Buffer.from(bytes), rate: m.rate, ms: m.ms, madeMs: m.madeMs });
    this.waiting.delete(m.ev === "ready" || m.ev === "failed" ? "ready" : m.n);
    if (m.ev === "ready") this.readyMs = m.ms;
    m.ev === "failed" || m.ev === "error" ? w.reject(new Error(m.message)) : w.resolve(m);
    this.touch();
  }
  private send(message: object, bytes?: Uint8Array) { this.child?.stdin?.write(encode(message, bytes)); }
  private ask(message: Record<string, unknown>, bytes?: Uint8Array, on?: (sound: Sound) => void): Promise<any> {
    const n = String(this.next++);
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(new Error("The voice stopped."));
      this.waiting.set(n, { resolve, reject, on });
      this.send({ ...message, n }, bytes);
    });
  }
  /** Used now: stop only after a while without use, and never during a call. */
  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (this.ears.size || this.waiting.size || this.wanted()) return this.touch(); this.stop(); }, IDLE_MS);
    this.idle.unref?.();
  }

  listen(on: (event: EarEvent) => void, mode: "free" | "hold", options?: object, second?: Second): Ear {
    const id = `ear-${this.next++}`;
    this.ears.set(id, on);
    if (second) this.seconds.set(id, second);
    this.send({ op: "open", id, mode, turn: options, second: !!second && !this.alone });
    return {
      push: pcm => this.send({ op: "sound", id }, pcm), mode: m => this.send({ op: "mode", id, mode: m }), hold: down => this.send({ op: "hold", id, down }),
      speaking: s => this.send({ op: "speaking", id, on: s }), drop: () => this.send({ op: "drop", id }), flush: () => this.send({ op: "flush", id }), language: lang => this.send({ op: "language", id, lang }), close: () => { this.ears.delete(id); this.seconds.delete(id); this.send({ op: "close", id }); this.touch(); },
    };
  }
  async say(text: string, options: { group?: string; speed?: number; lang?: string; who?: Speaker; on(sound: Sound): void }) { await this.start(); return this.ask({ op: "say", text, group: options.group, speed: options.speed, lang: options.lang, who: options.who }, undefined, options.on); }
  hush(group: string) { this.send({ op: "hush", group }); }
  async read(pcm16: Uint8Array, second?: Second) {
    await this.start();
    const n = String(this.next), over = () => this.seconds.delete(n);
    if (second && this.alone) this.seconds.set(n, second);
    return this.ask({ op: "read" }, pcm16).finally(over);
  }
  /** The same sound, read with names in mind (`core/named.ts`); "" when the model cannot. Without sound it only gets ready. */
  async readWith(pcm16: Uint8Array, names: readonly string[]): Promise<string> { await this.start(); return (await this.ask({ op: "names", names }, pcm16)).text; }
  async memory(): Promise<number> { return (await this.ask({ op: "memory" })).rss; }
  /** Resolves when the process is gone: only then are its files free. */
  stop(): Promise<void> {
    if (this.idle) clearTimeout(this.idle);
    const child = this.child;
    if (!child) return Promise.resolve();
    this.state = "off";
    child.stdin?.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    timer.unref?.();
    const over = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>(resolve => child.once("exit", () => { clearTimeout(timer); resolve(); }));
    this.gone(child, "stopped");
    return over;
  }
}
