/**
 * Collector: searches (query features + candidates + what was served and what the shadow model would have served)
 * and outcome signals, in one append-only JSON-lines file in the plugin's data directory. Nothing leaves this machine:
 * query words and document identities are salted hashes, there is no query text, no snippet, no body.
 *
 * Kill-safety: one `appendFileSync` per record; a torn last line (killed mid-write) is cut off at load, so the next
 * append starts on a clean line. Compaction rewrites to a temporary file and renames it over the log.
 */
import fs from "node:fs";
import path from "node:path";
import type { QueryInfo, StoredCandidate } from "./features.js";

export const RETENTION = 2_000;
/** Implicit signals without a `retrieval_id` count for the newest search that offered the document within this time. */
export const ATTRIBUTION_WINDOW_MS = 30 * 60_000;

export interface Interaction {
  t: "i"; id: string; at: number; route: string; q: QueryInfo; c: StoredCandidate[];
  /** What the caller got: candidate indices in served order and the model version (null: the L1 order). */
  served: { v: string | null; order: number[] };
  /** What the shadow model would have served (never served). */
  shadow?: { v: string; order: number[] };
}

export type SignalKind = "cite" | "open" | "read" | "up" | "down" | "clear" | "judged";
export interface Signal {
  t: "l"; id: string; at: number; kind: SignalKind;
  /** Document hash (one document) — or, for `judged`, the relevant ones and the judged scope. */
  d?: string; relevant?: string[]; returned?: string[]; complete?: boolean; provenance?: "user" | "model";
}

const GAIN: Record<string, number> = { cite: 1, open: 0.7, read: 0.6 };

export class Log {
  readonly file: string;
  interactions = new Map<string, Interaction>();
  signals = new Map<string, Signal[]>();
  private lines = 0;

  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, "interactions.jsonl");
    this.load();
  }

  private load() {
    this.interactions.clear(); this.signals.clear(); this.lines = 0;
    let text = "";
    try { text = fs.readFileSync(this.file, "utf8"); } catch { return; }
    const end = text.lastIndexOf("\n");
    if (end + 1 !== text.length) { fs.truncateSync(this.file, Buffer.byteLength(text.slice(0, end + 1))); text = text.slice(0, end + 1); }
    for (const line of text.split("\n")) {
      if (!line) continue;
      let record: Interaction | Signal;
      try { record = JSON.parse(line); } catch { continue; }
      this.apply(record);
      this.lines++;
    }
  }

  private apply(record: Interaction | Signal) {
    if (record?.t === "i" && typeof record.id === "string" && Array.isArray(record.c)) {
      this.interactions.delete(record.id);
      this.interactions.set(record.id, record);
      while (this.interactions.size > RETENTION) {
        const oldest = this.interactions.keys().next().value!;
        this.interactions.delete(oldest); this.signals.delete(oldest);
      }
    } else if (record?.t === "l" && typeof record.id === "string" && this.interactions.has(record.id)) {
      const list = this.signals.get(record.id) ?? [];
      list.push(record);
      this.signals.set(record.id, list.slice(-64));
    }
  }

  append(record: Interaction | Signal) {
    if (record.t === "l" && !this.interactions.has(record.id)) return false;
    fs.appendFileSync(this.file, JSON.stringify(record) + "\n");
    this.apply(record);
    if (++this.lines > RETENTION * 3) this.compact();
    return true;
  }

  /** Rewrite the log with only what is retained (temporary file + rename: a kill leaves the old or the new log). */
  compact() {
    const tmp = `${this.file}.tmp`;
    const out: string[] = [];
    for (const [id, i] of this.interactions) { out.push(JSON.stringify(i)); for (const s of this.signals.get(id) ?? []) out.push(JSON.stringify(s)); }
    const fd = fs.openSync(tmp, "w");
    try { fs.writeSync(fd, out.length ? out.join("\n") + "\n" : ""); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
    this.lines = out.length;
  }

  forget() {
    fs.rmSync(this.file, { force: true });
    fs.rmSync(`${this.file}.tmp`, { force: true });
    this.interactions.clear(); this.signals.clear(); this.lines = 0;
  }

  /** The newest search within the window (before `at`) that offered document `d`. */
  attribute(d: string, at: number): Interaction | null {
    const list = [...this.interactions.values()];
    for (let i = list.length - 1; i >= 0; i--) {
      const x = list[i];
      if (x.at > at + 1_000) continue;
      if (at - x.at > ATTRIBUTION_WINDOW_MS) return null;
      if (x.c.some(c => c.d === d)) return x;
    }
    return null;
  }

  /** Outcome per candidate: gains (> 0 used) and explicit negatives. */
  labels(x: Interaction): { gains: number[]; negative: boolean[] } {
    const gains = x.c.map(() => 0), negative = x.c.map(() => false);
    const index = new Map(x.c.map((c, i) => [c.d, i]));
    const signals = this.signals.get(x.id) ?? [];
    const implicit = new Map<number, number>();
    const explicit = new Map<number, { gain: number; negative: boolean; user: boolean }>();
    const setExplicit = (i: number | undefined, gain: number, neg: boolean, user: boolean) => {
      if (i === undefined) return;
      const current = explicit.get(i);
      if (current?.user && !user) return;   // a user's judgment is never overridden by a model's
      explicit.set(i, { gain, negative: neg, user });
    };
    for (const s of signals) {
      if (s.kind === "judged") {
        const user = s.provenance === "user", gain = user ? 1 : 0.8;
        const relevant = new Set(s.relevant ?? []);
        for (const d of relevant) setExplicit(index.get(d), gain, false, user);
        if (s.complete) for (const d of s.returned ?? []) if (!relevant.has(d)) setExplicit(index.get(d), 0, true, user);
      } else if (s.d !== undefined) {
        const i = index.get(s.d);
        if (i === undefined) continue;
        if (s.kind === "up") setExplicit(i, 1, false, true);
        else if (s.kind === "down") setExplicit(i, 0, true, true);
        else if (s.kind === "clear") explicit.delete(i);
        else implicit.set(i, Math.max(implicit.get(i) ?? 0, GAIN[s.kind] ?? 0));
      }
    }
    for (const [i, g] of implicit) gains[i] = g;
    for (const [i, e] of explicit) { gains[i] = e.gain; negative[i] = e.negative; }
    return { gains, negative };
  }
}

/** Write a file so that a kill leaves either the old or the new content. */
export function writeAtomic(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try { fs.writeSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
