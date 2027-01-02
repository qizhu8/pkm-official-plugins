/** What the bar on his screen says of a task: what it does now and how, how far it is, each step with its way, and what was written into a manual. */
import type { TaskRecord } from "./desktop.js";
import { clean } from "./request.js";
import { fill, words, type Lang } from "./text.js";
import { type Counts, counts, type How, type ManualChange, type TrailStep } from "./trail.js";
import { credits } from "./usage.js";

export interface Badge { kind: How; text: string }
export interface HowShown { how?: Badge; right?: string; under?: Array<{ is: "note" | "wrote" | "gone" | "came"; text: string }> }
/** What it does when no step says it: he never looks at a bar that says nothing. `at`: since when. */
export interface Doing { kind: "open" | "look" | "find" | "colours" | "think" | "try" | "quick" | "learn" | "exam" | "draw"; /** The program, the function; for `think`: what about; for `look`: the menu it opens. */ what?: string; n?: number; of?: number; /** While a program is learned: the level it is at, and of how many (none: all). */ level?: number; levels?: number; /** How long the rest takes, in ms. */ left?: number; at: number }
/** So long nothing is said of the time. */
const SOON_S = 3;
export const waited = (since: number, w: W) => { const s = Math.floor((Date.now() - since) / 1000); return s < SOON_S ? "" : ` · ${fill(w.secs, { n: s })}`; };
export function doingLine(d: Doing, w: W): string {
  const t = w.doing, deep = d.level ? `${fill(d.levels ? t.level : t.levelAll, { n: d.level, of: d.levels ?? 0 })} · ` : "", soon = d.left ? ` · ${d.left < 60_000 ? t.soon : fill(t.about, { n: Math.round(d.left / 60_000) })}` : "";
  // In one state for long: what exactly.
  if (d.kind === "look") return waited(d.at, w) && d.what ? fill(t.menu, { what: clean(d.what, 60) }) : `${t.look}${waited(d.at, w)}`;
  if (d.kind === "think") return `${d.what === "split" ? t.split : d.what === "other" ? t.other : d.what === "review" ? t.review : t.think}${waited(d.at, w)}`;
  // The level says that it is a round; then how far, how long still, and what the program is for.
  if (d.kind === "quick") return [deep.replace(/ · $/, "") || t.quick, d.of ? fill(t.sofar, { n: d.n ?? 1, of: d.of }).replace(/^ · /, "") : "", soon.replace(/^ · /, ""), d.what ? clean(d.what, 70) : ""].filter(Boolean).join(" · ");
  if (d.kind === "find") return `${fill(t.find, { what: clean(d.what, 60) })}${waited(d.at, w)}`;
  if (d.kind === "colours") return `${t.colours}${d.of ? fill(t.of, { n: d.n ?? 1, of: d.of }) : ""}${waited(d.at, w)}`;
  if (d.kind === "draw") return `${fill(t.draws, { n: d.n ?? 1 })}${soon}`;
  if (d.kind === "exam") return `${fill(t.exam, { what: clean(d.what, 60) })}${d.of && d.of > 1 ? fill(t.of, { n: d.n ?? 1, of: d.of }) : ""}`;
  if (d.kind === "learn") return `${t.learn}${d.of && d.of > 1 ? fill(t.of, { n: d.n ?? 1, of: d.of }) : ""}`;
  return (d.kind === "try" ? deep : "") + fill(d.kind === "open" ? t.open : t.try, { what: clean(d.what, 120) }) + (d.kind === "try" ? (d.of ? fill(t.of, { n: d.n ?? 1, of: d.of }) : "") + soon : waited(d.at, w));
}
export interface TrailPanel { now: string; /** While the steps are open. */ goal?: string; how?: Badge; sum: string; news?: true; mouse?: true; keys?: true; asks?: string }
export type Shown = HowShown & { /** The way in one word. */ word?: string } & { /** What a click on the badge opens. */ ref?: TrailStep["ref"] } & { state: "done" | "failed" | "now" | "next" | "waits"; text: string; inner?: boolean };
/** So long a change of a manual stands in the bar. */
export const NEWS_MS = 2500;

const bare = (t: string) => t.replace(/\*\*/g, "");
type W = ReturnType<typeof words>["trail"];
export const badge = (s: Pick<TrailStep, "how" | "name">, w: W): Badge => ({ kind: s.how, text: s.how === "hand" ? w.hand : s.how === "shown" ? s.name ? fill(w.shownIt, { name: s.name }) : w.shown : fill(w[s.how], { name: s.name ?? "" }) });
const cost = (nano: number, w: W, lang: Lang) => nano === 1e9 ? w.credit : fill(w.credits, { n: credits(nano, lang) });
export const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const page = (c: ManualChange) => c.function ? `${c.appName} › ${c.function.name}` : c.appName;
export const wroteLine = (c: ManualChange, w: W) => fill(c.proposed ? w.proposed : w.wrote[c.what], { name: page(c) });

/** Every step in its order. What the hand did without a named step is a step, too: worked out. */
export function stepsOf(r: Pick<TaskRecord, "steps" | "trail">): TrailStep[] {
  const t = r.trail?.steps ?? [], step = (s: TaskRecord["steps"][number]): TrailStep => ({ id: `hand:${s.n}`, words: s.intent, how: "hand", turns: [], at: s.at, state: s.status === "completed" ? "done" : s.status === "running" ? "now" : s.status === "handoff" ? "waits" : "failed", ...(s.error && s.status !== "completed" ? { failed: s.error } : {}) }), own = r.steps.filter(s => !s.part).map(step), sorted = (all: TrailStep[]) => [...all.filter(s => s.at !== undefined).sort((a, b) => a.at! - b.at!), ...all.filter(s => s.at === undefined && s.state === "next")];
  const stages = new Set(t.filter(s => s.stage).map(s => s.id));
  // Of a stage only what is done for it now is shown; when it is over, its own line says what came of it.
  return sorted([...t.filter(s => !s.under || !stages.has(s.under)), ...own]).flatMap(s => !s.stage || s.state !== "now" ? [s] : [s, ...sorted([...t.filter(x => x.under === s.id), ...r.steps.filter(x => x.part === s.id).map(x => ({ ...step(x), under: s.id }))])]);
}

export function withHow(r: TaskRecord, lang: Lang): Shown[] {
  const w = words(lang).trail, all = stepsOf(r);
  return all.map((s): Shown => {
    const under: HowShown["under"] = [], secs = s.ms !== undefined ? fill(w.secs, { n: Math.max(1, Math.round(s.ms / 1000)) }) : "";
    if (s.why) under.push({ is: "note", text: s.why });
    for (const t of s.turns) under.push({ is: "note", text: t });
    const folds = s.stage && s.state === "done" && !!s.saw;
    if (s.saw && s.state !== "now" && !folds) under.push({ is: "note", text: fill(w.saw, { what: s.saw }) });
    if (s.failed) under.push({ is: "note", text: s.failed });
    for (const c of r.trail?.manual.filter(c => c.step === s.id && !c.undone) ?? []) {
      under.push({ is: "wrote", text: wroteLine(c, w) });
      if (c.what === "changed") for (const d of c.differences.slice(0, 3)) { if (d.was) under.push({ is: "gone", text: `${d.line}: ${bare(d.was)}` }); if (d.now) under.push({ is: "came", text: `${d.line}: ${bare(d.now)}` }); }
    }
    return { state: s.state === "skipped" ? "failed" : s.state, text: clean(folds ? `${s.words}: ${s.saw}` : s.words, 500), ...(s.under ? { inner: true } : {}), ...(s.stage && s.how === "hand" ? {} : { how: badge(s, w), word: w.kind[s.how] }), ...(s.ref ? { ref: s.ref } : {}), ...(secs ? { right: [secs, s.nano ? credits(s.nano, lang) : ""].filter(Boolean).join(" · ") } : {}), ...(under.length ? { under } : {}) };
  });
}

/** For the bar: what is over takes one line with its way in a word; only the step it does says more, and its way. */
export function forBar(r: TaskRecord, lang: Lang): Shown[] {
  const w = words(lang).trail, all = withHow(r, lang), stage = r.trail?.steps.some(s => s.stage && s.state === "now"), inner = stage ? all.filter(s => s.inner && s.state !== "next") : [], long = new Set(inner.slice(0, inner.length > 6 ? -5 : 0));
  // Of a long stage the last steps, and how many were before.
  return all.flatMap(s => !long.has(s) ? [s] : s === inner[0] ? [{ state: "done" as const, inner: true, text: fill(words(lang).panelBefore, { n: long.size }) }] : []).map(({ ref: _, word: __, how, right, under, ...s }): Shown => s.state === "now" || s.state === "waits" ? { ...s, ...(how && s.state === "now" ? { how } : {}), ...(under?.length ? { under: under.slice(-3) } : {}) }
    : s.state === "next" ? s
    : { ...s, right: [how ? w.kind[how.kind] : "", right?.split(" · ")[0]].filter(Boolean).join(" · "), ...(s.state === "failed" && under?.length ? { under: under.slice(-1) } : {}) });
}

export function trailPanel(r: TaskRecord, lang: Lang, ms: number, now: string, his: boolean): TrailPanel {
  const w = words(lang).trail, all = stepsOf(r).filter(s => !s.under), at = all.findLast(s => s.state === "now" || s.state === "waits"), over = all.filter(s => s.state === "done" || s.state === "failed").length, planned = !!r.trail?.steps.some(s => !s.under) && all.length > 1;
  const n = over + (at ? 1 : 0), news = r.trail?.manual.at(-1), wrote = r.trail?.manual.filter(c => !c.proposed && !c.undone).length ?? 0, u = r.usage;
  const found = r.doing?.kind === "look" && r.doing.n ? fill(w.doing.found, { n: r.doing.n }) : "", sum = [found || (r.doing ? "" : n ? planned ? fill(w.of, { n, all: all.length }) : fill(w.step, { n }) : ""), clock(ms), u.creditCalls ? cost(u.copilotNanoAiu ?? 0, w, lang) : "", wrote ? fill(w.manuals, { n: wrote }) : "", r.line?.length ? fill(w.waits, { n: r.line.length }) : ""].filter(Boolean).join(" · ");
  const fresh = news && Date.now() - news.at < NEWS_MS, works = r.state === "running" && !his && !r.waiting && !!at, named = works && !r.doing && !at.id.startsWith("hand:") && !at.stage;
  return { now: named ? clean(at.words, 300) : now, ...(named ? { goal: clean(r.goal, 300) } : {}), ...(works && !r.doing ? { how: badge(at, w) } : {}), sum: fresh ? wroteLine(news, w) : sum, ...(fresh ? { news: true } : {}), ...(works && r.way !== "browser" ? { mouse: true } : {}), ...(r.way !== "browser" ? { keys: true } : {}), ...(r.trail?.asks ? { asks: r.trail.asks.text } : {}) };
}

/** The last line: "7 steps: 3 Actions, 1 Recipe, 2 from the manual, 1 worked out · 0:41 · 3 credits · manual: 3 added, 1 corrected". */
export function summary(r: TaskRecord, lang: Lang, ms: number): string {
  const w = words(lang).trail, c = counts({ steps: stepsOf(r), manual: r.trail?.manual ?? [] });
  if (!c.steps) return "";
  const parts = (["action", "recipe", "manual", "shown", "hand", "failed"] as const).filter(k => c[k]).map(k => fill(w.part[k][c[k] === 1 ? 0 : 1], { n: c[k] }));
  const sums = (Object.keys(w.sums) as Array<keyof W["sums"] & keyof Counts>).filter(k => c[k]).map(k => fill(w.sums[k], { n: c[k] }));
  return [`${c.steps === 1 ? w.one : fill(w.total, { n: c.steps })}${w.colon}${parts.join(w.list)}`, clock(ms), r.usage.creditCalls ? cost(r.usage.copilotNanoAiu ?? 0, w, lang) : "", sums.length ? fill(w.sum, { list: sums.join(w.list) }) : ""].filter(Boolean).join(" · ");
}
