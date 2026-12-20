/**
 * The residual re-ranker: a bounded linear model on top of the L1 order.
 *
 *   score(c) = −ln(L1 rank) + λ · tanh(w · x(c))
 *
 * With w = 0 the order is exactly the L1 order (ties keep the L1 rank), so an untrained or rolled-back model never
 * changes results; tanh bounds how far a learned correction can move a document (λ = 2 lifts rank 7 above rank 1 at
 * most). Training replays the retained, attributed searches from scratch (no stale gradients): a multi-positive
 * listwise softmax loss (used documents above the rest, without claiming the rest is irrelevant) plus a pairwise
 * term for explicit negatives (thumbs down, complete judgments), L2-regularized, weights clamped to ±4.
 */
import { type Features } from "./features.js";

export const LAMBDA = 2;
const MAX_WEIGHT = 4;

export interface Weights { [feature: string]: number }

/** One attributed search, ready for training or evaluation. */
export interface Example { id: string; features: Features[]; ranks: number[]; gains: number[]; negative: boolean[] }

const tanh = Math.tanh;
const dot = (w: Weights, x: Features) => { let z = 0; for (const [k, v] of x) z += (w[k] ?? 0) * v; return z; };

export function scores(w: Weights | null, features: Features[], ranks: number[]): number[] {
  return ranks.map((r, i) => -Math.log(Math.max(1, r)) + (w ? LAMBDA * tanh(dot(w, features[i])) : 0));
}

/** Candidate indices, best first (ties: the L1 rank). */
export function order(w: Weights | null, features: Features[], ranks: number[]): number[] {
  const s = scores(w, features, ranks);
  return ranks.map((_, i) => i).sort((a, b) => s[b] - s[a] || ranks[a] - ranks[b]);
}

/** Reciprocal rank of the first used document in `ordered` (indices); 0 when none is listed. */
export function reciprocalRank(ordered: number[], gains: number[]): number {
  const at = ordered.findIndex(i => gains[i] > 0);
  return at < 0 ? 0 : 1 / (at + 1);
}

export interface Evaluation { queries: number; mrr: number; hitsAt1: number }

export function evaluate(w: Weights | null, examples: Example[]): Evaluation {
  if (!examples.length) return { queries: 0, mrr: 0, hitsAt1: 0 };
  let mrr = 0, hits = 0;
  for (const e of examples) {
    const rr = reciprocalRank(order(w, e.features, e.ranks), e.gains);
    mrr += rr; hits += rr === 1 ? 1 : 0;
  }
  return { queries: examples.length, mrr: mrr / examples.length, hitsAt1: hits / examples.length };
}

/** Deterministic PRNG (mulberry32) for the example order. */
function prng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface TrainOptions {
  epochs?: number; learningRate?: number; l2?: number; seed?: number;
  /** Cooperative CPU budget: called between examples; resolves when the trainer may continue, false to stop. */
  pace?: () => Promise<boolean> | boolean;
}

export interface TrainResult { weights: Weights; epochs: number; examples: number; stopped: boolean; loss: number }

export async function train(examples: Example[], options: TrainOptions = {}): Promise<TrainResult> {
  const epochs = options.epochs ?? 12, l2 = options.l2 ?? 1e-3, rate0 = options.learningRate ?? 0.3;
  const usable = examples.filter(e => e.gains.some(g => g > 0) && e.features.length > 1);
  const w: Weights = {};
  const random = prng(options.seed ?? 1);
  const indices = usable.map((_, i) => i);
  let done = 0, stopped = false, loss = 0;
  outer: for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = indices.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [indices[i], indices[j]] = [indices[j], indices[i]]; }
    const rate = rate0 / (1 + epoch * 0.25);
    const snapshot = { ...w };
    loss = 0;
    for (const index of indices) {
      if (options.pace && !(await options.pace())) { stopped = true; Object.keys(w).forEach(k => delete w[k]); Object.assign(w, snapshot); break outer; }
      loss += step(w, usable[index], rate, l2);
    }
    done = epoch + 1;
  }
  for (const k of Object.keys(w)) if (Math.abs(w[k]) < 1e-9) delete w[k];
  return { weights: w, epochs: done, examples: usable.length, stopped, loss: usable.length ? loss / usable.length : 0 };
}

/** One SGD step on one search; returns its loss. */
function step(w: Weights, e: Example, rate: number, l2: number): number {
  const z = e.features.map(x => dot(w, x));
  const s = e.ranks.map((r, i) => -Math.log(Math.max(1, r)) + LAMBDA * tanh(z[i]));
  const max = Math.max(...s);
  const exp = s.map(v => Math.exp(v - max));
  const total = exp.reduce((a, b) => a + b, 0);
  const positive = e.gains.map((g, i) => (g > 0 ? g * exp[i] : 0));
  const positiveTotal = positive.reduce((a, b) => a + b, 0);
  const grad = s.map((_, i) => exp[i] / total - positive[i] / positiveTotal);
  let loss = -Math.log(positiveTotal / total);
  e.gains.forEach((g, p) => {
    if (g <= 0) return;
    e.negative.forEach((neg, n) => {
      if (!neg) return;
      const margin = s[p] - s[n];
      const sig = 1 / (1 + Math.exp(margin));
      loss += Math.log1p(Math.exp(-margin));
      grad[p] -= sig; grad[n] += sig;
    });
  });
  const updates = new Map<string, number>();
  e.features.forEach((x, i) => {
    if (!grad[i]) return;
    const dz = grad[i] * LAMBDA * (1 - tanh(z[i]) ** 2);
    for (const [k, v] of x) updates.set(k, (updates.get(k) ?? 0) + dz * v);
  });
  for (const [k, g] of updates) {
    const next = (w[k] ?? 0) - rate * (g + l2 * (w[k] ?? 0));
    w[k] = Math.max(-MAX_WEIGHT, Math.min(MAX_WEIGHT, next));
  }
  return loss;
}
