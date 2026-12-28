// How long must a pause be before it ends a sentence? For every pause inside recorded speech: would it have cut the
// sentence, with what the recognizer had read until then? node bench/pauses.mjs <voice data folder> <manifest.json> <clips folder>
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fromWav, pauseFor, tidy, WINDOW } from "../dist/index.js";
const [data, manifest, clips] = process.argv.slice(2).map(p => path.resolve(p)), at = id => path.join(data, fs.readdirSync(data).find(n => n.startsWith(`${id}-`)));
const addon = createRequire(import.meta.url)(path.join(at("runtime"), "sherpa-onnx.node")), asr = at("asr");
const recognizer = await addon.createOfflineRecognizerAsync({ featConfig: { sampleRate: 16000, featureDim: 80 }, modelConfig: { transducer: { encoder: path.join(asr, "encoder-epoch-99-avg-1.int8.onnx"), decoder: path.join(asr, "decoder-epoch-99-avg-1.onnx"), joiner: path.join(asr, "joiner-epoch-99-avg-1.int8.onnx") }, tokens: path.join(asr, "tokens.txt"), numThreads: 4, provider: "cpu", debug: 0 } });
const read = async samples => { const s = addon.createOfflineStream(recognizer); addon.acceptWaveformOffline(s, { samples, sampleRate: 16000 }); return tidy(JSON.parse(await addon.decodeOfflineStreamAsync(recognizer, s)).text ?? ""); };
const all = [];
for (const c of JSON.parse(fs.readFileSync(manifest, "utf8"))) {
  const pcm = fromWav(fs.readFileSync(path.join(clips, c.wav))).pcm, x = new Float32Array(pcm.length / 2);
  for (let i = 0; i < x.length; i++) x[i] = pcm.readInt16LE(i * 2) / 32768;
  const vad = addon.createVoiceActivityDetector({ sileroVad: { model: path.join(at("vad"), "model.onnx"), threshold: 0.5, minSilenceDuration: 0.06, minSpeechDuration: 0.06, windowSize: WINDOW, maxSpeechDuration: 60 }, sampleRate: 16000, numThreads: 1, provider: "cpu", debug: 0 }, 60);
  const yes = [];
  for (let i = 0; i + WINDOW <= x.length; i += WINDOW) { addon.voiceActivityDetectorAcceptWaveform(vad, x.slice(i, i + WINDOW)); while (!addon.voiceActivityDetectorIsEmpty(vad)) addon.voiceActivityDetectorPop(vad); yes.push(addon.voiceActivityDetectorIsDetected(vad)); }
  const first = yes.indexOf(true), last = yes.lastIndexOf(true), pauses = [];
  for (let i = first, quiet = 0; i <= last; i++) { if (!yes[i]) { quiet++; continue; } if (quiet * 32 >= 300) pauses.push({ ms: quiet * 32, words: await read(x.slice(0, (i - quiet + 7) * WINDOW)) }); quiet = 0; }
  all.push({ set: c.set, pauses, whole: await read(x) });
}
const rows = [];
for (const shortMs of [500, 700, 900, 1100]) for (const endMs of [700, 900, 1100, 1300]) if (endMs >= shortMs) {
  const o = { startMs: 90, bargeMs: 220, shortMs, endMs, longMs: Math.max(1200, endMs + 300), peekMs: 220 }, cut = set => all.filter(c => (!set || c.set === set) && c.pauses.some(p => p.ms >= pauseFor(p.words, o))).length;
  const waits = all.map(c => pauseFor(c.whole, o)).sort((a, b) => a - b);
  rows.push({ shortMs, endMs, longMs: o.longMs, "cut of 120": cut(), zh: cut("zh"), en: cut("en"), mixed: cut("mixed"), "wait p50": waits[60], "wait p90": waits[108] });
}
console.table(rows);
if (process.env.SHOW) for (const c of all) for (const p of c.pauses) if (p.ms >= 480) console.log(p.ms, p.words.slice(-60));
