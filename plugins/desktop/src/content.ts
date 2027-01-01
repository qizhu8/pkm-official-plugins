/**
 * What belongs to the program, and what belongs to the user. His folders, files, mails, chats and songs stand in a window like its buttons, but they are no functions:
 * one of each kind is tried for all of them ("Open a folder"), and their names go into no manual and to no model.
 */
import { hideTheirs } from "./mask.js";
import type { Thing } from "./trial.js";

const PLURAL = /^(list item|tree item|data item)$/;
const CELL = /^(edit|text|image)$/;
const FILE = /\.[\p{L}\p{N}]{2,5}$|\b(19|20)\d\d[-/.]\d|\d{1,2}[:/.]\d\d/u;
export interface Kind { group: string; role: string; one: string }
/** Part of each question in which a model names functions. */
export const CONTENT = `Entries that are the user's own things and not the program's (folders, files, mails, chats, songs, people) are no functions. Name them in "content": {"k12": "folder", "k13": "mail"} (one plain word each) and give at most ONE function for each kind, whose name holds for all of them ("Open a folder") and has none of their names in it.`;
export const contentIn = (v: any): Record<string, string> => Object.fromEntries(Object.entries(v?.content && typeof v.content === "object" ? v.content : {}).flatMap(([k, one]) => /^k\d+$/.test(k) && typeof one === "string" && /^[\p{L} -]{2,24}$/u.test(one.trim()) ? [[k, one.trim().toLowerCase()]] : []));

export class Content {
  private readonly kinds: Kind[] = [];
  private readonly single = new Map<string, string>();
  private readonly first = new Map<string, string>();
  constructor(private readonly app: string) {}
  /** What an earlier run found out. */
  know(kinds: unknown) { for (const k of Array.isArray(kinds) ? kinds as Kind[] : []) if (typeof k?.group === "string" && k.role && k.one && !this.kind(k.group, k.role)) this.kinds.push({ group: k.group, role: k.role, one: k.one }); }
  get known(): Kind[] { return this.kinds; }
  private kind(group: string | undefined, role: string) { return this.kinds.find(k => k.group === (group ?? "") && k.role === role); }
  /** Without a model: a folder window holds folders; elsewhere a list most of whose names are files or dates. */
  private guess(things: Thing[]) {
    const folders = /^explorer(\.exe)?$/i.test(this.app), by = new Map<string, Thing[]>();
    for (const t of things) if (PLURAL.test(t.role) && !t.via && (t.group || folders) && !this.kind(t.group, t.role)) { const k = `${t.group}|${t.role}`; by.set(k, [...by.get(k) ?? [], t]); }
    for (const g of by.values()) if (folders || g.length > 2 && g.filter(t => FILE.test(t.name)).length * 2 >= g.length) this.kinds.push({ group: g[0].group ?? "", role: g[0].role, one: folders ? "folder" : "file" });
  }
  /** What a model said: with its whole list when that has a name, else only these. */
  add(said: Record<string, string>, things: Thing[]): boolean {
    let news = false;
    for (const [k, one] of Object.entries(said)) {
      const t = things.find(x => x.k === k);
      if (!t || t.mine) continue;
      news = true;
      if (PLURAL.test(t.role) && t.group && !t.via) this.kinds.push({ group: t.group, role: t.role, one }); else this.single.set(k, one);
    }
    return news;
  }
  /** Says it on each of them; one of a list stands for the others. The names that are new here. */
  mark(things: Thing[]): string[] {
    this.guess(things);
    const at = new Map(things.map(t => [t.k, t])), news: string[] = [];
    const one = (t: Thing): string | undefined => this.single.get(t.k) ?? (PLURAL.test(t.role) && (!t.via || at.get(t.via)?.mine) ? this.kind(t.group, t.role)?.one : undefined);
    for (const t of things) {
      // The cells of such a list (name, date, size of each file) go with it.
      const cell = CELL.test(t.role) && !t.via && !!t.group && this.kinds.find(k => k.group === t.group);
      if (cell) { t.mine = cell.one; t.as = "cell"; continue; }
      const is = one(t);
      if (!is) continue;
      if (!t.mine) { t.mine = is; if (t.name.trim()) news.push(t.name.trim()); }
      const key = `${is}|${t.role}`, first = at.get(this.first.get(key) ?? "");
      if (!first) this.first.set(key, t.k); else if (first !== t) t.as = first.k;
    }
    if (news.length) { const buttons = things.filter(t => !t.mine && t.name).map(t => t.name); for (const t of things) if (t.mine && news.includes(t.name.trim())) hideTheirs(t.name, `‹${t.mine}›`, buttons); }
    return news;
  }
}
/** A check may say "‹folder›" where the window has the name. */
export function named1<T>(check: T, one: Thing | undefined): T { return one?.mine ? JSON.parse(JSON.stringify(check).replaceAll(`‹${one.mine}›`, JSON.stringify(one.name).slice(1, -1))) as T : check; }
