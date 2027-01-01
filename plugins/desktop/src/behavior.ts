/**
 * One Action for the mouse: `mouse_behavior`. What the hand does is one of a few presets; each brings its numbers, and each number may be given instead.
 * Nothing here is learned. It finds the control by its name, does it once, and looks whether something came of it: that is what it answers.
 */
import type { CallInfo } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import type { DrawingHost } from "./drawing.js";
import { type Found, started as startedIn } from "./gained.js";
import { Refusal } from "./own.js";
import { clean } from "./request.js";
import { harmless } from "./tries.js";

/** `seconds`: how long the button is down. An ordinary person who is in no hurry; `firm_press` is for what ignores a short touch. */
export const PRESETS = {
  press: { does: "click", seconds: .12 }, firm_press: { does: "click", seconds: .35 }, long_press: { does: "click", seconds: 1.5 },
  double_click: { does: "double_click", seconds: .06 }, triple_click: { does: "triple_click", seconds: .06 }, right_click: { does: "click", seconds: .12, button: "right" },
  drag: { does: "drag", by: [60, 0] }, hover: { does: "move" }, scroll: { does: "scroll", notches: 1 },
} as const;
export type Behavior = keyof typeof PRESETS;
export interface BehaviorArgs { /** Its window takes all of the screen first. */ large?: boolean; behavior?: Behavior; on?: string; role?: string; program?: string; part?: keyof typeof PARTS; seconds?: number; by?: number[]; notches?: number; /** It is so already when this is there, by its name or `role:name`: then nothing is done. */ unless?: string; /** Which of those that are called the same: 1 is the topmost. */ which?: number; /** A place in the window instead of a control, across and down, 0 to 1: a picture has no names. */ at?: number[]; task?: string; more?: boolean }
const PARTS = { middle: [.5, .5], upper: [.5, .22], lower: [.5, .8], left: [.2, .5], right: [.8, .5] } as const;
type El = Awaited<ReturnType<DesktopTask["elements"]>>[number];
const CONTROL = /button|check box|radio|switch|tab item|link|combo|edit|slider|spinner|item/;
class Not extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** Which one is meant: the whole name before a part of it, a control before the group or the text that is called the same. */
export function meant(all: El[], name: string, role?: string): El[] {
  const flat = (s: string) => s.replace(/[&…]|\.{3}$/g, "").trim().toLowerCase(), want = flat(name), seen = all.filter(e => e.at && e.rect.width > 0 && (!role || e.role === role));
  const same = seen.filter(e => flat(e.name) === want), of = same.length ? same : seen.filter(e => flat(e.name).startsWith(want)), controls = of.filter(e => CONTROL.test(e.role));
  return controls.length ? controls : of;
}
/** Where it stands in its window, 0 to 1. */
export function placeIn(all: El[], e: El): { place?: number[] } {
  const w = all.find(x => x.role === "window" && x.rect.width > 0); if (!w || !(e.rect.width > 0)) return {};
  const p = [(e.rect.x + e.rect.width / 2 - w.rect.x) / w.rect.width, (e.rect.y + e.rect.height / 2 - w.rect.y) / w.rect.height];
  return p.every(v => v >= 0 && v <= 1) ? { place: p } : {};
}
/** The action for the helper: which place, how long. */
export function made(a: BehaviorArgs, e: El, /** By its place: what lies under a button that floats over a picture is the picture. */ byPlace = false): { action: Record<string, unknown>; hold?: number } {
  const p = PRESETS[a.behavior ?? "press"], [px, py] = PARTS[a.part ?? "middle"], k = e.at!.x / (e.rect.x + e.rect.width / 2) || 1;
  const x = Math.round(e.at!.x + (px - .5) * e.rect.width * k), y = Math.round(e.at!.y + (py - .5) * e.rect.height * k), at = { x, y, space: "screen" };
  if (p.does === "drag") { const [dx, dy] = a.by ?? p.by; return { action: { type: "drag", path: [at, { x: x + dx, y: y + dy, space: "screen" }] } }; }
  if (p.does === "move") return { action: { type: "move", ...at } };
  if (p.does === "scroll") return { action: { type: "scroll", ...(byPlace ? { x: Math.round(e.rect.x + 1), y: Math.round(e.rect.y + 1) } : at), dx: 0, dy: Math.round(100 * (a.notches ?? p.notches)) } };
  return { action: { type: p.does, ...(byPlace ? { x: Math.round(e.rect.x + e.rect.width * px), y: Math.round(e.rect.y + e.rect.height * py) } : a.part && a.part !== "middle" ? at : { element: (e as { id: string }).id }), ...("button" in p ? { button: p.button } : {}) }, hold: Math.round(1000 * Math.min(10, a.seconds ?? p.seconds)) };
}

export async function mouseBehavior(host: DrawingHost, args: BehaviorArgs, info: CallInfo | null): Promise<Record<string, unknown>> {
  const behavior = args.behavior ?? "press", name = args.at ? `${Math.round(args.at[0] * 100)} %, ${Math.round(args.at[1] * 100)} %` : clean(args.on, 200), program = clean(args.program, 120);
  let task: DesktopTask | null = null, started = false, from = Date.now(), control: Found["control"], starts: number | undefined;
  const keep = async (code?: string) => { if (task && (control || code)) await host.gains?.add(task, program, { action: "mouse_behavior", ok: !code, ms: Date.now() - from, ...(code ? { code } : {}), ...(starts ? { starts } : {}), ...(control ? { control } : {}) }); };
  try {
    if (!PRESETS[behavior]) throw new Not("input", `behavior is one of ${Object.keys(PRESETS).join(", ")}`);
    if (!name) throw new Not("input", "on: the name of the control");
    task = args.task ? host.find(args.task) : host.open();
    if (!task) {
      if (!program) throw new Not("input", "in which program?");
      task = await host.begin(`${behavior} “${name}” in ${program}`, program, info); started = true;
      while (task.state === "needs-grant") await task.waitChange(1000);
      if (task.final) throw new Not("needs-ok", "the user did not allow it");
    }
    const mine = host.hands(task); if (mine && program) await mine.front(program);
    from = Date.now(); const known = await host.gains?.knows(task, program);
    if (args.large) {
      // Where things stand in a window hangs on its size: so they stand alike on every computer.
      const all = (await task.link.request<{ windows: Array<{ app: string; window: number; front?: boolean }> }>("own.windows", {}, 15_000)).windows, its = all.find(w => w.front) ?? all.find(w => !program || w.app.toLowerCase().startsWith(program.toLowerCase().replace(/\.exe$/, "")));
      if (its) { await task.link.request("paint.tile", { windows: [its.window] }, 15_000); await new Promise(r => setTimeout(r, 700)); }
    }
    if (args.unless) {
      const [, kind, called] = /^(?:([a-z ]+):)?(.+)$/.exec(args.unless)!, there = (await task.elements()).some(e => e.at && e.name.trim().toLowerCase() === called.trim().toLowerCase() && (!kind || e.role === kind));
      if (there) return { behavior, on: name, role: "", seconds: 0, changed: false, right: true, summary: `“${called}” is there already: nothing to do` };
    }
    const nth = (l: El[]) => args.which && l.length > 1 ? [...l].sort((a, b) => a.at!.y - b.at!.y || a.at!.x - b.at!.x).slice(args.which - 1, args.which) : l;
    const place = (all: El[]): El[] => { const w = all.find(e => e.role === "window" && e.rect.width > 0), [x, y] = args.at!; return w ? [{ ...w, name: "", role: "place", rect: { x: w.rect.x + w.rect.width * x - 1, y: w.rect.y + w.rect.height * y - 1, width: 2, height: 2 } }] : []; };
    let around: El[] = []; const look = async () => { around = await task!.elements(); return args.at ? place(around) : nth(meant(around, name, args.role)); };
    let found: El[] = [];
    // One that PKM has just opened may need as long as it needed before.
    for (const end = Date.now() + (mine?.openedAt ? Math.max(15_000, 1.5 * (known?.starts?.longest ?? 0)) : 3000); !(found = await look()).length && Date.now() < end;) await new Promise(r => setTimeout(r, 150));
    if (!found.length) throw new Not("not-there", `“${name}” is not there`);
    if (found.length > 1) throw new Not("several", `${found.length} are called “${name}”: ${found.slice(0, 6).map(e => e.role).join(", ")}. Say which with role, or open the part of the window it is in first`);
    starts = startedIn(mine);
    // A short touch did nothing here the last time, a firm one did.
    const before = known?.controls[`${found[0].role}|${found[0].name.trim()}`], first: Behavior = behavior === "press" && args.seconds === undefined && before?.does === "firm_press" && before.ok > 0 ? "firm_press" : behavior;
    if (!args.at) control = { role: found[0].role, name: found[0].name.trim(), does: first, ...placeIn(around, found[0]) };
    const once = async (a: BehaviorArgs) => {
      const go = (e: El, byPlace = false) => { const { action, hold } = made(a, e, byPlace); task!.hold = hold ?? null; return task!.act([action] as never, `${a.behavior} “${name}”`, undefined, undefined, false, { judge: true }).finally(() => { task!.hold = null; }); };
      let r = await go(found[0], !!args.at);
      if (/stale-target/.test(`${r.status} ${r.reason ?? ""}`)) {
        const same = nth(meant(await task!.elements(), name, args.role)).find(e => e.at && Math.hypot(e.at.x - found[0].at!.x, e.at.y - found[0].at!.y) < 3);
        if (same?.rect.width) r = await go(same, true);
      }
      if (r.status !== "completed") throw new Not(/denied/.test(r.status) ? "needs-ok" : "different", r.reason ?? r.status);
      return r.change;
    };
    let change = await once({ ...args, behavior: first }), did: Behavior = first;
    // Nothing at all came of it: too short a touch for this one, perhaps. What cannot be taken back is not done twice.
    if (change?.nothing && first === "press" && args.seconds === undefined && harmless(name)) { found = await look(); if (found.length === 1) { did = "firm_press"; change = await once({ ...args, behavior: did }); } }
    const p = PRESETS[did], seconds = "seconds" in p ? args.seconds ?? p.seconds : 0, changed = !!change && !change.nothing, summary = `${did} on “${name}”${seconds ? `, ${seconds} s` : ""}: ${changed ? "something changed" : "nothing changed"}`;
    if (control) control = { ...control, does: did, ...(args.seconds ? { seconds } : {}), ...(change?.window ? { opens: true } : {}), idle: !changed };
    if (did !== "hover" && change) await keep(changed ? undefined : "no-effect");
    if (started && !args.more || !started && args.more === false && mine) await task.end("done", summary, summary);
    return { behavior: did, on: found[0]?.name ?? name, role: found[0]?.role ?? "", seconds, changed, right: changed || did === "hover" || !change, ...(change?.window ? { window: change.window } : {}), summary, ...(changed || did === "hover" || !change ? {} : { $failed: { code: "no-effect", message: `“${name}” was used and nothing changed` } }) };
  } catch (error) {
    const e = error as Error, code = e instanceof Not ? e.code : e instanceof Refusal && /^(covered|needs-ok|input)$/.test(e.code) ? e.code : "different"; await keep(code); if (started && task && !task.final) await task.end("failed", e.message);
    return { behavior, on: name, role: "", seconds: 0, changed: false, summary: e.message, $failed: { code, message: e.message } };
  }
}
