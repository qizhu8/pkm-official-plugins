/**
 * The engine process: recognizer, voice and voice detection (sherpa-onnx, downloaded in Set up) in a process of its own,
 * so a crash or a full memory never takes PKM's plugin with it, and stopping it gives all memory back. No network, no
 * files besides the models (one list is made out of theirs); sound comes and goes over the pipes and is never written.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { Decoder, encode } from "./frames.js";
import { Front } from "./front.js";
import { clauses } from "../core/text.js";
import { TURN } from "../core/turns.js";
import { leastSure, SHORT_S } from "./sure.js";
import { Silero, type Weights, weightsOf } from "./vad.js";
import { change, lasts } from "../timbre.js";
import type { Speaker } from "../speakers.js";
import { type Along, Listener, RATE, type Read, tidy, WINDOW } from "./listen.js";

/** `asr` and `tts`: a folder and how the model in it is loaded. `alone`: nothing was downloaded here; the pauses are found with this file, and another computer of his reads the sentences. */
export interface Paths { runtime: string; alone?: string; vad?: string; asr?: { kind: "x-asr" | "sense-voice" | "parakeet" | "nemotron"; dir: string }; tts?: { kind: "matcha" | "supertonic"; dir: string } }

/** The settings of the recognizer for an expected language. */
let config: (language: string) => object;
/** Only SenseVoice can be told what to expect; it takes that at once, without loading again. */
function expect(language: unknown) {
  if (recognizer && paths.asr?.kind === "sense-voice") addon.offlineRecognizerSetConfig(recognizer, config(/^(?:zh|en|ja|ko|yue)$/.test(String(language)) ? String(language) : "auto"));
}
let weights: Weights | null = null;
let addon: any, recognizer: any, streams = false, voice: any, front: Front | null = null, paths: Paths, threads = 4;
/** Of Supertonic: more steps, clearer and slower (measured in DESIGN.md). */
const STEPS = Number(process.env.PKM_VOICE_STEPS) || 5;
const send = (message: object, bytes?: Uint8Array) => { process.stdout.write(encode(message, bytes)); };
const floats = (b: Buffer) => { const out = new Float32Array(b.length >> 1); for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768; return out; };

async function load(p: Paths, n: number) {
  paths = p; threads = n;
  const t0 = performance.now();
  if (p.alone) { weights = weightsOf(p.alone); return Math.round(performance.now() - t0); }
  addon = createRequire(import.meta.url)(path.join(p.runtime, "sherpa-onnx.node"));
  const model = { numThreads: threads, provider: "cpu", debug: 0 };
  const make = async () => {
    if (!p.asr) return;
    const at = (f: string) => path.join(p.asr!.dir, f), tokens = at("tokens.txt");
    if (streams = p.asr.kind === "nemotron") {
      recognizer = addon.createOnlineRecognizer({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { ...model, tokens, transducer: { encoder: at("encoder.int8.onnx"), decoder: at("decoder.int8.onnx"), joiner: at("joiner.int8.onnx") } }, decodingMethod: "greedy_search", enableEndpoint: 0 });
      return;
    }
    config = language => ({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { ...model, tokens,
      ...(p.asr!.kind === "sense-voice" ? { senseVoice: { model: at("model.int8.onnx"), language, useInverseTextNormalization: 1 } }
        : p.asr!.kind === "parakeet" ? { transducer: { encoder: at("encoder.int8.onnx"), decoder: at("decoder.int8.onnx"), joiner: at("joiner.int8.onnx") }, modelType: "nemo_transducer" }
        : { transducer: { encoder: at("encoder-epoch-99-avg-1.int8.onnx"), decoder: at("decoder-epoch-99-avg-1.onnx"), joiner: at("joiner-epoch-99-avg-1.int8.onnx") } }) } });
    recognizer = await addon.createOfflineRecognizerAsync(config("auto"));
  };
  const speak = async () => {
    if (!p.tts) return;
    const at = (f: string) => path.join(p.tts!.dir, f);
    if (p.tts.kind === "matcha") front = new Front(fs.readFileSync(at("lexicon.txt"), "utf8"), fs.readFileSync(at("lexicon-us-en.txt"), "utf8"));
    voice = await addon.createOfflineTtsAsync({ maxNumSentences: 1, model: { ...model, ...(p.tts.kind === "supertonic"
      ? { supertonic: { durationPredictor: at("duration_predictor.int8.onnx"), textEncoder: at("text_encoder.int8.onnx"), vectorEstimator: at("vector_estimator.int8.onnx"), vocoder: at("vocoder.int8.onnx"), ttsJson: at("tts.json"), unicodeIndexer: at("unicode_indexer.bin"), voiceStyle: at("voice.bin") } }
      : { matcha: { acousticModel: at("model-steps-3.onnx"), vocoder: at("vocos-16khz-univ.onnx"), lexicon: "", tokens: at("tokens.txt") } }) } });
  };
  await Promise.all([make(), speak()]);
  // The first run of a model is slower than all others.
  if (recognizer) await recognize(new Float32Array(RATE));
  if (voice) await synthesize(front ? "好。" : "Yes.", 1, "en");
  return Math.round(performance.now() - t0);
}

/** Nemotron reads this much sound at once, and one step begins when a little more is there. */
const STEP = Number(process.env.PKM_VOICE_STEP) || 0.56, MORE = 0.12;
/** The last word comes only after this much silence behind it (measured in DESIGN.md). */
const AFTER = Number(process.env.PKM_VOICE_AFTER) || 0.6;
class Stream implements Along {
  private readonly stream = addon.createOnlineStream(recognizer);
  private seconds = 0;
  private text = "";
  private raw: { text?: unknown; tokens?: unknown; ys_probs?: unknown } = {};
  /** The first seconds, to read a short answer twice. */
  private short: Float32Array[] = [];
  private busy: Promise<void> | null = null;
  private closed = false;
  constructor(private readonly on: (text: string) => void = () => undefined) { addon.onlineStreamSetOption(this.stream, "language", "auto"); }
  feed(samples: Float32Array) { if (this.seconds < SHORT_S) this.short.push(samples); this.put(samples); }
  private put(samples: Float32Array) {
    addon.acceptWaveformOnline(this.stream, { samples, sampleRate: RATE });
    this.seconds += samples.length / RATE;
    void this.read();
  }
  private read(): Promise<void> {
    return this.busy ??= (async () => {
      while (!this.closed && addon.isOnlineStreamReady(recognizer, this.stream)) {
        addon.decodeOnlineStream(recognizer, this.stream);
        this.raw = JSON.parse(addon.getOnlineStreamResultAsJson(recognizer, this.stream));
        const text = tidy(String(this.raw.text ?? ""));
        if (text !== this.text) this.on(this.text = text);
        // A step blocks this process: sound and "stop" come in between two of them.
        await new Promise(resolve => setImmediate(resolve));
      }
    })().finally(() => { this.busy = null; });
  }
  async settle(): Promise<Read> {
    const seconds = this.seconds, first = await this.whole();
    const sure = await leastSure(first, seconds, async () => { const s = new Stream(); s.put(new Float32Array(RATE * 0.15)); for (const x of this.short) s.put(x); return s.whole(); });
    return { text: this.text, ...(sure !== undefined ? { sure } : {}) };
  }
  private async whole() {
    const missing = Math.ceil((this.seconds + AFTER) / STEP) * STEP + MORE - this.seconds;
    this.put(new Float32Array(Math.ceil(missing * RATE)));
    await this.busy;
    return { ...this.raw, ys_log_probs: this.raw.ys_probs };
  }
  close() { this.closed = true; }
}

let reading: Promise<unknown> = Promise.resolve();
function recognize(samples: Float32Array): Promise<Read> {
  if (streams) { const s = new Stream(); s.feed(samples); return s.settle(); }
  // Too short for the model's first layers ("yes", a click): silence around it.
  if (samples.length < RATE * 0.6) { const longer = new Float32Array(samples.length + RATE / 2); longer.set(samples, RATE / 4); samples = longer; }
  const work = reading.then(async () => {
    const read = async (around: number) => {
      const s = addon.createOfflineStream(recognizer), sound = around ? new Float32Array(samples.length + RATE * around * 2) : samples;
      if (around) sound.set(samples, RATE * around);
      addon.acceptWaveformOffline(s, { samples: sound, sampleRate: RATE });
      return JSON.parse(await addon.decodeOfflineStreamAsync(recognizer, s));
    };
    let r = await read(0);
    // One short word is sometimes read as nothing; with other silence around it the model finds it.
    if (!String(r.text ?? "").trim() && samples.length < RATE * 2) r = await read(0.2);
    const lang = /^<\|([a-z]{2,3})\|>$/.exec(String(r.lang ?? ""))?.[1], again = () => read(0.15);
    const sure = await leastSure(r, samples.length / RATE, again);
    return { text: tidy(String(r.text ?? "")), ...(lang ? { lang } : {}), ...(sure !== undefined ? { sure } : {}) };
  });
  reading = work.catch(() => undefined);
  return work;
}
/**
 * X-ASR can be told names (`core/named.ts`): it then follows several readings at once and favours these a little. More strength finds a few more names, and puts
 * in ones that nobody said (DESIGN.md). A recognizer of its own, loaded when it is first needed; it goes with the process.
 */
const STRENGTH = 1;
let favours: Promise<{ recognizer: any; pieces: Set<string> } | null> | null = null;
function favouring() {
  return favours ??= (async () => {
    const dir = paths.asr?.kind === "x-asr" ? paths.asr.dir : null;
    if (!dir) return null;
    // Names must be cut as the model cuts words. Its pieces are listed in the order in which they are joined, so their places are the scores.
    const list = fs.readFileSync(path.join(dir, "tokens.txt"), "utf8").trim().split("\n").map(l => l.split(" ")), file = path.join(dir, "pieces.vocab"), want = list.map(([p, i]) => `${p}\t-${i}\n`).join("");
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== want) { fs.writeFileSync(`${file}.${process.pid}`, want); fs.renameSync(`${file}.${process.pid}`, file); }
    const c = config("auto") as { modelConfig: object };
    return { recognizer: await addon.createOfflineRecognizerAsync({ ...c, modelConfig: { ...c.modelConfig, modelingUnit: "bpe", bpeVocab: file }, decodingMethod: "modified_beam_search", maxActivePaths: 4, hotwordsScore: STRENGTH }), pieces: new Set(list.map(([p]) => p)) };
  })().catch(() => null);
}
/** The same sound with these names in mind; "" when this model cannot. */
async function readWith(samples: Float32Array, names: string[]): Promise<string> {
  const f = await favouring();
  if (!f) return "";
  // One name it cannot write would make it leave out all of them, and say so with their words.
  const all = names.map(n => n.replace(/\p{Script=Han}/gu, " $& ").replace(/\s+/g, " ").trim()).filter(n => n && n.split(" ").every(w => /\p{Script=Han}/u.test(w) ? f.pieces.has(`▁${w}`) : /^[A-Za-z']+$/.test(w) && [...w].every(c => f.pieces.has(c))));
  if (!all.length || !samples.length) return "";
  const work = reading.then(async () => {
    const s = addon.createOfflineStream(f.recognizer, [...new Set(all.flatMap(n => [n, n.toLowerCase()]))].join("/"));
    addon.acceptWaveformOffline(s, { samples, sampleRate: RATE });
    return tidy(String(JSON.parse(await addon.decodeOfflineStreamAsync(f.recognizer, s)).text ?? ""));
  });
  reading = work.catch(() => undefined);
  return work;
}
const detector = () => {
  if (weights) { const vad = new Silero(weights); return (w: Float32Array) => vad.voice(w); }
  const vad = addon.createVoiceActivityDetector({ sileroVad: { model: path.join(paths.vad!, "model.onnx"), threshold: 0.5, minSilenceDuration: 0.06, minSpeechDuration: 0.06, windowSize: WINDOW, maxSpeechDuration: 60 },
    sampleRate: RATE, numThreads: 1, provider: "cpu", debug: 0 }, 60);
  return (w: Float32Array) => {
    addon.voiceActivityDetectorAcceptWaveform(vad, w);
    // Only the yes/no is used: its own copies of the sound are thrown away.
    while (!addon.voiceActivityDetectorIsEmpty(vad)) addon.voiceActivityDetectorPop(vad);
    return addon.voiceActivityDetectorIsDetected(vad) as boolean;
  };
};

/** Parts of at most about eight seconds, at punctuation: the first is heard while the next is made. */
function parts(tokens: string[], max = 70): string[][] {
  const out: string[][] = [];
  let now: string[] = [];
  const count = (t: string[]) => t.reduce((n, x) => n + (x.length > 1 ? 2.2 : 1), 0) / 2.2;
  for (const clause of tokens.join("\u0001").split(/(?<=\u0001[,.!?;])\u0001/).map(c => c.split("\u0001"))) {
    if (now.length && count(now) + count(clause) > max) { out.push(now); now = []; }
    now.push(...clause);
  }
  if (now.length) out.push(now);
  return out;
}
const matcha = (tokens: string[], speed: number) => trimmed({ text: "", generationConfig: { sid: 0, speed, silenceScale: 0.2, tokens: [tokens], extra: { min_words_in_sentence: 100_000 } } }, speed, /[.!?]/.test(tokens[tokens.length - 1]));
/** It reads text as it is, numbers too, but must be told the language. A fixed seed: the same sentence always sounds the same. */
const supertonic = (text: string, speed: number, lang: string, sid = 0) => trimmed({ text, generationConfig: { sid, speed: speed * 1.05, numSteps: STEPS, extra: { lang, seed: 7 } } }, speed, true);
async function trimmed(request: object, speed: number, whole: boolean): Promise<{ pcm: Buffer; rate: number }> {
  const r = await addon.offlineTtsGenerateAsyncWithConfig(voice, { ...request, enableExternalBuffer: false });
  const s: Float32Array = r.samples;
  let from = 0, to = s.length;
  const loud = (i: number) => Math.abs(s[i]) > 0.008;
  while (from < to && !loud(from)) from++;
  while (to > from && !loud(to - 1)) to--;
  from = Math.max(0, from - r.sampleRate * 0.02 | 0); to = Math.min(s.length, to + r.sampleRate * 0.04 | 0);
  // The gap after it, as a speaker leaves it.
  const gap = (whole ? 0.26 : 0.12) * r.sampleRate / speed | 0;
  const pcm = Buffer.alloc((to - from + gap) * 2);
  for (let i = from; i < to; i++) pcm.writeInt16LE(Math.max(-1, Math.min(1, s[i])) * 32767 | 0, (i - from) * 2);
  return { pcm, rate: r.sampleRate };
}
async function synthesize(text: string, speed: number, lang: string, who?: Speaker, on?: (pcm: Buffer, rate: number) => boolean) {
  if (!front) {
    // "800 000" is one number.
    for (const part of clauses(text.replace(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)/g, m => m.replace(/\D/g, "")))) { const { pcm, rate } = await supertonic(part, speed, lang, who?.sid); if (on && !on(pcm, rate)) break; }
    return { unknown: [] as string[] };
  }
  const { tokens, unknown } = front.tokens(text);
  if (!tokens.length) return { unknown };
  for (const part of parts(tokens)) { const t = who?.timbre, made = await matcha(part, t ? speed * lasts(t) : speed), { pcm, rate } = t ? change(made, t) : made; if (on && !on(pcm, rate)) break; }
  return { unknown };
}
const listeners = new Map<string, Listener>();
/** The plugin has somebody who reads better: it is asked, but not for ever. */
const SECOND_MS = 5000, ELSEWHERE_MS = 40_000, ELSEWHERE_LIVE_MS = 1200;
const asked = new Map<string, (read: Read | null) => void>();
let asks = 0;
const second = (id: string, live?: boolean) => (samples: Float32Array, first: Read) => new Promise<Read | null>(resolve => {
  const n = `second-${++asks}`, pcm = Buffer.alloc(samples.length * 2), done = (read: Read | null) => { clearTimeout(timer); asked.delete(n); resolve(read); }, timer = setTimeout(() => done(null), live === undefined ? SECOND_MS : ELSEWHERE_MS);
  for (let i = 0; i < samples.length; i++) pcm.writeInt16LE(Math.max(-1, Math.min(1, samples[i])) * 32767 | 0, i * 2);
  asked.set(n, done);
  send({ ev: "second", id, second: n, first, ...(live === undefined ? {} : { live }) }, pcm);
});
/** Without a recognizer here: the plugin has it read on his other computer. */
const elsewhere = (id: string) => async (samples: Float32Array, live = false): Promise<Read> => { const read = await second(id, live)(samples, { text: "" }); if (!read) throw new Error("nobody could read it"); return read; };
let saying: Promise<unknown> = Promise.resolve();
const hushed = new Set<string>();
const says = new Map<string, number>();

async function handle(m: any, bytes: Buffer): Promise<void> {
  const listener = m.id === undefined ? undefined : listeners.get(m.id);
  switch (m.op) {
    case "init": {
      try { send({ ev: "ready", ms: await load(m.paths, m.threads), rss: process.memoryUsage().rss }); } catch (error) { send({ ev: "failed", message: String((error as Error).message ?? error) }); process.exitCode = 1; process.stdin.destroy(); }
      return;
    }
    case "open": {
      const id = m.id as string;
      listeners.set(id, new Listener({ voice: detector(), recognize: weights ? elsewhere(id) : recognize, ...(weights ? { liveMs: ELSEWHERE_LIVE_MS } : {}), ...(streams ? { along: (on: (text: string) => void) => new Stream(on) } : {}), ...(m.second ? { second: second(id) } : {}), on: e => send({ id, ...e }) }, m.mode, { ...TURN, ...(m.turn ?? {}) }));
      return;
    }
    case "sound": return listener?.push(floats(bytes));
    case "second": return asked.get(m.second)?.(m.read ?? null);
    case "mode": return listener?.setMode(m.mode);
    case "hold": return listener?.hold(m.down === true);
    case "speaking": if (listener) listener.speaking = m.on === true; return;
    case "drop": return listener?.drop();
    case "flush": await listener?.flush(); return send({ ev: "flushed", id: m.id });
    case "language": return expect(m.lang);
    case "close": listener?.drop(); listeners.delete(m.id); return;
    case "say": {
      const n = m.n as string, group = String(m.group ?? n);
      says.set(group, (says.get(group) ?? 0) + 1);
      saying = saying.then(async () => {
        const began = performance.now();
        let seq = 0, unknown: string[] = [];
        try {
          if (!hushed.has(group)) ({ unknown } = await synthesize(String(m.text), m.speed ?? 1, String(m.lang ?? "en"), m.who, (pcm, rate) => { if (hushed.has(group)) return false; send({ ev: "sound", n, seq: seq++, rate, ms: Math.round(pcm.length / 2 / rate * 1000), madeMs: Math.round(performance.now() - began) }, pcm); return true; }));
          send({ ev: "said", n, parts: seq, stopped: hushed.has(group), ...(unknown.length ? { unknown: [...new Set(unknown)].join("").slice(0, 40) } : {}) });
        } catch (error) { send({ ev: "error", n, message: String((error as Error).message ?? error) }); }
        const left = says.get(group)! - 1;
        if (left) says.set(group, left); else { says.delete(group); hushed.delete(group); }
      });
      return;
    }
    case "hush": if (says.has(m.group)) hushed.add(m.group); return;
    case "names": {
      try { send({ ev: "text", n: m.n, text: await readWith(floats(bytes), Array.isArray(m.names) ? m.names.map(String) : []) }); } catch (error) { send({ ev: "error", n: m.n, message: String((error as Error).message ?? error) }); }
      return;
    }
    case "read": {
      try {
        // Long recordings: by the pauses in them, never more than half a minute at once.
        const sound = floats(bytes), began = performance.now(), voiced = detector(), texts: Read[] = [];
        let from = 0, quiet = 0, any = false;
        const take = async (to: number) => { if (any && to > from) texts.push(await (weights ? elsewhere(m.n) : recognize)(sound.slice(from, to))); from = to; quiet = 0; any = false; };
        for (let i = 0; i + WINDOW <= sound.length; i += WINDOW) {
          if (voiced(sound.slice(i, i + WINDOW))) { any = true; quiet = 0; } else quiet += WINDOW;
          if (i + WINDOW - from >= RATE * 12 && quiet >= RATE * 0.25 || i + WINDOW - from >= RATE * 30) await take(i + WINDOW);
        }
        await take(sound.length);
        send({ ev: "text", n: m.n, text: tidy(texts.map(t => t.text).filter(Boolean).join(" ")), ...(texts[0]?.lang ? { lang: texts[0].lang } : {}), audioMs: Math.round(sound.length / RATE * 1000), ms: Math.round(performance.now() - began) });
      } catch (error) { send({ ev: "error", n: m.n, message: String((error as Error).message ?? error) }); }
      return;
    }
    case "memory": send({ ev: "memory", n: m.n, rss: process.memoryUsage().rss });
  }
}

const input = new Decoder((m, bytes) => { void handle(m, Buffer.from(bytes)); });
process.stdin.on("data", (chunk: Buffer) => input.push(chunk));
// The plugin is gone: so is this.
process.stdin.on("end", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
