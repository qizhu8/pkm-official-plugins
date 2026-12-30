/**
 * What a recording of the user's own steps is, and what is worked out from it: which words change from time to time, which part
 * of an address is an id, and which sentence belongs to which step. Pure: no browser, no files.
 *
 * All times are milliseconds since 1970 on this computer's clock (`clock: "epoch-ms"`), those of the page's events too.
 */
import type { Around } from "./jobpage.js";

/** A frame of the page, as its parent knows it. The top page has none. */
export interface FrameName { name?: string; id?: string; title?: string; host?: string; path?: string; at: number }
/** An element by all the names it has. Which of them still fit decides later, not one alone. */
export interface Target {
  role: string; name: string; tag: string;
  testid?: string; field?: string; placeholder?: string; near?: string;
  in?: Around[];
  /** The row it stands in: its first words, under which column, and all of them. */
  row?: { key: string; column?: string; text: string };
  /** The list it stands in can be scrolled: how far it was. */
  list?: { role: string; name: string; at: number };
  /** Of several that look the same, the how manyth. */
  nth?: number; of?: number;
  /** How well it fits its own names: the measure for finding it again. */
  score: number;
}
/** Something that can be seen in the page: a heading, a dialog, a selected tab, a line of text. */
export interface Mark { kind: "dialog" | "heading" | "panel" | "tab" | "alert" | "menu" | "text"; name: string }

/** One call as the agent's tools have it (`act`, `navigate`, `tab`, `upload`), with `target` where they have a ref. */
export type Do =
  | { tool: "act"; action: { type: "click" | "double_click" | "right_click"; button?: "middle"; modifiers?: string[] } }
  | { tool: "act"; action: { type: "type"; text?: string; /** Never what it was: the user enters it himself. */ secret?: true; /** Into an editor: typed where it stands. */ editor?: true; clear?: false } }
  | { tool: "act"; action: { type: "choose"; option: string } }
  | { tool: "act"; action: { type: "keypress"; keys: string[] } }
  | { tool: "navigate"; url?: string; action?: "back" | "forward" | "reload" }
  | { tool: "tab"; action: "new" | "close" }
  | { tool: "upload"; files: string[] };

export interface Step {
  id: string; from: number; to: number; tab: string; frame?: FrameName[]; do: Do; target?: Target;
  /** The state it leads to: a box that is on already, or a part that is open, is not pressed again. */
  makes?: { checked?: boolean; open?: boolean };
  /** It submits, sends, buys or deletes: asked before, each time. */
  risk?: string;
  /** The tab this step opened. */
  opens?: string;
  /** The file this step brought. */
  download?: string;
  /** What was different afterwards: the proof that it worked. */
  after?: { url?: string; title?: string; marks: Mark[]; gone?: Mark[] };
  /** `file` is in the recording's folder; `box` in parts of the picture's size. */
  picture?: { file: string; box?: [number, number, number, number] };
  noPicture?: "secret" | "none";
  /** PKM may not find it again by its names. */
  weak?: "nameless" | "several" | "drag";
}
/** A sentence said meanwhile. `step`: the one it stands nearest to, or the one the user chose (`chosen`; null: to none). */
export interface Note { id: string; from: number; to: number; text: string; step?: string; chosen?: true; /** Names of the page that were heard wrong and put right by Voice: what was heard, and where the right one stands in `text`. */ fixed?: Fixed[]; /** He wrote it, or took back what was put right: it stays so. */ own?: true }
export interface Fixed { was: string; now: string; at: number }
/** `was`: what it is called without his own name for it; `ask`: it is different each time. */
export interface Param { key: string; was?: string; ask?: boolean; example: string; from: "typed" | "chosen" | "row" | "address" | "file"; secret?: true; steps: string[] }
export type Why = "you" | "sign-in" | "code" | "payment" | "check" | "hidden";
export interface Pause { from: number; to?: number; why: Why }
export interface Recording {
  schema: "pkm.realbrowser.record/v1"; /** His own, from the first moment; whatever is made of it later is private too, until he shares that himself. */ privacy: "private"; id: string; title: string; clock: "epoch-ms"; browser: string; identity: string; identityId: string;
  size: { width: number; height: number; dpr: number }; startedAt: number; endedAt?: number; ended?: string;
  tabs: Array<{ key: string; url: string; opened: "before" | "step" | "user" }>;
  pauses: Pause[]; steps: Step[]; notes: Note[];
  /** What he said about the values, by the name each was given first: his own name for it, whether it is different each time, and what it is when not. */
  inputs?: Record<string, { name?: string; ask?: boolean; value?: string }>;
  /** It was repeated to its end with these changed (their names only). */ tried?: { at: number; changed: string[] };
  /** The Recipe that was made of it. */ recipe?: { name: string; at: number; /** Something was changed since. */ old?: true };
}
export interface Derived extends Recording { params: Param[] }

export const NEAR_MS = 3000;
const flat = (t: string) => t.replace(/\s+/g, " ").trim();

// ---- sentences ---------------------------------------------------------------------------------------------------------

/** The step a sentence stands nearest to: begun at most three seconds before it, or after it. */
export function stepAt(steps: Step[], at: number, near = NEAR_MS): Step | null {
  let best: Step | null = null, least = Infinity;
  for (const s of steps) { const d = at < s.from ? s.from - at : at > s.to ? at - s.to : 0; if (d <= near && d < least) { best = s; least = d; } }
  return best;
}
/**
 * The step he was at when he said this: the one he was just doing, else the next one he did while he spoke or right after; else what he said was about the one
 * before; else what he explains comes first, and the step after it.
 */
export function stepOf(steps: Step[], n: { from: number; to: number }): Step | null {
  const during = steps.find(s => s.from <= n.from && s.to > n.from), next = steps.find(s => s.from > n.from), before = steps.findLast(s => s.to <= n.from);
  if (during) return during;
  if (next && next.from <= n.to + 1500) return next;
  if (before && n.from - before.to <= NEAR_MS) return before;
  if (next && next.from - n.to <= 10_000) return next;
  return before && n.from - before.to <= 30_000 ? before : null;
}
/** Where the words stand that were put right. Only when these changes, and no others, make `text` out of what was heard. */
export function fixedIn(text: string, heard: unknown, fixed: unknown): Fixed[] {
  if (typeof heard !== "string" || !Array.isArray(fixed) || fixed.length > 20) return [];
  const out: Fixed[] = [];
  let made = "", from = 0;
  for (const { was, now } of fixed as Array<{ was?: unknown; now?: unknown }>) {
    const at = typeof was === "string" && was && typeof now === "string" && now ? heard.indexOf(was, from) : -1;
    if (at < 0) return [];
    made += heard.slice(from, at);
    out.push({ was: String(was), now: String(now), at: made.length });
    made += now; from = at + String(was).length;
  }
  return made + heard.slice(from) === text ? out : [];
}
/** Put right once more: what was marked before stands somewhere else now. */
export function fixedAgain(n: Note, text: string, fixed: unknown): boolean {
  const more = fixedIn(text, n.text, fixed);
  if (!more.length) return false;
  let longer = 0;
  const at = more.map(m => { const was = m.at - longer; longer += m.now.length - m.was.length; return was; });
  const moved = (n.fixed ?? []).filter(f => !more.some((m, i) => at[i] < f.at + f.now.length && f.at < at[i] + m.was.length)).map(f => ({ ...f, at: f.at + more.reduce((sum, m, i) => sum + (at[i] < f.at ? m.now.length - m.was.length : 0), 0) }));
  n.text = text; n.fixed = [...moved, ...more].sort((a, b) => a.at - b.at);
  return true;
}
/** Each sentence to its step; what the user chose stays. */
export function join(notes: Note[], steps: Step[]): void {
  for (const n of notes) {
    if (n.chosen) { if (n.step && !steps.some(s => s.id === n.step)) delete n.step; continue; }
    const s = stepOf(steps, n);
    if (s) n.step = s.id; else delete n.step;
  }
}

// ---- addresses ---------------------------------------------------------------------------------------------------------

const SECRET_QUERY = /^(code|state|nonce|sig|se|sp|sv|sr|session\w*|\w*token\w*|\w*secret\w*|\w*passw\w*|pwd|\w*api_?key\w*|key|auth\w*|assertion|saml\w*|id_?token|ticket|otp|login_hint)$/i;
const RANDOM = /^eyJ[\w-]+\.|^[A-Za-z0-9+/_=-]{48,}$/;
const ID = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|\d{2,}|(?=[^]*\d)[0-9a-f]{8,}|(?=[^]*\d)(?=[^]*[a-z])[\w.~-]{6,})$/i;
const decode = (t: string) => { try { return decodeURIComponent(t); } catch { return t; } };
/** Between braces what is different each time. */
export const slot = (key: string) => `{{${key}}}`;
const SLOT = /\{\{([^{}]+)\}\}/g;

/** An address without what is secret in it (for the recording itself). */
export function safeUrl(url: string): string {
  let u: URL;
  try { u = new URL(url); } catch { return ""; }
  if (!/^https?:$/.test(u.protocol)) return u.protocol === "about:" ? url : "";
  u.username = u.password = "";
  for (const [k, v] of [...u.searchParams]) if (SECRET_QUERY.test(k) || RANDOM.test(v)) u.searchParams.delete(k);
  // After # stands either a route with a query of its own, or values as after ?.
  const at = u.hash.indexOf("?"), bare = at < 0 && /^#[^/]*=/.test(u.hash), route = bare ? "#" : at < 0 ? u.hash : u.hash.slice(0, at);
  const q = new URLSearchParams(bare ? u.hash.slice(1) : at < 0 ? "" : u.hash.slice(at + 1));
  for (const [k, v] of [...q]) if (SECRET_QUERY.test(k) || RANDOM.test(v)) q.delete(k);
  const rest = q.toString(), kept = route.slice(1).split("/").some(p => RANDOM.test(p)) ? "" : route;
  if (bare || at >= 0 || !kept) u.hash = kept && rest ? kept + (bare ? "" : "?") + rest : bare ? "" : kept;
  return u.href;
}
/** Every part of an address, each told apart: `name` is what stands before it. */
function parts(url: string, each: (value: string, name: string) => string): string {
  const u = /^(https?:\/\/[^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(url);
  if (!u) return url;
  const path = (t: string, before = "") => t.split("/").map((p, i, all) => p ? each(decode(p), decode(all[i - 1] || before)) : p).join("/");
  const query = (t: string) => t.split("&").map(x => { const i = x.indexOf("="); return i < 0 ? x : `${x.slice(0, i)}=${path(decode(x.slice(i + 1)), decode(x.slice(0, i)))}`; }).join("&");
  const hash = (t: string) => { const [route, q] = t.split("?"); return path(route) + (q ? `?${query(q)}` : ""); };
  return u[1] + path(u[2]) + (u[3] ? `?${query(u[3].slice(1))}` : "") + (u[4] ? `#${hash(u[4].slice(1))}` : "");
}
/** Whether this address is the one meant; what is different each time may be anything. */
export function sameUrl(pattern: string, url: string): boolean {
  const cut = (t: string) => t.replace(/\/+(?=$|[?#])/g, ""), [a, b] = [cut(pattern).split(/[?#]/), cut(parts(safeUrl(url), v => v)).split(/[?#]/)];
  const one = (p: string) => new RegExp(`^${p.split(SLOT).map((x, i) => i % 2 ? "[^/?#]+" : x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("")}$`, "i");
  // What follows ? and # changes for many reasons; a route in # counts.
  const route = (t: string[]) => t.slice(1).find(x => x.startsWith("/")) ?? "";
  return one(a[0]).test(b[0]) && (!route(a) || one(route(a)).test(route(b)));
}

// ---- what is asked first ----------------------------------------------------------------------------------------------

const ENDS: Array<[RegExp, string]> = [[/^(delete|remove|erase|terminate|purge|destroy|revoke|reset|overwrite)\b|删除|移除|清除|清空|终止|重置|覆盖/i, "delete"], [/^(send|publish|share|reply)\b|发送|发布|分享/i, "send"],
  [/^(buy|pay|purchase|order now|place order|checkout|check out|subscribe)\b|付款|支付|购买|下单|订阅/i, "purchase"], [/^((review \+ )?create|save( changes)?|update|restart|stop|cancel (job|run|subscription))$|^(submit|deploy|confirm|apply)\b|^(创建|保存|更新|重启|停止)$|提交|确认|部署/i, "submit"]];
/** What a button or an entry does by its words alone, in a form or not: to repeat it without a look takes his yes each time. */
export function endsAs(name: string, role = "button"): string | null { return /^(tab|treeitem|heading|textbox|searchbox)$/.test(role) ? null : ENDS.find(([re]) => re.test(name.trim()))?.[1] ?? null; }

// ---- what changes ------------------------------------------------------------------------------------------------------

const TOKEN = "[\\p{L}\\p{N}_-]";
const whole = (t: string) => new RegExp(`(?<!${TOKEN})${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!${TOKEN})`, "gu");
/** Words that stay the same whatever the values: what a button or a tab is called. */
const FIXED = /^(button|tab|menuitem|menuitemcheckbox|menuitemradio|checkbox|radio|switch|textbox|searchbox|combobox|heading)$/;

/** The recording with what changes named, and taken out of names, addresses and proofs: `{{Job name}}`. */
export function derive(raw: Recording): Derived {
  const r = structuredClone(raw) as Derived, params: Param[] = [];
  const add = (label: string, example: string, from: Param["from"], step: string, secret?: true): string => {
    const old = !secret && params.find(p => p.example === example && !p.secret);
    if (old) { if (!old.steps.includes(step)) old.steps.push(step); return old.key; }
    const name = flat(label).replace(/[{}*]/g, "").replace(/\s*[:：]$/, "").slice(0, 60) || "Text";
    let key = name;
    for (let n = 2; params.some(p => p.key === key); n++) key = `${name} ${n}`;
    params.push({ key, example, from, steps: [step], ...(secret ? { secret } : {}) });
    return key;
  };
  for (const s of r.steps) {
    const t = s.target, a = s.do.tool === "act" ? s.do.action : null, label = t ? t.name || t.near || t.placeholder || t.field || "" : "";
    if (a?.type === "type") { if (a.secret) add(label || "Password", "", "typed", s.id, true); else if (a.text) add(label, a.text, "typed", s.id); }
    else if (a?.type === "choose") add(label, a.option, "chosen", s.id);
    else if (s.do.tool === "upload") s.do.files.forEach(f => add(label || "File", f, "file", s.id));
    else if (a && t?.row?.key) { if (!params.some(p => p.from === "typed" && p.example === t.row!.key)) add(t.row.column || t.list?.name || "Row", t.row.key, "row", s.id); }
    else if (a && t?.name && t.role === "option") add(t.list?.name || t.in?.find(x => x.name)?.name || "Choice", t.name, "chosen", s.id);
  }
  const ids = (url: string, step: string) => parts(url, (v, name) => {
    const known = params.find(p => p.example === v && !p.secret);
    if (known) { if (!known.steps.includes(step)) known.steps.push(step); return slot(known.key); }
    return ID.test(v) ? slot(add(/^[\p{L}][\p{L} _.-]{0,30}$/u.test(name) ? name : "Id", v, "address", step)) : v;
  });
  for (const t of r.tabs) t.url = ids(t.url, r.steps[0]?.id ?? "");
  for (const s of r.steps) { if (s.do.tool === "navigate" && s.do.url) s.do.url = ids(s.do.url, s.id); if (s.after?.url) s.after.url = ids(s.after.url, s.id); }
  const known = params.filter(p => !p.secret && p.example.trim().length > 1).sort((a, b) => b.example.length - a.example.length);
  const put = (text: string, step: string, fixed = false): string => {
    let out = text;
    for (const p of known) {
      if (out === p.example && !fixed) { out = slot(p.key); if (!p.steps.includes(step)) p.steps.push(step); return out; }
      if (p.example.length < 3 || fixed && !(p.example.length > 4 && /\d/.test(p.example))) continue;
      // Not inside of what was put there already.
      out = out.split(/(\{\{[^{}]*\}\})/).map((x, i) => i % 2 ? x : x.replace(whole(p.example), () => { if (!p.steps.includes(step)) p.steps.push(step); return slot(p.key); })).join("");
    }
    return out;
  };
  for (const s of r.steps) {
    const a = s.do.tool === "act" ? s.do.action : null, t = s.target;
    if (a?.type === "type" && a.text) a.text = slot(params.find(p => p.example === a.text && !p.secret)!.key);
    if (a?.type === "choose") a.option = slot(params.find(p => p.example === a.option && !p.secret)!.key);
    if (s.do.tool === "upload") s.do.files = s.do.files.map(f => slot(params.find(p => p.example === f)!.key));
    if (t) {
      t.name = put(t.name, s.id, FIXED.test(t.role));
      if (t.row) { t.row.key = put(t.row.key, s.id); t.row.text = put(t.row.text, s.id); }
      for (const x of t.in ?? []) x.name = put(x.name, s.id);
    }
    if (s.download) s.download = put(s.download, s.id);
    if (s.after) { if (s.after.title) s.after.title = put(s.after.title, s.id); for (const m of [...s.after.marks, ...s.after.gone ?? []]) m.name = put(m.name, s.id); }
  }
  for (const s of r.steps) {
    const a = s.do.tool === "act" ? s.do.action : null, name = a?.type === "choose" ? fill(a.option, params, {}) : a?.type === "click" || a?.type === "double_click" ? s.target?.name && fill(s.target.name, params, {}) : null, risk = name && endsAs(name, a?.type === "choose" ? "option" : s.target?.role);
    if (risk) s.risk ??= risk;
  }
  r.params = params;
  return named(r);
}
/** His own words for the values, everywhere they stand. */
function named(r: Derived): Derived {
  const taken = new Set<string>(), to = new Map<string, string>();
  for (const p of r.params) {
    const mine = r.inputs?.[p.key], base = flat(mine?.name ?? "").replace(/[{}*]/g, "").slice(0, 60) || p.key;
    let key = base;
    for (let n = 2; taken.has(key) || key !== p.key && r.params.some(x => x !== p && x.key === key); n++) key = `${base} ${n}`;
    taken.add(key); to.set(p.key, key);
    Object.assign(p, { was: p.key, key, ask: !p.secret && (mine?.ask ?? p.from !== "address"), ...(mine?.value !== undefined && !p.secret ? { example: mine.value } : {}) });
  }
  if ([...to].every(([a, b]) => a === b)) return r;
  const walk = <T>(v: T): T => typeof v === "string" ? v.replace(SLOT, (all, k: string) => to.has(k) ? slot(to.get(k)!) : all) as T : Array.isArray(v) ? v.map(walk) as T : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) as T : v;
  r.steps = walk(r.steps); r.tabs = walk(r.tabs);
  return r;
}

/** What is changed each time, filled in: the user's values, else what it was when it was recorded. Null: this one has none. */
export function fill(text: string, params: Param[], values: Record<string, string>): string | null {
  let missing = false;
  const out = text.replace(SLOT, (_, key: string) => { const p = params.find(x => x.key === key), v = values[key] ?? (p?.secret ? undefined : p?.example); if (v === undefined) missing = true; return v ?? ""; });
  return missing ? null : out;
}
/** Every text of a step with its values in. An id of an address nobody named stays open: it follows from the others. */
export function filled<T>(what: T, params: Param[], values: Record<string, string>, open: (key: string) => boolean = () => false): T {
  if (typeof what === "string") return what.replace(SLOT, (all, key: string) => { const p = params.find(x => x.key === key); return open(key) ? all : values[key] ?? p?.example ?? all; }) as T;
  if (Array.isArray(what)) return what.map(x => filled(x, params, values, open)) as T;
  if (what && typeof what === "object") return Object.fromEntries(Object.entries(what).map(([k, v]) => [k, filled(v, params, values, open)])) as T;
  return what;
}

// ---- the proof ---------------------------------------------------------------------------------------------------------

const RANK: Mark["kind"][] = ["dialog", "heading", "alert", "tab", "panel", "menu", "text"];
/** A time, a date, how long ago, a percentage: never the same twice. */
const MOVES = /\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}|\b\d+\s*(s|sec|min|h|hours?|days?|%|ms|kb|mb|gb)\b|\bago\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d/i;
/** What is there now and was not before, the best proof first. */
export function changed(before: Mark[], now: Mark[], most = 6): Mark[] {
  const had = new Set(before.map(m => `${m.kind} ${m.name}`)), out: Mark[] = [], seen = new Set<string>();
  for (const m of now) if (m.name && !had.has(`${m.kind} ${m.name}`) && !seen.has(m.name) && !MOVES.test(m.name)) { seen.add(m.name); out.push(m); }
  return out.sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind)).slice(0, most);
}
