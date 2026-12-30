/**
 * Which language a text is in, without a model and without asking anybody: by its script, and for Latin and Cyrillic by
 * the words and letters that are frequent in each language. Whole sentences are told apart well; two or three words are
 * not. So there is always a `hint`: the language around the text. It wins unless the text clearly says something else.
 */
import { WORDS } from "./words.js";

/** ISO 639-1, except `yue` (Cantonese) and `nb` (Norwegian). */
export type Lang = string;

const HAN = /\p{Script=Han}/gu, KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, HANGUL = /\p{Script=Hangul}/gu, LATIN = /\p{Script=Latin}+/gu, CYRILLIC = /\p{Script=Cyrillic}+/gu;
/** Scripts of one language, or nearly: the first that has letters of its own wins. */
const SCRIPTS: Array<[RegExp, (text: string) => Lang]> = [
  [/\p{Script=Arabic}/gu, t => /[ٹڈڑےں]/.test(t) ? "ur" : /[پچژگ]/.test(t) ? "fa" : "ar"], [/\p{Script=Greek}/gu, () => "el"], [/\p{Script=Devanagari}/gu, () => "hi"], [/\p{Script=Hebrew}/gu, () => "he"], [/\p{Script=Thai}/gu, () => "th"],
  [/\p{Script=Bengali}/gu, () => "bn"], [/\p{Script=Tamil}/gu, () => "ta"], [/\p{Script=Telugu}/gu, () => "te"], [/\p{Script=Gujarati}/gu, () => "gu"], [/\p{Script=Kannada}/gu, () => "kn"], [/\p{Script=Malayalam}/gu, () => "ml"],
  [/\p{Script=Georgian}/gu, () => "ka"], [/\p{Script=Armenian}/gu, () => "hy"], [/\p{Script=Khmer}/gu, () => "km"], [/\p{Script=Lao}/gu, () => "lo"], [/\p{Script=Myanmar}/gu, () => "my"], [/\p{Script=Ethiopic}/gu, () => "am"],
];
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
/** The code of a tag: "zh-Hans-CN" is zh, "nb_NO" and "no" are nb, "zh-HK" is Cantonese. */
export function codeOf(tag: string): Lang {
  const [code, ...rest] = tag.toLowerCase().split(/[-_]/);
  return code === "no" ? "nb" : code === "fil" ? "tl" : code === "zh" && rest.some(r => r === "hk" || r === "mo") ? "yue" : code;
}

const TABLE = Object.entries(WORDS).map(([lang, { words, letters }]) => ({ lang, rank: new Map(words.split(" ").map((w, i) => [w, i])), letters, cyrillic: /\p{Script=Cyrillic}/u.test(words) }));
/** How much the language around a text counts: more than one frequent word, less than two. */
const HINT = 5;
/** Asked for more often than the rest: they win when it is close. */
const COMMON = new Set(["en", "es", "fr", "de", "it", "pt", "ru"]);
function byWords(text: string, cyrillic: boolean, hint: Lang): Lang {
  if (cyrillic && /[іїєґ]/i.test(text)) return "uk";
  if (cyrillic && /[ыэё]/i.test(text)) return "ru";
  if (/[¿¡]/.test(text)) return "es";
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [], special = text.toLowerCase().match(/[^\u0000-\u007f\P{L}]/gu) ?? [];
  let best = hint, top = -Infinity;
  for (const l of TABLE) {
    if (l.cyrillic !== cyrillic) continue;
    let score = (l.lang === hint ? HINT : 0) + (COMMON.has(l.lang) ? 1 : 0);
    for (const w of words) { const at = l.rank.get(w); score -= Math.log(at === undefined ? 400 : at + 4); }
    for (const c of special) score -= l.letters.includes(c) ? 2 : 5;
    if (score > top || score === top && l.lang === hint) { top = score; best = l.lang; }
  }
  return best;
}
const latin = (text: string, hint: Lang) => byWords(text, false, TABLE.some(l => l.lang === hint && !l.cyrillic) ? hint : "en");

/** The language most of the text is in. */
export function languageOf(text: string, hint: Lang = "en"): Lang {
  const han = count(text, HAN), kana = count(text, KANA), hangul = count(text, HANGUL), words = count(text, LATIN), cyrillic = count(text, CYRILLIC);
  let other = 0, script: Lang = "";
  for (const [re, of] of SCRIPTS) { const n = count(text, re); if (n > other) { other = n; script = of(text); } }
  // A word is worth about a character and a half.
  const top = Math.max((han + kana) * 1.5, hangul * 1.5, words, cyrillic * 1.5, other / 2);
  if (!top) return hint;
  if (top === (han + kana) * 1.5) return east(han, kana, hint);
  if (top === hangul * 1.5) return "ko";
  if (top === other / 2) return script;
  return top === words ? latin(text, hint) : byWords(text, true, ["ru", "uk", "bg"].includes(hint) ? hint : "ru");
}
/** Characters alone are Chinese, unless Japanese is around them. One の in a Chinese text makes no Japanese. */
const east = (han: number, kana: number, hint: Lang): Lang => kana > (han + kana) * 0.15 || !kana && hint === "ja" ? "ja" : hint === "yue" ? "yue" : "zh";

/**
 * The language of the voice that has to read this sentence: one voice for one sentence. A Chinese, Japanese or Korean voice
 * reads English words in between, an English voice cannot read their script. So their script decides, also when most words
 * are English; only a sentence that is clearly in another language (a French one with a name in Chinese) keeps its own.
 */
export function voiceLanguage(sentence: string, hint: Lang = "en"): Lang {
  const han = count(sentence, HAN), kana = count(sentence, KANA), hangul = count(sentence, HANGUL);
  if (han + kana + hangul === 0) return languageOf(sentence, hint);
  const rest = sentence.replace(HAN, " ").replace(KANA, " ").replace(HANGUL, " "), around = languageOf(rest, "en");
  if (around !== "en" && han + kana + hangul < count(rest, /\p{L}+/gu)) return around;
  return hangul > han + kana ? "ko" : east(han, kana, hint);
}

/** Too much alike to be told apart in a short sentence, and near enough to be understood: used when there is no voice of its own. */
const NEAR: Record<Lang, Lang> = { nb: "da", da: "nb", cs: "sk", sk: "cs", yue: "zh", zh: "yue" };
export const speaksLanguage = (langs: readonly string[], lang: Lang): 0 | 1 | 2 => langs.some(l => codeOf(l) === lang) ? 2 : NEAR[lang] && langs.some(l => codeOf(l) === NEAR[lang]) ? 1 : 0;

/** Its name in PKM's language ("French", "法语"). */
export function languageName(lang: Lang, ui = "en"): string {
  try { return new Intl.DisplayNames([ui], { type: "language" }).of(lang) ?? lang; } catch { return lang; }
}
/** Characters that are written without spaces between words. */
export const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー，。！？、；：]/u;
/** Phrases said one after the other are one text: the parts of a long sentence, and what was said with pauses between. */
export const join = (a: string | undefined, b: string): string => !a ? b.trim() : !b.trim() ? a : NO_SPACES.test(a.slice(-1)) ? a + b.trim() : `${a} ${b.trim()}`;
/** The length of a text as the ear counts it: a character of Chinese, Japanese or Korean is one, any other word about two. */
export const weigh = (text: string) => count(text, HAN) + count(text, KANA) + count(text, HANGUL) + count(text.replace(HAN, " ").replace(KANA, " ").replace(HANGUL, " "), /[\p{L}\p{M}'’]+|\p{N}+/gu) * 2;
