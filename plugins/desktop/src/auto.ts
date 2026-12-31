/** Whether a task is one for a program whose manual has proven functions: then they are taken by themselves, wherever the task comes from. */
import type { PluginContext } from "@pkm/sdk";
import { type Manual, manual, manuals } from "./store.js";
import { namesOf } from "./programs.js";
import { planOf } from "./split.js";
import type { TaskRecord } from "./desktop.js";

export const usable = (m: Manual | null): m is Manual => !!m && m.functions.some(f => f.state === "proven" && planOf(f));
const bare = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\.exe$/, "").trim();
/** What stands in its own window already is meant: that is looked at with eyes, not begun on a new sheet. */
const THERE = /\b(this|these|current(ly)?|existing|open(ed)?|already|selected|my) (picture|image|drawing|photo|document|file|text|note|window|tab)\b|(这|现在|当前|已有|打开的|选中的|我的)[^，。,.]{0,6}(图|画|照片|文档|文件|文字|窗口|标签)/i;
/** Names of a program, his own too, as whole words; Chinese has no spaces. */
const names = (m: Manual) => [...new Set([m.name, m.app, ...m.match, ...namesOf(m)].map(bare).filter(n => n.length > 1))];
const says = (goal: string, name: string) => /[\u3400-\u9fff]/.test(name) ? goal.includes(name) : new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(goal);

/** As Windows starts it. */
const exe = (m: Manual) => m.match.find(x => /\.exe$/i.test(x)) ?? m.app;
/** Only an ordinary task: no table, no page, no way that was asked for. */
export const ordinary = (r: TaskRecord) => r.kind === "task" && !r.job && !r.web && !r.hands && !r.ways && !THERE.test(r.goal);
/** The program that is named, in the task or as its only one; null: none, or more than one. */
export async function meant(ctx: PluginContext, r: TaskRecord): Promise<string | null> {
  if (!ordinary(r)) return null;
  const all = await manuals(ctx).catch(() => []), goal = r.goal.normalize("NFKC"), apps = r.apps?.map(bare);
  const hits = all.filter(m => names(m).some(n => says(goal, n)) || !!apps?.length && names(m).some(n => apps.includes(n)));
  return hits.length === 1 && usable(hits[0]) && (!apps?.length || names(hits[0]).some(n => apps.includes(n))) ? exe(hits[0]) : null;
}
/** One that was just opened. */
export const opened = async (ctx: PluginContext, r: TaskRecord, app: string): Promise<boolean> => ordinary(r) && usable(await manual(ctx, app).catch(() => null));
