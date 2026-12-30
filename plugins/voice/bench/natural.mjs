// The natural voices on this computer's graphics card, without PKM: the plugin's own code, the program started directly.
//   PROGRAM=<pkm-natural> MODELS=<folder with qwen3-tts.gguf, voxcpm2.gguf> node bench/natural.mjs say <texts.json> <out> [model/speaker …]
//     texts: [{ id, lang, text }]; writes <out>/<model>-<speaker>/<id>.wav and prints what it took
//     REST=7000: so many ms between the sentences, as in a call: the card has to wake up
//   RUNTIME, EARS=<folder with parakeet, sensevoice> node bench/natural.mjs errors <texts.json> <out>     lets recognizers write it down
//   … node bench/natural.mjs design <designs.json> <out>     { id: description }: candidates for the recordings in assets/ (made once, by us)
//   … node bench/natural.mjs samples        makes assets/sample-*.adpcm
import { spawn } from "node:child_process"; import { execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { about, Engine, fromWav, Leveler, modelOf, NaturalVoice, resample, SAMPLE, SPEAKERS, toAdpcm, toWav } from "../dist/index.js";
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [, , mode, texts, out, ...wanted] = process.argv, dataDir = path.resolve(process.env.DATA ?? "bench/.natural");
fs.mkdirSync(path.join(dataDir, "voice"), { recursive: true });
const children = new Map(); let next = 1;
export const ctx = { dataDir, log: { warn: console.error, info: console.error }, async call(capability, method, p) {
  if (capability === "pkm.permissions") return { devices: { gpu: { available: true, granted: true } } };
  const c = children.get(p.process);
  if (method === "run") return { exitCode: 0, stdout: execFileSync(p.argv[0], p.argv.slice(1)).toString() };
  if (method === "spawn") { const child = spawn(p.argv[0], p.argv.slice(1), { cwd: p.cwd, stdio: "pipe" }), id = String(next++); children.set(id, child); child.stdin.on("error", () => {}); return { process: id }; }
  if (method === "write") c.stdin.write(Buffer.from(p.base64, "base64")); else if (method === "kill") c.kill("SIGKILL");
}, callStream(_c, _m, p) { const s = children.get(p.process)[p.stream]; let end; const result = new Promise(r => { end = r; }); return { result, async *[Symbol.asyncIterator]() { for await (const d of s) yield d; end({ eof: true }); } }; } };
const leveler = new Leveler(), used = () => Number(execFileSync("nvidia-smi", ["--query-gpu=memory.used", "--format=csv,noheader,nounits", "-i", process.env.CARD ?? "1"]).toString());
export const voiceOf = model => new NaturalVoice(modelOf(model), ctx, () => ({ program: path.resolve(process.env.PROGRAM), model: path.resolve(process.env.MODELS, `${model}.gguf`) }), path.join(here, "assets"), leveler, () => undefined);
const list = wanted?.length ? SPEAKERS.filter(s => wanted.includes(`${s.model}/${s.id}`)) : SPEAKERS.filter(s => modelOf(s.model).card);
if (mode === "samples") for (const model of ["qwen3-tts", "voxcpm2"]) {
  const v = voiceOf(model);
  for (const lang of ["zh", "en"]) { const s = await v.whole(SAMPLE[lang], { speed: 1, lang }), pcm = s.rate === 24_000 ? s.pcm : resample(s, 24_000), file = path.join(here, "assets", `sample-${model}-${lang}.adpcm`); fs.writeFileSync(file, toAdpcm(pcm)); console.log(file, fs.statSync(file).size, (pcm.length / 48_000).toFixed(2)); }
  await v.stop();
}
if (mode === "design") {
  const v = voiceOf("voxcpm2");
  for (const [id, words] of Object.entries(JSON.parse(fs.readFileSync(texts, "utf8")))) for (const seed of [1, 2, 3, 4]) {
    const parts = []; let rate = 0; await v.engine.say({ text: `(${words})你好，很高兴认识你。我们先把昨天的笔记整理一下，再决定做什么。`, language: "", options: { seed: String(seed), retry_badcase: "false" }, mostMs: 12_000 }, "design", p => { parts.push(p.pcm); rate = p.rate; });
    const pcm = resample({ pcm: Buffer.concat(parts), rate }, 16_000); fs.mkdirSync(path.join(out, `${id}-${seed}`), { recursive: true }); fs.writeFileSync(path.join(out, `${id}-${seed}`, "ref.wav"), toWav({ pcm, rate: 16_000 })); console.log(id, seed, (pcm.length / 32_000).toFixed(2));
  }
  await v.stop();
}
if (mode === "errors") {
  const units = (text, lang) => { const t = text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}]/gu, m => /['’-]/.test(m) ? "" : " "); return /^(?:zh|ja|ko|yue|mixed)$/.test(lang) ? t.match(/[a-z]+|\d+|[^\s]/g) ?? [] : t.trim().split(/\s+/); };
  const distance = (a, b) => { let p = b.map((_, i) => i + 1); p.unshift(0); for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; } return p[b.length]; };
  const ear = kind => new Engine(path.join(here, "dist/engine.js"), () => ({ runtime: path.resolve(process.env.RUNTIME), vad: path.resolve(process.env.EARS, "vad"), asr: { kind, dir: path.resolve(process.env.EARS, kind) } }), console.error, 8), ears = {}, all = JSON.parse(fs.readFileSync(texts, "utf8")), shown = [];
  for (const dir of fs.readdirSync(out).filter(d => fs.existsSync(path.join(out, d, `${all[0].id}.wav`)))) {
    const by = {}; let longest = 0, which = "";
    for (const t of all) {
      const w = fromWav(fs.readFileSync(path.join(out, dir, `${t.id}.wav`))), kind = process.env.EAR ?? (/^(?:zh|ja|ko|mixed)$/.test(t.lang) ? "sense-voice" : "parakeet"), e = ears[kind] ??= ear(kind), { text } = await e.read(resample(w, 16_000));
      const a = units(t.text, t.lang), n = distance(a, units(text, t.lang)), o = by[t.lang] ??= { n: 0, of: 0 }; o.n += n; o.of += a.length;
      const share = w.pcm.length / 2 / w.rate * 1000 / about(t.text); if (share > longest) { longest = share; which = t.id; } shown.push({ dir, id: t.id, said: t.text, heard: text, wrong: n, share: +share.toFixed(2) });
    }
    console.log(dir, Object.entries(by).map(([l, o]) => `${l} ${(100 * o.n / o.of).toFixed(1)}%`).join("  "), ` longest ${longest.toFixed(2)} of what is expected (${which})`);
  }
  fs.writeFileSync(path.join(out, "heard.json"), JSON.stringify(shown, null, 1)); for (const e of Object.values(ears)) await e.stop();
}
if (mode === "say") for (const model of [...new Set(list.map(s => s.model))]) {
  const v = voiceOf(model), before = used(), began = performance.now(); let peak = 0;
  await v.engine.start();
  const trial = performance.now(), why = await v.trial(); console.log(`trial: ${why ?? "good"}, ${Math.round(performance.now() - trial)} ms`);
  console.log(`${model}: awake after ${Math.round(performance.now() - began)} ms on ${v.engine.card.name}`);
  for (const s of list.filter(x => x.model === model)) {
    const dir = path.join(out, `${model}-${s.id}`), rows = []; fs.mkdirSync(dir, { recursive: true });
    for (const t of JSON.parse(fs.readFileSync(texts, "utf8"))) {
      v.again(); if (process.env.REST) await new Promise(r => setTimeout(r, Number(process.env.REST))); const parts = []; let rate = 0, first = 0; const at = performance.now();
      const left = await v.stream(t.text, "bench", { speed: 1, lang: t.lang, voice: `${model}/${s.id}` }, (pcm, r) => { first ||= performance.now() - at; rate = r; parts.push(pcm); });
      const pcm = Buffer.concat(parts), ms = performance.now() - at, sound = pcm.length / 2 / (rate || 1) * 1000; peak = Math.max(peak, used() - before);
      rows.push({ first, share: ms / sound }); if (!parts.length) rows.pop(); if (left) console.log(`  ${s.id}/${t.id}: left (${left.why})`);
      fs.writeFileSync(path.join(dir, `${t.id}.wav`), toWav({ pcm, rate: rate || 24_000 }));
    }
    const p = (k, q) => rows.map(r => r[k]).sort((a, b) => a - b)[Math.floor((rows.length - 1) * q)];
    console.log(`  ${s.id}: first sound p50 ${Math.round(p("first", 0.5))} p90 ${Math.round(p("first", 0.9))} ms, time / length p50 ${p("share", 0.5).toFixed(2)} p90 ${p("share", 0.9).toFixed(2)}, card ${peak} MiB`);
  }
  await v.stop();
}
