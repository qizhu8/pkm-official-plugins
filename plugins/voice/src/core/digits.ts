/**
 * Numbers that were said in Chinese, written as digits: "三七零一零" → 37010, "五点一点四六" → 5.1.46, "一百二十八" → 128. Only where it is
 * clearly a number: three digits one by one, a number with 十, 百, 千 or 万 in it, or one with a point. "两个", "一下", "三四天", "千万别" stay.
 */
const D = "零一二三四五六七八九", ONE = "[零〇一二三四五六七八九幺两]", NUM = "[零〇一二三四五六七八九幺两十百千万亿]";
const value = (c: string) => D.indexOf(({ "〇": "零", "两": "二", "幺": "一" } as Record<string, string>)[c] ?? c);
const plain = (s: string) => [...s].map(value).join("");
const UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 亿: 1e8 };
/** 三百零七 → 307, 一千五 → 1500. null: no number is written like this ("三四十" is about thirty or forty). */
export function amount(s: string): number | null {
  let total = 0, part = 0, digit: number | null = null, unit = 1, zero = false;
  for (const c of s) {
    const u = UNIT[c];
    if (u === undefined) { const d = value(c); if (digit) return null; if (d === 0) zero = true; digit = d; continue; }
    if (u < 1e4) { if (!digit && u !== 10) return null; part += (digit || 1) * u; } else { if (!part && !digit) return null; total = (total + part + (digit ?? 0)) * u; part = 0; }
    digit = null; unit = u; zero = false;
  }
  return total + part + (digit ?? 0) * (!zero && unit > 10 ? unit / 10 : 1);
}
/** 二十万 is read more easily than 200000. */
const written = (s: string): string | null => {
  if (!/[十百千万亿]/.test(s)) return plain(s);
  const big = /^(.+)([万亿])$/.exec(s), n = amount(big ? big[1] : s);
  return n === null ? null : `${n}${big ? big[2] : ""}`;
};
const RULES: Array<[RegExp, (m: RegExpExecArray, text: string) => string | null]> = [
  [new RegExp(`百分之(${NUM}+)(?:点(${ONE}+))?`, "g"), m => { const n = written(m[1]); return n && `${n}${m[2] ? `.${plain(m[2])}` : ""}%`; }],
  // A time: 三点二十, 十点十五分.
  [new RegExp(`(${NUM}{1,3})点(${ONE}?十${ONE}?)(?!${NUM}|个)`, "g"), m => { const h = written(m[1]), n = amount(m[2]); return h && n !== null ? `${h}点${n}` : null; }],
  // A version, or a number with a point: 五点一点四六, 三点一二.
  [new RegExp(`(${NUM}+)((?:点${ONE}+)+)(?!${NUM}|点|分|刻)`, "g"), (m, text) => {
    const n = written(m[1]);
    // "三点一刻", "早点一起", "有一点一样": the point is no point.
    return n && !/[早晚快慢差有这那]$/.test(text.slice(0, m.index)) && !/^[起样直定些下个边会]/.test(text.slice(m.index + m[0].length)) ? n + m[2].split("点").map(plain).join(".") : null;
  }],
  [new RegExp(`(?<!${NUM}|[周期拜])${ONE}{3,}(?!${NUM})`, "g"), m => /^(.)\1(?!\1)(.)\2$|^一二三$/.test(m[0]) || /^[一两二三四五六七八九]{3}$/.test(m[0]) && /[一两]$/.test(m[0]) ? null : plain(m[0])],
  [new RegExp(`(?<!${NUM})${NUM}{2,}(?!${NUM}|几|多|来|分之)`, "g"), m => /[十百千]/.test(m[0]) && !/^[百千万亿]/.test(m[0]) ? written(m[0]) : null],
  [new RegExp(`(?<!${NUM})十(?=[点个月号天秒行次年台条页位](?![几来]))|(?<!${NUM})十(?=分钟)`, "g"), () => "10"],
  // "beta 三", "端口八零".
  [new RegExp(`(?<=(?:[A-Za-z]\\s?|端口(?:是|号)?|编号(?:是)?|版本(?:是|号)?))(?<!${NUM})${ONE}{1,2}(?=\\s*(?:$|[，。！？,.!?、]|\\s[A-Za-z]))`, "g"), m => plain(m[0])],
];
const EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"], WORD = `(?:${EN.join("|")}|oh)`;
const ENGLISH = new RegExp(`\\b${WORD}(?:[\\s,-]+${WORD}){2,}\\b`, "gi");

export function digitsIn(text: string): string {
  if (/[零〇一二三四五六七八九十百千万亿幺两]/.test(text)) for (const [re, make] of RULES) {
    re.lastIndex = 0;
    let out = "", last = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) { const n = make(m, text); if (n !== null) { out += text.slice(last, m.index) + n; last = m.index + m[0].length; } }
    text = out + text.slice(last);
  }
  // Digits that were heard one by one ("3, 7, 0, 1, 0"), and a version ("5点1点46").
  text = text.replace(/(?<![\d.,])\d(?:(?:, ?| )\d(?!\d|\.\d)){2,}/g, m => m.replace(/\D/g, "")).replace(/\d+(?:点\d+){2,}/g, m => m.replaceAll("点", "."));
  return text.replace(ENGLISH, m => m.toLowerCase().split(/[\s,-]+/).map(w => w === "oh" ? 0 : EN.indexOf(w)).join(""));
}
