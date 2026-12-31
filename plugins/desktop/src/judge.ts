/**
 * What came onto the paper, judged by the figure it is: the picture before and after, only what is new, its form, its place, its colour. No fixed places
 * beside a line that a thicker pen covers, and no model.
 */
import { colourOf, colourSeen, type Figure, shapeOf } from "./figures.js";
import { type Check, HUES, type Spot } from "./trial.js";

/** `box`: on the paper, in pixels; `ink`: how many of its pixels are a line or a filling. */
export interface Fresh extends Figure { box: [number, number, number, number]; ink: number }
export interface Judged { yes: boolean; saw: string; measured?: Record<string, unknown> }

/** How wide its line is. */
export const thick = (f: Fresh) => { const [, , w, h] = f.box; return Math.max(1, Math.round(f.closed && f.empty ? f.ink / (2 * (w + h)) * (shapeOf(f) === "oval" || shapeOf(f) === "circle" ? 1.27 : 1) : f.ink / Math.max(1, Math.hypot(w, h)))); };
const said = (f: Fresh) => `${f.closed ? shapeOf(f) : "line"} ${f.box[2]} × ${f.box[3]} px${f.outline ? `, ${colourSeen(f.outline)} ${f.outline.join(",")}` : ""}${f.closed ? f.empty ? ", empty" : ", filled" : ""}`;
/** The frame of what was to be drawn, in pixels. */
export function frame(way: Spot[], [w, h]: [number, number]): [number, number, number, number] {
  const xs = way.map(p => p[0] * w), ys = way.map(p => p[1] * h), x = Math.min(...xs), y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}
/** The figure at this place: each side within 3 %, and as much as its line is thick. */
function at(figures: Fresh[], want: [number, number, number, number], loose = 0): Fresh | undefined {
  return figures.find(f => { const t = Math.min(thick(f), 200), by = (n: number) => Math.max(5, n * .03) + t + loose, [x, y, w, h] = f.box; return Math.abs(x - want[0]) <= by(want[2]) && Math.abs(y - want[1]) <= by(want[3]) && Math.abs(x + w - want[0] - want[2]) <= by(want[2]) && Math.abs(y + h - want[1] - want[3]) <= by(want[3]); });
}
const isColour = (rgb: number[] | null | undefined, name: string) => !!rgb && (HUES[name.toLowerCase()]?.(rgb[0], rgb[1], rgb[2]) ?? colourSeen(rgb) === (colourOf(name) ?? name.toLowerCase()));

export function judge(check: Extract<Check, { ink: string }>, way: Spot[], size: [number, number], figures: Fresh[], /** Colours on the way itself; null: as the paper. */ on: Array<number[] | null>): Judged {
  const all = figures.slice(0, 4).map(said).join("; ") || "nothing new on the paper", want = frame(way, size), last = way.at(-1)!, no = (saw = all): Judged => ({ yes: false, saw, measured: { figures: figures.slice(0, 4) } });
  let f: Fresh | undefined, colour: number[] | null | undefined;
  if (check.ink === "rectangle" || check.ink === "ellipse") {
    const ok = check.ink === "rectangle" ? ["rectangle", "square"] : ["oval", "circle"];
    f = at(figures.filter(x => ok.includes(shapeOf(x))), want);
    if (!f) return no();
    if (check.filled && f.empty) return no(`${said(f)}: not filled`);
    colour = check.filled ? f.inside : f.outline;
  } else if (check.ink === "shape") {
    f = at(figures.filter(x => x.closed), want, 4);
    if (!f) return no();
    colour = check.filled ? f.inside : f.outline;
  } else if (check.ink === "area" || check.ink === "point") {
    const p = [last[0] * size[0], last[1] * size[1]];
    f = figures.find(({ box: [x, y, w, h] }) => p[0] >= x - 3 && p[0] <= x + w + 3 && p[1] >= y - 3 && p[1] <= y + h + 3);
    if (!f || check.ink === "area" && f.empty) return no();
    colour = check.ink === "area" ? f.inside ?? on.at(-1) : f.outline;
  } else {
    // A line, however thick: it reaches from end to end and lies on its way; two that touch are one.
    const hit = on.filter(Boolean), round = way.length > 3 && Math.hypot(way[0][0] - last[0], way[0][1] - last[1]) < .03;
    f = at(figures, want) ?? (figures.length > 1 ? at([{ ...figures[0], box: frame(figures.slice(0, 6).flatMap(x => [[x.box[0], x.box[1]], [x.box[0] + x.box[2], x.box[1] + x.box[3]]] as Spot[]), [1, 1]), ink: figures.slice(0, 6).reduce((n, x) => n + x.ink, 0), closed: false }], want) : undefined);
    if (!f || hit.length < on.length * .7 || f.closed && !round && Math.min(want[2], want[3]) > thick(f) * 2 + 8 && check.ink === "line") return no();
    colour = hit.map(x => x!).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2])[hit.length >> 1];
  }
  const right = !check.colour || isColour(colour, check.colour);
  return { yes: right, saw: `${said(f)}${check.colour ? right ? ` (${check.colour})` : ` (not ${check.colour}: ${colour?.join(",") ?? "none"})` : ""}`, measured: { figure: f, thick: thick(f), colour } };
}
