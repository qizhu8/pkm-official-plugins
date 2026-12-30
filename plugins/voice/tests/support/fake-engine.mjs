// Stands in for dist/engine.js in tests: the same messages, a quiet tone instead of a voice, no model. Listening "hears"
// SAID (or what the test writes into said.json beside the models, once each, and else nothing), one after the other: with the button when it goes up (some words before that), without it after half a second of any sound.
const SAID = ["When is the meeting?", "Delete the old notes.", "Hello everybody.", "And tomorrow?"];
import fs from "node:fs";
import path from "node:path";
let file = "";
const told = () => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
const next = () => { const list = told(); if (!list) return SAID[heard++ % SAID.length]; const text = list.shift() ?? ""; fs.writeFileSync(file, JSON.stringify(list)); return text; };
let rest = Buffer.alloc(0), heard = 0;
const ears = new Map();
const send = (m, bytes = Buffer.alloc(0)) => { const j = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(8); h.writeUInt32LE(4 + j.length + bytes.length, 0); h.writeUInt32LE(j.length, 4); process.stdout.write(Buffer.concat([h, j, bytes])); };
const waits = new Map(); let asks = 0;
const give = (id, text, sure = 1, readings) => send({ ev: "final", id, text, audioMs: 900, pauseMs: 0, asrMs: 5, sure, ...(readings ? { readings } : {}) });
const final = (id, text) => { if (!ears.get(id)?.second || !text) return give(id, text); const n = `q${++asks}`; waits.set(n, r => give(id, r?.text ?? text, r ? r.sure : 1, r?.readings)); send({ ev: "second", id, second: n, first: { text, sure: 1 } }, Buffer.alloc(40_000)); };
process.stdin.on("data", chunk => {
  rest = Buffer.concat([rest, chunk]);
  while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32LE(0)) {
    const total = rest.readUInt32LE(0), j = rest.readUInt32LE(4), m = JSON.parse(rest.subarray(8, 8 + j).toString());
    rest = rest.subarray(4 + total);
    const ear = ears.get(m.id);
    if (m.op === "init") { file = path.join(m.paths.runtime, "../said.json"); send({ ev: "ready", ms: 1 }); }
    else if (m.op === "say") { const pcm = Buffer.alloc(16_000); for (let i = 0; i < 8000; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 5) * 500), i * 2); send({ ev: "sound", n: m.n, seq: 0, rate: 16_000, ms: 500, madeMs: 1 }, pcm); send({ ev: "said", n: m.n, parts: 1 }); }
    else if (m.op === "memory") send({ ev: "memory", n: m.n, rss: 1 });
    else if (m.op === "read") send({ ev: "text", n: m.n, text: "What was recorded.", audioMs: (total - 4 - j) / 32, ms: 1 });
    else if (m.op === "open") ears.set(m.id, { mode: m.mode, n: 0, down: false, second: m.second });
    else if (m.op === "second") { waits.get(m.second)?.(m.read); waits.delete(m.second); }
    else if (m.op === "mode") { ear.mode = m.mode; ear.n = 0; }
    else if (m.op === "hold") { ear.down = m.down; if (m.down) { ear.n = 0; send({ ev: "start", id: m.id }); } else final(m.id, ear.n > 3 ? next() : ""); }
    else if (m.op === "sound" && ear) { ear.n++; if (ear.down && ear.n === 8) send({ ev: "partial", id: m.id, text: "Words so far" }); if (ear.mode === "free") { if (ear.n === 6 && told()?.length === 0) ear.n = 0; if (ear.n === 6) send({ ev: "start", id: m.id }); if (ear.n === 16) { final(m.id, next()); ear.n = told() ? 0 : -100; } } }
  }
});
process.stdin.on("end", () => process.exit(0));
