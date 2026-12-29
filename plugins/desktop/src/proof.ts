/**
 * When a submit counts as done: the page says so for THIS row, after the click, in words that were not there before it. That is a value
 * of the row that no other row has, or a number of its own that no other row got; general words ("Saved") only on a page that was
 * loaded anew for the row. Neither the click going through nor what a model says is enough: then the row is "to check".
 */
import type { Item } from "./job.js";
import type { Values } from "./routine.js";
import { fresh, proofs } from "./signs.js";

const HOLES = /\{([\p{L}\p{N}_ -]+)(?:#\w+)?\}/gu;
/** A column of the pattern whose value is this row's alone. */
const alone = (pattern: string, row: Item, rows: Item[]) => [...pattern.matchAll(HOLES)].some(([, c]) => row.values?.[c] !== undefined && rows.every(i => i === row || i.values?.[c] !== row.values![c]));
export const general = (pattern: string) => !pattern.includes("*") && !/\{[^{}]+\}/.test(pattern);

export type Evidence = { line: string; got?: string };
/** `before`: the page's text when the button was pressed. `loaded`: the page was loaded for this row. */
export function evidence(text: string, before: string, pattern: string, values: Values, row: Item | undefined, rows: Item[], loaded: boolean): Evidence | null {
  const was = proofs(before, pattern, values), left = proofs(text, pattern, values);
  for (let found = fresh(left, was); found; found = fresh(left, was)) {
    if (loaded && !found.got || row && alone(pattern, row, rows) || found.got && !rows.some(i => i !== row && i.got === found!.got)) return found;
    left.splice(left.indexOf(found as { line: string; got?: string }), 1);
  }
  return null;
}
