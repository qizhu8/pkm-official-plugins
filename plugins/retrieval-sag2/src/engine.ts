/**
 * Engines answer `build` / `search` for one index generation:
 *   PythonEngine  upstream SAG2 in a long-lived Python helper (python/sidecar.py + python/pkm_sag2.py), started through
 *                 the kernel's `pkm.process` (sandboxed), offline, JSON lines
 *   TestEngine    `pkm-test-lexical`: an in-process word-overlap stand-in with the same replies, for tests and demos
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import ADAPTER from "../python/pkm_sag2.py";
import SIDECAR from "../python/sidecar.py";

export interface SearchReply {
  documents: Array<{ doc_id: string; score: number; sections: string[] }>;
  sections: Array<{ doc_id: string; section_id: string | null; score: number; hop: number }>;
  elapsed_ms: number; judgments: number; state_cuts?: number;
}
export interface BuildReply { documents: number; chunks: number; seconds: number }
export interface SearchOptions { seeds?: string[]; max_hops?: number; candidate_k?: number }

export interface Engine {
  readonly versions: Record<string, string>;
  readonly device: { kind: string; name?: string | null };
  build(documentsFile: string, generation: number): Promise<BuildReply>;
  open(documentsFile: string, generation: number): Promise<BuildReply>;
  search(query: string, options: SearchOptions): Promise<SearchReply>;
  close(): Promise<void>;
  readonly running: boolean;
}

const root = new AsyncResource("pkm.retrieval-sag2.background");
/** Work that must not inherit a request's deadline (index builds, the helper's output pumps). */
export const detached = <T>(work: () => T): T => root.runInAsyncScope(work);

export interface PythonOptions { python: string; upstream: string; model: string; device: "cpu" | "gpu"; dataDir: string; startMs?: number }

export class PythonEngine implements Engine {
  versions: Record<string, string> = {};
  device: { kind: string; name?: string | null } = { kind: "cpu" };
  private child: ProcessInfo | null = null;
  private lines: string[] = [];
  private waiters: Array<(line: string | null) => void> = [];
  private ended = false;
  private stderr = "";
  private next = 1;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private context: PluginContext, private options: PythonOptions) {}

  static async start(context: PluginContext, options: PythonOptions): Promise<PythonEngine> {
    const e = new PythonEngine(context, options);
    await e.boot();
    return e;
  }

  private async boot() {
    const helper = path.join(this.options.dataDir, "helper");
    fs.mkdirSync(helper, { recursive: true });
    fs.writeFileSync(path.join(helper, "pkm_sag2.py"), ADAPTER);
    fs.writeFileSync(path.join(helper, "sidecar.py"), SIDECAR);
    this.child = await this.context.call<ProcessInfo>("pkm.process", "spawn", {
      stdin: true,
      argv: [this.options.python, "-B", path.join(helper, "sidecar.py"), "--upstream", this.options.upstream, "--model", this.options.model,
        "--device", this.options.device === "gpu" ? "cuda" : "cpu", "--index-dir", path.join(this.options.dataDir, "index")],
      env: { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", PYTHONNOUSERSITE: "1", TOKENIZERS_PARALLELISM: "false", PYTHONUNBUFFERED: "1",
        ...(this.options.device === "gpu" ? {} : { CUDA_VISIBLE_DEVICES: "" }) },
    });
    detached(() => { void this.pump("stdout"); void this.pump("stderr"); });
    const first = await this.line(this.options.startMs ?? 300_000);
    let hello: any;
    try { hello = JSON.parse(first ?? ""); } catch { hello = null; }
    if (!hello?.ready) {
      await this.close();
      throw new Error(hello?.error ? `SAG2 did not start: ${hello.error}` : `The Python helper stopped: ${this.stderr.trim().split("\n").slice(-3).join(" ") || "no output"}`);
    }
    this.versions = hello.versions ?? {};
    this.device = hello.device ?? { kind: "cpu" };
  }

  private async pump(stream: "stdout" | "stderr") {
    let buffer = "";
    try {
      for (;;) {
        const s = this.context.callStream<any>("pkm.process", "output", { process: this.child!.process, stream }, { deadlineMs: 60_000 });
        for await (const chunk of s) {
          if (stream === "stderr") { this.stderr = (this.stderr + Buffer.from(chunk).toString("utf8")).slice(-8_192); continue; }
          buffer += Buffer.from(chunk).toString("utf8");
          let at: number;
          while ((at = buffer.indexOf("\n")) >= 0) { this.push(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
        }
        const result: any = await s.result.catch(() => ({ eof: true }));
        if (result?.eof !== false || !this.child) break;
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

  private request<T>(body: Record<string, unknown>, ms: number): Promise<T> {
    const work = async () => {
      if (!this.child || this.ended) throw new Error("The SAG2 helper is not running");
      const id = this.next++;
      await this.context.call("pkm.process", "write", { process: this.child.process, text: JSON.stringify({ id, ...body }) + "\n" });
      const line = await this.line(ms);
      if (line === null) throw new Error(`The SAG2 helper stopped or did not answer: ${this.stderr.trim().split("\n").slice(-2).join(" ")}`);
      const reply = JSON.parse(line);
      if (reply.id !== id) throw new Error("The SAG2 helper answered out of order");
      if (!reply.ok) throw new Error(String(reply.error ?? "SAG2 failed"));
      return reply as T;
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  build(documentsFile: string, generation: number) { return this.request<BuildReply>({ op: "build", documents_file: documentsFile, generation }, 3_600_000); }
  open(documentsFile: string, generation: number) { return this.request<BuildReply>({ op: "open", documents_file: documentsFile, generation }, 3_600_000); }
  search(query: string, options: SearchOptions) { return this.request<SearchReply>({ op: "search", query, ...options }, 300_000); }
  get running() { return !!this.child && !this.ended; }

  async close() {
    const child = this.child;
    this.child = null;
    if (child) await this.context.call("pkm.process", "kill", { process: child.process, signal: "KILL" }).catch(() => undefined);
  }
}

/** `pkm-test-lexical`: word overlap over the same L2 sections; seeds come first (stage); no model, no Python. */
export class TestEngine implements Engine {
  readonly versions = { engine: "pkm-test-lexical/1" };
  readonly device = { kind: "cpu" };
  readonly running = true;
  private units: Array<{ doc: string; section: string; words: Set<string> }> = [];
  private load(file: string) {
    const docs = JSON.parse(fs.readFileSync(file, "utf8")) as any[];
    this.units = docs.flatMap(d => (d.sections?.length ? d.sections : [{ id: `${d.skill_id}#0-${d.body.length}`, start: 0, end: d.body.length }])
      .map((s: any) => ({ doc: d.skill_id, section: s.id, words: words(`${d.title}\n${d.body.slice(s.start, s.end)}`) })));
    return { documents: docs.length, chunks: this.units.length, seconds: 0 };
  }
  async build(file: string) { return this.load(file); }
  async open(file: string) { return this.load(file); }
  async search(query: string, options: SearchOptions): Promise<SearchReply> {
    const q = words(query), seeds = new Set(options.seeds ?? []);
    const scored = this.units.map(u => ({ u, score: q.size ? [...q].filter(w => u.words.has(w)).length / q.size : 0 }))
      .filter(x => x.score > 0 || seeds.has(x.u.doc)).sort((a, b) => b.score - a.score || a.u.section.localeCompare(b.u.section));
    const sections = scored.slice(0, 100).map(x => ({ doc_id: x.u.doc, section_id: x.u.section, score: x.score, hop: seeds.has(x.u.doc) ? 1 : 0 }));
    const documents: SearchReply["documents"] = [];
    for (const s of sections) {
      const d = documents.find(x => x.doc_id === s.doc_id);
      if (d) d.sections.push(s.section_id); else documents.push({ doc_id: s.doc_id, score: s.score, sections: [s.section_id] });
    }
    return { documents, sections, elapsed_ms: 0, judgments: sections.length };
  }
  async close() { /* nothing */ }
}

const words = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length > 1));
