/**
 * How a job is done, as a tree: a node is a purpose in plain words, with what shows that it holds; under it the parts it needs, in
 * order, or the ways it was done (`forms`: where, and the steps). A table's rows go through the same tree, depth first, with their own
 * values. A repair replaces a form, never the purpose. Only on this computer; the user can switch it off and delete it.
 */
import type { Way } from "./lesson.js";
import type { Step } from "./routine.js";

export interface Form { at: string; steps: Step[]; /** How often a row went through with it. */ worked: number }
export interface Concept { id: string; purpose: string; holds?: string; parts?: Concept[]; forms?: Form[] }

/** `way`: the steps that are used now; `was`: this tree before, whose other forms and counts are kept. */
export function treeOf(way: Way, title: string, right?: string, was?: Concept): Concept {
  const at = (s: Step) => s.at === "screen" ? s.app ?? "Windows" : way.site, groups: Array<{ id: string; purpose: string; steps: Step[] }> = [];
  for (const s of way.steps) {
    const id = s.node ?? "", last = groups.at(-1);
    if (last?.id === id) last.steps.push(s); else groups.push({ id, purpose: s.aim ?? title, steps: [s] });
  }
  const bare = (s: Step): Step => { const { node: _, aim: __, ...rest } = s; return rest; }, same = (a: Step[], b: Step[]) => JSON.stringify(a) === JSON.stringify(b);
  return { id: was?.id ?? "job", purpose: title, ...(right ? { holds: right } : {}), parts: groups.map(({ id, purpose, steps }) => {
    const old = was?.parts?.find(p => p.id === id), now = steps.map(bare), form = old?.forms?.find(f => same(f.steps, now));
    const shows = [...steps].reverse().find(s => s.do === "expect");
    return { id, purpose, ...(shows ? { holds: shows.text ?? [shows.after ?? shows.name, shows.value].filter(Boolean).join(": ") } : {}),
      // The one that worked last is tried first.
      forms: [{ at: at(steps[0]), steps: now, worked: (form?.worked ?? 0) + 1 }, ...(old?.forms ?? []).filter(f => f !== form)].slice(0, 4) };
  }) };
}
