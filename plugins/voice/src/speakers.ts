/**
 * Everybody who can speak: a fixed list. An id is the same person in every sentence, after every start and update and on
 * every computer: a preset of a model, a recording in `assets/` (voices made once with VoxCPM2, by us), or fixed numbers for
 * the filter (`timbre.ts`). Nothing is made up while PKM runs. Never give an id another sound: add a new one.
 */
import type { Timbre } from "./timbre.js";

export interface Speaker {
  id: string; model: "matcha" | "supertonic" | "qwen3-tts" | "voxcpm2"; name: string;
  /** What it sounds like, in a few words. */
  sounds: { en: string; "zh-hans": string };
  /** Matcha has one voice; the others are made out of it. */
  timbre?: Timbre;
  /** Supertonic's own number. */
  sid?: number;
  /** Qwen3's own name. */
  preset?: string;
  /** The recording that VoxCPM2 speaks like. */
  file?: string;
  /** Who takes over while the graphics card is not there: as many persons stay apart. */
  instead?: string;
}
const who = (model: Speaker["model"]) => (id: string, name: string, en: string, zh: string, more: Partial<Speaker>): Speaker => ({ id, model, name, sounds: { en, "zh-hans": zh }, ...more });
const matcha = who("matcha"), supertonic = who("supertonic"), qwen = who("qwen3-tts"), vox = who("voxcpm2");
/** The first of each model is the one that speaks when nobody is named. */
export const SPEAKERS: readonly Speaker[] = [
  matcha("mei", "Mei", "female, clear", "女声，清晰", {}),
  matcha("lan", "Lan", "female, low, calm", "女声，低沉从容", { timbre: { pitch: 0.68, formants: 0.94, warm: 2, pace: 0.94 } }),
  matcha("bo", "Bo", "male, calm", "男声，沉稳", { timbre: { pitch: 0.48, formants: 0.84, warm: 2 } }),
  matcha("xi", "Xi", "young, bright", "年轻，明亮", { timbre: { pitch: 1.05, formants: 1.16, warm: -2, pace: 1.06 } }),
  supertonic("ada", "Ada", "female, clear", "女声，清晰", { sid: 0 }),
  supertonic("eva", "Eva", "female, bright", "女声，明亮", { sid: 3 }),
  supertonic("leo", "Leo", "male, light", "男声，轻快", { sid: 5 }),
  supertonic("max", "Max", "male, low", "男声，低沉", { sid: 9 }),
  qwen("serena", "Serena", "female, warm, gentle", "女声，温柔", { preset: "serena", instead: "mei" }),
  qwen("vivian", "Vivian", "female, bright, young", "女声，明亮年轻", { preset: "vivian", instead: "xi" }),
  qwen("uncle_fu", "Uncle Fu", "male, low, mellow", "男声，低沉醇厚", { preset: "uncle_fu", instead: "bo" }),
  qwen("ryan", "Ryan", "male, lively", "男声，有活力", { preset: "ryan", instead: "bo" }),
  qwen("aiden", "Aiden", "male, clear, sunny", "男声，清朗", { preset: "aiden", instead: "bo" }),
  vox("f1", "Lin", "female, warm, young", "女声，温暖年轻", { file: "vox-f1.wav", instead: "mei" }),
  vox("f2", "Hua", "female, low, calm", "女声，低沉从容", { file: "vox-f2.wav", instead: "lan" }),
  vox("m1", "Chen", "male, calm", "男声，沉稳", { file: "vox-m1.wav", instead: "bo" }),
  vox("m2", "Yu", "male, bright, young", "男声，明亮年轻", { file: "vox-m2.wav", instead: "xi" }),
  vox("m3", "Qin", "male, old, rough", "男声，年长沙哑", { file: "vox-m3.wav", instead: "bo" }),
];
export const speakersOf = (model: string) => SPEAKERS.filter(s => s.model === model);
/** `matcha/bo` → the person; `matcha` alone is its first one. */
export function speakerOf(voice: unknown): Speaker | undefined {
  const [model, id] = typeof voice === "string" ? voice.split("/") : [];
  return SPEAKERS.find(s => s.model === model && (id === undefined || s.id === id));
}
export const idOf = (s: Speaker) => `${s.model}/${s.id}`;
