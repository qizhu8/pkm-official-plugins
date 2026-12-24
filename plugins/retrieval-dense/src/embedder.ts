/**
 * Embedders: a model turns texts into L2-normalized vectors. `pkm-hash` (the tiny deterministic test model) runs in
 * process; `sentence-transformers` models (multilingual-e5-small / -base) run in a long-lived Python helper started
 * through the kernel's `pkm.process`, offline (never downloads), speaking JSON lines.
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import type { Device } from "./pace.js";
import { AsyncResource } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
// Inlined by esbuild (--loader:.py=text).
import HELPER from "../python/embed.py";

export interface Embedder {
  readonly dimensions: number;
  readonly versions: Record<string, string>;
  /** Where it runs: the CPU with n threads, or a GPU (and why not, when a GPU was asked for and is not usable). */
  readonly device: Device;
  readonly gpuProblem?: string | null;
  embed(texts: string[], prompt: string): Promise<Float32Array[]>;
  close(): Promise<void>;
}

/** Created at load time, outside every handler: work run in it does not inherit a handler's deadline or cancellation. */
const root = new AsyncResource("pkm.retrieval-dense.background");
export const detached = <T>(work: () => T): T => root.runInAsyncScope(work);

export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from(text, "utf8")) { h ^= byte; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** Format `pkm-hash`: feature hashing of words (after an optional synonym table), the same as the Python helper's. */
export class HashEmbedder implements Embedder {
  readonly versions = { engine: "pkm-hash/1" };
  readonly device: Device = { kind: "cpu", threads: 1, inProcess: true };
  private synonyms = new Map<string, string>();
  constructor(readonly dimensions: number, synonyms: Record<string, string[]> = {}) {
    for (const [concept, words] of Object.entries(synonyms)) for (const w of words) this.synonyms.set(w.toLowerCase(), concept);
  }
  static load(dir: string): HashEmbedder {
    const config = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    const file = path.join(dir, "synonyms.json");
    return new HashEmbedder(Number(config.dimensions), fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
  }
  vector(text: string): Float32Array {
    const v = new Float32Array(this.dimensions);
    for (const raw of text.toLowerCase().match(/[\p{L}\p{N}\p{M}_]+/gu) ?? []) {
      const h = fnv1a32(this.synonyms.get(raw) ?? raw);
      v[h % this.dimensions] += (h >>> 16) & 1 ? -1 : 1;
    }
    return normalize(v);
  }
  async embed(texts: string[], prompt: string) { return texts.map(t => this.vector(prompt + t)); }
  async close() { /* nothing to stop */ }
}

export function normalize(v: Float32Array): Float32Array {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  if (n > 0) for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export interface PythonOptions {
  python: string; modelDir: string; format: string; threads: number;
  /** `gpu`: CUDA / ROCm / Apple MPS when the helper finds one (else the CPU, saying why); `cpu` (default). */
  device?: "cpu" | "gpu";
  startMs?: number; requestMs?: number;
}

/** One Python helper process; requests are answered in order (one at a time). */
export class PythonEmbedder implements Embedder {
  dimensions = 0;
  versions: Record<string, string> = {};
  device: Device = { kind: "cpu", threads: 1 };
  gpuProblem: string | null = null;
  private child: ProcessInfo | null = null;
  private lines: string[] = [];
  private waiters: Array<(line: string | null) => void> = [];
  private ended = false;
  private stderr = "";
  private next = 1;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private context: PluginContext, private options: PythonOptions) {}

  static async start(context: PluginContext, options: PythonOptions): Promise<PythonEmbedder> {
    const e = new PythonEmbedder(context, options);
    await e.boot();
    return e;
  }

  private async boot() {
    const { python, modelDir, format, threads } = this.options;
    const device = this.options.device ?? "cpu";
    this.child = await this.context.call<ProcessInfo>("pkm.process", "spawn", {
      stdin: true,
      argv: [python, "-I", "-B", "-c", HELPER, "--model", modelDir, "--format", format, "--threads", String(threads), "--device", device],
      env: { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", PYTHONNOUSERSITE: "1", TOKENIZERS_PARALLELISM: "false",
        OMP_NUM_THREADS: String(threads || 2), MKL_NUM_THREADS: String(threads || 2), PYTHONUNBUFFERED: "1" },
    });
    detached(() => { void this.pump("stdout"); void this.pump("stderr"); });
    const first = await this.line(this.options.startMs ?? 180_000);
    let hello: any;
    try { hello = JSON.parse(first ?? ""); } catch { hello = null; }
    if (!hello?.ready) {
      await this.close();
      throw new Error(hello?.error ? `The model did not load: ${hello.error}` : `The Python helper stopped: ${this.stderr.trim().split("\n").slice(-3).join(" ") || "no output"}`);
    }
    this.dimensions = Number(hello.dimensions);
    this.versions = hello.versions ?? {};
    const d = hello.device ?? {};
    this.device = { kind: ["cuda", "rocm", "mps"].includes(d.kind) ? d.kind : "cpu", name: d.name ?? null, index: Number.isInteger(d.index) ? d.index : null,
      threads: Number.isInteger(d.threads) ? d.threads : threads, fp16: d.fp16 === true };
    this.gpuProblem = typeof hello.gpuProblem === "string" ? hello.gpuProblem : null;
  }

  /** Read a stream of the child for as long as it lives (each `output` call ends before its deadline; call again). */
  private async pump(stream: "stdout" | "stderr") {
    let buffer = "";
    try {
      for (;;) {
        let eof = false;
        const s = this.context.callStream<any>("pkm.process", "output", { process: this.child!.process, stream }, { deadlineMs: 60_000 });
        for await (const chunk of s) {
          if (stream === "stderr") { this.stderr = (this.stderr + Buffer.from(chunk).toString("utf8")).slice(-8_192); continue; }
          buffer += Buffer.from(chunk).toString("utf8");
          let at: number;
          while ((at = buffer.indexOf("\n")) >= 0) { this.push(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
        }
        const result: any = await s.result.catch(() => ({ eof: true }));
        eof = result?.eof !== false;
        if (eof || !this.child) break;
      }
    } catch { /* the child is gone */ }
    if (stream === "stdout") { this.ended = true; for (const w of this.waiters.splice(0)) w(null); }
  }

  private push(line: string) {
    const w = this.waiters.shift();
    if (w) w(line); else this.lines.push(line);
  }

  private line(ms: number): Promise<string | null> {
    if (this.lines.length) return Promise.resolve(this.lines.shift()!);
    if (this.ended) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.waiters = this.waiters.filter(w => w !== done); resolve(null); }, ms);
      const done = (line: string | null) => { clearTimeout(timer); resolve(line); };
      this.waiters.push(done);
    });
  }

  embed(texts: string[], prompt: string): Promise<Float32Array[]> {
    const work = async () => {
      if (!this.child || this.ended) throw new Error("The embedding helper is not running");
      const id = this.next++;
      await this.context.call("pkm.process", "write", { process: this.child.process, text: JSON.stringify({ id, prompt, texts }) + "\n" });
      const line = await this.line(this.options.requestMs ?? 300_000);
      if (line === null) throw new Error(`The embedding helper stopped or did not answer: ${this.stderr.trim().split("\n").slice(-2).join(" ")}`);
      const reply = JSON.parse(line);
      if (reply.id !== id) throw new Error("The embedding helper answered out of order");
      if (reply.error) throw new Error(`Embedding failed: ${reply.error}`);
      const bytes = Buffer.from(reply.b64, "base64");
      const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      if (all.length !== texts.length * this.dimensions) throw new Error("The embedding helper returned the wrong number of values");
      return texts.map((_, i) => all.slice(i * this.dimensions, (i + 1) * this.dimensions));
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  get running() { return !!this.child && !this.ended; }

  async close() {
    const child = this.child;
    this.child = null;
    if (child) await this.context.call("pkm.process", "kill", { process: child.process, signal: "KILL" }).catch(() => undefined);
  }
}
