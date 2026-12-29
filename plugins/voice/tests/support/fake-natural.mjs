#!/usr/bin/env node
// Stands in for pkm-natural in tests: the same messages, a tone instead of a voice, no graphics card. The text decides what
// happens: PAUSE (silence inside), LATE (slower than one can listen), STALL (stops in the middle), ENDLESS (does not stop by itself), CRASH.
// Listening "hears" what the test wrote into PKM_FAKE_HEARS: a list of { text, ms? }, one after the other.
import fs from "node:fs";
let rest = Buffer.alloc(0);
const hushed = new Set(), queue = []; let busy = false;
const send = (m, bytes = Buffer.alloc(0)) => { const j = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(8); h.writeUInt32LE(4 + j.length + bytes.length, 0); h.writeUInt32LE(j.length, 4); process.stdout.write(Buffer.concat([h, j, bytes])); };
const log = m => { if (process.env.PKM_FAKE_LOG) fs.appendFileSync(process.env.PKM_FAKE_LOG, `${JSON.stringify(m)}\n`); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tone = ms => { const pcm = Buffer.alloc(24 * ms * 2); for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 8) * 4000), i * 2); return pcm; };
async function say(m) {
  if (/CRASH/.test(m.text)) { console.error("the driver is gone"); process.exit(3); }
  const parts = /ENDLESS/.test(m.text) ? 1e9 : 10, pause = /LATE/.test(m.text) ? 260 : /PAUSE/.test(m.text) ? 90 : 5;
  let made = 0, cut = false;
  for (let i = 0; i < parts; i++) {
    if (hushed.has(m.n)) break;
    if (/STALL/.test(m.text) && i === 6) await wait(1500);
    await wait(pause);
    if (/PAUSE/.test(m.text) && i === 4) for (let k = 0; k < 6; k++) { await wait(90); send({ ev: "sound", n: m.n, seq: i, rate: 24_000 }, Buffer.alloc(9600)); }
    send({ ev: "sound", n: m.n, seq: i, rate: 24_000 }, tone(200)); made += 200;
    if (m.mostMs && made > m.mostMs) { cut = true; break; }
  }
  send({ ev: "said", n: m.n, parts, stopped: hushed.has(m.n), cut });
}
async function next() { if (busy) return; busy = true; for (let m; (m = queue.shift());) await say(m); busy = false; }
async function hear(m, bytes) {
  const f = process.env.PKM_FAKE_HEARS, list = f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [];
  if (m.context !== undefined && !fs.existsSync(`${f}`)) return send({ ev: "heard", n: m.n, text: "", language: "", ms: 1 });
  const { text = "", ms = 5 } = list.shift() ?? {};
  fs.writeFileSync(f, JSON.stringify(list));
  if (text === "CRASH") process.exit(3);
  await wait(ms); send({ ev: "heard", n: m.n, text, language: "Chinese", ms });
}
// Writing anew: PKM_FAKE_WRITES has what comes back, one after the other; else the same text.
async function write(m) {
  const f = process.env.PKM_FAKE_WRITES, list = f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : [], { text = m.text, ms = 2, whole = true } = m.n === "1" ? {} : list.shift() ?? {};
  if (m.n !== "1" && f) fs.writeFileSync(f, JSON.stringify(list));
  await wait(ms); send({ ev: "written", n: m.n, text, whole, ms });
}
// The next step of the manager: PKM_FAKE_THINKS has what it writes, else it says hello.
async function think(m) {
  const f = process.env.PKM_FAKE_THINKS, text = m.n !== "1" && f && fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "<tool_call>\n<function=answer>\n<parameter=text>\nHello.\n</parameter>\n</function>\n</tool_call>";
  if (/CRASH/.test(text)) process.exit(3);
  for (let i = 0; i < text.length && !hushed.has(m.n); i += 7) { send({ ev: "part", n: m.n, text: text.slice(i, i + 7) }); await wait(1); }
  send({ ev: "written", n: m.n, text, whole: true, tokens: 9, read: 100, kept: 60, first: 1, ms: 5 });
}
process.stdin.on("data", chunk => {
  rest = Buffer.concat([rest, chunk]);
  while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32LE(0)) {
    const total = rest.readUInt32LE(0), j = rest.readUInt32LE(4), m = JSON.parse(rest.subarray(8, 8 + j).toString());
    rest = rest.subarray(4 + total); log({ ...m, ...(m.op === "hear" ? { bytes: total - 4 - j } : {}) });
    if (m.op === "devices") send({ ev: "devices", list: [{ index: 0, name: "Slow part of the processor", id: "0000:00:02.0", own: false, freeMb: 9000, totalMb: 9000 }, { index: 1, name: "Card", id: "0000:41:00.0", own: true, freeMb: Number(process.env.PKM_FAKE_CARD_MB ?? 7000), totalMb: Number(process.env.PKM_FAKE_CARD_MB ?? 8000) }] });
    else if (m.op === "load") send({ ev: "ready", ms: 1 });
    else if (m.op === "say") { queue.push(m); void next(); }
    else if (m.op === "hear") void hear(m, total - 4 - j);
    else if (m.op === "write") void write(m);
    else if (m.op === "think") void think(m);
    else if (m.op === "hush") hushed.add(m.n);
  }
});
process.stdin.on("end", () => { log({ op: "end" }); process.exit(0); });
