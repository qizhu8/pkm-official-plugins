/**
 * What a task has to prove before it is done: given by its caller (`checks`), or the numbered questions of its goal. Each is proven by words that
 * the program finds on the screen itself, never by what a model says of it.
 */
import type { UiTree } from "@pkm/sdk/contracts/computer-v2";
import type { Action } from "./desktop.js";
import { clean } from "./request.js";
import { checksOf } from "./seen.js";
import { readWanted, type Wanted, wantedIn } from "./figures.js";

/** `shows`: what has to stand on the screen; PKM looks for it itself. `by`: `code` found the words, `picture`: a window without names, only a model could read it. */
export interface Check { what: string; shows?: string; /** What has to be drawn: judged from the pixels of the paper. */ drawn?: Wanted[]; proof?: string; by?: "code" | "picture" }

const ASKS = /\?|？|\b(read|check|compare|verify|confirm|prove|tell|what|which|how|whether|report)\b|读|核对|检查|比较|对比|确认|证明|多少|是什么|是否|报告/i;
const inWordsOf = (w: Wanted[]) => w.map(d => [d.colour, typeof d.fill === "string" ? `${d.fill} filled` : d.fill ? "filled" : "", d.shape, d.where].filter(Boolean).join(" ")).join(", ");
export function checksFor(goal: string, given: unknown): Check[] | undefined {
  const all: Check[] = Array.isArray(given) ? given.slice(0, 20).flatMap(c => typeof c === "string" ? [{ what: clean(c, 300) }] : c && typeof c === "object" ? [{ what: clean((c as Check).what, 300) || clean((c as Check).shows, 300) || inWordsOf(readWanted((c as Check).drawn ?? c) ?? []), ...(readWanted((c as Check).drawn ?? c) ? { drawn: readWanted((c as Check).drawn ?? c) } : {}), ...(clean((c as Check).shows, 2000) ? { shows: clean((c as Check).shows, 2000) } : {}) }] : []).filter(c => c.what)
    : checksOf(goal).filter(c => ASKS.test(c.text)).map(c => ({ what: c.text }));
  // "a circle and a red filled square" says all that is needed to judge it.
  for (const c of all) { const drawn = c.drawn || c.shows ? undefined : wantedIn(c.what); if (drawn) c.drawn = drawn; }
  return all.length ? all : undefined;
}

/** Without what is only its look: spaces, upper case, and the comma or space in 56,088. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/(\d)[,\u00a0\u202f' ](?=\d{3}(?!\d))/g, "$1").replace(/[\s⏎]+/g, " ").trim();
/** Whether the words stand somewhere among these: a number not as a part of a longer one. */
export function stands(words: string, texts: Array<string | null | undefined>): boolean {
  const want = plain(words);
  if (!want) return false;
  return texts.some(t => { const is = plain(t ?? ""), at = is.indexOf(want); return at >= 0 && !(/^\d/.test(want) && /[\d.]$/.test(is.slice(0, at)) || /\d$/.test(want) && /^[\d]/.test(is.slice(at + want.length))); });
}
const JOINS = /^(and|in|on|of|the|a|new|tab|both|two|lines?|text|note|notepad|stands?|there|are|is|then|with|exactly|it|says?|和|及|在|的|新|两行|标签页?|里|中|都|有)$/i;
/** "line one and line two in the new tab": what PKM typed and read back, and nothing else but such words. Those texts; undefined: it says more than that. */
export function typedIn(words: string, stood: string[]): string | undefined {
  let rest = plain(words);
  const used = [...new Set(stood.flatMap(t => t.split(/\n|⏎/)).map(plain).filter(t => t.length > 3))].sort((a, b) => b.length - a.length).filter(t => rest.includes(t) && (rest = rest.replace(t, " "), true));
  return used.length && rest.split(/[\s,;.:“”"'，；。、]+/).every(w => !w || JOINS.test(w)) ? used.join("; ") : undefined;
}
export const textsOf = (tree: UiTree | null | undefined) => (tree?.nodes ?? []).flatMap(n => [n.name, n.value]);

export const open = (checks: Check[] | undefined) => (checks ?? []).flatMap((c, i) => c.proof ? [] : [{ n: i + 1, ...c }]);
/** For the model and in the result. */
export const inWords = (checks: Check[]) => checks.map((c, i) => `${i + 1}. ${c.what}: ${c.proof ? `“${c.proof.slice(0, 200)}”${c.by === "picture" ? " (read in a picture, not proven by the program)" : ""}` : "not proven"}`).join("\n");

const CLOSES = /^(close|exit|quit|don.?t save|do not save|discard)\b|^(关闭|退出|不保存|放弃)/i;
/** Whether something is gone after it: a window, a tab, what was written. */
export const closes = (actions: Action[], nameOf: (a: Action) => string) => actions.some(a => a.type === "keypress" && /^(ALT\+F4|CTRL\+(W|F4|SHIFT\+W))$/.test(a.keys.map(k => k.toUpperCase()).join("+")) || /click/.test(a.type) && CLOSES.test(nameOf(a).trim()));
