/** His own Actions and Recipes in a task: what fits is asked of Automation, a part that is one of them is run by Automation, with its permission, check and record. */
import type { PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";

export interface His { name: string; title: string; kind: "action" | "recipe"; when: string; inputs: Record<string, unknown> }
export interface HisRun { status: string; run?: string; summary?: string; output?: unknown; failed?: { message?: string; code?: string }; waiting?: { for?: string; what?: string } }
const MOST = 5;

/** A task of several things, one by one: Automation says "none fits" of the whole. */
export const clauses = (goal: string) => { const all = goal.split(/[.;,\n]\s+|[。；，、\n]|\b(?:and then|then|and|after that|before)\b|然后|接着|再|并且|和/i).map(s => s.trim()).filter(s => s.length > 3 || /[\u3400-\u9fff]{2}/.test(s)); return [...new Set([goal.trim(), ...all])].slice(0, 7).map(s => s.slice(0, 400)); };
/** What of his fits, ready to run; none when Automation is not there. Desktop Control's own do not count: this task has the desktop. */
export async function fitting(ctx: PluginContext, goal: string): Promise<His[]> {
  try {
    const answers = await Promise.all(clauses(goal).map(task => ctx.call<{ found: any[] }>("pkm.workflows", "automations.find", { task, limit: 3 }, { deadlineMs: 8000 })));
    const found = [...new Map(answers.flatMap(a => a.found ?? []).map(f => [f?.name, f])).values()];
    const ready = found.filter(f => typeof f?.name === "string" && /^ready/.test(String(f.state)));
    if (!ready.length) return [];
    const { cards } = await ctx.call<{ cards: any[] }>("pkm.workflows", "automations.cards", { names: ready.map(f => f.name) }, { deadlineMs: 8000 });
    return ready.flatMap((f): His[] => {
      const c = cards.find(c => c.name === f.name);
      if (!c || /pkm\.desktop/.test(JSON.stringify(c))) return [];
      const title = c.card?.title ?? c.title;
      return [{ name: f.name, title: clean(typeof title === "object" ? title?.en : title, 80) || f.name, kind: c.kind === "recipe" || Array.isArray(c.card?.steps) ? "recipe" : "action", when: clean(f.when, 240), inputs: f.inputs && typeof f.inputs === "object" ? f.inputs : {} }];
    }).slice(0, MOST);
  } catch { return []; }
}
/** For the question, a line each. */
export const offer = (his: His[]) => his.map(h => `${h.name} (${h.kind}): ${h.when || h.title} inputs ${JSON.stringify(h.inputs).slice(0, 600)}`).join("\n");

/** Runs it to its end. The same key is the same run: whatever happens in between, it is not done twice. */
export async function runHis(ctx: PluginContext, name: string, inputs: Record<string, unknown>, key: string, began: (run: string) => void, waits: (what: string) => void, over: () => boolean, until: number): Promise<HisRun> {
  let r = await ctx.call<HisRun>("pkm.workflows", "automations.call", { name, inputs, key, wait: 2 }, { deadlineMs: 60_000 });
  if (r.run) began(r.run);
  while (r.status === "waiting" && r.run) {
    if (r.waiting?.for === "user") waits(clean(r.waiting.what, 160));
    if (over() || Date.now() > until) { await ctx.call("pkm.workflows", "automations.cancel", { run: r.run }, { deadlineMs: 10_000 }).catch(() => undefined); return { ...r, status: "cancelled" }; }
    r = await ctx.call<HisRun>("pkm.workflows", "automations.wait", { run: r.run, seconds: 3 }, { deadlineMs: 30_000 });
  }
  return r;
}
