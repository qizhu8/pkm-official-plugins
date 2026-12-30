/**
 * Names that stand on the page he works on, heard wrong: "jokes" where the page has "Jobs". The sentence is read a second time by a recognizer that is told these
 * names (`engine/main.ts`), and a name is only taken over where both of these are so: the second reading of the same sound has it, whole; and what the first one
 * wrote there sounds like it. All other words stay as the first one wrote them. What was changed is told (`fixed`), so that he sees it.
 */
import { distance, said, skeleton } from "./sound.js";

export interface Fixed { was: string; now: string }
const HAN = /\p{Script=Han}/u, WORD = /[A-Za-z][A-Za-z0-9']*|\d+|\p{Script=Han}/gu;
/** More are no help: a page with a long table would have hundreds. */
export const MOST_NAMES = 200;

/** What is said of the names: "Outputs + logs" is said in two pieces, "Access control (IAM)" in three. A name is short; a sentence of the page is not one. */
export function sayable(names: readonly unknown[]): string[] {
  const out = new Map<string, string>();
  for (const name of names) if (typeof name === "string" && name.length <= 60) for (const part of name.split(/[^\p{L}\p{N}' -]+/u)) {
    const t = part.replace(/[-\s]+/g, " ").trim(), words = t.match(WORD) ?? [];
    if (/[^A-Za-z' \p{Script=Han}]/u.test(t) || t.replace(/[^\p{L}]/gu, "").length < (HAN.test(t) ? 2 : 3) || words.length > (HAN.test(t) ? 10 : 4) || out.has(t.toLowerCase())) continue;
    if (out.size < MOST_NAMES) out.set(t.toLowerCase(), t);
  }
  return [...out.values()];
}

interface Token { at: number; to: number; low: string }
const tokens = (text: string): Token[] => [...text.matchAll(WORD)].map(m => ({ at: m.index, to: m.index + m[0].length, low: m[0].toLowerCase() }));
/** Which words both have, in order. */
function pairs(a: Token[], b: Token[]): Array<[number, number]> {
  const n = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), out: Array<[number, number]> = [];
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) n[i][j] = a[i].low === b[j].low ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
  for (let i = 0, j = 0; i < a.length && j < b.length;) if (a[i].low === b[j].low && n[i][j] === n[i + 1][j + 1] + 1) out.push([i++, j++]); else if (n[i + 1][j] >= n[i][j + 1]) i++; else j++;
  return out;
}
/** "drops" begins like "Jobs", "tree" like "cheese"; the e at the end of "jokes" is silent. */
const begins = (t: string) => t.toLowerCase().replace(/dr/g, "jr").replace(/tr/g, "chr");
const letters = (t: string) => begins(said(t.replace(/([b-df-hj-np-tv-z])e(s?)(?![a-z])/gi, "$1$2"))).replace(/[^a-z]/g, "").replace(/^wr/, "r").replace(/^kn/, "n").replace(/ck/g, "k").replace(/c(?=[aoulrkt]|$)/g, "k").replace(/ph/g, "f").replace(/b/g, "p").replace(/d/g, "t").replace(/g/g, "k").replace(/z/g, "s").replace(/(.)\1/g, "$1");
/** 0: the same sound, 1: nothing in common. */
export function unlike(a: string, b: string): number {
  const x = letters(a), y = letters(b), k = skeleton(begins(a)), l = skeleton(begins(b)), whole = distance(x, y) / Math.max(1, x.length, y.length);
  if (HAN.test(a) && HAN.test(b)) return whole * 1.6;
  return Math.max(whole, distance(k, l) / Math.max(1, k.length, l.length));
}
/** How unlike they may be. A little more would find "ripples" for Repos, and make Streams of "strings". */
export const MOST_UNLIKE = .34;
const bare = (t: string) => t.replace(/[^\p{L}]/gu, "").toLowerCase();

/** One or many, large or small letters: that was heard well. */
const count = (a: string, b: string) => { const one = (t: string) => bare(t).replace(/ies$/, "y").replace(/(?<=s|x|z|ch|sh)es$|(?<!s)s$/, ""); return !HAN.test(a) && one(a) === one(b); };
/** He said less than the whole name, "pull request" where the page has "New pull request": nothing was heard wrong. */
const part = (was: string, name: string) => { const all = was.split(/\s+/), own = all.filter(w => !COMMON.has(w.toLowerCase())); return (own.length ? own : all).every(w => name.split(/\s+/).some(n => count(w, n))); };
/** The name in the place of what was heard; words of it that differ only so stay as he said them: "poll request" is a "Pull request", also where the page has "Pull requests". */
function his(was: string, name: string): string {
  const a = was.split(/\s+/), b = name.split(/\s+/), last = a.at(-1)!;
  const now = a.length === b.length ? b.map((w, i) => count(a[i], w) ? a[i] : w) : [...b.slice(0, -1), count(last, b.at(-1)!) ? last : b.at(-1)!];
  return now.join(" ");
}

/** `text`: the sentence as it counts; `again`: the same sound, read with the names in mind. */
export function withNames(text: string, again: string, names: readonly string[], most = MOST_UNLIKE): { text: string; fixed: Fixed[] } {
  const a = tokens(text), b = tokens(again), known = names.map(name => ({ name, words: tokens(name).map(t => t.low) })).filter(n => n.words.length).sort((x, y) => y.words.length - x.words.length), whole = new Set(known.map(n => n.words.join(" ")));
  if (!a.length || !b.length || a.length > 400) return { text, fixed: [] };
  const same = pairs(a, b), used = new Set<number>(), changes: Array<{ from: number; to: number; now: string }> = [];
  for (const { name, words } of known) for (let j = 0; j + words.length <= b.length; j++) {
    if (words.some((w, k) => b[j + k].low !== w || used.has(j + k))) continue;
    for (let k = 0; k < words.length; k++) used.add(j + k);
    // What the first reading has between the words before and after it that both have.
    const before = same.filter(([, y]) => y < j).at(-1), after = same.find(([, y]) => y >= j + words.length), from = before ? before[0] + 1 : 0, to = after ? after[0] : a.length, loose = (before ? before[1] + 1 : 0) < j || (after ? after[1] : b.length) > j + words.length;
    let best: { i: number; n: number; far: number } | null = null;
    if (!loose) { if (to > from) best = { i: from, n: to - from, far: 0 }; } else for (let i = from; i < to; i++) for (let n = 1; n <= words.length + 2 && i + n <= to; n++) { const far = unlike(text.slice(a[i].at, a[i + n - 1].to), name); if (!best || far < best.far) best = { i, n, far }; }
    if (!best) continue;
    const span = a.slice(best.i, best.i + best.n), was = text.slice(span[0].at, span.at(-1)!.to);
    // Another name of the page was heard, or the same word, only written in another way: it stays. 昨夜 and 作业 are one sound: only what he presses can tell them apart.
    if (HAN.test(name) && unlike(was, name) === 0 || part(was, name) || bare(was) === bare(name) || whole.has(span.map(t => t.low).join(" ")) || unlike(was, name) > most) continue;
    // "turn unwrap lines" for "turn on wrap lines": the small word that went into the name comes out again.
    const left = before ? before[1] + 1 : 0, right = after ? after[1] : b.length, all = best.i === from && best.n === to - from && right - left - words.length <= 2, around = all ? [...b.slice(left, j).map(t => t.low), name, ...b.slice(j + words.length, right).map(t => t.low)].join(" ") : name;
    const now = his(was, around !== name && unlike(was, around) <= unlike(was, name) ? around : name);
    if (now !== was) changes.push({ from: span[0].at, to: span.at(-1)!.to, now });
  }
  let out = text;
  const fixed: Fixed[] = [];
  for (const c of changes.sort((x, y) => y.from - x.from)) { fixed.unshift({ was: text.slice(c.from, c.to), now: c.now }); out = out.slice(0, c.from) + c.now + out.slice(c.to); }
  return { text: out, fixed };
}

/** What everybody says all the time is what he said: "let me look" while he presses Logs. */
const COMMON = new Set("a about above add after again all almost along also always am an and another any are around as ask at away back be because been before begin below best better between big both bottom box bring but button by call came can cannot case change check choose clear click close come copy could cut date day days did different do does done down drag drop each early either else empty end enter even ever every example fast few field file find first five follow for found four from full get give go goes gone good got had half has have he help her here him his hold how i idea if important in instead into is it its job just keep kind knew know large last late later least leave left less let lets letter like line list little long look looks lot low made main make many may maybe me mean means menu might minute month more most mouse move much must my name near need never new next nice night no none normal not note nothing now number of off often ok old on once one only open or order other our out over own page part people pick place please point press put quick quite read ready really red remember rest right row run said same save saw say says screen second see seen select set she short should show side simple since six slow small so some something soon start state step still stop such sure take takes tell tells ten text than thank that the their them then there these they thing things think this those three through time times to today together too took top try turn two type under until up us use used user usual very view wait want was watch way we week well went were what when where which while who why will window with without word work works would write wrong year yes yesterday yet you your".split(" "));
/** "job" may be meant when it is not "Jobs". */
const form = (a: string, b: string) => { const [s, l] = [bare(a), bare(b)].sort((x, y) => x.length - y.length); return l.startsWith(s) && /^(|s|es|d|ed|ing|r|er)$/.test(l.slice(s.length)); };
/** `done`: the names of what he pressed a few seconds before or after. One that he said, and that was heard as something that sounds like it, is put right; `known`: other names of the page, which stay when they were heard. */
export function withDone(text: string, done: readonly string[], known: readonly string[] = [], most = MOST_UNLIKE): { text: string; fixed: Fixed[] } {
  const flat = (t: string) => ` ${tokens(t).map(x => x.low).join(" ")} `, stay = new Set([...done, ...known].map(n => flat(n)));
  let best: { from: number; to: number; now: string; far: number } | null = null;
  const a = tokens(text);
  for (const now of done) {
    const size = tokens(now).length, han = HAN.test(now);
    if (!size || flat(text).includes(flat(now))) continue;
    for (let i = 0; i < a.length; i++) for (let n = Math.max(1, han ? size : size - 1); n <= (han ? size : size + 1) && i + n <= a.length; n++) {
      const was = text.slice(a[i].at, a[i + n - 1].to), far = HAN.test(was) === han && !form(was, now) && !part(was, now) && !stay.has(flat(was)) && !(n > size ? a.slice(i, i + n).some(t => COMMON.has(t.low)) : a.slice(i, i + n).every(t => COMMON.has(t.low))) ? unlike(was, now) * (han ? 2 : 1) : 1;
      if (far <= most && (!best || far < best.far)) best = { from: a[i].at, to: a[i + n - 1].to, now, far };
    }
  }
  if (!best) return { text, fixed: [] };
  // Several can have been done and named in one sentence.
  const { from, to, now: name } = best, was = text.slice(from, to), now = his(was, name), rest = withDone(text.slice(0, from) + now + text.slice(to), done.filter(n => n !== name), known, most);
  return { text: rest.text, fixed: now === was ? rest.fixed : [...rest.fixed, { was, now }] };
}
