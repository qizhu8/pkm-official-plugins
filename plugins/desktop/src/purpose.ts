/**
 * What people have a program for, in one line: "Draws pictures · draw, fill, turn". It says what is tried first. The model proposes it once; what he writes himself
 * counts from then on and is never written over.
 */
import { related } from "./evidence.js";
import type { Goal } from "./names.js";
import { clean } from "./request.js";

export interface Purpose { what: { en: string; zh?: string }; goals: Goal[]; /** His own words. */ by?: "you" }

export const purposeOf = (data: Record<string, unknown> | undefined): Purpose | null => { const p = data?.purpose as Purpose | undefined; return p?.what?.en ? p : null; };
export const purposeSaid = (p: Purpose, lang: string): string => {
  const zh = /^zh/i.test(lang), say = (x: { en: string; zh?: string }) => zh && x.zh || x.en, goals = p.goals.slice(0, p.by ? 8 : 4).map(say);
  return [say(p.what), goals.join(zh ? "、" : ", ")].filter(Boolean).join(" · ");
};
/** His line: what stands before the first dot, and after it what counts, the first first. */
export function purposeFrom(text: string): Purpose | null {
  const [what, ...rest] = clean(text, 200).split(/\s*[·•|]\s*/), goals = rest.join(",").split(/\s*[,，、;；]\s*/).filter(Boolean).slice(0, 8);
  return what ? { what: { en: what }, goals: goals.map(en => ({ en, with: [] })), by: "you" } : null;
}
/** Which of these belongs to the first goal that has one: by the names the model gave for it, else by its words. -1: none. */
export function firstOf(names: string[], goals: Goal[]): number {
  for (const g of goals) {
    const own = names.findIndex(n => g.with.some(w => w.toLowerCase() === n.toLowerCase())), i = own >= 0 ? own : names.findIndex(n => [g.en, g.zh].some(w => !!w && (n.toLowerCase().includes(w.toLowerCase()) || related(n, w))));
    if (i >= 0) return i;
  }
  return -1;
}
