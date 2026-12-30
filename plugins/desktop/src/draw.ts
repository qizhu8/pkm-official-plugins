/**
 * Drawing in a paint program by what is meant (a circle there, filled red), not by places on the screen: PKM looks before each piece where the paper is
 * (helper core/paper.rs), chooses colour and tool by their names, draws in one go, and measures on the paper itself whether that is there now
 * (figures.ts): round or square, closed, in these colours, at this place. If not, it is undone and drawn once more.
 */
import type { DesktopTask } from "./desktop.js";
import { colourNames, colourOf, colourSeen, described, differs, type Figure, finds, type Wanted } from "./figures.js";

type At = [number, number];
/** In percent of the paper: 0, 0 is its left top corner; a radius and the size of a square in percent of its height. */
export interface Shape { circle?: [number, number, number]; square?: [number, number, number]; rectangle?: [number, number, number, number]; line?: At[]; fill?: At; /** Of the line; black when not said. */ colour?: string; /** The colour inside of it. */ filled?: string }
export interface Drawn { ok: boolean; done: string[]; why?: string; window?: number[]; scale?: number; paper?: number[] }
interface Paper { window: number[]; app: string; scale: number; paper: number[] | null; colour: number[] | null; at: Array<number[] | null>; figures?: Figure[] | null }

/** As Windows' own Paint calls them, in English and Chinese. */
const PEN = /^(pencil|铅笔|brush|brushes|画笔|刷子)$/i, FILL = /^(fill( with colou?r)?|bucket|paint bucket|填充|用颜色填充|颜料桶|油漆桶)$/i;

const near = (a: number[] | null | undefined, b: number[] | null | undefined) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 12);
const known = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** What is wrong with a shape; null: nothing. */
export function wrong(s: Shape): string | null {
  const nums = [...s.circle ?? [], ...s.square ?? [], ...s.rectangle ?? [], ...(s.line ?? []).flat(), ...s.fill ?? []], kinds = [s.circle, s.square, s.rectangle, s.line, s.fill].filter(Boolean).length;
  if (kinds !== 1) return "each shape is one of circle, square, rectangle, line, fill";
  if (!nums.every(known)) return "places are numbers in percent of the paper";
  if (s.circle && s.circle.length !== 3 || s.square && s.square.length !== 3 || s.rectangle && s.rectangle.length !== 4 || s.fill && s.fill.length !== 2 || s.line && (s.line.length < 2 || s.line.some(p => p.length !== 2))) return "circle: [x, y, radius], square: [x, y, size] with x, y in its middle, rectangle: [x, y, width, height], line: [[x, y], …], fill: [x, y]";
  for (const c of [s.colour, s.filled]) if (c !== undefined && !colourOf(String(c))) return `no colour called ${c}; there are ${colourNames.join(", ")}`;
  return null;
}

/** The points of a shape on the screen; what is not on the paper, in words. */
export function pointsOf(s: Shape, [x, y, w, h]: number[]): At[] | string {
  const to = (px: number, py: number): At => [Math.round(x + w * px / 100), Math.round(y + h * py / 100)];
  let out: At[];
  if (s.circle) { const [cx, cy, r] = s.circle, c = to(cx, cy), k = h * r / 100; out = Array.from({ length: 121 }, (_, i): At => [Math.round(c[0] + k * Math.cos(i / 120 * 2 * Math.PI)), Math.round(c[1] + k * Math.sin(i / 120 * 2 * Math.PI))]); }
  else {
    const side = s.square ? h * s.square[2] / 100 : 0, mid = s.square ? to(s.square[0], s.square[1]) : [0, 0], box = ([a, b]: number[], c: number, d: number): At[] => [[a, b], [a + c, b], [a + c, b + d], [a, b + d], [a, b]].map(p => p.map(Math.round) as At);
    const corners = s.square ? box([mid[0] - side / 2, mid[1] - side / 2], side, side) : s.rectangle ? (([a, b, c, d]) => [to(a, b), to(a + c, b), to(a + c, b + d), to(a, b + d), to(a, b)])(s.rectangle) : s.line ? s.line.map(p => to(...p)) : [to(...s.fill!)];
    // Close together: a program joins them by itself, and each is looked at.
    out = corners.flatMap((p, i) => i ? (q => { const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / 6)); return Array.from({ length: n }, (_, k): At => [Math.round(q[0] + (p[0] - q[0]) * (k + 1) / n), Math.round(q[1] + (p[1] - q[1]) * (k + 1) / n)]); })(corners[i - 1]) : [p]);
  }
  const off = out.find(p => p[0] < x + 2 || p[1] < y + 2 || p[0] > x + w - 3 || p[1] > y + h - 3);
  return off ? `the place ${off.join(", ")} is not on the paper, which is at ${x}, ${y} and ${w} × ${h} pixels large; everything has to be between 0 and 100 percent` : out;
}

const nameOf = (s: Shape) => s.circle ? "circle" : s.square ? "square" : s.rectangle ? "rectangle" : s.line ? "line" : "fill";

export async function draw(task: DesktopTask, shapes: Shape[], tools: { pen?: string; fill?: string } = {}): Promise<Drawn> {
  const done: string[] = [];
  let last: Paper | null = null, tool = "", colour = "";
  const look = async (points: At[] = [], more: Record<string, unknown> = {}) => last = await task.link.request<Paper>("paper", { points, ...more }, 15_000);
  const about = () => ({ window: last?.window, scale: last?.scale, paper: last?.paper ?? undefined });
  const act = async (...actions: Array<Record<string, unknown>>) => {
    if (!(await task.myTurn())) throw new Error("the task is not PKM's to go on with now");
    const r = await task.link.request<{ status: string; reason?: string }>("act", { actions, speed: "fast" }, 60_000);
    if (r.status !== "completed") throw new Error(r.reason ?? r.status);
  };
  /** What can be pressed, wherever it is now. */
  const names = async () => (await task.elements()).filter(n => n.name && n.enabled !== false && /button|item|radio|check/.test(n.role) && n.rect.width > 0);
  const press = async (n: Awaited<ReturnType<typeof names>>[number]) => { const c = n.at ?? { x: n.rect.x + n.rect.width / 2, y: n.rect.y + n.rect.height / 2 }; await act({ type: "click", x: c.x, y: c.y, space: "screen" }); };
  const keys = !task.record.ways || task.record.ways.only.includes("keys");
  /** With the keys, or with the button when the task may only use the mouse. */
  const undoes = async (n: number) => {
    const button = keys || !n ? undefined : (await names()).find(e => /^(undo|撤销)/i.test(e.name.trim()));
    if (n && !keys && !button) throw new Error("what was drawn is not right, and there is no button to undo it without the keyboard");
    for (; n > 0; n--) await (button ? press(button) : act({ type: "keypress", keys: ["CTRL", "Z"] }));
  };
  const has = (all: Awaited<ReturnType<typeof names>>) => all.map(n => n.name.trim()).slice(0, 60).join(", ") || "no names";
  const choose = async (kind: "pen" | "fill") => {
    if (tool === kind) return;
    const wanted = tools[kind]?.trim().toLowerCase(), is = (n: string) => wanted ? n.trim().toLowerCase() === wanted : (kind === "pen" ? PEN : FILL).test(n.trim());
    const all = await names(), t = all.find(n => is(n.name) && /pencil|铅笔/i.test(n.name)) ?? all.find(n => is(n.name));
    // A paint program begins with something that draws.
    if (!t) { if (kind === "pen" && !tool) return; throw new Error(`no tool called ${wanted ?? (kind === "pen" ? "Pencil" : "Fill")} was found. The window has: ${has(all)}. Say which one it is with tools`); }
    await press(t);
    tool = kind;
  };
  /** Before each piece, whatever the last one or the user left. False: this program has no such colour by name, and nobody asked for it. */
  const paint = async (name: string, asked: boolean, again: boolean): Promise<boolean> => {
    if (colour === name) return true;
    const all = await names(), c = all.find(n => colourOf(n.name) === name && n.name.trim().toLowerCase() === name) ?? all.find(n => colourOf(n.name) === name);
    if (!c) { if (asked) throw new Error(`no colour called ${name} was found. The window has: ${has(all)}`); return false; }
    // Paint has two colours; a click on the palette sets the one that is chosen, which may be the second.
    const first = again && all.find(n => /^(colou?r 1|颜色 ?1|foreground)/i.test(n.name.trim()));
    if (first) await press(first);
    await press(c);
    colour = name;
    return true;
  };
  try {
    for (const [i, s] of shapes.entries()) {
      const bad = wrong(s), what = `${i + 1}. ${nameOf(s)}`;
      if (bad) throw new Error(`${what}: ${bad}`);
      const line = colourOf(s.colour ?? "black")!, inside = s.filled === undefined ? null : colourOf(s.filled)!;
      for (let tries = 0; ; tries++) {
        const { paper, colour: white } = await look();
        if (!paper || !white) throw new Error(`${what}: no paper was found in ${last!.app}: no large field of one even colour. Open a new picture first`);
        const points = pointsOf(s, paper);
        if (typeof points === "string") throw new Error(`${what}: ${points}`);
        let undo = 0;
        /** The colour at that place is another one afterwards. */
        const pour = async ([px, py]: At, to: string, asked: boolean): Promise<string | null> => {
          const set = await paint(to, asked, tries > 0);
          await choose("fill");
          const probe = around(px, py, paper), before = (await look(probe)).at;
          if (before[0] && set && colourSeen(before[0]) === to) return null;
          await act({ type: "click", x: px, y: py, space: "screen" });
          await new Promise(r => setTimeout(r, 80));
          const after = (await look(probe)).at;
          if (near(before[0], after[0])) return "the colour at that place did not change";
          undo++;
          // The corners of the paper: a gap in the line lets the colour run out.
          const out = probe.length - 4, ran = after.slice(out).every((c, k) => !near(c, before[out + k]) && near(c, after[0])) && before.slice(out).every(c => near(c, before[0]));
          if (ran) { await undoes(1); throw new Error(`${what}: the colour ran out over the whole paper, so the line around it has a gap; it was undone`); }
          return set && after[0] && colourSeen(after[0]) !== to ? `the colour there is ${colourSeen(after[0])}, not ${to}` : null;
        };
        let why: string | null, said = "";
        if (s.fill) {
          why = await pour(points[0], line, s.colour !== undefined);
          said = `filled ${last!.at[0] ? colourSeen(last!.at[0]) : ""} at ${points[0].join(", ")}, seen`;
        } else {
          const set = await paint(line, s.colour !== undefined, tries > 0);
          await choose("pen");
          const probe = points.filter((_, k) => k % Math.ceil(points.length / 30) === 0), before = (await look(probe, { keep: true })).at;
          await act({ type: "path", space: "screen", path: points, gapUs: 2500 });
          await new Promise(r => setTimeout(r, 80));
          const after = (await look(probe)).at, there = after.filter((c, k) => !near(c, before[k]) || !near(c, white)).length;
          if (after.some((c, k) => !near(c, before[k]))) undo++;
          why = there * 10 >= probe.length * 9 ? null : "no line is to be seen where it was drawn";
          said = `drawn, seen at ${there} of ${probe.length} places`;
          if (!why && !s.line) {
            const middle: At = s.rectangle ? [Math.round((points[0][0] + points.at(-1)![0]) / 2 + (paper[2] * s.rectangle[2]) / 200), Math.round(points[0][1] + (paper[3] * s.rectangle[3]) / 200)] : [Math.round(paper[0] + paper[2] * (s.circle ?? s.square)![0] / 100), Math.round(paper[1] + paper[3] * (s.circle ?? s.square)![1] / 100)];
            if (inside) why = await pour(middle, inside, true);
            if (!why) {
              const f = (await look([], { figures: "new" })).figures?.[0], [mx, my] = [(middle[0] - paper[0]) / paper[2] * 100, (middle[1] - paper[1]) / paper[3] * 100];
              why = !f ? "nothing closed is to be seen there" : differs(f, { shape: nameOf(s), ...(set ? { colour: line } : {}), ...(inside ? { fill: inside } : {}) }) ?? (Math.abs(f.at[0] - mx) > 3 || Math.abs(f.at[1] - my) > 3 ? `it is at ${f.at.join(" %, ")} %` : null);
              if (f) { said = `${described(f)}, in the middle of ${f.at.join(" %, ")} %, ${f.high} % high`; if (why) why = `${why}. It is: ${said}`; }
            }
          }
        }
        if (!why) { done.push(s.circle || s.square || s.rectangle ? `${i + 1}. ${said}` : `${what}: ${said}`); break; }
        // The first click may only have closed a menu, or another tool or colour was chosen: undone, and once more with all chosen again.
        if (tries) throw new Error(`${what}: ${why}, also the second time`);
        if (keys) await act({ type: "keypress", keys: ["ESC"] });
        await undoes(undo);
        [tool, colour] = ["", ""];
      }
    }
    return { ok: true, done, ...about() };
  } catch (error) { return { ok: false, done, why: (error as Error).message, ...about() }; }
}

/** Whether all of these are on the paper of the window in front now: what they look like, or what is missing. */
export async function onPaper(task: DesktopTask, wanted: Wanted[]): Promise<{ proof?: string; why?: string }> {
  const p = await task.link.request<Paper>("paper", { points: [], figures: "all" }, 15_000).catch(() => null);
  return p?.figures ? finds(wanted, p.figures) : { why: "no paper was found in the window in front" };
}

/** The place itself, and near the four corners of the paper. */
const around = (x: number, y: number, [px, py, w, h]: number[]): At[] => [[x, y], [px + 4, py + 4], [px + w - 6, py + 4], [px + 4, py + h - 6], [px + w - 6, py + h - 6]];
export const drawnText = (d: Drawn) => [...d.done, ...(d.why ? [`not done: ${d.why}`] : []), ...(d.window ? [`window ${d.window[2]} × ${d.window[3]} at ${d.scale} ×, paper ${d.paper ? `at ${d.paper[0]}, ${d.paper[1]}, ${d.paper[2]} × ${d.paper[3]}` : "not found"}`] : [])].join("\n");
