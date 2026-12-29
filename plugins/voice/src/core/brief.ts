/** The one sentence PKM says about something, made by rules (no model, no tokens), and what a long text sounds like. */
import { type Lang, languageOf, NO_SPACES, weigh } from "./language.js";
import { leftOut } from "./phrases.js";
import { plain, Sentences } from "./text.js";

export type { Lang };
export type Kind = "needs" | "failed" | "done" | "reply" | "say";
/** One thing to say. `name`: what it is about; `text`: the rest of the sentence. */
export interface Item { kind: Kind; key: string; name?: string; text?: string; lang: Lang; at: number; source?: string }

/** Looks like a key, a password or a token: such a sentence is never said. */
const SECRET = /\b(?:gh[pousr]_\w{16,}|github_pat_\w+|sk-[\w-]{16,}|xox[abprs]-[\w-]+|AKIA[0-9A-Z]{12,}|eyJ[\w-]{10,}\.[\w.-]+)|-----BEGIN |(?:password|passwd|secret|token|api[ _-]?key|密码|口令|密钥|令牌|パスワード|비밀번호|mot de passe|contraseña|passwort|kennwort|senha|пароль)\s*(?:is|=|:|：|是|为)\s*\S{4,}|\b(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{28,}={0,2}\b/i;
export const secret = (text: string) => SECRET.test(text);

/** The first sentence of a text, for the ear: at most about ten seconds. */
export function firstSentence(text: string, max = 110): string {
  const s = new Sentences(false), all = [...s.push(text.slice(0, 4000)), ...s.end()].map(x => x.text).filter(Boolean);
  let out = all[0] ?? "";
  // "Done." alone says nothing.
  if (weigh(out) < 8 && all[1]) out = `${out}${NO_SPACES.test(out.slice(-1)) ? "" : " "}${all[1]}`;
  return secret(out) ? "" : cut(out, max);
}
export function cut(text: string, max: number): string {
  if (weigh(text) <= max) return text;
  const pieces = text.split(/(?<=[，、；：。！？])|(?<=\s)/);
  let out = "";
  for (const p of pieces) { if (weigh(out + p) > max) break; out += p; }
  if (!out) out = text.slice(0, max);
  return out.replace(/[\s，、；：,;:]+$/, "");
}
const name = (text: string, max = 40) => cut(plain(text).text.replace(/["“”「」]/g, ""), max);
const stop = (text: string) => /[.!?。！？…؟۔।]$/.test(text) ? text : `${text}${NO_SPACES.test(text.slice(-1)) ? "。" : "."}`;
const COUNT = { en: ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], zh: ["", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"] };
/** The two languages PKM can build a sentence in. What is in another one is said as it is, next to it. */
type Own = "zh" | "en";
const many = (n: number, lang: Own) => COUNT[lang][n] ?? String(n);

interface Part { text: string; lang: Lang }
const own = (lang: Lang): Own | null => lang === "zh" || lang === "yue" ? "zh" : lang === "en" ? "en" : null;
function one(i: Item, as: Own): Part[] {
  const n = i.name ? name(i.name) : "", text = i.text && !secret(i.text) ? cut(plain(i.text).text, 110) : "", zh = as === "zh", foreign = text && !own(i.lang) ? [{ text: stop(text), lang: i.lang }] : null;
  const say = (t: string): Part => ({ text: stop(t), lang: as });
  if (i.kind === "needs") {
    if (foreign) return [n ? { text: stop(n), lang: i.lang } : say(zh ? "有一件事在等你" : "Something is waiting for you"), ...foreign];
    return [say(n && text ? zh ? `${n}问：${text}` : `${n} asks: ${text}` : text || n ? zh ? `需要你：${text || n}` : `This needs you: ${text || n}` : zh ? "有一件事在等你" : "Something is waiting for you")];
  }
  if (i.kind === "failed") return foreign ? [say(zh ? `${n || "一项任务"}没有成功` : `${n || "Something"} failed`), ...foreign] : [say(zh ? `${n || "一项任务"}没有成功${text ? `：${text}` : ""}` : `${n || "Something"} failed${text ? `: ${text}` : ""}`)];
  if (i.kind === "done") return [say(zh ? `${n || "一项任务"}完成了` : `${n || "Something"} is finished`), ...foreign ?? (text ? [say(text)] : [])];
  return [{ text: stop(text || n), lang: i.lang }];
}
/** Several at once become one sentence for each kind. The language is that of most of them. */
export function joined(items: Item[]): { sentences: string[]; lang: Lang } {
  const zh = items.filter(i => own(i.lang) === "zh").length * 2 >= items.length, as: Own = items.length === 1 ? own(items[0].lang) ?? "en" : zh ? "zh" : "en", out: Part[] = [];
  const add = (text: string) => out.push({ text, lang: as });
  for (const kind of ["needs", "failed", "done"] as const) {
    const of = items.filter(i => i.kind === kind);
    if (!of.length) continue;
    if (of.length === 1) { out.push(...one(of[0], as)); continue; }
    const n = many(of.length, as);
    add(kind === "needs" ? zh ? `有${n}件事在等你。` : `${n} things are waiting for you.` : kind === "failed" ? zh ? `${n}项任务没有成功。` : `${n} tasks failed.` : zh ? `${n}项任务完成了。` : `${n} tasks are finished.`);
  }
  // What other plugins say, and replies, keep their words; more than three of them are counted.
  const words = items.filter(i => i.kind === "say" || i.kind === "reply");
  if (words.length > 3) add(zh ? `还有${many(words.length, as)}条消息。` : `${many(words.length, as)} more messages.`); else for (const w of words) out.push(...one(w, as));
  // One breath for each language.
  const sentences: string[] = [];
  let last: Lang = "";
  for (const p of out) { if (p.lang === last && own(p.lang)) sentences[sentences.length - 1] += (NO_SPACES.test(p.text[0]) ? "" : " ") + p.text; else sentences.push(p.text); last = p.lang; }
  return { sentences, lang: items.length === 1 && !own(items[0].lang) ? items[0].lang : as };
}

/** A long text as sentences to read aloud: code, tables and formulas are named once, links and markup left out. */
export function toRead(text: string, most = 4000, hint?: Lang): { sentences: string[]; lang: Lang } {
  text = text.replace(/^\uFEFF?---\r?\n[\s\S]{0,20000}?\r?\n---\r?\n/, "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const s = new Sentences(false), sentences: string[] = [], lang = languageOf(text, hint);
  for (const x of [...s.push(text), ...s.end()]) {
    const say = x.text ? secret(x.text) ? "" : x.text : x.what ? leftOut(x.what, lang) : "";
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
