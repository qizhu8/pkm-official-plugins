/** What a recognizer that takes context is told: who speaks, and the words PKM knows. As a sentence: a bare list was at times written down as if it had been said. */
import { digitsIn } from "./digits.js";
import type { Terms } from "./terms.js";

/** More words are no help, and each costs time. */
const MOST = 160;
export const contextFor = (terms: readonly string[]) => `一位程序员在用中文说话，夹杂英文术语。可能出现的词：${terms.slice(0, MOST).join("、")}。`;
/** The words of the context instead of what was said. */
export function echoes(text: string, first: string, terms: readonly string[]): boolean {
  if (text.length <= first.length * 2.5 + 30) return /可能出现的词/.test(text) && !/可能出现的词/.test(first);
  const low = text.toLowerCase();
  return terms.filter(t => low.includes(t.toLowerCase())).length > 6 || text.length > first.length * 4 + 60;
}
/** As it is shown and passed on: numbers as digits, known words as they are written. */
export const written = (text: string, terms: Terms) => terms.fix(digitsIn(text));
const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export const alike = (a: string, b: string) => bare(a) === bare(b);
