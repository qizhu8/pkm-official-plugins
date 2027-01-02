/**
 * Whether what was drawn is the graph of a formula: no picture for a model, only where new ink is. A line fits every straight line when the axes are free,
 * so the axes are found once, with a formula that bends, and hold for every other one: then a second formula is proven by them.
 */
import { worked } from "./sums.js";

export interface Scale { /** Where 0,0 is, in points of the picture's own rectangle. */ x: number; y: number; /** Points for 1. */ unit: number; /** How large the picture was then: in another one the axes lie elsewhere. */ of?: [number, number] }
export type Ink = Array<[number, number]>;
/** One height for each column; a column in which it climbs steeply says nothing. */
export function columns(ink: Ink, steep = 24): Ink {
  const by = new Map<number, number[]>();
  for (const [x, y] of ink) by.set(x, [...by.get(x) ?? [], y]);
  return [...by].sort((a, b) => a[0] - b[0]).flatMap(([x, ys]): Ink => { const lo = Math.min(...ys), hi = Math.max(...ys); return hi - lo <= steep ? [[x, (lo + hi) / 2]] : []; });
}
/** How far it lies from the graph, in points: the middle one of all columns, and how many columns fit. */
export function offBy(at: Ink, formula: string, s: Scale): { px: number; share: number } {
  const all = at.flatMap(([x, y]) => { const v = worked(formula, (x - s.x) / s.unit); return v === null ? [] : [Math.abs(y - (s.y - v * s.unit))]; }).sort((a, b) => a - b);
  return all.length < 8 ? { px: Infinity, share: 0 } : { px: all[all.length >> 1], share: all.filter(d => d <= 4).length / at.length };
}
/**
 * The axes that were found before hold only for a picture as large as it was then. In another one they are found anew where the graph bends. A straight line fits
 * any axes: for it they are looked for where a program puts them in a larger or smaller picture, the middle at the same part of it.
 */
export function axesFor(s: Scale | undefined, at: Ink, formula: string, width: number, height: number): Scale | null {
  const fits = (x: Scale) => { const o = offBy(at, formula, x); return o.px <= 4 && o.share >= .6; };
  if (!s) return scaleOf(at, formula, width, height);
  if (s.of && Math.abs(s.of[0] - width) <= 2 && Math.abs(s.of[1] - height) <= 2) return s;
  const [w, h] = s.of ?? [width, height], grown = [1, width / w, height / h].map(k => ({ x: s.x * width / w, y: s.y * height / h, unit: s.unit * k, of: [width, height] as [number, number] }));
  return scaleOf(at, formula, width, height) ?? grown.find(fits) ?? null;
}
/** The axes for which it is this graph, one unit as long across as up. Null: there are none, or a straight line, which would fit any. */
export function scaleOf(at: Ink, formula: string, width: number, height: number): Scale | null {
  const v = [-2, -1, 0, 1, 2].map(x => worked(formula, x));
  if (at.length < 12 || v.some(x => x === null) || v.slice(2).every((x, i) => Math.abs(x! - 2 * v[i + 1]! + v[i]!) < 1e-9)) return null;
  const cost = (s: Scale) => { const o = at.reduce((n, [x, y]) => { const f = worked(formula, (x - s.x) / s.unit); return n + (f === null ? 50 : Math.min(50, Math.abs(y - (s.y - f * s.unit)))); }, 0); return o / at.length; };
  let best: Scale | null = null, least = Infinity;
  const tries = (s: Scale) => { const c = cost(s); if (c < least) [best, least] = [s, c]; };
  for (let u = 6; u < Math.max(width, height); u *= 1.15) for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) tries({ x: width / 2 + i * width / 12, y: height / 2 + j * height / 12, unit: u });
  for (let step = Math.max(width, height) / 12, grow = 1.12; step > .2; step *= .6, grow = 1 + (grow - 1) * .6) for (let n = 0; n < 6; n++) {
    const s: Scale = best!, was = least;
    for (const [dx, dy, g] of [[step, 0, 1], [-step, 0, 1], [0, step, 1], [0, -step, 1], [0, 0, grow], [0, 0, 1 / grow], [step, step, 1], [-step, step, 1], [step, -step, 1], [-step, -step, 1], [0, step, grow], [0, -step, grow], [0, step, 1 / grow], [0, -step, 1 / grow]]) tries({ x: s.x + dx, y: s.y + dy, unit: s.unit * g });
    if (least === was) break;
  }
  const found = best as Scale | null, o = found && offBy(at, formula, found);
  return o && o.px <= 3 && o.share >= .7 ? { ...found!, of: [width, height] } : null;
}
