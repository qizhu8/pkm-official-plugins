/**
 * Drawing in a paint program by what is meant (a circle there, fill it), not by places on the screen: PKM looks before each piece where the paper is
 * (helper core/paper.rs), chooses the tool by its name, draws in one go and looks at the paper itself whether the line is there.
 */
import type { DesktopTask } from "./desktop.js";

type At = [number, number];
/** In percent of the paper: 0, 0 is its left top corner; a radius in percent of its height. */
export interface Shape { circle?: [number, number, number]; rectangle?: [number, number, number, number]; line?: At[]; fill?: At }
export interface Drawn { ok: boolean; done: string[]; why?: string; window?: number[]; scale?: number; paper?: number[] }
interface Paper { window: number[]; app: string; scale: number; paper: number[] | null; colour: number[] | null; at: Array<number[] | null> }

/** As Windows' own Paint calls them, in English and Chinese. */
const PEN = /^(pencil|铅笔|brush|brushes|画笔|刷子)$/i, FILL = /^(fill( with colou?r)?|bucket|paint bucket|填充|用颜色填充|颜料桶|油漆桶)$/i;

const near = (a: number[] | null | undefined, b: number[] | null | undefined) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 12);
const known = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** What is wrong with a shape; null: nothing. */
export function wrong(s: Shape): string | null {
  const nums = [...s.circle ?? [], ...s.rectangle ?? [], ...(s.line ?? []).flat(), ...s.fill ?? []], kinds = [s.circle, s.rectangle, s.line, s.fill].filter(Boolean).length;
  if (kinds !== 1) return "each shape is one of circle, rectangle, line, fill";
  if (!nums.every(known)) return "places are numbers in percent of the paper";
  if (s.circle && s.circle.length !== 3 || s.rectangle && s.rectangle.length !== 4 || s.fill && s.fill.length !== 2 || s.line && (s.line.length < 2 || s.line.some(p => p.length !== 2))) return "circle: [x, y, radius], rectangle: [x, y, width, height], line: [[x, y], …], fill: [x, y]";
  return null;
}

/** The points of a shape on the screen; what is not on the paper, in words. */
export function pointsOf(s: Shape, [x, y, w, h]: number[]): At[] | string {
  const to = (px: number, py: number): At => [Math.round(x + w * px / 100), Math.round(y + h * py / 100)];
  let out: At[];
  if (s.circle) { const [cx, cy, r] = s.circle, c = to(cx, cy), k = h * r / 100; out = Array.from({ length: 121 }, (_, i): At => [Math.round(c[0] + k * Math.cos(i / 120 * 2 * Math.PI)), Math.round(c[1] + k * Math.sin(i / 120 * 2 * Math.PI))]); }
  else {
    const corners = s.rectangle ? (([a, b, c, d]) => [to(a, b), to(a + c, b), to(a + c, b + d), to(a, b + d), to(a, b)])(s.rectangle) : s.line ? s.line.map(p => to(...p)) : [to(...s.fill!)];
    // Close together: a program joins them by itself, and each is looked at.
    out = corners.flatMap((p, i) => i ? (q => { const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 6)); return Array.from({ length: n }, (_, k): At => [Math.round(q[0] + (p[0] - q[0]) * (k + 1) / n), Math.round(q[1] + (p[1] - q[1]) * (k + 1) / n)]); })(corners[i - 1]) : [p]);
  }
  const off = out.find(p => p[0] < x + 2 || p[1] < y + 2 || p[0] > x + w - 3 || p[1] > y + h - 3);
  return off ? `the place ${off.join(", ")} is not on the paper, which is at ${x}, ${y} and ${w} × ${h} pixels large; everything has to be between 0 and 100 percent` : out;
}

const nameOf = (s: Shape) => s.circle ? "circle" : s.rectangle ? "rectangle" : s.line ? "line" : "fill";

export async function draw(task: DesktopTask, shapes: Shape[], tools: { pen?: string; fill?: string } = {}): Promise<Drawn> {
  const done: string[] = [];
  let last: Paper | null = null, tool = "";
  const look = async (points: At[] = []) => last = await task.link.request<Paper>("paper", { points }, 15_000);
  const about = () => ({ window: last?.window, scale: last?.scale, paper: last?.paper ?? undefined });
  const act = async (...actions: Array<Record<string, unknown>>) => {
    if (!(await task.myTurn())) throw new Error("the task is not PKM's to go on with now");
    const r = await task.link.request<{ status: string; reason?: string }>("act", { actions, speed: "fast" }, 60_000);
    if (r.status !== "completed") throw new Error(r.reason ?? r.status);
  };
  /** By its name, wherever it is now. */
  const choose = async (kind: "pen" | "fill") => {
    const wanted = tools[kind]?.trim().toLowerCase(), is = (n: string) => wanted ? n.trim().toLowerCase() === wanted : (kind === "pen" ? PEN : FILL).test(n.trim());
    const nodes = await task.elements(), all = nodes.filter(n => n.name && n.enabled !== false && /button|item|radio/.test(n.role) && n.rect.width > 0);
    const t = all.find(n => is(n.name) && /pencil|铅笔/i.test(n.name)) ?? all.find(n => is(n.name));
    // A paint program begins with something that draws.
    if (!t) { if (kind === "pen" && !tool) return; throw new Error(`no tool called ${wanted ?? (kind === "pen" ? "Pencil" : "Fill")} was found. The window has: ${all.map(n => n.name.trim()).slice(0, 40).join(", ") || "no names"}. Say which one it is with tools`); }
    const c = t.at ?? { x: t.rect.x + t.rect.width / 2, y: t.rect.y + t.rect.height / 2 };
    await act({ type: "click", x: c.x, y: c.y, space: "screen" });
    tool = kind;
  };
  try {
    for (const [i, s] of shapes.entries()) {
      const bad = wrong(s), what = `${i + 1}. ${nameOf(s)}`;
      if (bad) throw new Error(`${what}: ${bad}`);
      const { paper, colour } = await look();
      if (!paper || !colour) throw new Error(`${what}: no paper was found in ${last!.app}: no large field of one even colour. Open a new picture first`);
      const points = pointsOf(s, paper);
      if (typeof points === "string") throw new Error(`${what}: ${points}`);
      const kind = s.fill ? "fill" : "pen";
      // Where the paper is of another colour afterwards; of a filled area also what is around it.
      const [px, py] = points[0], probe = s.fill ? around(px, py, paper) : points.filter((_, k) => k % Math.ceil(points.length / 30) === 0);
      for (let tries = 0; ; tries++) {
        if (tool !== kind || tries) await choose(kind);
        const before = (await look(probe)).at;
        await act(s.fill ? { type: "click", x: px, y: py, space: "screen" } : { type: "path", space: "screen", path: points, gapUs: 2500 });
        await new Promise(r => setTimeout(r, 80));
        const after = (await look(probe)).at;
        if (s.fill) {
          const changed = !near(before[0], after[0]);
          if (changed) {
            // The corners of the paper: a gap in the line lets the colour run out.
            const out = probe.length - 4, ran = after.slice(out).every((c, k) => !near(c, before[out + k]) && near(c, after[0])) && before.slice(out).every(c => near(c, before[0]));
            if (ran) { await act({ type: "keypress", keys: ["CTRL", "Z"] }); throw new Error(`${what}: the colour ran out over the whole paper, so the line around it has a gap; it was undone`); }
            done.push(`${what}: filled at ${px}, ${py}, seen`);
            break;
          }
        } else {
          const there = after.filter((c, k) => !near(c, before[k]) || !near(c, colour)).length;
          if (there * 10 >= probe.length * 9) { done.push(`${what}: drawn, seen at ${there} of ${probe.length} places`); break; }
        }
        // The first click may only have closed a menu, or another tool was chosen: once more, with the tool chosen again.
        if (tries) throw new Error(`${what}: ${s.fill ? "the colour at that place did not change" : "no line is to be seen where it was drawn"}, also the second time`);
        await act({ type: "keypress", keys: ["ESC"] });
      }
    }
    return { ok: true, done, ...about() };
  } catch (error) { return { ok: false, done, why: (error as Error).message, ...about() }; }
}

/** The place itself, and near the four corners of the paper. */
const around = (x: number, y: number, [px, py, w, h]: number[]): At[] => [[x, y], [px + 4, py + 4], [px + w - 6, py + 4], [px + 4, py + h - 6], [px + w - 6, py + h - 6]];
export const drawnText = (d: Drawn) => [...d.done, ...(d.why ? [`not done: ${d.why}`] : []), ...(d.window ? [`window ${d.window[2]} × ${d.window[3]} at ${d.scale} ×, paper ${d.paper ? `at ${d.paper[0]}, ${d.paper[1]}, ${d.paper[2]} × ${d.paper[3]}` : "not found"}`] : [])].join("\n");
