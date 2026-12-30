/** What a long text sounds like. */
import { type Lang, languageOf, NO_SPACES, weigh } from "./language.js";
import { leftOut } from "./phrases.js";
import { Sentences } from "./text.js";

export type { Lang };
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
const stop = (text: string) => /[.!?。！？…؟۔।]$/.test(text) ? text : `${text}${NO_SPACES.test(text.slice(-1)) ? "。" : "."}`;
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
