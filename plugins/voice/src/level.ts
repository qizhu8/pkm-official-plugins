/**
 * All voices equally loud. Loudness as people hear it (ITU-R BS.1770, "LUFS": two filters, the pauses left out), one gain
 * for each voice, and a limiter so that nothing is cut off. A gain for each sentence alone would jump: a short "Yes." is
 * hard to measure. So a voice is judged by its last ten seconds together.
 */
import type { Pcm } from "./wav.js";

/** As loud as other speech on a computer (a call or a video is about -16 to -23). The volume in Settings comes after it. */
export const TARGET = -20;
const CEILING = 0.84, MOST_DB = 18, MEMORY_MS = 10_000;

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];
/** The two filters of BS.1770 for any rate: what the head does to high tones, and that low ones count little. */
function filters(rate: number): Biquad[] {
  const shelf = (): Biquad => { const f = 1681.974450955533, g = 3.999843853973347, q = 0.7071752369554196, k = Math.tan(Math.PI * f / rate), vh = 10 ** (g / 20), vb = vh ** 0.4996667741545416, a0 = 1 + k / q + k * k;
    return [(vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]; };
  const high = (): Biquad => { const f = 38.13547087602444, q = 0.5003270373238773, k = Math.tan(Math.PI * f / rate), a0 = 1 + k / q + k * k; return [1, -2, 1, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0]; };
  return [shelf(), high()];
}
const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
/** The power of each 400 ms (every 100 ms). A sound shorter than that is one block. */
function blocks({ pcm, rate }: Pcm): number[] {
  const n = pcm.length >> 1, x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = pcm.readInt16LE(i * 2) / 32768;
  for (const [b0, b1, b2, a1, a2] of filters(rate)) { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < n; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; } }
  const size = Math.min(n, Math.round(rate * 0.4)), step = Math.round(rate * 0.1), out: number[] = [];
  for (let at = 0; size > 0 && at + size <= n; at += step) { let s = 0; for (let i = at; i < at + size; i++) s += x[i] * x[i]; out.push(s / size); }
  return out;
}
/** Two gates: silence, and what is much quieter than the rest (pauses). */
function gated(powers: number[]): number {
  const loud = powers.filter(p => p > 0 && lufs(p) > -70), mean = (a: number[]) => a.reduce((n, p) => n + p, 0) / a.length;
  if (!loud.length) return -Infinity;
  const gate = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter(p => lufs(p) > gate)));
}
export const loudness = (sound: Pcm): number => gated(blocks(sound));

/** Louder by `gain`, but never over the ceiling: loud moments are turned down smoothly instead of being cut. */
export function limit({ pcm, rate }: Pcm, gain: number): Pcm {
  const n = pcm.length >> 1, size = Math.max(1, Math.round(rate * 0.004)), count = Math.ceil(n / size), out = Buffer.alloc(n * 2);
  const peaks = new Float64Array(count);
  for (let i = 0; i < n; i++) { const v = Math.abs(pcm.readInt16LE(i * 2)) / 32768 * gain, b = Math.floor(i / size); if (v > peaks[b]) peaks[b] = v; }
  // The gain at the edges of each 4 ms, low enough for both sides; it goes down within 12 ms and comes back within 120.
  const need = (b: number) => b < 0 || b >= count || peaks[b] <= CEILING ? 1 : CEILING / peaks[b], edge = new Float64Array(count + 1);
  for (let k = 0; k <= count; k++) edge[k] = Math.min(need(k - 1), need(k));
  for (let k = 1; k <= count; k++) edge[k] = Math.min(edge[k], edge[k - 1] + 1 / 30);
  for (let k = count - 1; k >= 0; k--) edge[k] = Math.min(edge[k], edge[k + 1] + 1 / 3);
  for (let i = 0; i < n; i++) { const b = Math.floor(i / size), f = (i - b * size) / size, g = gain * (edge[b] * (1 - f) + edge[b + 1] * f); out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * g))), i * 2); }
  return { pcm: out, rate };
}

/** Brings every voice to the same loudness. `voice`: which one this is. */
export class Leveler {
  private readonly heard = new Map<string, number[]>();
  level(voice: string, sound: Pcm): Pcm {
    const now = blocks(sound), all = [...this.heard.get(voice) ?? [], ...now].slice(-MEMORY_MS / 100), loud = gated(all);
    this.heard.set(voice, all);
    if (!Number.isFinite(loud)) return sound;
    return limit(sound, 10 ** (Math.max(-MOST_DB, Math.min(MOST_DB, TARGET - loud)) / 20));
  }
}
