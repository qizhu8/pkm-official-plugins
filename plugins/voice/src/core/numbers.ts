/** Numbers, times, dates and signs as words, in the language around them: a voice model reads words, not digits. */
const ZH = "零一二三四五六七八九";
const EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINALS: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const digitsZh = (s: string) => [...s].map(d => ZH[+d] ?? "").join("");
export const digitsEn = (s: string) => [...s].map(d => EN[+d] ?? "").join(" ");

function belowTenThousandZh(n: number, inner: boolean): string {
  let out = "", gap = false;
  for (const [unit, name] of [[1000, "千"], [100, "百"], [10, "十"], [1, ""]] as const) {
    const d = Math.floor(n / unit) % 10;
    if (!d) { gap = out !== "" || inner; continue; }
    if (gap) out += "零";
    gap = false;
    out += (unit === 10 && d === 1 && !out && !inner ? "" : ZH[d]) + name;
  }
  return out;
}
export function integerZh(n: number): string {
  if (n === 0) return "零";
  let out = "";
  for (const [unit, name] of [[1e8, "亿"], [1e4, "万"], [1, ""]] as const) {
    const part = Math.floor(n / unit);
    if (!part) continue;
    out += (part >= 1e4 ? integerZh(part) : belowTenThousandZh(part, out !== "")) + name;
    n -= part * unit;
  }
  return out;
}
export function integerEn(n: number): string {
  if (n < 20) return EN[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${EN[n % 10]}` : "");
  if (n < 1000) return `${EN[Math.floor(n / 100)]} hundred${n % 100 ? ` ${integerEn(n % 100)}` : ""}`;
  for (const [unit, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]] as const)
    if (n >= unit) return `${integerEn(Math.floor(n / unit))} ${name}${n % unit ? ` ${integerEn(n % unit)}` : ""}`;
  return String(n);
}
const ordinalEn = (n: number) => integerEn(n).replace(/[a-z]+$/, w => ORDINALS[w] ?? (w.endsWith("y") ? `${w.slice(0, -1)}ieth` : `${w}th`));
const yearEn = (n: number) => n % 1000 < 10 ? integerEn(n) : `${integerEn(Math.floor(n / 100))} ${n % 100 < 10 ? n % 100 ? `oh ${EN[n % 100]}` : "hundred" : integerEn(n % 100)}`;

function number(raw: string, zh: boolean): string {
  const s = raw.replace(/,/g, ""), [whole, fraction] = s.split(".");
  // Long or zero-led numbers are ids, phone numbers, codes: digit by digit.
  if (whole.length > 12 || whole.length > 1 && whole.startsWith("0")) return zh ? digitsZh(s) : digitsEn(s);
  const n = Number(whole);
  if (zh) return integerZh(n) + (fraction ? `点${digitsZh(fraction)}` : "");
  return integerEn(n) + (fraction ? ` point ${digitsEn(fraction)}` : "");
}

/** Chinese when the nearest letter before is Chinese; without one, when the text has any Chinese. */
function zhAt(text: string, at: number, end: number): boolean {
  const before = /([\u4e00-\u9fff])|([A-Za-z])/.exec([...text.slice(Math.max(0, at - 40), at)].reverse().join(""));
  const after = /([\u4e00-\u9fff])|([A-Za-z])/.exec(text.slice(end, end + 40));
  if (before && after) return !!(before[1] || after[1]);
  return !!(before ?? after)?.[1];
}

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
export function speakNumbers(text: string): string {
  const put = (source: string, make: (m: RegExpExecArray, zh: boolean) => string | null) => {
    const re = new RegExp(source, "g");
    let out = "", last = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const zh = zhAt(text, m.index, re.lastIndex), said = make(m, zh);
      if (said === null) continue;
      out += text.slice(last, m.index) + (zh ? said : ` ${said} `);
      last = re.lastIndex;
    }
    text = out + text.slice(last);
  };
  put(String.raw`(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)`, (m, zh) => +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31 ? null
    : zh ? `${digitsZh(m[1])}年${integerZh(+m[2])}月${integerZh(+m[3])}日` : `${MONTHS[+m[2] - 1]} ${ordinalEn(+m[3])} ${yearEn(+m[1])}`);
  put(String.raw`(?<!\d)([12]\d{3})(?=\s*年)`, m => digitsZh(m[1]));
  put(String.raw`(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])`, (m, zh) => {
    const h = +m[1], min = +m[2];
    if (zh) return `${h === 2 ? "两" : integerZh(h)}点${min ? `${min < 10 ? "零" : ""}${integerZh(min)}分` : ""}`;
    return `${integerEn(h)} ${min ? min < 10 ? `oh ${EN[min]}` : integerEn(min) : h < 13 ? "o'clock" : "hundred"}`;
  });
  put(String.raw`([$€£¥￥])\s?(${NUMBER})`, (m, zh) => {
    const [zhName, enName] = ({ $: ["美元", "dollars"], "€": ["欧元", "euros"], "£": ["英镑", "pounds"] } as Record<string, string[]>)[m[1]] ?? ["元", "yuan"];
    return `${number(m[2], zh)}${zh ? zhName : ` ${enName}`}`;
  });
  put(String.raw`(${NUMBER})\s?[%％]`, (m, zh) => zh ? `百分之${number(m[1], true)}` : `${number(m[1], false)} percent`);
  put(String.raw`(?<![\d.])(\d+)(st|nd|rd|th)\b`, m => ordinalEn(+m[1]));
  // Versions (1.2.3) and addresses: every part, with "point" between.
  put(String.raw`(?<![\d.])\d+(?:\.\d+){2,}`, (m, zh) => m[0].split(".").map(x => number(x, zh)).join(zh ? "点" : " point "));
  put(String.raw`(?<![\d.])(\d+)\s?[-–~～]\s?(\d+)(?![\d.])`, (m, zh) => `${number(m[1], zh)}${zh ? "到" : " to "}${number(m[2], zh)}`);
  put(String.raw`(?<![\d.])(\d{7,})(?![\d.])`, (m, zh) => +m[1] % 1000 === 0 ? null : zh ? digitsZh(m[1]) : digitsEn(m[1]));
  put(String.raw`(?<=^|[\s(（，,：:])-(?=\d)`, (_m, zh) => zh ? "负" : "minus");
  put(NUMBER, (m, zh) => number(m[0], zh));
  return text.replace(/ {2,}/g, " ").replace(/ (?=[.,!?;:](?:\s|$))/g, "").trim();
}
