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
/** What pkm.workflows makes of his words: the places where another value may stand (automations.values). */
export interface Named { template: string; values: Array<{ name: string; value: string | number; unit?: string; of?: string; says?: string }>; brings?: { name: string; of?: string; says?: string } }
/** What kind of thing a file is, by its name; null: a file. */
export const kindOfFile = (file: string): "part" | "document" | "image" | null => /\.(fcstd|step|stp|iges|igs|brep|stl|obj|sldprt|sldasm|ipt)$/i.test(file) ? "part" : /\.(odt|docx?|pdf|rtf|txt|md|xlsx?|ods|pptx?|odp)$/i.test(file) ? "document" : /\.(png|jpe?g|bmp|gif|webp|tiff?)$/i.test(file) ? "image" : null;
const POINT = (1.5).toLocaleString().charAt(1);
/** A number that was read in the program, with all the digits it shows, and its unit when it stands there. null: no single number. `point`: "1,250" is 1250 or 1.25, as his system writes it. */
export function numberRead(shown: string | undefined, point = POINT): { value: number; unit?: string } | null {
  const m = /^\s*([-−+]?)(\d[\d.,\s'’]*?)\s*(\p{L}{1,4}[23²³]?|%|°)?\s*$/u.exec(shown ?? "");
  if (!m) return null;
  let d = m[2].replace(/[\s'’]/g, ""); const marks = d.match(/[.,]/g) ?? [], last = marks.at(-1), one = marks.length === 1;
  const decimal = !last ? "" : one ? /^[1-9]\d{0,2}[.,]\d{3}$/.test(d) && last !== point ? "" : last : marks.filter(x => x === last).length === 1 ? last : "";
  d = [...d].map(c => c === decimal ? "." : /\d/.test(c) ? c : "").join("");
  const value = Number(d) * (/[-−]/.test(m[1]) ? -1 : 1), unit = m[3]?.replace("²", "2").replace("³", "3").replace("°", "deg");
  return Number.isFinite(value) ? { value, ...(unit ? { unit } : {}) } : null;
}
/** `named`: with these places it can be done with other values and be a part of something larger. `read`: what the program showed at the end. */
export function recipeOf(goal: string, app: string | undefined, name: string, named?: Named | null, read?: string) {
  const title = clean(goal, 80), n = numberRead(read), own = named?.values.length ? named : null, file = own?.values.find(v => typeof v.value === "string" && /[\\/].*\.\w{1,8}$/.test(v.value)), kind = file && kindOfFile(String(file.value));
  const both = (words: string | undefined, or: string) => ({ title: words ?? or, titles: { "zh-hans": words ?? or } }), brings = n ? own?.brings?.name ?? "value" : null, free = (k: string) => k === "summary" || k === "file" ? `${k}_read` : k;
  const inputs = own ? Object.fromEntries(own.values.map(v => [v.name, { type: typeof v.value === "number" ? "number" : "string", ...(v === file ? { kind: kind ?? "file" } : {}), default: v.value, ...(v.unit ? { unit: v.unit } : {}), ...(v.of ? { of: v.of } : {}), ...both(v.says, v.name.replaceAll("_", " ")) }]))
    : { task: { type: "string", default: goal, title: "Task", titles: { "zh-hans": "任务" }, description: "What is to be done, in his words" } };
  const output = { summary: { type: "string" }, ...(brings ? { [free(brings)]: { type: "number", ...(n!.unit ? { unit: n!.unit } : {}), ...(own?.brings?.of ? { of: own.brings.of } : {}), ...both(own?.brings?.says, brings.replaceAll("_", " ")), description: "As it was read in the program" } } : {}), ...(file ? { file: { type: "string", kind: kind ?? "file" } } : {}) };
  const task = own ? file ? own.template.replaceAll(`{${file.name}}`, "{file}") : own.template : "$inputs.task", given = own?.values.filter(v => v !== file) ?? [];
  return { schema: "pkm.automation/v1", card: { name, title: { en: title, "zh-hans": title }, version: "1.0", when: clean(`The user wants this done on his screen again: ${goal}`, 240), asks: [clean(goal, 120)],
    inputs: { type: "object", additionalProperties: false, properties: inputs },
    output: { type: "object", additionalProperties: false, required: ["summary"], properties: output }, effects: ["write-local"], again: "once", runs: { platforms: ["windows"], longest: 3600 } },
  steps: [{ id: "do", title, use: `${ACTION}@1`, with: { task, ...(app ? { app } : {}), ...(given.length ? { values: Object.fromEntries(given.map(v => [v.name, `$inputs.${v.name}`])) } : {}), ...(file ? { file: `$inputs.${file.name}` } : {}) } }],
  result: { summary: "$steps.do.output.summary", ...(brings ? { [free(brings)]: "$steps.do.output.value" } : {}), ...(file ? { file: "$steps.do.output.file" } : {}) } };
}
/** The name it has there now. */
export async function keepTask(ctx: PluginContext, goal: string, app?: string, read?: string): Promise<{ name: string }> {
  const base = nameFor(goal), named = await ctx.call<Named & { none?: true }>("pkm.workflows", "automations.values", { words: goal }, { deadlineMs: 20_000 }).then(r => r.none ? null : r, () => null);
  for (let n = 1; n < 20; n++) {
    const name = n === 1 ? base : `${base}_${n}`, automation = recipeOf(goal, app, name, named, read);
    try {
      const r = await ctx.call<{ name: string; draft: boolean; problems?: Array<{ text?: string }> }>("pkm.workflows", "automations.save", { automation, expected_digest: null }, { deadlineMs: 20_000 });
      if (r.draft) throw new Error(r.problems?.map(p => p.text).filter(Boolean).join(" ") || "Automation did not take it");
      return { name: r.name };
    } catch (error) { if ((error as { code?: string }).code !== "conflict" && !/changed in between|belongs to the plugin/.test((error as Error).message)) throw error; }
  }
  throw new Error("there are too many with this name");
}
