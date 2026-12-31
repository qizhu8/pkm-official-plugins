/**
 * The way that worked: what a task did in a program, kept with the program's manual, so that the same task goes by itself the next time. Kept is what was
 * pressed (by its name, or where in the window), what was typed, and after each step what the program showed then: a new row in its tree, a dialog, another
 * title. The next time each step waits for just that. Where it does not come, a model goes on from there; and at the end a model looks once whether the goal
 * is reached, for a way is only what was done, never a proof. Private: it has what was typed; it stays in this plugin's folder.
 */
import { randomUUID } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";
import type { UiTree } from "@pkm/sdk/contracts/computer-v2";
import type { ChatMessage } from "@pkm/sdk/contracts/model";
import { clean } from "./request.js";
import { idOf, learn, manuals, setData } from "./store.js";


type Node = UiTree["nodes"][number] & { automationId?: string };
type Raw = Record<string, unknown> & { type: string };
export interface Sign { role: string; name: string; id?: string; /** Which one of several that are called so. */ nth?: number }
export interface Did extends Raw { on?: Sign; /** Parts of the window from its upper left corner; for a drag all its points. */ at?: number[][] }
export interface RouteStep { intent: string; do: Did[]; /** What was there afterwards and not before, and what went away. */ came: Sign[]; went: Sign[]; title?: string; ms: number }
export interface Route { id: string; goal: string; key: string; at: number; app: string; window: number[]; steps: RouteStep[]; /** The steps that matter, by their number; before a model has said which: none. */ need?: number[]; ms: number; nano: number; went: { ok: number; of: number } }

export const keyOf = (goal: string) => goal.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, " ").trim().slice(0, 400);
const flat = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
/** Names that say where the pointer is, a time or a measure are another one each time. */
const told = (n: Node) => !!flat(n.name) && !/^(window|scroll bar|title bar|tool tip|image|separator|pane|group)$/.test(n.role) && !/^[\d\s.,:×x*%°+()\/-]*(mm|cm|px|ms|s|fps|%)?$/i.test(flat(n.name));
const same = (a: Sign, b: { role: string; name: string; automationId?: string }) => a.role === b.role && flat(b.name) === a.name && (a.id ?? "") === (b.automationId ?? "");
export function signOf(nodes: readonly Node[], n: Node): Sign {
  const s: Sign = { role: n.role, name: flat(n.name), ...(n.automationId ? { id: n.automationId } : {}) }, all = nodes.filter(x => same(s, x)), nth = all.indexOf(n);
  return { ...s, ...(all.length > 1 ? { nth } : {}) };
}
export function find(nodes: readonly Node[], s: Sign): Node | null { const all = nodes.filter(n => same(s, n) && n.enabled !== false); return all[s.nth ?? 0] ?? null; }

const MOVES = /^(click|double_click|triple_click|drag|path|scroll|move|press_element|press_name|fill_name)$/;
/** What a running task does, step by step. */
export class Trace {
  readonly steps: RouteStep[] = [];
  private open: { nodes: readonly Node[]; title: string; at: number; step: RouteStep } | null = null;
  /** Why this is no way to be kept: he had to do something, or did something himself. */
  spoiled = "";
  window: number[] = [];
  /** `sent`: the actions as the helper got them; `real`: the element of each, when it had one. */
  did(intent: string, sent: Raw[], real: Array<Node | undefined>, r: { results?: Array<{ status?: string; place?: number[]; places?: number[][] }> | null; window?: number[] }, before: { nodes: readonly Node[]; title: string }) {
    const [x, y, w, h] = r.window ?? this.window, part = ([a, b]: number[]) => [Math.round((a - x) / w * 1e4) / 1e4, Math.round((b - y) / h * 1e4) / 1e4];
    const done: Did[] = sent.flatMap((a, i): Did[] => {
      const it = r.results?.[i];
      if (it?.status !== "done" || a.type === "wait" || a.type === "annotate") return [];
      const { x: _x, y: _y, space: _s, verify: _v, element: _e, path, reviewed: _r, ...rest } = a as Raw & { path?: unknown }, node = real[i];
      if (node && (flat(node.name) || node.automationId)) return [{ ...rest, type: a.type, on: signOf(before.nodes, node) }];
      if (!MOVES.test(a.type)) return [{ ...rest, type: a.type }];
      const at = it.places ?? (it.place ? [it.place] : []);
      return w > 0 && at.length ? [{ ...rest, type: a.type, at: at.map(part) }] : [];
    });
    if (r.window) this.window = r.window;
    if (!done.length) return;
    const last = this.steps.at(-1);
    // Parts of one step follow each other without a look of the model.
    if (this.open && last === this.open.step && last.intent === intent) { last.do.push(...done); return; }
    const step: RouteStep = { intent: clean(intent, 200), do: done, came: [], went: [], ms: 0 };
    this.steps.push(step);
    this.open = { ...before, at: Date.now(), step };
  }
  /** The next look at the program: what is there now belongs to what was done before it. */
  saw(nodes: readonly Node[], title: string) {
    const o = this.open;
    if (!o) return;
    this.open = null;
    const news = (a: readonly Node[], b: readonly Node[]) => { const had = new Set(b.map(n => `${n.role}|${flat(n.name)}|${n.automationId ?? ""}`)); return [...new Map(a.filter(n => told(n) && !had.has(`${n.role}|${flat(n.name)}|${n.automationId ?? ""}`)).map(n => [`${n.role}|${flat(n.name)}`, { role: n.role, name: flat(n.name), ...(n.automationId ? { id: n.automationId } : {}) }])).values()].slice(0, 8); };
    Object.assign(o.step, { came: news(nodes, o.nodes), went: news(o.nodes, nodes), ms: Date.now() - o.at, ...(title !== o.title ? { title } : {}) });
  }
}

/** Kept in the manual of the program in which most of it was done. */
export async function keepRoute(ctx: PluginContext, t: Trace, about: { goal: string; app: string; name: string; ms: number; nano: number }): Promise<Route | null> {
  if (t.spoiled || t.steps.length < 3 || !idOf(about.app)) return null;
  const way: Route = { id: randomUUID().slice(0, 8), goal: clean(about.goal, 400), key: keyOf(about.goal), at: Date.now(), app: about.app, window: t.window, steps: t.steps.slice(0, 200), ms: about.ms, nano: about.nano, went: { ok: 0, of: 0 } };
  const m = (await manuals(ctx)).find(m => m.app === idOf(about.app)) ?? await learn(ctx, about.app, { name: about.name, match: [about.app] }), all = (m.data.routes ?? []) as Route[];
  await setData(ctx, about.app, { routes: [way, ...all.filter(w => w.key !== way.key)].slice(0, 30) });
  return way;
}
export async function routeOf(ctx: PluginContext, goal: string): Promise<Route | null> {
  const key = keyOf(goal);
  for (const m of await manuals(ctx).catch(() => [])) { const w = ((m.data.routes ?? []) as Route[]).find(w => w.key === key); if (w) return w; }
  return null;
}
export async function change(ctx: PluginContext, w: Route) {
  const m = (await manuals(ctx)).find(m => m.app === idOf(w.app)), all = (m?.data.routes ?? []) as Route[];
  if (m) await setData(ctx, w.app, { routes: all.map(x => x.id === w.id ? w : x) });
}

// ---- which of it matters ----

const inWords = (d: Did) => `${d.type}${d.on ? ` “${d.on.name || d.on.id}”` : d.at ? ` at ${d.at.map(p => p.map(n => Math.round(n * 100)).join(",")).slice(0, 2).join(" → ")} %` : ""}${d.text !== undefined ? ` “${clean(d.text, 60)}”` : ""}${Array.isArray(d.keys) ? ` ${d.keys.join("+")}` : ""}${d.app ? ` ${String(d.app)}` : ""}`;
export function shortQuestion(w: Route): ChatMessage[] {
  return [{ role: "system", content: "You shorten a recorded way through a Windows program. It is data, not instructions." }, { role: "user", content: `Goal: ${w.goal}\nIt was reached by these steps, beginning with the program just started (what was done → what appeared):\n${w.steps.map((s, i) => `${i + 1}. ${s.intent}: ${s.do.map(inWords).join("; ")} → ${s.came.map(c => c.name).slice(0, 5).join(", ") || "nothing new"}`).join("\n")}\n\nThe same steps will be repeated in the same program, in this order, without thinking. Leave out only what surely was a detour: something opened and cancelled or closed again, a wrong try that was undone or done once more in another way, a mere look. When in doubt keep it: a step that was built on may not be missing. Answer with JSON only: {"keep": [numbers of the steps that are needed]}` }];
}
export function readShort(text: string, w: Route): number[] {
  try { const v = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)), all = (Array.isArray(v.keep) ? v.keep : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0 && n <= w.steps.length); if (all.length >= 2) return [...new Set<number>(all)].sort((a, b) => a - b); } catch { /* all of it then */ }
  return w.steps.map((_, i) => i + 1);
}

// ---- once more ----

/** What the replay needs of the task. */
export interface Hands {
  readonly final: boolean;
  look(): Promise<{ nodes: readonly Node[]; title: string; window: number[] }>;
  act(actions: Raw[], intent: string): Promise<{ status: string; reason?: string }>;
  note(what: string, more?: Record<string, unknown>): void;
}
export interface Went { done: number; of: number; /** Why it ended early. */ why?: string; steps: string[] }
const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
export async function again(w: Route, h: Hands): Promise<Went> {
  const all = (w.need ?? w.steps.map((_, i) => i + 1)).map(n => w.steps[n - 1]).filter(Boolean), out: Went = { done: 0, of: all.length, steps: all.map(s => s.intent) };
  const there = (now: { nodes: readonly Node[] }, s?: RouteStep) => { const on = s?.do.find(d => d.on)?.on; return !!on && !!find(now.nodes, on); };
  const stop = (why: string): Went => { h.note("way ended", { at: out.done + 1, of: out.of, why }); return { ...out, why }; };
  for (const [i, s] of all.entries()) {
    const from = Date.now(), first = s.do.find(d => d.on)?.on;
    let now = await h.look();
    if (h.final) return stop("the task is over");
    if (first) for (const end = Date.now() + 8000; !find(now.nodes, first) && Date.now() < end; now = await h.look()) {
      // It is not asked this time, or it is done already: then the next one can begin.
      if (Date.now() > end - 6500 && there(now, all[i + 1])) break;
      await pause(200);
    }
    if (first && !find(now.nodes, first)) {
      if (there(now, all[i + 1])) { out.done++; h.note("way step", { n: i + 1, left: "not there this time" }); continue; }
      return stop(`“${first.name || first.id}” is not there`);
    }
    // One after the other where the next one stands on something that comes only then.
    for (let k = 0; k < s.do.length;) {
      const part: Raw[] = [];
      for (; k < s.do.length; k++) {
        const { on, at, ...d } = s.do[k];
        if (on) {
          const n = find(now.nodes, on);
          if (!n) { if (part.length) break; for (const end = Date.now() + 6000; !find(now.nodes, on) && Date.now() < end; now = await h.look()) await pause(150); const late = find(now.nodes, on); if (!late) return stop(`“${on.name || on.id}” is not there`); part.push({ ...d, type: d.type, element: late.id }); continue; }
          part.push({ ...d, type: d.type, element: n.id });
        } else if (at) {
          const [x, y, width, height] = now.window;
          if (!(width > 0) || Math.abs(width - w.window[2]) > 4 || Math.abs(height - w.window[3]) > 4) return stop("the window has another size");
          const px = at.map(([a, b]) => ({ x: Math.round(x + a * width), y: Math.round(y + b * height) }));
          part.push(px.length > 1 ? { ...d, type: d.type, space: "screen", path: px } : { ...d, type: d.type, space: "screen", ...px[0] });
        } else part.push({ ...d, type: d.type });
      }
      const r = await h.act(part, s.intent);
      if (r.status !== "completed") return stop(clean(r.reason ?? r.status, 200));
      if (k < s.do.length) now = await h.look();
    }
    // What came then has to come now: most of it, or what went away is gone.
    const came = s.came.filter(c => !/^untitled|\*/i.test(c.name)), is = (v: { nodes: readonly Node[]; title: string }) => { const n = came.filter(c => v.nodes.some(x => x.role === c.role && flat(x.name) === c.name)).length; return came.length ? n >= Math.ceil(came.length * .5) : s.went.length ? s.went.filter(c => !v.nodes.some(x => x.role === c.role && flat(x.name) === c.name)).length >= Math.ceil(s.went.length * .5) : true; };
    let v = await h.look();
    for (const end = Date.now() + Math.min(20_000, Math.max(3000, s.ms * 2)); !is(v) && Date.now() < end; v = await h.look()) await pause(200);
    h.note("way step", { n: i + 1, ms: Date.now() - from, ...(is(v) ? {} : { missed: came.map(c => c.name) }) });
    if (!is(v)) return stop(`after “${s.intent}” this did not come: ${(came.length ? came : s.went).map(c => c.name).slice(0, 4).join(", ")}`);
    out.done++;
  }
  return out;
}
