/**
 * The line to the desktop helper: one JSON message per line. Requests `{id, op, …}` get `{id, ok, result | error}`;
 * events `{event, …}` arrive any time (takeover, the user's work, stop, card clicks, lock). `ProcessLink` runs the real helper through
 * `pkm.process` (privilege `desktop`: the kernel starts exactly the pinned helper outside the sandbox) inside a kernel
 * execution, so it is killed with the task, the plugin or the kernel.
 */
import type { PluginContext, ProcessInfo } from "@pkm/sdk";
import { AsyncResource } from "node:async_hooks";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { exitWords, startWords, stepWords, type ProcessEnd } from "./exit.js";

export type HelperEvent = { event: string; [key: string]: unknown };

export interface HelperLink {
  request<T = any>(op: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  onEvent(listener: (e: HelperEvent) => void): () => void;
  close(): Promise<void>;
  /** End it at once, whatever it is doing. */
  kill(): Promise<void>;
  readonly alive: boolean;
}

/** Feeds bytes, yields complete lines. */
export class Lines {
  private rest = "";
  /** A chunk may end in the middle of a character. */
  private decoder = new StringDecoder("utf8");
  feed(chunk: Uint8Array | string): string[] {
    this.rest += typeof chunk === "string" ? chunk : this.decoder.write(Buffer.from(chunk));
    const lines = this.rest.split("\n");
    this.rest = lines.pop() ?? "";
    return lines.map(l => l.trim()).filter(Boolean);
  }
}

/** Requests and events over any line transport (`write` sends one line). */
export class Wire {
  private next = 1;
  private waiting = new Map<number, { op: string; resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private listeners = new Set<(e: HelperEvent) => void>();
  closed: Error | null = null;
  /** The operation asked last. */
  last: string | null = null;
  /** The oldest operation without an answer. */
  get pending(): string | null { return this.waiting.values().next().value?.op ?? null; }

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
    this.last = op;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`the desktop helper did not answer ${op} within ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      timer.unref?.();
      this.waiting.set(id, { op, resolve, reject, timer });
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

const pause = (ms: number) => new Promise<false>(resolve => { setTimeout(() => resolve(false), ms).unref?.(); });

export class ProcessLink implements HelperLink {
  private wire: Wire;
  private stderr: string[] = [];
  private closing = false;
  /** It may have pressed keys or buttons. */
  private acted = false;
  private ended: Promise<true>;

  private constructor(private readonly ctx: PluginContext, private readonly process: string, private readonly command: string[]) {
    this.wire = new Wire(text => ctx.call("pkm.process", "write", { process, text }, { deadlineMs: 15_000 }).catch(async error => {
      // Writing to a helper that just ended fails first; how it ended says more.
      throw await Promise.race([this.ended, pause(5000)]) ? this.wire.closed : error;
    }));
    this.wire.onEvent(e => {
      if (e.event === "warning" || e.event === "error") ctx.log.warn(`desktop helper: ${String(e.warning ?? e.error)}${e.where ? ` [${String(e.where)}]` : ""}`);
    });
    this.wire.onEvent(e => {
      if ((e.event === "takeover" || e.event === "user" && e.busy) && e.device === false && Number(e.sinceOwnMs) < 100) {
        ctx.log.warn(`desktop helper: paused by ${String(e.reason)} input without a device, ${String(e.sinceOwnMs)} ms after its own input; if this happens at every step, Windows does not mark the agent's own input`);
      }
    });
    this.ended = new Promise(resolve => { this.wire.onEvent(e => { if (e.event === "exit") resolve(true); }); });
  }

  /** `executionId`: the task it belongs to (it ends with it); none for a check. */
  static async start(ctx: PluginContext, program: string, executionId?: string, args: string[] = []): Promise<ProcessLink> {
    const command = [program, ...args];
    const info = await ctx.call<ProcessInfo>("pkm.process", "spawn", { argv: command, stdin: true, ...(executionId ? { executionId } : {}) }).catch(error => {
      const message = startWords((error as Error).message);
      ctx.log.warn(message);
      throw new Error(message);
    });
    const link = new ProcessLink(ctx, info.process, command);
    const ready = new Promise<boolean>(resolve => {
      link.onEvent(e => { if (e.event === "ready") resolve(true); });
      void pause(15_000).then(resolve);
    });
    detached.runInAsyncScope(() => void link.follow());
    await Promise.race([ready, link.ended]);
    if (link.wire.closed) throw link.wire.closed;
    if (!(await ready)) {
      link.closing = true;
      await link.killProcess();
      const message = `the desktop helper started but was not ready within 15 s${link.tail()}`;
      ctx.log.warn(message);
      throw new Error(message);
    }
    return link;
  }

  /** Read one stream to its end: null, or why it could not be read any more. */
  private async read(stream: "stdout" | "stderr"): Promise<string | null> {
    const lines = new Lines();
    let problem = "";
    for (let failures = 0; failures < 3;) {
      try {
        const chunks = this.ctx.callStream<{ eof?: boolean }>("pkm.process", "output", { process: this.process, stream });
        for await (const chunk of chunks) {
          failures = 0;
          for (const line of lines.feed(chunk)) {
            if (stream === "stdout") { this.wire.receive(line); continue; }
            this.stderr.push(line.slice(0, 300));
            if (this.stderr.length > 20) this.stderr.shift();
            this.ctx.log.warn(`desktop helper: ${line.slice(0, 300)}`);
          }
        }
        if ((await chunks.result).eof !== false) return null;
        failures = 0;
      } catch (error) {
        problem = (error as Error).message;
        if (this.wire.closed) break;
        failures++;
        await new Promise(r => setTimeout(r, 200));
      }
    }
    return problem;
  }

  /** Follow the helper to its end, then say how it ended. */
  private async follow() {
    const errors = this.read("stderr");
    const problem = await this.read("stdout");
    // The kernel also reports a failed read as the end of the stream: only the process itself tells whether it exited.
    const exit = await this.ctx.call<ProcessEnd>("pkm.process", "wait", { process: this.process }, { deadlineMs: 3000 }).catch(() => null);
    if (!exit) await this.killProcess();
    await Promise.race([errors, pause(500)]);
    const step = stepWords(this.wire.pending, this.wire.last);
    const message = `${exit ? `the desktop helper exited ${step}: ${exitWords(exit)}`
      : `the desktop helper runs, but its output could not be read ${step}: ${problem ?? "the pipe ended"}; it was stopped`}${this.tail()}`;
    this.wire.close(new Error(message));
    if (this.closing) return;
    this.ctx.log.warn(message);
    if (this.acted) await this.release();
  }

  /** A helper ended from outside cannot let go of what it held down: a fresh one does. */
  private async release() {
    await this.ctx.call("pkm.process", "run", { argv: [...this.command, "--release"], limits: { timeoutMs: 5000 } }, { deadlineMs: 8000 })
      .catch(error => this.ctx.log.warn(`releasing keys and mouse buttons: ${(error as Error).message}`));
  }

  private async killProcess() {
    await this.ctx.call("pkm.process", "kill", { process: this.process, signal: "KILL" }, { deadlineMs: 4000 }).catch(() => undefined);
  }
  async kill() {
    this.closing = true;
    this.wire.close(new Error("the desktop helper was stopped"));
    await this.killProcess();
  }

  /** Its last error lines, as the end of a message. */
  private tail() { return this.stderr.length ? ` — ${this.stderr.slice(-3).join(" | ")}` : ""; }
  get alive() { return !this.wire.closed; }
  request<T = any>(op: string, params?: Record<string, unknown>, timeoutMs?: number) {
    if (op === "act") this.acted = true;
    return this.wire.request<T>(op, params, timeoutMs);
  }
  onEvent(listener: (e: HelperEvent) => void) { return this.wire.onEvent(listener); }

  async close() {
    if (this.wire.closed) return;
    this.closing = true;
    try { await this.wire.request("exit", {}, 3000); } catch { /* exiting */ }
    const exited = await this.ctx.call("pkm.process", "wait", { process: this.process }, { deadlineMs: 4000 }).then(() => true, () => false);
    if (!exited) await this.killProcess();
    this.wire.close(new Error("closed"));
  }
}
