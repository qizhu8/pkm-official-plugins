/**
 * Research map (`pkm.research-map` `map`): every paper / idea as a point in 3D, near the papers it shares words with.
 *
 * No retrieval backend offers embeddings yet (pkm.retrieval has the grep backend only), so positions are a
 * deterministic text projection: TF-IDF of title (twice), description, conclusions, tags, topic (strongly weighted, so
 * a topic forms a cluster) and the start of the body → PCA to three axes by block power iteration with a fixed seed →
 * each axis scaled to unit spread and softly bounded. The same corpus always gives the same map; the result is cached
 * by corpus revision (paths, sizes and modification times of papers/, plus the projection version).
 */
import { createHash } from "node:crypto";
import { citationCounts, type PaperRow, paperResolver } from "./papers.js";

export const MAP_VERSION = 1;
export const PROJECTION = "tfidf-pca";

export interface MapPoint {
  id: string; title: string; authors: string[]; year: number | null; topic: string; tags: string[]; kind: string;
  weight: number; cites: string[]; x: number; y: number; z: number;
}
export interface PaperMap { revision: string; projection: string; version: number; topics: Array<{ name: string; count: number }>; points: MapPoint[] }

const STOP = new Set(("a an and are as at be by for from has have in into is it its of on or that the their this to was were "
  + "we with which our can not but also these those such than then using use used via based paper approach method methods "
  + "results show shows new two one more most other each between how what when where who will may").split(" "));

const strings = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]).map(x => String(x)).filter(Boolean);

/** Words (Unicode letters/digits, ≥ 2 characters, no stop words); Han text also gives character bigrams. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text).toLowerCase().matchAll(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu)) {
    const word = m[0].replace(/[-_]+$/, "");
    if (/\p{Script=Han}/u.test(word)) {
      const han = [...word].filter(c => /\p{Script=Han}/u.test(c));
      for (let i = 0; i + 1 < han.length; i++) out.push(han[i] + han[i + 1]);
      const rest = word.replace(/\p{Script=Han}+/gu, " ").trim();
      if (rest) out.push(...tokenize(rest));
      continue;
    }
    if (word.length >= 2 && !STOP.has(word) && !/^\d+$/.test(word)) out.push(word);
  }
  return out;
}

/** Weighted terms of one paper. */
export type MapPaper = PaperRow & { description?: string };

function terms(p: MapPaper): Map<string, number> {
  const tf = new Map<string, number>();
  const add = (list: string[], w: number) => { for (const t of list) tf.set(t, (tf.get(t) ?? 0) + w); };
  add(tokenize(p.title), 2);
  add(tokenize([p.description ?? "", ...strings(p.conclusions)].join(" ")), 1);
  add(tokenize(p.content.replace(/```[\s\S]*?```/g, " ").slice(0, 1500)), 0.5);
  for (const tag of strings(p.tags)) { add([`#${tag.toLowerCase()}`], 1.5); add(tokenize(tag), 1); }
  if (p.topic) { add([`§${String(p.topic).toLowerCase()}`], 3); add(tokenize(String(p.topic)), 1.5); }
  return tf;
}

/** A small deterministic generator (mulberry32). */
function rng(seed: number) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const unitHash = (s: string, salt: string) => createHash("sha256").update(salt + s).digest().readUInt32BE(0) / 4294967296;

type Row = Array<[number, number]>;

/**
 * Top `k` principal components of the rows (sparse, already L2-normalized), centered implicitly. Returns the scores
 * (n × k). Block power iteration with Gram–Schmidt from a fixed seed (at most `iterations` rounds): deterministic.
 */
export function pcaScores(rows: Row[], dims: number, k = 3, iterations = 60): number[][] {
  const n = rows.length;
  // Compressed sparse rows: typed arrays keep the inner loops fast for thousands of papers.
  const offsets = new Int32Array(n + 1);
  rows.forEach((row, i) => { offsets[i + 1] = offsets[i] + row.length; });
  const cols = new Int32Array(offsets[n]), vals = new Float64Array(offsets[n]);
  rows.forEach((row, i) => row.forEach(([j, v], e) => { cols[offsets[i] + e] = j; vals[offsets[i] + e] = v; }));
  const mean = new Float64Array(dims);
  for (let e = 0; e < vals.length; e++) mean[cols[e]] += vals[e] / n;
  const random = rng(20261219);
  let basis: Float64Array[] = Array.from({ length: k }, () => Float64Array.from({ length: dims }, () => random() - 0.5));
  const scores = (v: Float64Array) => {
    let mv = 0;
    for (let j = 0; j < dims; j++) mv += mean[j] * v[j];
    const u = new Float64Array(n);
    for (let i = 0; i < n; i++) { let s = -mv; for (let e = offsets[i]; e < offsets[i + 1]; e++) s += vals[e] * v[cols[e]]; u[i] = s; }
    return u;
  };
  const orthonormalize = (vs: Float64Array[]) => {
    for (let a = 0; a < vs.length; a++) {
      for (let b = 0; b < a; b++) { let d = 0; for (let j = 0; j < dims; j++) d += vs[a][j] * vs[b][j]; for (let j = 0; j < dims; j++) vs[a][j] -= d * vs[b][j]; }
      let norm = 0; for (let j = 0; j < dims; j++) norm += vs[a][j] * vs[a][j];
      norm = Math.sqrt(norm);
      if (norm < 1e-12) vs[a].fill(0); else for (let j = 0; j < dims; j++) vs[a][j] /= norm;
    }
    return vs;
  };
  basis = orthonormalize(basis);
  for (let it = 0; it < iterations; it++) {
    const previous = basis;
    basis = orthonormalize(basis.map(v => {
      const u = scores(v), w = new Float64Array(dims);
      let su = 0;
      for (let i = 0; i < n; i++) { su += u[i]; for (let e = offsets[i]; e < offsets[i + 1]; e++) w[cols[e]] += vals[e] * u[i]; }
      for (let j = 0; j < dims; j++) w[j] -= mean[j] * su;
      return w;
    }));
    // Converged: every direction moved less than 1e-6 (up to sign).
    if (basis.every((v, a) => { let d = 0; for (let j = 0; j < dims; j++) d += v[j] * previous[a][j]; return 1 - Math.abs(d) < 1e-6; })) break;
  }
  const columns = basis.map(scores);
  // A component's sign is arbitrary: make its skew positive (largest magnitude as tie-break), so the map never flips.
  for (const c of columns) {
    let skew = 0, far = 0;
    for (const x of c) { skew += x * x * x; if (Math.abs(x) > Math.abs(far)) far = x; }
    if (skew < -1e-12 || (Math.abs(skew) <= 1e-12 && far < 0)) for (let i = 0; i < c.length; i++) c[i] = -c[i];
  }
  return rows.map((_, i) => columns.map(c => c[i]));
}

/** Positions in [-1, 1]³ for the papers (sorted by slug for a stable order). */
export function project(papers: MapPaper[]): Array<[number, number, number]> {
  const n = papers.length;
  if (!n) return [];
  const docs = papers.map(terms);
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  // Terms one paper alone uses place nothing relative to others (a lone topic still clusters its own papers).
  const minDf = n >= 20 ? 2 : 1;
  const vocab = [...df.entries()].filter(([t, c]) => c >= minDf || t.startsWith("§")).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 6000);
  const index = new Map(vocab.map(([t], i) => [t, i]));
  const rows: Row[] = docs.map(d => {
    const row: Row = [];
    for (const [t, tf] of d) {
      const j = index.get(t);
      if (j !== undefined) row.push([j, (1 + Math.log(tf)) * (Math.log((1 + n) / (1 + df.get(t)!)) + 1)]);
    }
    const norm = Math.sqrt(row.reduce((s, [, v]) => s + v * v, 0)) || 1;
    return row.map(([j, v]) => [j, v / norm] as [number, number]).sort((a, b) => a[0] - b[0]);
  });
  const raw = n >= 3 ? pcaScores(rows, vocab.length) : rows.map(() => [0, 0, 0]);
  const axes = [0, 1, 2].map(a => {
    const values = raw.map(r => r[a]);
    const mean = values.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(values.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
    return values.map(x => (sd > 1e-9 ? Math.tanh((x - mean) / sd / 2.2) : 0));
  });
  // A small fixed offset per paper keeps papers with identical text apart.
  return papers.map((p, i) => [0, 1, 2].map(a => Math.round((axes[a][i] * 0.94 + (unitHash(p.slug, `${a}`) - 0.5) * 0.06) * 1e4) / 1e4) as [number, number, number]);
}

export function buildMap(all: MapPaper[], revision: string): PaperMap {
  const papers = [...all].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const counts = citationCounts(papers), resolve = paperResolver(papers);
  const positions = project(papers);
  const topics = new Map<string, number>();
  for (const p of papers) topics.set(String(p.topic || ""), (topics.get(String(p.topic || "")) ?? 0) + 1);
  return {
    revision, projection: PROJECTION, version: MAP_VERSION,
    topics: [...topics.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    points: papers.map((p, i) => ({
      id: p.slug, title: String(p.title), authors: strings(p.authors), year: p.year, topic: String(p.topic || ""), tags: strings(p.tags).slice(0, 12),
      kind: p.kind, weight: 1 + (counts.get(p.slug) ?? 0),
      cites: [...new Set(p.cites.map(c => resolve(c.paper)).filter((s): s is string => !!s && s !== p.slug))],
      x: positions[i][0], y: positions[i][1], z: positions[i][2],
    })),
  };
}

/** Corpus revision of papers/ from the listing alone (no file reads): a cache hit costs one directory walk. */
export function mapRevision(files: Array<{ rel: string; size: number; modified: number }>): string {
  const h = createHash("sha256").update(`${PROJECTION}/${MAP_VERSION}\n`);
  for (const f of [...files].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) h.update(`${f.rel}\0${f.size}\0${f.modified}\n`);
  return h.digest("hex").slice(0, 32);
}
