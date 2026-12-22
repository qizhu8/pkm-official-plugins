/**
 * The line to the desktop helper: one JSON message per line. Requests `{id, op, …}` get `{id, ok, result | error}`;
 * events `{event, …}` arrive any time (takeover, stop, card clicks, lock). `ProcessLink` runs the real helper through
 * `pkm.process` (privilege `desktop`: the kernel starts exactly the pinned helper outside the sandbox) inside a kernel
 * execution, so it is killed with the task, the plugin or the kernel.
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import path from "node:path";

export type HelperEvent = { event: string; [key: string]: unknown };

export interface HelperLink {
  request<T = any>(op: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  onEvent(listener: (e: HelperEvent) => void): () => void;
  close(): Promise<void>;
  readonly alive: boolean;
}

/** Feeds bytes, yields complete lines. */
export class Lines {
  private rest = "";
  feed(chunk: Uint8Array | string): string[] {
    this.rest += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    const lines = this.rest.split("\n");
    this.rest = lines.pop() ?? "";
    return lines.map(l => l.trim()).filter(Boolean);
  }
}

/** Requests and events over any line transport (`write` sends one line). */
export class Wire {
  private next = 1;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private listeners = new Set<(e: HelperEvent) => void>();
  closed: Error | null = null;

  constructor(private readonly write: (line: string) => Promise<unknown>) {}

  receive(line: string) {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg && typeof msg.event === "string") {
      for (const l of [...this.listeners]) { try { l(msg); } catch { /* a listener's problem */ } }
      return;
    }
    const pending = typeof msg?.id === "number" ? this.waiting.get(msg.id) : undefined;
    if (!pending) return;
    this.waiting.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.ok) pending.resolve(msg.result);
    else pending.reject(new Error(String(msg.error ?? "the desktop helper refused")));
  }

  request<T>(op: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    if (this.closed) return Promise.reject(this.closed);
    if ("id" in params || "op" in params) return Promise.reject(new Error(`helper request ${op}: "id" and "op" name the request; use other parameter names`));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`the desktop helper did not answer ${op} within ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      timer.unref?.();
      this.waiting.set(id, { resolve, reject, timer });
      this.write(JSON.stringify({ ...params, id, op }) + "\n").catch(error => {
        this.waiting.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  onEvent(listener: (e: HelperEvent) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  close(error: Error) {
    if (this.closed) return;
    this.closed = error;
    for (const [, p] of this.waiting) { clearTimeout(p.timer); p.reject(error); }
    this.waiting.clear();
    for (const l of [...this.listeners]) { try { l({ event: "exit", reason: error.message }); } catch { /* ignore */ } }
  }
}

/** Created outside any request: the output pump must not inherit (and die with) the deadline of the starting call. */
const detached = new AsyncResource("pkm.desktop.pump");

/** This machine's helper (`desktop.helpers` of the manifest), or null when there is none for this platform. */
export function helperPath(ctx: PluginContext): string | null {
  const rel = (ctx.manifest as { desktop?: { helpers?: Record<string, string> } }).desktop?.helpers?.[`${process.platform}-${process.arch}`];
  return rel ? path.join(ctx.pluginDir, rel) : null;
}

export class ProcessLink implements HelperLink {
  private wire: Wire;
  private stderr: string[] = [];

  private constructor(private readonly ctx: PluginContext, private readonly process: string) {
    this.wire = new Wire(text => ctx.call("pkm.process", "write", { process, text }, { deadlineMs: 15_000 }));
  }

  static async start(ctx: PluginContext, program: string, executionId: string, args: string[] = []): Promise<ProcessLink> {
    const info = await ctx.call<ProcessInfo>("pkm.process", "spawn", { argv: [program, ...args], stdin: true, executionId });
    const link = new ProcessLink(ctx, info.process);
    const ready = new Promise<void>((resolve, reject) => {
      const off = link.onEvent(e => {
        if (e.event === "ready") { off(); resolve(); }
        if (e.event === "exit") { off(); reject(new Error(`the desktop helper exited: ${e.reason}${link.tail() ? ` (${link.tail()})` : ""}`)); }
      });
      setTimeout(() => { off(); reject(new Error("the desktop helper did not start within 15 s")); }, 15_000).unref?.();
    });
    detached.runInAsyncScope(() => link.pump());
    await ready;
    return link;
  }

  private pump() {
    const read = (stream: "stdout" | "stderr") => (async () => {
      const lines = new Lines();
      for (let failures = 0; failures < 3;) {
        try {
          const chunks = this.ctx.callStream<{ eof?: boolean }>("pkm.process", "output", { process: this.process, stream });
          for await (const chunk of chunks) {
            failures = 0;
            for (const line of lines.feed(chunk)) {
              if (stream === "stdout") this.wire.receive(line);
              else { this.stderr.push(line.slice(0, 300)); if (this.stderr.length > 20) this.stderr.shift(); }
            }
          }
          if ((await chunks.result).eof !== false) return;
          failures = 0;
        } catch {
          if (this.wire.closed) return;
          failures++;
          await new Promise(r => setTimeout(r, 200));
        }
      }
    })();
    void read("stderr");
    void read("stdout").then(() => this.wire.close(new Error("the desktop helper exited")));
  }

  tail() { return this.stderr.slice(-3).join(" | "); }
  get alive() { return !this.wire.closed; }
  request<T = any>(op: string, params?: Record<string, unknown>, timeoutMs?: number) { return this.wire.request<T>(op, params, timeoutMs); }
  onEvent(listener: (e: HelperEvent) => void) { return this.wire.onEvent(listener); }

  async close() {
    if (this.wire.closed) return;
    try { await this.wire.request("exit", {}, 3000); } catch { /* exiting */ }
    const exited = await this.ctx.call("pkm.process", "wait", { process: this.process }, { deadlineMs: 4000 }).then(() => true, () => false);
    if (!exited) { try { await this.ctx.call("pkm.process", "kill", { process: this.process, signal: "KILL" }, { deadlineMs: 4000 }); } catch { /* gone */ } }
    this.wire.close(new Error("closed"));
  }
}
