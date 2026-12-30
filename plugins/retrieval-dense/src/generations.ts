/**
 * Dense index generations, like pkm.retrieval-bm25's: immutable files (`generations/NNNNNN.json` documents + units,
 * `NNNNNN.f32` vectors), a manifest naming the active one, the last KEEP kept for rollback. A generation belongs to one
 * model (id + bundle digest); a new generation reuses the vectors of unchanged units from the active one, so a change
 * to one note embeds only that note's sections.
 */
import fs from "node:fs";
import path from "node:path";
import { type Checkpoints, type Identity } from "./checkpoint.js";
import { Pace, plan, SEND_CHARS, weight } from "./pace.js";
import { hash, MAX_SLICE, slice } from "./sections.js";

export const SCHEMA = "pkm.retrieval-dense.generation/v1";
export const KEEP = 3;

export interface Document {
  skill_id: string; source_id: string; source_revision: string; source_uri: string; content_type: string; content_hash?: string;
  title: string; description: string; body: string; metadata?: Record<string, string>; provenance?: Record<string, unknown>;
  read_only?: boolean; visibility?: string;
}
/** One embedded text: the document head (`start` = -1: title, description, beginning of the body) or an L2 section. */
export interface Unit { doc: number; start: number; end: number; scope: string; key: string }
export interface ModelRef { id: string; digest: string; dimensions: number }
export interface Meta {
  id: number; model: ModelRef; corpusRevision: string | null; builtAt: number; buildMs: number; documents: number; sections: number;
  units: number; embedded: number; reused: number;
  /** Of `embedded`: taken from the checkpoint of a stopped run, and embedded by the run that finished it. */
  resumed?: number; embeddedNow?: number; bytes: number; reason: string;
}

export interface BuildProgress {
  /** Texts of this build embedded (saved) of `total`; `resumed` of them came from the checkpoint of a stopped run. */
  done: number; total: number; resumed: number;
  /** Texts taken over unchanged from the serving generation, and all texts of the new one. */
  reused: number; units: number;
  /** Pace (weight per second; texts per second) and the time left, from the moving average. */
  rate: number | null; textsPerSec: number | null; etaMs: number | null; measured: boolean;
}
export interface BuildOptions {
  checkpoint?: { store: Checkpoints; identity: Identity } | null;
  signal?: AbortSignal;
  /** Texts per request to the model. */
  batch?: number;
  flushMs?: number;
  pace?: Pace;
  /** Before each request: a reason to stop and wait (`battery`, `busy`), or null. */
  hold?: () => Promise<string | null> | string | null;
  onStart?(info: { total: number; resumed: number; reused: number; units: number; weight: number }): void;
}

/** A build stopped on purpose (paused, cancelled, the plugin stopping, or waiting for its condition): its progress is saved. */
export class BuildStopped extends Error {
  constructor(readonly why: string, readonly held: string | null = null) { super(held ? `waiting (${held})` : `stopped (${why})`); this.name = "BuildStopped"; }
}
export interface Generation { meta: Meta; documents: Document[]; units: Unit[]; vectors: Float32Array; byDoc: Map<string, number> }
interface Manifest { schema: string; active: number | null; next: number; generations: Meta[] }

/** The text a unit embeds (the model truncates it to its own limit, 512 tokens for E5). */
export function unitText(d: Document, u: Pick<Unit, "start" | "end" | "scope">): string {
  if (u.start < 0) return [d.title, d.description, d.body.slice(0, 2_000)].filter(Boolean).join("\n");
  return [d.title, u.scope, d.body.slice(u.start, u.end)].filter(Boolean).join("\n");
}

/** Units of a document: its head, plus its L2 sections when it has more than one. */
export function unitsOf(d: Document, doc: number): Unit[] {
  const head = { doc, start: -1, end: -1, scope: "" };
  const slices = slice(d.body ?? "").filter(s => s.end - s.start <= MAX_SLICE);
  const list = [head, ...(slices.length > 1 ? slices.map(s => ({ doc, start: s.start, end: s.end, scope: s.scope })) : [])];
  return list.map(u => ({ ...u, key: hash(unitText(d, u)) }));
}

export class Store {
  constructor(private dataDir: string) {}
  private get dir() { return path.join(this.dataDir, "generations"); }
  private file(id: number, ext: string) { return path.join(this.dir, `${String(id).padStart(6, "0")}.${ext}`); }

  manifest(): Manifest {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(this.dataDir, "generations.json"), "utf8"));
      if (m?.schema === SCHEMA && Array.isArray(m.generations)) return m;
    } catch { /* none yet */ }
    return { schema: SCHEMA, active: null, next: 1, generations: [] };
  }
  writeManifest(m: Manifest) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const target = path.join(this.dataDir, "generations.json");
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(m));
    fs.renameSync(`${target}.tmp`, target);
  }

  load(id: number): Generation | null {
    const meta = this.manifest().generations.find(g => g.id === id);
    if (!meta) return null;
    try {
      const saved = JSON.parse(fs.readFileSync(this.file(id, "json"), "utf8"));
      if (saved?.schema !== SCHEMA) return null;
      const raw = fs.readFileSync(this.file(id, "f32"));
      const vectors = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
      const units: Unit[] = saved.units.map(([doc, start, end, scope, key]: [number, number, number, string, string]) => ({ doc, start, end, scope, key }));
      if (vectors.length !== units.length * meta.model.dimensions) return null;
      return { meta, documents: saved.documents, units, vectors, byDoc: new Map(saved.documents.map((d: Document, i: number) => [d.skill_id, i])) };
    } catch { return null; }
  }

  /**
   * Embed what the base generation does not have (nor the build's checkpoint, when one is given), write the new
   * generation, make it active, prune old ones. Embedded vectors are saved to the checkpoint as they come (every
   * `flushMs`, and when it stops), so a stopped build continues where it stopped. Stops with `BuildStopped` when
   * `signal` aborts (its reason) or `hold` names a reason to wait.
   */
  async publish(documents: Document[], base: Generation | null, model: ModelRef, embed: (texts: string[]) => Promise<Float32Array[]>,
    info: { corpusRevision: string | null; reason: string; started: number }, progress: (p: BuildProgress) => void,
    options: BuildOptions = {}): Promise<Generation> {
    const units = documents.flatMap((d, i) => unitsOf(d, i));
    const dims = model.dimensions;
    const vectors = new Float32Array(units.length * dims);
    const known = new Map<string, number>();
    if (base && base.meta.model.id === model.id && base.meta.model.digest === model.digest)
      base.units.forEach((u, i) => known.set(u.key, i));
    const saved = options.checkpoint ? options.checkpoint.store.load(options.checkpoint.identity).vectors : new Map<string, Float32Array>();
    const missing: number[] = [];
    // The same text twice (a copied note, a repeated section) is embedded once; its copies take its vector at the end.
    const first = new Map<string, number>(), copies: Array<[number, number]> = [];
    let reused = 0, resumed = 0;
    units.forEach((u, i) => {
      const at = known.get(u.key);
      if (at !== undefined) { vectors.set(base!.vectors.subarray(at * dims, (at + 1) * dims), i * dims); reused++; return; }
      const kept = saved.get(u.key);
      if (kept && kept.length === dims) { vectors.set(kept, i * dims); resumed++; return; }
      const same = first.get(u.key);
      if (same !== undefined) { copies.push([i, same]); return; }
      first.set(u.key, i);
      missing.push(i);
    });
    const total = missing.length + resumed;
    const texts = new Map<number, string>(missing.map(i => [i, unitText(documents[units[i].doc], units[i]).slice(0, SEND_CHARS)]));
    let left = missing.reduce((n, i) => n + weight(texts.get(i)!), 0);
    const allWeight = left, pace = options.pace ?? new Pace(null);
    let done = resumed;
    const report = () => {
      const perText = missing.length ? allWeight / missing.length : 0;
      progress({ done, total, resumed, reused, units: units.length, rate: pace.rate, textsPerSec: pace.rate && perText ? pace.rate / perText : null,
        etaMs: done < total ? pace.etaMs(left) : 0, measured: pace.isMeasured });
    };
    options.onStart?.({ total, resumed, reused, units: units.length, weight: allWeight });
    report();
    const writer = options.checkpoint ? options.checkpoint.store.writer(options.checkpoint.identity) : null;
    const flushMs = options.flushMs ?? 15_000;
    let lastFlush = Date.now(), size = Math.max(1, options.batch ?? 32);
    try {
      for (const batch of plan(missing, i => weight(texts.get(i)!), size)) {
        for (let from = 0; from < batch.length; from += size) {
          if (options.signal?.aborted) throw new BuildStopped(String(options.signal.reason?.message ?? options.signal.reason ?? "stopped"));
          const held = await options.hold?.();
          if (held) throw new BuildStopped("held", held);
          const part = batch.slice(from, from + size);
          const started = Date.now();
          const out = await embed(part.map(i => texts.get(i)!));
          const ms = Math.max(1, Date.now() - started);
          let work = 0;
          part.forEach((i, j) => {
            if (out[j].length !== dims) throw new Error(`the model returned ${out[j].length} values, expected ${dims}`);
            vectors.set(out[j], i * dims);
            writer?.add(units[i].key, out[j]);
            work += weight(texts.get(i)!);
          });
          pace.add(work, ms);
          left -= work;
          done += part.length;
          // A slow computer: smaller requests, so a stop or a checkpoint never waits long.
          if (ms > 45_000 && size > 4) size = Math.ceil(size / 2);
          if (writer && Date.now() - lastFlush >= flushMs) { writer.flush(); lastFlush = Date.now(); }
          report();
        }
      }
    } finally {
      try { writer?.flush(); } catch { /* a full disk: the next run embeds those again */ }
    }
    for (const [i, from] of copies) vectors.copyWithin(i * dims, from * dims, (from + 1) * dims);
    const m = this.manifest();
    const id = m.next;
    const text = JSON.stringify({ schema: SCHEMA, id, model, corpusRevision: info.corpusRevision, documents, units: units.map(u => [u.doc, u.start, u.end, u.scope, u.key]) });
    fs.mkdirSync(this.dir, { recursive: true });
    for (const [ext, data] of [["f32", Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength)], ["json", text]] as const) {
      fs.writeFileSync(`${this.file(id, ext)}.tmp`, data);
      fs.renameSync(`${this.file(id, ext)}.tmp`, this.file(id, ext));
    }
    const meta: Meta = { id, model, corpusRevision: info.corpusRevision, builtAt: Date.now(), buildMs: Date.now() - info.started,
      documents: documents.length, sections: units.filter(u => u.start >= 0).length, units: units.length, embedded: missing.length + resumed,
      reused, resumed, embeddedNow: missing.length, bytes: Buffer.byteLength(text) + vectors.byteLength, reason: info.reason };
    const kept = [meta, ...m.generations.filter(g => g.id !== id)].sort((a, b) => b.id - a.id).slice(0, KEEP);
    for (const g of m.generations) if (!kept.includes(g)) this.remove(g.id);
    this.writeManifest({ schema: SCHEMA, active: id, next: id + 1, generations: kept });
    return { meta, documents, units, vectors, byDoc: new Map(documents.map((d, i) => [d.skill_id, i])) };
  }

  remove(id: number) { for (const ext of ["json", "f32"]) fs.rmSync(this.file(id, ext), { force: true }); }

  /** Drop every generation (e.g. when its model is removed). */
  clear(modelId?: string) {
    const m = this.manifest();
    const gone = m.generations.filter(g => !modelId || g.model.id === modelId);
    for (const g of gone) this.remove(g.id);
    const generations = m.generations.filter(g => !gone.includes(g));
    this.writeManifest({ ...m, generations, active: generations.some(g => g.id === m.active) ? m.active : null });
  }
}

export interface Scored { doc: number; score: number; head: number; section: number; bestUnit: number; sections: Array<{ unit: number; score: number }> }

/** Cosine (vectors are normalized) of every unit; a document scores its best unit (max-pool). */
export function score(g: Generation, query: Float32Array, admitted: (d: Document) => boolean): Scored[] {
  const dims = g.meta.model.dimensions, v = g.vectors;
  const docs = new Map<number, Scored>();
  const ok = g.documents.map(d => (d.visibility ?? "available") === "available" && admitted(d));
  for (let i = 0; i < g.units.length; i++) {
    const u = g.units[i];
    if (!ok[u.doc]) continue;
    let s = 0;
    for (let k = 0, o = i * dims; k < dims; k++) s += v[o + k] * query[k];
    let d = docs.get(u.doc);
    if (!d) {
      docs.set(u.doc, d = { doc: u.doc, score: -Infinity, head: -Infinity, section: -Infinity, bestUnit: i, sections: [] });
    }
    if (u.start < 0) d.head = s;
    else { d.section = Math.max(d.section, s); d.sections.push({ unit: i, score: s }); }
    if (s > d.score) { d.score = s; d.bestUnit = i; }
  }
  return [...docs.values()].sort((a, b) => b.score - a.score || (g.documents[a.doc].skill_id < g.documents[b.doc].skill_id ? -1 : 1));
}

export interface Place { skill_id: string; line: number; scope: string }
/**
 * Sections of different documents that mean about the same, best first. All vectors of an index lie close together, so the
 * mean of the index is taken away first: 0.7 of what is left is "about the same thing". Reads the index only.
 */
export async function alike(g: Generation, options: { kinds: string[]; least: number; limit: number }): Promise<Array<{ a: Place; b: Place; score: number }>> {
  const dims = g.meta.model.dimensions, v = g.vectors, n = g.units.length, mean = new Float64Array(dims);
  for (let i = 0; i < n; i++) for (let k = 0; k < dims; k++) mean[k] += v[i * dims + k] / n;
  const own = g.units.flatMap((u, i) => { const d = g.documents[u.doc]; return u.start >= 0 && u.end - u.start > 150 && options.kinds.includes(d.content_type) && (d.visibility ?? "available") === "available" ? [i] : []; });
  const c = new Float32Array(own.length * dims);
  own.forEach((unit, row) => {
    let length = 0;
    for (let k = 0; k < dims; k++) { const x = v[unit * dims + k] - mean[k]; c[row * dims + k] = x; length += x * x; }
    length = Math.sqrt(length) || 1;
    for (let k = 0; k < dims; k++) c[row * dims + k] /= length;
  });
  const place = (unit: number): Place => { const u = g.units[unit], d = g.documents[u.doc]; return { skill_id: d.skill_id, line: d.body.slice(0, u.start).split("\n").length - 1, scope: u.scope }; };
  const found: Array<{ i: number; j: number; score: number }> = [];
  let since = performance.now();
  for (let i = 0; i < own.length; i++) {
    for (let j = i + 1; j < own.length; j++) {
      if (g.units[own[i]].doc === g.units[own[j]].doc) continue;
      let s = 0;
      for (let k = 0, a = i * dims, b = j * dims; k < dims; k++) s += c[a + k] * c[b + k];
      if (s >= options.least) found.push({ i, j, score: s });
    }
    // Searches go on meanwhile.
    if (performance.now() - since > 15) { await new Promise(resolve => setImmediate(resolve)); since = performance.now(); }
  }
  return found.sort((x, y) => y.score - x.score).slice(0, options.limit).map(f => ({ a: place(own[f.i]), b: place(own[f.j]), score: Math.round(f.score * 1000) / 1000 }));
}
