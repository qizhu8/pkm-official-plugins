// The same as `trying.ts` of @pkm/sdk 1.125, which the SDK of this repository does not have yet: take it from there once it does.
/**
 * Choosing between ways when it is not certain which is best (Thompson sampling), written once for everything that chooses: a retrieval model, a small
 * language model, one of several Actions for the same job, the mouse or an API. For each way one draw is made from what is known of it, and the best draw
 * is taken: what is proven is taken nearly always, what is hardly known gets its turn, and what turned out badly gets one less and less often.
 * No list of cases, no rate to set. No I/O: whoever uses it keeps the figures (`pkm.decide` does, for all).
 *
 * What harms (deletes, sends, pays, cannot be undone) is never tried out: `harm`. And where a wrong try costs the user something, `least` keeps a way out
 * until it is likely enough to be good.
 */
export interface Tried { /** Right and wrong so far, old ones counting less. */ good: number; bad: number; /** Milliseconds and credits of one time, smoothed. */ ms?: number; cost?: number; at?: number }
export interface Way { id: string; tried?: Tried; /** What is believed before it was tried, as so many cases: { good: 3, bad: 1 }. */ believed?: { good: number; bad: number }; /** Deletes, sends, pays or cannot be undone. */ harm?: boolean }
export interface TryOptions {
  random?: () => number; /** What one thousand milliseconds and one credit are worth, in parts of being right (0.02: a second costs two points of a hundred). */ perSecond?: number; perCredit?: number;
  /** A way whose chance to be right is likely below this is not tried on the user. */ least?: number; now?: number; halfLifeDays?: number;
}
export interface Taken { id: string; /** The draw, less what it costs. */ worth: number; /** How often it is expected to be right. */ right: number; /** Another one is expected to be better: this is a try. */ tries: boolean }

const DAY = 86_400_000, HALF_LIFE = 45;
function normal(random: () => number): number { let u = 0; while (u === 0) u = random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random()); }
/** Marsaglia and Tsang. */
function gamma(shape: number, random: () => number): number {
  if (shape < 1) return gamma(shape + 1, random) * Math.max(random(), 1e-12) ** (1 / shape);
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) { const x = normal(random), v = (1 + c * x) ** 3; if (v > 0 && Math.log(Math.max(random(), 1e-300)) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; }
}
export function betaDraw(a: number, b: number, random: () => number = Math.random): number { const x = gamma(a, random), y = gamma(b, random); return x / (x + y); }

/** What is known now: a case of long ago counts less, so a way that became better or worse is found out again. */
export function aged(t: Tried | undefined, now = Date.now(), halfLifeDays = HALF_LIFE): { good: number; bad: number } {
  const by = t?.at !== undefined ? 0.5 ** (Math.max(0, now - t.at) / (halfLifeDays * DAY)) : 1;
  return { good: (t?.good ?? 0) * by, bad: (t?.bad ?? 0) * by };
}
/** One more case. `ok` may be between: half right is 0.5. */
export function learned(t: Tried | undefined, o: { ok: number | boolean; ms?: number; cost?: number }, now = Date.now(), halfLifeDays = HALF_LIFE): Tried {
  const was = aged(t, now, halfLifeDays), ok = Math.min(1, Math.max(0, Number(o.ok))), mix = (a: number | undefined, b: number | undefined) => b === undefined ? a : a === undefined ? b : a * 0.8 + b * 0.2;
  const ms = mix(t?.ms, o.ms), cost = mix(t?.cost, o.cost);
  return { good: was.good + ok, bad: was.bad + 1 - ok, at: now, ...(ms !== undefined ? { ms } : {}), ...(cost !== undefined ? { cost } : {}) };
}
/** Which way is taken this time; null: none may be. */
export function take(ways: Way[], o: TryOptions = {}): Taken | null {
  const random = o.random ?? Math.random, now = o.now ?? Date.now();
  const all = ways.filter(w => !w.harm).map(w => {
    const k = aged(w.tried, now, o.halfLifeDays), a = 1 + (w.believed?.good ?? 0) + k.good, b = 1 + (w.believed?.bad ?? 0) + k.bad, right = a / (a + b), price = (w.tried?.ms ?? 0) / 1000 * (o.perSecond ?? 0) + (w.tried?.cost ?? 0) * (o.perCredit ?? 0);
    // Likely below the least that is asked: even with two deviations in its favour it does not reach it.
    const out = o.least !== undefined && right + 2 * Math.sqrt(right * (1 - right) / (a + b + 1)) < o.least;
    return { id: w.id, right, price, out, worth: betaDraw(a, b, random) - price };
  }).filter(w => !w.out);
  if (!all.length) return null;
  const best = all.reduce((x, y) => y.worth > x.worth ? y : x), usual = all.reduce((x, y) => y.right - y.price > x.right - x.price ? y : x);
  return { id: best.id, worth: best.worth, right: best.right, tries: best.id !== usual.id };
}
