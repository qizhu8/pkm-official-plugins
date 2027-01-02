/**
 * Places in the program's own coordinates: a point of a drawing in mm, a pixel of a picture, a place on a map. Many programs say where the pointer is, in a line below or
 * beside the view. The pointer goes to a few places, nothing is pressed, and what is said there gives how the screen and the program belong together, for whatever
 * program it is. Zoom, scrolling, another screen or window change that at any time. So nothing of it is ever kept for another task, and before something is pressed the
 * pointer goes there and the program itself has to say the wanted place.
 */
import type { DesktopTask } from "./desktop.js";

export type At = [number, number];
/** value = k · pixel + b, and the smallest step in which the program says it. */
export interface Axis { k: number; b: number; step: number; slot: string }
export interface View { x: Axis; y: Axis; /** The farthest any place was from it, in the program's units. */ off: number }
export interface Told { at: At; says: Map<string, number> }
interface Element { role: string; name?: string; value?: string; automationId?: string }

const NUMBER = /[-−–+]?\d+(?:\.\d+)?/g, COMMA = /[-−–+]?\d+(?:,\d+)?/g;
const num = (s: string) => Number(s.replace(/[−–]/, "-").replace(",", "."));
/** Every number that stands in a short text, by which text it is and which number in it. Also read with a decimal comma, where it may be one. */
export function numbers(all: readonly Element[]): { says: Map<string, number>; steps: Map<string, number> } {
  const says = new Map<string, number>(), steps = new Map<string, number>(), seen = new Map<string, number>();
  for (const e of all) {
    if (!/^(text|status bar|edit|document|pane|custom|group|unknown)$/.test(e.role)) continue;
    for (const t of new Set([e.name, e.value])) {
      if (!t || t.length > 120 || !/\d/.test(t)) continue;
      for (const [how, re] of [["p", NUMBER], ["c", COMMA]] as const) {
        if (how === "c" && !/\d,\d/.test(t)) continue;
        const key = `${how}|${e.role}|${e.automationId ?? ""}|${t.replace(re, "#")}`, n = seen.get(key) ?? 0;
        seen.set(key, n + 1);
        for (const [i, m] of [...t.matchAll(re)].entries()) { says.set(`${key}|${n}|${i}`, num(m[0])); steps.set(`${key}|${n}|${i}`, 10 ** -(m[0].split(/[.,]/)[1]?.length ?? 0)); }
      }
    }
  }
  return { says, steps };
}
function line(told: readonly Told[], slot: string, side: 0 | 1, step: number): (Axis & { off: number }) | null {
  const all = told.map(t => [t.at[side], t.says.get(slot)] as const);
  if (all.some(a => a[1] === undefined)) return null;
  const n = all.length, mx = all.reduce((s, a) => s + a[0], 0) / n, my = all.reduce((s, a) => s + a[1]!, 0) / n, sxx = all.reduce((s, a) => s + (a[0] - mx) ** 2, 0);
  if (sxx < 1) return null;
  const k = all.reduce((s, a) => s + (a[0] - mx) * (a[1]! - my), 0) / sxx, b = my - k * mx, wide = Math.max(...all.map(a => a[1]!)) - Math.min(...all.map(a => a[1]!));
  // What hardly changes says nothing of where the pointer is.
  if (wide < step * 4) return null;
  const off = Math.max(...all.map(a => Math.abs(k * a[0] + b - a[1]!)));
  return off <= Math.max(step * 1.05, Math.abs(k) * 1.05) ? { k, b, step, slot, off } : null;
}
/** Which of all numbers are the place of the pointer, and how they belong to the screen. Null: none of them is. The places must not lie on one line. */
export function viewOf(told: readonly Told[], steps: ReadonlyMap<string, number>): View | null {
  if (told.length < 4) return null;
  const slots = [...told[0].says.keys()], of = (side: 0 | 1) => slots.flatMap(s => line(told, s, side, steps.get(s) ?? 1) ?? []).sort((a, b) => a.off / Math.abs(a.k) - b.off / Math.abs(b.k)), [xs, ys] = [of(0), of(1)], text = (s: string) => s.slice(0, s.lastIndexOf("|"));
  // Both in one text, where there is one: a program may say the size of a selection elsewhere.
  const x = xs.find(a => ys.some(b => text(b.slot) === text(a.slot) && b.slot !== a.slot)) ?? xs[0], y = x && (ys.find(b => text(b.slot) === text(x.slot) && b.slot !== x.slot) ?? ys.find(b => b.slot !== x.slot));
  return x && y ? { x, y, off: Math.max(x.off, y.off) } : null;
}
export const toScreen = (v: View, [x, y]: At): At => [Math.round((x - v.x.b) / v.x.k), Math.round((y - v.y.b) / v.y.k)];
export const toUnits = (v: View, [x, y]: At): At => [v.x.k * x + v.x.b, v.y.k * y + v.y.b];
/** As near as it can be: half a pixel of the screen, or one step of what the program says. */
const near = (a: Axis) => Math.max(a.step, Math.abs(a.k)) * 1.01;
const short = (n: number) => String(Math.round(n * 1000) / 1000);

/** What it needs: to move the pointer without pressing anything, and to read what stands in the window. */
export interface Eyes { move(at: At): Promise<void>; read(): Promise<readonly Element[]>; wait?: number }
export class NoPlace extends Error {}
export class Calibrated {
  private view: View | null = null;
  /** `area`: where its view is on the screen: x, y, width, height. */
  constructor(private readonly eyes: Eyes, private readonly area: readonly number[]) {}
  private async told(at: At, was?: Told): Promise<{ told: Told; steps: Map<string, number> }> {
    await this.eyes.move(at);
    let r = numbers(await this.eyes.read());
    // What it says comes a moment after the pointer: until it is another number than before.
    for (const end = Date.now() + (this.eyes.wait ?? 900); was && Date.now() < end && [...r.says].every(([k, v]) => was.says.get(k) === v || !was.says.has(k)) && was.at.join() !== at.join();) { await new Promise(ok => setTimeout(ok, 60)); r = numbers(await this.eyes.read()); }
    return { told: { at, says: r.says }, steps: r.steps };
  }
  /** Four places, and a fifth that was not among them and has to be right as well. */
  async measure(): Promise<View> {
    const [x, y, w, h] = this.area, p = (a: number, b: number): At => [Math.round(x + w * a), Math.round(y + h * b)], all: Told[] = [], steps = new Map<string, number>();
    for (const q of [p(.5, .5), p(.18, .3), p(.82, .22), p(.34, .8), p(.71, .67)]) { const r = await this.told(q, all.at(-1)); all.push(r.told); for (const [k, v] of r.steps) steps.set(k, Math.min(v, steps.get(k) ?? Infinity)); }
    const v = viewOf(all.slice(0, 4), steps), proof = all[4], says = v && [proof.says.get(v.x.slot), proof.says.get(v.y.slot)], is = v && toUnits(v, proof.at);
    if (!v || !says || says.some(s => s === undefined) || Math.abs(says[0]! - is![0]) > near(v.x) * 1.5 || Math.abs(says[1]! - is![1]) > near(v.y) * 1.5) throw new NoPlace("this window does not say where the pointer is, in numbers that follow it");
    return this.view = v;
  }
  /** What the program says now for the pointer, where it is. Null: nothing, as after it has gone to another window. */
  async says(): Promise<At | null> { const v = this.view; if (!v) return null; const { says } = numbers(await this.eyes.read()), x = says.get(v.x.slot), y = says.get(v.y.slot); return x === undefined || y === undefined ? null : [x, y]; }
  is(says: At, want: At): boolean { return !!this.view && Math.abs(says[0] - want[0]) <= near(this.view.x) && Math.abs(says[1] - want[1]) <= near(this.view.y); }
  /** What of the program is in sight now: from, to. */
  async shows(): Promise<[At, At]> { const v = this.view ?? await this.measure(), [x, y, w, h] = this.area; return [toUnits(v, [x, y]), toUnits(v, [x + w, y + h])]; }
  /** Where on the screen this place is. The pointer is there then, and the program itself said that it is. */
  async aim(want: At): Promise<{ at: At; says: At }> {
    for (let fresh = this.view === null, n = 0; n < 2; n++) {
      let v = this.view ?? await this.measure();
      const [[ax, ay], [bx, by]] = await this.shows(), inside = (a: number, b: number, c: number) => c >= Math.min(a, b) && c <= Math.max(a, b);
      if (inside(ax, bx, want[0]) && inside(ay, by, want[1])) for (let at = toScreen(v, want), k = 0; k < 3; k++) {
        const { told } = await this.told(at, { at: [NaN, NaN], says: new Map() }), says: At = [told.says.get(v.x.slot) ?? NaN, told.says.get(v.y.slot) ?? NaN], off: At = [says[0] - want[0], says[1] - want[1]];
        if (Math.abs(off[0]) <= near(v.x) && Math.abs(off[1]) <= near(v.y)) return { at, says };
        if (off.some(Number.isNaN)) break;
        // It may still have been the word of the place before; else the view was moved, and goes along.
        v = this.view = { ...v, x: { ...v.x, b: v.x.b + (says[0] - toUnits(v, at)[0]) }, y: { ...v.y, b: v.y.b + (says[1] - toUnits(v, at)[1]) } }; at = toScreen(v, want);
      } else if (fresh) throw new NoPlace(`${short(want[0])}, ${short(want[1])} is not in sight: the view shows ${short(ax)} to ${short(bx)} across and ${short(ay)} to ${short(by)} down. Scroll or zoom until it is`);
      // Another zoom: once more from the start.
      this.view = null; fresh = true;
    }
    throw new NoPlace(`the pointer does not come to ${short(want[0])}, ${short(want[1])}: what the program says does not follow it evenly (it may snap to something)`);
  }
}

// ---- in a task ---------------------------------------------------------------------------------------------------------------

/** A window that shows a place as numbers somewhere: "x: 12.5", "640, 380px". */
export const POINTED = /(^|[\s"“(])(x\s*[:=]\s*-?\d)|-?\d+(\.\d+)?\s*(,|;|×|\/)\s*-?\d+(\.\d+)?\s*(px|mm|cm|in|pt|m)\b/i;
type Node = Element & { on?: number[] };
type Task = Pick<DesktopTask, "link" | "myTurn" | "record">;
const look = async (task: Task): Promise<Node[]> => (await task.link.request<{ uiTree?: { nodes?: Node[] } }>("observe", { quick: true, uiTree: { maxNodes: 900, depth: 60, places: true } }, 20_000)).uiTree?.nodes ?? [];
/** Where its view is: the paper of a drawing program, else the largest thing without a control in it. */
export async function viewIn(task: Task): Promise<number[] | null> {
  const paper = (await task.link.request<{ paper: number[] | null }>("paper", { points: [] }, 15_000).catch(() => null))?.paper;
  if (paper) return paper;
  const all = (await look(task)).filter(n => n.on && n.on[2] > 160 && n.on[3] > 120), control = /^(edit|combo box|spinner|slider)$|button|item|check|radio|hyperlink|tab/, holds = (a: number[], b: number[]) => a !== b && a[0] >= b[0] && a[1] >= b[1] && a[0] + a[2] <= b[0] + b[2] && a[1] + a[3] <= b[1] + b[3];
  const nodes = await look(task), free = all.filter(n => !nodes.some(o => o.on && control.test(o.role) && holds(o.on, n.on!)));
  return free.sort((a, b) => b.on![2] * b.on![3] - a.on![2] * a.on![3])[0]?.on ?? null;
}
export const eyesOf = (task: Task): Eyes => ({
  async move([x, y]) {
    if (!(await task.myTurn())) throw new NoPlace("the task is not PKM's to go on with now");
    const r = await task.link.request<{ status: string; reason?: string }>("act", { actions: [{ type: "move", x, y, space: "screen" }], speed: "fast" }, 20_000);
    if (r.status !== "completed") throw new NoPlace(r.reason ?? r.status);
  },
  read: () => look(task),
});
