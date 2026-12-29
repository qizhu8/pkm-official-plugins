/** A minimal Chrome DevTools Protocol client over `--remote-debugging-pipe` (NUL-terminated JSON messages). Same as pkm.browser's; copied so this optional plugin stays self-contained. */

import { budget } from "./deadline.js";

export type CdpEvent = { method: string; params: any; sessionId?: string };

/** One write carries at most this many characters (a single longer message goes alone). */
const MAX_WRITE = 256 * 1024;

export class CdpError extends Error {
  constructor(public readonly method: string, message: string) { super(`${method}: ${message}`); }
}

export class Cdp {
  /** The number of the next command. A connection taken over goes on after the last one of the version before. */
  next = 1;
  private pending = new Map<number, { resolve(v: any): void; reject(e: Error): void; method: string; timer?: NodeJS.Timeout }>();
  private buffer: Buffer = Buffer.alloc(0);
  private listeners = new Set<(event: CdpEvent) => void>();
  /** Messages not written yet: everything queued while one write is on its way goes out with the next. */
  private outbox: Array<{ id: number; text: string }> = [];
  private writing = false;
  closed: Error | null = null;
  /** Asked before every command: null lets it pass; for an agent's call see acting.ts. */
  gate: ((method: string, params: Record<string, unknown>, sessionId?: string) => { before: Promise<void> | null; after(): void } | null) | null = null;
  /**
   * Fault injection for tests: replies to these methods are dropped (count per method), as when Chromium fails to
   * write a message into the pipe ("Could not write into pipe") and the caller never hears back.
   */
  dropReplies = new Map<string, number>();

  /** `write` delivers one or more messages (each with its NUL terminator) to Chromium; writes are kept in order. */
  constructor(private readonly write: (text: string) => Promise<unknown>) {}

  feed(chunk: Uint8Array) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
    let end: number;
    while ((end = this.buffer.indexOf(0)) >= 0) {
      const text = this.buffer.subarray(0, end).toString("utf8");
      this.buffer = this.buffer.subarray(end + 1);
      let message: any;
      try { message = JSON.parse(text); } catch { continue; }
      if (typeof message.id === "number") {
        const waiter = this.pending.get(message.id);
        if (!waiter) continue;
        const drop = this.dropReplies.get(waiter.method) ?? 0;
        if (drop > 0) { this.dropReplies.set(waiter.method, drop - 1); continue; }
        this.pending.delete(message.id);
        clearTimeout(waiter.timer);
        if (message.error) waiter.reject(new CdpError(waiter.method, message.error.message ?? "error"));
        else waiter.resolve(message.result ?? {});
      } else if (message.method) {
        for (const listener of this.listeners) {
          try { listener(message); } catch { /* a listener's problem is its own */ }
        }
      }
    }
  }

  /** `timeoutMs` defaults to what the current request has left (at most 30 s; see deadline.ts). */
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = budget()): Promise<T> {
    let pass: ReturnType<NonNullable<Cdp["gate"]>>;
    try { pass = this.gate?.(method, params, sessionId) ?? null; } catch (error) { return Promise.reject(error); }
    if (!pass) return this.put<T>(method, params, sessionId, timeoutMs);
    const go = () => this.put<T>(method, params, sessionId, timeoutMs).then(r => { pass.after(); return r; }, error => { pass.after(); throw error; });
    return pass.before ? pass.before.then(go) : go();
  }

  private put<T>(method: string, params: Record<string, unknown>, sessionId: string | undefined, timeoutMs: number): Promise<T> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.next++;
    const text = JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }) + "\0";
    const result = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new CdpError(method, `no answer within ${timeoutMs} ms`)); }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, method, timer });
    });
    this.outbox.push({ id, text });
    if (!this.writing) void this.flush();
    return result;
  }

  private async flush() {
    this.writing = true;
    while (this.outbox.length) {
      let n = 0;
      for (let size = 0; n < this.outbox.length && (!n || size + this.outbox[n].text.length <= MAX_WRITE); n++) size += this.outbox[n].text.length;
      const batch = this.outbox.splice(0, n);
      try { await this.write(batch.map(m => m.text).join("")); }
      catch (error) {
        for (const { id } of batch) {
          const waiter = this.pending.get(id);
          if (waiter) { this.pending.delete(id); clearTimeout(waiter.timer); waiter.reject(error as Error); }
        }
      }
    }
    this.writing = false;
  }

  on(listener: (event: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Resolve with the first matching event, or null after `timeoutMs`. */
  waitFor(match: (event: CdpEvent) => boolean, timeoutMs: number): Promise<CdpEvent | null> {
    return new Promise(resolve => {
      const timer = setTimeout(() => { off(); resolve(null); }, timeoutMs);
      const off = this.on(event => { if (match(event)) { clearTimeout(timer); off(); resolve(event); } });
    });
  }

  close(reason: Error) {
    if (this.closed) return;
    this.closed = reason;
    for (const [id, waiter] of this.pending) { clearTimeout(waiter.timer); waiter.reject(reason); this.pending.delete(id); }
    for (const listener of this.listeners) {
      try { listener({ method: "$closed", params: { reason: reason.message } }); } catch { /* ignore */ }
    }
    this.listeners.clear();
  }
}
