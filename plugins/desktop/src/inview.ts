/**
 * Two Actions for programs that show a thing and say something about the part of it that is clicked (a CAD viewer with a measuring tool):
 * `read_in_view` clicks its corners and edges, or given places, and reads the field with the answer each time; `fill_field` writes into a field and sees that it stands there.
 * What belongs to one program (the names of its buttons, how its answers look) comes as input: a Recipe says it once.
 */
import type { CallInfo } from "@pkm/sdk";
import { meant, placeIn } from "./behavior.js";
import { started as startedIn } from "./gained.js";
import { followed, inProgram, Not, tells } from "./commands.js";
import type { DrawingHost } from "./drawing.js";
import { clean } from "./request.js";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export interface ReadArgs { program?: string; /** What the answer looks like (regular expression): its field is found by it. */ answer?: string; /** What an answer looks like that counts for nothing. */ not?: string; what?: Array<"corners" | "edges">; /** Pressed before the corners, the edges: only those can be chosen then. */ corners_by?: string; edges_by?: string; /** Parts of the window, 0 to 1: left, top, right, bottom. */ within?: number[]; /** Parts of it that are not the thing. */ without?: number[][]; places?: number[][]; most?: number; /** A second click lets it go. */ again?: boolean; title?: string; task?: string; more?: boolean }
type Seen = { what: string; at: number[]; says: string };

export const readInView = (host: DrawingHost, all: ReadArgs, info: CallInfo | null) => followed(host, all, args => inProgram(host, args, clean(args.title, 120) || `Read in the view of ${clean(args.program, 80)}`, info, async (task, found) => {
  await host.gains?.knows(task, clean(args.program, 120));
  found.view = Object.fromEntries((["answer", "not", "corners_by", "edges_by", "again"] as const).flatMap(k => args[k] === undefined ? [] : [[k, args[k]]]));
  const like = new RegExp(args.answer || "\\d", "i"), not = args.not ? new RegExp(args.not, "i") : null, from = Date.now(), got: Seen[] = [], ask = task.link;
  const win = (await ask.request<{ window: number[] } | null>("front", {}))?.window; if (!win) throw new Not("covered", "no window is in front");
  const part = ([l, t, r, b]: number[]) => [win[0] + win[2] * l, win[1] + win[3] * t, win[2] * (r - l), win[3] * (b - t)].map(Math.round), at = part(args.within ?? [0, 0, 1, 1]), off = (args.without ?? []).map(part);
  const free = ([x, y]: number[]) => !off.some(r => x >= r[0] - 4 && y >= r[1] - 4 && x <= r[0] + r[2] + 4 && y <= r[1] + r[3] + 4), look = async () => { const m = await ask.request<{ corners: number[][]; edges: number[][] }>("view.marks", { at, off, most: 60 }, 15_000); return { corners: m.corners.filter(free), edges: m.edges.filter(free) }; };
  /** The field with the answer: where it is, once it was seen; only that place is asked from then on. */
  let field: number[] | null = null;
  const says = async (): Promise<string> => {
    if (field) { const r = await ask.request<{ targets?: Array<{ element?: { value?: string | null } }> }>("probe", { points: [{ x: field[0], y: field[1], space: "screen" }] }, 5000).catch(() => null), v = r?.targets?.[0]?.element?.value; return String(v ?? "").replace(/\s*\r?\n\s*/g, "; ").trim(); }
    const e = (await task.elements()).filter(e => e.at && /edit|document|text/.test(e.role)).find(e => like.test(String((e as { value?: unknown }).value ?? "")) && (e as { value?: string }).value!.length > 2 && !/spinner/.test(e.role));
    if (!e) return ""; field = [Math.round(e.at!.x), Math.round(e.at!.y)]; return String((e as { value?: unknown }).value).replace(/\s*\r?\n\s*/g, "; ").trim();
  };
  const act = async (actions: Array<Record<string, unknown>>) => { const r = await ask.request<{ status: string; reason?: string }>("act", { actions, speed: "fast" }, 20_000); if (r.status !== "completed") throw new Not(/denied/.test(r.status) ? "needs-ok" : "different", r.reason ?? r.status); };
  const press = async (name: string) => { const e = meant(await task.elements(), name)[0]; if (!e?.at) throw new Not("not-there", `“${name}” is not there`); await act([{ type: "click", x: Math.round(e.at.x), y: Math.round(e.at.y), space: "screen" }]); await sleep(250); };
  const first = args.places ? { corners: [] as number[][], edges: args.places.map(([x, y]) => [Math.round(win[0] + win[2] * x), Math.round(win[1] + win[3] * y)]) } : await look(), most = args.most ?? 60;
  const rounds = (["corners", "edges"] as const).filter(w => (args.what ?? ["corners", "edges"]).includes(w)).map(what => ({ what, places: first[what].slice(0, most), by: what === "corners" ? args.corners_by : args.edges_by }));
  const of = rounds.reduce((n, r) => n + r.places.length, 0); let n = 0, clicks = 0, missed = 0; if (!of) throw new Not("not-there", "no edge is seen in this part of the window");
  for (const r of rounds) {
    if (!r.places.length) continue;
    const step = task.begins(`${r.what === "corners" ? "Corners" : "Edges"}: ${r.places.length}`, "read_in_view", false); if (r.by) await press(r.by);
    for (const [x, y] of r.places) {
      if (n % 4 === 0) await tells(host, args, n, of, step.intent); n++;
      const click = { type: "click", x, y, space: "screen" }; await act([click]); const pressed = Date.now(); clicks++;
      let v = ""; for (const end = pressed + (field ? 380 : 900); !(v = await says()) && Date.now() < end;) await sleep(40);
      if (v && like.test(v) && !not?.test(v)) got.push({ what: r.what, at: [x, y], says: v }); else missed++;
      // Let go again, and later than a double click: else the next answer is about both.
      if (v && args.again !== false) { await sleep(Math.max(0, 560 - (Date.now() - pressed))); await act([click]); for (const end = Date.now() + 700; await says() && Date.now() < end;) await sleep(40); }
      if (missed > 12 && !got.length) throw new Not("no-effect", `${clicks} places were clicked and nothing was said`);
    }
    if (r.by) await press(r.by);
    task.stepEnds(step);
  }
  const different = [...new Set(got.map(g => g.says))], seconds = Math.round((Date.now() - from) / 1000);
  return { summary: `${got.length} of ${of} places read, ${different.length} different, in ${seconds} s`, read: got, count: got.length, different, missed, seconds };
}, "read_in_view"));

export interface FillArgs { program?: string; on?: string; role?: string; /** Which one, when several are there: 1 is the topmost. */ which?: number; /** It is the one that stands in this part of the window, 0 to 1. */ near?: number[]; text?: string; enter?: boolean; task?: string; more?: boolean }
export const fillField = (host: DrawingHost, args: FillArgs, info: CallInfo | null) => inProgram(host, args, `Fill in ${clean(args.on, 80) || "a field"}`, info, async (task, found) => {
  const known = await host.gains?.knows(task, clean(args.program, 120)), mine = host.hands(task), slow = mine?.openedAt ? Math.max(15_000, 1.5 * (known?.starts?.longest ?? 0)) : 3000;
  // A control goes by its last reading only: what stands around it is kept from that one.
  let around: Awaited<ReturnType<typeof task.elements>> = [];
  const text = String(args.text ?? ""), name = clean(args.on, 200), at = async () => {
    const all = (around = await task.elements()).filter(e => e.at && /edit|combo|document|spinner/.test(e.role) && (!args.role || e.role === args.role)), same = name ? meant(all as never, name) as typeof all : all;
    if (args.near) { const w = (await task.link.request<{ window: number[] } | null>("front", {}))!.window, p = [w[0] + w[2] * args.near[0], w[1] + w[3] * args.near[1]]; return [...same].sort((a, b) => Math.hypot(a.at!.x - p[0], a.at!.y - p[1]) - Math.hypot(b.at!.x - p[0], b.at!.y - p[1]))[0]; }
    return [...same].sort((a, b) => a.at!.y - b.at!.y || a.at!.x - b.at!.x)[(args.which ?? 1) - 1];
  };
  let e = await at(); for (const end = Date.now() + slow; !e && Date.now() < end;) { await sleep(250); e = await at(); }
  if (!e) throw new Not("not-there", name ? `no field called “${name}”` : "no such field");
  found.starts = startedIn(mine); found.control = { role: e.role, name: e.name.trim() || name, does: "fill", ...placeIn(around, e) };
  const step = task.begins(`${name || "Field"}: ${text.slice(0, 80)}`, "fill_field", false), id = (e as unknown as { id: string }).id;
  const r = await task.act([{ type: "click", element: id }, { type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text }, ...(args.enter ? [{ type: "keypress", keys: ["ENTER"] }] : [])] as never, step.intent, undefined, undefined, false, { step });
  if (r.status !== "completed") throw new Not(/denied/.test(r.status) ? "needs-ok" : "different", r.reason ?? r.status);
  await sleep(250); const v = String(((await at()) as { value?: unknown } | undefined)?.value ?? ""); task.stepEnds(step);
  if (!args.enter && v && v.trim() !== text.trim()) throw new Not("different", `it says “${v.slice(0, 80)}”`);
  return { summary: `“${text.slice(0, 80)}” stands in ${name || "the field"}`, value: v || text, right: args.enter === true || v.trim() === text.trim() };
}, "fill_field");
