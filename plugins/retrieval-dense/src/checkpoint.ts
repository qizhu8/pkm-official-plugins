/**
 * Checkpoints of an index build (断点续存): vectors embedded so far are saved as they come, so a stopped build — paused,
 * cancelled, the plugin restarted (a PKM update restarts plugins), the computer rebooted — continues where it stopped
 * instead of embedding everything again.
 *
 *   generations/staging/<identity>/NNNNNN.vec   append-only chunks: magic, header (unit keys, sha256), float32 vectors
 *   generations/staging/build.json              the build in progress: reason, counts, paused or waiting, pending changes
 *
 * A chunk belongs to one identity (model id + bundle digest + dimensions + document prompt): a model change invalidates
 * every other identity's chunks. Unit keys are content hashes of the embedded text, so a text that did not change is
 * found again whatever the order or the generation. Chunks are written to a temporary file, flushed and renamed; one
 * whose checksum does not match (a torn or damaged file) is dropped on load and those texts are embedded again.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ModelRef } from "./generations.js";

const MAGIC = Buffer.from("PKMDCK01");
const SCHEMA = "pkm.retrieval-dense.checkpoint/v1";
const STATE_SCHEMA = "pkm.retrieval-dense.build/v1";

export interface Identity { model: ModelRef; prompt: string }
export const identityKey = (i: Identity) =>
  createHash("sha256").update(JSON.stringify([i.model.id, i.model.digest, i.model.dimensions, i.prompt])).digest("hex").slice(0, 16);

/** What survives a restart about the build in progress (or stopped). */
export interface BuildState {
  schema: typeof STATE_SCHEMA;
  identity: string | null;
  reason: string;
  startedAt: number;
  updatedAt: number;
  /** Texts to embed in this build (not in the serving generation) and how many of them are embedded (saved). */
  total: number;
  done: number;
  /** The user paused it: Resume continues it. */
  paused: boolean;
  /** The user cancelled it: it does not continue by itself; the next build continues from its saved progress. */
  stopped: boolean;
  /** Waiting for its condition: `battery` (only on mains power), `busy` (only while the computer is idle). */
  held: "battery" | "busy" | null;
  /** Knowledge changed while no update could run: a resync is due. */
  pending: boolean;
}

const atomicWrite = (file: string, data: Buffer | string) => {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try { fs.writeSync(fd, typeof data === "string" ? Buffer.from(data) : data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
};

export class Checkpoints {
  constructor(private dataDir: string) {}
  get root() { return path.join(this.dataDir, "generations", "staging"); }
  private dirOf(key: string) { return path.join(this.root, key); }

  state(): BuildState | null {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(this.root, "build.json"), "utf8"));
      return s?.schema === STATE_SCHEMA ? s : null;
    } catch { return null; }
  }
  setState(change: Partial<BuildState> | null): BuildState | null {
    if (change === null) { fs.rmSync(path.join(this.root, "build.json"), { force: true }); return null; }
    const now = Date.now();
    const next = { schema: STATE_SCHEMA, identity: null, reason: "", startedAt: now, total: 0, done: 0, paused: false, stopped: false,
      held: null, pending: false, ...(this.state() ?? {}), ...change, updatedAt: now } as BuildState;
    fs.mkdirSync(this.root, { recursive: true });
    atomicWrite(path.join(this.root, "build.json"), JSON.stringify(next));
    return next;
  }

  /**
   * The saved vectors of `identity` by unit key; chunks of other identities are deleted (another model's vectors are
   * of no use), damaged chunks are dropped. `stats`: what was found.
   */
  load(identity: Identity): { vectors: Map<string, Float32Array>; chunks: number; dropped: number; bytes: number } {
    const key = identityKey(identity), dims = identity.model.dimensions;
    const vectors = new Map<string, Float32Array>();
    let chunks = 0, dropped = 0, bytes = 0;
    let entries: string[] = [];
    try { entries = fs.readdirSync(this.root); } catch { return { vectors, chunks, dropped, bytes }; }
    for (const name of entries) if (name !== key && name !== "build.json" && fs.statSync(path.join(this.root, name)).isDirectory())
      fs.rmSync(path.join(this.root, name), { recursive: true, force: true });
    const dir = this.dirOf(key);
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter(f => f.endsWith(".vec")).sort(); } catch { return { vectors, chunks, dropped, bytes }; }
    for (const f of files) {
      const parsed = readChunk(path.join(dir, f), key, dims);
      if (!parsed) { dropped++; fs.rmSync(path.join(dir, f), { force: true }); continue; }
      chunks++;
      bytes += parsed.bytes;
      parsed.keys.forEach((k, i) => vectors.set(k, parsed.data.subarray(i * dims, (i + 1) * dims)));
    }
    return { vectors, chunks, dropped, bytes };
  }

  /** A writer for `identity`: buffers vectors and writes a chunk on `flush`. */
  writer(identity: Identity): CheckpointWriter { return new CheckpointWriter(this.dirOf(identityKey(identity)), identityKey(identity), identity.model.dimensions); }

  /** Drop every saved vector (the build finished: its generation holds them now; or the user discarded it). */
  clear() {
    let names: string[] = [];
    try { names = fs.readdirSync(this.root); } catch { return; }
    for (const name of names) if (name !== "build.json") fs.rmSync(path.join(this.root, name), { recursive: true, force: true });
  }

  bytes(): number {
    let total = 0;
    const walk = (dir: string) => {
      let entries: fs.Dirent[] = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.isDirectory()) walk(path.join(dir, e.name));
        else total += fs.statSync(path.join(dir, e.name)).size;
      }
    };
    walk(this.root);
    return total;
  }
}

export class CheckpointWriter {
  private keys: string[] = [];
  private parts: Float32Array[] = [];
  private next: number;
  saved = 0;
  constructor(private dir: string, private key: string, private dims: number) {
    let last = 0;
    try { for (const f of fs.readdirSync(dir)) { const n = Number.parseInt(f, 10); if (f.endsWith(".vec") && n > last) last = n; } } catch { /* new */ }
    this.next = last + 1;
  }
  get buffered() { return this.keys.length; }
  add(key: string, vector: Float32Array) { this.keys.push(key); this.parts.push(vector); }
  /** Write what is buffered as one chunk (temporary file, fsync, rename). */
  flush() {
    if (!this.keys.length) return;
    const data = new Float32Array(this.keys.length * this.dims);
    this.parts.forEach((v, i) => data.set(v, i * this.dims));
    const body = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const header = Buffer.from(JSON.stringify({ schema: SCHEMA, identity: this.key, dims: this.dims, count: this.keys.length, keys: this.keys,
      sha256: checksum(this.keys, body) }));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(header.length);
    fs.mkdirSync(this.dir, { recursive: true });
    atomicWrite(path.join(this.dir, `${String(this.next++).padStart(6, "0")}.vec`), Buffer.concat([MAGIC, size, header, body]));
    this.saved += this.keys.length;
    this.keys = [];
    this.parts = [];
  }
}

const checksum = (keys: string[], body: Buffer) => createHash("sha256").update(JSON.stringify(keys)).update(body).digest("hex");

function readChunk(file: string, key: string, dims: number): { keys: string[]; data: Float32Array; bytes: number } | null {
  try {
    const raw = fs.readFileSync(file);
    if (raw.length < 12 || !raw.subarray(0, 8).equals(MAGIC)) return null;
    const length = raw.readUInt32LE(8);
    if (12 + length > raw.length) return null;
    const header = JSON.parse(raw.subarray(12, 12 + length).toString("utf8"));
    const body = raw.subarray(12 + length);
    if (header?.schema !== SCHEMA || header.identity !== key || header.dims !== dims || !Array.isArray(header.keys)
      || header.keys.length !== header.count || body.length !== header.count * dims * 4 || checksum(header.keys, body) !== header.sha256) return null;
    const data = new Float32Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
    return { keys: header.keys, data, bytes: raw.length };
  } catch { return null; }
}
