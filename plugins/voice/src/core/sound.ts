/** Whether two words sound alike, roughly: only by their consonants, in groups that a recognizer mixes up. "偷坑" is like "token", "D套" is not like "Docker". */
import { PINYIN } from "./pinyin.js";

let table: Map<string, string> | null = null;
export const said = (text: string) => {
  table ??= new Map(PINYIN.split(" ").flatMap(g => { const [, sound, all] = /^([a-z]+)(.*)$/u.exec(g)!; return [...all].map(c => [c, sound] as [string, string]); }));
  return [...text.toLowerCase()].map(c => table!.get(c) ?? c).join("");
};
const GROUPS: Array<[RegExp, string]> = [[/[^a-z]/g, ""], [/^(?:yi|y)/, "i"], [/zh|ch|sh|[sxzcjq](?=[eiyhu])|[szxjq]/g, "s"], [/ph|[fv]/g, "f"], [/ng|[nm]/g, "n"], [/[ckg]/g, "k"], [/[bp]/g, "p"], [/[dt]/g, "t"], [/[lr]/g, "l"], [/(?<=.)[aeiouyhw]/g, ""], [/^[aeiou]/, "a"], [/(.)\1+/g, "$1"]];
export const skeleton = (text: string) => GROUPS.reduce((t, [re, to]) => t.replace(re, to), said(text));

export function distance(a: string, b: string, most = Infinity): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length];
}
export function soundsLike(a: string, b: string): boolean {
  const x = skeleton(a), y = skeleton(b), n = Math.max(x.length, y.length);
  return n > 0 && distance(x, y) <= n * 0.4;
}
