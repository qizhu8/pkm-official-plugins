/**
 * The speakers of the natural voices: a fixed list with fixed ids. The same id is the same person on every computer, after
 * every start and every update: Qwen3's own presets, and voices made once with VoxCPM2 whose recording is in `assets/`.
 * Nothing here is made up while PKM runs. Do not reuse an id for another sound.
 */
export interface Speaker { id: string; model: "qwen3-tts" | "voxcpm2"; name: string; /** What it sounds like, in a few words. */ sounds: { en: string; "zh-hans": string }; preset?: string; file?: string }
const s = (id: string, name: string, en: string, zh: string): Speaker => ({ id, model: "qwen3-tts", name, sounds: { en, "zh-hans": zh }, preset: id });
export const SPEAKERS: readonly Speaker[] = [
  s("serena", "Serena", "female, warm, gentle", "女声，温柔"),
  s("vivian", "Vivian", "female, bright, young", "女声，明亮年轻"),
  s("uncle_fu", "Uncle Fu", "male, low, mellow", "男声，低沉醇厚"),
  s("ryan", "Ryan", "male, lively", "男声，有活力"),
  s("aiden", "Aiden", "male, clear, sunny", "男声，清朗"),
  { id: "f1", model: "voxcpm2", name: "Lin", sounds: { en: "female, warm, clear", "zh-hans": "女声，温暖清晰" }, file: "vox-f1.wav" },
  { id: "m1", model: "voxcpm2", name: "Chen", sounds: { en: "male, calm", "zh-hans": "男声，沉稳" }, file: "vox-m1.wav" },
];
