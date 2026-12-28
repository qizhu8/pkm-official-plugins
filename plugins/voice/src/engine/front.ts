/**
 * Text to the sounds the voice model knows: pinyin syllables for Chinese, misaki phonemes for English, mixed freely.
 * sherpa-onnx 2 has no pronunciation rules of its own any more (it dropped eSpeak NG and its GPL): words that are in no
 * list were left out silently ("Kubernetes 的 deployment 失败了" became "的失败了"). Here nothing is left out: list, own
 * words, letters of an abbreviation, two known words in one, then spelling rules.
 */
import { speakNumbers } from "../core/numbers.js";

const LETTERS: Record<string, string> = {
  a: "ˈ A", b: "b ˈ i", c: "s ˈ i", d: "d ˈ i", e: "ˈ i", f: "ˈ ɛ f", g: "ʤ ˈ i", h: "ˈ A ʧ", i: "ˈ I", j: "ʤ ˈ A", k: "k ˈ A", l: "ˈ ɛ l", m: "ˈ ɛ m",
  n: "ˈ ɛ n", o: "ˈ O", p: "p ˈ i", q: "k j ˈ u", r: "ˈ ɑ ɹ", s: "ˈ ɛ s", t: "t ˈ i", u: "j ˈ u", v: "v ˈ i", w: "d ˈ ʌ b ə l j u", x: "ˈ ɛ k s", y: "w ˈ I", z: "z ˈ i",
};
/** Words people say to PKM that are in no list. */
const OWN: Record<string, string> = {
  plugin: "p l ˈ ʌ ɡ ˌ ɪ n", plugins: "p l ˈ ʌ ɡ ˌ ɪ n z", readme: "ɹ ˈ i d m ˌ i", github: "ɡ ˈ ɪ t h ˌ ʌ b", kubernetes: "k ˌ u b ə ɹ n ˈ ɛ t i z", json: "ʤ ˈ A s ə n", yaml: "j ˈ æ m ə l",
  todo: "t ˈ u d u", repo: "ɹ ˈ i p O", repos: "ɹ ˈ i p O z", async: "ˈ A s ɪ ŋ k", config: "k ˈ ɑ n f ɪ ɡ", frontend: "f ɹ ˈ ʌ n t ˌ ɛ n d", backend: "b ˈ æ k ˌ ɛ n d", openai: "ˌ O p ə n ˌ A ˈ I",
  the: "ð ə", linux: "l ˈ ɪ n ə k s", ubuntu: "ʊ b ˈ ʊ n t u", wifi: "w ˈ I f ˌ I", docx: "d ˈ ɑ k ˌ ɛ k s", emacs: "ˈ i m æ k s", numpy: "n ˈ ʌ m p ˌ I", pytorch: "p ˈ I t ˌ ɔ ɹ ʧ", postgres: "p ˈ O s t ɡ ɹ ɛ s",
};
/** Capitals that are words. */
const WORDS = new Set(["ok", "the", "and", "not", "you", "all", "new", "yes", "no", "on", "off", "to", "is", "it", "in", "or", "if", "we", "do", "my", "me", "go"]);

/** Spelling → sound for English words nobody listed (names, brands). The first that fits; good enough to be understood. */
const RULES: Array<[RegExp, string]> = ([
  ["tion", "ʃ ə n"], ["sion", "ʒ ə n"], ["ture", "ʧ ə ɹ"], ["ough", "O"], ["augh", "ɔ"], ["eigh", "A"], ["igh", "I"], ["tch", "ʧ"], ["dge", "ʤ"], ["sch", "s k"], ["air", "ɛ ɹ"], ["ear", "ɪ ɹ"], ["eer", "ɪ ɹ"], ["ier", "i ə ɹ"], ["our", "W ə ɹ"],
  ["qu", "k w"], ["ch", "ʧ"], ["sh", "ʃ"], ["th", "θ"], ["ph", "f"], ["wh", "w"], ["ck", "k"], ["ng(?![aeiou])", "ŋ"], ["gh", "ɡ"], ["^kn", "n"], ["^wr", "ɹ"], ["^ps", "s"], ["^x", "z"], ["zh", "ʒ"], ["ts", "t s"],
  ["bb", "b"], ["cc", "k"], ["dd", "d"], ["ff", "f"], ["gg", "ɡ"], ["ll", "l"], ["mm", "m"], ["nn", "n"], ["pp", "p"], ["rr", "ɹ"], ["ss", "s"], ["tt", "t"], ["zz", "z"],
  ["ee", "i"], ["ea", "i"], ["oo", "u"], ["ou", "W"], ["ow(?=.)", "W"], ["ow$", "O"], ["oa", "O"], ["oi", "Y"], ["oy", "Y"], ["ai", "A"], ["ay", "A"], ["ei", "I"], ["ey$", "i"], ["ie", "i"], ["au", "ɔ"], ["aw", "ɔ"], ["eu", "j u"], ["ew", "u"], ["ue$", "u"], ["ui", "u"], ["ia", "i ə"], ["io", "i O"],
  ["ar", "ɑ ɹ"], ["er", "ə ɹ"], ["ir", "ɜ ɹ"], ["or", "ɔ ɹ"], ["ur", "ɜ ɹ"],
  ["a(?=[bcdfgklmnpstvz]e$)", "A"], ["i(?=[bcdfgklmnpstvz]e$)", "I"], ["o(?=[bcdfgklmnpstvz]e$)", "O"], ["u(?=[bcdfgklmnpstvz]e$)", "u"], ["(?<=[a-z]{2})e$", ""], ["(?<=[td])ed$", "ᵻ d"], ["(?<=[a-z]{2})ed$", "d"], ["(?<=[sxz])es$", "ᵻ z"],
  ["a$", "ə"], ["i$", "i"], ["o$", "O"], ["u$", "u"], ["y$", "i"], ["^y", "j"], ["y(?=[aeiou])", "j"], ["y", "ɪ"], ["e$", "i"],
  ["a", "æ"], ["e", "ɛ"], ["i", "ɪ"], ["o", "ɑ"], ["u", "ʌ"],
  ["c(?=[eiy])", "s"], ["c", "k"], ["g(?=[eiy])", "ʤ"], ["g", "ɡ"], ["j", "ʤ"], ["q", "k"], ["r", "ɹ"], ["x", "k s"], ["b", "b"], ["d", "d"], ["f", "f"], ["h", "h"], ["k", "k"], ["l", "l"], ["m", "m"], ["n", "n"], ["p", "p"], ["s$", "z"], ["s", "s"], ["t", "t"], ["v", "v"], ["w", "w"], ["z", "z"],
] as Array<[string, string]>).map(([p, s]) => [new RegExp(p, "y"), s]);
const VOWEL = /^[AIOWYæɑɔəɛɪiuʊʌɜᵻ]$/;

export function spell(word: string): string[] {
  const w = word.toLowerCase(), out: string[] = [];
  for (let i = 0; i < w.length;) {
    let next = i + 1;
    for (const [re, sound] of RULES) {
      re.lastIndex = i;
      const m = re.exec(w);
      if (!m || !m[0]) continue;
      if (sound) out.push(...sound.split(" "));
      next = i + m[0].length;
      break;
    }
    i = next;
  }
  const stress = out.findIndex(p => VOWEL.test(p));
  if (stress >= 0) out.splice(stress, 0, "ˈ");
  return out;
}

const PUNCT: Record<string, string> = { "，": ",", "、": ",", "；": ";", "：": ",", ":": ",", "。": ".", "！": "!", "？": "?", "…": ".", "—": ",", "–": ",", "(": ",", ")": ",", "（": ",", "）": ",", ",": ",", ".": ".", "!": "!", "?": "?", ";": ";" };
const SIGNS: Array<[RegExp, string, string]> = [[/\s*&\s*/g, " and ", "和"], [/\s*\+\s*/g, " plus ", "加"], [/\s*=\s*/g, " equals ", "等于"], [/\s*@\s*/g, " at ", "艾特"], [/#(?=\w)/g, " number ", "号"], [/℃|°C/g, " degrees ", "摄氏度"], [/\s*[/\\]\s*/g, " ", " "], [/\s*[→⇒]\s*/g, ", ", "，"]];
/** An English sound (one character), not a pinyin syllable. */
const SOUND = /^[A-Za-zæɑɔəɛɪʊʌɜᵻᵊɡŋɹɾʃʒðθʤʧʔ]$/;

export class Front {
  private zhMax = 1;
  private readonly zh = new Map<string, string>();
  private readonly en = new Map<string, string>();
  constructor(zhLexicon: string, enLexicon: string) {
    for (const [text, map] of [[zhLexicon, this.zh], [enLexicon, this.en]] as const)
      for (const line of text.split("\n")) {
        const at = line.indexOf(" ");
        if (at < 1) continue;
        const word = line.slice(0, at);
        if (!map.has(word)) map.set(word, line.slice(at + 1).trim());
        if (map === this.zh) this.zhMax = Math.max(this.zhMax, word.length);
      }
  }

  private known(word: string): string | undefined { return OWN[word] ?? this.en.get(word); }
  private letters(word: string): string[] { return [...word.toLowerCase()].flatMap((c, i) => [...(i ? [" "] : []), ...(LETTERS[c]?.split(" ") ?? [])]); }

  english(word: string): string[] {
    const w = word.toLowerCase().replace(/’/g, "'").replace(/^'+|'+$/g, "");
    if (!w) return [];
    if (w.length === 1) return w === "a" && word === "a" ? ["ə"] : (LETTERS[w] ?? "").split(" ").filter(Boolean);
    const caps = word === word.toUpperCase() && !word.includes("'");
    if (caps && !WORDS.has(w) && !OWN[w] && (word.length <= 3 || !this.en.has(w) && word.length <= 5)) return this.letters(w);
    const direct = this.known(w);
    if (direct) return direct.split(" ");
    // iPhone, ChatRoom, VSCode: the parts.
    const parts = word.split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
    if (parts.length > 1) return parts.flatMap((p, i) => [...(i ? [" "] : []), ...this.english(p)]);
    const s = /^(.{2,}?)(?:'s|s)$/.exec(w), stem = s && this.known(s[1]);
    if (stem) return [...stem.split(" "), ...(/[szʃʒʧʤ]$/.test(stem) ? ["ᵻ", "z"] : /[ptkfθ]$/.test(stem) ? ["s"] : ["z"])];
    for (let i = w.length - 3; i >= 3; i--) {
      const [a, b] = [this.known(w.slice(0, i)), this.known(w.slice(i))];
      if (a && b) return [...a.split(" "), ...b.replace(/ˈ/g, "ˌ").split(" ")];
    }
    return /[aeiouy]/.test(w) ? spell(w.replace(/'/g, "")) : this.letters(w.replace(/'/g, ""));
  }

  /** The tokens of a text, and what in it has no sound here (another script). */
  tokens(input: string): { tokens: string[]; unknown: string[] } {
    const zhText = /[\u4e00-\u9fff]/.test(input);
    let text = input;
    for (const [re, en, zh] of SIGNS) text = text.replace(re, zhText ? zh : en);
    text = speakNumbers(text);
    const out: string[] = [], unknown: string[] = [], last = () => out[out.length - 1] ?? "";
    for (let i = 0; i < text.length;) {
      const c = text[i], word = /^[A-Za-z]+(?:['’][A-Za-z]+)*/.exec(text.slice(i, i + 64))?.[0];
      if (word) { if (out.length && !/^[ ,.!?;]$/.test(last())) out.push(" "); out.push(...this.english(word)); i += word.length; continue; }
      if (/[\u3400-\u9fff]/.test(c)) {
        let n = Math.min(this.zhMax, text.length - i), hit: string | undefined;
        for (; n >= 1 && !(hit = this.zh.get(text.slice(i, i + n))); n--);
        if (hit) { if (SOUND.test(last())) out.push(" "); out.push(...hit.split(" ")); i += n; }
        else { unknown.push(c); i++; }
        continue;
      }
      const mark = PUNCT[c];
      if (mark) { if (last() === " ") out.pop(); if (out.length && !/^[,.!?;]$/.test(last())) out.push(mark); }
      else if (/[\s_-]/.test(c)) { if (SOUND.test(last())) out.push(" "); }
      else if (/\p{L}/u.test(c)) unknown.push(c);
      i++;
    }
    while (last() === " ") out.pop();
    if (out.length && !/^[,.!?;]$/.test(last())) out.push(".");
    return { tokens: out.some(t => !/^[ ,.!?;]$/.test(t)) ? out : [], unknown };
  }
}
