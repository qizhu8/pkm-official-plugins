/**
 * A job: the same task for a list of items (43 files to upload), one after the other, with one permission, one progress, and
 * one Pause and Stop. The model gets one item at a time and starts afresh for each, so the last one costs what the first did;
 * how it went for the one before is told in a few lines.
 *
 * An item is tried once. What may have been done is never done again: it is `check`, and the user looks.
 *
 * With `item` an agent starts the tasks itself, one for each item: each is asked, and the progress is shown all the same.
 */
import { clean } from "./request.js";
import { fill, words, type Lang } from "./text.js";

export type ItemState = "open" | "working" | "done" | "check" | "failed";
export interface Item { name: string; state: ItemState; note?: string }
export interface Job { title: string; items: Item[]; /** Only this one now, by its place. */ only?: number }

const MOST = 200;
/** After so many that failed one after the other something is wrong with all of them. */
export const IN_A_ROW = 3;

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
  const w = words(lang).job, check = count(job, "check"), failed = count(job, "failed");
  return [fill(w.of, { done: count(job, "done", "check", "failed"), all: job.items.length }), ...(check ? [fill(w.check, { n: check })] : []), ...(failed ? [fill(w.failed, { n: failed })] : [])].join(w.comma);
}

/** What came of it, with the names of those somebody has to look at. */
export function outcome(job: Job, lang: Lang): string {
  const w = words(lang).job, names = (s: ItemState) => job.items.filter(i => i.state === s).map(i => `${i.name}${i.note ? ` (${i.note})` : ""}`).join("; ");
  return [fill(w.done, { done: count(job, "done"), all: job.items.length }), ...(count(job, "check") ? [fill(w.toCheck, { names: names("check") })] : []), ...(count(job, "failed") ? [fill(w.notDone, { names: names("failed") })] : []),
    ...(count(job, "open", "working") ? [fill(w.left, { n: count(job, "open", "working") })] : [])].join(lang === "en" ? " " : "");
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
