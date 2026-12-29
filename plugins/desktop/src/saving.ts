/**
 * Before a job that saves files begins: the user says where they go and what they are called, every time, and sees the first names.
 * What an agent proposed is only the first choice. After the last row: whether all of them are still there.
 */
import os from "node:os";
import type { DesktopTask } from "./desktop.js";
import { badPattern, columnsOf, extOf, folders, patterns, plan, small, sizeOf, wholePath } from "./files.js";
import { fill, words, type Lang } from "./text.js";
import type { Web } from "./web.js";

/** Endings a tool may give a file whose name has none yet. */
const ENDINGS = [".tsv", ".csv", ".txt", ".json", ".jsonl", ".xlsx", ".xls", ".zip", ".gz", ".pdf", ".docx", ".pptx", ".xml", ".html", ".log", ".md", ".png", ".jpg"];
/** What a file with this name may be called in the end. */
export const mayBe = (name: string) => extOf(name) ? [name] : [name, ...ENDINGS.map(e => name + e)];

/** False: the job is over before it began. */
export async function askWhere(task: DesktopTask, web: Web, lang: Lang): Promise<boolean> {
  const w = words(lang).save, job = task.record.job!, save = job.save!, open = job.items.filter(i => i.state === "open"), n = open.length;
  let why = "", folder = "";
  while (!folder) {
    const said = await task.askText(fill(w.where, { n }), folders(job, os.homedir(), save.asked.folder), [...(why ? [why] : []), w.ownFolder]);
    if (said === null) return false;
    if (!wholePath(said)) { why = fill(w.badFolder, { folder: said }); continue; }
    try { await web.saveInto(said, "user:screen"); folder = said; } catch (error) {
      if (!/BAD_FOLDER/.test(`${(error as { code?: string }).code} ${(error as Error).message}`)) throw error;
      why = fill(w.badFolder, { folder: said });
    }
  }
  const all = patterns(job, save.asked.names), columns = columnsOf(job);
  let pattern = all[0], files: string[];
  for (why = "";;) {
    const p = plan(pattern, job.items, save.date), first = p.files.filter((_, i) => job.items[i].state === "open").slice(0, 3), as = fill(w.asShown, { pattern });
    files = p.files;
    const said = await task.askText(fill(w.names, { n }), [as, ...all.filter(x => x !== pattern)], [...(why ? [why] : []), ...first.map((f, i) => `${i + 1}. ${f}`), ...(n > 3 ? [fill(w.more, { n: n - 3 })] : []), ...(p.twice ? [fill(w.twice, { n: p.twice })] : []), ...(extOf(pattern) ? [] : [w.ending]), fill(w.ownNames, { columns: [...columns, "date"].map(c => `{${c}}`).join(", ") })]);
    if (said === null) return false;
    if (said === as) break;
    const bad = badPattern(said, columns);
    why = bad ? fill(bad === "column" ? w.badColumn : w.badName, { pattern: said }) : "";
    if (!bad) pattern = said;
  }
  Object.assign(save, { folder, names: pattern, files });
  const here = new Set<string>(), wanted = open.flatMap(i => mayBe(files[job.items.indexOf(i)]));
  for (let at = 0; at < wanted.length; at += 200) {
    const r = await web.files(folder, wanted.slice(at, at + 200));
    if (r.status === "ok") for (const f of r.files) if (f.exists) here.add(f.name);
  }
  const there = open.filter(i => mayBe(files[job.items.indexOf(i)]).some(f => here.has(f)));
  if (there.length) {
    const said = await task.askText(fill(w.there, { n: there.length }), [w.leaveOut, w.again], [...here].slice(0, 3));
    if (said === null) return false;
    if (said !== w.again) for (const i of there) Object.assign(i, { state: "done", earlier: true, note: w.before });
  }
  task.verify = () => stillThere(task, web, lang);
  if (job.items.some(i => i.state === "open")) return true;
  await task.end("done", "every file was there before", w.allThere);
  return false;
}

/** After the last row. */
async function stillThere(task: DesktopTask, web: Web, lang: Lang) {
  const w = words(lang).save, job = task.record.job!, mine = job.items.filter(i => i.file), missing: string[] = [];
  if (!mine.length) return;
  for (let at = 0; at < mine.length; at += 200) {
    const part = mine.slice(at, at + 200), r = await web.files(job.save!.folder!, part.map(i => i.file!.name));
    if (r.status !== "ok") throw new Error(`the folder could not be looked at: ${r.status}`);
    for (const i of part) if (r.files.find(f => f.name === i.file!.name)?.size !== i.file!.size) { missing.push(i.name); Object.assign(i, { state: "check", note: fill(w.gone, { name: i.file!.name }) }); }
  }
  job.checked = { how: "files", n: mine.length - missing.length, missing };
}

/** With every file it is clearer which one is much too small: a row that was done is one to look at then. */
export function compare(task: DesktopTask, lang: Lang, still: (key: number) => boolean) {
  const items = task.record.job!.items;
  for (const [n, i] of items.entries()) if (i.state === "done" && i.file && still(n) && small(i, items, task.record.job!.save?.others)) Object.assign(i, { state: "check", note: fill(words(lang).save.small, { size: sizeOf(i.file.size) }) });
}
