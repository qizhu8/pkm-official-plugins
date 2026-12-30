/** WAV in and out: PCM 16 bit, one channel. */
export interface Pcm { pcm: Buffer; rate: number; /** Who spoke: an id of `pkm.speech voices`. */ voice?: string }
export function toWav({ pcm, rate }: Pcm): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
export function fromWav(b: Buffer): Pcm {
  if (b.length < 44 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") throw new Error("not a WAV file");
  let channels = 0, rate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString("latin1", at, at + 4), size = Math.min(b.readUInt32LE(at + 4), b.length - at - 8), body = b.subarray(at + 8, at + 8 + size);
    if (id === "fmt ") {
      if (body.readUInt16LE(14) !== 16) throw new Error("the WAV file must be PCM with 16 bits");
      channels = body.readUInt16LE(2); rate = body.readUInt32LE(4);
    } else if (id === "data" && channels) {
      if (channels === 1) return { pcm: Buffer.from(body.subarray(0, body.length & ~1)), rate };
      const n = Math.floor(body.length / 2 / channels), pcm = Buffer.alloc(n * 2);
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < channels; c++) s += body.readInt16LE((i * channels + c) * 2); pcm.writeInt16LE(Math.round(s / channels), i * 2); }
      return { pcm, rate };
    }
    at += 8 + size + (size & 1);
  }
  throw new Error("the WAV file has no sound");
}
export const msOf = ({ pcm, rate }: Pcm) => pcm.length / 2 / rate * 1000;
export function louder({ pcm, rate }: Pcm, gain: number): Pcm {
  if (gain === 1) return { pcm, rate };
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i + 1 < pcm.length; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i) * gain))), i);
  return { pcm: out, rate };
}
/** Another rate. Going down, each new sample is the mean of what falls into it, which also keeps high tones out. */
export function resample({ pcm, rate }: Pcm, to: number): Buffer {
  const length = pcm.length >> 1, step = rate / to, n = Math.floor(length / step), out = Buffer.alloc(n * 2), last = length - 1;
  for (let i = 0; i < n; i++) {
    const x = i * step, a = Math.min(last, Math.floor(x));
    if (step > 1) { const end = Math.min(length, Math.max(a + 1, Math.floor(x + step))); let sum = 0; for (let j = a; j < end; j++) sum += pcm.readInt16LE(j * 2); out.writeInt16LE(Math.round(sum / (end - a)), i * 2); }
    else { const f = x - a; out.writeInt16LE(Math.round(pcm.readInt16LE(a * 2) * (1 - f) + pcm.readInt16LE(Math.min(last, a + 1) * 2) * f), i * 2); }
  }
  return out;
}
