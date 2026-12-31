/**
 * Learning goes on, it never begins anew: what of a manual is sure, what costs nothing to try (a plan is there), what needs another idea, and what
 * was given up. Only decisions, no desktop and no model.
 */
import { again, type Fn, groups, type Manual, type Seen } from "./store.js";
import { mayPress, type Plan, type Step, type Thing } from "./trial.js";

/** One try that said something about the function. Faults of ours are not written down as one. */
export interface Try { at: number; version?: string; steps: string; saw: string; why?: string }
export interface Known { plan?: Plan; elements?: Array<Partial<Thing>>; measured?: unknown; tries?: Try[]; /** How it was brought back in the trial: how to undo it is proven. */ back?: string; /** Its plan would press what is never pressed. */ refused?: true; /** What a page says of it: to try, no proof. */ claim?: { said: string; url: string } }
export const knownOf = (f: Fn): Known => (f.machine ?? {}) as Known;
export const stepsOf = (p: Plan) => JSON.stringify([p.before ?? [], p.steps, p.check]);

/** The same control: by its id where both have one, else by its name. */
export const like = (a: Partial<Thing>, b: Partial<Thing>) => a.role === b.role && (a.id && b.id ? a.id === b.id : a.name === b.name);
/** The plan with today's numbers of its controls; null when one of them is not there any more. */
export function remap(plan: Plan, elements: Array<Partial<Thing>>, things: Thing[]): Plan | null {
  const byK = new Map(elements.map(e => [e.k, e])), to = new Map<string, string>();
  const find = (k: string): string | null => {
    const had = to.get(k);
    if (had) return had;
    const e = byK.get(k), all = e ? things.filter(t => like(t, e)) : [], t = all.find(x => !!x.via === !!e?.via) ?? all[0];
    if (!t) return null;
    to.set(k, t.k);
    return t.k;
  };
  let lost = false;
  const k = (v: string) => { const n = find(v); if (!n) lost = true; return n ?? v; };
  const steps = (all?: Step[]) => all?.map(s => "press" in s ? { press: k(s.press) } : "set" in s ? { ...s, set: k(s.set) } : s);
  const c = plan.check, check = "selected" in c ? { selected: k(c.selected) } : "value" in c ? { ...c, value: k(c.value) } : "changes" in c ? { changes: k(c.changes) } : "text" in c && c.in ? { ...c, in: k(c.in) } : c;
  const next = { ...plan, ...(plan.before ? { before: steps(plan.before) } : {}), steps: steps(plan.steps)!, ...(plan.undo ? { undo: steps(plan.undo) } : {}), check } as Plan;
  return lost ? null : next;
}
/** Every control a plan names. */
export function named(plan: Plan): string[] {
  const c = plan.check;
  return [...new Set([...[...plan.before ?? [], ...plan.steps, ...plan.undo ?? []].flatMap(s => "press" in s ? [s.press] : "set" in s ? [s.set] : []), ...("selected" in c ? [c.selected] : "value" in c ? [c.value] : "changes" in c ? [c.changes] : "text" in c && c.in ? [c.in] : [])])];
}

export interface Queue {
  /** Proven in this version: not tried again, tools for the others. */ sure: Fn[];
  /** Another version: tried again with the plan that is there, no model. */ check: Fn[];
  /** A plan is there that was never carried out. */ ready: Fn[];
  /** Another way is needed; what was tried is told. */ open: Fn[];
  /** Two ways did not work in this version: only when he says so. */ given: Fn[];
}
const MOST_TRIES = 2;
export function queue(m: Manual | null, version: string | undefined, want: string[] = []): Queue {
  const q: Queue = { sure: [], check: [], ready: [], open: [], given: [] };
  for (const f of m?.functions ?? []) {
    const k = knownOf(f), asked = want.includes(f.id), tried = new Set((k.tries ?? []).filter(t => !version || !t.version || t.version === version).map(t => t.steps));
    if (f.state === "proven") (again(f, version) ? q.check : q.sure).push(f);
    else if ((f.state === "absent" || k.refused) && !asked) q.given.push(f);
    else if (k.plan && !tried.size) q.ready.push(f);
    else if (tried.size >= MOST_TRIES && !asked) q.given.push(f);
    else q.open.push(f);
  }
  const first = (a: Fn, b: Fn) => Number(want.includes(b.id)) - Number(want.includes(a.id)) || Number(!!b.tasks?.length) - Number(!!a.tasks?.length);
  // What failed comes before what was never thought about: it is half known.
  q.open.sort((a, b) => first(a, b) || (knownOf(b).tries?.length ?? 0) - (knownOf(a).tries?.length ?? 0));
  q.ready.sort(first); q.check.sort(first);
  return q;
}

/** How many new functions a limit is good for. An estimate until runs have measured it: a function costs far less than a credit, his time more. */
export const planned = (credits: number) => Math.max(4, Math.round(8 * Math.sqrt(Math.max(0, credits) / 10)));

/** Groups and menus of which no function uses anything yet, the largest first. */
export function untouched(m: Manual | null): string[] {
  if (!m) return [];
  const used = new Set(m.functions.flatMap(f => (knownOf(f).elements ?? []).map(e => e.name)));
  return groups(m).map(g => ({ ...g, names: g.names.filter(mayPress) })).filter(g => g.name && mayPress(g.name) && g.names.length > 1 && !g.names.some(n => used.has(n))).sort((a, b) => b.names.length - a.names.length).map(g => g.name);
}
/** What a look before found, as controls of today: only names that are to be opened are not looked for again. */
export const stored = (m: Manual | null): Seen[] => Array.isArray(m?.data.elements) ? m!.data.elements as Seen[] : [];
