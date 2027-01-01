/**
 * The models for listening and speaking, and the parts each needs: a runtime for this computer (shared), the voice detector,
 * the model. Fixed files (address, size, SHA-256) from the hosts in the manifest, fetched only by the user's click, checked,
 * and removable. Nothing is uploaded: speaking and listening happen on this computer.
 */
import type { PluginContext } from "@pkm/sdk";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { Lang } from "./core/language.js";
import type { Paths } from "./engine/main.js";

export interface PartFile { name: string; url: string; bytes: number; sha256: string; /** A package (.tgz): these files are taken out of it, the package itself is not kept. */ unpack?: RegExp }
export interface Part { id: "runtime" | "vad" | "asr" | "sensevoice" | "parakeet" | "nemotron" | "tts" | "supertonic" | "natural" | "qwen3tts" | "voxcpm2" | "qwen3asr" | "writer" | "gemma4" | "qwen4"; /** Changes with the files: another version is another folder. */ version: string; name: string; licence: string; source: string; files: PartFile[] }

const hf = (repo: string, revision: string) => (name: string, bytes: number, sha256: string, from = name): PartFile => ({ name, bytes, sha256, url: `https://huggingface.co/${repo}/resolve/${revision}/${from}` });
const RUNTIME = "2.0.4";
const RUNTIMES: Record<string, [bytes: number, sha256: string]> = {
  "win-x64": [9_321_134, "c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee"],
  "win-arm64": [8_901_508, "726746f2ffb97df9586a8be2ef2f188d387ab33476486e5585fb612e6077bd19"],
  "linux-x64": [11_957_555, "12ea991d3532b9f0780071e52d706ff744b3badacd54600652ea667e9a98c7ab"],
  "linux-arm64": [14_753_238, "ac29f524c3746ad7f3ec97c5a6ee90fdae5b4bcf74c08aae558f8f89f3d26a19"],
  "darwin-arm64": [10_822_267, "a282cf279c5e437dc66646508952131da7f98c791bdd7c73f7031dcc406c1be0"],
  "darwin-x64": [12_045_255, "59357df99ecbb1ce6a665fd6e848ef8c73336e7c934e8b0078b64dbe2f5df05f"],
};
/** Our own build of audio.cpp for the graphics card (`native/`), from this repository. */
const NATURAL: Record<string, [bytes: number, sha256: string]> = {
  "linux-x64": [14_174_229, "9e546406aa43fb7e2a34f2c419e395ca70e0b7b02c9a1b929d39600f0e3a6904"],
  "win-x64": [14_188_814, "459f431d8f51dea35ad5ff264fe20339c7266175f0cd0ac8059ec699cb866670"],
};
/** Our own build of llama.cpp, for the clean-up. */
const WRITER: Record<string, [bytes: number, sha256: string]> = {
  "linux-x64": [4_971_278, "fe2e87ace3e058bf8265338d2e5260bac60fcf01283515f0423486e8cc16e568"],
  "win-x64": [4_858_467, "1fec14e47f4e06867bcd35c3c2dd9dcaa198ed8a5996ca6aa09decec32e23688"],
};
const WRITER_VERSION = "2";
/** The first one can put right, but not think. */
const WRITER_BEFORE = ["1"];
export const NATURAL_VERSION = "2";
/** The programs that can do it too: the first one can speak, but not listen. */
const NATURAL_BEFORE = ["1"];
const asr = hf("csukuangfj2/sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03", "ce812cc05d858539a68dd42e86f4fd7a9ce1acf0");
const sensevoice = hf("csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17", "2365baeacb507f821a0c8120fcee3d484dba7a07");
const parakeet = hf("csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8", "1b9656b62082e659d631466eedad15e7fa75b2e0");
// The 560 ms export: words every half second, and 0.3 of real time to compute (DESIGN.md).
const nemotron = hf("csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11", "ab43d895f5985b1bbab8b6eac8607fcdc05343f3");
const supertonic = hf("csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11", "cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4");
const silero = hf("onnx-community/silero-vad", "e71cae966052b992a7eca6b17738916ce0eca4ec");
const matcha = hf("csukuangfj/matcha-icefall-zh-en", "fbe59d77057428c32111d5f3ea4ed67a7d440c61");
const vocoder = hf("csukuangfj/sherpa-onnx-vocoders", "ba83e216a24b2b756cccd01291cbd9953ba46079");
const gguf = hf("audio-cpp/audio.cpp-gguf", "b0cc520b36ebcf0434a97184224a670677379895");
const gemma = hf("unsloth/gemma-4-E4B-it-qat-GGUF", "8c5a9e4fd5482e2be20fe0bf013b4c262a8f4265");
const qwen4 = hf("unsloth/Qwen4-35B-A3B-GGUF", "e1bd2361e113c6445bcacb4f1f9c8b99e46a2dda");
const words = hf("csukuangfj/kokoro-multi-lang-v1_1", "ab6064781289267ddf04cba00aeb701911449da0");

export const platformOf = (platform = process.platform, arch = process.arch) => `${platform === "win32" ? "win" : platform}-${arch}`;
export function catalog(platform = platformOf()): Part[] {
  const runtime = RUNTIMES[platform], natural = NATURAL[platform], writer = WRITER[platform], ours = (name: string) => `https://raw.githubusercontent.com/qizhu8/pkm-official-plugins/main/binaries/${name}-${platform}.tgz`;
  return [
    ...(runtime ? [{ id: "runtime" as const, version: `${RUNTIME}-${platform}`, name: `sherpa-onnx ${RUNTIME}`, licence: "Apache-2.0", source: "https://github.com/k2-fsa/sherpa-onnx",
      files: [{ name: "runtime.tgz", url: `https://registry.npmjs.org/sherpa-onnx-${platform}/-/sherpa-onnx-${platform}-${RUNTIME}.tgz`, bytes: runtime[0], sha256: runtime[1], unpack: /\.(?:node|dll|so|dylib)$/ }] }] : []),
    { id: "tts", version: "matcha-zh-en-20251010", name: "Matcha-TTS zh-en", licence: "Apache-2.0", source: "https://modelscope.cn/models/dengcunqin/matcha_tts_zh_en_20251010", files: [
      matcha("model-steps-3.onnx", 75_717_082, "524286bf6cf11be74329ae1c682ac69e34d6860c2ea9fd1290319d561540b16a"),
      vocoder("vocos-16khz-univ.onnx", 53_882_848, "b599142a1fb8ff03de3e84ac35ff537c619e56f4267a6fe894851a42844acf9e"),
      matcha("lexicon.txt", 1_400_278, "599efdcdaff4df2a123ce988c2cb90abcd59b919ef609ce36eb587d68b7ca2c0"),
      matcha("tokens.txt", 21_146, "77fee8e5e5dd96b3547119e6159292c648e99e065c54c97777722e3ce710b9a4"),
      words("lexicon-us-en.txt", 5_956_885, "7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14")] },
    { id: "asr", version: "x-asr-zh-en-2026-06-03", name: "X-ASR zh-en (int8)", licence: "Apache-2.0", source: "https://github.com/Gilgamesh-J/X-ASR", files: [
      asr("encoder-epoch-99-avg-1.int8.onnx", 161_744_450, "fe0198b52626f2a1012ebb6d6a7259c5137c4c964f3a524135e353f4687b5d14"),
      asr("decoder-epoch-99-avg-1.onnx", 11_309_084, "a9fe7c320337e6f510809c028a8accf074d45f42aab852e2d29830babc41a3f9"),
      asr("joiner-epoch-99-avg-1.int8.onnx", 2_581_422, "aedb7fa697b2ab43f20499826fff7c997eea7d67db77be97769aeeeb726e63b3"),
      asr("tokens.txt", 58_806, "b818a60878b9aae978cbb8ad594acbd403d76d1af2e31ef4197c84e2dbdba27c")] },
    { id: "sensevoice", version: "small-2024-07-17", name: "SenseVoice Small (int8)", licence: "FunASR Model License 1.1", source: "https://github.com/FunAudioLLM/SenseVoice", files: [
      sensevoice("model.int8.onnx", 239_233_841, "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
      sensevoice("tokens.txt", 315_894, "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc")] },
    { id: "parakeet", version: "tdt-0.6b-v3", name: "Parakeet TDT 0.6B v3 (int8)", licence: "CC-BY-4.0", source: "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3", files: [
      parakeet("encoder.int8.onnx", 653_312_901, "75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f"),
      parakeet("decoder.int8.onnx", 11_845_274, "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5"),
      parakeet("joiner.int8.onnx", 6_355_277, "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98"),
      parakeet("tokens.txt", 93_939, "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d")] },
    { id: "nemotron", version: "3.5-streaming-560ms-2026-06-11", name: "Nemotron 3.5 ASR Streaming 0.6B (int8)", licence: "OpenMDW-1.1", source: "https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b", files: [
      nemotron("encoder.int8.onnx", 657_601_403, "012e9321373af99021415e0b0eb3ec827b4be3153be6f30d9b448fe65e896e68"),
      nemotron("decoder.int8.onnx", 14_978_075, "19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0"),
      nemotron("joiner.int8.onnx", 9_504_438, "4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce"),
      nemotron("tokens.txt", 131_440, "729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a")] },
    { id: "supertonic", version: "3-2026-05-11", name: "Supertonic 3 (int8)", licence: "OpenRAIL-M", source: "https://huggingface.co/Supertone/supertonic-3", files: [
      supertonic("duration_predictor.int8.onnx", 3_700_147, "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db"),
      supertonic("text_encoder.int8.onnx", 36_416_150, "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff"),
      supertonic("vector_estimator.int8.onnx", 78_400_833, "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd"),
      supertonic("vocoder.int8.onnx", 25_991_073, "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152"),
      supertonic("tts.json", 8_253, "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09"),
      supertonic("unicode_indexer.bin", 262_144, "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30"),
      supertonic("voice.bin", 517_168, "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8")] },
    ...(natural ? [{ id: "natural" as const, version: `${NATURAL_VERSION}-${platform}`, name: "audio.cpp 0.9.9, built by PKM", licence: "Apache-2.0", source: "https://github.com/0xShug0/audio.cpp",
      files: [{ name: "natural.tgz", url: ours(`pkm-natural-${NATURAL_VERSION}`), bytes: natural[0], sha256: natural[1], unpack: /pkm-natural(?:\.exe)?$|LICENSE/ }] },
    // Never the 4-bit file of this model: it did not stop at the end of a sentence (35 s for 7 s).
    { id: "qwen3tts" as const, version: "1.7b-q8-2026-12-24", name: "Qwen3-TTS 1.7B CustomVoice (8 bit)", licence: "Apache-2.0", source: "https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice", files: [
      gguf("model.gguf", 2_817_055_200, "c8ac3f94b6e73f137c0e7ecc9270bc8faec7a476ff799b87e48844d1d0987ac3", "Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF/qwen3-tts-12hz-1.7b-customvoice-q8_0.gguf")] },
    { id: "voxcpm2" as const, version: "q8-2026-12-24", name: "VoxCPM2 (8 bit)", licence: "Apache-2.0", source: "https://huggingface.co/openbmb/VoxCPM2", files: [
      gguf("model.gguf", 2_955_007_488, "8df1faf274e1bdeedef1fd9ddd6aba6632536f66f2e080991d2352af35ceef72", "VoxCPM2-GGUF/voxcpm2-q8_0.gguf")] },
    { id: "qwen3asr" as const, version: "1.7b-q8-2026-12-24", name: "Qwen3-ASR 1.7B (8 bit)", licence: "Apache-2.0", source: "https://huggingface.co/Qwen/Qwen3-ASR-1.7B", files: [
      gguf("model.gguf", 2_473_017_600, "3bc2462eca3a3a8f56abcd860d0943ffdc0546547dde55a9d08589607d6f3936", "Qwen3-ASR-1.7B-GGUF/qwen3-asr-1.7b-q8_0.gguf")] }] : []),
    ...(writer ? [{ id: "writer" as const, version: `${WRITER_VERSION}-${platform}`, name: "llama.cpp b13793, built by PKM", licence: "MIT", source: "https://github.com/ggml-org/llama.cpp",
      files: [{ name: "writer.tgz", url: ours(`pkm-writer-${WRITER_VERSION}`), bytes: writer[0], sha256: writer[1], unpack: /pkm-writer(?:\.exe)?$|LICENSE/ }] },
    { id: "gemma4" as const, version: "e4b-qat-2026-06", name: "Gemma 4 E4B (4 bit)", licence: "Apache-2.0", source: "https://huggingface.co/google/gemma-4-E4B-it", files: [
      gemma("model.gguf", 4215695776, "df0fd4ee07072c607c29a0a1cb4f98918426cca12f45a2776bdd6ee6d09a4de3", "gemma-4-E4B-it-qat-UD-Q4_K_XL.gguf")] },
    // The second file is found by its name.
    { id: "qwen4" as const, version: "35b-a3b-q4-2026-12", name: "Qwen4 35B-A3B (4 bit)", licence: "Apache-2.0", source: "https://huggingface.co/Qwen/Qwen4-35B-A3B", files: [
      qwen4("model-00001-of-00002.gguf", 23_664_328_800, "d37d19099ff3c2eebc58c0bea9e0919fb4a1a4697d61e6081660762489b5f433", "UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf"),
      qwen4("model-00002-of-00002.gguf", 11_520_258_240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4", "UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf")] }] : []),
    { id: "vad", version: "silero-5", name: "Silero VAD", licence: "MIT", source: "https://github.com/snakers4/silero-vad", files: [
      silero("model.onnx", 2_243_022, "a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808", "onnx/model.onnx")] },
  ];
}
/** `write`: puts right what was heard. `think`: answers as the manager. */
export type Use = "voice" | "listen" | "write" | "think";
/** A model the user can choose. The first of each use is the default. */
export interface Model {
  id: "x-asr" | "sense-voice" | "parakeet" | "nemotron" | "qwen3-asr" | "gemma-4" | "qwen4-35b" | "matcha" | "supertonic" | "qwen3-tts" | "voxcpm2"; use: Use;
  /** What it understands or speaks, the most asked for first. */
  languages: Lang[];
  part: Part["id"]; by: string; licenceUrl: string;
  /** The licence limits what it may be used for, and whoever passes it on has to say so: shown before the download. */
  limits?: boolean;
  /** Runs on a graphics card, in our program: what it needs there, and its fixed settings. */
  card?: { family: string; /** Memory of the card, measured. */ needMb: number; options: Record<string, string>; session?: Record<string, string> };
  /** Others make fewer mistakes in the languages they have too (measured in DESIGN.md): said before the download. */
  rough?: boolean;
}
export const MODELS: readonly Model[] = [
  { id: "x-asr", use: "listen", part: "asr", languages: ["zh", "en"], by: "X-ASR", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0" },
  { id: "sense-voice", use: "listen", part: "sensevoice", languages: ["ja", "ko", "yue", "zh", "en"], by: "FunAudioLLM, Alibaba Group", licenceUrl: "https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE" },
  { id: "parakeet", use: "listen", part: "parakeet", by: "NVIDIA", licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
    languages: ["en", "fr", "es", "de", "it", "pt", "ru", "nl", "pl", "uk", "sv", "da", "fi", "cs", "sk", "hu", "ro", "bg", "el", "hr", "sl", "et", "lv", "lt", "mt"] },
  // Only what NVIDIA calls ready without more training; Greek, Thai, Hebrew and others are in it, but not usable yet.
  { id: "nemotron", use: "listen", part: "nemotron", by: "NVIDIA", licenceUrl: "https://openmdw.ai/license/1-1/", rough: true,
    languages: ["ar", "hi", "tr", "vi", "nb", "en", "ja", "ko", "fr", "es", "de", "it", "pt", "ru", "nl", "uk", "zh", "pl", "sv", "cs", "da", "bg", "fi", "hr", "sk", "hu", "ro", "et"] },
  // Reads the finished sentence again, for one of the others: they find the pauses, show the words at once and take over when the card is busy.
  { id: "qwen3-asr", use: "listen", part: "qwen3asr", by: "Qwen, Alibaba Group", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0", languages: ["zh", "en"], card: { family: "qwen3_asr", needMb: 3300, options: {} } },
  { id: "matcha", use: "voice", part: "tts", languages: ["zh", "en"], by: "dengcunqin", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0" },
  { id: "supertonic", use: "voice", part: "supertonic", by: "Supertone", licenceUrl: "https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE", limits: true,
    languages: ["ja", "ko", "fr", "es", "de", "en", "it", "pt", "ru", "ar", "hi", "nl", "pl", "uk", "sv", "da", "fi", "cs", "sk", "hu", "ro", "bg", "el", "hr", "sl", "et", "lv", "lt", "tr", "vi", "id"] },
  { id: "qwen3-tts", use: "voice", part: "qwen3tts", by: "Qwen, Alibaba Group", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0", languages: ["zh", "en", "ja", "ko", "fr", "de", "es", "it", "pt", "ru"],
    card: { family: "qwen3_tts", needMb: 2600, options: {} } },
  { id: "voxcpm2", use: "voice", part: "voxcpm2", by: "OpenBMB", licenceUrl: "https://huggingface.co/openbmb/VoxCPM2#limitations", limits: true, languages: ["zh", "en", "ja", "ko", "fr", "de", "es", "it", "pt", "ru"],
    card: { family: "voxcpm2", needMb: 4000, options: { retry_badcase: "false" } } },
  { id: "gemma-4", use: "write", part: "gemma4", by: "Google", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0", languages: ["zh", "en"], card: { family: "gemma4", needMb: 3000, options: {} } },
  { id: "qwen4-35b", use: "think", part: "qwen4", by: "Qwen, Alibaba Group", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0", languages: ["zh", "en"], card: { family: "qwen4", needMb: 22_700, options: {} } },
];
/** The models there are for this kind of computer. */
export const offered = (platform = platformOf()) => { const parts = catalog(platform); return MODELS.filter(m => parts.some(p => p.id === m.part)); };
/** Our program that runs it on the card. */
const programOf = (m: Model): Part["id"] => m.use === "write" || m.use === "think" ? "writer" : "natural";
export const modelOf = (id: unknown) => MODELS.find(m => m.id === id);
export const partsOf = (m: Model, platform = platformOf()) => catalog(platform).filter(p => m.card ? p.id === programOf(m) || p.id === m.part : p.id === "runtime" || p.id === m.part || m.use === "listen" && p.id === "vad");
/** Whether there is a runtime for this kind of computer at all. */
export const possible = (platform = platformOf()) => catalog(platform).some(p => p.id === "runtime");
/** Where the parts are, when all are there. */
export function pathsFor(ctx: PluginContext, m: Model): Paths | null {
  const parts = partsOf(m), at = (id: Part["id"]) => folderOf(ctx, parts.find(p => p.id === id)!);
  if (m.card || !possible() || !parts.every(p => installed(ctx, p))) return null;
  return m.use === "voice" ? { runtime: at("runtime"), tts: { kind: m.id as "matcha", dir: at(m.part) } } : { runtime: at("runtime"), vad: at("vad"), asr: { kind: m.id as "x-asr", dir: at(m.part) } };
}
/** The program and the weights of a voice for the graphics card, when both are there. */
export function naturalFor(ctx: PluginContext, m: Model): { program: string; model: string } | null {
  const own = partsOf(m).find(p => p.id === m.part), program = programFor(ctx, m);
  return m.card && own && program && installed(ctx, own) ? { program, model: path.join(folderOf(ctx, own), own.files[0].name) } : null;
}
/** The program for it that is here. */
export function programFor(ctx: PluginContext, m: Model): string | null {
  const now = partsOf(m).find(p => p.id === programOf(m));
  if (!now) return null;
  const all = [now, ...(m.use === "voice" ? NATURAL_BEFORE : m.use === "write" ? WRITER_BEFORE : []).map(v => ({ ...now, version: now.version.replace(/^\d+/, v) }))], here = all.find(p => installed(ctx, p));
  return here ? programIn(ctx, here) : null;
}
/** What has to be fetched for it. */
export const missingFor = (ctx: PluginContext, m: Model, parts = partsOf(m)) => parts.filter(p => p.id === programOf(m) ? !programFor(ctx, m) : !installed(ctx, p));
export const programIn = (ctx: PluginContext, program: Part) => path.join(folderOf(ctx, program), `pkm-${program.id}${process.platform === "win32" ? ".exe" : ""}`);
/** Whether everything of this model is there. */
export const complete = (ctx: PluginContext, m: Model) => m.card ? !!naturalFor(ctx, m) : !!pathsFor(ctx, m);
export const bytesOf = (parts: Part[]) => parts.reduce((n, p) => n + p.files.reduce((m, f) => m + f.bytes, 0), 0);
export const mb = (bytes: number) => Math.round(bytes / 1e6);

const RECORD = "part.json";
const home = (ctx: PluginContext) => path.join(ctx.dataDir, "voice");
export const folderOf = (ctx: PluginContext, part: Part) => path.join(home(ctx), `${part.id}-${part.version}`);
export function installed(ctx: PluginContext, part: Part): boolean {
  try { return JSON.parse(fs.readFileSync(path.join(folderOf(ctx, part), RECORD), "utf8")).version === part.version; } catch { return false; }
}

/** The files of a .tgz (npm packages: plain ustar, short names). */
export function* untar(tar: Buffer): Generator<{ name: string; data: Buffer }> {
  for (let at = 0; at + 512 <= tar.length;) {
    const text = (from: number, n: number) => tar.toString("latin1", at + from, at + from + n).replace(/\0.*$/s, "");
    const name = text(0, 100);
    if (!name) return;
    const size = parseInt(text(124, 12).trim() || "0", 8), type = text(156, 1), prefix = text(257, 5) === "ustar" ? text(345, 155) : "";
    if (!Number.isSafeInteger(size) || at + 512 + size > tar.length) throw Object.assign(new Error("the package is damaged"), { code: "DAMAGED" });
    if (type === "" || type === "0") yield { name: prefix ? `${prefix}/${name}` : name, data: tar.subarray(at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

export interface Fetched { signal: AbortSignal; report(done: number, total: number): void; fetch?: typeof fetch; /** Without a byte for so long, it asks again. */ stallMs?: number; /** For tests: how a folder gets its name, and the first wait when that fails. */ rename?: typeof fs.renameSync; renameMs?: number }
let installing: Promise<unknown> = Promise.resolve();
/** Windows: a scanner looks into new files, and until it is done their folder cannot get its name. It is tried for about half a minute. */
const HELD = ["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"];
async function named(from: string, to: string, signal: AbortSignal, rename: typeof fs.renameSync, first: number) {
  for (let wait = first; ; wait = Math.min(wait * 2, first * 20)) {
    try { return rename(from, to); } catch (error) {
      if (signal.aborted || !HELD.includes((error as { code?: string }).code ?? "") || wait >= first * 20) throw Object.assign(error as Error, { held: true });
      await new Promise(r => setTimeout(r, wait));
    }
  }
}
/** What is there of a file from the last time, read into its checksum. */
async function begun(file: string, bytes: number, hash: ReturnType<typeof createHash>): Promise<number> {
  const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (!size || size > bytes) return 0;
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk as Buffer);
  return size;
}
/** Where he puts files that he got himself, when this computer may not fetch them. What they are called does not matter: what is in them does. */
export const broughtFolder = (ctx: PluginContext) => path.join(home(ctx), "import");
const LIST = "what belongs here.txt";
/** The published file among those he brought, down to the last byte. */
async function brought(ctx: PluginContext, file: PartFile): Promise<string | null> {
  const dir = broughtFolder(ctx);
  let names: string[]; try { names = fs.readdirSync(dir); } catch { return null; }
  for (const name of names) {
    const at = path.join(dir, name);
    try {
      const is = fs.lstatSync(at); if (!is.isFile() || is.size !== file.bytes) continue;
      const hash = createHash("sha256"); await begun(at, file.bytes, hash);
      if (hash.digest("hex") === file.sha256) return at;
    } catch { /* he is still copying it, or another program has it */ }
  }
  return null;
}
/** What is still missing, for him to get in another way that is allowed: in a file beside where it belongs. */
function asks(ctx: PluginContext, part: Part, stage: string): string | undefined {
  const dir = broughtFolder(ctx), open = part.files.filter(f => { try { return fs.statSync(path.join(stage, f.name)).size !== f.bytes; } catch { return true; } });
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, LIST), [`${part.name}: put these files into this folder, then click Get it again. Any file name will do; PKM checks the contents.`, `${part.name}：把这些文件放进这个文件夹，再点一次下载。文件名不限，PKM 会核对内容。`, "",
      ...open.flatMap(f => [f.url, `  ${f.bytes} bytes, SHA-256 ${f.sha256}`])].join("\r\n"));
    return dir;
  } catch { return undefined; }
}
/** Fetch what is missing. A part is there completely, or not at all. One after the other: two models share parts. */
export function install(ctx: PluginContext, parts: Part[], how: Fetched): Promise<void> {
  const work = installing.then(() => { how.signal.throwIfAborted(); return fetchAll(ctx, parts, how); });
  installing = work.catch(() => undefined);
  return work;
}
async function fetchAll(ctx: PluginContext, parts: Part[], { signal, report, fetch: get = fetch, stallMs = 30_000, rename = fs.renameSync, renameMs = 500 }: Fetched): Promise<void> {
  const place = async (part: Part) => {
    const target = folderOf(ctx, part);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    await named(`${target}.new`, target, signal, rename, renameMs);
    await ctx.call("pkm.gc", "register", { path: path.relative(ctx.dataDir, target).split(path.sep).join("/"), kind: "cache", pinned: true, group: "voice" }).catch(() => undefined);
  };
  // All of it was there the last time, only its name was held back.
  for (const p of parts) if (!installed(ctx, p)) {
    let there = "";
    try { there = JSON.parse(fs.readFileSync(path.join(`${folderOf(ctx, p)}.new`, RECORD), "utf8")).version; } catch { continue; }
    if (there === p.version) await place(p);
  }
  const missing = parts.filter(p => !installed(ctx, p)), total = bytesOf(missing);
  if (!missing.length) return;
  fs.mkdirSync(home(ctx), { recursive: true });
  try {
    const disk = fs.statfsSync(home(ctx)), free = disk.bavail * disk.bsize;
    if (free < total + 300e6) throw Object.assign(new Error(`Not enough disk space: ${mb(total)} MB are needed, ${mb(free)} MB are free.`), { code: "SPACE", need: mb(total), free: mb(free) });
  } catch (error) { if ((error as { code?: string }).code === "SPACE") throw error; }
  let done = 0;
  for (const part of missing) {
    const stage = `${folderOf(ctx, part)}.new`, own: string[] = [];
    fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
    try {
      for (const file of part.files) for (let first = true; ; first = false) {
        const to = path.join(stage, file.name);
        if (first && (!fs.existsSync(to) || fs.statSync(to).size !== file.bytes)) { const his = await brought(ctx, file); if (his) { fs.copyFileSync(his, to); own.push(his); } }
        let hash = createHash("sha256"), size = await begun(to, file.bytes, hash);
        const had = size > 0;
        if (!had) fs.rmSync(to, { force: true });
        const out = fs.openSync(to, "a", 0o600);
        done += size; if (size) report(done, total);
        try {
          // A file of some GB: when the connection breaks, it goes on from there instead of from the beginning.
          for (let tries = 0; size < file.bytes;) {
            const stalled = new AbortController(), timer = setTimeout(() => stalled.abort(Object.assign(new Error("No answer, the network is silent."), { code: "ETIMEDOUT" })), stallMs);
            try {
              const response = await get(file.url, { signal: AbortSignal.any([signal, stalled.signal]), redirect: "follow", ...(size ? { headers: { Range: `bytes=${size}-` } } : {}) });
              // A page instead of the file, or "forbidden": something between here and the publisher does not let it through.
              if ([401, 403, 407, 451, 511].includes(response.status) || response.ok && /^text\/html\b/i.test(response.headers.get("content-type") ?? "")) throw Object.assign(new Error(`Not let through (${response.status}): ${file.url}`), { code: "BLOCKED", host: new URL(file.url).hostname });
              // This server cannot go on in the middle: from the beginning.
              if (size && response.status === 200) { fs.ftruncateSync(out, 0); done -= size; size = 0; hash = createHash("sha256"); }
              if (!response.ok || !response.body || size && response.status !== 206) throw Object.assign(new Error(`Download failed (${response.status}): ${file.name}`), { code: "HTTP" });
              for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
                signal.throwIfAborted(); timer.refresh();
                size += chunk.byteLength; done += chunk.byteLength; tries = 0;
                if (size > file.bytes) break;
                hash.update(chunk); fs.writeSync(out, chunk);
                report(done, total);
              }
              break;
            } catch (error) {
              const code = (error as { code?: string }).code ?? "";
              (error as { host?: string }).host ??= new URL(file.url).hostname;
              if (signal.aborted || !size && !stalled.signal.aborted || size >= file.bytes || ["BLOCKED", "HTTP", "ENOSPC"].includes(code) || ++tries > (size ? 5 : 2)) throw error;
              await new Promise(r => setTimeout(r, 1000 * tries));
            } finally { clearTimeout(timer); }
          }
        } finally { fs.closeSync(out); }
        const right = size === file.bytes && hash.digest("hex") === file.sha256;
        // The part from the last time may be the wrong one: once more from the beginning.
        if (!right && had && first) { fs.rmSync(to, { force: true, maxRetries: 5, retryDelay: 200 }); done -= size; continue; }
        if (!right) throw Object.assign(new Error(`${file.name} is not the published file. It was thrown away.`), { code: "DAMAGED" });
        if (file.unpack) {
          for (const entry of untar(gunzipSync(fs.readFileSync(to), { maxOutputLength: 200e6 }))) if (file.unpack.test(entry.name)) fs.writeFileSync(path.join(stage, path.basename(entry.name)), entry.data, { mode: 0o700 });
        }
        break;
      }
      // Kept until all is there: with it the next try needs no download.
      for (const file of part.files) if (file.unpack) fs.rmSync(path.join(stage, file.name), { force: true, maxRetries: 10, retryDelay: 200 });
      fs.writeFileSync(path.join(stage, RECORD), JSON.stringify({ version: part.version, name: part.name, licence: part.licence, source: part.source, files: part.files.map(({ name, url, sha256 }) => ({ name, url, sha256 })) }, null, 2));
      await place(part);
      for (const f of own) fs.rmSync(f, { force: true });
      if (own.length) fs.rmSync(path.join(broughtFolder(ctx), LIST), { force: true });
    } catch (error) {
      // What came stays for the next try, but not when he stopped it, when it is wrong, or when the disk is full.
      if (!signal.aborted && !(error as { held?: boolean }).held && !/^(?:DAMAGED|ENOSPC|Z_.*)$/.test((error as { code?: string }).code ?? "")) (error as { bring?: string }).bring = asks(ctx, part, stage);
      const code = (error as { code?: string }).code ?? "", whole = (f: PartFile) => { try { return fs.statSync(path.join(stage, f.name)).size > 0; } catch { return false; } };
      if (signal.aborted || code === "DAMAGED" || code === "ENOSPC" || /^Z_/.test(code) || !part.files.some(whole) && !fs.existsSync(path.join(stage, RECORD))) try { fs.rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* held: the next try uses or removes it */ }
      throw error;
    }
  }
  sweep(ctx, parts);
}
/** Older versions of the parts, after a newer one is there. */
function sweep(ctx: PluginContext, parts: Part[]) {
  const keep = new Set(parts.map(p => path.basename(folderOf(ctx, p))));
  for (const name of fs.readdirSync(home(ctx))) if (!keep.has(name) && parts.some(p => name.startsWith(`${p.id}-`))) try { fs.rmSync(path.join(home(ctx), name), { recursive: true, force: true }); } catch { /* A program of it still runs (Windows): the next time. */ }
}
/** Removes what only this model needs. */
export async function remove(ctx: PluginContext, m: Model): Promise<void> {
  const others = MODELS.filter(x => x !== m && complete(ctx, x)).flatMap(x => partsOf(x).map(p => p.id));
  for (const part of partsOf(m)) for (const name of fs.existsSync(home(ctx)) ? fs.readdirSync(home(ctx)).filter(n => n.startsWith(`${part.id}-`)) : []) {
    if (others.includes(part.id)) continue;
    const folder = path.join(home(ctx), name);
    await ctx.call("pkm.gc", "release", { path: `voice/${path.basename(folder)}` }).catch(() => undefined);
    // On Windows a file is locked until the process that had it is really gone.
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
