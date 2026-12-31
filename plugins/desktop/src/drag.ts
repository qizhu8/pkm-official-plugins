/**
 * How a dragging tool of a program turns the mouse into ink, as numbers: learned from a few drags whose ink was measured, then used to work out where to press
 * and let go for a wanted place and size. No program is known here: which habit a tool follows is what fits its own trials best.
 */
export type Point = [number, number];
/** left, top, right, bottom of the ink, in the same pixels as the mouse. */
export type Ink = [number, number, number, number];
export interface DragTrial { start: Point; end: Point; ink: Ink; /** Where the ink touches each side of its box, from 0 to 1 along it: left, top, right, bottom. */ sides?: Span[] }
export type Span = [from: number, to: number];
/** `box`: from the press to the release · `centre`: the press is its middle · `line`: from the press to the release, no box · `longer`, `shorter`: regular, as large as that side of the drag. */
export type DragKind = "box" | "centre" | "line" | "longer" | "shorter";
export interface DragRule { kind: DragKind; /** The ink lies so many px off that, at the left, top, right and bottom: the pen's own width. */ off: Ink; /** The largest distance any trial was from this rule. */ err: number; /** The smallest side that was tried and made ink. */ least: number; tried: number; sides?: Span[] }
export interface Wanted { x: number; y: number; width: number; height: number }

const MOST_PX = 6;
const sign = (n: number) => n < 0 ? -1 : 1;
/** The box this habit means, without the width of the pen. */
function meant(kind: DragKind, [sx, sy]: Point, [ex, ey]: Point): Ink {
  const dx = ex - sx, dy = ey - sy;
  if (kind === "centre") return [sx - Math.abs(dx), sy - Math.abs(dy), sx + Math.abs(dx), sy + Math.abs(dy)];
  const side = kind === "longer" ? Math.max(Math.abs(dx), Math.abs(dy)) : kind === "shorter" ? Math.min(Math.abs(dx), Math.abs(dy)) : null, [x, y] = side === null ? [ex, ey] : [sx + sign(dx) * side, sy + sign(dy) * side];
  return [Math.min(sx, x), Math.min(sy, y), Math.max(sx, x), Math.max(sy, y)];
}
const middle = (all: number[]) => { const s = [...all].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };
const farthest = (a: Ink, b: Ink) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const inkOf = (r: DragRule, start: Point, end: Point): Ink => meant(r.kind, start, end).map((v, i) => v + r.off[i]) as Ink;

/** The habit that fits all of them, or null: too few, all of one shape and size, or none fits. `line`: the caller saw that the ink is a line. */
export function fitDrag(trials: DragTrial[], line = false): DragRule | null {
  const size = (t: DragTrial) => [Math.abs(t.end[0] - t.start[0]), Math.abs(t.end[1] - t.start[1])], sizes = trials.map(size);
  // From one size nobody can tell the width of the pen from the size of the shape; from squares only, not which side counts.
  if (trials.length < 3 || new Set(sizes.map(s => s.join())).size < 2 || !sizes.some(([w, h]) => Math.abs(w - h) > 2 * MOST_PX)) return null;
  const rules = (line ? ["line"] as const : ["box", "centre", "longer", "shorter"] as const).map((kind): DragRule => {
    const far = trials.map(t => meant(kind, t.start, t.end).map((v, i) => t.ink[i] - v)), off = [0, 1, 2, 3].map(i => middle(far.map(f => f[i]))) as Ink;
    return { kind, off, err: Math.max(...far.map(f => Math.max(...f.map((v, i) => Math.abs(v - off[i]))))), least: Math.min(...sizes.map(([w, h]) => Math.max(w, h))), tried: trials.length };
  });
  const best = rules.reduce((a, b) => b.err < a.err ? b : a);
  if (best.err > MOST_PX || best.off.some(o => Math.abs(o) > 60)) return null;
  const touched = trials.flatMap(t => t.sides?.length === 4 ? [t.sides] : []);
  return { ...best, ...(touched.length === trials.length ? { sides: [0, 1, 2, 3].map(i => [0, 1].map(k => Math.round(middle(touched.map(s => s[i][k])) * 100) / 100) as Span) } : {}) };
}

/** The habit of another tool of the same program, with the edges this one showed in a single drag: a guess until a second size proves it. */
export const guessDrag = (r: DragRule, t: DragTrial): DragRule => ({ ...r, off: meant(r.kind, t.start, t.end).map((v, i) => t.ink[i] - v) as Ink, err: 0, tried: 1, ...(t.sides ? { sides: t.sides } : {}) });

/** Where to press and let go, so that the ink fills this box; for a line `from` and `to`. Null: this tool does not make that. */
export function placeDrag(r: DragRule, want: Wanted | { from: Point; to: Point }): { start: Point; end: Point } | null {
  const round = (p: Point): Point => [Math.round(p[0]), Math.round(p[1])];
  if ("from" in want) return r.kind === "line" ? { start: round(want.from), end: round(want.to) } : null;
  if (r.kind === "line") return null;
  const [l, t, right, b] = [want.x - r.off[0], want.y - r.off[1], want.x + want.width - r.off[2], want.y + want.height - r.off[3]], w = right - l, h = b - t;
  if (w < 1 || h < 1 || (r.kind === "longer" || r.kind === "shorter") && Math.abs(w - h) > 2) return null;
  const start = round(r.kind === "centre" ? [(l + right) / 2, (t + b) / 2] : [l, t]), end = round([right, b]);
  return { start, end };
}
/** How far the ink lies from what the rule says, in px: the proof with a size that was not among the trials. */
export const offBy = (r: DragRule, start: Point, end: Point, ink: Ink): number => Math.round(farthest(inkOf(r, start, end), ink) * 10) / 10;

/** The rule in words, for the manual: what the press is, what the release is. */
export function dragSaid(r: DragRule & { px: number }): Array<{ of: "start" | "end" | "size"; by: string; px?: number }> {
  const px = Math.max(1, Math.ceil(r.px)), regular = r.kind === "longer" || r.kind === "shorter";
  return [
    { of: "start", by: r.kind === "line" ? "one end of the line" : r.kind === "centre" ? "the middle of the shape" : "one corner of the frame around the shape", px },
    { of: "end", by: r.kind === "line" ? "the other end" : r.kind === "centre" ? "a corner of the frame around it" : "the opposite corner", px },
    ...(regular ? [{ of: "size" as const, by: `as wide as high: the ${r.kind} side of the drag counts`, px }] : []),
  ];
}
