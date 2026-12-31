/** "Keep in Automation": a task that was done from the User manual becomes a Recipe of his, with his words as its input. It runs from what was proven, without a model. */
import type { PluginContext } from "@pkm/sdk";
import { clean } from "./request.js";

export const ACTION = "do_in_program";
/** A name for agents and files, from his words; what has no Latin letters gets a neutral one. */
export function nameFor(goal: string): string {
  const words = goal.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").match(/[a-z][a-z0-9]*/g)?.filter(w => !/^(in|the|a|an|and|with|of|it|to|on|at|is|for|pkm|please)$/.test(w)) ?? [];
  let name = "";
  for (const w of words) { if (name.length + w.length > 34) break; name += `${name ? "_" : ""}${w}`; }
  return /^[a-z][a-z0-9_]{2,}$/.test(name) ? name : "task_on_screen";
}
export function recipeOf(goal: string, app: string | undefined, name: string) {
  const title = clean(goal, 80);
  return { schema: "pkm.automation/v1", card: { name, title: { en: title, "zh-hans": title }, version: "1.0", when: clean(`The user wants this done on his screen again: ${goal}`, 240), asks: [clean(goal, 120)],
    inputs: { type: "object", additionalProperties: false, properties: { task: { type: "string", default: goal, title: "Task", titles: { "zh-hans": "任务" }, description: "What is to be done, in his words" } } },
    output: { type: "object", additionalProperties: false, required: ["summary"], properties: { summary: { type: "string" } } }, effects: ["write-local"], again: "once", runs: { platforms: ["windows"], longest: 3600 } },
  steps: [{ id: "do", title, use: `${ACTION}@1`, with: { task: "$inputs.task", ...(app ? { app } : {}) } }], result: { summary: "$steps.do.output.summary" } };
}
/** The name it has there now. */
export async function keepTask(ctx: PluginContext, goal: string, app?: string): Promise<{ name: string }> {
  const base = nameFor(goal);
  for (let n = 1; n < 20; n++) {
    const name = n === 1 ? base : `${base}_${n}`, automation = recipeOf(goal, app, name);
    try {
      const r = await ctx.call<{ name: string; draft: boolean; problems?: Array<{ text?: string }> }>("pkm.workflows", "automations.save", { automation, expected_digest: null }, { deadlineMs: 20_000 });
      if (r.draft) throw new Error(r.problems?.map(p => p.text).filter(Boolean).join(" ") || "Automation did not take it");
      return { name: r.name };
    } catch (error) { if ((error as { code?: string }).code !== "conflict" && !/changed in between|belongs to the plugin/.test((error as Error).message)) throw error; }
  }
  throw new Error("there are too many with this name");
}
