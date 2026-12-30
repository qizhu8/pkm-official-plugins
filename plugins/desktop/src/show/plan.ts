/** A function he showed as a plan of trial.ts, so that a task and exploring can use it like one that PKM found: null when a plan cannot say it. Its controls have
 * numbers of its own, and `elements` says which they are: `remap` (goon.ts) turns them into those of the window that is open then. */
import type { Check, Plan, Spot, Step as Does, Thing } from "../trial.js";
import { proofOf, toolKind, type Derived, type Part, type Step } from "./steps.js";

export function planOf(r: Derived, p: Part, area: string): { plan: Plan; elements: Array<Partial<Thing>> } | null {
  const all = p.steps.map(id => r.steps.find(s => s.id === id)!).filter(s => !s.looked), steps: Does[] = [], held = (t: string) => /\{\{/.test(t);
  const values = new Map(r.params.map(x => [`{{${x.key}}}`, x.example])), put = (t: string) => t.replace(/\{\{[^{}]+\}\}/g, m => values.get(m) ?? m);
  const elements: Array<Partial<Thing>> = [], key = (t: { name: string; role: string; id?: string }) => {
    const was = elements.find(e => e.role === t.role && e.name === t.name && e.id === t.id);
    if (was) return was.k!;
    const k = `s${elements.length + 1}`;
    elements.push({ k, role: t.role, name: t.name, ...(t.id ? { id: t.id } : {}) });
    return k;
  };
  for (const s of all) {
    const t = s.target, d = s.do;
    if (s.risk || s.weak || t && !t.surface && (!t.name || held(t.name) || t.like || t.window)) return null;
    if (d.what === "keys") steps.push({ key: d.keys.join("+") });
    else if (!t) return null;
    else if (d.what === "click" && !d.button && !d.twice) steps.push(t.surface ? { point: at(d) } : { press: key(t) });
    else if (d.what === "check") steps.push({ press: key(t) });
    else if (d.what === "type" && d.text && !d.secret) steps.push({ press: key(t) }, ...(d.adds ? [] : [{ key: "Ctrl+A" }]), { type: put(d.text) });
    else if (d.what === "set" && d.part !== undefined) steps.push({ set: key(t), to: d.part });
    else if (d.what === "drag" && t.surface && d.by) { const a = at(d); steps.push({ drag: [a, [a[0] + d.by.x, a[1] + d.by.y]] }); }
    else return null;
  }
  const check = checkOf(all, put, name => elements.filter(e => e.name === name).map(e => e.k!));
  return check && steps.length ? { plan: { name: p.name, area, expect: p.check ?? "", steps, check }, elements } : null;
}
const at = (d: { at?: { x: number; y: number } }): Spot => [d.at?.x ?? .5, d.at?.y ?? .5];
function checkOf(steps: Step[], put: (t: string) => string, keys: (name: string) => string[]): Check | null {
  const last = steps.findLast(s => s.target?.surface && s.do.what === "drag");
  if (last) return toolKind(last.target!.tool) === "draw" ? { ink: "line" } : null;
  const m = proofOf(steps)?.mark;
  if (!m) return null;
  // Two of the same name: which one is not known.
  const [k, ...more] = keys(m.name), its = more.length ? undefined : k;
  if (m.kind === "value") return { text: put(m.value!), ...(its ? { in: its } : {}) };
  if (m.kind === "state") return its && /^(on|selected)$/.test(m.value ?? "") ? { selected: its } : null;
  return m.kind === "new" ? { text: put(m.name) } : m.kind === "opened" ? { opens: put(m.name) } : null;
}
