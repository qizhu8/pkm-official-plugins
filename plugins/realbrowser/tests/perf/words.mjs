// Names of the page heard wrong and put right, measured through Voice's own code: what `pkm.speech` › `transcribe` answers beside a recording.
//   PARTS=<folder with Voice's parts: runtime, vad, asr> SAID=<folder/<voice>/final<n>.wav> [SET=final] [NOISE=10] [ALL=1] [SHOW=1] node plugins/realbrowser/tests/perf/words.mjs
// from the root, after building Voice. The sentences are in words.json: [page, language, text, names said, other words that must stay]. ALL: the names of all
// pages at once stand there. A change is wrong when the sentence does not have that name; singular and plural stay as they were heard and are not counted as wrong. Then what he pressed beside it: the names he said; and, for what goes
// wrong, one after the other every name of the page that he did not say.
import fs from "node:fs"; import path from "node:path";
const V = path.resolve("plugins/voice"), D = process.env.PARTS, set = process.env.SET ?? "final", NOISE = Number(process.env.NOISE) || 0, { Engine, Hearing, fromWav, resample, sayable, withDone } = await import(`${V}/dist/index.js`);
const W = JSON.parse(fs.readFileSync(new URL("words.json", import.meta.url), "utf8")), dir = p => path.join(D, fs.readdirSync(D).find(n => n.startsWith(p)));
const engine = new Engine(`${V}/dist/engine.js`, () => ({ runtime: dir("runtime-"), vad: dir("vad-"), asr: { kind: "x-asr", dir: dir("asr-") } }), l => console.error(l), 8), hearing = new Hearing(engine, null, null, { terms: { all: [], fix: t => t }, refresh: async () => {} });
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
/** A hum and hiss below the voice, by so many dB. */
const noisy = pcm => { if (!NOISE) return pcm; const x = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1))), g = Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length) / 10 ** (NOISE / 20); let b = 0; for (let i = 0; i < x.length; i++) { b = b * .9 + (rnd() + rnd() + rnd() - 1.5) * .9; x[i] = Math.max(-32768, Math.min(32767, x[i] + b * g)); } return Buffer.from(x.buffer); };
const bare = t => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/([\p{Script=Han}])/gu, " $1 ").replace(/ +/g, " ").trim()} `, has = (t, n) => bare(t).includes(bare(n));
const one = t => t.replace(/(?<=[a-z]{2}[^s])s\b/gi, "");
await engine.start(); await engine.readWith(new Uint8Array(0), []);
let of = 0, was = 0, now = 0, changed = 0, wrong = 0, keep = 0, lost = 0, n = 0, pressed = 0, pressedWrong = 0, others = 0, othersWrong = 0, took = [];
for (const voice of fs.readdirSync(process.env.SAID)) for (const [i, [page, , text, names, stay = []]] of W[set].entries()) {
  const there = process.env.ALL ? [...W.pages[page], ...Object.values(W.pages).flat()] : W.pages[page], heard = [], ear = hearing.listen(e => { if (e.ev === "final") heard.push(e); }, "free", undefined, undefined, undefined, async () => there);
  const pcm = noisy(resample(fromWav(fs.readFileSync(path.join(process.env.SAID, voice, `${set}${i}.wav`))), 16_000));
  ear.push(new Uint8Array(16_000)); for (let at = 0; at < pcm.length; at += 3200) ear.push(pcm.subarray(at, at + 3200)); ear.push(new Uint8Array(48_000));
  const flushed = Date.now(); await engine.memory(); for (let last = -1; last !== heard.length || !heard.length && Date.now() - flushed < 20_000;) { last = heard.length; await new Promise(r => setTimeout(r, 400)); } ear.close();
  const after = heard.map(e => e.text).join(" "), before = heard.map(e => e.heard ?? e.text).join(" "), fixed = heard.flatMap(e => e.fixed ?? []); n++; took.push(...heard.map(e => e.asrMs));
  for (const name of names) for (const part of sayable([name])) { of++; was += has(before, part); now += has(after, part); if (process.env.SHOW && !has(after, part)) console.log(`missing  ${part} | ${after}`); }
  const done = withDone(after, names.flatMap(x => sayable([x])), sayable(there)); for (const name of names) for (const part of sayable([name])) { pressed += has(done.text, part); if (process.env.SHOW && !has(done.text, part)) console.log(`still    ${part} | ${done.text}`); }
  for (const f of done.fixed) { pressedWrong += !has(one(text), one(f.now)); if (process.env.SHOW) console.log(`pressed  ${f.was} → ${f.now}`); }
  for (const name of sayable(W.pages[page])) if (!has(text, name)) { others++; const x = withDone(after, [name], sayable(there)); if (x.fixed.length) { othersWrong++; if (process.env.SHOW) console.log(`other    ${x.fixed[0].was} → ${name} | ${text}`); } }
  for (const word of stay) if (has(before, word)) { keep++; if (!has(after, word)) lost++; }
  for (const f of fixed) { changed++; const bad = !has(one(text), one(f.now)); wrong += bad; if (bad || process.env.SHOW) console.log(`${bad ? "WRONG   " : "right   "} ${f.was} → ${f.now} | ${text} | ${before}`); }
}
took.sort((a, b) => a - b);
console.log(`${set}${NOISE ? `, noise ${NOISE} dB below` : ""}${process.env.ALL ? ", names of all pages" : ""}: ${n} spoken sentences; names right ${was} → ${now} of ${of}; changed ${changed}, wrong ${wrong}; near words kept ${keep - lost} of ${keep}; with what he pressed ${pressed} of ${of}, wrong ${pressedWrong}; something else pressed: wrong ${othersWrong} of ${others}; time after the pause, median ${took[took.length >> 1]} ms`);
await engine.stop(); process.exit();
