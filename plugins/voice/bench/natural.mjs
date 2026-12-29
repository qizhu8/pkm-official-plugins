// The natural voices on this computer's graphics card, without PKM: the plugin's own code, the program started directly.
//   PROGRAM=<pkm-natural> MODELS=<folder with qwen3-tts.gguf, voxcpm2.gguf> node bench/natural.mjs say <texts.json> <out> [model/speaker …]
//     texts: [{ id, lang, text }]; writes <out>/<model>-<speaker>/<id>.wav and prints what it took
//   … node bench/natural.mjs samples        makes assets/sample-*.adpcm
import { spawn } from "node:child_process"; import { execFileSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import { Leveler, modelOf, NaturalVoice, resample, SAMPLE, SPEAKERS, toAdpcm, toWav } from "../dist/index.js";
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
const list = wanted?.length ? SPEAKERS.filter(s => wanted.includes(`${s.model}/${s.id}`)) : SPEAKERS;
if (mode === "samples") for (const model of ["qwen3-tts", "voxcpm2"]) {
  const v = voiceOf(model);
  for (const lang of ["zh", "en"]) { const s = await v.whole(SAMPLE[lang], { speed: 1, lang }), pcm = s.rate === 24_000 ? s.pcm : resample(s, 24_000), file = path.join(here, "assets", `sample-${model}-${lang}.adpcm`); fs.writeFileSync(file, toAdpcm(pcm)); console.log(file, fs.statSync(file).size, (pcm.length / 48_000).toFixed(2)); }
  await v.stop();
}
if (mode === "say") for (const model of [...new Set(list.map(s => s.model))]) {
  const v = voiceOf(model), before = used(), began = performance.now(); let peak = 0;
  await v.engine.start();
  const trial = performance.now(), why = await v.trial(); console.log(`trial: ${why ?? "good"}, ${Math.round(performance.now() - trial)} ms`);
  console.log(`${model}: awake after ${Math.round(performance.now() - began)} ms on ${v.engine.card.name}`);
  for (const s of list.filter(x => x.model === model)) {
    const dir = path.join(out, `${model}-${s.id}`), rows = []; fs.mkdirSync(dir, { recursive: true });
    for (const t of JSON.parse(fs.readFileSync(texts, "utf8"))) {
      const parts = []; let rate = 0, first = 0; const at = performance.now();
      const left = await v.stream(t.text, "bench", { speed: 1, lang: t.lang, speaker: s.id }, (pcm, r) => { first ||= performance.now() - at; rate = r; parts.push(pcm); });
      const pcm = Buffer.concat(parts), ms = performance.now() - at, sound = pcm.length / 2 / (rate || 1) * 1000; peak = Math.max(peak, used() - before);
      rows.push({ first, share: ms / sound }); if (left) console.log(`  ${s.id}/${t.id}: left (${left.why})`);
      fs.writeFileSync(path.join(dir, `${t.id}.wav`), toWav({ pcm, rate: rate || 24_000 }));
    }
    const p = (k, q) => rows.map(r => r[k]).sort((a, b) => a - b)[Math.floor((rows.length - 1) * q)];
    console.log(`  ${s.id}: first sound p50 ${Math.round(p("first", 0.5))} p90 ${Math.round(p("first", 0.9))} ms, time / length p50 ${p("share", 0.5).toFixed(2)} p90 ${p("share", 0.9).toFixed(2)}, card ${peak} MiB`);
  }
  await v.stop();
}
