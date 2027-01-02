/**
 * The way that worked: what a task did in a program, kept on this computer, so that the same task goes by itself the next time. Kept is what was
 * pressed (by its name, or where in the window), what was typed, and after each step what the program showed then: a new row in its tree, a dialog, another
 * title. The next time each step waits for just that. Where it does not come, a model goes on from there; and at the end a model looks once whether the goal
 * is reached, for a way is only what was done, never a proof. Private: it has what was typed; it stays in this plugin's folder.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { UiTree } from "@pkm/sdk/contracts/computer-v2";
import { clean } from "./request.js";
import { idOf } from "./store.js";
import { take } from "./trying.js";


type Node = UiTree["nodes"][number] & { automationId?: string };
type Raw = Record<string, unknown> & { type: string };
export interface Sign { role: string; name: string; id?: string; /** Which one of several that are called so. */ nth?: number; /** How many there were, for one without a name. */ of?: number }
export interface Did extends Raw { on?: Sign; /** Parts of the window from its upper left corner; for a drag all its points. */ at?: number[][]; /** Width and height of that window. */ of?: number[]; /** The typed text comes from a value of the task: so many times this one, or that text itself. */ by?: { of: string; times?: number } }
export interface RouteStep { intent: string; do: Did[]; /** What was there afterwards and not before, and what went away. */ came: Sign[]; went: Sign[]; title?: string; ms: number; /** The screen before and after it, as one word each. */ was?: string; is?: string; /** The helper called it not right, and it was all the same. */ odd?: true }
export interface Route { id: string; goal: string; key: string; at: number; app: string; steps: RouteStep[]; /** The steps that are repeated, by their number. */ need: number[]; ms: number; nano: number; went: { ok: number; of: number }; /** How long the last repeats took without the model, the first of all first. */ times?: number[]; /** Waited after a press, and what turned out to be too short. */ calm?: number; floor?: number;
  /** A step of it was reviewed: nothing else is tried for it. */ care?: true; /** A model was asked once for a shorter way, and what it said; tried the next time. */ asked?: true; idea?: string; /** What it was done with, by name; `goal` then has {name} where a value stands. */ values?: Values }

export type Values = Record<string, string | number>;
export const keyOf = (goal: string) => goal.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, " ").trim().slice(0, 2000);
const flat = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
/** Names that say where the pointer is, a time or a measure are another one each time. */
const told = (n: Node) => !!flat(n.name) && flat(n.name).length <= 80 && !/^(window|status bar|scroll bar|title bar|tool tip|image|separator|pane|group)$/.test(n.role) && !/^[\d\s.,:×x*%°+()\/-]*(mm|cm|px|ms|s|fps|%)?$/i.test(flat(n.name)) && (flat(n.name).match(/\d+[.,]\d+/g) ?? []).length < 2;
const screen = (nodes: readonly Node[]) => createHash("sha256").update(nodes.filter(told).map(n => `${n.role}|${flat(n.name)}|${flat(n.value)}`).join("\n")).digest("hex").slice(0, 12);
const same = (a: Sign, b: { role: string; name: string; automationId?: string }) => a.role === b.role && flat(b.name) === a.name && (a.id ?? "") === (b.automationId ?? "");
export function signOf(nodes: readonly Node[], n: Node): Sign {
  const s: Sign = { role: n.role, name: flat(n.name), ...(n.automationId ? { id: n.automationId } : {}) }, all = nodes.filter(x => same(s, x)), nth = all.indexOf(n);
  return { ...s, ...(all.length > 1 ? { nth } : {}), ...(s.name ? {} : { of: all.length }) };
}
const HOLDS = /^(edit|spinner|combo box|slider|check box|button|radio button)$/;
/** What has no name of its own under a place that was pressed: the third number field stays the third when its panel is moved. */
const under = (nodes: readonly Node[], x: unknown, y: unknown) => typeof x === "number" && typeof y === "number" ? nodes.filter(n => n.rect && HOLDS.test(n.role) && n.rect.width > 0 && x >= n.rect.x && x <= n.rect.x + n.rect.width && y >= n.rect.y && y <= n.rect.y + n.rect.height).sort((a, b) => a.rect!.width * a.rect!.height - b.rect!.width * b.rect!.height)[0] : undefined;
export function find(nodes: readonly Node[], s: Sign): Node | null { const all = nodes.filter(n => same(s, n) && n.enabled !== false); return s.of && all.length !== s.of ? null : all[s.nth ?? 0] ?? null; }

const MOVES = /^(click|double_click|triple_click|drag|path|scroll|move|press_element|press_name|fill_name)$/;
/** What a running task does, step by step. */
export class Trace {
  readonly steps: RouteStep[] = [];
  private open: { nodes: readonly Node[]; title: string; at: number; step: RouteStep } | null = null;
  /** Why this is no way to be kept: he had to do something, or did something himself. */
  spoiled = "";
  /** `sent`: the actions as the helper got them; `real`: the element of each, when it had one. */
  did(intent: string, sent: Raw[], real: Array<Node | undefined>, r: { status?: string; results?: Array<{ status?: string; place?: number[]; places?: number[][] }> | null; window?: number[] }, before: { nodes: readonly Node[]; title: string }) {
    const [x, y, w, h] = r.window ?? [0, 0, 0, 0], part = ([a, b]: number[]) => [Math.round((a - x) / w * 1e4) / 1e4, Math.round((b - y) / h * 1e4) / 1e4];
    const done: Did[] = sent.flatMap((a, i): Did[] => {
      const it = r.results?.[i];
      if (it?.status !== "done" || a.type === "wait" || a.type === "annotate") return [];
      const { x: _x, y: _y, space: _s, verify: _v, element: _e, path, reviewed: _r, ...rest } = a as Raw & { path?: unknown }, node = real[i];
      if (node && (flat(node.name) || node.automationId)) return [{ ...rest, type: a.type, on: signOf(before.nodes, node) }];
      if (!MOVES.test(a.type)) return [{ ...rest, type: a.type }];
      const at = it.places ?? (it.place ? [it.place] : []);
      const field = at.length === 1 && a.space !== "screen" ? under(before.nodes, a.x, a.y) : undefined;
      return w > 0 && at.length ? [{ ...rest, type: a.type, ...(field ? { on: signOf(before.nodes, field) } : {}), at: at.map(part), of: [w, h] }] : field ? [{ ...rest, type: a.type, on: signOf(before.nodes, field) }] : [];
    });
    if (!done.length) return;
    const last = this.steps.at(-1);
    // Parts of one step follow each other without a look of the model.
    if (this.open && last === this.open.step && last.intent === intent) { last.do.push(...done); if (r.status && r.status !== "completed") last.odd = true; return; }
    const step: RouteStep = { intent: clean(intent, 200), do: done, came: [], went: [], ms: 0, was: screen(before.nodes), ...(r.status && r.status !== "completed" ? { odd: true as const } : {}) };
    this.steps.push(step);
    this.open = { ...before, at: Date.now(), step };
  }
  /** The next look at the program: what is there now belongs to what was done before it. */
  saw(nodes: readonly Node[], title: string) {
    const o = this.open;
    if (!o) return;
    this.open = null;
    const news = (a: readonly Node[], b: readonly Node[]) => { const had = new Set(b.map(n => `${n.role}|${flat(n.name)}|${n.automationId ?? ""}`)); return [...new Map(a.filter(n => told(n) && !had.has(`${n.role}|${flat(n.name)}|${n.automationId ?? ""}`)).map(n => [`${n.role}|${flat(n.name)}`, { role: n.role, name: flat(n.name), ...(n.automationId ? { id: n.automationId } : {}) }])).values()].slice(0, 40); };
    Object.assign(o.step, { came: news(nodes, o.nodes), went: news(o.nodes, nodes), ms: Date.now() - o.at, is: screen(nodes), ...(title !== o.title ? { title } : {}) });
  }
}

// They are no part of a manual: that one stands in his Knowledge and may be shared. What he typed stays in this file, on this computer.
const MOST = 100, turns = new WeakMap<PluginContext["store"], Promise<unknown>>();
const file = (ctx: PluginContext) => path.join(ctx.dataDir, "ways.json");
const all = async (ctx: PluginContext): Promise<Route[]> => { try { const v = JSON.parse(await readFile(file(ctx), "utf8")); return Array.isArray(v) ? v : []; } catch { return []; } };
/** What he does not want to be repeated by itself: by its words, in a file of its own. */
const never = (ctx: PluginContext) => path.join(ctx.dataDir, "ways-never.json");
const nevers = async (ctx: PluginContext): Promise<string[]> => { try { const v = JSON.parse(await readFile(never(ctx), "utf8")); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
/** One writer after the other. */
async function put(ctx: PluginContext, f: (was: Route[]) => Route[]): Promise<void> {
  const turn = (turns.get(ctx.store) ?? Promise.resolve()).then(async () => { await mkdir(ctx.dataDir, { recursive: true }); await writeFile(`${file(ctx)}.new`, JSON.stringify(f(await all(ctx)).slice(0, MOST)), { mode: 0o600 }); await rename(`${file(ctx)}.new`, file(ctx)); });
  turns.set(ctx.store, turn.catch(() => undefined));
  await turn;
}
/** The words with the values in them. */
export const filled = (template: string, values: Values = {}) => template.replace(/\{([A-Za-z]\w*)\}/g, (all, k: string) => values[k] === undefined ? all : String(values[k]));
const NUMBER = /^\s*([-−+]?\d+(?:[.,]\d+)?)(.*)$/s, base = (p: string) => p.split(/[\\/]/).at(-1)!, stem = (p: string) => base(p).replace(/\.\w{1,8}$/, "");
/** Where a typed text comes from: a diameter of 120 is typed as a radius of 60, too. The nearest one counts; two that fit alike say nothing. */
export function comesFrom(text: string, values: Values): Did["by"] | null {
  for (const [of, v] of Object.entries(values)) if (typeof v === "string" && v && (text === v || text === base(v) || text === stem(v))) return { of };
  const n = Number(NUMBER.exec(text)?.[1].replace("−", "-").replace(",", "."));
  if (!Number.isFinite(n) || n === 0 || !/^[^\d]{0,6}$/.test(NUMBER.exec(text)![2])) return null;
  for (const times of [1, .5, 2, -1, -.5, -2]) {
    const all = Object.entries(values).filter(([, v]) => typeof v === "number" && v !== 0 && Math.abs(v * times - n) < 1e-9 + Math.abs(n) * 1e-9);
    if (all.length === 1) return { of: all[0][0], times };
    if (all.length) return null;
  }
  return null;
}
/** The values that no step shows to be used: with another one of these the way is not the right one. */
export const loose = (w: Route): string[] => { const used = new Set(needed(w).flatMap(s => s.do.flatMap(d => d.by ? [d.by.of] : []))); return Object.keys(w.values ?? {}).filter(k => !used.has(k)); };
/** The same way with other values; null: one of them is new and nobody knows where it belongs. */
export function withValues(w: Route, values: Values = {}): Route | null {
  const old = w.values ?? {}, changed = Object.keys({ ...old, ...values }).filter(k => old[k] !== values[k]);
  if (!changed.length) return w;
  if (changed.some(k => values[k] === undefined || old[k] === undefined || loose(w).includes(k))) return null;
  // What came is called by them, too: the name of a file in a title.
  const names = changed.filter(k => typeof old[k] === "string" && stem(String(old[k])).length > 2).map(k => [stem(String(old[k])), stem(String(values[k]))]), named = (t: string) => names.reduce((s, [a, b]) => s.split(a).join(b), t), sign = <T extends { name: string }>(x: T): T => ({ ...x, name: named(x.name) });
  const typed = (text: string, by: NonNullable<Did["by"]>) => {
    const v = values[by.of];
    if (typeof v === "string") { const was = String(old[by.of]); return text === was ? v : text === base(was) ? base(v) : stem(v); }
    return `${Math.round(v * (by.times ?? 1) * 1e6) / 1e6}${NUMBER.exec(text)?.[2] ?? ""}`;
  };
  return { ...w, values, steps: w.steps.map(s => ({ ...s, ...(s.title ? { title: named(s.title) } : {}), came: s.came.map(sign), went: s.went.map(sign), do: s.do.map(d => ({ ...d, ...(d.on ? { on: sign(d.on) } : {}), ...(d.by ? { text: typed(String(d.text), d.by) } : {}) })) })) };
}
export async function keepRoute(ctx: PluginContext, t: Trace, about: { goal: string; app: string; ms: number; nano: number; values?: Values; care?: boolean }): Promise<Route | null> {
  // What is done in a step or two is no way worth keeping, unless it is another one for something that is known.
  if (t.spoiled || !t.steps.length || !idOf(about.app) || t.steps.length < 3 && !(await all(ctx)).some(w => w.key === keyOf(about.goal))) return null;
  const { values } = about, steps = t.steps.slice(0, 200).map(s => !values ? s : { ...s, do: s.do.map(d => { const by = typeof d.text === "string" && comesFrom(d.text, values); return by ? { ...d, by } : d; }) });
  const way: Route = { id: randomUUID().slice(0, 8), goal: clean(about.goal, 2000), key: keyOf(about.goal), at: Date.now(), app: about.app, steps, ms: about.ms, nano: about.nano, went: { ok: 0, of: 0 }, need: straight(steps), ...(values ? { values } : {}) };
  if (about.care) way.care = true;
  if ((await nevers(ctx)).includes(way.key)) return null;
  // A few ways for the same are kept, as only going them tells which is faster. The same one again keeps what is known of it.
  await put(ctx, was => { const same = was.find(w => w.key === way.key && signature(w) === signature(way)), others = was.filter(w => w.key === way.key && w !== same).sort((a, b) => rate(b) - rate(a)).slice(0, WAYS - 1);
    if (same) { way.went = same.went; if (same.times) way.times = same.times; for (const k of ["calm", "floor", "asked"] as const) if (same[k] !== undefined) (way as unknown as Record<string, unknown>)[k] = same[k]; }
    else if (others.length) way.asked = true;
    return [way, ...others, ...was.filter(w => w.key !== way.key)]; });
  return way;
}
const WAYS = 3;
/** What is pressed and typed, not how long it took. */
const signature = (w: Route) => JSON.stringify(needed(w).map(s => s.do.map(({ on, at, of: _of, by, ...d }) => [d, on ? [on.role, on.name || on.id] : at, by ?? null])));
const rate = (w: Route) => (w.went.ok + 1) / (w.went.of + 2);
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
/** How long it takes now. */
export const takes = (w: Route): number | undefined => w.times?.length ? mean(w.times.slice(-3)) : undefined;
/** Of several ways the one that is likely best: right first, then fast. One that was never repeated gets its turn. */
export async function routeOf(ctx: PluginContext, goal: string, values?: Values, random?: () => number): Promise<Route | null> {
  const key = keyOf(goal), some = (await all(ctx)).filter(w => w.key === key).flatMap(w => withValues(w, values) ?? []);
  if (some.length < 2) return some[0] ?? null;
  const got = take(some.map(w => { const ms = takes(w); return { id: w.id, believed: { good: 2, bad: 0 }, tried: { good: w.went.ok, bad: w.went.of - w.went.ok, ...(ms ? { ms } : {}) } }; }), { perSecond: .05, ...(random ? { random } : {}) });
  return some.find(w => w.id === got?.id) ?? some[0];
}
const CALM = 200, LEAST = 20;
/** After a repeat: it went well, so a little less is waited the next time; it did not, so never again as little as now. */
export function paced(w: Route, ok: boolean, ms: number): void {
  const now = w.calm ?? CALM;
  if (ok) { w.times = [...(w.times ?? []).slice(0, 1), ...(w.times ?? []).slice(1).slice(-8), Math.round(ms)]; w.calm = Math.max(w.floor ?? LEAST, Math.round(now * .6)); }
  else if (now < CALM) { w.floor = Math.min(CALM, Math.round(now * 1.7)); w.calm = CALM; }
}
/** For his page: what is repeated by itself. */
export const routes = async (ctx: PluginContext): Promise<Array<{ id: string; app: string; goal: string; steps: string[]; ok: number; of: number; first?: number; now?: number; ways: number }>> => {
  const every = await all(ctx);
  return every.filter((w, i) => every.findIndex(x => x.key === w.key) === i).map(w => { const same = every.filter(x => x.key === w.key), best = same.reduce((a, b) => (takes(b) ?? Infinity) < (takes(a) ?? Infinity) ? b : a), first = Math.max(...same.flatMap(x => x.times?.[0] ?? [])); return { id: w.id, app: idOf(w.app), goal: w.goal, steps: needed(best).map(s => s.intent), ok: same.reduce((n, x) => n + x.went.ok, 0), of: same.reduce((n, x) => n + x.went.of, 0), ways: same.length, ...(takes(best) ? { first, now: takes(best)! } : {}) }; });
};
/** He takes it away; `never`: and it is not learned again. */
export async function removeRoute(ctx: PluginContext, id: string, forGood: boolean): Promise<void> {
  const w = (await all(ctx)).find(x => x.id === id);
  if (!w) return;
  await put(ctx, was => was.filter(x => x.key !== w.key));
  if (forGood) await writeFile(never(ctx), JSON.stringify([...new Set([...await nevers(ctx), w.key])].slice(-500)), { mode: 0o600 });
}
/** It went as before and was not right this time: nobody goes that way again. */
export const forget = (ctx: PluginContext, w: Route) => put(ctx, was => was.filter(x => x.id !== w.id));
/** What came of it was looked at and is not right: the way is forgotten by its words. */
export const wrongWay = (ctx: PluginContext, goal: string) => put(ctx, was => was.filter(w => w.key !== keyOf(goal)));
export const change = (ctx: PluginContext, w: Route) => put(ctx, was => was.map(x => x.id === w.id ? w : x));
/** With the manual of a program its ways are forgotten, too. */
export const forgetOf = (ctx: PluginContext, app: string) => put(ctx, was => was.filter(w => idOf(w.app) !== idOf(app)));

/** The steps without the detours: what led back to the very screen it began on, and was seen to do so, need not be gone again. Everything else stays as it was. */
export function straight(steps: RouteStep[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    let end = -1;
    // Only over steps that showed something: one without a trace may have changed what no name tells.
    for (let j = i; j < steps.length && (steps[j].came.length || steps[j].went.length); j++) if (j > i && steps[i].was && steps[j].is === steps[i].was) end = j;
    if (end > i) i = end; else out.push(i + 1);
  }
  return out;
}

// ---- once more ----

/** What the replay needs of the task. */
export interface Hands {
  readonly final: boolean;
  look(): Promise<{ nodes: readonly Node[]; title: string; window: number[] }>;
  act(actions: Raw[], intent: string): Promise<{ status: string; reason?: string }>;
  note(what: string, more?: Record<string, unknown>): void;
}
export interface Went { done: number; of: number; /** Why it ended early. */ why?: string; steps: string[]; /** What was there when it ended. */ nodes?: readonly Node[]; /** The last step was done and nothing it makes is missing, but it did not look as then. */ seen?: boolean }
/** What stands for something in his document. */
const MADE = /^(tree item|data item|tab item)$/;
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const needed = (w: Route) => w.need.map(n => w.steps[n - 1]).filter(Boolean);
/** A model did what the way could not: with which step it goes on by itself now. Null: that cannot be told from what is there. */
export function goesOnAt(w: Route, went: Went, nodes: readonly Node[]): number | null {
  const all = needed(w), is = (at: readonly Node[], c: Sign) => at.some(x => x.role === c.role && flat(x.name) === c.name), was = went.nodes ?? [];
  // The last one of the next steps whose traces have come since then.
  for (let j = Math.min(all.length, went.done + 8) - 1; j >= went.done; j--) { const news = all[j].came.filter(c => !is(was, c)); if (news.length && news.filter(c => is(nodes, c)).length >= Math.ceil(news.length * .75)) return j + 1; }
  // It did that step in another way: something of the same kind has come, called otherwise.
  const kinds = [...new Set(all[went.done]?.came.filter(c => !is(was, c) && !/^(text|button)$/.test(c.role)).map(c => c.role) ?? [])], fresh = nodes.filter(n => flat(n.name) && !was.some(x => x.role === n.role && flat(x.name) === flat(n.name)));
  if (kinds.length && kinds.every(k => fresh.some(n => n.role === k))) return went.done + 1;
  const first = (s?: RouteStep) => s?.do.find(d => d.on && !d.at)?.on, next = first(all[went.done + 1]);
  // Its step was done, only not all of it was to be seen, and nothing that was made is missing: what the next one presses is there.
  if (went.seen && next && find(nodes, next)) return went.done + 1;
  const on = first(all[went.done]);
  return on && !find(was, on) && find(nodes, on) ? went.done : null;
}
export async function again(w: Route, h: Hands, from = 0): Promise<Went> {
  const all = needed(w), out: Went = { done: from, of: all.length, steps: all.map(s => s.intent) };
  // Its traces are there already: a start page that does not come any more, a panel that is open.
  const isDone = (now: { nodes: readonly Node[] }, s: RouteStep) => { const n = s.came.filter(c => now.nodes.some(x => x.role === c.role && flat(x.name) === c.name)).length; return s.came.length ? n >= Math.ceil(s.came.length * .75) : s.went.length > 0 && !s.went.some(c => now.nodes.some(x => x.role === c.role && flat(x.name) === c.name)); };
  const stop = (why: string): Went => { h.note("way ended", { at: out.done + 1, of: out.of, why }); return { ...out, why, nodes: last }; };
  let last: readonly Node[] = [], carry: Awaited<ReturnType<Hands["look"]>> | null = null;
  /** At first often, later less: most things are there at once. */
  const beat = (n: number) => pause([40, 60, 90, 130][n] ?? 200), calmly = w.calm ?? CALM;
  const seen = async () => { const v = await h.look(); last = v.nodes; return v; };
  for (let i = from; i < all.length; i++) {
    const s = all[i];
    const began = Date.now(), first = s.do.find(d => d.on && !d.at)?.on;
    // What was seen at the end of the step before is how this one begins.
    let now = carry ?? await seen(), beats = 0;
    carry = null;
    if (h.final) return stop("the task is over");
    if (first) for (const end = Date.now() + 8000; !find(now.nodes, first) && Date.now() < end; now = await seen()) {
      // It is not asked this time, or it is done already: then the next one can begin.
      if (Date.now() > end - 6500 && isDone(now, s)) break;
      await beat(beats++);
    }
    if (first && !find(now.nodes, first)) {
      if (isDone(now, s)) { out.done++; h.note("way step", { n: i + 1, left: "not there this time" }); continue; }
      return stop(`“${first.name || first.id}” is not there`);
    }
    const before = now;
    // One after the other where the next one stands on something that comes only then.
    for (let k = 0; k < s.do.length;) {
      const part: Raw[] = [];
      for (; k < s.do.length; k++) {
        const { on, at, of, by: _by, ...d } = s.do[k];
        const n = on && find(now.nodes, on);
        if (on && (n || !at)) {
          if (!n) { if (part.length) break; for (const end = Date.now() + 6000; !find(now.nodes, on) && Date.now() < end; now = await seen()) await pause(150); const late = find(now.nodes, on); if (!late) return stop(`“${on.name || on.id}” is not there`); part.push({ ...d, type: d.type, element: late.id }); continue; }
          part.push({ ...d, type: d.type, element: n.id });
        } else if (at) {
          const [x, y, width, height] = now.window;
          if (!(width > 0) || !of || Math.abs(width - of[0]) > 4 || Math.abs(height - of[1]) > 4) return stop("the window has another size");
          const px = at.map(([a, b]) => ({ x: Math.round(x + a * width), y: Math.round(y + b * height) }));
          part.push(px.length > 1 ? { ...d, type: d.type, space: "screen", path: px } : { ...d, type: d.type, space: "screen", ...px[0] });
        } else part.push({ ...d, type: d.type });
      }
      // A program is busy for a moment after a button; what comes at once is lost in it.
      const calm = part.flatMap((a, i): Raw[] => i < part.length - 1 && a.type === "click" ? [a, { type: "wait", ms: calmly }] : [a]);
      let r: { status: string; reason?: string } = { status: "completed" };
      for (let at = 0; at < calm.length && r.status === "completed"; at += 18) r = await h.act(calm.slice(at, at + 18), s.intent);
      if (r.status !== "completed" && !(s.odd && r.status === "failed")) return stop(clean(r.reason ?? r.status, 200));
      if (k < s.do.length) now = await seen();
    }
    // What came then has to come now: every thing that was made, as long as they are few, and most of the rest; or what went away is gone.
    const came = s.came.filter(c => !/^untitled|\*/i.test(c.name)), things = came.filter(c => MADE.test(c.role)), here = (v: { nodes: readonly Node[] }, c: Sign) => v.nodes.some(x => x.role === c.role && flat(x.name) === c.name);
    const is = (v: { nodes: readonly Node[] }) => came.length ? came.filter(c => here(v, c)).length >= Math.ceil(came.length * .5) && (things.length > 6 || things.every(c => here(v, c))) : s.went.filter(c => !here(v, c)).length >= Math.ceil(s.went.length * .5);
    let v = await seen();
    // One of the next ones may be done with it: a list that closed at once instead of staying open.
    // Only by something that was not there before this step: a dialog opens more than once.
    const later = () => { for (let j = Math.min(all.length, i + 3) - 1; j > i; j--) if (all[j].came.some(c => !here(before, c)) && isDone(v, all[j])) return j; return 0; };
    let jump = 0, looks = 0;
    for (const end = Date.now() + Math.min(20_000, Math.max(3000, s.ms * 2)); !is(v) && !(jump = later()) && Date.now() < end; v = await seen()) await beat(looks++);
    if (!is(v) && jump) { h.note("way step", { n: i + 1, with: jump + 1 }); out.done = i = jump; out.done++; continue; }
    h.note("way step", { n: i + 1, ms: Date.now() - began, ...(is(v) ? {} : { missed: came.filter(c => !here(v, c)).map(c => c.name) }) });
    if (!is(v)) return { ...stop(`after “${s.intent}” this did not come: ${(came.length ? came.filter(c => !here(v, c)) : s.went).map(c => c.name).slice(0, 4).join(", ")}`), seen: things.every(c => here(v, c)) };
    carry = v;
    out.done++;
  }
  return out;
}
