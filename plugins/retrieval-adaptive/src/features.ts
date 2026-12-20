/**
 * Feature vectors for the residual re-ranker.
 *
 * A candidate is one L1 result as the router saw it: its position in the served L1 order and, per retrieval path
 * (`lexical` = Exact + BM25 or grep, `dense` = a local embedding model, or any other level a backend reports), that
 * backend's own rank and score. Features are sparse `name → value` pairs; a model's weights are keyed by the same names,
 * so a path that appears later (dense) only adds features. Document and query identities enter only as salted hashes.
 */
import { createHash } from "node:crypto";

export const FEATURE_SPEC = "f1";
export const HASH_BUCKETS = 4096;
/** Paths with a fixed slot, so a missing one is an explicit signal ("dense did not find it"). */
export const KNOWN_LEVELS = ["lexical", "dense"] as const;

export interface LevelSignal { rank: number; score: number }

/** One L1 candidate (`pkm.retrieval.reranker` v1). `levels` or the router's `features` object carry per-path signals. */
export interface Candidate {
  skill_id: string; source_id: string; content_type: string;
  /** 1-based position in the router's L1 order (after fusion and source priority). */
  rank: number;
  score?: number;
  levels?: Record<string, LevelSignal>;
  /** The router's per-hit features (`{ lexical: {rank, score, backend} | null, dense: {rank, score, …} | null, … }`). */
  features?: Record<string, unknown>;
  evidence?: { matched_field?: string; match?: string };
  /** L1 engine routes that found it (`exact`, `bm25`). */
  routes?: string[];
  priority?: string;
  category?: string;
  private?: boolean;
}

/** What is kept of a query: salted token hashes and its shape, never the text. */
export interface QueryInfo { tokens: string[]; intent: string; length: number; exactTerms: number }

/** A stored candidate: the same signals, the document identity replaced by a salted hash. */
export interface StoredCandidate {
  d: string; rank: number; type: string; levels: Record<string, LevelSignal>;
  field?: string; match?: string; routes?: string[]; priority?: string;
}

export type Features = Map<string, number>;

export const saltedHash = (salt: string, value: string) => createHash("sha256").update(salt).update("\0").update(value).digest("hex").slice(0, 16);

/** FNV-1a 32 of already salted hashes: the bucket of a memorization feature. */
function bucket(...parts: string[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) for (let i = 0; i < part.length; i++) { h ^= part.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h % HASH_BUCKETS;
}

export function queryInfo(salt: string, query: string, intent?: string, exactTerms = 0, preHashed?: unknown[]): QueryInfo {
  if (preHashed) {
    const tokens = [...new Set(preHashed.slice(0, 16).map(t => saltedHash(salt, `h:${String(t)}`)))];
    return { tokens, intent: intent || "semantic", length: preHashed.length, exactTerms };
  }
  const words = (query.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, 16);
  return { tokens: [...new Set(words.map(w => saltedHash(salt, `t:${w}`)))], intent: intent || (exactTerms ? "hybrid" : "semantic"), length: words.length, exactTerms };
}

const signal = (value: any): LevelSignal | null =>
  value && Number.isFinite(Number(value.rank)) && Number(value.rank) >= 1 && Number.isFinite(Number(value.score ?? 0))
    ? { rank: Number(value.rank), score: Number(value.score ?? 0) } : null;

/** Per-path signals of a candidate, from `levels` or from the router's `features` object. */
export function levelsOf(c: Candidate): Record<string, LevelSignal> {
  const out: Record<string, LevelSignal> = {};
  for (const [level, s] of Object.entries(c.levels ?? {})) { const v = signal(s); if (v) out[level] = v; }
  for (const level of KNOWN_LEVELS) if (!out[level]) { const v = signal(c.features?.[level]); if (v) out[level] = v; }
  return out;
}

export function storeCandidate(salt: string, c: Candidate): StoredCandidate {
  return { d: saltedHash(salt, `d:${c.source_id}`), rank: c.rank, type: String(c.content_type || "unknown"), levels: levelsOf(c),
    ...(c.evidence?.matched_field ? { field: String(c.evidence.matched_field) } : {}), ...(c.evidence?.match ? { match: String(c.evidence.match) } : {}),
    ...(c.routes?.length ? { routes: c.routes.slice(0, 4).map(String) } : {}),
    ...(c.priority && c.priority !== "normal" ? { priority: String(c.priority) } : {}) };
}

const lengthBucket = (n: number) => (n <= 1 ? "1" : n <= 3 ? "2-3" : n <= 7 ? "4-7" : "8+");

/** The feature vector of every candidate of one search (scores normalized within the list, per path). */
export function featurize(query: QueryInfo, list: StoredCandidate[]): Features[] {
  const maxScore: Record<string, number> = {};
  for (const c of list) for (const [level, s] of Object.entries(c.levels)) maxScore[level] = Math.max(maxScore[level] ?? 0, Math.abs(s.score));
  const levels = [...new Set([...KNOWN_LEVELS, ...list.flatMap(c => Object.keys(c.levels))])];
  const answering = levels.filter(l => list.some(c => c.levels[l]));
  const tokens = query.tokens.slice(0, 8);
  const norm = 1 / Math.sqrt(1 + tokens.length);
  return list.map(c => {
    const f: Features = new Map();
    const add = (name: string, value: number) => { if (value) f.set(name, (f.get(name) ?? 0) + value); };
    add("base:rr", 1 / c.rank);
    let agreeing = 0;
    for (const level of answering) {
      const s = c.levels[level];
      if (!s) { add(`level:${level}:missing`, 1); continue; }
      agreeing++;
      add(`level:${level}:rr`, 1 / Math.max(1, s.rank));
      add(`level:${level}:score`, maxScore[level] ? s.score / maxScore[level] : 0);
      add(`intent:${query.intent}:level:${level}:rr`, 1 / Math.max(1, s.rank));
    }
    if (answering.length > 1) add("levels:agree", agreeing / answering.length);
    if (c.field) add(`ev:field:${c.field}`, 1);
    if (c.match) add(`ev:match:${c.match}`, 1);
    for (const r of c.routes ?? []) add(`route:${r}`, 1);
    add(`type:${c.type}`, 1);
    if (c.priority) add(`priority:${c.priority}`, 1);
    add(`qlen:${lengthBucket(query.length)}:base:rr`, 1 / c.rank);
    // Memorized usage: this document overall, and this document for these query words (salted hash buckets).
    add(`h:d:${bucket("d", c.d)}`, norm);
    for (const t of tokens) add(`h:td:${bucket(t, c.d)}`, norm);
    return f;
  });
}
