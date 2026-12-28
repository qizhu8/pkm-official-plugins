// Stands in for dist/engine.js in tests: the same messages, a quiet tone instead of a voice, no model.
let rest = Buffer.alloc(0);
const send = (m, bytes = Buffer.alloc(0)) => { const j = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(8); h.writeUInt32LE(4 + j.length + bytes.length, 0); h.writeUInt32LE(j.length, 4); process.stdout.write(Buffer.concat([h, j, bytes])); };
process.stdin.on("data", chunk => {
  rest = Buffer.concat([rest, chunk]);
  while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32LE(0)) {
    const total = rest.readUInt32LE(0), j = rest.readUInt32LE(4), m = JSON.parse(rest.subarray(8, 8 + j).toString());
    rest = rest.subarray(4 + total);
    if (m.op === "init") send({ ev: "ready", ms: 1 });
    else if (m.op === "say") { const pcm = Buffer.alloc(16_000); for (let i = 0; i < 8000; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 5) * 500), i * 2); send({ ev: "sound", n: m.n, seq: 0, rate: 16_000, ms: 500, madeMs: 1 }, pcm); send({ ev: "said", n: m.n, parts: 1 }); }
  }
});
process.stdin.on("end", () => process.exit(0));
