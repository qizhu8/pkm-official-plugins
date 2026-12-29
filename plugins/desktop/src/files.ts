/**
 * Files a table job saves, one for each row: their names from the user's pattern, what he can choose from before it begins, what speaks
 * against a file that arrived, and which words in a tool would change something there. Nothing here touches a disk; Real Browser writes.
 */
import type { Item, Job } from "./job.js";
import type { Values } from "./routine.js";

/** `folder` and `names` are the user's answers for this one job; `asked`: what the agent proposed. */
export interface Saving { asked: { folder?: string; names?: string }; date: string; folder?: string; names?: string; /** The planned name of each row, by its place. */ files?: string[];
 /** Files of the same job from an earlier run: to compare sizes. */ others?: Saved[] }
export interface Saved { name: string; size: number; lines?: number | null; /** What the page said of the lines. */ said?: number; digest?: string }

const HOLE = /\{([\p{L}\p{N}_ #-]{1,46})\}/gu, FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/gu;
export const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
export const extOf = (name: string) => /\.[a-z][a-z0-9]{0,9}$/i.exec(name)?.[0] ?? (/\.7z$/i.exec(name)?.[0] ?? "");
/** "a.tsv" the second time: "a (2).tsv". */
export const numbered = (name: string, n: number) => { const e = extOf(name); return `${name.slice(0, name.length - e.length)} (${n})${e}`; };
/** The user's own words are refused when they are no file name; what comes from the table is made one. */
export function badPattern(pattern: string, columns: string[]): "column" | "name" | null {
  if ([...pattern.matchAll(HOLE)].some(m => m[1] !== "date" && !columns.includes(m[1]))) return "column";
  const own = pattern.replace(HOLE, "x");
  return !own.trim() || own.search(FORBIDDEN) >= 0 || /[{}]/.test(own) || /^[. ]|[. ]$/.test(own) || own.length > 150 ? "name" : null;
}
export function nameFor(pattern: string, values: Values, date: string): string {
  const name = pattern.replace(HOLE, (_, k: string) => (k === "date" ? date : (values[k] ?? "").split(/[\\/](?=[^\\/]*$)/).pop()!).replace(FORBIDDEN, "_").replace(/\s+/g, " ").trim()), e = extOf(name);
  // Windows keeps some names for itself, and none may be too long.
  const stem = name.slice(0, name.length - e.length).slice(0, 150).replace(/^[. ]+|[. ]+$/g, "") || "_";
  return `${/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem.split(".")[0]) ? "_" : ""}${stem}${e}`;
}
/** Each row's name; two that would be the same: the second gets a number. `twice`: how many got one. */
export function plan(pattern: string, items: Item[], date: string): { files: string[]; twice: number } {
  const seen = new Set<string>();
  let twice = 0;
  const files = items.map(i => {
    const name = nameFor(pattern, i.values ?? { name: i.name }, date);
    let own = name;
    for (let n = 2; seen.has(own.toLowerCase()); n++) own = numbered(name, n);
    if (own !== name) twice++;
    seen.add(own.toLowerCase());
    return own;
  });
  return { files, twice };
}
export const columnsOf = (job: Job) => Object.keys(job.items[0]?.values ?? { name: "" });
/** Patterns to choose from: the agent's, then the column that tells the rows apart, with and without the day. */
export function patterns(job: Job, asked?: string): string[] {
  const columns = columnsOf(job), apart = columns.filter(c => new Set(job.items.map(i => i.values?.[c])).size === job.items.length && job.items.every(i => !/[\\/]/.test(i.values?.[c] ?? "")));
  // What a task is called makes the better file name, also when two are called the same: the second gets a number.
  const best = columns.find(c => c !== "name" && /name|title|task|任务|名称|标题/i.test(c) && job.items.every(i => i.values?.[c] && !/[\\/]/.test(i.values[c]))) ?? "name", ext = asked ? extOf(asked) : "";
  return [...new Set([...(asked && !badPattern(asked, columns) ? [asked] : []), `{${best}}_{date}${ext}`, `{${best}}${ext}`, ...(apart[0] && apart[0] !== best ? [`{${apart[0]}}_{date}${ext}`] : [])])].slice(0, 3);
}
/** Folders to choose from: the agent's, that of the files in the table, one of this job's own in Downloads. */
export function folders(job: Job, home: string, asked?: string): string[] {
  const win = /^[A-Za-z]:|^\\\\/.test(home), s = win ? "\\" : "/", of = job.items.flatMap(i => Object.values(i.values ?? {})).find(v => /^([A-Za-z]:[\\/]|\/).*[\\/][^\\/]+\.\w{1,8}$/.test(v)), own = job.title.replace(FORBIDDEN, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 60) || "PKM";
  return [...new Set([...(asked && wholePath(asked) ? [asked] : []), [home, "Downloads", own].join(s), ...(of ? [of.replace(/[\\/][^\\/]*$/, "")] : [])])].slice(0, 3);
}
export const wholePath = (f: string) => /^([A-Za-z]:[\\/]|\/)/.test(f) && !f.split(/[\\/]/).includes("..");

/** What would change the tool. PKM presses none of it in a job that only saves files, whatever a model says. */
export function changes(label: string): boolean {
  const t = label.replace(/\s+/g, " ").trim();
  return /^(?:mark|disable|enable|delete|remove|archive|finish|complete|approve|reject|publish|unpublish|stop|pause|reset|restart|reopen|assign|close|cancel) \S|^(?:disable|delete|remove|archive|approve|reject|publish|finish|complete)$/i.test(t)
    || /\b(?:mark|set|flag)\b.*\b(?:complete|completed|done|finished|reviewed|read|downloaded)\b|\b(?:disable|delete|remove|archive)\b.*\b(?:task|job|item|list|after|it)\b/i.test(t)
    || /标记|标为|设为已|禁用|停用|删除|移除|归档|审批|通过审核|驳回|发布|重新打开/.test(t);
}

const median = (all: number[]) => { const s = all.toSorted((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
/** Much smaller than the others: something may be missing in it. Said only when there are enough others. */
export function small(of: Item, items: Item[], more: Saved[] = []): boolean {
  const others = [...items.filter(i => i !== of && i.file).map(i => i.file!), ...more].map(f => f.size);
  return !!of.file && others.length >= 2 && of.file.size * 5 < median(others);
}
/** A header line may be counted or not. */
export const linesFit = (f: Saved) => f.said === undefined || f.lines === undefined || f.lines === null || f.lines === f.said || f.lines === f.said + 1;
export function sizeOf(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes, u = 0;
  while (n >= 1000 && u < 3) { n /= 1024; u++; }
  return `${u && n < 10 ? n.toFixed(1) : Math.round(n)} ${units[u]}`;
}
