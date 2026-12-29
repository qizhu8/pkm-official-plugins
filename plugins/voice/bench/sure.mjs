// How certain must a spoken yes be? Every yes and no of PKM's list, said by several voices, clean and in noise; and the
// other side: short pieces of 480 recorded sentences of people, none of them an answer, which must not count as a yes.
//   PKM_REPO=… node bench/sure.mjs <dir with the models> <dir of supertonic> <dir with recordings, 16 kHz wav> [pieces per recording] [only the pieces: 1]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(path.dirname(fileURLToPath(import.meta.url))), [models, supertonic, recordings, each = "8", only] = process.argv.slice(2);
const { spokenAnswer, YES, NO } = await import(pathToFileURL(path.join(process.env.PKM_REPO, "plugins/chat/src/words.ts")).href);
const { leastSure } = await import(pathToFileURL(path.join(here, "dist/index.js")).href);
const { Front } = await import(pathToFileURL(path.join(here, "dist/index.js")).href);
const part = n => path.join(models, fs.readdirSync(models).find(d => d.startsWith(n))), addon = createRequire(import.meta.url)(path.join(part("runtime"), "sherpa-onnx.node"));
const RATE = 16000, run = { numThreads: 4, provider: "cpu", debug: 0 }, a = f => path.join(part("asr-x"), f), s = f => path.join(supertonic, f), m = f => path.join(part("tts-matcha"), f);
const recognizer = await addon.createOfflineRecognizerAsync({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { ...run, tokens: a("tokens.txt"), transducer: { encoder: a("encoder-epoch-99-avg-1.int8.onnx"), decoder: a("decoder-epoch-99-avg-1.onnx"), joiner: a("joiner-epoch-99-avg-1.int8.onnx") } } });
const en = await addon.createOfflineTtsAsync({ maxNumSentences: 1, model: { ...run, supertonic: { durationPredictor: s("duration_predictor.int8.onnx"), textEncoder: s("text_encoder.int8.onnx"), vectorEstimator: s("vector_estimator.int8.onnx"), vocoder: s("vocoder.int8.onnx"), ttsJson: s("tts.json"), unicodeIndexer: s("unicode_indexer.bin"), voiceStyle: s("voice.bin") } } });
const zh = await addon.createOfflineTtsAsync({ maxNumSentences: 1, model: { ...run, matcha: { acousticModel: m("model-steps-3.onnx"), vocoder: m("vocos-16khz-univ.onnx"), lexicon: "", tokens: m("tokens.txt") } } });
const front = new Front(fs.readFileSync(m("lexicon.txt"), "utf8"), fs.readFileSync(m("lexicon-us-en.txt"), "utf8"));

let seed = 11;
const random = () => (seed = seed * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff;
const resample = (x, from, to) => { const out = new Float32Array(Math.floor(x.length * to / from)); for (let i = 0; i < out.length; i++) { const p = i * from / to, j = p | 0; out[i] = x[j] + ((x[j + 1] ?? 0) - x[j]) * (p - j); } return out; };
const power = x => x.reduce((n, v) => n + v * v, 0) / x.length;
const files = fs.readdirSync(recordings).filter(f => f.endsWith(".wav")).sort(), sound = f => { const b = fs.readFileSync(path.join(recordings, f)), at = b.indexOf("data") + 8, x = new Float32Array(b.length - at >> 1); for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(at + i * 2) / 32768; return x; };
const all = files.map(sound);
const noisy = (x, db, people) => { if (db === Infinity) return x; const from = all[random() * all.length | 0], n = Float32Array.from(x, (_, i) => people ? from[(i + 8000) % from.length] : random() * 2 - 1), g = Math.sqrt(power(x) / Math.max(1e-9, power(n)) / 10 ** (db / 10)); return x.map((v, i) => v + n[i] * g); };
async function say(text, voice) {
  const chinese = /\p{Script=Han}/u.test(text), generationConfig = chinese ? { sid: 0, speed: voice.speed, silenceScale: 0.2, tokens: [front.tokens(text + "。").tokens], extra: { min_words_in_sentence: 100_000 } } : { sid: voice.sid, speed: voice.speed, numSteps: 5, extra: { lang: "en", seed: 3 + voice.sid } };
  const r = await addon.offlineTtsGenerateAsyncWithConfig(chinese ? zh : en, { text: chinese ? "" : text + ".", generationConfig, enableExternalBuffer: false });
  // One Chinese voice only: another height makes it another person, roughly.
  return resample(r.samples, chinese ? r.sampleRate * voice.height : r.sampleRate, RATE);
}
async function hear(x) {
  const around = new Float32Array(x.length + RATE * 0.8); around.set(x, RATE * 0.4);
  const once = async extra => { const y = extra ? new Float32Array(around.length + RATE * 0.3) : around; if (extra) y.set(around, RATE * 0.15); const st = addon.createOfflineStream(recognizer); addon.acceptWaveformOffline(st, { samples: y, sampleRate: RATE }); return JSON.parse(await addon.decodeOfflineStreamAsync(recognizer, st)); };
  const r = await once();
  return { text: r.text.trim(), sure: await leastSure(r, around.length / RATE, () => once(true)) ?? 0 };
}
const voices = [{ sid: 0, speed: 1.05, height: 1 }, { sid: 2, speed: 1.25, height: 1.12 }, { sid: 5, speed: 0.95, height: 0.88 }, { sid: 7, speed: 1.15, height: 1.2 }];
const places = [["clean", Infinity], ["noise 15 dB", 15], ["noise 5 dB", 5], ["people 15 dB", 15, true], ["people 5 dB", 5, true]], levels = [0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const line = (name, rows, good) => console.log(name.padEnd(26), String(rows.length).padStart(5), levels.map(l => String(rows.filter(r => good(r) && r.sure >= l).length).padStart(5)).join(""));
console.log("counts as a yes when sure is at least".padEnd(32) + levels.map(l => String(l).padStart(5)).join(""));
const missed = new Map(), wrong = [];
for (const [name, db, people] of only ? [] : places) for (const [kind, list] of [["yes", YES], ["no", NO]]) for (const lang of ["en", "zh"]) {
  const rows = [];
  for (const text of list.filter(t => /\p{Script=Han}/u.test(t) === (lang === "zh"))) for (const v of voices) {
    const said = text.replace(/\b(don|that|let) (t|s)\b/g, "$1'$2"), h = await hear(noisy(await say(said, v), db, people)), answer = spokenAnswer(h.text);
    rows.push({ ...h, answer });
    if (kind === "yes" && db === Infinity && (answer !== "yes" || h.sure < 0.5)) missed.set(text, [...missed.get(text) ?? [], `${h.text} ${h.sure}`]);
    if (kind === "no" && answer === "yes") wrong.push(`${text} (${name}): ${h.text} ${h.sure}`);
  }
  line(`${kind} ${lang}, ${name}`, rows, r => r.answer === "yes");
}
const rows = [];
for (const x of all) for (let i = 0; i < Number(each); i++) { const n = RATE * (0.3 + random() * 1.2) | 0, from = random() * Math.max(0, x.length - n) | 0, h = await hear(x.slice(from, from + n)); rows.push({ ...h, answer: spokenAnswer(h.text) }); }
line("pieces of other speech", rows, r => r.answer === "yes");
console.log("taken for a yes:", rows.filter(r => r.answer === "yes").map(r => `${r.text} ${r.sure}`).join(" | ") || "none");
console.log("a no taken for a yes:", wrong.join(" | ") || "none");
console.log("a clean yes that did not count:"); for (const [t, r] of missed) console.log("  ", t, "→", r.join(" | "));
