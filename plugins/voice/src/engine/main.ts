/**
 * The engine process: recognizer, voice and voice detection (sherpa-onnx, downloaded in Set up) in a process of its own,
 * so a crash or a full memory never takes PKM's plugin with it, and stopping it gives all memory back. No network, no
 * files besides the models; sound comes and goes over the pipes and is never written.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { Decoder, encode } from "./frames.js";
import { Front } from "./front.js";
import { TURN } from "../core/turns.js";
import { Listener, RATE, tidy, WINDOW } from "./listen.js";

export interface Paths { runtime: string; asr?: string; tts?: string; vad?: string }

let addon: any, recognizer: any, voice: any, front: Front | null = null, paths: Paths, threads = 4;
const send = (message: object, bytes?: Uint8Array) => { process.stdout.write(encode(message, bytes)); };
const floats = (b: Buffer) => { const out = new Float32Array(b.length >> 1); for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768; return out; };

async function load(p: Paths, n: number) {
  paths = p; threads = n;
  const t0 = performance.now();
  addon = createRequire(import.meta.url)(path.join(p.runtime, "sherpa-onnx.node"));
  const make = async () => {
    if (!p.asr) return;
    recognizer = await addon.createOfflineRecognizerAsync({ featConfig: { sampleRate: RATE, featureDim: 80 }, modelConfig: { transducer: { encoder: path.join(p.asr, "encoder-epoch-99-avg-1.int8.onnx"),
      decoder: path.join(p.asr, "decoder-epoch-99-avg-1.onnx"), joiner: path.join(p.asr, "joiner-epoch-99-avg-1.int8.onnx") }, tokens: path.join(p.asr, "tokens.txt"), numThreads: threads, provider: "cpu", debug: 0 } });
  };
  const speak = async () => {
    if (!p.tts) return;
    front = new Front(fs.readFileSync(path.join(p.tts, "lexicon.txt"), "utf8"), fs.readFileSync(path.join(p.tts, "lexicon-us-en.txt"), "utf8"));
    voice = await addon.createOfflineTtsAsync({ model: { matcha: { acousticModel: path.join(p.tts, "model-steps-3.onnx"), vocoder: path.join(p.tts, "vocos-16khz-univ.onnx"), lexicon: "", tokens: path.join(p.tts, "tokens.txt") },
      numThreads: threads, provider: "cpu", debug: 0 }, maxNumSentences: 1 });
  };
  await Promise.all([make(), speak()]);
  // The first run of a model is slower than all others.
  if (recognizer) await recognize(new Float32Array(RATE));
  if (voice) await synthesize("好。", 1);
  return Math.round(performance.now() - t0);
}

let reading: Promise<unknown> = Promise.resolve();
function recognize(samples: Float32Array): Promise<string> {
  // Too short for the model's first layers ("yes", a click): silence around it.
  if (samples.length < RATE * 0.6) { const longer = new Float32Array(samples.length + RATE / 2); longer.set(samples, RATE / 4); samples = longer; }
  const work = reading.then(async () => {
    const stream = addon.createOfflineStream(recognizer);
    addon.acceptWaveformOffline(stream, { samples, sampleRate: RATE });
    return tidy(String(JSON.parse(await addon.decodeOfflineStreamAsync(recognizer, stream)).text ?? ""));
  });
  reading = work.catch(() => undefined);
  return work;
}
const detector = () => {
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
async function generate(tokens: string[], speed: number): Promise<{ pcm: Buffer; rate: number }> {
  const r = await addon.offlineTtsGenerateAsyncWithConfig(voice, { text: "", enableExternalBuffer: false, generationConfig: { sid: 0, speed, silenceScale: 0.2, tokens: [tokens], extra: { min_words_in_sentence: 100_000 } } });
  const s: Float32Array = r.samples;
  let from = 0, to = s.length;
  const loud = (i: number) => Math.abs(s[i]) > 0.008;
  while (from < to && !loud(from)) from++;
  while (to > from && !loud(to - 1)) to--;
  from = Math.max(0, from - r.sampleRate * 0.02 | 0); to = Math.min(s.length, to + r.sampleRate * 0.04 | 0);
  // The gap after it, as a speaker leaves it.
  const gap = (/[.!?]/.test(tokens[tokens.length - 1]) ? 0.26 : 0.12) * r.sampleRate / speed | 0;
  const pcm = Buffer.alloc((to - from + gap) * 2);
  for (let i = from; i < to; i++) pcm.writeInt16LE(Math.max(-1, Math.min(1, s[i])) * 32767 | 0, (i - from) * 2);
  return { pcm, rate: r.sampleRate };
}
async function synthesize(text: string, speed: number, on?: (pcm: Buffer, rate: number) => boolean) {
  const { tokens, unknown } = front!.tokens(text);
  if (!tokens.length) return { unknown };
  for (const part of parts(tokens)) { const { pcm, rate } = await generate(part, speed); if (on && !on(pcm, rate)) break; }
  return { unknown };
}

const listeners = new Map<string, Listener>();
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
      listeners.set(id, new Listener({ voice: detector(), recognize, on: e => send({ id, ...e }) }, m.mode, { ...TURN, ...(m.turn ?? {}) }));
      return;
    }
    case "sound": return listener?.push(floats(bytes));
    case "mode": return listener?.setMode(m.mode);
    case "hold": return listener?.hold(m.down === true);
    case "speaking": if (listener) listener.speaking = m.on === true; return;
    case "drop": return listener?.drop();
    case "close": listener?.drop(); listeners.delete(m.id); return;
    case "say": {
      const n = m.n as string, group = String(m.group ?? n);
      says.set(group, (says.get(group) ?? 0) + 1);
      saying = saying.then(async () => {
        const began = performance.now();
        let seq = 0, unknown: string[] = [];
        try {
          if (!hushed.has(group)) ({ unknown } = await synthesize(String(m.text), m.speed ?? 1, (pcm, rate) => { if (hushed.has(group)) return false; send({ ev: "sound", n, seq: seq++, rate, ms: Math.round(pcm.length / 2 / rate * 1000), madeMs: Math.round(performance.now() - began) }, pcm); return true; }));
          send({ ev: "said", n, parts: seq, stopped: hushed.has(group), ...(unknown.length ? { unknown: [...new Set(unknown)].join("").slice(0, 40) } : {}) });
        } catch (error) { send({ ev: "error", n, message: String((error as Error).message ?? error) }); }
        const left = says.get(group)! - 1;
        if (left) says.set(group, left); else { says.delete(group); hushed.delete(group); }
      });
      return;
    }
    case "hush": if (says.has(m.group)) hushed.add(m.group); return;
    case "read": {
      try {
        // Long recordings: by the pauses in them, never more than half a minute at once.
        const sound = floats(bytes), began = performance.now(), voiced = detector(), texts: string[] = [];
        let from = 0, quiet = 0, any = false;
        const take = async (to: number) => { if (any && to > from) texts.push(await recognize(sound.slice(from, to))); from = to; quiet = 0; any = false; };
        for (let i = 0; i + WINDOW <= sound.length; i += WINDOW) {
          if (voiced(sound.slice(i, i + WINDOW))) { any = true; quiet = 0; } else quiet += WINDOW;
          if (i + WINDOW - from >= RATE * 12 && quiet >= RATE * 0.25 || i + WINDOW - from >= RATE * 30) await take(i + WINDOW);
        }
        await take(sound.length);
        send({ ev: "text", n: m.n, text: tidy(texts.filter(Boolean).join(" ")), audioMs: Math.round(sound.length / RATE * 1000), ms: Math.round(performance.now() - began) });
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
