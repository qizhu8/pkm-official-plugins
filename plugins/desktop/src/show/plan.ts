/** A function he showed as a plan of trial.ts, so that a task and exploring can use it like one that PKM found: null when a plan cannot say it. */
import type { Check, Plan, Spot, Step as Does } from "../trial.js";
import { proofOf, toolKind, type Derived, type Part, type Step } from "./steps.js";

export function planOf(r: Derived, p: Part, area: string): Plan | null {
  const all = p.steps.map(id => r.steps.find(s => s.id === id)!).filter(s => !s.looked), steps: Does[] = [], held = (t: string) => /\{\{/.test(t);
  const values = new Map(r.params.map(x => [`{{${x.key}}}`, x.example])), put = (t: string) => t.replace(/\{\{[^{}]+\}\}/g, m => values.get(m) ?? m);
  for (const s of all) {
    const t = s.target, d = s.do;
    if (s.risk || s.weak || t && !t.surface && (!t.name || held(t.name) || t.like || t.window)) return null;
    if (d.what === "keys") steps.push({ key: d.keys.join("+") });
    else if (!t) return null;
    else if (d.what === "click" && !d.button && !d.twice) steps.push(t.surface ? { point: at(d) } : { press: t.name });
    else if (d.what === "check") steps.push({ press: t.name });
    else if (d.what === "choose") steps.push({ press: t.name }, { press: put(d.option) });
    else if (d.what === "type" && d.text && !d.secret) steps.push({ press: t.name }, ...(d.adds ? [] : [{ key: "Ctrl+A" }]), { type: put(d.text) });
    else if (d.what === "set" && d.part !== undefined) steps.push({ set: t.name, to: d.part });
    else if (d.what === "drag" && t.surface && d.by) { const a = at(d); steps.push({ drag: [a, [a[0] + d.by.x, a[1] + d.by.y]] }); }
    else return null;
  }
  const check = checkOf(all, put);
  return check && steps.length ? { name: p.name, area, expect: p.check ?? "", steps, check } : null;
}
const at = (d: { at?: { x: number; y: number } }): Spot => [d.at?.x ?? .5, d.at?.y ?? .5];
function checkOf(steps: Step[], put: (t: string) => string): Check | null {
  const last = steps.findLast(s => s.target?.surface && s.do.what === "drag");
  if (last) return toolKind(last.target!.tool) === "draw" ? { ink: "line" } : null;
  const m = proofOf(steps)?.mark;
  if (!m) return null;
  return m.kind === "value" ? { text: put(m.value!), in: put(m.name) } : m.kind === "new" ? { text: put(m.name) } : m.kind === "opened" ? { opens: put(m.name) } : m.kind === "state" && /^(on|selected)$/.test(m.value ?? "") ? { selected: put(m.name) } : null;
}
