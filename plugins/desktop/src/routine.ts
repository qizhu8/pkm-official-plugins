/**
 * The same steps for each row of a table, without a model: what a step is, how its target is found in a page, and what is
 * compared. Targets are named by what the page calls them and what surrounds them ("Actions" in the row "219747"), never by
 * place. Anything that is not exactly as the steps say ends the row before the next action (rows.ts).
 */
import { general } from "./proof.js";
import { clean } from "./request.js";
import { find, put as putIn, type Signs } from "./signs.js";

/** As `pkm.realbrowser.job` `see` gives it. */
export interface Around { role: string; name: string }
export interface Element { ref: string; role: string; name: string; value?: string; checked?: boolean; disabled?: boolean; files?: string[]; type?: string; in?: Around[];
  /** The page's own name for a field; the words beside it; its place among those of its kind in what surrounds it. */
  field?: string; near?: string; at?: number;
  /** It stands inside this other one, which has the same name. */
  inside?: string }
export interface Page { url: string; title: string; elements: Element[]; text: string; truncated?: boolean }

export type Doing = "open" | "click" | "fill" | "choose" | "check" | "upload" | "press" | "expect" | "submit" | "download" | "start";
export interface Shown { label: string; name?: string; after?: string; in?: string; is?: string; signs?: Signs;
  /** What it was in the first row, when nothing says what it must be: when it is another, the user is asked. */
  was?: string;
  /** It was entered in this row: when the page does not show it any more, what was entered is said. */
  entered?: boolean }
export interface Step {
  do: Doing;
  /** What the user reads; else it is made of the rest. */
  say?: string;
  name?: string; role?: string; in?: string;
  url?: string; with?: string; option?: string; on?: boolean; file?: string; keys?: string[];
  /** expect: this text is in the page; or the element `name`, or the words `after` in its text, with `value`. `gone`: it is not. */
  text?: string; after?: string; value?: string; gone?: boolean;
  seconds?: number;
  /** download: `after` are the words before the number of lines in the page's text, or `value` is that number ({column}). */
  /** submit: what the user sees before it, read back from the page; and the text that shows that it worked. */
  shows?: Shown[]; then?: string;
  /** Of a recorded step: how its element is recognised, the newest way first; what else was in the form at the submit. */
  signs?: Signs[]; same?: Array<{ signs: Signs; label: string; value: string }>;
  /** Of a recorded step: what it is for, in the model's words, and that purpose's place in the tree (concept.ts). */
  aim?: string; node?: string;
  /** Of a recorded step: only when it is needed (a message that comes now and then). */
  maybe?: boolean;
  /** What the page asks when this is clicked (its own yes-or-no window), and the user agreed to. */
  accept?: string;
  /** expect: the page says that the row is done; `*` in `text`: a number of its own. `or`: other ways it said so. */
  proof?: boolean; or?: string[];
  /** fill: what the page itself had put there before; it is waited for, so that it does not come afterwards. */
  had?: string;
  /** In a window of a program, not in the page; start: a program, a file, or (`focus`) a window that is open. */
  at?: "screen"; app?: string; target?: string; focus?: boolean;
  /** Of a model's step on the screen: the element it named. */
  found?: Element;
  /** Of a model's step: the element's id in the list it got; and that a value which is in the table, too, is the same for all rows. */
  id?: string; fixed?: boolean;
}
export type Values = Record<string, string>;

const DOING: Doing[] = ["open", "click", "fill", "choose", "check", "upload", "press", "expect", "submit", "download"];
const MOST_STEPS = 40;
const KEYS = /^(Enter|Escape|Tab|Space|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;
const HOLE = /\{([\p{L}\p{N}_ #-]{1,46})\}/gu;

const text = (v: unknown, most: number) => typeof v === "string" && v.trim() ? v.trim().slice(0, most) : undefined;

/** The steps of a call, each checked; an error says which one is wrong and why. */
/** `one`: no table and no list, so "Saved" cannot be about the row before. */
export function readSteps(value: unknown, columns: string[], learning = false, one = false): Step[] {
  if (!Array.isArray(value) || !value.length || value.length > MOST_STEPS) throw new Error(`job.steps: 1 to ${MOST_STEPS} steps`);
  const known = new Set(["name", ...columns]);
  return value.map((raw, i) => {
    const v = raw as Record<string, unknown>, bad = (why: string) => new Error(`job.steps[${i}]: ${why}`);
    if (!DOING.includes(v?.do as Doing)) throw bad(`do must be one of ${DOING.join(", ")}`);
    const s: Step = { do: v.do as Doing };
    for (const [k, most] of [["say", 160], ["name", 200], ["role", 30], ["in", 200], ["url", 2000], ["with", 4000], ["option", 200], ["file", 400], ["text", 300], ["after", 200], ["value", 300], ["then", 300]] as const) { const t = text(v[k], most); if (t !== undefined) s[k] = t; }
    // Emptying a field is meant too.
    if (v.with === "") s.with = "";
    if (typeof v.on === "boolean") s.on = v.on;
    if (v.gone === true) s.gone = true;
    if (learning && text(v.accept, 500)) s.accept = text(v.accept, 500);
    if (learning) { const id = text(v.id, 40); if (id) s.id = id; if (v.fixed === true) s.fixed = true; }
    if (Number(v.seconds) > 0) s.seconds = Math.min(120, Number(v.seconds));
    if (["click", "fill", "choose", "check", "upload", "submit", "download"].includes(s.do) && !s.name && !s.id) throw bad(`${s.do} needs name: what the page calls it`);
    if (s.do === "open" && !/^https?:\/\//i.test(s.url ?? "")) throw bad("open needs url (https://…)");
    if (s.do === "fill" && s.with === undefined) throw bad("fill needs with");
    if (s.do === "choose" && !s.option) throw bad("choose needs option");
    if (s.do === "upload" && !s.file) throw bad("upload needs file, a whole path");
    if (s.do === "expect" && !s.text && !s.name && !s.after) throw bad("expect needs text, name or after");
    if (s.do === "expect" && s.after && s.value === undefined) throw bad("expect with after needs value");
    if (s.do === "press") {
      s.keys = (Array.isArray(v.keys) ? v.keys : []).map(String);
      if (s.keys.length !== 1 || !KEYS.test(s.keys[0])) throw bad("press needs keys with one key, e.g. [\"Enter\"]");
    }
    if (s.do === "submit" || s.do === "download") {
      if (s.do === "submit" && !s.then && !learning) throw bad("submit needs then: a text the page shows only when it worked");
      // "Saved" may be about the row before.
      if (s.do === "submit" && !learning && !one && general(s.then!) && (value[0] as { do?: string })?.do !== "open") throw bad("submit: then has to be about this row: put a {column} of it in, or * for a number of its own. General words like “Saved” count only on a page that is loaded for each row: begin the steps with open");
      s.shows = (Array.isArray(v.shows) ? v.shows : []).slice(0, 14).map((x: any) => {
        const line: Shown = { label: clean(x?.label, 60), ...(text(x?.name, 200) ? { name: text(x.name, 200) } : {}), ...(text(x?.after, 200) ? { after: text(x.after, 200) } : {}), ...(text(x?.in, 200) ? { in: text(x.in, 200) } : {}), ...(typeof x?.is === "string" ? { is: x.is.slice(0, 300) } : {}) };
        if (learning && text(x?.id, 40)) (line as Shown & { id?: string }).id = text(x.id, 40);
        if (!line.label || !line.name && !line.after && !(line as { id?: string }).id) throw bad("shows: each needs label, and name (a field) or after (the words before the value)");
        return line;
      });
    }
    for (const t of [s.name, s.in, s.url, s.with, s.option, s.file, s.text, s.after, s.value, s.then, s.say, ...(s.shows ?? []).flatMap(x => [x.name, x.after, x.in, x.is])])
      for (const m of (t ?? "").matchAll(HOLE)) if (!known.has(m[1])) throw bad(`{${m[1]}} is no column; there are ${[...known].join(", ")}`);
    return s;
  });
}

const put = putIn;
/** The step for one row. */
export function forRow(step: Step, values: Values): Step {
  const out = { ...step } as Record<string, unknown>;
  for (const k of ["say", "name", "in", "url", "with", "had", "option", "file", "text", "after", "value", "then", "app", "target", "accept"]) if (typeof out[k] === "string") out[k] = put(out[k] as string, values);
  if (step.shows) out.shows = step.shows.map(s => Object.fromEntries(Object.entries(s).map(([k, t]) => [k, typeof t === "string" && k !== "id" ? put(t, values) : t])));
  return out as unknown as Step;
}

export const flat = (t: unknown) => String(t ?? "").replace(/[\s\u200b\u00a0]+/g, " ").trim().toLowerCase();
/** `part` in `whole` as words of its own: 21974 is not in 219747. */
export function within(whole: string, part: string): boolean {
  const [a, b] = [flat(whole), flat(part)], letter = /[\p{L}\p{N}]/u;
  if (!b) return true;
  for (let i = a.indexOf(b); i >= 0; i = a.indexOf(b, i + 1)) {
    const before = a[i - 1] ?? "", after = a[i + b.length] ?? "";
    // Chinese and Japanese have no spaces between words.
    const joined = (x: string, y: string) => letter.test(x) && letter.test(y) && x.charCodeAt(0) < 0x2e80 && y.charCodeAt(0) < 0x2e80;
    if (!joined(before, b[0]) && !joined(b[b.length - 1], after)) return true;
  }
  return false;
}

const ROLES: Record<string, string> = { "menu item": "menuitem", "text field": "textbox", field: "textbox", edit: "textbox", "check box": "checkbox", "combo box": "combobox", "drop-down": "combobox", select: "combobox", tab: "tab", "file field": "file", hyperlink: "link", "radio button": "radio" };
const role = (r: string | undefined) => { const f = flat(r); return ROLES[f] ?? f; };
export const FITS: Partial<Record<Doing, (e: Element) => boolean>> = {
  fill: e => ["textbox", "searchbox", "combobox", "spinbutton"].includes(e.role) && e.type !== "file", choose: e => ["combobox", "listbox"].includes(e.role),
  check: e => ["checkbox", "switch", "radio", "menuitemcheckbox"].includes(e.role), upload: e => e.role === "file" || e.type === "file",
  click: e => !["heading", "dialog", "row", "form", "main", "navigation", "img"].includes(e.role),
};

/** A menu entry is often a link inside the entry, with the same name: one thing, not two. */
export function one(found: Element[], all: Element[]): Element[] {
  const outer = ["menuitem", "option", "listitem", "treeitem", "tab", "cell", "gridcell", "clickable"], inner = ["link", "button", "clickable"];
  return found.filter(e => {
    if (e.inside) return !found.some(o => o.ref === e.inside);
    const before = all[all.indexOf(e) - 1];
    return !(before && found.includes(before) && inner.includes(e.role) && outer.includes(before.role) && before.role !== e.role && flat(before.name) === flat(e.name));
  });
}

/** What an element is called: by itself, else by the words beside it, else by the page's own name for it. */
export const nameOf = (e: Element) => e.name || e.near || e.field || "";

export interface Miss { why: "none" | "several" | "disabled"; n?: number }
/** The one element a step means, or why there is none. The whole name before a part of it. */
export function locate(elements: Element[], want: { name: string; role?: string; in?: string }, doing: Doing = "click"): Element | Miss {
  const fits = FITS[doing === "submit" || doing === "download" ? "click" : doing];
  const all = elements.filter(e => (!fits || fits(e)) && (!want.role || e.role === role(want.role)) && (!want.in || (e.in ?? []).some(a => within(`${a.role} ${a.name}`, want.in!))));
  const name = flat(want.name), exact = all.filter(e => flat(nameOf(e)) === name), beside = exact.length ? [] : all.filter(e => flat(e.near) === name), found = exact.length ? exact : beside.length ? beside : all.filter(e => within(nameOf(e), want.name));
  const usable = one(found.filter(e => !e.disabled), elements);
  return usable.length === 1 ? usable[0] : usable.length > 1 ? { why: "several", n: usable.length } : found.length ? { why: "disabled" } : { why: "none" };
}
export const isElement = (e: Element | Miss): e is Element => "ref" in e;

/** What an element holds, as the review and the comparison read it. */
export const valueOf = (e: Element) => e.files ? e.files.join(", ") : e.checked !== undefined ? String(e.checked) : e.value ?? "";
const lastPart = (file: string) => file.split(/[\\/]/).pop() ?? file;
const number = (t: string) => /^-?[\d\s.,']+$/.test(t.trim()) ? t.replace(/[\s,']/g, "").replace(/\.0+$/, "") : null;
/** The same value, however the page writes it: 1,000 is 1000. */
export const same = (a: string, b: string) => flat(a) === flat(b) || number(a) !== null && number(a) === number(b);

/** What stands behind these words in the page's text: in the same line, or (a table) in the next one. */
export function textAfter(all: string, words: string): string | undefined {
  const lines = all.split("\n").map(l => l.replace(/\s+/g, " ").trim()), i = lines.findIndex(l => l.toLowerCase().includes(flat(words)));
  if (i < 0) return undefined;
  const rest = lines[i].slice(lines[i].toLowerCase().indexOf(flat(words)) + flat(words).length).replace(/^[\s:=–-]+/, "").trim();
  return rest || (lines.slice(i + 1).find(Boolean) ?? "");
}

/** Words with a value in them, as "Records loaded: 1000": what stands before the value, and the value. */
export function labelled(text: string): { label: string; value: string } | null {
  const m = /^(.*?\p{L}.*?)[\s:：=#(]*(-?\d[\d.,']*)/u.exec(text.trim());
  return m && m[1].trim().length >= 3 ? { label: m[1].trim(), value: m[2] } : null;
}

/** Whether a page is as the step expects it; else what is there instead, for the user. */
export function holds(step: Step, page: Page): { ok: true } | { ok: false; is?: string } {
  let is: string | undefined, ok = true;
  if (step.text) {
    ok = within(page.text, step.text);
    // The words are there with another value: that is what is different.
    const l = ok ? null : labelled(step.text), there = l && textAfter(page.text, l.label);
    if (there !== undefined && there !== null) is = /^-?\d[\d.,']*/.exec(there)?.[0] ?? (there.length > 40 ? "" : there);
  }
  if (ok && step.after) {
    is = textAfter(page.text, step.after);
    ok = is !== undefined && same(is, step.value ?? "");
  }
  if (ok && step.name) {
    const e = page.elements.filter(x => (flat(nameOf(x)) === flat(step.name) || within(nameOf(x), step.name!)) && (!step.role || x.role === role(step.role)) && (!step.in || (x.in ?? []).some(a => within(`${a.role} ${a.name}`, step.in!))));
    ok = e.length > 0 && (step.value === undefined || e.some(x => same(valueOf(x), step.value!)));
    if (e.length && !ok) is = valueOf(e[0]);
  }
  return (step.gone ? !ok : ok) ? { ok: true } : { ok: false, ...(is !== undefined ? { is } : {}) };
}

/** After an action: whether the element now holds what the step put there. Null: nothing to compare. */
export function took(step: Step, page: Page, ref: string): string | null {
  const e = page.elements.find(x => x.ref === ref), now = e ? valueOf(e) : "";
  switch (step.do) {
    case "fill": return e && !same(now, step.with ?? "") ? now : null;
    case "choose": return e && !same(now, step.option ?? "") && !within(now, step.option ?? "") ? now : null;
    case "check": return e && now !== String(step.on !== false) ? now : null;
    // Pages often replace the file field once they have the file: then only `expect` can tell.
    case "upload": return e?.files?.length && !e.files.some(f => same(f, lastPart(step.file!))) ? now : null;
    default: return null;
  }
}

export interface Line { label: string; value: string; /** Entered on an earlier page: not to be seen in this one. */ earlier?: boolean }
export interface Review { button: string; ref: string; site: string; lines: Line[]; values: Array<{ ref: string; value: string }>;
  /** Something else in the form is not as it was in the first row: a yes for the rest does not cover it. */
  other?: boolean; /** It gives a file and changes nothing: one yes is for all rows with the same options. */ saves?: boolean; /** The program, when it is no page. */ app?: string; /** What the lines must be, before a row's values are put in: a yes for the rest is for these. */ scope?: string }
/** What the user is shown before a submit, read from the page as it is now. A string: why it cannot be shown, or what differs. */
export function review(step: Step, page: Page, button: Element, say: { /** `names`: what the value is called here; a check before may have called it by another one of them. */ right?: (is: string, wanted: string, ...names: Array<string | undefined>) => boolean; planned?: (label: string, wanted: string) => string; missing: (label: string) => string; differs: (label: string, is: string, wanted: string) => string; was?: (label: string, was: string) => string }, row: Values = {}): Review | string {
  const lines: Line[] = [], values: Review["values"] = [];
  let other = false;
  if (!step.shows?.length) {
    // All fields of the same dialog or form.
    const home = button.in?.find(a => ["dialog", "form"].includes(a.role));
    for (const e of page.elements.filter(x => (x.value !== undefined || x.checked !== undefined || x.files) && x.type !== "password" && (!home || x.in?.some(a => a.role === home.role && a.name === home.name))).slice(0, 14)) {
      lines.push({ label: clean(e.name, 60) || e.role, value: clean(valueOf(e), 300) });
      values.push({ ref: e.ref, value: valueOf(e) });
    }
  }
  for (const s of step.shows ?? []) {
    let value: string | undefined;
    if (s.signs) {
      const e = find(page.elements, s.signs, row, "expect");
      if (isElement(e)) { value = valueOf(e); values.push({ ref: e.ref, value }); } else if (s.entered) value = s.is;
    } else if (s.name) {
      const found = page.elements.filter(e => (e.value !== undefined || e.checked !== undefined || e.files) && (!s.in || (e.in ?? []).some(a => within(`${a.role} ${a.name}`, s.in!)))), exact = found.filter(e => flat(nameOf(e)) === flat(s.name));
      const e = exact.length === 1 ? exact[0] : exact.length ? undefined : found.filter(x => within(nameOf(x), s.name!)).length === 1 ? found.find(x => within(nameOf(x), s.name!)) : undefined;
      if (e) { value = valueOf(e); values.push({ ref: e.ref, value }); }
    } else {
      value = textAfter(page.text, s.after!);
    }
    if (value === undefined) return say.missing(s.label);
    if (s.is !== undefined && !same(value, s.is)) {
      if (!say.right?.(value, s.is, s.label, s.after, s.name)) return say.differs(s.label, value, s.is);
      // The user said that it is right all the same: they see it once more before it is sent.
      other = true;
      lines.push({ label: say.planned?.(s.label, s.is) ?? s.label, value: clean(value, 300) });
      continue;
    }
    const changed = s.is === undefined && s.was !== undefined && !same(value, s.was);
    other ||= changed;
    lines.push({ ...(s.entered && !values.some(v => v.value === value) && s.signs && !isElement(find(page.elements, s.signs, row, "expect")) ? { earlier: true } : {}), label: changed ? say.was?.(s.label, s.was!) ?? s.label : s.label, value: clean(value, 300) });
  }
  for (const s of step.same ?? []) {
    const e = find(page.elements, s.signs, row, "expect");
    if (!isElement(e) || values.some(v => v.ref === e.ref) || same(valueOf(e), put(s.value, row))) continue;
    other = true;
    lines.push({ label: say.was?.(s.label, put(s.value, row)) ?? s.label, value: clean(valueOf(e), 300) });
    values.push({ ref: e.ref, value: valueOf(e) });
  }
  let site = page.url;
  const app = page.url.startsWith("app://") ? page.url.slice(6) : undefined;
  try { site = app ?? new URL(page.url).host; } catch { /* shown as it is */ }
  return { button: button.name, ref: button.ref, site, lines, values, ...(app ? { app } : {}), ...(other ? { other } : {}), ...(step.signs ? { scope: "" } : {}) };
}

/** Two rows in a table with the same values are the same work: what was submitted for one is not submitted again. */
export const rowKey = (values: Values) => JSON.stringify(Object.keys(values).sort().map(k => [k, values[k]]));
