/**
 * The Python side: `python/pkm_graphrag.py` (inlined at build time) run through the kernel's `pkm.process` in this
 * plugin's sandbox. `build` is one process per index build (Pause = kill; Resume = start it again: upstream's LLM cache
 * makes it continue where it stopped); `serve` is one long-lived process answering searches and graph browsing.
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
// Inlined by esbuild (--loader:.py=text).
import ADAPTER from "../python/pkm_graphrag.py";

const root = new AsyncResource("pkm.retrieval-graphrag.background");
/** Work that must not inherit a handler's deadline or cancellation (builds outlive every call). */
export const detached = <T>(work: () => T): T => root.runInAsyncScope(work);

export interface AdapterOptions {
  python: string;
  work: string;
  config: object;
  /** Tests: the deterministic stand-in instead of upstream (PKM_GRAPHRAG_FAKE=1). */
  fake?: boolean;
  /** Reach the model server through the kernel's egress proxy (the user allowed its address). */
  egress?: boolean;
  env?: Record<string, string>;
}

const baseEnv = (o: AdapterOptions) => ({ PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1", HF_HUB_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false",
  ...(o.fake ? { PKM_GRAPHRAG_FAKE: "1" } : {}), ...(o.env ?? {}) });

/** Lines of one stream of a child, for as long as it lives (each `output` call ends before its deadline; call again). */
async function pump(context: PluginContext, child: ProcessInfo, stream: "stdout" | "stderr", onLine: (line: string) => void): Promise<void> {
  let buffer = "";
  try {
    for (;;) {
      const s = context.callStream<any>("pkm.process", "output", { process: child.process, stream }, { deadlineMs: 60_000 });
      for await (const chunk of s) {
        buffer += Buffer.from(chunk).toString("utf8");
        let at: number;
        while ((at = buffer.indexOf("\n")) >= 0) { onLine(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
      }
      const result: any = await s.result.catch(() => ({ eof: true }));
      if (result?.eof !== false) break;
    }
  } catch { /* the child is gone */ }
  if (buffer) onLine(buffer);
}

export interface BuildEvent { event: "start" | "workflow" | "progress" | "done" | "error"; [k: string]: any }

/** Upstream's offline resources (the tokenizer table) into `<work>/resources`, through the egress proxy. */
export async function provision(context: PluginContext, o: AdapterOptions): Promise<void> {
  const r = await context.call<any>("pkm.process", "run", { argv: [o.python, "-I", "-B", "-c", ADAPTER, "provision", "--work", o.work], env: { ...baseEnv(o), HF_HUB_OFFLINE: "1" },
    egress: true, limits: { timeoutMs: 120_000 } }, { deadlineMs: 125_000 });
  const line = String(r.stdout ?? "").trim().split("\n").pop() ?? "";
  let out: any = null;
  try { out = JSON.parse(line); } catch { /* reported below */ }
  if (r.exitCode !== 0 || !out?.provisioned) throw new Error(out?.error ?? `the download failed: ${String(r.stderr ?? "").trim().split("\n").pop() ?? r.exitCode}`);
}

/** One index build: events as they come, `done` when the process ended (stats or the error). */
export class BuildProcess {
  private child: ProcessInfo | null = null;
  private stderr = "";
  stats: any = null;
  error: string | null = null;
  killed = false;
  done: Promise<void> = Promise.resolve();

  private constructor(private context: PluginContext) {}

  static async start(context: PluginContext, o: AdapterOptions & { generation: number; method: string }, onEvent: (e: BuildEvent) => void): Promise<BuildProcess> {
    const b = new BuildProcess(context);
    b.child = await context.call<ProcessInfo>("pkm.process", "spawn", {
      argv: [o.python, "-I", "-B", "-c", ADAPTER, "build", "--work", o.work, "--generation", String(o.generation), "--method", o.method, "--config", JSON.stringify(o.config)],
      env: baseEnv(o), ...(o.egress ? { egress: true } : {}),
    });
    const child = b.child;
    b.done = detached(async () => {
      await Promise.all([
        pump(context, child, "stdout", line => {
          let e: BuildEvent | null = null;
          try { e = JSON.parse(line); } catch { return; }
          if (!e || typeof e.event !== "string") return;
          if (e.event === "done") b.stats = e.stats ?? {};
          if (e.event === "error") b.error = String(e.error ?? "the build failed");
          onEvent(e);
        }),
        pump(context, child, "stderr", line => { b.stderr = (b.stderr + line + "\n").slice(-8_192); }),
      ]);
      const exit: any = await context.call("pkm.process", "wait", { process: child.process }, { deadlineMs: 30_000 }).catch(() => null);
      if (!b.stats && !b.error && !b.killed)
        b.error = `the GraphRAG build stopped (exit ${exit?.exitCode ?? exit?.signal ?? "?"}): ${b.stderr.trim().split("\n").slice(-3).join(" ") || "no output"}`;
    });
    return b;
  }

  async kill() {
    this.killed = true;
    if (this.child) await this.context.call("pkm.process", "kill", { process: this.child.process, signal: "KILL" }).catch(() => undefined);
  }
  get tail() { return this.stderr.trim().split("\n").slice(-5).join("\n"); }
  get process() { return this.child; }
}

/** The long-lived query process: requests answered in order. */
export class Server {
  generation: number | null = null;
  versions: Record<string, string> = {};
  private child: ProcessInfo | null = null;
  private lines: string[] = [];
  private waiters: Array<(line: string | null) => void> = [];
  private ended = false;
  private stderr = "";
  private next = 1;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private context: PluginContext) {}

  static async start(context: PluginContext, o: AdapterOptions & { generation: number }): Promise<Server> {
    const s = new Server(context);
    s.child = await context.call<ProcessInfo>("pkm.process", "spawn", {
      stdin: true,
      argv: [o.python, "-I", "-B", "-c", ADAPTER, "serve", "--work", o.work, "--generation", String(o.generation), "--config", JSON.stringify(o.config)],
      env: baseEnv(o), ...(o.egress ? { egress: true } : {}),
    });
    const child = s.child;
    detached(() => {
      void pump(context, child, "stdout", line => s.push(line)).then(() => { s.ended = true; for (const w of s.waiters.splice(0)) w(null); });
      void pump(context, child, "stderr", line => { s.stderr = (s.stderr + line + "\n").slice(-8_192); });
    });
    const first = await s.line(300_000);
    let hello: any = null;
    try { hello = JSON.parse(first ?? ""); } catch { /* reported below */ }
    if (!hello?.ready) {
      await s.close();
      throw new Error(hello?.error ? `GraphRAG did not load the graph: ${hello.error}` : `The GraphRAG helper stopped: ${s.stderr.trim().split("\n").slice(-3).join(" ") || "no output"}`);
    }
    s.generation = hello.generation ?? null;
    s.versions = hello.versions ?? {};
    return s;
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

  /** One request; `ms`: how long it may take (global search asks the LLM for every community: minutes). */
  request<T = any>(op: string, params: object, ms = 60_000): Promise<T> {
    const work = async () => {
      if (!this.child || this.ended) throw new Error("The GraphRAG helper is not running");
      const id = this.next++;
      await this.context.call("pkm.process", "write", { process: this.child.process, text: JSON.stringify({ id, op, ...params }) + "\n" });
      const line = await this.line(ms);
      if (line === null) {
        // A late answer would be read as the next request's: stop the helper; the next use starts a fresh one.
        void this.close();
        throw new Error(`GraphRAG did not answer in ${Math.round(ms / 1000)} s${this.stderr ? `: ${this.stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`);
      }
      const reply = JSON.parse(line);
      if (reply.id !== id) throw new Error("The GraphRAG helper answered out of order");
      if (reply.error) throw new Error(reply.error);
      if (reply.generation !== undefined) this.generation = reply.generation;
      return reply as T;
    };
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  get running() { return !!this.child && !this.ended; }

  async close() {
    const child = this.child;
    this.child = null;
    this.ended = true;
    if (child) await this.context.call("pkm.process", "kill", { process: child.process, signal: "KILL" }).catch(() => undefined);
  }
}
