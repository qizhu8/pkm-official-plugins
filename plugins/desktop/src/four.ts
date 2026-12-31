/**
 * One picture in several ways at the same time, each in a window of its own of the same program: the windows stand side by side without one over another, and one
 * mouse draws in all of them in turns (helper core/parts.rs), so that all of them are seen to grow. They are PKM's own windows and stay where they are.
 */
import type { DesktopTask } from "./desktop.js";
import type { Mix } from "./mix.js";
import { type Clicks, type Drawn, findTools, goodEnough, type Has, ownColours, said, type Tools, type WAYS } from "./picture.js";

interface Sheet { window: number; canvas: number[]; at: number[]; colours: Has["colours"] }
export interface Together { windows: number[]; ways: ReadonlyArray<typeof WAYS[number]>; picture: string | { kept: number }; /** For each of them. */ seconds: number; tools: Tools; /** How a colour of its own is mixed there, if that is known. */ mix?: Mix | null }
export type Beside = Drawn & { /** What became of it, kept by the helper for a moment. */ picture?: number };

/** Whether so many windows like this one have room beside each other. It stands where it was afterwards. */
export const room = async (task: DesktopTask, window: number, of: number): Promise<boolean> =>
  (await task.link.request<{ at_once: number }>("paint.tile", { windows: [window], of }, 10_000).catch(() => null))?.at_once === of;

/** So many for each window: about ten seconds. */
const COLOURS = 10;
const moved = (all: Clicks, x: number, y: number): Clicks => all.map(([a, b, ...wait]) => [a + x, b + y, ...wait]);

/** Null: they do not have room side by side, and nothing was drawn. */
export async function drawTogether(task: DesktopTask, o: Together): Promise<Beside[] | null> {
  const { link } = task, { windows, ways } = o, picture = typeof o.picture === "string" ? (await link.request<{ picture: number }>("paint.read", { path: o.picture }, 30_000)).picture : o.picture.kept;
  if (!(await task.myTurn())) throw new Error("the task is over");
  if ((await link.request<{ at_once: number }>("paint.tile", { windows }, 15_000)).at_once < windows.length) return null;
  // A window draws itself anew after it became another size.
  await new Promise(done => setTimeout(done, 400));
  const sheets: Sheet[] = [];
  for (const window of windows) sheets.push(await link.request<Sheet>("paint.sheet", { window }, 20_000));
  if (sheets.some(s => !s.colours.length)) throw new Error("no palette is seen in one of the windows: small fields in different colours beside the paper");
  // Each window has a palette of its own; how a colour is mixed is found out in the first.
  const own: Array<Partial<Drawn>> = []; let mix = o.mix ?? null;
  for (const [i, s] of sheets.entries()) if (ways[i] !== "sketch") { const r = await ownColours(task, { picture, canvas: s.canvas, colours: s.colours, most: COLOURS, known: mix, own: true }); s.colours = r.colours; own[i] = r.own; if (!r.own.mix) break; mix = r.own.mix; }
  // Where the pens are is read once, in the window in front; in the others they stand at the same places.
  const front = await link.request<{ window: number; at: number[] }>("paint.canvas", {}, 20_000), { pens, fill } = await findTools(task, o.tools, true);
  const parts = sheets.map((s, i) => { const x = s.at[0] - front.at[0], y = s.at[1] - front.at[1]; return { way: ways[i], at: [0, 0, 1, 1], turn: 0, seconds: o.seconds, window: s.window, canvas: s.canvas, tools: { colours: s.colours, ...(pens ? { pens: pens.map(p => ({ ...p, clicks: moved(p.clicks, x, y) })) } : {}), ...(fill ? { fill: moved(fill, x, y) } : {}) } }; });
  const end = Date.now() + (o.seconds * windows.length * 2 + 90) * 1000;
  const done: Beside[] = windows.map((_, i) => ({ ok: false, way: ways[i], why: "not drawn" }));
  let todo = parts.map((_, i) => i), second = false;
  for (let goesOn = false, taken = 0; ;) {
    const r = await link.request<Record<string, any>>("paint.draw", { picture, canvas: sheets[0].canvas, tools: parts[0].tools, seconds: o.seconds, seed: 1, parts: todo.map(i => parts[i]), goesOn }, Math.max(30_000, end - Date.now()) + 60_000);
    if (r.status === "paused" && Date.now() < end) {
      // He took the mouse: when he lets go, what is missing is drawn.
      taken++; goesOn = true;
      if (!(await task.myTurn())) throw new Error("the task is over");
      continue;
    }
    if (r.status !== "done") throw new Error(r.why ?? r.status);
    for (const [n, p] of (r.parts as Array<Record<string, any>>).entries()) {
      const i = todo[n], was = done[i];
      done[i] = p.why ? { ok: false, way: ways[i], why: String(p.why) } : { ok: true, way: ways[i], strokes: (was.strokes ?? 0) + p.strokes, seconds: (was.seconds ?? 0) + p.seconds, ...said(p), ...own[i], ...(p.picture ? { picture: p.picture } : {}), ...(taken ? { taken } : {}) };
    }
    // As with a single picture: what is not good enough by what is seen on its paper is drawn on once more.
    todo = done.flatMap((d, i) => d.ok && !goodEnough(d) ? [i] : []);
    if (second || !todo.length || Date.now() > end) return done;
    second = goesOn = true;
  }
}
