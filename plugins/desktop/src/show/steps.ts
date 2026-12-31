/**
 * What the user did in a program, as steps: what the helper saw (helper core/show.rs) becomes "type the number into Number", with what was
 * different afterwards. Pure: no screen, no files. All times are milliseconds since 1970.
 *
 * A thing is named by what the program calls it and what stands around it. One without a name is named by its place beside something that
 * has one, and gets a small picture; the whole window is never kept.
 */
import type { Fixed, Note } from "./hear.js";

export interface Rect { x: number; y: number; width: number; height: number }
export interface Node { role: string; name: string; rect: Rect; enabled?: boolean; focused?: boolean; password?: boolean; value?: string; state?: string; automationId?: string; parent?: number | null; /** All of a field's text. */ text?: string; long?: boolean }
export interface Window { id: number; title: string; rect: Rect; main?: boolean; usable?: boolean; tip?: boolean }
export interface Look { event: "show.look"; n: number; at: number; done: boolean; later?: boolean; secret: boolean; windows: Window[]; field: Node | null; nodes: Node[] }
export type Told = Look
  | { event: "show.press"; at: number; to: number; button: "left" | "right" | "middle"; count: number; p: { x: number; y: number }; end?: { x: number; y: number }; left?: boolean; over?: Node | null; window: number; look: number | null; fresh: boolean; hover: Node | null; live: Node | null }
  | { event: "show.typed"; at: number; to: number; n: number | null; secret: boolean; late: boolean; field: Node | null }
  | { event: "show.key"; at: number; keys: string[]; look: number | null; focus: Node | null }
  | { event: "show.wheel"; at: number; p: { x: number; y: number } };

export type Side = "left" | "right" | "above" | "below" | "in";
export interface Thing {
  role: string; name: string;
  /** What the program itself calls it. */ id?: string;
  /** The window it is in, when that is not the main one; and the words beside a field without a name. */ window?: string; near?: string;
  /** An entry of a list: any that has this in it (`{{Search}}`). */ like?: string; /** His own name for something that has none. */ called?: string;
  /** Something to work on, not to press: a canvas, a map. With the tool that was chosen then. */ surface?: true; tool?: string;
  /** Of several that look the same, the how manyth. */ nth?: number; of?: number;
  /** Without a name: beside what it stands; and where in its window, in parts of its size. */ beside?: { name: string; side: Side; dx: number; dy: number }; place?: { x: number; y: number; w: number; h: number };
}
export type Doing =
  /** `at`: where in a thing that is more than a button (a drawing, a map), in parts of its size. */
  | { what: "click"; button?: "right" | "middle"; twice?: true; at?: { x: number; y: number } }
  | { what: "type"; text?: string; /** Put in where he was, the rest stays. */ adds?: true; /** The user enters it himself. */ secret?: true; /** PKM could not read what: so many keys. */ unread?: number }
  | { what: "choose"; option: string }
  | { what: "check"; on: boolean }
  /** `from`: what it said before; `part`: how far along it is, when it does not say anything. */
  | { what: "set"; value: string; from?: string; part?: number }
  | { what: "keys"; keys: string[] }
  | { what: "drag"; to?: Thing; by?: { x: number; y: number }; out?: true; at?: { x: number; y: number } };
export interface Mark { kind: "opened" | "closed" | "value" | "state" | "new" | "gone" | "title"; name: string; role?: string; value?: string; /** A list that opened: what the program calls its window; `name` is what it belongs to. */ popup?: string }
export interface Step {
  id: string; from: number; to: number; do: Doing; target?: Thing;
  /** What was different afterwards; `slow`: so many ms later. */ after?: { marks: Mark[]; slow?: number };
  risk?: Risk; /** PKM may not find it again, or does not know all of it. */ weak?: "nameless" | "several" | "drag" | "unread";
  /** Opened and closed again, or chosen and left at once: he only looked. */ looked?: true;
  picture?: { file: string; width: number; height: number };
}
export type Risk = "delete" | "send" | "purchase" | "overwrite" | "submit" | "install";
/** What the plugin asks of the helper for a step: a small part of the picture before it. */
export interface Cut { step: string; look: number; rect: Rect }

const flat = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
const inside = (r: Rect, p: { x: number; y: number }) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const area = (r: Rect) => Math.max(1, r.width) * Math.max(1, r.height);
const PRESSED = /^(button|split button|menu item|tab item|check box|radio button|list item|tree item|hyperlink|combo box|edit|document|data item|slider|spinner|thumb|header item|scroll bar)$/;
const FIELD = /^(edit|document|combo box|spinner)$/;
/** "Using Pencil tool on Canvas": the name changes with the tool, the thing does not. */
const TOOL_ON = [/^using (?:the )?(.+?) tool on (?:the )?(.+)$/i, /^(?:正在)?(?:使用|用)\s*[“"]?(.+?)[”"]?\s*工具.*?(画布)/, /^(?:正在)?在?\s*(?<on>画布)\s*上?\s*(?:使用|用)\s*[“"]?(?<tool>.+?)[”"]?\s*工具/];
function toolOn(name: string): { name: string; tool?: string } {
  for (const re of TOOL_ON) { const m = re.exec(name); if (m) return m.groups?.on ? { name: m.groups.on, tool: m.groups.tool } : { name: m[2], tool: m[1] }; }
  return { name };
}
/** Follows the pointer: "544, 992px". A size is written with a cross. */
const POINTER = /^[-\d.]+\s*[,，;]\s*[-\d.]+\s*(px|pixels?|像素|mm|cm)?$/i;
const UNDO = /^(undo|redo|撤销|撤消|重做|恢复)$/i;
/** A name that only programmers gave: no words, nothing a person sees. */
const INNER = /^(PopupHost|Popup|[A-Z][a-z]+(?:[A-Z][a-z]+)*(?:Host|Popup|PopupWindow|FlyoutPresenter))$/;
const FRAME = /^(window|pane|group|title bar|custom|)$/;
const same = (a: Node, b: Node) => a.role === b.role && (a.automationId ?? "") === (b.automationId ?? "") && flat(a.name) === flat(b.name);
/** Keys that write or move about in a text: what they did is read from the field. */
const WRITES = /^(Backspace|Delete|Left|Right|Up|Down|Home|End|PageUp|PageDown|Shift\+(Left|Right|Up|Down|Home|End|Insert|Delete)|Ctrl\+(A|C|X|V|Z|Y|Backspace|Delete|Left|Right|Home|End|Insert|Shift\+(Left|Right|Home|End)))$/;
/** A field for something only he may know, also when the program does not say that it is one. */
const SECRET = /\b(password|passcode|passphrase|pin( code)?|cvv|cvc|security code|one.?time code|verification code|api key|secret)\b|密码|口令|验证码|安全码|密钥/i;

const RISKS: Array<[Risk, RegExp]> = [
  ["purchase", /\b(pay|buy|purchase|place (your )?order|checkout|check out|subscribe)\b|付款|支付|购买|下单|结账|订阅/i],
  ["send", /\b(send|publish|post|share|upload|submit|print)\b|发送|发布|发表|分享|上传|提交|打印/i],
  ["overwrite", /\b(replace|overwrite)\b|替换|覆盖/i],
  ["delete", /\b(delete|remove|erase|clear all|discard|don.?t save|empty|format|reset)\b|删除|移除|清空|清除|丢弃|不保存|重置|格式化/i],
  ["install", /\b(install|uninstall)\b|安装|卸载/i],
];
const SAVES = /^(save|save as|save all|ok|yes|apply|保存|另存为|是|确定|应用)(\W*|\(.*\))$/i;
const ASKS = /\b(replace|overwrite|already exists|is there already|delete|discard|permanently|cannot be undone)\b|已存在|已经存在|替换|覆盖|删除|丢弃|无法撤销/i;
/** What a button does by its words, or by what the question says that it answers. */
export function riskOf(name: string, question = ""): Risk | undefined {
  const byName = RISKS.find(([, re]) => re.test(name))?.[0];
  if (byName) return byName;
  if (!SAVES.test(name.trim())) return undefined;
  if (question && ASKS.test(question)) return RISKS.find(([, re]) => re.test(question))?.[0] ?? "overwrite";
  return /^(save|保存|另存为)/i.test(name.trim()) ? "overwrite" : undefined;
}

export class Steps {
  readonly steps: Step[] = [];
  private count = 0;
  /** The newest look, and the one before the last step: it says what that step changed. */
  private now: Look | null = null;
  private before: Look | null = null;
  /** The last step still waits for how it ended. */
  private open: Step | null = null;
  /** A click into a field: it is a part of what he writes there next. */
  private entered: { step: Step; node: Node } | null = null;
  /** He writes with keys that are no letters (paste, delete): in which field, and what stood there. */
  private edits: { field: Node; had: string; from: number } | null = null;
  /** Text of the fields as it was, by their names: what he adds to is not what he wrote. */
  private had = new Map<string, string>();
  private looks = new Map<number, Look>();

  /** `cut`: a picture the step should have. */
  add(e: Told): Cut | null {
    if (e.event === "show.look") { this.look(e); return null; }
    if (e.event === "show.press") return this.press(e);
    if (e.event === "show.typed") return this.typed(e);
    if (e.event === "show.key") return this.key(e);
    return null;
  }

  // ---- looks -----------------------------------------------------------------------------------------------------------------

  private look(l: Look) {
    const was = this.now;
    this.now = l;
    this.looks.set(l.n, l);
    for (const n of [...this.looks.keys()].slice(0, -12)) this.looks.delete(n);
    if (this.edits) this.edited(l);
    const s = this.open;
    if (s && this.before) {
      // What he had written just before is no news.
      const marks = diff(this.before, l, s).filter(m => m.kind !== "value" || s.do.what === "type" || ![...this.had].some(([k, v]) => k.endsWith(`|${m.name}`) && flat(v).slice(0, 200) === m.value));
      const slow = l.later && was && diff(was, l, s).length ? l.at - s.to : s.after?.slow;
      if (marks.length || s.after) s.after = { marks, ...(slow && slow > 1500 ? { slow } : {}) };
      this.settle(s, l);
    }
    for (const n of l.nodes) if (FIELD.test(n.role) && !n.password) { const k = keyOf(n); if (!this.had.has(k)) this.had.set(k, n.value ?? ""); }
    if (l.field && !l.field.password && typeof l.field.text === "string" && !this.edits) this.had.set(keyOf(l.field), l.field.text);
  }
  /** What each slider said before he moved it. */
  private readonly said = new Map<string, string>();
  /** What a step came to: a box is on, a slider says 60. */
  private settle(s: Step, l: Look) {
    const now = s.target && l.nodes.find(n => n.role === s.target!.role && flat(n.name) === s.target!.name && (n.automationId ?? undefined) === s.target!.id);
    if (!now) return;
    if (s.do.what === "click" && !s.do.button && /^(check box|radio button)$/.test(now.role) && (now.state === "on" || now.state === "off")) s.do = { what: "check", on: now.state === "on" };
    else if (s.do.what === "check" && now.state) s.do.on = now.state === "on";
    const says = now.role === "slider" ? now.value || valueIn(l, now) : "";
    if (!says) return;
    if (s.do.what === "drag" || s.do.what === "click") s.do = { what: "set", value: says };
    else if (s.do.what === "set") s.do.value = says;
    if (s.do.what === "set") { const was = this.said.get(keyOf(now)); if (was && was !== says) s.do.from = was; }
    delete s.weak;
  }

  /** What he works on when nothing there can be pressed: a canvas with a name, by what lay under the pointer. */
  private surface(over: Node | null | undefined, node: Node | null, p: { x: number; y: number }, look: Look | null, window?: Window): { thing: Thing; node: Node } | null {
    const n = [over, node].find(n => n && /^(group|pane|custom|image)$/.test(n.role) && flat(n.name) && n.rect.width >= 120 && n.rect.height >= 80 && inside(n.rect, p) && !(window && n.name === window.title));
    if (!n) return null;
    const { name, tool } = toolOn(flat(n.name)), chosen = tool ?? this.steps.findLast(s => chooses(s))?.target?.name;
    return { node: n, thing: { ...thing(n, look, window), name, surface: true, ...(chosen ? { tool: chosen } : {}) } };
  }

  // ---- what he did -----------------------------------------------------------------------------------------------------------

  private begin(from: number, to: number, what: Doing, target?: Thing): Step {
    this.finish();
    const s: Step = { id: `s${++this.count}`, from, to, do: what, ...(target ? { target } : {}) };
    this.steps.push(s);
    this.open = s; this.before = this.now;
    return s;
  }
  /** Nothing more is said about the step before. A click that only went into a field, and to nothing there, was no step. */
  private finish() {
    const e = this.entered;
    this.entered = null;
    if (e && this.steps.at(-1) === e.step && !e.step.after?.marks.length) this.steps.pop();
    this.open = null;
  }

  private press(e: Extract<Told, { event: "show.press" }>): Cut | null {
    this.edits = null;
    const look = (e.look !== null && this.looks.get(e.look)) || this.now;
    const window = look?.windows.find(w => w.id === e.window), found = under(look, e.p, window);
    // The look is of before this press when nothing was done since; else what was under the pointer just then.
    const node = e.fresh ? found ?? e.hover ?? e.live : e.hover && !FRAME.test(e.hover.role) ? e.hover : found ?? e.hover ?? e.live;
    const named = node && !FRAME.test(node.role) && (flat(node.name) || flat(node.automationId) || FIELD.test(node.role)) ? node : null;
    const last = this.steps.at(-1);
    if (e.end || e.left) return this.dragged(e, look, window, named);
    const on = named ? null : this.surface(e.over, node, e.p, look, window), target = named ? thing(named, look, window) : on?.thing ?? nameless(node, e.p, look, window);
    if (e.count === 2 && last && last.do.what === "click" && last.to >= e.at - 700) { last.do = { ...last.do, twice: true }; last.to = e.to; this.open = last; return null; }
    // An entry of the list a field opened: he chose it there.
    if (named && last && /^(list item|menu item|option|data item)$/.test(named.role) && last.target?.role === "combo box" && last.do.what === "click" && last.after?.marks.length !== 0 && window && !window.main) {
      last.do = { what: "choose", option: flat(named.name) };
      last.to = e.to; this.open = last;
      delete last.after;
      return null;
    }
    // Moving a window about, or a scroll bar, is no part of the job.
    if (node && /^(title bar|scroll bar)$/.test(node.role)) return null;
    const s = this.begin(e.at, e.to, { what: "click", ...(e.button !== "left" ? { button: e.button } : {}), ...whereIn(named ?? on?.node ?? null, e.p) }, target);
    if (named && e.button === "left" && /^(edit|document)$/.test(named.role)) this.entered = { step: s, node: named };
    const words = look?.nodes.filter(n => n.role === "text" && window && within(window.rect, n.rect)).map(n => n.name).join(" ") ?? "", risk = named && e.button === "left" && !/^(tab item|edit|document|list item|tree item)$/.test(named.role) ? riskOf(flat(named.name), window && !window.main ? `${window.title} ${words}` : "") : undefined;
    if (risk) s.risk = risk;
    if (named && target.of && target.of > 1) s.weak = "several";
    if (named?.role === "slider") this.moves(named, look);
    if (on) return null;
    if (!named) s.weak = "nameless";
    if (named || !look) return null;
    return { step: s.id, look: look.n, rect: around(node && !FRAME.test(node.role) ? node.rect : null, e.p, window?.rect) };
  }

  private dragged(e: Extract<Told, { event: "show.press" }>, look: Look | null, window: Window | undefined, named: Node | null): Cut | null {
    const w = window?.rect;
    // The window itself was moved, or its size: by its edge or its title.
    if (!named && w && (e.p.y < w.y + 8 || e.p.y > w.y + w.height - 6 || e.p.x < w.x + 6 || e.p.x > w.x + w.width - 6)) return null;
    if (named && /^(title bar|scroll bar)$/.test(named.role)) return null;
    const part = (p: { x: number; y: number }) => w ? { x: round((p.x - w.x) / w.width), y: round((p.y - w.y) / w.height) } : { x: 0, y: 0 };
    const on = named ? null : this.surface(e.over, null, e.p, look, window), target = named ? thing(named, look, window) : on?.thing ?? nameless(null, e.p, look, window);
    if (named?.role === "slider") {
      this.moves(named, look);
      const r = named.rect, to = e.end ?? e.p, part = r.height > r.width ? 1 - (to.y - r.y) / r.height : (to.x - r.x) / r.width;
      this.begin(e.at, e.to, { what: "set", value: "", part: round(Math.min(1, Math.max(0, part))) }, target).weak = "drag";
      return null;
    }
    if (on && e.end && !e.left) {
      const r = on.node.rect;
      this.begin(e.at, e.to, { what: "drag", by: { x: round((e.end.x - e.p.x) / r.width), y: round((e.end.y - e.p.y) / r.height) }, ...whereIn(on.node, e.p) }, target);
      return null;
    }
    // Marking words in a text is no step.
    if (named && /^(edit|document)$/.test(named.role)) return null;
    const over = e.over && e.end && !FRAME.test(e.over.role) && flat(e.over.name) && (!named || !same(e.over, named)) ? thing(e.over, look, look?.windows.find(x => inside(x.rect, e.end!))) : undefined;
    const from = part(e.p), to = e.end ? part(e.end) : from;
    const s = this.begin(e.at, e.to, e.left ? { what: "drag", out: true } : over ? { what: "drag", to: over } : { what: "drag", by: { x: round(to.x - from.x), y: round(to.y - from.y) }, ...whereIn(named, e.p) }, target);
    if (!over) s.weak = "drag";
    return named || !look ? null : { step: s.id, look: look.n, rect: around(null, e.p, w) };
  }

  private moves(n: Node, look: Look | null) { const v = look?.nodes.find(x => same(x, n))?.value || (look ? valueIn(look, n) : ""); if (v) this.said.set(keyOf(n), v); }

  private typed(e: Extract<Told, { event: "show.typed" }>): Cut | null {
    const f = e.field, look = this.now;
    this.edits = null;
    if (!f || (!FIELD.test(f.role) && f.text === undefined && f.value === undefined)) {
      const last = this.steps.at(-1);
      if (last?.do.what === "type" && last.do.unread && last === this.open) { last.do.unread += e.n ?? 0; last.to = e.to; return null; }
      this.begin(e.at, e.to, { what: "type", unread: e.n ?? 0 }).weak = "unread";
      return null;
    }
    const window = look?.windows.find(w => inside(w.rect, center(f.rect))), target = thing(f, look, window);
    if (e.secret || f.password || SECRET.test(`${target.name} ${target.near ?? ""}`)) { this.write(f, e, target, { what: "type", secret: true }); this.had.delete(keyOf(f)); return null; }
    const text = f.text ?? f.value ?? "", k = keyOf(f), had = this.had.get(k) ?? "";
    this.write(f, e, target, wrote(f, had, text));
    this.had.set(k, text);
    if (e.late) this.steps.at(-1)!.weak = "unread";
    return null;
  }
  /** Into a field: with the click that went there, and with what he wrote there just before. */
  private write(f: Node, e: { at: number; to: number }, target: Thing, what: Doing | null) {
    const entered = this.entered && same(this.entered.node, f) ? this.entered.step : null, last = this.steps.at(-1);
    if (entered && last === entered) { this.entered = null; this.steps.pop(); }
    const before = this.steps.at(-1);
    if (before?.do.what === "type" && !before.do.unread && before.target && what?.what === "type" && before.target.name === target.name && before.target.id === target.id && before.target.window === target.window && !before.after?.marks.some(m => m.kind === "opened" || m.kind === "closed")) {
      before.do = what.secret || before.do.secret ? { what: "type", secret: true } : { what: "type", text: before.do.adds && what.adds ? (before.do.text ?? "") + (what.text ?? "") : what.text, ...(before.do.adds && what.adds ? { adds: true } : {}) };
      before.to = e.to; this.open = before;
      return;
    }
    if (!what) return;
    const s = this.begin(entered?.from ?? e.at, e.to, what, target);
    if (target.of && target.of > 1) s.weak = "several";
    // What was there before he went in.
    if (entered) this.before = this.now;
  }

  private key(e: Extract<Told, { event: "show.key" }>): Cut | null {
    const keys = e.keys.join("+"), f = e.focus;
    if (keys === "Tab" || keys === "Shift+Tab") { this.edits = null; return null; }
    if (f && /^(edit|document)$/.test(f.role) && (WRITES.test(keys) || keys === "Enter" && f.role === "document")) {
      if (f.password) return null;
      this.edits ??= { field: f, had: this.had.get(keyOf(f)) ?? "", from: e.at };
      return null;
    }
    // Copying and choosing all change nothing.
    if (/^Ctrl\+(A|C|Insert)$/.test(keys)) return null;
    this.edits = null;
    const s = this.begin(e.at, e.at, { what: "keys", keys: e.keys });
    const w = this.now?.windows.find(x => !x.main && !x.tip && x.title), words = w ? this.now!.nodes.filter(n => n.role === "text" && within(w.rect, n.rect)).map(n => n.name).join(" ") : "";
    if (keys === "Enter" && w) { const save = this.now!.nodes.find(n => n.role === "button" && within(w.rect, n.rect) && SAVES.test(flat(n.name))); const risk = riskOf(flat(save?.name) || "OK", `${w.title} ${words}`); if (risk) s.risk = risk; }
    else if (/^(Ctrl\+(P|S)|Delete|Shift\+Delete)$/.test(keys)) s.risk = keys === "Ctrl+P" ? "send" : keys === "Ctrl+S" ? "overwrite" : "delete";
    return null;
  }
  /** Pasted or deleted: what stands there now says it. */
  private edited(l: Look) {
    const { field, had, from } = this.edits!, now = l.field && same(l.field, field) ? l.field : l.nodes.find(n => same(n, field)), text = now?.text ?? now?.value;
    if (text === undefined || text === had || !l.done) return;
    this.edits = null;
    const look = this.before = this.now, target = thing(field, look, look?.windows.find(w => inside(w.rect, center(field.rect))));
    if (SECRET.test(`${target.name} ${target.near ?? ""}`)) this.write(field, { at: from, to: l.at }, target, { what: "type", secret: true });
    else this.write(field, { at: from, to: l.at }, target, wrote(field, had, text));
    this.had.set(keyOf(field), text);
  }

  // ---- his buttons -----------------------------------------------------------------------------------------------------------

  /** Nothing is going on any more: what comes next belongs to something new. */
  rest() { this.finish(); this.edits = null; this.had.clear(); }
  remove(id: string) { const i = this.steps.findIndex(s => s.id === id); if (i >= 0) { const [s] = this.steps.splice(i, 1); if (this.open === s) this.open = null; if (this.entered?.step === s) this.entered = null; } }
  /** Names that stand in the window now, for words that were heard wrong. */
  names(): string[] { return [...new Set((this.now?.nodes ?? []).filter(n => !n.password && n.name && n.name.length <= 60).map(n => flat(n.name)))].slice(0, 400); }
}

// ---- things ---------------------------------------------------------------------------------------------------------------------

const round = (n: number) => Math.round(n * 1000) / 1000;
const center = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const within = (a: Rect, b: Rect) => inside(a, center(b));
/** What a slider says stands in it, or only where the keys go. */
const valueIn = (l: Look, n: Node) => l.field && same(l.field, n) ? flat(l.field.text ?? l.field.value) : "";
/** A tool was chosen with it: it is on now. */
export const chooses = (s: Step) => s.do.what === "click" && !!s.target?.name && /^(button|radio button|split button|list item|menu item)$/.test(s.target.role) && !!s.after?.marks.some(m => m.kind === "state" && m.name === s.target!.name && (m.value === "on" || m.value === "selected"));
const whereIn = (n: Node | null, p: { x: number; y: number }) => n && !PRESSED.test(n.role) && n.rect.width > 60 && n.rect.height > 40 ? { at: { x: round((p.x - n.rect.x) / n.rect.width), y: round((p.y - n.rect.y) / n.rect.height) } } : {};
const keyOf = (n: Node) => `${n.role}|${n.automationId ?? ""}|${flat(n.name)}`;

/** What a press at `p` meets: the smallest thing there that can be pressed, else the smallest one. */
export function under(look: Look | null, p: { x: number; y: number }, window?: Window): Node | null {
  if (!look) return null;
  const main = look.windows.find(w => w.main), above = look.windows.filter(w => w !== window && !w.main && inside(w.rect, p));
  // A dialog that lies there takes the press, not what is behind it.
  const at = look.nodes.filter(n => inside(n.rect, p) && (!window || window === main && !above.length || within(window.rect, n.rect)) && !(window && !window.main && main && n.role === "window" && n.name === main.title));
  const least = (l: Node[]) => l.reduce<Node | null>((a, b) => !a || area(b.rect) <= area(a.rect) ? b : a, null);
  return least(at.filter(n => PRESSED.test(n.role))) ?? least(at.filter(n => !FRAME.test(n.role))) ?? least(at);
}

const LABEL_FAR = 260;
/** The words beside or above a field. */
export function beside(n: Node, look: Look | null): string {
  let best = "", least = Infinity;
  for (const t of look?.nodes ?? []) {
    if (t.role !== "text" || !flat(t.name) || t.name.length > 60) continue;
    const row = Math.abs(center(t.rect).y - center(n.rect).y) < Math.max(12, n.rect.height / 2), left = n.rect.x - (t.rect.x + t.rect.width), up = n.rect.y - (t.rect.y + t.rect.height);
    const far = row && left >= -4 && left < LABEL_FAR ? left : up >= -4 && up < 40 && Math.abs(t.rect.x - n.rect.x) < 60 ? up + 30 : Infinity;
    if (far < least) { least = far; best = flat(t.name); }
  }
  return best;
}
export function thing(n: Node, look: Look | null, window?: Window): Thing {
  const name = flat(n.name), near = !name && FIELD.test(n.role) ? beside(n, look) : "";
  const alike = (look?.nodes ?? []).filter(x => x.role === n.role && flat(x.name) === name && (x.automationId ?? "") === (n.automationId ?? "") && (!window || within(window.rect, x.rect)));
  const nth = alike.length > 1 ? alike.findIndex(x => x.rect.x === n.rect.x && x.rect.y === n.rect.y) : -1;
  return { role: n.role, name, ...(n.automationId ? { id: n.automationId } : {}), ...(window && !window.main && window.title ? { window: flat(window.title) } : {}), ...(near ? { near } : {}), ...(nth >= 0 ? { nth, of: alike.length } : {}) };
}
/** Something without a name: where it stands, and beside what. */
export function nameless(n: Node | null, p: { x: number; y: number }, look: Look | null, window?: Window): Thing {
  const r = n && !FRAME.test(n.role) && area(n.rect) < 40_000 ? n.rect : null, at = r ? center(r) : p, w = window?.rect;
  const place = w ? { x: round((at.x - w.x) / w.width), y: round((at.y - w.y) / w.height), w: r ? round(r.width / w.width) : 0, h: r ? round(r.height / w.height) : 0 } : undefined;
  let best: Thing["beside"], least = 220;
  for (const x of look?.nodes ?? []) {
    if (!flat(x.name) || FRAME.test(x.role) || x.name.length > 60 || inside(x.rect, at) || window && !within(window.rect, x.rect)) continue;
    const dx = at.x - Math.max(x.rect.x, Math.min(at.x, x.rect.x + x.rect.width)), dy = at.y - Math.max(x.rect.y, Math.min(at.y, x.rect.y + x.rect.height)), far = Math.hypot(dx, dy);
    if (far < least) { least = far; best = { name: flat(x.name), side: Math.abs(dx) > Math.abs(dy) ? dx > 0 ? "right" : "left" : dy > 0 ? "below" : "above", dx: Math.round(at.x - center(x.rect).x), dy: Math.round(at.y - center(x.rect).y) }; }
  }
  return { role: n && !FRAME.test(n.role) ? n.role : "", name: "", ...(window && !window.main && window.title ? { window: flat(window.title) } : {}), ...(best ? { beside: best } : {}), ...(place ? { place } : {}) };
}
/** The part of the picture that shows it: itself and a little around, never more. */
function around(r: Rect | null, p: { x: number; y: number }, w?: Rect): Rect {
  const a = r && r.width <= 260 && r.height <= 120 ? { x: r.x - 8, y: r.y - 8, width: r.width + 16, height: r.height + 16 } : { x: p.x - 32, y: p.y - 32, width: 64, height: 64 };
  if (!w) return a;
  const x = Math.max(a.x, w.x), y = Math.max(a.y, w.y);
  return { x, y, width: Math.min(a.x + a.width, w.x + w.width) - x, height: Math.min(a.y + a.height, w.y + w.height) - y };
}

/** What he wrote, when `had` stood there before and `text` stands there now. */
export function wrote(f: Pick<Node, "role" | "rect">, had: string, text: string): Doing | null {
  if (had === text) return null;
  if (!had.trim() || f.role !== "document" && had.length < 200) return { what: "type", text };
  let a = 0, b = 0;
  while (a < had.length && a < text.length && had[a] === text[a]) a++;
  while (b < had.length - a && b < text.length - a && had[had.length - 1 - b] === text[text.length - 1 - b]) b++;
  const added = text.slice(a, text.length - b);
  // Only taken away: what stands there now is the text.
  return added ? { what: "type", text: added, adds: true } : { what: "type", text };
}

// ---- what a step changed --------------------------------------------------------------------------------------------------------

const SAYS = /^(text|list item|data item|tree item|status bar|edit|button|tab item|hyperlink|menu item|image)$/;
export function diff(a: Look, b: Look, s: Step): Mark[] {
  const out: Mark[] = [], titled = (l: Look) => l.windows.filter(w => w.title && !w.tip);
  // A list that opens is a window, too; it is called by what it belongs to. One with nothing to press only shows something.
  const list = (l: Look, w: Window) => l.nodes.some(n => PRESSED.test(n.role) && n.role !== "slider" && within(w.rect, n.rect)), mine = s.target?.name || s.target?.near || "";
  const tell = (kind: "opened" | "closed", l: Look, w: Window) => { const t = flat(w.title); if (!INNER.test(t)) out.push({ kind, name: t }); else if (mine && !s.target!.surface && list(l, w)) out.push({ kind, name: mine, popup: t }); };
  for (const w of titled(b)) if (!titled(a).some(x => x.id === w.id)) tell("opened", b, w);
  for (const w of titled(a)) if (!titled(b).some(x => x.id === w.id)) tell("closed", a, w);
  for (const w of titled(b)) { const was = titled(a).find(x => x.id === w.id); if (was && was.title !== w.title) out.push({ kind: "title", name: flat(w.title) }); }
  const opened = b.windows.filter(w => !a.windows.some(x => x.id === w.id)), closed = a.windows.filter(w => !b.windows.some(x => x.id === w.id));
  const count = (l: Look, n: Node) => l.nodes.filter(x => same(x, n)).length, had = new Map<string, Node>();
  for (const n of a.nodes) had.set(keyOf(n), n);
  const fresh: Mark[] = [], values: Mark[] = [];
  for (const n of b.nodes) {
    const was = had.get(keyOf(n)), name = flat(n.name);
    if (n.password || POINTER.test(name)) continue;
    if (was) {
      if ((n.value ?? "") !== (was.value ?? "") && (FIELD.test(n.role) || n.role === "slider")) values.push({ kind: "value", role: n.role, name: name || beside(n, b), value: flat(n.value).slice(0, 200) });
      if (n.state !== was.state && n.state) values.push({ kind: "state", role: n.role, name, value: n.state });
      if (was.enabled === false && n.enabled && name && n.role === "button" && !UNDO.test(name)) values.push({ kind: "state", role: n.role, name, value: "enabled" });
    }
    // What is in a window that opened goes without saying.
    if (name && SAYS.test(n.role) && count(b, n) > count(a, n) && !opened.some(w => within(w.rect, n.rect)) && !fresh.some(m => m.name === name)) fresh.push({ kind: "new", role: n.role, name: name.slice(0, 200) });
  }
  const gone: Mark[] = [];
  for (const n of a.nodes) if (flat(n.name) && !POINTER.test(flat(n.name)) && SAYS.test(n.role) && count(b, n) < count(a, n) && !closed.some(w => within(w.rect, n.rect)) && !gone.some(m => m.name === flat(n.name))) gone.push({ kind: "gone", role: n.role, name: flat(n.name).slice(0, 200) });
  // The thing itself first, then words (they say how it ended), then lists.
  const own = (m: Mark) => m.name === (s.target?.name || s.target?.near) ? 0 : 1, words = (m: Mark) => m.role === "text" || m.role === "status bar" ? 0 : 1;
  // What was chosen before goes off, a list goes shut: that goes without saying.
  if (values.some(m => m.kind === "state" && own(m) === 0 && /^(on|selected|expanded)$/.test(m.value ?? ""))) for (const m of [...values]) if (m.kind === "state" && own(m) && /^(off|collapsed)$/.test(m.value ?? "")) values.splice(values.indexOf(m), 1);
  return [...out, ...values.sort((x, y) => own(x) - own(y)).slice(0, 4), ...fresh.sort((x, y) => words(x) - words(y)).slice(0, 4), ...gone.slice(0, 2)];
}

// ---- the recording --------------------------------------------------------------------------------------------------------------

export type Why = "you" | "locked";
export interface Param { key: string; was: string; ask: boolean; example: string; from: "typed" | "chosen" | "row" | "set"; secret?: true; steps: string[] }
export interface Recording {
  schema: "pkm.desktop.record/v1"; /** His own from the first moment. */ privacy: "private"; id: string; title: string; clock: "epoch-ms"; /** His language then: what PKM calls things until he does. */ lang?: "en" | "zh";
  program: { exe: string; /** Its manual, when that is not the one of this file name. */ book?: string; product?: string; version?: string; maker?: string; window: string };
  /** The version of Desktop Control. */ plugin?: string; startedAt: number; endedAt?: number; ended?: string; pauses: Array<{ from: number; to?: number; why: Why }>;
  steps: Step[]; notes: Note[];
  /** Where a new function begins: the ids of those steps, as he left it; and what each is called, by its first step. */ cuts?: string[]; names?: Record<string, string>;
  inputs?: Record<string, { name?: string; ask?: boolean }>;
  /** Cautions he took or did not want, by the note they come from. */ cautions?: Record<string, { kind: CautionKind | ""; text: string } | null>;
  /** How to see that a function is done, in his words, by its first step. */ checks?: Record<string, string>;
  /** What came of it when PKM did a function again, by its first step. */ tried?: Record<string, Tried>;
  /** How it is taken back, in his words, by its first step; "-": it changes nothing or cannot be. */ undos?: Record<string, string>;
  /** Questions he does not want to answer. */ skipped?: string[];
  /** In which manual the functions are, by their first step. */ kept?: Record<string, Kept>;
  /** Asked for by the explorer or an agent. */ asked?: { id: string; function: string; why?: string };
}
/** `proven`: a program saw the result. `differs`: it went another way at `step`. `stopped`: he did, or said no. */
export interface Tried { state: "running" | "proven" | "done" | "differs" | "stopped"; at: number; ms?: number; step?: string; why?: string; saw?: string; values?: Record<string, string>; /** Taken back afterwards, and all was as before. */ undone?: boolean; /** The steps were changed since. */ old?: true }
export interface Kept { manual: string; function: string; digest: string; at: number; state: string; /** Something was changed since. */ old?: true }
export type { Fixed, Note };

export const slot = (key: string) => `{{${key}}}`;
export const SLOT = /\{\{([^{}]+)\}\}/g;
const WORD = "[\\p{L}\\p{N}_-]";
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const whole = (t: string) => new RegExp(`(?<!${WORD})${esc(t)}(?!${WORD})`, "gu");
/** Not inside of what was put there already. */
const apart = (t: string, put: (x: string) => string) => t.split(/(\{\{[^{}]*\}\}\*?)/).map((x, i) => i % 2 ? x : put(x)).join("");
/** What a button or a tab is called stays the same whatever the values. */
const FIXED = /^(button|split button|tab item|menu item|check box|radio button|edit|combo box|slider|document)$/;

const ROW = /^(list item|data item|tree item)$/;

export interface Derived extends Recording { params: Param[]; parts: Part[]; questions: Question[]; warns: Warn[] }

/** The recording with what changes named and taken out of names and proofs: `{{Number}}`. */
export function derive(raw: Recording): Derived {
  const r = structuredClone(raw) as Derived, params: Param[] = [];
  looks(r.steps);
  const add = (label: string, example: string, from: Param["from"], step: string, secret?: true): string => {
    const old = !secret && params.find(p => p.example === example && !p.secret);
    if (old) { if (!old.steps.includes(step)) old.steps.push(step); return old.was; }
    const name = flat(label).replace(/[{}*]/g, "").replace(/\s*[:：]$|[.…]+$/g, "").slice(0, 60) || "Text";
    let key = name;
    for (let n = 2; params.some(p => p.was === key); n++) key = `${name} ${n}`;
    params.push({ key, was: key, ask: !secret && (from === "typed" || from === "row"), example, from, steps: [step], ...(secret ? { secret } : {}) });
    return key;
  };
  for (const s of r.steps) {
    const label = s.target?.name || s.target?.near || s.target?.window || "";
    if (s.do.what === "type") { if (s.do.secret) add(label || "Password", "", "typed", s.id, true); else if (s.do.text) add(label, s.do.text, "typed", s.id); }
    else if (s.do.what === "choose") add(label, s.do.option, "chosen", s.id);
    else if (s.do.what === "set" && s.do.value) add(label, s.do.value, "set", s.id);
    else if (s.do.what === "click" && s.target && ROW.test(s.target.role) && s.target.name && !params.some(p => p.from === "typed" && s.target!.name.toLowerCase().includes(p.example.toLowerCase()) && p.example.length > 2)) add(s.target.window ?? "Row", s.target.name, "row", s.id);
  }
  // Which entry of a list: the one with what he searched for in it, else the one he names.
  const rows = new Map<string, Param>();
  for (const s of r.steps) if (s.do.what === "click" && s.target && ROW.test(s.target.role) && s.target.name) {
    const i = r.steps.indexOf(s), by = params.find(p => p.from === "typed" && !p.secret && p.example.trim().length > 2 && s.target!.name.toLowerCase().includes(p.example.toLowerCase()) && r.steps.findIndex(x => x.id === p.steps[0]) < i) ?? params.find(p => p.from === "row" && p.example === s.target!.name);
    if (by) { rows.set(s.id, by); s.target.like = slot(by.was); if (!by.steps.includes(s.id)) by.steps.push(s.id); }
  }
  const known = params.filter(p => !p.secret && p.example.trim().length > 1).sort((a, b) => b.example.length - a.example.length);
  const put = (text: string, step: string, fixed = false): string => {
    let out = text;
    for (const p of known) {
      if (out === p.example && !fixed) return slot(p.was);
      if (p.example.length < 3 || fixed) continue;
      out = out.split(/(\{\{[^{}]*\}\})/).map((x, i) => i % 2 ? x : x.replace(whole(p.example), slot(p.was))).join("");
    }
    if (out !== text) for (const m of out.matchAll(SLOT)) { const p = params.find(x => x.was === m[1]); if (p && !p.steps.includes(step)) p.steps.push(step); }
    return out;
  };
  for (const s of r.steps) {
    const its = (example: string) => slot(params.find(p => p.example === example && !p.secret)!.was);
    if (s.do.what === "type" && s.do.text) s.do.text = its(s.do.text);
    if (s.do.what === "choose") s.do.option = its(s.do.option);
    if (s.do.what === "set") { const p = params.find(x => x.from === "set" && x.steps[0] === s.id); if (p) s.do.value = slot(p.was); }
    if (s.target?.name && !s.target.like) s.target.name = put(s.target.name, s.id, FIXED.test(s.target.role));
    const at = r.steps.indexOf(s);
    for (const m of s.after?.marks ?? []) {
      m.name = put(m.name, s.id, m.kind === "value" || m.kind === "state");
      if (m.value) m.value = put(m.value, s.id);
      if (m.kind !== "new" && m.kind !== "gone") continue;
      // "Beans 9" after he looked for "Bean" and wrote 9.
      for (const p of new Set(rows.values())) if (p.from === "typed" && ROW.test(m.role ?? "")) m.name = apart(m.name, x => x.replace(new RegExp(`(?<!${WORD})${esc(p.example)}${WORD}*(?!${WORD})`, "giu"), all => all.length === p.example.length ? slot(p.was) : `${slot(p.was)}*`));
      for (const p of params) if (!p.secret && p.example.trim() && p.example.length < 3 && (/\d/.test(p.example) || p.from === "chosen" && p.example.length > 1) && r.steps.slice(Math.max(0, at - (p.from === "chosen" ? 8 : 3)), at + 1).some(x => p.steps.includes(x.id))) m.name = apart(m.name, x => x.replace(whole(p.example), slot(p.was)));
    }
  }
  // His own words for them.
  const taken = new Set<string>(), to = new Map<string, string>();
  for (const p of params) {
    const mine = r.inputs?.[p.was], base = flat(mine?.name).replace(/[{}*]/g, "").slice(0, 60) || p.was;
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base} ${n}`;
    taken.add(key); to.set(p.was, key);
    p.key = key;
    if (mine?.ask !== undefined && !p.secret) p.ask = mine.ask;
  }
  const walk = <T>(v: T): T => typeof v === "string" ? v.replace(SLOT, (all, k: string) => to.has(k) ? slot(to.get(k)!) : all) as T : Array.isArray(v) ? v.map(walk) as T : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) as T : v;
  r.steps = walk(r.steps);
  r.params = params;
  r.parts = partsOf(r);
  r.warns = warnsOf(r);
  r.questions = questionsOf(r);
  return r;
}

/** With its values in: those given, else what it was then. */
export const filled = (t: string, params: Param[], values: Record<string, string> = {}, only: (p: Param) => boolean = () => true) => t.replace(SLOT, (all, k: string) => { const p = params.find(x => x.key === k); return p && only(p) ? values[k] ?? p.example : all; });

// ---- several functions in one recording ----------------------------------------------------------------------------------------

export interface Part {
  /** Its first step. */ first: string; name: string; steps: string[]; check?: string; kept?: Kept;
  /** Nothing for the manual until he says so: he only looked, or it is the same function once more. */ folded?: "looked" | "again";
  /** The step that took it back, when he did that, too. */ undo?: string;
}
const CHECKS = { en: { draw: "there is a line where it was dragged", erase: "what was there is gone", other: "the canvas has changed there" }, zh: { draw: "拖过的地方有一条线", erase: "那里原来的内容不见了", other: "画布上那里变了" } };
/** Taking back what was done last. */
export const undoes = (s: Step) => s.do.what === "keys" && s.do.keys.join("+").toUpperCase() === "CTRL+Z" || s.do.what === "click" && /^(undo|撤销|撤消)$/i.test(s.target?.name ?? "");
const NEXT = /^(然后|接下来|下面|接着|现在|第[二三四五六七八九]|再来|另外)|^(next|now|then|second|third|after that|another)\b/i;

const next = (steps: Step[], i: number) => steps.slice(i + 1).find(s => !s.looked);
/** Opened and closed again with nothing in between; or a tool that gave way to the next one before it did anything. */
export function looks(steps: Step[]): void {
  for (const s of steps) delete s.looked;
  const own = (s: Step, re: RegExp) => !!s.after?.marks.some(m => m.name === (s.target?.name || s.target?.near) && (re.test(m.kind) || m.kind === "state" && re.test(m.value ?? "")));
  steps.forEach((s, i) => {
    const n = steps[i + 1];
    if (s.do.what === "click" && n?.do.what === "click" && !s.looked && s.target?.name && n.target?.name === s.target.name && n.target.role === s.target.role && own(s, /^(opened|expanded)$/) && own(n, /^(closed|collapsed)$/)) s.looked = n.looked = true;
  });
  steps.forEach((s, i) => { const n = next(steps, i); if (!s.looked && n && chooses(s) && chooses(n) && steps.some(x => x.target?.surface)) s.looked = true; });
}
/** On a canvas a function is a tool and what is done with it, or a setting and what it changes. */
function toolCuts(steps: Step[]): string[] {
  const out: string[] = [];
  let acted = false;
  steps.forEach((s, i) => {
    const b = steps[i - 1];
    if (b && !!b.looked !== !!s.looked) { out.push(s.id); acted = false; }
    else if (acted && (chooses(s) || s.do.what === "set")) { out.push(s.id); acted = false; }
    if (s.target?.surface) acted = true;
  });
  return out;
}
const ERASES = /eras|rubber|橡皮|擦/i, DRAWS = /pencil|pen\b|brush|marker|crayon|highlighter|铅笔|钢笔|画笔|刷|笔/i;
export const toolKind = (tool = ""): "erase" | "draw" | "other" => ERASES.test(tool) ? "erase" : DRAWS.test(tool) ? "draw" : "other";
/** What a function on a canvas is called until he says. */
function toolName(steps: Step[], lang: "en" | "zh" = "en"): string {
  const zh = lang === "zh", set = steps.find(s => s.do.what === "set")?.target?.name, on = steps.findLast(s => s.target?.surface)?.target;
  if (set) return zh ? `调整“${set}”` : `Change “${set}”`;
  if (!on) return "";
  const kind = toolKind(on.tool);
  return kind === "erase" ? zh ? "擦除" : "Erase" : !on.tool ? "" : kind === "draw" ? zh ? `用“${on.tool}”画` : `Draw with “${on.tool}”` : zh ? `使用“${on.tool}”` : `Use “${on.tool}”`;
}

/** Where he seems to have begun something else. */
export function cutsOf(r: Pick<Recording, "steps" | "notes">): string[] {
  if (r.steps.some(s => s.target?.surface)) return toolCuts(r.steps);
  const out: string[] = [];
  let since = 0;
  r.steps.forEach((s, i) => {
    const b = r.steps[i - 1];
    if (!b || i - since < 2 || r.steps.length - i < 2) return;
    // Inside of a dialog nothing new begins.
    if (s.target?.window && b.target?.window === s.target.window) return;
    const m = b.after?.marks ?? [];
    let n = 0;
    if (m.some(x => x.kind === "closed") && !m.some(x => x.kind === "opened")) n += 2;
    if (m.some(x => x.kind === "new" && /^(list item|text|status bar|data item)$/.test(x.role ?? ""))) n += 2;
    if (s.after?.marks.some(x => x.kind === "opened")) n += 1;
    if (s.from - b.to > 8000) n += 1;
    if (r.notes.some(x => x.step === s.id && NEXT.test(x.text.trim()) || x.from > b.to && x.from < s.from && NEXT.test(x.text.trim()))) n += 2;
    if (n >= 3) { out.push(s.id); since = i; }
  });
  return out;
}
function partsOf(r: Derived): Part[] {
  const cuts = new Set((r.cuts ?? cutsOf(r)).filter(id => r.steps.some(s => s.id === id))), parts: Part[] = [];
  for (const s of r.steps) { if (!parts.length || cuts.has(s.id)) parts.push({ first: s.id, name: "", steps: [] }); parts.at(-1)!.steps.push(s.id); }
  const taken = new Set<string>();
  for (const p of parts) {
    const u = p.steps.find((id, i) => i > 0 && undoes(r.steps.find(s => s.id === id)!));
    if (u) {
      p.undo = u;
      // What he did and took back at once does not belong to it, unless there is nothing else.
      const all = p.steps.map(id => r.steps.find(s => s.id === id)!);
      all.forEach((s, i) => { if (undoes(s) && all.slice(i + 1).some(x => !undoes(x)) && all[i - 1] && !undoes(all[i - 1])) all[i - 1].looked = true; });
      p.steps = all.filter(s => !undoes(s)).map(s => s.id);
    }
    const steps = p.steps.map(id => r.steps.find(s => s.id === id)!);
    const his = r.names?.[p.first], auto = steps.some(s => s.target?.surface) ? toolName(steps, r.lang) : "";
    if (!his && steps.every(s => s.looked)) p.folded = "looked";
    let name = his ?? (parts.length === 1 && r.asked?.function ? r.asked.function : parts.length === 1 && r.title ? r.title : auto || nameOf(steps) || saidOf(r, steps));
    if (!his && auto && taken.has(name)) { p.folded = "again"; p.name = name; continue; }
    for (let n = 2; name && taken.has(name); n++) name = `${name.replace(/ \d+$/, "")} ${n}`;
    taken.add(name);
    p.name = name;
    const check = r.checks?.[p.first] ?? null;
    if (check) p.check = check;
    else if (steps.at(-1)!.target?.surface && !p.folded) p.check = CHECKS[r.lang ?? "en"][toolKind(steps.at(-1)!.target!.tool)];
    if (r.kept?.[p.first]) p.kept = r.kept[p.first];
  }
  return parts;
}
/** What it is called until he says: the command that brought the result, or the first one that opened something. */
function nameOf(steps: Step[]): string {
  const press = (s: Step) => s.do.what === "click" && /^(button|split button|menu item|hyperlink)$/.test(s.target?.role ?? "") && s.target!.name && !SAVES.test(s.target!.name) && !/^(cancel|close|取消|关闭)$/i.test(s.target!.name) ? s.target!.name : "";
  const opened = steps.find(s => press(s) && s.after?.marks.some(m => m.kind === "opened")), result = steps.findLast(s => press(s) && s.after?.marks.some(m => m.kind === "new"));
  const name = opened && !opened.target!.window ? press(opened) : result ? press(result) : press(steps.findLast(press) ?? steps[0]);
  // A dialog that opened with a double click has a name of its own.
  const dialog = steps.flatMap(s => s.after?.marks ?? []).find(m => m.kind === "opened" && !SLOT_IN.test(m.name))?.name ?? "";
  return flat((name || dialog).replace(/[.…]+$|\([^)]*\)$/g, "")).slice(0, 80);
}
const SLOT_IN = /\{\{/;
/** Else what he said when he began, if that is short. */
function saidOf(r: Recording, steps: Step[]): string {
  const n = r.notes.find(x => x.step === steps[0].id && !CAREFUL.test(x.text) && x.text.length <= 40);
  return n ? flat(n.text).replace(/^(这是|这个是|这里是|现在|然后|接下来|下面|this is( how (to|you))?|now|next|then|how to)[,，\s]*/i, "").replace(/[.。!！]$/, "") : "";
}

// ---- "careful" ------------------------------------------------------------------------------------------------------------------

export type CautionKind = "loses" | "final" | "costs" | "asks" | "sends";
export interface Warn { note: string; kind: CautionKind | ""; text: string; /** He said yes. */ taken?: true }
const CAREFUL = /小心|注意|当心|千万|切记|别忘|不要|不能|危险|\b(careful|watch out|be aware|beware|attention|warning|never|don'?t|do not|make sure|important)\b/i;
const KINDS: Array<[CautionKind, RegExp]> = [["final", /撤销不了|不能撤销|无法撤销|没法恢复|回不来|\b(cannot|can'?t) (be )?(undone|undo|get it back)|no undo\b/i], ["loses", /覆盖|丢|删|清空|没保存|\b(overwrit\w*|los(e|es|t)|delet\w*|replac\w*|wip\w*)\b/i],
  ["costs", /花钱|收费|付费|扣|\b(cost\w*|charge\w*|pay\w*|money)\b/i], ["sends", /发出去|发送|发给|上传|公开|\b(send\w*|upload\w*|publish\w*|public)\b/i], ["asks", /会问|弹出|弹窗|提示|\b(asks?|prompt\w*|pops? up)\b/i]];
function warnsOf(r: Recording): Warn[] {
  return r.notes.filter(n => CAREFUL.test(n.text) && r.cautions?.[n.id] !== null).map(n => {
    const mine = r.cautions?.[n.id], text = flat(n.text).replace(/^(小心|注意|当心|careful|watch out|attention|warning)[,，:：!！。.\s]*/i, "");
    return { note: n.id, kind: mine?.kind ?? KINDS.find(([, re]) => re.test(n.text))?.[0] ?? "", text: mine?.text ?? (text ? text[0].toUpperCase() + text.slice(1) : flat(n.text)), ...(mine ? { taken: true as const } : {}) };
  });
}

// ---- at most three questions ---------------------------------------------------------------------------------------------------

export interface Question { id: string; about: "unread" | "done" | "yours"; step?: string; part?: string; name?: string; /** For "done": what was seen then. */ seen?: Mark[] }
const HIS = /^[A-Za-z]:\\Users\\|^\/home\/|^~|[\w.+-]+@[\w-]+\.\w+|\\\\[\w.-]+\\/;
function questionsOf(r: Derived): Question[] {
  const out: Question[] = [], skip = new Set(r.skipped ?? []);
  for (const s of r.steps) if (s.weak === "unread" && s.do.what === "type" && s.do.unread) out.push({ id: `unread:${s.id}`, about: "unread", step: s.id });
  for (const p of r.parts) {
    if (p.check || p.folded) continue;
    const last = r.steps.find(s => s.id === p.steps.at(-1))!, marks = last.after?.marks ?? [];
    // A value that is read back, a line that came, a window that closed after Save: that is seen. Else he says it.
    if (proofOf(p.steps.map(id => r.steps.find(s => s.id === id)!))) continue;
    out.push({ id: `done:${p.first}`, about: "done", part: p.first, name: p.name, ...(marks.length ? { seen: marks.slice(0, 3) } : {}) });
  }
  for (const p of r.params) if (!p.secret && HIS.test(p.example) && r.inputs?.[p.was]?.ask === undefined) out.push({ id: `yours:${p.was}`, about: "yours", name: p.key });
  return out.filter(q => !skip.has(q.id)).slice(0, 3);
}
/** What shows that these steps did what they should: the last thing that a program can read again. */
export function proofOf(steps: Step[]): { step: Step; mark: Mark } | null {
  for (const s of steps.slice(-2).reverse()) {
    const m = s.after?.marks ?? [], best = m.find(x => x.kind === "new" && /^(text|status bar|list item|data item|tree item)$/.test(x.role ?? "")) ?? m.find(x => x.kind === "value" && x.value) ?? m.find(x => x.kind === "state") ?? m.find(x => x.kind === "title");
    if (best) return { step: s, mark: best };
  }
  return null;
}
