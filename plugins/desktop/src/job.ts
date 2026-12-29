/**
 * A job: the same task for a list of items (43 files to upload), one after the other, with one permission, one progress, and
 * one Pause and Stop. The model gets one item at a time and starts afresh for each, so the last one costs what the first did;
 * how it went for the one before is told in a few lines.
 *
 * An item is tried once. What may have been done is never done again: it is `check`, and the user looks.
 *
 * With `item` an agent starts the tasks itself, one for each item: each is asked, and the progress is shown all the same.
 */
import { badPattern, today, type Saved, type Saving } from "./files.js";
import { clean } from "./request.js";
import { readSteps, rowKey, type Step, type Values } from "./routine.js";
import { fill, words, type Lang } from "./text.js";

export type ItemState = "open" | "working" | "done" | "check" | "failed";
export interface Item {
  name: string; state: ItemState; note?: string;
  /** Of a table: the columns of this row. */
  values?: Values;
  /** Its submit is being pressed: written down before it is, so that it is never pressed again when PKM ends in between. */
  sending?: boolean;
  /** Nobody answered about it: it comes again after the others. */
  later?: boolean;
  /** It was done in an earlier run of this job. */
  earlier?: boolean;
  /** The number or code the page gave it. */
  got?: string;
  /** Its value is another one than expected, and what the user said about it on the screen. */
  differs?: { what: string; is: string; wanted: string };
  said?: { choice: "right" | "leave"; is: string };
  /** Values that differ and that the user accepted before. */
  right?: Array<{ what: string; is: string }>;
  /** Its submit was pressed. */
  pressed?: boolean;
  /** The file of this row, complete at its place; and the name that is being saved now. */
  file?: Saved;
  /** Under one of these names, none of which was there before, the file is being saved now; after a restart `had`: they may be there. */
  saving?: string[];
  had?: string[];
  /** The job (doer.ts) has heard what came of it. */
  heard?: boolean;
  /** How often a model was asked for it: 0 once the way is known. */
  calls?: number;
  /** What was submitted, as it was read back from the page just before. */
  sent?: Array<{ label: string; value: string }>;
}
export interface Job {
  title: string; items: Item[];
  /** Only this one now, by its place. */
  only?: number;
  /** One round of a job of PKM's Jobs (doer.ts), which has the table, counts and asks: here are only the rows of this round. */
  round?: "do" | "look";
  /** The page a row begins at, when it is not the same for all: with `{column}`. */
  start?: string;
  /** Whether the tool's own list has every row, once (verify.ts). `none`: there is no list to look in. */
  checked?: { how: "none" } | { how: "list"; n: number; missing: string[]; twice: string[] } | { how: "files"; n: number; missing: string[] };
  /** It saves a file for each row, and changes nothing in the tool (files.ts). */
  save?: Saving;
  /** The same steps for each row, done without a model (rows.ts). */
  steps?: Step[];
  /** A table without steps: the model does the first row, and that is repeated (lesson.ts). `right`: what must be so before a submit. */
  learn?: boolean; right?: string;
  /** The name under which the way of doing it is kept. */
  way?: string;
  /** What the page's own number is called: a column of the result. */
  result?: string;
}

const MOST = 200;
/** After so many that failed one after the other something is wrong with all of them. */
export const IN_A_ROW = 3;

/** `{title, rows, steps}`: a table. `earlier`: what came of rows with the same values in runs before. */
export function readTable(value: unknown, earlier: Record<string, ItemState> = {}): Job {
  const v = value as { title?: unknown; rows?: unknown; steps?: unknown; right?: unknown; way?: unknown; save?: unknown }, title = clean(v.title, 80);
  if (!title) throw new Error("job.title is required: what the user calls this job");
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > MOST) throw new Error(`job.rows: 1 to ${MOST} rows`);
  const columns = Object.keys((v.rows[0] ?? {}) as object).filter(k => k !== "name");
  const items = v.rows.map((raw, i): Item => {
    const row = Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).map(([k, x]) => [k, typeof x === "string" || typeof x === "number" ? String(x).slice(0, 500) : ""])), name = clean(row.name, 160);
    if (!name) throw new Error(`job.rows[${i}]: name is required`);
    const odd = columns.find(c => !row[c]) ?? Object.keys(row).find(k => k !== "name" && !columns.includes(k));
    if (odd) throw new Error(`job.rows[${i}]: every row needs the same columns with a value (${odd})`);
    const values = { ...row, name }, was = earlier[rowKey(values)];
    return { name, values, ...(was === "done" || was === "check" ? { state: was, earlier: true } : { state: "open" }) };
  });
  if (new Set(items.map(i => i.name)).size !== items.length || new Set(items.map(i => rowKey(i.values!))).size !== items.length) throw new Error("job.rows: each name once");
  const steps = v.steps === undefined ? undefined : readSteps(v.steps, columns), loads = steps?.some(s => s.do === "download"), asked = (v.save && typeof v.save === "object" ? v.save : {}) as { folder?: unknown; names?: unknown };
  if (steps?.some(s => s.do === "submit") && (loads || v.save)) throw new Error("job: a job that saves files changes nothing in the tool, so it has no submit");
  if (steps && v.save && !loads) throw new Error("job.save: one of the steps has to be download");
  // Loaded anew for each row, a file that comes too late for one row cannot be taken for the next one's.
  if (steps && loads && steps[0].do !== "open") throw new Error("job.steps: in a job that saves files each row begins with open");
  const names = clean(asked.names, 150);
  if (names && badPattern(names, ["name", ...columns])) throw new Error(`job.save.names: a file name with columns as {column} and {date}; there are ${["name", ...columns].join(", ")}`);
  const save = v.save || loads ? { save: { date: today(), asked: { ...(clean(asked.folder, 300) ? { folder: clean(asked.folder, 300) } : {}), ...(names ? { names } : {}) } } } : {};
  if (steps) return { title, items, steps, ...save };
  const right = clean(v.right, 1000), way = clean(v.way, 80) || title;
  return { title, items, learn: true, way, ...save, ...(right ? { right } : {}) };
}

/** `{title, items, item?}` of a call. `before`: the same job of the same asker, with what is done already. */
export function readJob(value: unknown, before?: Job): Job | undefined {
  if (value === undefined || value === null) return undefined;
  const v = value as { title?: unknown; items?: unknown; item?: unknown }, title = clean(v.title, 80);
  if (!title) throw new Error("job.title is required: what the user calls this job");
  const names = (Array.isArray(v.items) ? v.items : before?.items.map(i => i.name) ?? []).map(i => clean(i, 160)).filter(Boolean);
  if (names.length < 1 || names.length > MOST) throw new Error(`job.items: 1 to ${MOST} names`);
  if (new Set(names).size !== names.length) throw new Error("job.items: each name once");
  const kept = new Map(v.item === undefined ? [] : before?.items.map(i => [i.name, i]));
  const items = names.map(name => ({ ...(kept.get(name) ?? { name, state: "open" as const }) }));
  if (v.item === undefined) return { title, items };
  const only = names.indexOf(clean(v.item, 160));
  if (only < 0) throw new Error("job.item is not one of job.items");
  return { title, items, only };
}

const count = (job: Job, ...states: ItemState[]) => job.items.filter(i => states.includes(i.state)).length;

/** "5 of 43, 2 to check". */
export function progress(job: Job, lang: Lang): string {
  if (job.round === "look") return words(lang).web.listLook;
  const w = words(lang).job, check = count(job, "check"), failed = count(job, "failed");
  const line = [fill(w.of, { done: count(job, "done", "check", "failed"), all: job.items.length }), ...(check ? [fill(w.check, { n: check })] : []), ...(failed ? [fill(w.failed, { n: failed })] : [])].join(w.comma);
  return job.round ? fill(words(lang).web.round, { progress: line }) : line;
}

/** What came of it, with the names of those somebody has to look at. */
function verified(job: Job, w: ReturnType<typeof words>["job"], lang: Lang): string[] {
  const c = job.checked;
  if (!c) return [];
  if (c.how === "none") return [w.notVerified];
  if (c.how === "files") return [fill(words(lang).save.all, { n: c.n, folder: job.save!.folder ?? "" }), ...(c.missing.length ? [fill(words(lang).save.lost, { names: c.missing.join("; ") })] : [])];
  return [...(c.missing.length ? [fill(w.notListed, { names: c.missing.join("; ") })] : []), ...(c.twice.length ? [fill(w.listedTwice, { names: c.twice.join("; ") })] : []), ...(c.missing.length || c.twice.length ? [] : [fill(w.allListed, { n: c.n })])];
}
export function outcome(job: Job, lang: Lang): string {
  const w = words(lang).job, names = (s: ItemState) => job.items.filter(i => i.state === s).map(i => `${i.name}${i.note ? ` (${i.note})` : ""}`).join("; ");
  return [fill(w.done, { done: count(job, "done"), all: job.items.length }), ...(count(job, "check") ? [fill(w.toCheck, { names: names("check") })] : []), ...(count(job, "failed") ? [fill(w.notDone, { names: names("failed") })] : []),
    ...(count(job, "open", "working") ? [fill(w.left, { n: count(job, "open", "working") })] : []), ...verified(job, w, lang)].join(lang === "en" ? " " : "");
}

/** The goal for one item; without `{item}` in it the item is named after it. */
export const forItem = (goal: string, name: string) => goal.includes("{item}") ? goal.replaceAll("{item}", name) : `${goal}\nItem: ${name}`;

/** The goal and all items, as the user sees them before the click. */
export function whole(goal: string, job: Job, lang: Lang): string {
  const w = words(lang).job;
  let names = "", n = 0;
  for (const i of job.items) { if (names.length + i.name.length > 3000) break; names += `${n++ ? " · " : ""}${i.name}`; }
  return `${goal.replaceAll("{item}", w.each)} — ${fill(w.items, { n: job.items.length })} ${names}${n < job.items.length ? ` ${fill(w.more, { n: job.items.length - n })}` : ""}`;
}
