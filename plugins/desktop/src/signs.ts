/**
 * How a thing on a page or in a window is recognised again: by several signs at once, so that one that changed does not matter.
 * And how the values of one row of a table become its columns, so that what was done for one row is done for the others.
 */
import type { Around, Element, Miss, Values } from "./routine.js";
import { FITS, flat, one, within } from "./routine.js";

export interface Signs {
  role: string; name?: string;
  /** What the page or program itself calls a field; the words beside it. */
  field?: string; near?: string; type?: string;
  in?: Around[];
  /** Its place among those of its kind in what surrounds it. */
  at?: number;
}

const HOLE = /\{([\p{L}\p{N}_ #-]{1,46})\}/gu;
export const hasHole = (t: string | undefined) => !!t && new RegExp(HOLE.source, "u").test(t);
export const put = (t: string, v: Values) => t.replace(HOLE, (all, k: string) => v[k] ?? all);

/** A page shows of a file only its name, often without the end: these are the row's values, too. */
export function withParts(values: Values): Values {
  const more = Object.entries(values).filter(([k, v]) => !k.includes("#") && /[\\/][^\\/]+\.\w{1,8}$/.test(v)).flatMap(([k, v]) => { const name = v.split(/[\\/]/).pop()!; return [[`${k}#name`, name], [`${k}#stem`, name.replace(/\.\w{1,8}$/, "")]]; });
  return { ...values, ...Object.fromEntries(more) };
}
export const plain = (column: string) => !column.includes("#");

const LEAST = 3;
/** `{column}` where a value of the row stands: the longest first, as words of their own. Short values only when they are all of it. */
export function hole(t: string, values: Values): string {
  const cells = Object.entries(values).filter(([, v]) => v.trim()), whole = cells.filter(([, v]) => flat(v) === flat(t));
  if (whole.length) return `{${whole[0][0]}}`;
  // As it is written in the table; only when nothing is, with other capitals: "north" is not the depot North.
  const as = (exact: boolean) => replaced(t, cells, exact), exactly = as(true);
  return exactly !== t ? exactly : as(false);
}
function replaced(t: string, cells: Array<[string, string]>, exact: boolean): string {
  let out = t;
  for (const [k, v] of cells.filter(([, v]) => v.trim().length >= LEAST).sort(([, a], [, b]) => b.length - a.length)) {
    if (!within(out, v)) continue;
    // Outside of what is a column already.
    out = out.split(/(\{[^{}]*\})/).map(part => {
      if (part.startsWith("{") || !within(part, v)) return part;
      const at = exact ? part.indexOf(v.trim()) : part.toLowerCase().indexOf(v.trim().toLowerCase());
      return at < 0 ? part : `${part.slice(0, at)}{${k}}${part.slice(at + v.trim().length)}`;
    }).join("");
  }
  return out;
}
/** The columns whose value is exactly this, or stands in it. */
export const columnsIn = (t: string, values: Values): string[] => { const h = hole(t, values); return Object.entries(values).filter(([k]) => plain(k)).filter(([k, v]) => h.includes(`{${k}}`) || flat(v) === flat(t)).map(([k]) => k); };

/** The signs of an element of this row, for any row. */
export function signsOf(e: Element, values: Values): Signs {
  const around = (e.in ?? []).filter(a => a.name || a.role === "dialog").map((a): Around => {
    const t = hole(a.name, values);
    // Of a table's row only what the table of the job knows is the same in kind for the others.
    return { role: a.role, name: a.role === "row" && hasHole(t) ? [...t.matchAll(HOLE)].map(m => m[0]).join(" ") : t };
  });
  return { role: e.role, ...(e.name ? { name: hole(e.name, values) } : {}), ...(e.field ? { field: e.field } : {}), ...(e.near ? { near: e.near } : {}), ...(e.type ? { type: e.type } : {}), ...(around.length ? { in: around } : {}), ...(e.at !== undefined ? { at: e.at } : {}) };
}

const kin = (a: string, b: string) => a === b || [["button", "link", "menuitem", "option", "listitem", "treeitem", "tab", "clickable", "radio"], ["textbox", "searchbox", "spinbutton", "combobox"], ["checkbox", "switch", "menuitemcheckbox"], ["combobox", "listbox"]].some(g => g.includes(a) && g.includes(b));
const parts = (t: string) => [...t.matchAll(HOLE)].map(m => m[0]);

/** How well an element fits, from 0 to 1; null: it is another one. `exact`: it presses something, so its words must be the same. */
function fit(e: Element, s: Signs, values: Values, exact: boolean): number | null {
  if (!kin(e.role, s.role)) return null;
  let got = e.role === s.role ? 2 : 0, most = 2;
  const sign = (weight: number, is: boolean | null, minus = weight / 2) => { most += weight; if (is) got += weight; else if (is === false) got -= minus; };
  if (s.name !== undefined || e.name) {
    const name = put(s.name ?? "", values), same = flat(e.name) === flat(name);
    if (exact && !same) return null;
    sign(5, same ? true : !!name && !!e.name && (within(e.name, name) || within(name, e.name)) ? null : false);
  }
  if (s.field || e.field) sign(4, s.field && e.field ? s.field === e.field : null);
  if (s.near || e.near) sign(3, s.near && e.near ? flat(s.near) === flat(e.near) : null);
  if (s.type) sign(1, s.type === e.type);
  for (const a of s.in ?? []) {
    const here = e.in ?? [];
    // The row of a table is told by the job's own table: another one is never meant.
    if (hasHole(a.name) && a.role === "row") { if (!parts(a.name).every(p => here.some(x => within(x.name, put(p, values))))) return null; got += 3; most += 3; continue; }
    sign(2, here.some(x => x.role === a.role && flat(x.name) === flat(put(a.name, values))));
  }
  if (s.at !== undefined && e.at !== undefined) sign(1, s.at === e.at, 0);
  return got / most;
}

const ENOUGH = 0.6, CLEARLY = 0.12;
/** The one element these signs mean: it has to fit well, and clearly better than any other. */
export function find(elements: Element[], signs: Signs, values: Values, doing: keyof typeof FITS | "submit" | "download" | "expect"): Element | Miss {
  const fits = doing === "expect" ? undefined : FITS[doing === "submit" || doing === "download" ? "click" : doing], press = doing === "click" || doing === "submit" || doing === "download";
  const all = elements.filter(e => !fits || fits(e)).flatMap(e => { const n = fit(e, signs, values, press); return n !== null && n >= ENOUGH ? [{ e, n }] : []; }).sort((a, b) => b.n - a.n);
  if (!all.length) return { why: "none" };
  const near = all.filter(x => all[0].n - x.n < CLEARLY);
  if (near.length > 1) {
    const left = one(near.map(x => x.e), elements);
    if (left.length !== 1) return { why: "several", n: left.length };
    return left[0].disabled ? { why: "disabled" } : left[0];
  }
  return all[0].e.disabled ? { why: "disabled" } : all[0].e;
}

/** What a page says when it worked, for any row: `{column}` for the row's values, `*` for numbers and codes of its own. */
export const proofOf = (line: string, values: Values): string => hole(line, values).split(/(\{[^{}]*\})/).map(p => p.startsWith("{") ? p : p.replace(/[\p{L}\p{N}_-]*\d[\p{L}\p{N}_-]*/gu, m => m.length >= 2 ? "*" : m)).join("");
/** Every place in the text where it says so: the words, and what stands at the first `*`. */
export interface Found { line: string; got?: string; /** The whole line of the page it stands in. */ around: string }
export function proofs(text: string, pattern: string, values: Values): Found[] {
  const quote = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), p = flat(put(pattern, values));
  if (!p) return [];
  const re = new RegExp(p.split("*").map(t => quote(t).replaceAll(" ", "[ \\n]")).join("([\\p{L}\\p{N}_-]+)"), "giu"), all = text.replace(/[\s\u200b\u00a0]+/g, s => s.includes("\n") ? "\n" : " ");
  return [...all.matchAll(re)].map(m => {
    const end = all.indexOf("\n", m.index + m[0].length);
    return { line: m[0].replaceAll("\n", " ").trim(), ...(m[1] ? { got: m[1] } : {}), around: all.slice(all.lastIndexOf("\n", m.index) + 1, end < 0 ? undefined : end).replaceAll("\n", " ") };
  });
}
/** The first that was not there before. */
export function fresh(now: Found[], before: Array<{ line: string }>): Found | null {
  const left = before.map(b => flat(b.line));
  for (const x of now) { const i = left.indexOf(flat(x.line)); if (i < 0) return x; left.splice(i, 1); }
  return null;
}
