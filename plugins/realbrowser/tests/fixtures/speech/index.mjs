// A fake text-to-speech provider (pkm.speech v1 synthesize → 16-bit mono WAV, base64): an 880 Hz tone per text.
function tone(seconds, rate = 24_000) {
  const n = Math.round(seconds * rate), pcm = Buffer.alloc(n * 2), h = Buffer.alloc(44);
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 880 * i / rate) * 0.5 * 32767), i * 2);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export default {
  capabilities: {
    "pkm.speech": {
      synthesize: p => ({ format: "wav", base64: tone(Math.min(3, 0.1 * String(p?.text ?? "").length)).toString("base64") }),
    },
  },
};
