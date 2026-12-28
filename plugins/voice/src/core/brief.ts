/** The one sentence PKM says about something, made by rules (no model, no tokens), and what a long text sounds like. */
import { languageOf, plain, Sentences } from "./text.js";

export type Lang = "zh" | "en";
export type Kind = "needs" | "failed" | "done" | "reply" | "say";
/** One thing to say. `name`: what it is about; `text`: the rest of the sentence. */
export interface Item { kind: Kind; key: string; name?: string; text?: string; lang: Lang; at: number; source?: string }

/** Looks like a key, a password or a token: such a sentence is never said. */
const SECRET = /\b(?:gh[pousr]_\w{16,}|github_pat_\w+|sk-[\w-]{16,}|xox[abprs]-[\w-]+|AKIA[0-9A-Z]{12,}|eyJ[\w-]{10,}\.[\w.-]+)|-----BEGIN |(?:password|passwd|secret|token|api[ _-]?key|密码|口令|密钥|令牌)\s*(?:is|=|:|：|是|为)\s*\S{4,}|\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{28,}={0,2}\b/i;
export const secret = (text: string) => SECRET.test(text);

/** The first sentence of a text, for the ear: at most about ten seconds. */
export function firstSentence(text: string, max = 110): string {
  const s = new Sentences(false), all = [...s.push(text.slice(0, 4000)), ...s.end()].map(x => x.text).filter(Boolean);
  let out = all[0] ?? "";
  // "Done." alone says nothing.
  if (weigh(out) < 8 && all[1]) out = `${out}${/[\u4e00-\u9fff。！？]$/.test(out) ? "" : " "}${all[1]}`;
  return secret(out) ? "" : cut(out, max);
}
const weigh = (text: string) => (text.match(/[\u4e00-\u9fff]/g) ?? []).length + (text.match(/[A-Za-z]+|\d+/g) ?? []).length * 2;
export function cut(text: string, max: number): string {
  if (weigh(text) <= max) return text;
  const pieces = text.split(/(?<=[，、；：。！？])|(?<=\s)/);
  let out = "";
  for (const p of pieces) { if (weigh(out + p) > max) break; out += p; }
  if (!out) out = text.slice(0, max);
  return out.replace(/[\s，、；：,;:]+$/, "");
}
const name = (text: string, max = 40) => cut(plain(text).text.replace(/["“”「」]/g, ""), max);
const stop = (text: string) => /[.!?。！？…]$/.test(text) ? text : `${text}${/[\u4e00-\u9fff]/.test(text.slice(-1)) ? "。" : "."}`;
const COUNT = { en: ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], zh: ["", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"] };
const many = (n: number, lang: Lang) => COUNT[lang][n] ?? String(n);

function one(i: Item): string {
  const n = i.name ? name(i.name) : "", text = i.text && !secret(i.text) ? cut(plain(i.text).text, 110) : "", zh = i.lang === "zh";
  if (i.kind === "needs") return stop(n && text ? zh ? `${n}问：${text}` : `${n} asks: ${text}` : text || n ? zh ? `需要你：${text || n}` : `This needs you: ${text || n}` : zh ? "有一件事在等你" : "Something is waiting for you");
  if (i.kind === "failed") return stop(zh ? `${n || "一项任务"}没有成功${text ? `：${text}` : ""}` : `${n || "Something"} failed${text ? `: ${text}` : ""}`);
  if (i.kind === "done") return stop(zh ? `${n || "一项任务"}完成了` : `${n || "Something"} is finished`) + (text ? `${zh ? "" : " "}${stop(text)}` : "");
  return stop(text || n);
}
/** Several at once become one sentence for each kind. The language is that of most of them. */
export function joined(items: Item[]): { text: string; lang: Lang } {
  const zh = items.filter(i => i.lang === "zh").length * 2 >= items.length, lang: Lang = items.length === 1 ? items[0].lang : zh ? "zh" : "en";
  const out: string[] = [];
  for (const kind of ["needs", "failed", "done"] as const) {
    const of = items.filter(i => i.kind === kind);
    if (!of.length) continue;
    if (of.length === 1) { out.push(one({ ...of[0], lang: items.length > 1 ? lang : of[0].lang })); continue; }
    const n = many(of.length, lang);
    out.push(kind === "needs" ? zh ? `有${n}件事在等你。` : `${n} things are waiting for you.` : kind === "failed" ? zh ? `${n}项任务没有成功。` : `${n} tasks failed.` : zh ? `${n}项任务完成了。` : `${n} tasks are finished.`);
  }
  // What other plugins say, and replies, keep their words; more than three of them are counted.
  const words = items.filter(i => i.kind === "say" || i.kind === "reply");
  if (words.length > 3) out.push(zh ? `还有${many(words.length, lang)}条消息。` : `${many(words.length, lang)} more messages.`); else for (const w of words) out.push(one(w));
  return { text: out.join(lang === "zh" ? "" : " "), lang };
}

const LEFT_OUT = { zh: { code: "这里有一段代码。", table: "这里有一个表格。", formula: "这里有一个公式。" }, en: { code: "There is code here.", table: "There is a table here.", formula: "There is a formula here." } };
/** A long text as sentences to read aloud: code, tables and formulas are named once, links and markup left out. */
export function toRead(text: string, most = 4000): { sentences: string[]; lang: Lang } {
  text = text.replace(/^\uFEFF?---\r?\n[\s\S]{0,20000}?\r?\n---\r?\n/, "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const s = new Sentences(false), sentences: string[] = [], lang = languageOf(text);
  for (const x of [...s.push(text), ...s.end()]) {
    const say = x.text ? secret(x.text) ? "" : x.text : x.what ? LEFT_OUT[lang][x.what] : "";
    if (!say || say === sentences.at(-1)) continue;
    // A heading or a list entry has no full stop, but the voice needs one.
    for (const part of split(stop(say))) sentences.push(part);
    if (sentences.length >= most) break;
  }
  return { sentences, lang };
}
/** No sentence longer than about fifteen seconds: Stop and Pause work between them. */
function split(text: string): string[] {
  if (weigh(text) <= 80) return [text];
  const out: string[] = [];
  let now = "";
  for (const p of text.split(/(?<=[，；：、])|(?<=[,;:]\s)/)) { if (now && weigh(now + p) > 80) { out.push(now.trim()); now = ""; } now += p; }
  if (now.trim()) out.push(now.trim());
  return out;
}
export { languageOf };
