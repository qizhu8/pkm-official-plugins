/**
 * Silero VAD 5 (MIT, snakers4/silero-vad) in plain JavaScript: whether somebody speaks in a piece of 32 ms. Its numbers come with the plugin
 * (`assets/silero-vad.f16`, made by bench/vad-weights.py), so this computer can find sentences without any download when another one of his listens.
 * Its probabilities are those of the published model (at most 0.001 apart), and 99 % of its answers those of sherpa-onnx (bench/vad.mjs).
 */
import fs from "node:fs";

const WINDOW = 512, CONTEXT = 64, HOP = 128, FFT = 256, BINS = 129, STATE = 128;
interface Conv { from: number; to: number; stride: number; w: Float32Array; b: Float32Array }
export interface Weights { basis: Float32Array; convs: Conv[]; w: Float32Array; r: Float32Array; b: Float32Array; out: Float32Array; bias: number }

const half = (h: number) => { const e = h >> 10 & 31, m = h & 1023, s = h & 0x8000 ? -1 : 1; return s * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); };
export function weightsOf(file: string): Weights {
  const raw = fs.readFileSync(file), all = Float32Array.from({ length: raw.length >> 1 }, (_, i) => half(raw.readUInt16LE(i * 2)));
  let at = 0;
  const take = (n: number) => all.subarray(at, at += n), conv = (from: number, to: number, stride: number): Conv => ({ from, to, stride, w: take(to * from * 3), b: take(to) });
  const out = { basis: take(BINS * 2 * FFT), convs: [conv(BINS, 128, 1), conv(128, 64, 2), conv(64, 64, 2), conv(64, 128, 1)], w: take(4 * STATE * STATE), r: take(4 * STATE * STATE), b: take(8 * STATE), out: take(STATE), bias: take(1)[0] };
  if (at !== all.length) throw new Error("silero-vad.f16 is damaged");
  return out;
}
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** One microphone. `voice`: the smoothing of sherpa-onnx with the settings of `detector` (main.ts). */
export class Silero {
  private readonly input = new Float32Array(CONTEXT + WINDOW + CONTEXT);
  private h = new Float32Array(STATE);
  private c = new Float32Array(STATE);
  private at = 0;
  private from = 0;
  private quiet = 0;
  private on = false;
  constructor(private readonly weights: Weights, private readonly threshold = 0.5, /** So long it must last, and so long it must be quiet. */ private readonly least = 3 * WINDOW, private readonly rest = 2 * WINDOW) {}

  probability(window: Float32Array): number {
    const { basis, convs, w, r, b, out, bias } = this.weights, x = this.input, end = CONTEXT + WINDOW;
    x.copyWithin(0, WINDOW, end);
    x.set(window, CONTEXT);
    // The end is mirrored, as the model was trained.
    for (let i = 0; i < CONTEXT; i++) x[end + i] = x[end - 2 - i];
    let frames = (x.length - FFT) / HOP + 1, now = new Float32Array(BINS * frames);
    for (let k = 0; k < BINS; k++) for (let t = 0; t < frames; t++) {
      let re = 0, im = 0;
      const p = k * FFT, q = (k + BINS) * FFT, s = t * HOP;
      for (let i = 0; i < FFT; i++) { const v = x[s + i]; re += basis[p + i] * v; im += basis[q + i] * v; }
      now[k * frames + t] = Math.sqrt(re * re + im * im);
    }
    for (const c of convs) {
      const n = Math.floor((frames - 1) / c.stride) + 1, next = new Float32Array(c.to * n);
      for (let o = 0; o < c.to; o++) for (let t = 0; t < n; t++) {
        let sum = c.b[o];
        for (let i = 0; i < c.from; i++) { const p = (o * c.from + i) * 3, m = i * frames + t * c.stride; if (t) sum += c.w[p] * now[m - 1]; sum += c.w[p + 1] * now[m]; if (t * c.stride + 1 < frames) sum += c.w[p + 2] * now[m + 1]; }
        next[o * n + t] = sum > 0 ? sum : 0;
      }
      now = next; frames = n;
    }
    // One step of the LSTM; the gates stand in the order in, out, forget, new.
    const gate = (g: number, j: number) => { const row = (g * STATE + j) * STATE; let sum = b[g * STATE + j] + b[(4 + g) * STATE + j]; for (let i = 0; i < STATE; i++) sum += w[row + i] * now[i] + r[row + i] * this.h[i]; return sum; };
    const h = new Float32Array(STATE), c = new Float32Array(STATE);
    let sum = bias;
    for (let j = 0; j < STATE; j++) {
      c[j] = sigmoid(gate(2, j)) * this.c[j] + sigmoid(gate(0, j)) * Math.tanh(gate(3, j));
      h[j] = sigmoid(gate(1, j)) * Math.tanh(c[j]);
      if (h[j] > 0) sum += out[j] * h[j];
    }
    this.h = h; this.c = c;
    return sigmoid(sum);
  }

  voice(window: Float32Array): boolean {
    const p = this.probability(window), { threshold, least } = this;
    this.at += WINDOW;
    if (p > threshold) {
      this.quiet = 0;
      if (this.on) return true;
      if (!this.from) { this.from = this.at; return false; }
      return this.on = this.at - this.from >= least;
    }
    if (!this.on) { this.from = 0; return false; }
    if (p > threshold - 0.15) return true;
    this.quiet ||= this.at;
    if (this.at - this.quiet < this.rest) return true;
    this.from = this.quiet = 0;
    return this.on = false;
  }
}
