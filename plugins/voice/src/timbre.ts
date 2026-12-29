/**
 * Another person out of the same voice, by signal processing alone: how high it speaks (pitch) and how large the speaker is
 * (formants, the resonances of throat and mouth) are changed separately, then the balance of low and high tones. Fixed
 * numbers for each voice, so an id always sounds the same.
 *
 * Pitch by laying the single periods of the voice closer together or further apart (TD-PSOLA), which keeps the formants;
 * formants by playing it at another rate, which moves both, with the pitch corrected beforehand.
 */
import type { Pcm } from "./wav.js";

export interface Timbre { /** 1: as it is; 0.6: a woman's voice becomes a man's. */ pitch: number; /** Below 1: a larger person. */ formants: number; /** Decibels more (or less) below about 500 Hz. */ warm?: number; /** How fast it is made, against the usual. */ pace?: number }

const LOWEST = 90, HIGHEST = 420, STEP = 0.01;
/** The length of a period for each 10 ms, 0 where nothing vibrates. Autocorrelation at 4 kHz, with the smoothest way through the candidates. */
function periods(x: Float32Array, rate: number): Float32Array {
  const down = Math.max(1, Math.floor(rate / 4000)), low = new Float32Array(Math.floor(x.length / down)), r = rate / down;
  for (let i = 0; i < low.length; i++) { let s = 0; for (let j = 0; j < down; j++) s += x[i * down + j]; low[i] = s / down; }
  const from = Math.floor(r / HIGHEST), to = Math.ceil(r / LOWEST), size = Math.round(r * 0.03), hop = r * STEP, frames = Math.max(0, Math.floor((low.length - size - to) / hop));
  type Way = { lag: number; cost: number; back: number };
  const all: Way[][] = [];
  for (let f = 0; f < frames; f++) {
    const at = Math.round(f * hop), found: Way[] = [];
    let e0 = 1e-9; for (let i = 0; i < size; i++) e0 += low[at + i] ** 2;
    const score = new Float32Array(to + 2);
    for (let lag = from - 1; lag <= to; lag++) { let dot = 0, e = 1e-9; for (let i = 0; i < size; i++) { dot += low[at + i] * low[at + lag + i]; e += low[at + lag + i] ** 2; } score[lag] = dot / Math.sqrt(e0 * e); }
    for (let lag = from; lag < to; lag++) if (score[lag] > 0.45 && score[lag] >= score[lag - 1] && score[lag] > score[lag + 1]) {
      const a = score[lag - 1], b = score[lag], c = score[lag + 1], fine = lag + (a - c) / (2 * (a - 2 * b + c) || 1);
      // A little against long periods: twice the period fits as well as the period.
      found.push({ lag: fine, cost: 1 - b + 0.12 * Math.log2(lag / from), back: -1 });
    }
    found.push({ lag: 0, cost: e0 / size < 1e-7 ? 0.1 : 0.62, back: -1 });
    const before = all[f - 1];
    if (before) for (const w of found) { let best = Infinity; before.forEach((b, i) => { const c = b.cost + (w.lag && b.lag ? 1.2 * Math.abs(Math.log2(w.lag / b.lag)) : w.lag || b.lag ? 0.25 : 0); if (c < best) { best = c; w.back = i; } }); w.cost += best; }
    all.push(found);
  }
  const out = new Float32Array(Math.ceil(x.length / rate / STEP) + 1);
  let i = all.length ? all[all.length - 1].reduce((b, w, n, a) => w.cost < a[b].cost ? n : b, 0) : 0;
  for (let f = all.length - 1; f >= 0; f--) { out[f] = all[f][i].lag * down; i = all[f][i].back; }
  return out;
}
/** Marks at the same place of each period; every 5 ms where nothing vibrates. */
function marks(x: Float32Array, rate: number): { at: number; period: number; voiced: boolean }[] {
  const p = periods(x, rate), out: { at: number; period: number; voiced: boolean }[] = [], quiet = Math.round(rate * 0.005);
  const of = (i: number) => p[Math.min(p.length - 1, Math.max(0, Math.round(i / rate / STEP - 1.5)))];
  for (let i = 0; i < x.length;) {
    const period = of(i);
    if (!period) { out.push({ at: i, period: quiet, voiced: false }); i += quiet; continue; }
    const last = out[out.length - 1], follows = last?.voiced;
    // Where the wave looks most like it did around the last mark; the first one sits on the highest point.
    const want = follows ? last.at + period : i + period / 2, room = follows ? period * 0.2 : period / 2, half = Math.round(period / 2);
    let best = -Infinity, at = Math.round(want);
    for (let c = Math.max(0, Math.round(want - room)); c <= Math.min(x.length - 1, want + room); c++) {
      let s = 0;
      if (!follows) s = x[c]; else for (let k = -half; k <= half; k += 2) s += (x[c + k] ?? 0) * (x[last.at + k] ?? 0);
      if (s > best) { best = s; at = c; }
    }
    if (last && at <= last.at) at = last.at + Math.max(1, Math.round(period));
    out.push({ at, period, voiced: true });
    i = at + Math.round(period * 0.6);
    // The next look is one period on, so this mark is not found again.
    if (i <= at) i = at + 1;
  }
  return out;
}
function shiftPitch(x: Float32Array, rate: number, by: number): Float32Array {
  if (Math.abs(by - 1) < 0.005) return x;
  const m = marks(x, rate), out = new Float32Array(x.length), weight = new Float32Array(x.length);
  let i = 0;
  for (let t = 0; t < x.length && m.length;) {
    while (i + 1 < m.length && Math.abs(m[i + 1].at - t) <= Math.abs(m[i].at - t)) i++;
    const { at, period, voiced } = m[i], half = Math.round(period), to = Math.round(t);
    for (let k = -half; k <= half; k++) { const a = at + k, b = to + k; if (a < 0 || b < 0 || a >= x.length || b >= x.length) continue; const w = 0.5 + 0.5 * Math.cos(Math.PI * k / half); out[b] += x[a] * w; weight[b] += w; }
    t += voiced ? period / by : period;
  }
  // Where periods lie close together it would be louder, where they are far apart the gap stays quiet, as it is in a low voice.
  for (let k = 0; k < out.length; k++) if (weight[k] > 1) out[k] /= weight[k];
  return out;
}
/** Another rate, with a short sinc. */
function stretch(x: Float32Array, step: number): Float32Array {
  const n = Math.floor(x.length / step), out = new Float32Array(n), cut = Math.min(1, 1 / step), wide = 12;
  for (let i = 0; i < n; i++) {
    const c = i * step, a = Math.ceil(c - wide), b = Math.floor(c + wide);
    let s = 0;
    for (let k = Math.max(0, a); k <= Math.min(x.length - 1, b); k++) { const d = (k - c) * Math.PI; s += x[k] * (d ? Math.sin(d * cut) / d : cut) * (0.5 + 0.5 * Math.cos(d / wide)); }
    out[i] = s;
  }
  return out;
}
/** More or less of the low tones (a shelf at 500 Hz). */
function shelf(x: Float32Array, rate: number, db: number) {
  const a = 10 ** (db / 40), w = 2 * Math.PI * 500 / rate, c = Math.cos(w), q = Math.sin(w) / 2 * Math.SQRT2 * 2 * Math.sqrt(a) / 2;
  const b0 = a * (a + 1 - (a - 1) * c + 2 * q), b1 = 2 * a * (a - 1 - (a + 1) * c), b2 = a * (a + 1 - (a - 1) * c - 2 * q), a0 = a + 1 + (a - 1) * c + 2 * q, a1 = -2 * (a - 1 + (a + 1) * c), a2 = a + 1 + (a - 1) * c - 2 * q;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = (b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
}
/** The same words by this other person. It lasts `1 / formants` as long: `lasts` tells the voice how much faster to speak. */
export function change({ pcm, rate }: Pcm, t: Timbre): Pcm {
  if (t.pitch === 1 && t.formants === 1 && !t.warm) return { pcm, rate };
  let x = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < x.length; i++) x[i] = pcm.readInt16LE(i * 2) / 32768;
  x = shiftPitch(x, rate, t.pitch / t.formants) as Float32Array<ArrayBuffer>;
  if (t.formants !== 1) x = stretch(x, t.formants) as Float32Array<ArrayBuffer>;
  if (t.warm) shelf(x, rate, t.warm);
  const out = Buffer.alloc(x.length * 2);
  for (let i = 0; i < x.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), i * 2);
  return { pcm: out, rate };
}
/** How fast the voice has to speak so that the changed sound has the wanted pace. */
export const lasts = (t: Timbre) => (t.pace ?? 1) / t.formants;
