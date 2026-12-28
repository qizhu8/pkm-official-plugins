/** The plugin's side of the engine process: starts it when a call or another plugin needs it, stops it when idle. */
import type { ChildProcess } from "node:child_process";
import { AsyncResource } from "node:async_hooks";
import { spawnProcess } from "@pkm/sdk/process";
import os from "node:os";
import { Decoder, encode } from "./frames.js";
import type { Paths } from "./main.js";

export interface Sound { pcm: Buffer; rate: number; ms: number; madeMs: number }
/** The model takes about two seconds to load: worth keeping for the next sentence, not for the next hour. */
const IDLE_MS = 90_000;
const outside = new AsyncResource("pkm.voice.engine");
export const threadsHere = (cores = os.availableParallelism?.() ?? os.cpus().length) => Math.min(4, Math.max(2, Math.floor(cores / 2)));

export class Engine {
  state: "off" | "starting" | "ready" | "failed" = "off";
  problem: string | null = null;
  readyMs = 0;
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private next = 1;
  private readonly waiting = new Map<string, { resolve(v: any): void; reject(e: Error): void; on?(sound: Sound): void }>();
  private idle: NodeJS.Timeout | null = null;
  private last = "";
  constructor(private readonly script: string, private readonly paths: () => Paths | null, private readonly log: (line: string) => void = () => undefined, private readonly threads = threadsHere()) {}

  start(): Promise<void> {
    this.touch();
    return this.ready ??= outside.runInAsyncScope(() => this.boot());
  }
  private async boot(): Promise<void> {
    const paths = this.paths();
    if (!paths) { this.ready = null; throw Object.assign(new Error("The voice is not set up yet. Open Settings › Voice."), { reason: "needs-setup" }); }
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
  }
  private message(m: any, bytes: Buffer) {
    const w = this.waiting.get(m.ev === "ready" || m.ev === "failed" ? "ready" : m.n);
    if (!w) return;
    if (m.ev === "sound") return w.on?.({ pcm: Buffer.from(bytes), rate: m.rate, ms: m.ms, madeMs: m.madeMs });
    this.waiting.delete(m.ev === "ready" || m.ev === "failed" ? "ready" : m.n);
    if (m.ev === "ready") this.readyMs = m.ms;
    m.ev === "failed" || m.ev === "error" ? w.reject(new Error(m.message)) : w.resolve(m);
    this.touch();
  }
  private send(message: object) { this.child?.stdin?.write(encode(message)); }
  private ask(message: Record<string, unknown>, on?: (sound: Sound) => void): Promise<any> {
    const n = String(this.next++);
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(new Error("The voice stopped."));
      this.waiting.set(n, { resolve, reject, on });
      this.send({ ...message, n });
    });
  }
  /** Used now: stop only after a while without use, never while it speaks. */
  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (this.waiting.size) return this.touch(); this.stop(); }, IDLE_MS);
    this.idle.unref?.();
  }

  /** Speak: `on` gets the sound in parts. `group`: what `hush` stops together. */
  async say(text: string, options: { group?: string; speed?: number; on(sound: Sound): void }) { await this.start(); return this.ask({ op: "say", text, group: options.group, speed: options.speed }, options.on); }
  hush(group: string) { this.send({ op: "hush", group }); }
  async memory(): Promise<number> { return (await this.ask({ op: "memory" })).rss; }
  stop() {
    if (this.idle) clearTimeout(this.idle);
    const child = this.child;
    if (!child) return;
    this.state = "off";
    child.stdin?.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    timer.unref?.();
    child.once("exit", () => clearTimeout(timer));
    this.gone(child, "stopped");
  }
}
