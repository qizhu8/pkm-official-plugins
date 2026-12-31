/**
 * How much of a program is known: of all harmless controls a look found, how many are used by what is proven. And what comes next: the controls nobody
 * used yet, by the group or menu they stand in, so that a run goes through the whole program and not through the eight things a model thinks of first.
 */
import { knownOf } from "./goon.js";
import type { Fn, Manual } from "./store.js";
import { mayPress } from "./trial.js";

/** As a look has them, and as they are stored. */
export interface Control { k?: string; role: string; name: string; id?: string; via?: string; group?: string }
export interface Cover { used: number; of: number; /** Names of those nobody used yet, in the order of the window. */ left: string[] }
const PRESSED = /^(button|split button|menu item|list item|tab item|check box|radio button|combo box|tree item|hyperlink|slider|spinner|app bar)$/;
const key = (c: Control) => `${c.via ?? ""}|${c.group ?? ""}|${c.name}`;

/** What can be used without harm, each once: an entry of a list and the button in it are one. No scroll bars, no title bar, nothing that only closes what is open. */
export function usable<T extends Control>(all: T[]): T[] {
  const seen = new Set<string>(), out: T[] = [];
  for (const c of all) {
    if (!PRESSED.test(c.role) || !mayPress(c.name) || /^(system|系统)$/i.test(c.name) || /dismiss|^(vertical|horizontal)(small|large)/i.test(c.id ?? "") || /^(vertical|horizontal) (small|large) (in|de)crease$/i.test(c.name)) continue;
    if (!seen.has(key(c)) && seen.add(key(c))) out.push(c);
  }
  return out;
}
const like = (a: Control, b: Control) => (a.id && b.id ? a.id === b.id : a.name === b.name && a.role === b.role) || a.name === b.name && a.group === b.group && !!a.via === !!b.via;
/** The controls these functions use. */
export function usedBy<T extends Control>(all: T[], functions: Fn[]): Set<T> {
  const signs = functions.flatMap(f => knownOf(f).elements ?? []) as Control[];
  return new Set(all.filter(c => signs.some(s => like(s, c))));
}
export function cover(all: Control[], functions: Fn[]): Cover {
  const can = usable(all), used = usedBy(can, functions.filter(f => f.state === "proven"));
  return { used: used.size, of: can.length, left: can.filter(c => !used.has(c)).map(c => c.name) };
}
export const coverOf = (m: Manual | null): Cover => cover((Array.isArray(m?.data.elements) ? m!.data.elements : []) as Control[], m?.functions ?? []);

/** The next controls to be used in functions, at most `most`: whole groups, those of the window before those behind a menu. */
export function nextOf<T extends Control>(all: T[], done: Set<string>, most = 14): T[] {
  const left = usable(all).filter(c => !done.has(c.k ?? "")), first = left.find(c => !c.via) ?? left[0];
  if (!first) return [];
  const here = left.filter(c => c.via === first.via), groups = new Map<string, T[]>();
  for (const c of here) groups.set(c.group ?? "", [...groups.get(c.group ?? "") ?? [], c]);
  const out: T[] = [];
  for (const g of groups.values()) { if (out.length && out.length + g.length > most) continue; out.push(...g.slice(0, most - out.length)); if (out.length >= most) break; }
  return out;
}

/** What waits to be tried, filled by one side while the other works: always something ahead. */
export class Line<T> {
  private readonly items: T[] = [];
  private wake: Array<() => void> = [];
  closed = false;
  get length() { return this.items.length; }
  private rouse() { const all = this.wake; this.wake = []; all.forEach(w => w()); }
  push(...items: T[]) { this.items.push(...items); this.rouse(); }
  take(): T | undefined { const t = this.items.shift(); this.rouse(); return t; }
  close() { this.closed = true; this.rouse(); }
  /** Until something changes here. */
  change(ms = 2000): Promise<void> { return new Promise(r => { const t = setTimeout(r, ms); this.wake.push(() => { clearTimeout(t); r(); }); }); }
  async below(n: number): Promise<void> { while (this.items.length >= n && !this.closed) await this.change(); }
}
