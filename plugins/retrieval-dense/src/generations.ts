/**
 * Dense index generations, like pkm.retrieval-bm25's: immutable files (`generations/NNNNNN.json` documents + units,
 * `NNNNNN.f32` vectors), a manifest naming the active one, the last KEEP kept for rollback. A generation belongs to one
 * model (id + bundle digest); a new generation reuses the vectors of unchanged units from the active one, so a change
 * to one note embeds only that note's sections.
 */
import fs from "node:fs";
import path from "node:path";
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
  units: number; embedded: number; reused: number; bytes: number; reason: string;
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

  /** Embed what the base generation does not have, write the new generation, make it active, prune old ones. */
  async publish(documents: Document[], base: Generation | null, model: ModelRef, embed: (texts: string[]) => Promise<Float32Array[]>,
    info: { corpusRevision: string | null; reason: string; started: number }, progress: (done: number, total: number) => void): Promise<Generation> {
    const units = documents.flatMap((d, i) => unitsOf(d, i));
    const dims = model.dimensions;
    const vectors = new Float32Array(units.length * dims);
    const known = new Map<string, number>();
    if (base && base.meta.model.id === model.id && base.meta.model.digest === model.digest)
      base.units.forEach((u, i) => known.set(u.key, i));
    const missing: number[] = [];
    units.forEach((u, i) => {
      const at = known.get(u.key);
      if (at === undefined) missing.push(i);
      else vectors.set(base!.vectors.subarray(at * dims, (at + 1) * dims), i * dims);
    });
    const BATCH = 32;
    progress(0, missing.length);
    for (let from = 0; from < missing.length; from += BATCH) {
      const batch = missing.slice(from, from + BATCH);
      const out = await embed(batch.map(i => unitText(documents[units[i].doc], units[i])));
      batch.forEach((i, j) => {
        if (out[j].length !== dims) throw new Error(`the model returned ${out[j].length} values, expected ${dims}`);
        vectors.set(out[j], i * dims);
      });
      progress(Math.min(from + BATCH, missing.length), missing.length);
    }
    const m = this.manifest();
    const id = m.next;
    const text = JSON.stringify({ schema: SCHEMA, id, model, corpusRevision: info.corpusRevision, documents, units: units.map(u => [u.doc, u.start, u.end, u.scope, u.key]) });
    fs.mkdirSync(this.dir, { recursive: true });
    for (const [ext, data] of [["f32", Buffer.from(vectors.buffer, vectors.byteOffset, vectors.byteLength)], ["json", text]] as const) {
      fs.writeFileSync(`${this.file(id, ext)}.tmp`, data);
      fs.renameSync(`${this.file(id, ext)}.tmp`, this.file(id, ext));
    }
    const meta: Meta = { id, model, corpusRevision: info.corpusRevision, builtAt: Date.now(), buildMs: Date.now() - info.started,
      documents: documents.length, sections: units.filter(u => u.start >= 0).length, units: units.length, embedded: missing.length,
      reused: units.length - missing.length, bytes: Buffer.byteLength(text) + vectors.byteLength, reason: info.reason };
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
