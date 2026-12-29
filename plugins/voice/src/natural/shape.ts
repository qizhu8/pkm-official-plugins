/**
 * The sound of a model that makes it piece by piece: silence at the ends cut, faster or slower, and an end when a sentence
 * takes longer than its text can (such models sometimes do not stop).
 */
import { weigh } from "../core/language.js";

/** About how long a text takes to say, slowly. Digits are words: "2026" is one word to `weigh`, but four to six syllables. */
export const about = (text: string) => 500 + weigh(text) * 230 + (text.match(/\d/g)?.length ?? 0) * 260 + (text.match(/[A-Z]{2,}/g)?.join("").length ?? 0) * 200;
/** Longer than this is no reading of the text any more. */
export const longest = (text: string) => Math.round(about(text) * 1.9 + 1200);
/** So long nobody pauses inside a sentence. */
const STUCK_MS = 2000;
const LOUD = 0.008 * 32768;

/** Cuts the silence before and after, keeps the pauses inside. */
export class Trim {
  private started = false;
  private quiet: Buffer[] = [];
  private quietBytes = 0;
  constructor(private readonly rate: number) {}
  private bytes(ms: number) { return Math.round(this.rate * ms / 1000) * 2; }
  /** Silent for so long that nothing more will come. */
  get stuck() { return this.quietBytes > this.bytes(STUCK_MS); }
  /** A pause that may be the end or may go on: made, but not given out yet. */
  get waitingMs() { return this.started ? this.quietBytes / 2 / this.rate * 1000 : 0; }
  push(pcm: Buffer): Buffer {
    let first = -1, last = -1;
    for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > LOUD) { if (first < 0) first = i; last = i; }
    if (last < 0) { this.quiet.push(pcm); this.quietBytes += pcm.length; if (!this.started) this.keep(this.bytes(20)); return Buffer.alloc(0); }
    const from = this.started ? 0 : Math.max(0, first - this.bytes(20)), before = this.quiet;
    this.quiet = [pcm.subarray(last + 2)]; this.quietBytes = pcm.length - last - 2;
    const lead = this.started ? before : first < this.bytes(20) ? before : [];
    this.started = true;
    return Buffer.concat([...lead, pcm.subarray(from, last + 2)]);
  }
  private keep(n: number) { const all = Buffer.concat(this.quiet); this.quiet = [all.subarray(Math.max(0, all.length - n))]; this.quietBytes = this.quiet[0].length; }
  /** The gap after a sentence, as a speaker leaves it. */
  end(gapMs = 260): Buffer { return Buffer.concat([Buffer.concat(this.quiet).subarray(0, this.bytes(40)), Buffer.alloc(this.bytes(gapMs))]); }
}

/** Another speed at the same pitch: short pieces are laid over each other where they fit best (WSOLA). */
export class Stretch {
  private input = new Float32Array(0);
  private at = 0;
  private tail: Float32Array | null = null;
  private readonly half: number;
  private readonly seek: number;
  constructor(rate: number, private readonly speed: number) { this.half = Math.round(rate * 0.016); this.seek = Math.round(rate * 0.008); }
  push(pcm: Buffer): Buffer {
    if (this.speed === 1) return pcm;
    const more = new Float32Array(this.input.length + (pcm.length >> 1));
    more.set(this.input); for (let i = 0; i < pcm.length >> 1; i++) more[this.input.length + i] = pcm.readInt16LE(i * 2);
    this.input = more;
    const out: Float32Array[] = [], { half, seek } = this;
    for (;;) {
      const want = Math.round(this.at);
      if (want + seek + half * 2 > this.input.length) break;
      let from = want;
      if (this.tail) {
        let best = -Infinity;
        for (let d = Math.max(0, want - seek); d <= want + seek; d += 2) {
          let dot = 0, power = 1;
          for (let i = 0; i < half; i += 3) { const x = this.input[d + i]; dot += x * this.tail[i]; power += x * x; }
          const score = dot / Math.sqrt(power);
          if (score > best) { best = score; from = d; }
        }
      }
      const piece = this.input.slice(from, from + half);
      if (this.tail) for (let i = 0; i < half; i++) { const f = i / half; piece[i] = this.tail[i] * (1 - f) + piece[i] * f; }
      out.push(piece);
      this.tail = this.input.slice(from + half, from + half * 2);
      this.at += half * this.speed;
    }
    const drop = Math.max(0, Math.round(this.at) - seek);
    this.input = this.input.slice(drop); this.at -= drop;
    return int16(out);
  }
  end(): Buffer { const t = this.tail; this.tail = null; return t && this.speed !== 1 ? int16([t]) : Buffer.alloc(0); }
}
function int16(parts: Float32Array[]): Buffer {
  const out = Buffer.alloc(parts.reduce((n, p) => n + p.length, 0) * 2);
  let at = 0;
  for (const p of parts) for (const x of p) { out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x))), at); at += 2; }
  return out;
}

const STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const TURN = [-1, -1, -1, -1, 2, 4, 6, 8];
/** The recorded samples in `assets/`: IMA ADPCM, 4 bits a value, one channel (written by bench/natural.mjs). */
/** Where the coder stands: kept between the pieces of one sound. */
export interface Coder { value: number; index: number }
export function fromAdpcm(data: Buffer, at: Coder = { value: 0, index: 0 }): Buffer {
  const out = Buffer.alloc(data.length * 4);
  let { value, index } = at;
  for (let i = 0; i < data.length * 2; i++) {
    const code = i & 1 ? data[i >> 1] >> 4 : data[i >> 1] & 15, step = STEPS[index];
    const delta = (step >> 3) + (code & 1 ? step >> 2 : 0) + (code & 2 ? step >> 1 : 0) + (code & 4 ? step : 0);
    value = Math.max(-32768, Math.min(32767, code & 8 ? value - delta : value + delta));
    index = Math.max(0, Math.min(88, index + TURN[code & 7]));
    out.writeInt16LE(value, i * 2);
  }
  at.value = value; at.index = index;
  return out;
}
export function toAdpcm(pcm: Buffer, at: Coder = { value: 0, index: 0 }): Buffer {
  const out = Buffer.alloc(pcm.length >> 2);
  let { value, index } = at;
  for (let i = 0; i < out.length * 2; i++) {
    const step = STEPS[index], d = pcm.readInt16LE(i * 2) - value;
    let left = Math.abs(d), code = d < 0 ? 8 : 0, delta = step >> 3;
    if (left >= step) { code |= 4; left -= step; delta += step; }
    if (left >= step >> 1) { code |= 2; left -= step >> 1; delta += step >> 1; }
    if (left >= step >> 2) { code |= 1; delta += step >> 2; }
    value = Math.max(-32768, Math.min(32767, code & 8 ? value - delta : value + delta));
    index = Math.max(0, Math.min(88, index + TURN[code & 7]));
    out[i >> 1] |= i & 1 ? code << 4 : code;
  }
  at.value = value; at.index = index;
  return out;
}
