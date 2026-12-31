/** Whether a task is one for a program whose manual has proven functions: then they are taken by themselves, wherever the task comes from. */
import type { PluginContext } from "@pkm/sdk";
import { type Manual, manual, manuals } from "./store.js";
import { namesOf } from "./programs.js";
import { type Other, planOf } from "./split.js";
import type { TaskRecord } from "./desktop.js";

export const usable = (m: Manual | null): m is Manual => !!m && m.functions.some(f => f.state === "proven" && planOf(f));
const bare = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\.exe$/, "").trim();
/** What stands in its own window already is meant: that is looked at with eyes, not begun on a new sheet. */
const THERE = /\b(this|these|current(ly)?|existing|open(ed)?|already|selected|my) (picture|image|drawing|photo|document|file|text|note|window|tab)\b|(这|现在|当前|已有|打开的|选中的|我的)[^，。,.]{0,6}(图|画|照片|文档|文件|文字|窗口|标签)|\b(have|has|is|are|left) (now |already |currently |still )?open(ed)?\b(?! to\b)|(开着|打开着|打开了|(?<!新)打开)的|\b(offen|geöffnet\w*)(?![\p{L}])/iu;
/** He said that nothing more is to be opened: that binds, whatever a model thinks of it. */
export const NO_OTHER = /\b(do not|don['’]?t|never|without) open(ing)? (up )?(another|any(thing| other)?|a (new|second|different|fresh)|(new|more|other)\b)|(不要|别|不用|不必|勿)(再|另外?|重新|新)?(打)?开(一个)?(新的?|别的|另外?|其他|第二)|(不要|别|不用|不必)(再|另|新|重新)(打)?开/i;
/** Names of a program, his own too, as whole words; Chinese has no spaces. */
const names = (m: Manual) => [...new Set([m.name, m.app, ...m.match, ...namesOf(m)].map(bare).filter(n => n.length > 1))];
const says = (goal: string, name: string) => /[\u3400-\u9fff]/.test(name) ? goal.includes(name) : new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(goal);

/** His words ask for a drawing. */
export const DRAWS = /\b(draws?|sketch|paint|dessine[rz]?|zeichne|dibuja)\b|画|畫|描い/iu;
/** One can draw freely in it. */
export const draws = (m: Manual) => usable(m) && m.functions.some(f => f.role === "draw" && f.state === "proven" && (planOf(f)!.check as { ink?: string }).ink === "drag");
/** As Windows starts it. */
export const exe = (m: Manual) => m.match.find(x => /\.exe$/i.test(x)) ?? m.app;
/** Only an ordinary task: no table, no page, no way that was asked for. */
export const ordinary = (r: TaskRecord) => r.kind === "task" && !r.job && !r.web && !r.hands && !r.ways && !THERE.test(r.goal) && !NO_OTHER.test(r.goal);
/** The program that is named, in the task or as its only one, and the others with a manual that may do a part of it; null: none is. */
export async function meant(ctx: PluginContext, r: TaskRecord): Promise<{ app: string; others: Other[] } | null> {
  if (!ordinary(r)) return null;
  const all = await manuals(ctx).catch(() => []), goal = r.goal.normalize("NFKC"), apps = r.apps?.map(bare);
  const hits = all.filter(m => names(m).some(n => says(goal, n)) || !!apps?.length && names(m).some(n => apps.includes(n)));
  const may = (m: Manual) => usable(m) && (!apps?.length || names(m).some(n => apps.includes(n))), [main] = hits;
  // One he named that has nothing proven is looked at with eyes, and all of it with it.
  if (!main || !hits.every(may)) return null;
  return { app: exe(main), others: all.filter(m => m !== main && may(m)).slice(0, 6).map(m => ({ app: exe(m), name: m.name, about: m.about })) };
}
/** The installed program he names and of which nothing is known yet: the longest name that stands in his words. */
export function named(goal: string, all: Array<{ name: string; names?: string[]; exe: string; never?: unknown }>): { name: string; exe: string } | null {
  const text = goal.normalize("NFKC"), hits = all.filter(p => !p.never).flatMap(p => [p.name, ...p.names ?? []].map(bare).filter(n => n.length > 2 && says(text, n)).map(n => ({ p, n: n.length }))).sort((a, b) => b.n - a.n);
  return hits.length && new Set(hits.filter(h => h.n === hits[0].n).map(h => h.p.exe.toLowerCase())).size === 1 ? { name: hits[0].p.names?.[0] ?? hits[0].p.name, exe: hits[0].p.exe } : null;
}
/** One that was just opened. */
export const opened = async (ctx: PluginContext, r: TaskRecord, app: string): Promise<boolean> => ordinary(r) && usable(await manual(ctx, app).catch(() => null));
