/**
 * When a submit counts as done: the page says so for THIS row, after the click, in words that were not there before it. That is a value
 * of the row that no other row has, or a number of its own that no other row got; general words ("Saved") only on a page that was
 * loaded anew for the row. Never words that name another row: its answer may come late. Neither the click going through nor what a
 * model says is enough: then the row is "to check".
 */
import type { Item } from "./job.js";
import { listedIn } from "./list.js";
import type { Values } from "./routine.js";
import { fresh, proofs, type Found } from "./signs.js";

const HOLES = /\{([\p{L}\p{N}_ -]+)(?:#\w+)?\}/gu;
export const valuesOf = (i: Item): Values => i.values ?? { name: i.name };
/** This row alone has this value. */
const only = (c: string, row: Item, rows: Item[]) => valuesOf(row)[c] !== undefined && rows.every(i => i === row || valuesOf(i)[c] !== valuesOf(row)[c]);
/** A column of the pattern whose value is this row's alone. */
const alone = (pattern: string, row: Item, rows: Item[]) => [...pattern.matchAll(HOLES)].some(([, c]) => only(c, row, rows));
export const general = (pattern: string) => !pattern.includes("*") && !/\{[^{}]+\}/.test(pattern);
/** The line is about another row of the table. */
function another(line: string, row: Item, rows: Item[]): boolean {
  const says = (i: Item) => Object.keys(valuesOf(i)).some(c => /^(?=.*\p{L}).{3,}/u.test(valuesOf(i)[c]) && only(c, i, rows) && listedIn(line, valuesOf(i)[c]));
  return !says(row) && rows.some(i => i !== row && says(i));
}

export type Evidence = { line: string; got?: string };
/** `before`: the page's text as it was seen until the button was pressed. `loaded`: the page was loaded for this row. */
export function evidence(text: string, before: string[], pattern: string, values: Values, row: Item | undefined, rows: Item[], loaded: boolean): Evidence | null {
  // As often as it stood there at any time: a page that draws itself anew may be without it for a moment.
  const was: Found[] = [];
  for (const b of before) for (let left = proofs(b, pattern, values), f = fresh(left, was); f; f = fresh(left, was)) was.push(f);
  const left = proofs(text, pattern, values);
  // One before this one was pressed and nobody knows what came of it: a number may be the answer to that one.
  const late = !loaded && rows.some(i => i !== row && i.pressed && !i.earlier && i.state === "check");
  for (let f = fresh(left, was); f; f = fresh(left, was)) {
    const { line, got, around } = f, found = { line, ...(got ? { got } : {}) };
    if (!row) return found;
    if (!another(around, row, rows) && (loaded && !got || alone(pattern, row, rows) || got && !late && !rows.some(i => i !== row && i.got === got))) return found;
    left.splice(left.indexOf(f), 1);
  }
  return null;
}
