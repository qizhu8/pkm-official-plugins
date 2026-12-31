/**
 * What may count as a proof. A sign that something happened proves a function only when it was not there before, was not written there by PKM itself, belongs to
 * what was pressed, and does not stand for another function already. Everything else is "not sure", and is tried once more.
 */
import type { Fn } from "./store.js";
import { knownOf } from "./goon.js";
import type { Check, Plan } from "./trial.js";

const words = (t: string) => new Set((t.toLowerCase().match(/[\p{L}]{4,}|[\p{Script=Han}]{2,}/gu) ?? []).filter(w => !/^(open|show|hide|turn|with|from|that|this|“?new|became|stands|text|edit|document|there|switch|press|button|view)$/.test(w)));
/** They speak of the same thing: a word of four letters or more in both, also as part of a longer one. */
export const related = (a: string, b: string): boolean => { const x = words(a), y = words(b); return [...x].some(w => [...y].some(v => v === w || v.length > 4 && w.length > 4 && (v.startsWith(w.slice(0, 5)) || w.startsWith(v.slice(0, 5))))); };
/** Only the choice in a list went along: the pointer or the keyboard was somewhere else, nothing more. */
export const drifted = (role: string, was: string, is: string) => /^(list item|tree item|tab item|row|data item|cell)$/.test(role) && was.replace(/( · )?(selected|focused)/g, "") === is.replace(/( · )?(selected|focused)/g, "");

/** What stands for the function, when it could stand for another one as well; null: a picture, a number that was worked out. */
export function signOf(check: Check, saw: string): string | null {
  if (!("changes" in check || "opens" in check || "text" in check)) return null;
  const s = saw.toLowerCase().replace(/\s+/g, " ").trim();
  // A number that goes on by itself (a bar that fills) is seen after any press.
  if ("changes" in check && s && !/\p{L}{3}/u.test(s)) return s.split("; ")[0];
  return s && /\p{L}{3}/u.test(s.replace(/stands in (text|edit|document|status bar)|is there|it was|new:/g, "")) ? s : null;
}
/** Of functions with one sign those that it does not belong to. */
export const unsure = <T extends { name: string; saw: string }>(same: T[]): T[] => same.length < 2 ? [] : same.filter(f => !related(f.name, f.saw));

/** What an earlier version called proven by a sign that proves nothing: by the rules of today to be checked again. */
export function doubtful(functions: Fn[]): Fn[] {
  const by = new Map<string, Fn[]>(), out = new Set<Fn>();
  for (const f of functions) {
    if (f.state !== "proven" || !f.proof?.saw || f.by === "you") continue;
    const plan = knownOf(f).plan as Plan | undefined;
    if (!plan) continue;
    if (drifting(f.proof.saw) || wroteIt(plan, f.proof.saw)) { out.add(f); continue; }
    const s = signOf(plan.check, f.proof.saw);
    if (s) by.set(s, [...by.get(s) ?? [], f]);
  }
  for (const same of by.values()) for (const f of unsure(same.map(f => ({ name: `${f.name} ${f.labels.join(" ")}`, saw: f.proof!.saw, f })))) out.add(f.f);
  return [...out];
}
/** "0 → 0 · selected". */
const drifting = (saw: string) => { const m = /^(.*?) → (.*?)$/.exec(saw.split("; ")[0]); return !!m && m[1].replace(/ · (selected|focused)/g, "") === m[2].replace(/ · (selected|focused)/g, "") && / · selected/.test(m[1] + m[2]) && !/ · (on|off)/.test(m[1] + m[2]); };
/** What PKM typed stands in a field, and something was pressed after it that should have done more than that. */
export function wroteIt(plan: Pick<Plan, "steps" | "check">, saw: string): boolean {
  if (!("text" in plan.check) || !/ stands in edit/.test(saw)) return false;
  const last = plan.steps.findLastIndex(s => "type" in s), typed = plan.steps.flatMap(s => "type" in s ? [s.type] : []).join(""), want = String(plan.check.text).replace(/\s/g, "").toLowerCase();
  return last >= 0 && plan.steps.slice(last + 1).some(s => "press" in s || "key" in s) && typed.replace(/\s/g, "").toLowerCase().includes(want);
}
