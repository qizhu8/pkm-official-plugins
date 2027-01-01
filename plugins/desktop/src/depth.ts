/**
 * How deep a run goes into a program, and where it does not go on. Everything that asks "may this one be used, may it be opened?" asks here; the queue itself
 * (trial.ts, explore.ts) only does it. A level is one opening away from the window: 1 what the window shows, 2 what a menu shows, 3 what opens from there.
 */
import { type Control, levels, PRESSED, usedBy } from "./cover.js";
import { idOf, type Fn } from "./store.js";

/** 3 is the usual one, then 5, then all; on the wire 0 is all. */
export const DEPTHS = [3, 5, 0] as const;
export type Levels = typeof DEPTHS[number];
export const asDepth = (n: unknown): Levels => DEPTHS.find(d => d === Number(n)) ?? 3;
/** What "Go deeper" does next; null: there is nothing deeper than all. */
export const further = (n: Levels): Levels | null => n === 3 ? 5 : n === 5 ? 0 : null;
const ALL = 20;
/** So many tries in a row that brought nothing new close a branch. */
export const DRY = 10;
/** Of a list of the same so many are tried. By their numbers (8, 10, 12 …) seven are one; by their role alone only very many behind an opening (fonts, symbols): the tools, shapes and colours of a program are list items, too, and each is something of its own. */
const SAMPLE = 3, FAMILY = 7, MANY = 40;

/** A control as a run has it. `as`: one of a family of which others are tried; `out`: it leads out of the program; `opened`: what is behind it is known. */
export interface Place extends Control { k: string; /** on, off, collapsed, … */ state?: string | null; /** It says itself that it opens something. */ opens?: boolean; opened?: boolean; as?: string; out?: true; /** What it opens was seen behind this one. */ same?: string }
/** "Learn all of this": an area of the manual or one function, by its id there. */
export interface Under { area?: string; fn?: string; name: string }

/** What he meant with a branch, as controls: the ones it is made of, and everything that opens from them. */
export function rootsOf(all: Place[], under: Under, functions: Fn[]): Set<string> {
  const mine = functions.filter(f => under.fn ? f.id === under.fn : idOf(f.area) === under.area), used = usedBy(all, mine), up = new Set([...used].map(t => t.via));
  // On the way to a function other menus are opened; those are not meant.
  const roots = new Set([...used].filter(t => !up.has(t.k)).map(t => t.k));
  if (under.area) for (const t of all) if (idOf(t.group ?? "") === under.area || idOf(t.name) === under.area) roots.add(t.k);
  return roots;
}

const PLURAL = /^(list item|tree item|data item)$/;
const shape = (t: Control) => /\d/.test(t.name) ? t.name.replace(/\d+([.,]\d+)*/g, "#") : "";
/** Long lists of the same (fonts, sizes, files): the first, one in the middle and the last stand for all. Entries of a menu are never one family by their role alone. */
export function families(all: Place[]): Map<string, string> {
  const by = new Map<string, Place[]>(), out = new Map<string, string>();
  for (const t of all) { const like = t.via && PLURAL.test(t.role) ? "*" : shape(t); if (like && t.k) { const key = `${t.via ?? ""}|${t.group ?? ""}|${t.role}|${like}`; by.set(key, [...by.get(key) ?? [], t]); } }
  for (const [key, f] of by) if (f.length >= (key.endsWith("|*") ? MANY : FAMILY)) { const keep = new Set([f[0], f[Math.floor(f.length / 2)], f.at(-1)!].slice(0, SAMPLE)); for (const t of f) if (!keep.has(t)) out.set(t.k, f[0].k); }
  return out;
}

/** A window that was seen before, by what stands in it; how much of it is the same. */
export function seenBefore(now: string[], states: Iterable<Set<string>>): Set<string> | null {
  const mine = new Set(now);
  for (const s of states) { const both = [...mine].filter(x => s.has(x)).length, any = mine.size + s.size - both; if (both === any || any >= 6 && both / any >= .85) return s; }
  return null;
}

/** How long the rest takes at the pace so far; nothing is said before five are done. */
export const timeLeft = (done: number, of: number, ms: number): number | undefined => done >= 5 && of > done && ms > 0 ? Math.round(ms / done * (of - done)) : undefined;
export interface Estimate { controls: number; ms: number; nano: number }
/** What the next level costs at least, from this run: as many controls behind each opening as behind those that were opened, at the time and the price each took here. */
export function nextCosts(all: Place[], deeper: number, run: { tried: number; ms: number; nano: number }): Estimate | null {
  const kids = new Map<string, number>();
  for (const t of all) if (t.via) kids.set(t.via, (kids.get(t.via) ?? 0) + 1);
  if (!deeper || run.tried < 5 || !kids.size) return null;
  const controls = Math.max(1, Math.round(deeper * [...kids.values()].reduce((a, b) => a + b, 0) / kids.size));
  return { controls, ms: Math.round(run.ms / run.tried * controls), nano: Math.round(run.nano / run.tried * controls) };
}

const SEES = /^(view|ansicht|affichage|ver|视图|查看|显示|表示)$/i;

export class Depth {
  private readonly dry = new Map<string, number>();
  readonly closed = new Set<string>();
  private inside: Set<string> | null = null;
  private seen = -1;
  private level: (t: Place) => number = () => 0;
  /** `level`: the one it is at, for the bar. */
  at = 1;
  constructor(readonly of: Levels, private readonly all: () => Place[], private readonly view: () => boolean = () => false, /** Which are his own things, and which he does not want. */ private readonly sort: () => void = () => undefined) {}
  /** Something else is known of them now. */
  again() { this.seen = -1; }
  /** Only what is in this branch from now on. */
  only(roots: Set<string>) { this.inside = roots; }
  get levels() { return this.of || ALL; }
  private up(t: Place): Place[] { const out: Place[] = [], all = this.all(); for (let x: Place | undefined = t; x?.via && out.length < ALL; ) { x = all.find(y => y.k === x!.via); if (x) out.push(x); } return out; }
  /** After more came into sight: which stand for others. */
  look() { const all = this.all(); if (all.length === this.seen) return; this.seen = all.length; const near = levels(all); this.level = t => near(t); const as = families(all); for (const t of all) if (as.has(t.k) && !t.opened) t.as = as.get(t.k); this.sort(); }
  private branch(t: Place) { return !this.inside || this.inside.has(t.k) || this.up(t).some(x => this.inside!.has(x.k)); }
  private shut(t: Place) { return this.closed.has(t.k) || this.closed.size > 0 && this.up(t).some(x => this.closed.has(x.k)); }
  /**
   * He was told that nothing is changed in what is open in a view. What stands in a menu of a menu, or in a dialog, is a command as a rule ("Invert faces"),
   * and no name tells it: it is written down and not pressed, unless it says that it opens something. So is a command directly in a menu ("Rotate left");
   * a switch there is tried, for it goes back, and so is the View menu, which changes only how it is seen.
   */
  keeps(t: Place): boolean { if (!this.view() || !t.via || t.opens || /[^.…\s](…|\.{3})$/.test(t.name.trim())) return false; const up = this.up(t), menu = up[0]?.role === "menu item"; return up.length > 1 || !!up[0] && !menu && !up[0].opens || menu && t.role === "menu item" && !t.state && !SEES.test(up[0].name.replace(/&|\s*[(（].[)）]\s*$/g, "").trim()) && !this.all().some(x => x.via === t.k); }
  /** So many were only written down. */
  kept(): number { return this.view() ? this.all().filter(t => PRESSED.test(t.role) && this.keeps(t) && this.branch(t)).length : 0; }
  /** It may be used. */
  fits(t: Place): boolean { this.look(); return !t.as && !this.keeps(t) && this.level(t) < this.levels && this.branch(t) && !this.shut(t); }
  /** What is behind it may be looked at. The way to a branch may be opened, too. */
  opens(t: Place): boolean { this.look(); return !t.as && !t.out && this.level(t) + 1 < this.levels && !this.shut(t) && (this.branch(t) || !!this.inside && this.all().some(x => this.inside!.has(x.k) && this.up(x).includes(t))); }
  /** What a try brought. Ten in a row with nothing new, and the opening they stand behind is left; the window itself never is. */
  tried(k: string, news: boolean): string | null {
    const t = this.all().find(x => x.k === k);
    if (!t) return null;
    for (const x of this.up(t)) { const n = news ? 0 : (this.dry.get(x.k) ?? 0) + 1; this.dry.set(x.k, n); if (n >= DRY && !this.closed.has(x.k)) { this.closed.add(x.k); return x.name; } }
    return null;
  }
  /** Near enough to be asked for, tried or not. */
  near(t: Place): boolean { this.look(); return this.level(t) < this.levels && !this.keeps(t); }
  /** Openings of the last level with something behind them, looked at in passing or not at all: what "Go deeper" is for. */
  left(waiting: Place[]): number { this.look(); const all = this.all(), on = new Set(all.filter(x => !this.keeps(x)).map(x => x.via)); return this.of ? all.filter(t => this.level(t) + 1 === this.levels && !t.as && !t.out && !this.shut(t) && (on.has(t.k) || waiting.includes(t))).length : 0; }
}
