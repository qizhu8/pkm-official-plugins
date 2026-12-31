/**
 * What a proven function of a manual is good for: its steps are an Action. It is made by itself, belongs to the manual, and is not among his own
 * Automations until he keeps it there. Its inputs are what may differ each time: where something is drawn or clicked, what is typed, and another
 * control of the same kind in the place of one (another colour). Its check is the check that proved it.
 */
import { clean } from "./request.js";
import type { Fn, Way } from "./store.js";
import type { Check, Plan, Spot, Step } from "./trial.js";

export interface Values { /** For each drag or click on the paper, in their order. */ at?: Spot[][]; text?: string[]; /** Control → control. */ swap?: Record<string, string>; /** What comes out, when a swap changes it. */ colour?: string; shape?: string }
interface Machine { plan?: Plan; ways?: Record<string, Plan> }
const machine = (f: Fn) => (f.machine ?? {}) as Machine;
const goes = (s: Step) => "drag" in s || "point" in s;

export const nameOf = (app: string, f: Pick<Fn, "id">) => `${app}.${f.id.replace(/\//g, ".")}`;
/** The plan of one of its Actions; the first one is the function's own. */
export const planFor = (f: Fn, name?: string): Plan | null => name && machine(f).ways?.[name] || machine(f).plan || null;

/** After a proof: the Action is there. What it has done so far stays. */
export function made(app: string, f: Fn): Way[] {
  const was = f.does ?? [], name = nameOf(app, f);
  if (!machine(f).plan || was.some(w => w.name === name)) return was;
  return [{ name, title: f.name, kind: "action", role: "main" }, ...was];
}
/** Better first: what worked more often, then what is quicker. One try is no proof that it is better: nothing is known counts as half. */
export function best(ways: Way[]): Way[] {
  const good = (w: Way) => ((w.ok ?? 0) + 1) / ((w.runs ?? 0) + 2);
  return [...ways].sort((a, b) => Number(!!a.again) - Number(!!b.again) || (Math.abs(good(a) - good(b)) > .1 ? good(b) - good(a) : (a.ms ?? 1e9) - (b.ms ?? 1e9))).map((w, i) => ({ ...w, role: i ? "alternative" as const : "main" as const }));
}
export function ran(ways: Way[], name: string, ok: boolean, ms: number): Way[] {
  return best(ways.map(w => w.name !== name ? w : { ...w, runs: (w.runs ?? 0) + 1, ok: (w.ok ?? 0) + Number(ok), last: ok ? "ok" as const : "failed" as const, ...(ok ? { ms: w.ms ? Math.round(w.ms * .7 + ms * .3) : ms } : {}) }));
}

/** In one line for a model: `id: what it does {at: …, text: …, swap: …}`. */
export function offered(f: Fn, named: (k: string) => string): string {
  const p = planFor(f, f.does?.[0]?.name)!, at = p.steps.filter(goes).map(s => "drag" in s ? s.drag : "point" in s ? [s.point] : []), text = p.steps.flatMap(s => "type" in s ? [s.type] : []), presses = [...new Set(p.steps.flatMap(s => "press" in s ? [s.press] : []))];
  return `${f.id}: ${f.sentence} ${JSON.stringify({ ...(at.length ? { at } : {}), ...(text.length ? { text } : {}) })} presses ${presses.map(k => `${k} ${named(k)}`).join(", ") || "nothing"}; ${"ink" in p.check ? `gives ${p.check.ink}, ${p.check.colour ?? "in the colour chosen before"}` : "text" in p.check ? "gives text" : ""}${f.cautions.length ? `; careful: ${f.cautions.slice(0, 3).map(c => clean(c.text, 100)).join("; ")}` : ""}`;
}

/** Its steps with these values; null: they do not fit it. */
export function fit(p: Plan, v: Values): Plan | null {
  const places = p.steps.filter(goes), texts = p.steps.filter(s => "type" in s);
  if (v.at && v.at.length !== places.length || v.text && v.text.length !== texts.length) return null;
  let a = 0, t = 0, bad = false;
  const steps = p.steps.map((s): Step => {
    if ("press" in s) return { press: v.swap?.[s.press] ?? s.press };
    if ("type" in s) return v.text ? { type: String(v.text[t++]) } : s;
    if (!goes(s) || !v.at) return s;
    const at = v.at[a++], ok = Array.isArray(at) && at.every(q => Array.isArray(q) && q.length === 2 && q.every(n => typeof n === "number" && n >= 0 && n <= 1));
    if (!ok || ("drag" in s ? at.length < 2 : at.length !== 1)) { bad = true; return s; }
    return "drag" in s ? { drag: at } : { point: at[0] };
  });
  if (bad) return null;
  let check: Check = p.check;
  // Another control may give another colour: only what is said now is claimed.
  if ("ink" in check) { const { colour, ...rest } = check, other = v.colour ?? (Object.keys(v.swap ?? {}).length ? undefined : colour); check = { ...rest, // What fills is seen inside, whatever is filled.
    ...(check.ink !== "area" && /^(line|rectangle|ellipse|drag|area|point)$/.test(v.shape ?? "") ? { ink: v.shape as typeof check.ink } : {}), ...(other ? { colour: other } : {}) }; }
  if ("text" in check && v.text?.length) check = { ...check, text: v.text.at(-1)! };
  const { before: _, ...plan } = p;
  return { ...plan, steps, check };
}
