/**
 * One function of a program, tried out on a new, empty document of its own: do this, and this must be seen. Whoever thought of it (a model, its
 * help, the user), only what this program reads back counts: the same check must say no before and yes after.
 *
 * What may change, open, save, send or delete something is never pressed here, whatever the plan says.
 */
import { seenBefore } from "./depth.js";
import { drifted } from "./evidence.js";
import type { DesktopTask } from "./desktop.js";
import { looksLike } from "./document.js";
import { type Fresh, judge, type Judged } from "./judge.js";
import { hideOpen, title } from "./mask.js";
import { clean } from "./request.js";
import { kindOf } from "./safety.js";
import { Timeline } from "./timeline.js";

export interface Thing { /** One of a long list of the same; that one is tried for it. */ as?: string; /** It is the user's own, and what it is: a folder, a mail (content.ts). */ mine?: string; /** It leads out of the program. */ out?: true; /** What it opens was seen behind this one already. */ same?: string; /** It says no name itself: its tip does, and this is its place in the window. */ rel?: [number, number]; /** The named group of the window it stands in. */ group?: string; k: string; role: string; name: string; id?: string; state?: string; value?: string; /** What has to be opened first. */ via?: string; /** It was opened, and what is behind it is written down. */ opened?: true; /** Something can be opened from it; `size` on the screen, where a place inside of it matters. */ opens?: true; size?: [number, number]; at: [number, number]; rect: number[] }
export type Spot = [number, number];
/** Places are parts of the paper, from 0,0 at its upper left to 1,1. */
export type Step = { press: string } | { key: string } | { drag: Spot[] } | { point: Spot } | { type: string } | { set: string; to: number } | { wait: number };
export type Shape = "drag" | "line" | "rectangle" | "ellipse" | "point" | "area" | "shape";
/** A piece of a text whose letters look the same, as the program tells it. */
export interface Run { text: string; size?: number | null; bold?: boolean | null; italic?: boolean | null; style?: string | null }
export type Check = { look: "title" | "heading" | "bold" | "italic" | "item" } | { ink: Shape; colour?: string; filled?: boolean; /** So many px broad the line is wished. */ broad?: number } | { gone: true } | { view: true } | { picture: string } | { selected: string } | { text: string; in?: string } | { size: true } | { opens: string } | { width: "more" | "less" } | { value: string; is: "more" | "less" } | { changes: string };
export interface Plan { name: string; zh?: string; area: string; role?: string; expect: string; before?: Step[]; steps: Step[]; check: Check; undo?: Step[]; cautions?: Array<{ kind?: string; text: string }>; from?: string }
/** `blocked`: it could not even be done, which says nothing about the function. */
export type Verdict = "proven" | "partly" | "not-seen" | "not-tried" | "blocked" | "stopped";
/** The reason for a person, as a word the page has a sentence for (tree.ts); `why` is the technical one, for Copy result. */
export interface Say { is: "covered" | "notSure" | "gone" | "nothing" | "before" | "mayHarm" | "limit" | "taken" | "other"; name?: string }
export interface Tried { verdict: Verdict; say?: Say; saw: string; why?: string; before: string; ms: number; /** Not needed, but true. */ note?: string; /** Whether it was brought back, and how. */ back: string; measured?: Record<string, unknown>; seen?: Record<string, unknown> }
interface Paper { window: number[]; app: string; scale: number; paper: number[] | null; colour: number[] | null; at: Array<number[] | null>; figures?: Fresh[] | null }
export class Halt extends Error {}
/** Something is in the way that he can clear: he is asked, and it waits (explore.ts). */
export type Need = "text" | "paper" | "none" | "closed" | "stuck" | "further" | "unsure" | "view";
export class Lost extends Halt { constructor(readonly need: Need, message: string) { super(message); } }
const TEXT = "there is text in it already", DRAWN = "there is something on the paper already";
const UNSURE = "it does not say whether something is in it";
/** Something is open in it that says nothing of itself: a part, a map. */
const VIEW = "something is open in it";
export const needOf = (full: string): Need => full === TEXT ? "text" : full === VIEW ? "view" : full === UNSURE ? "unsure" : "paper";
/** A field or a text of the window in front, whole; `text` absent: it does not tell. */
interface Text { role: string; name: string; rect: number[]; text?: string | null; look?: string | null; /** Nobody can write in it. */ fixed?: boolean | null }

/** On paper of its own much may be done that would be too much elsewhere (cut, format, clear). Never what goes out of the program, saves, opens, deletes, costs something, or changes settings. */
const NEVER = /\b(save|export|import|print|scan|open|new|load|recent|close|exit|quit|log(ged)? ?(in|out|on|off)|sign(ed)? ?(in|out)|accounts?|profile|share|send|e-?mail|publish|upload|download|sync|connect|buy|order|upgrade|update|install|activate|licen[cs]e|restart|delete|remove|web ?site|online|store|feedback|donate|donations?|report (?:a )?bugs?|rate|run|execute|macro|settings?|options|preferences|desktop background|wallpaper|copilot|cocreator|image creator|generative|generate|record|camera|microphone|minimi[sz]e|maximi[sz]e|restore|full ?screen|(keep|always) on top)s?\b|保存|另存|导出|导入|打印|扫描|打开|新建|加载|最近|关闭|退出|登录|注销|账户|帐户|分享|共享|发送|邮件|发布|上传|下载|同步|连接|购买|升级|更新|安装|激活|许可|重启|删除|移除|网站|在线|商店|反馈|运行|执行|宏|设置|选项|首选项|桌面背景|壁纸|生成|录制|相机|麦克风|最小化|最大化|还原|全屏|置顶|始终在最前/i;
/** Words of NEVER that mean something harmless here: what opens a part of the window, and a calculator's memory. */
const HARMLESS = /\b(open|close)(?= (the )?(navigation|history|memory|menu|pane|panel|side ?bar|flyout|list|drop-?down|more)\b)|\bstore(?=d?$)(?<=\bmemory store)|(打开|关闭)(?=导航|历史|内存|记忆|菜单|窗格|面板|列表|侧边)/gi;
export const mayPress = (name: string) => !!name.trim() && !NEVER.test(name.replace(HARMLESS, "")) && kindOf(name) === null;

/** Beside the names nobody presses here: keys that save, open, print, close, send, or belong to Windows. */
const FORBIDDEN_KEYS = /WIN|^ALT\+F4$|^F(1[0-2]|[1-9])$|^CTRL\+(SHIFT\+)?(S|O|P|N|W|T|Q|F4|ENTER|DELETE)$|^ALT\+(ENTER|SPACE|TAB)$|^SHIFT\+DELETE$|^CTRL\+(ALT|SHIFT)\+(DELETE|ESC)$|PRINT/;
const nameIn = (why: string): { name?: string } => { const m = why.match(/“([^”]+)”/) ?? why.match(/^stale-target: (.+?) is no longer/); return m ? { name: m[1] } : {}; };
const stale = (e: unknown) => /^stale-target/.test((e as Error).message ?? "");
export const reasonOf = (why: string) => /^stale-target/.test(why) ? "stale-target" : why.replace(/“[^”]*”/g, "…");
export const chord = (k: string) => k.toUpperCase().replace(/\s+/g, "").replace(/\+\+$/, "+PLUS").replace(/\+[-−–]$/, "+MINUS").replace(/CONTROL/, "CTRL").replace(/ESCAPE/, "ESC").split("+").filter(Boolean);
export const mayKey = (k: string) => { const c = chord(k); return c.length > 0 && c.length < 5 && !FORBIDDEN_KEYS.test(c.join("+")) && c.every(x => /^([A-Z0-9]|CTRL|ALT|SHIFT|ESC|ENTER|TAB|SPACE|BACKSPACE|DELETE|HOME|END|UP|DOWN|LEFT|RIGHT|PAGEUP|PAGEDOWN|PLUS|MINUS|EQUALS)$/.test(x)); };
/** It opens a part of the window, but does not say so of itself. */
const OPENS = /^((open|show|toggle) )?(the )?(navigation|menu|main menu|more|more options|application menu)( menu| pane| button)?$|^(打开|显示)?(导航|菜单|主菜单|更多|更多选项)(菜单|窗格)?$/i;
const sayingOf = (x: Thing) => [x.name, x.state, x.value].filter(Boolean).join(" · ");
const opener = (t: Thing) => (t.opens || t.state === "collapsed" || t.role === "menu item" && !t.via || t.role === "button" && OPENS.test(t.name)) && mayPress(t.name) && !/^(system|系统)$/i.test(t.name);
const PRESSED_ONLY = /^(button|menu item|list item|image|group|pane|window)$/;
const PRESSABLE = /button|menu item|list item|tab item|check box|radio button|combo box|tree item|hyperlink|app bar/;

export const HUES: Record<string, (r: number, g: number, b: number) => boolean> = {
  black: (r, g, b) => Math.max(r, g, b) < 70, white: (r, g, b) => Math.min(r, g, b) > 235, grey: (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) < 24 && r > 60 && r < 236,
  red: (r, g, b) => r > 120 && r - Math.max(g, b) > 60, green: (r, g, b) => g > 90 && g - Math.max(r, b) > 25, blue: (r, g, b) => b > 110 && b - r > 40 && b - g > 15, yellow: (r, g, b) => r > 180 && g > 160 && b < 130, orange: (r, g, b) => r > 190 && g > 80 && g < 190 && b < 110,
  purple: (r, g, b) => r > 70 && b > 90 && Math.min(r, b) - g > 30, pink: (r, g, b) => r > 190 && b > 120 && r - g > 40, brown: (r, g, b) => r > 80 && r < 200 && r > g && g > b && r - b > 40,
};
const far = (a: number[] | null, b: number[] | null) => a && b ? Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) : 0;
/** This much different from the paper is ink. */
const INK = 60;

/** Where a shape drawn from one corner to the other must have ink, and where it must have none. */
export function wanted(shape: Shape, way: Spot[], filled = false): { ink: Spot[]; bare: Spot[] } {
  const [a, b] = [way[0], way.at(-1)!], mix = (t: number): Spot => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ts = Array.from({ length: 13 }, (_, i) => .06 + i * .073);
  if (shape === "point") return { ink: [a], bare: [] };
  // Filled: not only where it was clicked.
  if (shape === "area") return { ink: [[0, 0], [.035, 0], [-.035, 0], [0, .035], [0, -.035]].map(([x, y]): Spot => [b[0] + x, b[1] + y]), bare: [] };
  const nx = -(b[1] - a[1]), ny = b[0] - a[0], len = Math.hypot(nx, ny) || 1, beside = (p: Spot, by: number): Spot => [p[0] + nx / len * by, p[1] + ny / len * by];
  if (shape === "line") return { ink: ts.map(mix), bare: [.2, .5, .8].flatMap(t => [beside(mix(t), .08), beside(mix(t), -.08)]) };
  if (shape === "drag") {
    const each = Math.max(3, Math.ceil(9 / Math.max(1, way.length - 1))), parts = way.slice(1).flatMap((p, i) => Array.from({ length: each }, (_, n) => (n + .5) / each).map((t): Spot => [way[i][0] + (p[0] - way[i][0]) * t, way[i][1] + (p[1] - way[i][1]) * t]));
    return { ink: parts, bare: parts.flatMap(p => [[p[0] + .11, p[1] + .13], [p[0] - .11, p[1] - .13]] as Spot[]).filter(q => parts.every(p => Math.hypot(p[0] - q[0], p[1] - q[1]) > .07)).slice(0, 8) };
  }
  const box = (x: number, y: number): Spot => [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * y], inner = [box(.5, .5), box(.35, .6), box(.62, .4)];
  const edge = shape === "rectangle" ? [.2, .4, .6, .8].flatMap(t => [box(t, 0), box(t, 1), box(0, t), box(1, t)]) : Array.from({ length: 16 }, (_, i) => box(.5 + .5 * Math.cos(i * Math.PI / 8), .5 + .5 * Math.sin(i * Math.PI / 8)));
  // An oval does not reach the corners; a rectangle does.
  const corners = [box(.04, .04), box(.96, .04), box(.04, .96), box(.96, .96)];
  return { ink: [...edge, ...(filled ? inner : [])], bare: [...(filled ? [] : inner), ...(shape === "ellipse" ? corners : [])] };
}

/** Ten buttons, one for each digit: by what they are called, or by the one figure in which their names inside of the program differ. */
export function padOf(all: Array<{ role: string; name?: string; id?: string; key?: string }>): boolean {
  const keys = all.filter(n => /button/.test(n.role)), by = new Map<string, Set<string>>();
  for (const n of keys) for (const t of [n.name?.trim() ?? "", (n as { automationId?: string }).automationId ?? ""]) { const m = /^(\D*)(\d+)(\D*)$/.exec(t); if (m) { const k = `${m[1]}#${m[3]}`; by.set(k, (by.get(k) ?? new Set()).add(m[2])); } }
  return [...by].some(([k, d]) => k === "#" ? [...d].filter(x => x.length === 1).length > 7 : d.size === 10 && [...d].every(x => x.length === 1));
}
/** A press by the program's own interface; nobody waits after it but who looks for what it did. `size`: for the frame around it. */
export const byInterface = (t: Thing): Record<string, unknown> => ({ type: "press_element", x: t.at[0], y: t.at[1], space: "screen", role: t.role, name: t.rel ? "" : t.name, id: t.id ?? "", ...(t.size ? { size: t.size } : {}), waitMs: 0 });
/** What the helper saw after an input. */
interface Seen { changed: boolean; stillMs: number }
const placed = (t: Thing) => `${t.role}|${t.name}|${t.id ?? ""}|${t.state ?? ""}|${t.at.join()}`;
interface Start { there?: Thing[]; told?: string; size?: number[]; width?: number; number?: number; numbers?: Map<string, number>; /** Pixels that were drawn before they had to go. */ ink?: number; texts: string[] }

/** A key that takes back, deletes, cuts, puts in, saves or chooses everything. */
const takes = (a: Record<string, unknown>) => a.type === "keypress" && /^(CTRL|META)\+Z$/.test((a.keys as string[]).join("+").toUpperCase());
/** What may change a text: what is typed, pressed or dragged, and keys other than those that only close, or go somewhere. */
const edits = (a: Record<string, unknown>) => !/^(move|wait|open|focus_app|scroll)$/.test(String(a.type)) && !(a.type === "keypress" && /^(ESC|ESCAPE|HOME|END|UP|DOWN|LEFT|RIGHT|PAGEUP|PAGEDOWN|CTRL\+(HOME|END))$/.test((a.keys as string[]).join("+").toUpperCase())) && !takes(a);
const changing = (a: Record<string, unknown>) => a.type === "keypress" && /^(?:(?:CTRL|SHIFT|ALT|META|WIN)\+)*(?:DELETE|DEL|BACKSPACE|INSERT)$|^(?:CTRL|META)\+(?:SHIFT\+|ALT\+)?[A-Z]$/.test((a.keys as string[]).join("+").toUpperCase());

export class Stage {
  things: Thing[] = [];
  /** The window made for this: nothing is done in another one. */
  window = 0;
  app = "";
  /** His windows: there before ours was opened. */
  private before = new Set<number | undefined>();
  /** What it looked like on the way, for Copy result. */
  log: Array<Record<string, unknown>> = [];
  constructor(readonly task: DesktopTask) {}

  /** Where the time goes, for Copy result and for making it faster. */
  papers = 0; cleanings = 0;
  /** For a task of his he is asked before anything is typed into a console; learning a program never does that. */
  asksConsole = false;
  readonly time = new Timeline();
  async rest(ms: number) { const at = performance.now(); await new Promise<void>(r => setTimeout(r, ms)); this.time.count("waits", performance.now() - at); }
  async ask<T>(op: string, p: Record<string, unknown> = {}, ms = 20_000): Promise<T> {
    if (this.task.final) throw new Halt("the task is over");
    const r = await this.counted(op, () => this.task.link.request<T>(op, p, ms)), tree = op === "observe" ? (r as { uiTree?: { private?: string[]; nodes?: Array<{ role: string; name?: string }> } }).uiTree : undefined;
    // What else is open there is no part of this: no word of it goes to a model. The helper leaves out what his task names.
    if (tree?.private?.length) { const his = new Set(tree.private); hideOpen(tree.private, (tree.nodes ?? []).flatMap(n => n.name && !his.has(n.name) && !/^(window|title bar|document|pane|edit)$/.test(n.role) ? [n.name] : [])); }
    return r;
  }
  /** What the helper waited itself is no work of the hand. */
  private async counted<T>(op: string, act: () => Promise<T>): Promise<T> {
    const at = performance.now();
    let still = 0;
    try { const r = await act(), a = r as { seen?: Seen | null; ms?: { look?: number } } | null; still = (op === "act" ? a?.seen?.stillMs : op === "batch" ? a?.ms?.look : 0) ?? 0; return r; }
    finally {
      const all = performance.now() - at, waits = Math.min(all, still);
      this.time.count(op === "act" || op === "batch" ? "hands" : op === "paper" ? "pictures" : "elements", all - waits);
      if (waits) this.time.count("waits", waits);
    }
  }
  /** The next input is over when something has changed and stands still, or nothing has within `mostMs`; the helper looks at the picture for that. */
  private watch: { mostMs?: number; expect?: "state" } | null = null;
  private seen: Seen | null = null;
  private async watched<T>(w: Stage["watch"], act: () => Promise<T>): Promise<T> { this.watch = w; try { return await act(); } finally { this.watch = null; } }
  /** Ctrl+Z, and what it takes back is gone. */
  private async takesBack() {
    if (this.view) return;
    await this.watched(this.pace === "brisk" ? { mostMs: 180 } : null, () => this.send({ type: "keypress", keys: ["CTRL", "Z"] })); if (!this.seen) await this.rest(180); }
  /** `brisk` while a program is learned: the mouse is there at once, and the frame around what is pressed shows what happens. */
  pace: "fast" | "brisk" = "fast";
  /** Pressed by the program's own interface in this run already, and it did what a press does: no way for the mouse. */
  readonly easy = new Set<string>();
  async send(...actions: Array<Record<string, unknown>>): Promise<void> {
    // What is open in a view may be his, and nobody knows what has the keyboard there: no key that changes something goes to it, whoever asks for it.
    if (this.view && actions.some(changing)) throw new Error("this key may change what is open in the view");
    if (!(await this.task.myTurn())) throw new Halt("the task is over");
    // His other texts stand in the same window: nothing is typed or pressed while one of them is in front.
    if (this.tab && !this.toTab && actions.some(a => a.type !== "move" && a.type !== "wait") && /^(away|gone)$/.test(await this.inTab())) throw new Error("another tab is in front");
    if (this.docs !== undefined && !this.tab && !this.toTab && actions.some(a => a.type !== "move" && a.type !== "wait")) throw new Lost("text", "a text of yours is in front");
    // Before the first thing that changes something, the program itself has proven that its page is empty, or he has said so. Not known is not empty.
    if (this.guarded && !this.proven && !this.toTab && actions.some(a => !/^(move|wait|open)$/.test(String(a.type)))) throw new Lost("unsure", UNSURE);
    if (this.his !== null && !this.toTab) {
      if (actions.some(takes)) return this.takeFromHis();
      if (actions.some(edits)) await this.onlyMine();
    }
    if (this.last) this.last.old = true;
    if (this.his !== null) for (const a of actions) if (a.type === "type") this.typed.push(String(a.text ?? ""));
    const w = this.watch;
    this.seen = null;
    const r = await this.counted("act", () => this.task.acts<{ status: string; reason?: string; seen?: Seen | null; results?: Array<{ error?: string }> }>({ actions, speed: this.pace, ...(w ? { until: "changed+still", ...w } : {}) }, 60_000, this.asksConsole));
    this.seen = r.seen && typeof r.seen.changed === "boolean" ? r.seen : null;
    const did = actions.filter(edits).reduce((n, a) => n + (a.type === "type" ? String(a.text ?? "").length : 1), 0);
    // It broke off half way: so many may have been made.
    if (this.his !== null && !this.toTab && r.status !== "completed") this.left += did;
    if (r.status === "interrupted" || r.status === "paused") throw new Interrupted("you took the mouse or the keyboard");
    if (r.status !== "completed") {
      const why = r.results?.map(x => x.error).find(Boolean) ?? r.reason ?? r.status, done = Math.max(0, r.results?.findIndex(x => x.error) ?? 0);
      // Something it pressed opened another program, which is in front now: nothing was done there. Its own window comes back, and it is done there.
      if (/is not one of the apps allowed/.test(why) && !this.returning && !actions.some(a => a.type === "open")) {
        this.returning = true;
        try { this.say("led outside", { why }); await this.comeBack(); return await this.send(...actions.slice(done)); } finally { this.returning = false; }
      }
      throw new Error(why);
    }
    if (this.his !== null && actions.some(edits)) { const one = await this.theOne(), was = this.lastText; if (one) this.lastText = one.text; /* What left his text alone, a click or a menu, is nothing to take back. */ if (!one || one.text !== was || one.look !== this.hisLook) this.left += did; }
  }
  private returning = false;
  async windows() { return (await this.ask<{ windows: Array<{ window?: number; app: string; title?: string; front?: boolean; minimized?: boolean }> }>("own.windows", {}, 15_000)).windows.filter(w => w.window !== undefined); }
  /** Where the paper was before anything was on it: a line over all of it, or a fill, makes two of it to the eye. It goes along with its window. */
  private kept: { window: number[]; paper: number[]; colour: number[] | null } | null = null;
  async keepPaper() { this.kept = null; const p = await this.paper(); this.kept = p.paper ? { window: p.window, paper: p.paper, colour: p.colour } : null; }
  async paper(points: number[][] = [], more: { keep?: true; figures?: "new" } = {}): Promise<Paper> { const none: Paper = { window: [], app: "", scale: 1, paper: null, colour: null, at: [] }; if (this.flat) return none; const p = await this.ask<Paper>("paper", { points, ...more }).catch(() => none), k = this.kept; return k && p.window.length && p.window[2] === k.window[2] && p.window[3] === k.window[3] ? { ...p, paper: [k.paper[0] + p.window[0] - k.window[0], k.paper[1] + p.window[1] - k.window[1], k.paper[2], k.paper[3]], colour: k.colour } : p; }
  /** A calm part of a window looks like paper; with buttons on it, it is none. */
  flat = false;
  private async isPaper() {
    this.flat = false;
    const p = (await this.paper()).paper;
    if (!p) return;
    const on = (await this.look()).filter(t => t.at[0] > p[0] && t.at[0] < p[0] + p[2] && t.at[1] > p[1] && t.at[1] < p[1] + p[3]);
    // Nor is one that has words the program itself names, or a field to write in: a display, an editor.
    this.flat = on.filter(t => PRESSABLE.test(t.role)).length > 1 || on.some(t => /^(text|edit|document)$/.test(t.role) && (t.name.trim() || t.value !== undefined));
  }

  /** PKM's own tab in a window where he has others: its place, and the names of his. */
  private tab: { at: number; his: string[]; row: number } | null = null;
  private toTab = false;
  /** Where his documents have their tabs: known as long as this window is used, also while PKM has no tab of its own. */
  private docs?: number;
  /** The row of documents: tabs of which the chosen one gives the window its title. Tabs of a ribbon or a dialog do not. */
  private async tabs(row?: number): Promise<Array<{ name: string; on: boolean; at: number[]; row: number }>> {
    const all = (await this.task.elements()).filter(n => n.role === "tab item" && n.at).map(n => ({ name: n.name.trim(), on: (n as { state?: string }).state === "selected", at: [n.at!.x, n.at!.y], row: Math.round(n.at!.y / 12) }));
    if (row !== undefined) return all.filter(t => Math.abs(t.row - row) <= 1);
    const title = ((await this.windows()).find(w => w.window === this.window)?.title ?? "").split(/ [-–—] /)[0].replace(/^[*●•\s]+/, "").trim().toLowerCase();
    const its = title ? all.find(t => t.on && t.name.toLowerCase().includes(title)) : undefined;
    return its ? all.filter(t => Math.abs(t.row - its.row) <= 1) : [];
  }
  /** `none`: no tabs are to be seen now, a box of the program stands before them. */
  private async inTab(): Promise<"yes" | "away" | "gone" | "none"> {
    const { at, his, row } = this.tab!, all = await this.tabs(row);
    if (!all.length) return "none";
    return all.length <= at || his.slice(0, at).some((n, i) => all[i].name !== n) ? "gone" : all[at].on ? "yes" : "away";
  }
  /** An empty tab of its own in this window, by Ctrl+N; the others are not touched. False: this program has no tabs, or gave none. */
  private async ownTab(): Promise<boolean> {
    const was = this.toTab; this.toTab = true;
    try { return await this.newTab(); } finally { this.toTab = was; }
  }
  private async newTab(): Promise<boolean> {
    this.tab = null;
    const his = await this.tabs();
    if (!his.length) return false;
    this.docs = his[0].row;
    const there = new Set((await this.windows()).map(w => w.window));
    const key = (...keys: string[]) => this.send({ type: "keypress", keys }).then(() => true);
    // The button beside the last tab, whatever it is called; not one of the title bar farther right.
    const beside = async () => {
      type Sized = { size?: number[] };
      const all = await this.task.elements(), last = all.filter(n => n.role === "tab item" && n.at && Math.abs(Math.round(n.at.y / 12) - his[0].row) <= 1).sort((a, b) => b.at!.x - a.at!.x)[0], edge = last?.at && (last as Sized).size ? last.at.x + (last as Sized).size![0] / 2 : null;
      const b = edge === null ? undefined : all.filter(n => /button/.test(n.role) && n.at && Math.abs(n.at.y - last.at!.y) < 14 && n.at.x > edge && n.at.x < edge + 60).sort((a, b) => a.at!.x - b.at!.x)[0];
      if (b) await this.send({ type: "click", x: b.at!.x, y: b.at!.y, space: "screen" });
      return !!b;
    };
    // With other tabs beside it, a new one never replaces what is open: Ctrl+N, its button, a new window.
    for (const way of [() => key("CTRL", "N"), beside, () => key("CTRL", "SHIFT", "N")]) if (await way()) { const got = await this.gave(his, there); if (got !== null) return got; }
    return false;
  }
  /** What came of it: true an empty one, false one with something in it, null nothing. */
  private async gave(his: Array<{ name: string; row: number }>, there: Set<number | undefined>): Promise<boolean | null> {
    for (const end = Date.now() + 3000; Date.now() < end; await this.rest(150)) {
      const other = (await this.windows()).find(w => !there.has(w.window) && w.app.toLowerCase() === this.app.toLowerCase());
      if (other) { this.docs = undefined; this.window = other.window!; await this.settled(); return !(await this.text()); }
      const now = await this.tabs(his[0].row), at = now.findIndex(t => t.on);
      if (now.length !== his.length + 1 || at < 0) continue;
      const names = now.filter((_, i) => i !== at).map(t => t.name);
      if (names.join("\n") !== his.map(t => t.name).join("\n") || await this.text()) return false;
      this.tab = { at, his: names, row: his[0].row };
      this.last = null;
      this.say("a tab of its own", { at, beside: his.length });
      return true;
    }
    return null;
  }
  /**
   * After he was asked: whether the window that is in front now is an empty one, and then it is the one to work in. `fresh`: only a window that was not there when
   * it began. Nothing is pressed and nothing is told of what stands in it.
   */
  async found(fresh: boolean, seen: Set<number | undefined>): Promise<boolean> {
    const was = [this.window, this.app, this.tab, this.docs] as const, all = await this.windows().catch(() => []), own = all.filter(w => !w.minimized && (w.app.toLowerCase() === (this.app || this.asked).toLowerCase() || !this.app && !this.before.has(w.window)));
    const w = own.find(w => !seen.has(w.window)) ?? (fresh ? undefined : own.find(w => w.front) ?? own[0]);
    if (!w) return false;
    [this.window, this.app, this.tab, this.docs, this.last] = [w.window!, w.app, null, undefined, null];
    try {
      if (fresh || !(await this.text())) {
        const row = await this.tabs(), at = row.findIndex(t => t.on);
        if (row.length > 1 && at >= 0) { this.docs = row[0].row; this.tab = { at, his: row.filter((_, i) => i !== at).map(t => t.name), row: row[0].row }; }
        this.firstSize = null; this.last = null;
        await this.settled(3000);
        if (fresh || !(await this.prove())) { this.say("found one", { window: w.window }); return true; }
      }
    } catch (error) { if (this.task.final) throw error; }
    [this.window, this.app, this.tab, this.docs] = was; this.last = null;
    return false;
  }
  /** A page to write in, by the list of all texts: one without a name is in no list of controls. */
  hasPage = async () => ((await this.texts()).texts ?? []).some(t => !t.fixed && (t.role === "document" || t.role === "edit" && t.rect[3] > 60));
  /** Something it pressed opened another program (its help, a web page): that one is left as it is, and PKM's window comes to the front again. */
  async comeBack() { await this.ask("act", { actions: [{ type: "focus_app", app: this.app }], speed: "fast" }, 20_000).catch(() => undefined); await this.rest(300); this.last = null; }
  /** Its window is not there any more. */
  gone = async () => !(await this.own());
  /** The place of a view that says nothing of itself, in a program without a page of its own. */
  view: number[] | null = null;
  /** He has said that its view may be tried. */
  mayView = false;
  /** Names of what is drawn without one, from their tips: by kind and place in the window. */
  private readonly tipped: Array<{ role: string; rel: [number, number]; name: string; keys?: string }> = [];
  /**
   * Icons that say no name: the pointer rests on each, and what its tip says is its name from then on. Nothing is pressed. Known ones are not asked again.
   */
  async tips(said: (n: number, of: number) => void = () => undefined, most = 70): Promise<number> {
    const all = await this.elements(), home = this.corner(all), named = all.filter(n => n.at && n.name?.trim() && PRESSABLE.test(n.role)), known = (n: (typeof all)[number]) => !!this.tipOf(n, home);
    const some = all.filter(n => n.at && !n.name?.trim() && PRESSABLE.test(n.role) && !known(n) && !named.some(m => Math.abs(m.at!.x - n.at!.x) < 5 && Math.abs(m.at!.y - n.at!.y) < 5)).slice(0, most);
    if (some.length < 2) return 0;
    let was = "", got = 0, none = 0, slow = 0;
    for (const [i, n] of some.entries()) {
      said(i + 1, some.length);
      await this.send({ type: "move", x: n.at!.x, y: n.at!.y, space: "screen" });
      const from = Date.now(), most = got > 1 ? Math.min(1600, Math.max(700, slow * 2)) : 1600;
      let tip = "", old = false;
      while (!tip && Date.now() - from < most) { await this.rest(40); const t = (await this.ask<{ tip?: string | null }>("tries.tip", {}, 5000).catch(() => ({ tip: null }))).tip?.split("\n")[0].trim() ?? ""; if (t && t !== was) tip = t; else if (t) { old = true; if (Date.now() - from > 900) tip = t; } else old = false; }
      // The tip of the one before stays for a moment; when it stays for good, both have the same.
      if (!tip) { if (++none > 7 && !got) break; continue; }
      if (!old || tip !== was) slow = Math.max(slow, Date.now() - from);
      was = tip; got++;
      const keys = /\s*[([]([^()[\]]{1,18})[)\]]\s*$/.exec(tip), name = clean(keys && tip.length > keys[0].length ? tip.slice(0, keys.index) : tip, 80);
      const twins = this.tipped.filter(o => o.name.replace(/ \d+$/, "") === name).length;
      this.tipped.push({ role: n.role, rel: [n.at!.x - home[0], n.at!.y - home[1]], name: twins ? `${name} ${twins + 1}` : name, ...(keys ? { keys: keys[1] } : {}) });
    }
    this.last = null;
    this.say("names from tips", { asked: some.length, got, ms: slow });
    return got;
  }
  /** Names of an earlier run, by their places. */
  know(elements: Array<Partial<Thing>>) { for (const t of elements) if (t.rel && t.role && t.name && !this.tipped.some(o => o.role === t.role && o.rel.join() === t.rel!.join())) this.tipped.push({ role: t.role, rel: t.rel, name: t.name }); }
  private corner(all: Array<{ role: string; at?: { x: number; y: number }; size?: unknown }>): [number, number] { const w = all.find(n => n.role === "window" && n.at), s = w?.size as [number, number] | undefined; return w ? [w.at!.x - (s?.[0] ?? 0) / 2, w.at!.y - (s?.[1] ?? 0) / 2] : [0, 0]; }
  private tipOf(n: { role: string; at?: { x: number; y: number } }, home: [number, number]) {
    const x = n.at!.x - home[0], y = n.at!.y - home[1], near = (r: number[]) => Math.abs(r[0] - x) < 5 && Math.abs(r[1] - y) < 5;
    return this.tipped.find(t => t.role === n.role && near(t.rel)) ?? this.things.find((t): t is Thing & { rel: [number, number] } => !!t.rel && t.role === n.role && near(t.rel));
  }
  /** For a run that tries things out: nothing is changed before `prove`. */
  guarded = false;
  private proven = false;
  /** He said that it is empty. */
  heSays() { this.proven = true; this.say("empty", { by: "you" }); }
  async texts(): Promise<{ window: number[]; texts: Text[] | null }> { return this.ask<{ window: number[]; texts: Text[] | null }>("texts").catch(e => { if (this.task.final) throw e; return { window: [], texts: null }; }); }
  /**
   * That nothing is in the window yet, by what the program itself says: every text of it is read whole, every point of its paper is compared, and an area that says
   * nothing of itself is not known. Null: proven. No model is asked, and no word of it leaves this function.
   */
  async prove(): Promise<string | null> {
    this.proven = false; this.view = null;
    // Many programs draw their tool under the pointer.
    await this.aside(true).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; });
    const full = await this.isEmpty(true), got = await this.texts(), own = !this.before.has(this.window);
    const all = ((await this.ask<{ uiTree?: { nodes: Array<{ id: string; parent?: string; role: string; name?: string; value?: string; on?: { width: number; height: number } }> } }>("observe", { quick: true, uiTree: { maxNodes: 900, depth: 25, places: true } }).catch(() => ({ uiTree: undefined }))).uiTree?.nodes ?? []);
    // A system that has no list of its texts: those of the tree, as long as they are told to their end.
    const root = all[0]?.on as { x?: number; y?: number; width: number; height: number } | undefined, window = got.window.length ? got.window : root ? [root.x ?? 0, root.y ?? 0, root.width, root.height] : [];
    const texts = got.texts ?? (all.length ? all.filter(n => /^(document|edit)$/.test(n.role)).map((n): Text => ({ role: n.role, name: "", rect: n.on ? [0, 0, n.on.width, n.on.height] : [0, 0, 0, 0], text: n.value === undefined ? null : n.value.length < 200 ? n.value : "…" })) : null);
    const area = (r: number[]) => r[2] * r[3], whole = window.length ? area(window) : 0, editor = (t: Text) => !(t.fixed && own) && (t.role === "document" || t.rect[3] > 60 && area(t.rect) > whole * .15);
    let dumb: typeof all = [];
    const why = await (async (): Promise<string | null> => {
      // The list of texts says more than the tree: also whose they are.
      if (full && !(full === TEXT && got.texts)) return full;
      if (!texts) return UNSURE;
      if (!whole || all.filter(n => PRESSABLE.test(n.role)).length < 3) return UNSURE;
      const editors = texts.filter(editor), left = texts.filter(t => !editor(t) && !t.fixed && t.text?.trim());
      if (editors.some(t => t.text?.trim())) return TEXT;
      // An even area that is a field of the program is no paper: a display, an editor.
      // A pad of digits stands for a number, whatever even area is above it.
      const pad = padOf(all);
      if (pad) this.flat = true;
      const p0 = this.flat ? null : (await this.paper()).paper;
      if (p0 && editors.some(t => t.rect[2] > p0[2] * .8 && t.rect[3] > p0[3] * .5 && t.rect[2] < p0[2] * 1.4)) this.flat = true;
      if (editors.some(t => typeof t.text !== "string")) return UNSURE;
      // A small field of a new window has what the program itself put there (a font, a size); in one that was there before it may be his.
      if (!own && left.length) return TEXT;
      const parents = new Set(all.map(n => n.parent));
      dumb = all.filter(n => (/^(pane|custom|image|group)$/.test(n.role) || n.role === "window" && !!n.parent) && !parents.has(n.id) && !!n.on && n.on.width * n.on.height > whole * .25);
      const told = dumb.map(n => n.on as unknown as { x: number; y: number; width: number; height: number }).sort((a, b) => b.width * b.height - a.width * a.height)[0], big = told ?? (own && !pad && !editors.length ? await this.hole(all as never, window) : undefined), q1 = this.flat ? null : await this.paper(), p1 = q1?.paper && (q1.colour?.every(c => c > 247) || q1.paper[2] * q1.paper[3] > big?.width * big?.height * .4) ? q1.paper : null;
      // A large view, and no paper in it: a white list beside it is none, a sheet that lies half in it is one.
      const both = p1 && big ? Math.max(0, Math.min(p1[0] + p1[2], big.x + big.width) - Math.max(p1[0], big.x)) * Math.max(0, Math.min(p1[1] + p1[3], big.y + big.height) - Math.max(p1[1], big.y)) : 0;
      if (own && big && !pad && !editors.length && !(p1 && both > .5 * Math.min(p1[2] * p1[3], big.width * big.height))) { this.flat = true; this.view = [big.x, big.y, big.width, big.height]; return this.mayView ? null : VIEW; }
      if (!this.flat) {
        const p = await this.ask<Paper & { ink?: number | null }>("paper", { points: [], ink: true }).catch(() => null);
        if (p?.paper) { this.say("paper", { ink: p.ink }); return typeof p.ink === "number" ? p.ink ? DRAWN : null : UNSURE; }
      }
      return dumb.length || !own && !editors.length ? UNSURE : null;
    })();
    this.proven = why === null;
    this.say(why ? "not empty" : "empty", { ...(why ? { why, areas: dumb.slice(0, 3).map(n => n.role) } : {}), fields: (texts ?? []).slice(0, 4).map(t => [t.role, ...t.rect].join(" ")), own, texts: got.texts?.length ?? null, of: all.length, flat: this.flat });
    return why;
  }
  /** The largest part of the window that no element of it says anything of, when something is drawn there. */
  private async hole(all: Array<{ id: string; parent?: string; role: string; on?: { x: number; y: number; width: number; height: number } }>, [x, y, w, h]: number[]) {
    const parents = new Set(all.map(n => n.parent)), C = 24, R = 16, cw = w / C, ch = h / R, full = Array.from({ length: R }, () => Array<boolean>(C).fill(false));
    for (const n of all) if (n.on && !parents.has(n.id) && n.on.width * n.on.height < w * h * .25) for (let r = Math.max(0, Math.floor((n.on.y - y) / ch)); r < Math.min(R, Math.ceil((n.on.y + n.on.height - y) / ch)); r++) for (let c = Math.max(0, Math.floor((n.on.x - x) / cw)); c < Math.min(C, Math.ceil((n.on.x + n.on.width - x) / cw)); c++) full[r][c] = true;
    let best = { n: 0, r: 0, c: 0, h: 0, w: 0 };
    const high = Array<number>(C).fill(0);
    for (let r = 0; r < R; r++) { for (let c = 0; c < C; c++) high[c] = full[r][c] ? 0 : high[c] + 1; for (let c = 0; c < C; c++) for (let k = c, low = R; k < C && high[k]; k++) { low = Math.min(low, high[k]); if (low * (k - c + 1) > best.n) best = { n: low * (k - c + 1), r: r - low + 1, c, h: low, w: k - c + 1 }; } }
    if (best.n < C * R * .3) return undefined;
    const at = { x: Math.round(x + best.c * cw) + 2, y: Math.round(y + best.r * ch) + 2, width: Math.round(best.w * cw) - 4, height: Math.round(best.h * ch) - 4 }, r = await this.ask<{ part: unknown }>("view", { at: [at.x, at.y, at.width, at.height] }).catch(() => null);
    return r?.part ? at : undefined;
  }
  windowsNow = async () => new Set((await this.windows().catch(() => [])).map(w => w.window));
  /** Which program was asked for. */
  private asked = "";
  /** He said: use this one. His words stay here: the look tells only what PKM typed, and whether his are as they were. */
  private his: string | null = null;
  private hisLook = "";
  private typed: string[] = [];
  private title = "";
  /** So many changes PKM made in his text at most: never more of them are taken back. */
  private left = 0;
  /** His text with PKM's changes, as it was after the last of them: another one now is his own typing. */
  private lastText: string | null = null;
  /** He handed this window over. */
  get handed() { return this.his !== null; }
  /** He goes on in another window: this one stays as it is. */
  elsewhere() { this.his = null; this.left = 0; this.lastText = null; this.proven = false; }
  /** His whole text, as it was before the first key. It stays in memory. */
  get copy(): string | null { return this.his; }
  private async onlyMine(): Promise<void> {
    let one = await this.theOne();
    if (!one || this.lastText === null || one.text === this.lastText || one.text === this.his) return;
    // The program itself may still have been at it.
    await this.rest(250); one = await this.theOne();
    if (one && one.text !== this.lastText && one.text !== this.his) { this.lastText = one.text; this.left = 0; this.say("he wrote in it", {}); throw new Lost("text", "you wrote in it, too"); }
  }
  /** One change of PKM's is taken back in his text: not when it is his again, not more of them than there were, and not when he wrote in it himself. */
  private async takeFromHis(): Promise<void> {
    const one = await this.theOne();
    if (!one || one.text === this.his && one.look === this.hisLook || this.left <= 0) return;
    await this.onlyMine();
    this.left--;
    const r = await this.task.acts<{ status: string }>({ actions: [{ type: "keypress", keys: ["CTRL", "Z"] }], speed: this.pace }, 60_000, this.asksConsole);
    if (r.status === "interrupted" || r.status === "paused") throw new Interrupted("you took the mouse or the keyboard");
    await this.rest(60); this.last = null;
    const now = await this.theOne(); if (now) this.lastText = now.text;
  }
  /** The one text of his in this window, when it can be known afterwards whether it is as it was: read to its end, and all of it looks the same. */
  private async theOne(): Promise<{ text: string; look: string } | null> {
    const full = ((await this.texts()).texts ?? []).filter(t => t.role === "document" && t.text !== ""), one = full.length === 1 ? full[0] : null;
    return one && typeof one.text === "string" && one.text.trim() && typeof one.look === "string" ? { text: one.text, look: one.look } : null;
  }
  usable = async () => !!(await this.theOne().catch(() => null));
  async use(): Promise<boolean> {
    const one = await this.theOne();
    if (!one) return false;
    [this.his, this.hisLook] = [one.text, one.look]; this.left = 0; this.lastText = one.text;
    this.title = ((await this.windows()).find(w => w.window === this.window)?.title ?? "").split(/ [-–—] /)[0].replace(/^[*●•\s]+/, "").trim();
    this.last = null; this.docs = undefined; this.tab = null; this.proven = true;
    await this.ask("keep.allow", { front: true });
    this.say("empty", { by: "you", use: true });
    await this.isPaper();
    return true;
  }
  private hide(v: string, look?: string | null): string {
    const his = this.his!;
    if (v === his) return look === this.hisLook ? "" : "(it looks different)";
    let a = 0, b = 0;
    while (a < his.length && a < v.length && his[a] === v[a]) a++;
    while (b < his.length - a && b < v.length - a && his[his.length - 1 - b] === v[v.length - 1 - b]) b++;
    const mine = v.slice(a, v.length - b), whole = a + b === his.length;
    return whole && this.typed.some(t => t.includes(mine.trim())) ? mine : `(${v.length} letters)`;
  }
  /** Whether a name tells something of his: his document's name, or a piece of its text. */
  private tells = (name: string) => { const n = name.trim(); return this.title.length > 2 && n.includes(this.title) || n.length > 3 && this.his!.includes(n) && /\s|\d{3}|@/.test(n) || n.length > 11 && n.split(/[\n]/).some(l => l.length > 11 && this.his!.includes(l)); };
  /** At the end his text has to be as it was, every letter and how it looks; when it is not, that is said. */
  async putBack(): Promise<boolean> {
    if (this.his === null) return true;
    const is = async () => { const one = await this.theOne(); return one?.text === this.his && one?.look === this.hisLook; };
    for (let n = this.left; n > 0 && this.left > 0 && !(await is()); n--) { await this.send({ type: "keypress", keys: ["CTRL", "Z"] }); await this.rest(60); }
    return is();
  }
  /** Its own tab is emptied and closed when PKM is done; an empty one asks for no saving. Whatever is not certain stays as it is. */
  async leaveTab() {
    if (!this.tab || await this.inTab() !== "yes") return;
    const all = (await this.tabs(this.tab.row)).length;
    if (await this.text()) {
      const doc = (await this.look()).find(t => t.role === "document");
      if (!doc) return;
      await this.send({ type: "click", x: doc.at[0], y: doc.at[1], space: "screen" });
      await this.send({ type: "keypress", keys: ["CTRL", "A"] });
      await this.send({ type: "keypress", keys: ["DELETE"] });
      await this.rest(200);
    }
    if (await this.text() || await this.inTab() !== "yes") return;
    await this.send({ type: "keypress", keys: ["CTRL", "W"] });
    await this.rest(300);
    this.say("its own tab is closed", { of: all, now: (await this.tabs(this.tab.row)).length });
    this.tab = null;
  }
  /** Asked of the tree itself: the look leaves out what is his. */
  private text = async () => (await this.task.elements()).some(n => n.role === "document" && !!n.value?.trim());
  /** Back to its own tab after a trial that left it; when it is gone, another empty one. */
  private async backToTab() {
    const is = this.tab ? await this.inTab() : "yes";
    if (is === "yes" || is === "none") return;
    this.toTab = true;
    try {
      if (is === "away") { const [x, y] = (await this.tabs(this.tab!.row))[this.tab!.at].at; await this.send({ type: "click", x, y, space: "screen" }); await this.rest(200); if (await this.inTab() === "yes") return; }
      if (!(await this.ownTab())) throw new Lost("text", "PKM's own tab is gone. It did nothing in yours.");
    } finally { this.toTab = false; }
  }

  /** A new window of the program, else an empty tab of its own, or why there is none: a document of his that is open is never touched. */
  /** In front again: he was elsewhere meanwhile, to say something or to fetch a picture. */
  async ahead(): Promise<void> {
    if (!this.window || (await this.windows()).some(w => w.front && w.window === this.window)) return;
    await this.send({ type: "focus_app", app: this.app });
    await this.settled();
  }
  async open(name: string, ms = 15_000): Promise<void> {
    const app = this.task.opens?.[name.toLowerCase()] ?? name;
    this.tab = null; this.docs = undefined; this.asked = app; this.his = null; this.proven = false;
    const all = await this.windows(), before = this.before = new Set(all.map(w => w.window)), his = all.filter(w => w.app.toLowerCase() === app.toLowerCase()), tabbed = Date.now() + 2500;
    let asked = false;
    this.papers++; this.kept = null;
    await this.send({ type: "open", app });
    for (const end = Date.now() + ms; ; await this.rest(250)) {
      const now = await this.windows(), mine = now.find(w => !before.has(w.window) && (w.front || now.length === 1)) ?? (Date.now() > end - ms * .6 ? now.find(w => !before.has(w.window)) : undefined);
      if (mine) { this.firstSize = null; this.window = mine.window!; this.app = mine.app; await this.settled(); if (await this.text() && await this.mayBeHis() && !(await this.ownTab())) throw new Lost("text", "it came up with something of yours in it"); return; }
      // It came to the front, with his texts in it, and there is no new window.
      const front = now.find(w => w.front && his.some(h => h.window === w.window));
      if (!asked && front && Date.now() > Math.min(tabbed, end - 1000)) {
        asked = true; this.firstSize = null; this.window = front.window!; this.app = front.app;
        await this.settled();
        if (await this.ownTab()) return;
      }
      if (asked) throw new Lost("text", "it opened no new window: it is open already, with something of yours in it");
      if (Date.now() > end) throw new Lost("none", "it opened no window");
    }
  }
  /** Until the window stands still: its picture is there before it says what is in it, and what is judged then is judged wrongly. */
  async settled(ms = 8000) {
    await this.rest(150);
    let was = -1, same = 0;
    for (const end = Date.now() + ms; Date.now() < end; await this.rest(150)) {
      await this.own();
      const all = await this.look().catch(() => [] as Thing[]), dumb = await this.elements().then(l => l.filter(x => PRESSABLE.test(x.role) && !x.name?.trim()).length, () => 0), n = all.length + dumb;
      // The three buttons of a title bar are not its content.
      same = n === was && dumb + all.filter(t => PRESSABLE.test(t.role) || /^(text|edit|document|slider)$/.test(t.role)).length > 4 ? same + 1 : 0;
      was = n;
      if (same >= 1) return;
    }
    this.say("not settled", { things: was });
  }
  /** `first`: a window just opened; whether it has paper at all is found out once. */
  async isEmpty(first = false): Promise<string | null> {
    if (first) await this.isPaper();
    const p = await this.paper();
    if (p.paper) { const [x, y, w, h] = p.paper, grid = [.1, .3, .5, .7, .9].flatMap(i => [.1, .3, .5, .7, .9].map(j => [Math.round(x + w * i), Math.round(y + h * j)])), { at, colour } = await this.paper(grid); 
      if (!at.some(c => far(c, colour) > INK)) return null;
      // An even area with something on it is a paper only when the program has a canvas there; else it is just how this window looks.
      if (!first || this.canvases(p.paper, await this.look()).length) return DRAWN;
      this.say("an even area, no paper", { paper: p.paper, colour, at: at.map(c => c?.join() ?? "").join(" ") });
      this.flat = true;
    }
    // The tree itself is asked: the look leaves out what is his, and would call his text an empty one.
    if (this.his !== null) return null;
    return await this.text() || (await this.look()).some(t => t.role === "edit" && t.value?.trim()) ? TEXT : null;
  }

  /** Something was done on the paper: the pointer is still on it, and many programs draw their tool under it. */
  private over = false;
  /** `anyway`: also when nothing was done yet; he may have left it there. */
  async aside(anyway = false) {
    if (!this.over && !anyway) return;
    this.over = false;
    const { paper: r, window: w } = await this.paper();
    if (!r || w.length < 4) return;
    const to = [[r[0] - 12, r[1] + r[3] / 2], [r[0] + r[2] / 2, r[1] + r[3] + 12], [r[0] + r[2] + 12, r[1] + r[3] / 2]].find(([x, y]) => x > w[0] + 6 && y > w[1] + 6 && x < w[0] + w[2] - 6 && y < w[1] + w[3] - 6);
    if (to) { await this.send({ type: "move", x: Math.round(to[0]), y: Math.round(to[1]), space: "screen" }); await this.rest(80); }
  }
  private firstSize: number[] | null = null;
  /** Before each trial: the paper is proven to be empty, and as large as at the start. False: it cannot be made so in this window. */
  ready(plan: Plan): Promise<boolean> { return this.time.during("ready", () => this.readied(plan)); }
  private async readied(plan: Plan): Promise<boolean> {
    await this.backToTab();
    await this.home();
    if (!(await this.reach())) return false;
    await this.normal();
    if (this.flat) return true;
    const p = await this.paper();
    if (!p.paper) return true;
    this.firstSize ??= p.paper;
    if (Math.abs(p.paper[2] - this.firstSize[2]) > 3 || Math.abs(p.paper[3] - this.firstSize[3]) > 3) return false;
    const spots = this.places(plan);
    for (let n = 0; n < 9; n++) {
      if (await this.bare(spots)) return true;
      if (n < 8) await this.takesBack();
    }
    return false;
  }
  /** Everything these steps draw, not only the last of it. */
  private places = (plan: Plan): Spot[] => [...plan.before ?? [], ...plan.steps].flatMap(s => "drag" in s ? wanted("drag", s.drag).ink : "point" in s ? wanted("area", [s.point]).ink : []);
  private async bare(spots: Spot[]): Promise<boolean> {
    await this.aside();
    const p = await this.paper();
    if (!p.paper) return true;
    const r = await this.paper(spots.map(s => this.spot(p, s)));
    return !r.at.some(c => far(c, r.colour) > INK) && (await this.isEmpty()) === null;
  }

  /** What is in the window now; names, never pictures. */
  async elements() { const at = performance.now(); try { return await this.task.elements(); } finally { this.time.count("elements", performance.now() - at); } }
  async look(): Promise<Thing[]> {
    // Asked again before anything was done: the same answer, without a second look.
    if (this.last && !this.last.old && Date.now() - this.last.at < 120) return this.last.things;
    const at = Date.now(), things = await this.see(), ms = Date.now() - at;
    this.looks.n++; this.looks.ms += ms; this.looks.most = Math.max(this.looks.most, ms); this.looks.things = things.length;
    this.last = { at: Date.now(), things, old: false };
    return things;
  }
  /** What is there when it is so and stands still: the same in two looks. At the latest after `ms`, whatever is there then. */
  private async until(ms: number, so: (all: Thing[]) => boolean): Promise<Thing[]> {
    for (let end = performance.now() + ms, was = ""; ;) {
      await this.rest(Math.max(1, Math.min(30, end - performance.now())));
      if (this.last) this.last.old = true;
      const all = await this.look(), is = all.map(placed).join("\n");
      if (performance.now() >= end || is === was && so(all)) return all;
      was = is;
    }
  }
  /** Reads of the whole window: how many, how long together, the longest. */
  readonly looks = { n: 0, ms: 0, most: 0, things: 0 };
  last: { at: number; things: Thing[]; /** Something was done since. */ old: boolean } | null = null;
  private async see(): Promise<Thing[]> {
    // The names of his other tabs are his: they are no part of the program.
    const row = this.docs, seen = await this.elements(), mine = this.his !== null ? (await this.texts()).texts?.find(t => t.role === "document") : undefined, near = (n: (typeof seen)[number]) => row !== undefined && n.role === "tab item" && !!n.at && Math.abs(Math.round(n.at.y / 12) - row) <= 1;
    // While another tab is in front, what stands there is his: that it is so is known, its words are not read.
    const tabs = seen.filter(near).sort((a, b) => a.at!.x - b.at!.x), his = row !== undefined && tabs.length > 0 && (!this.tab || (tabs[this.tab.at] as { state?: string } | undefined)?.state !== "selected");
    const nodes = seen.filter(n => !near(n) && !(his && n.role === "text") && !(this.his !== null && this.tells(n.name ?? ""))).map(n => his && n.value !== undefined ? { ...n, value: undefined } : this.his !== null && n.role === "document" ? { ...n, value: typeof mine?.text === "string" ? this.hide(mine.text, mine.look) : "(not read)" } : n), byId = new Map(nodes.map(n => [n.id, n]));
    const groupOf = (n: (typeof nodes)[number]) => { for (let p = n.parent ? byId.get(n.parent) : undefined, i = 0; p && i < 12; p = p.parent ? byId.get(p.parent) : undefined, i++) if (/^(group|tool bar|menu bar|tab|list|tree)$/.test(p.role) && p.name.trim()) return { group: clean(p.name, 60) }; return {}; };
    const home = this.corner(seen);
    const from = (n: (typeof nodes)[number]) => { const t = !n.name?.trim() && n.at && PRESSABLE.test(n.role) ? this.tipOf(n, home) : undefined; return t ? { name: t.name, rel: t.rel } : { name: clean(n.name, 80) }; };
    // A tip says something of the control under the pointer; it is no part of the window.
    return nodes.filter(n => n.at && n.role !== "tool tip" && (n.name || n.value || from(n).name)).map(n => ({ k: "", ...groupOf(n), role: n.role, ...from(n), ...((n as { automationId?: string }).automationId ? { id: (n as { automationId?: string }).automationId } : {}), ...((n as { state?: string }).state ? { state: (n as { state?: string }).state } : {}), ...((n as { opens?: boolean }).opens ? { opens: true as const } : {}), ...((n as { size?: [number, number] }).size ? { size: (n as { size?: [number, number] }).size } : {}), ...(n.value !== undefined ? { value: String(n.value).slice(0, 400) } : {}), at: [n.at!.x, n.at!.y], rect: rectOf(n) }));
  }
  /** The same thing, also when its name tells its state ("Using Pencil tool on Canvas"): its id says so. */
  like = (a: Thing, b: Thing) => this.same(a, b) || !!a.id && a.id === b.id && a.role === b.role;
  /** The look before was good for this one, too. */
  again = false;
  same = (a: Thing, b: Thing) => a.role === b.role && a.name === b.name && (a.id ?? "") === (b.id ?? "");
  /** Everything with a name, and what stands in menus that only show something. */
  async survey(said: (n: number) => void, before: Array<Partial<Thing>> = []): Promise<Thing[]> { await this.base(before); do said(this.things.length); while (await this.more()); return this.things; }
  /** What stands in the window itself: one look, and he sees something happen after it. What is behind menus comes with `more`. */
  async base(before: Array<Partial<Thing>> = []): Promise<Thing[]> {
    let n = 0;
    const base = await this.look();
    // Looked at before, and still the same: the menus need not be opened again, and every control keeps its number.
    const shown = before.filter(o => !o.via), same = base.filter(t => shown.some(o => o.role === t.role && this.like(o as Thing, t))), known = same.length >= base.length * .85 && base.length > 0;
    this.again = known;
    n = known ? Math.max(0, ...before.map(o => Number(o.k?.slice(1)) || 0)) : 0;
    const took = new Set<Thing>(), old: Thing[] = known ? before.map(o => { const t = o.via ? undefined : base.find(b => !took.has(b) && this.same(b, o as Thing)) ?? base.find(b => !took.has(b) && this.like(b, o as Thing)); if (t) took.add(t); return { ...o, ...t, k: o.k!, at: t?.at ?? [0, 0], rect: t?.rect ?? [] } as Thing; }) : [];
    const fresh: Thing[] = base.filter(t => !took.has(t)).map(t => ({ ...t, k: `k${++n}` })), all: Thing[] = [...old, ...fresh];
    this.things = all;
    // Also those of an earlier run that nobody opened yet: the queue goes on where it ended.
    this.folded = all.filter(t => !t.opened && opener(t));
    this.begin = base;
    return all;
  }
  folded: Thing[] = [];
  private number() { return `k${Math.max(0, ...this.things.map(t => Number(t.k.slice(1)) || 0)) + 1}`; }
  /** All that has to be opened for it. */
  private above(t: Thing): string[] { const out: string[] = []; for (let x: Thing | undefined = t; x?.via && out.length < 20; x = this.things.find(y => y.k === x!.via)) out.push(x.via); return out; }
  /** How deep an opening is from the window. */
  deep(t: Thing): number { let n = 0; for (let x: Thing | undefined = t; x?.via && n < 20; n++) x = this.things.find(y => y.k === x!.via); return n; }
  /** States that were seen: the same list behind another button is not explored twice. */
  private readonly states = new Map<Set<string>, string>();
  /** Whether something of this level or a nearer one still waits to be opened. */
  waits(level: number) { return this.opening || this.folded.some(t => this.deep(t) <= level && this.may(t)); }
  /** How deep and where it goes in at all (depth.ts). */
  may: (t: Thing) => boolean = () => true;
  /** What is only written down, because it could change what he has open (depth.ts). */
  keeps: (t: Thing) => boolean = () => false;
  private opening = false;
  /**
   * Opens the next one and writes down what is in it; what can be opened from there goes to the END of the queue. Never deeper than `level`: breadth first.
   * False: there is none.
   */
  async more(level = 20): Promise<boolean> {
    const at = this.folded.findIndex(t => this.deep(t) <= level && this.may(t)), t = at < 0 ? undefined : this.folded.splice(at, 1)[0], all = this.things;
    if (!t) return false;
    t.opened = true;
    this.opening = true;
    try { return await this.open1(t, all); } catch (error) { if (/is not one of the apps allowed/.test((error as Error).message)) t.out = true; throw error; } finally { this.opening = false; }
  }
  private async open1(t: Thing, all: Thing[]): Promise<boolean> {
    try {
      const now = await this.unfold(t.via ? { ...await this.find(t.k), k: t.k, opens: t.opens } : t), news = now.filter(x => !this.covers(x, t) && !all.some(b => !b.via && this.like(b, x)) && !all.some(b => this.same(b, x) && b.via && (b.via === t.k || this.above(t).includes(b.via)))), sign = (x: Thing) => `${x.role}|${x.name}`, had = seenBefore(news.map(sign), this.states.keys());
      // A window that was seen is one node, whatever leads to it; only what is new in it is added.
      if (news.length) { if (had) { t.same = this.states.get(had); this.say("seen before", { opens: t.name, as: all.find(x => x.k === t.same)?.name }); } else this.states.set(new Set(news.map(sign)), t.k); for (const x of news) if (!had?.has(sign(x))) { const made: Thing = { ...x, k: this.number(), via: t.k }; all.push(made); if (opener(made)) this.folded.push(made); } }
    } catch (error) { if (error instanceof Halt || error instanceof Interrupted) throw error; }
    await this.home();
    // What Esc does not close is closed by the same button.
    const left = await this.look(), x = left.find(y => this.like(y, t));
    if (x && left.some(y => all.some(b => b.via === t.k && this.same(b, y)))) await this.click(x).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; });
    return true;
  }
  /** What came into sight when this was pressed stands behind it from now on. */
  adopt(t: Thing, now: Thing[]) {
    for (const x of now) if (x.name && PRESSABLE.test(x.role) && !this.covers(x, t) && !this.things.some(b => this.same(b, x) || !b.via && this.like(b, x))) { const made: Thing = { ...x, k: this.number(), via: t.k }; this.things.push(made); if (opener(made)) this.folded.push(made); }
    t.opened = true;
  }
  /** Where on it the list opens: many a button does something in its middle and has its list only at the edge. */
  private readonly edge = new Map<string, Spot>();
  /** Opens what is behind it, and says what is there then. */
  private unfold(t: Thing): Promise<Thing[]> { return this.time.during("open", () => this.unfolded(t)); }
  private async unfolded(t: Thing): Promise<Thing[]> {
    const known = this.edge.get(t.k), places: Spot[] = known ? [known] : t.opens && t.size ? [[.5, .5], [.5, .88], [.9, .5]] : [[.5, .5]];
    let now: Thing[] = [];
    for (const p of places) {
      const x = (await this.look()).find(y => this.like(y, t)) ?? t;
      if (x.state === "expanded") await this.home();
      const before = new Set((this.last?.things ?? []).map(placed));
      await this.click(x, p);
      // One that says whether it is open is asked; of another, what is new tells it.
      const open = (all: Thing[]) => t.opens ? all.find(y => this.like(y, t))?.state === "expanded" || all.some(y => this.covers(y, t)) : all.some(y => PRESSABLE.test(y.role) && !this.things.some(b => !b.via && this.same(b, y)));
      now = await this.until(350, all => open(all) && all.some(y => !before.has(placed(y))));
      if (open(now)) { this.edge.set(t.k, p); break; }
    }
    return now;
  }
  /** A sheet over the window, there to be clicked away. */
  /** The menu it stands in, which goes on and off by being opened. */
  opens1 = (x: Thing, t: Thing) => this.above(t).some(k => { const o = this.things.find(y => y.k === k); return !!o && (this.same(o, x) || this.like(o, x)); });
  /** Its menu still stands open over the page. */
  up = (now: Thing[], t: Thing) => !!t.via && now.some(x => PRESSABLE.test(x.role) && this.things.some(b => b.via === t.via && this.same(b, x)));
  covers = (x: Thing, t: Thing) => PRESSABLE.test(x.role) && /dismiss|overlay|scrim/i.test(x.id ?? "") && !this.same(x, t);
  /** Came with a tool that was chosen, and no Esc takes it away: it belongs to the window. */
  private readonly stays = new Set<string>();
  /** The window made for this. A store app shows a first one for a moment, and then the real one; one that was there before is never taken. */
  async own() {
    for (let i = 0; i < 12; i++) {
      const all = await this.windows(), w = all.find(x => x.window === this.window) ?? all.find(x => x.app === this.app && !this.before.has(x.window));
      if (w) { if (w.window !== this.window) { this.say("another window", { was: this.window, is: w.window }); this.window = w.window!; } return w; }
      await this.rest(250);
    }
    return null;
  }
  /** Menus are closed, and the window made for this is the one in front. */
  home(): Promise<void> { return this.time.during("close", () => this.homed()); }
  private async homed() {
    let was = "";
    for (let i = 0; i < 6; i++) {
      const w = await this.own();
      if (!w) throw new Lost("closed", "its window was closed");
      const sign = (x: Thing) => `${x.role}|${x.name}|${x.id ?? ""}`, now = await this.look(), more = now.filter(x => PRESSABLE.test(x.role) && !this.stays.has(sign(x)) && !this.things.some(b => !b.via && this.like(b, x))), is = more.map(sign).join("\n");
      const here = this.here(now);
      if (w.front !== false && !more.length && here) return;
      // Nothing is in front for a moment while a window of its own opens or closes.
      if (!here && !more.length && w.front !== false) { this.last = null; await this.rest(150); continue; }
      if (w.front !== false && is === was) {
        if (here) { more.forEach(x => this.stays.add(sign(x))); return; }
        // A window of its own that Esc does not close: by what it calls its way out.
        const out = more.find(x => /button/.test(x.role) && /^(cancel|close|no|取消|关闭|否)$/i.test(x.name.trim()));
        if (out) { this.last = null; await this.send({ type: "click", x: out.at[0], y: out.at[1], space: "screen" }); await this.rest(150); was = ""; continue; }
      }
      was = is;
      await this.send({ type: "keypress", keys: ["ESC"] });
      // One Esc closes one of them.
      await this.until(150, all => { const there = new Set(all.map(sign)); return more.some(m => !there.has(sign(m))); });
    }
  }
  /** Something of its own window is to be seen, not only a dialog over it. */
  private here = (now: Thing[]) => { const own = this.things.filter(b => !b.via && PRESSABLE.test(b.role)); return own.length < 4 || own.filter(b => now.some(x => this.like(b, x))).length >= Math.min(3, own.length * .2); };
  async click(t: Thing, at: Spot = [.5, .5]) {
    // Into a text, to write there: that changes nothing.
    if (/^(document|edit)$/.test(t.role)) return this.send({ type: "click", x: t.at[0], y: t.at[1], space: "screen" });
    if (!PRESSABLE.test(t.role)) throw new Error(`“${t.name}” is no button`);
    if (!mayPress(t.name)) throw new Error(`“${t.name}” may save, open, send or delete something`);
    const hit = (x: Thing) => { const [w, h] = x.size ?? [0, 0]; return this.send({ type: "click", x: Math.round(x.at[0] + w * (at[0] - .5)), y: Math.round(x.at[1] + h * (at[1] - .5)), space: "screen", verify: { name: x.rel ? "" : x.name, role: x.role, ...(x.id ? { id: x.id } : {}) } }); };
    if (this.pace === "brisk" && this.easy.has(t.k) && at[0] === .5 && at[1] === .5) {
      try { return await this.send(byInterface(t)); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; this.easy.delete(t.k); this.say("not by its interface", { of: t.name, why: (e as Error).message }); }
    }
    try { return await hit(t); } catch (error) { if (!stale(error)) throw error; await this.refused(t, error as Error); }
    // Something may lie over it. What stands in a menu goes with the menu.
    if (!t.via) await this.home();
    const now = await this.look(), x = now.find(y => this.same(y, t)) ?? now.find(y => this.like(y, t));
    if (!x) throw new Error(`“${t.name}” is not there now`);
    try { return await hit(x); } catch (error) {
      if (!stale(error) || at[0] !== .5 || at[1] !== .5 || now.some(y => this.covers(y, x)) && !t.via) throw error;
      // The window says it is there, only the point does not: by the program's own interface. What is chosen already would be switched off by that.
      if (!/^(on|selected)$/.test(x.state ?? "")) {
        try { await this.send({ ...byInterface(x), waitMs: 150 }); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; this.say("refused by its interface too", { of: x.name, why: (e as Error).message }); throw error; }
      }
      this.byName.add(x.name);
      this.say("pressed by its interface", { of: x.name });
    }
  }
  /** Pressed without the mouse, as the point did not say what is there. */
  private readonly byName = new Set<string>();
  /** For Copy result: what was at a point when a press was refused, and what could be reached. */
  say: (what: string, more: Record<string, unknown>) => void = () => undefined;
  private under(x: Thing) { return this.ask<{ app: string; title: string; chain: Array<{ role: string; name: string; id?: string; at: number[] }> }>("under", { x: x.at[0], y: x.at[1] }, 8000).then(r => ({ ...r, title: title(r.title) })).catch(e => ({ app: "", title: "", chain: [], error: (e as Error).message })); }
  private async refused(t: Thing, error: Error) { this.say("refused", { of: t.name, role: t.role, id: t.id, point: t.at, why: error.message, there: await this.under(t), windows: await this.mine() }); }
  /** What says of itself that it is about there: when the picture and the program differ, Copy result shows it. */
  canvases(at: number[] | null, all = this.things) { return at ? all.filter(t => !t.via && t.rect.length && /^(group|pane|image|document|custom)$/.test(t.role) && Math.abs(t.at[0] - at[0] - at[2] / 2) < at[2] * .1 && Math.abs(t.at[1] - at[1] - at[3] / 2) < at[3] * .2).map(t => ({ role: t.role, name: t.name, id: t.id, middle: t.at })).slice(0, 4) : []; }
  /** The program's own windows now: a list or a tip has one of its own. */
  private async mine() { return (await this.windows()).filter(w => w.app === this.app).map(w => `${title(w.title ?? "")}${w.front ? " (front)" : ""}`); }
  private reachable: Thing[] | null = null;
  /** Whether the buttons can still be reached. The first time says which can at all; later, what lies over them is taken away. */
  async reach(): Promise<boolean> {
    const has = async (t: Thing) => (await this.under(t)).chain.some(y => y.name === t.name || !!t.id && y.id === t.id);
    if (!this.reachable) {
      const all = this.things.filter(t => !t.via && !t.opens && t.at[0] + t.at[1] > 0 && /button/.test(t.role) && mayPress(t.name)), some = [...all.filter(t => t.id).slice(0, 2), ...all.filter(t => !t.id).slice(0, 2)].slice(0, 3), ok: Thing[] = [];
      for (const t of some) { const u = await this.under(t); if (u.chain.some(y => y.name === t.name || !!t.id && y.id === t.id)) ok.push(t); this.say("reach", { of: t.name, ok: ok.includes(t), there: u }); }
      this.reachable = ok;
      return true;
    }
    for (let n = 0; n < 3; n++) {
      const off: Thing[] = [], now = await this.look();
      for (const t of this.reachable) { const x = now.find(y => this.like(y, t)); if (!x || !await has(x)) off.push(x ?? t); }
      if (!off.length) return true;
      this.say("covered", { of: off.map(t => t.name), there: await this.under(off[0]), windows: await this.mine() });
      await this.send({ type: "keypress", keys: ["ESC"] });
      await this.rest(250);
    }
    return false;
  }
  thing(k: string) { const t = this.things.find(x => x.k === k) ?? this.things.find(x => x.name.toLowerCase() === k.toLowerCase()); if (!t) throw new Error(`nothing here is called ${k}`); return t; }
  /** Where it is now: a list may have moved, a menu has to be opened first. */
  async find(k: string): Promise<Thing> {
    const t = this.thing(k), look = async () => { const all = await this.look(); const said = all.filter(x => x.role === t.role && x.name === t.name); return all.find(x => this.same(x, t)) ?? all.find(x => this.like(x, t)) ?? (said.length === 1 && !(said[0].id && t.id) ? said[0] : undefined); };
    // A button of the window that stood there a moment ago stands there still; the press itself asks whether it does.
    if (!t.via && this.last && Date.now() - this.last.at < 4000 && /button/.test(t.role)) { const x = this.last.things.filter(y => this.same(y, t)); if (x.length === 1) return { ...x[0], k: t.k }; }
    let now = await look();
    // A dialog that came a moment late lies over the window.
    if (!now && !t.via && !this.here(await this.look())) { await this.home(); this.last = null; now = await look(); }
    if (!now && t.via) { await this.unfold(await this.find(t.via)); now = await look(); }
    if (!now) throw new Error(`“${t.name}” is not there now`);
    return { ...now, k: t.k };
  }
  private async press(k: string) { await this.click(await this.find(k)); }

  /** A slider, to a part of its way: 0 the least, 1 the most. */
  private async slide(k: string, to: number) {
    const t = await this.find(k), [w, h] = t.size ?? [0, 0];
    if (t.role !== "slider" || !w) throw new Error(`“${t.name}” is no slider`);
    const tall = h > w, left = t.at[0] - w / 2, top = t.at[1] - h / 2, v = Math.min(.97, Math.max(.03, to)), x = Math.round(tall ? t.at[0] : left + w * v), y = Math.round(tall ? top + h * (1 - v) : t.at[1]);
    await this.send({ type: "path", space: "screen", path: [[x, y], [x + (tall ? 0 : 1), y + (tall ? 1 : 0)], [x, y]], gapUs: 20_000 });
    await this.rest(200);
  }
  /** A slider to the number it showed before: near it with the mouse, the rest with the arrow keys. */
  private async slideTo(k: string, want: number): Promise<boolean> {
    let [low, high] = [0, 1], is = await this.numberOf(k);
    const from = is, stuck = this.stuck.get(k);
    // Left there twice already, by all that is tried here: once more would end there again.
    if (is !== undefined && is !== want && stuck?.at === is && stuck.want === want && stuck.n > 1) return false;
    let moved = false;
    for (let n = 0; n < 6 && is !== undefined && is !== want; n++) {
      const part = n ? (low + high) / 2 : want <= is ? .05 : .5; await this.slide(k, part); is = await this.numberOf(k); if (is !== undefined && is > want) high = part; else low = part;
      moved ||= is !== from;
      // Two places, and it has not moved: it does not follow the mouse.
      if (n && !moved) break;
    }
    for (let n = 0; n < 30 && is !== undefined && is !== want; n++) { const was: number = is; await this.send({ type: "keypress", keys: [is > want ? "LEFT" : "RIGHT"] }); is = await this.numberOf(k); if (is === was || is !== undefined && (is > want) !== (was > want) && is !== want) break; }
    if (is !== undefined && is !== want) this.stuck.set(k, { at: is, want, n: stuck?.at === is && stuck.want === want ? stuck.n + 1 : 1 }); else this.stuck.delete(k);
    return is === want;
  }
  /** Sliders that could not be put back, and where they stayed. */
  private readonly stuck = new Map<string, { at: number; want: number; n: number }>();
  /** What each slider showed before this trial moved it: a tool has sizes of its own, so it goes back while that tool is still chosen. */
  private readonly slid = new Map<string, number>();
  /** A program without paper starts each trial with what it said at first: a calculator with 0, an editor empty. */
  /** Text that stands in a page somebody can write in; a log of the program is none of it. `sure`: the program says that it can be written in. */
  private async written(sure = false): Promise<boolean> { return ((await this.texts()).texts ?? []).some(t => (sure ? t.fixed === false : !t.fixed) && (t.role === "document" || t.role === "edit" && t.rect[3] > 60) && !!t.text?.trim()); }
  /** A new window that has text: its own log, which the program says nobody can write in, is no text of his. Unknown is his. */
  private async mayBeHis(): Promise<boolean> { const all = (await this.texts()).texts; return !all || !all.filter(t => t.role === "document").length || all.some(t => t.role === "document" && t.fixed !== true && t.text !== ""); }
  private async plain(begin: Thing[]): Promise<void> {
    // What is open in a view may be his: nothing is taken back or deleted there, a view has its own way back.
    const says = (all: Thing[]) => all.filter(t => (this.view ? /^(text|edit)$/ : /^(text|edit|document)$/).test(t.role) && !t.via).map(t => `${t.id ?? t.role}:${t.role === "text" ? t.name.replace(/^[*•●]\s?/, "") : t.value ?? ""}`), want = says(begin), bare = !this.view && this.his === null && this.proven && !begin.some(t => /^(edit|document)$/.test(t.role) && !!t.value), same = async () => { const now = new Set(says(await this.look())); return want.every(w => now.has(w)) && !(bare && await this.written()); };
    if (!(await same())) {
      await this.send({ type: "keypress", keys: ["ESC"] });
      await this.rest(80);
      // Taken back letter by letter only where letters can be.
      if (!this.view && (bare || begin.some(t => /^(edit|document)$/.test(t.role)))) for (let n = 0; n < 12 && !(await same()); n++) { await this.send({ type: "keypress", keys: ["CTRL", "Z"] }); await this.rest(120); }
    }
    // What does not go by taking back is PKM's own, in a page that was empty: it is deleted.
    if (bare && await this.written(true)) { const d = ((await this.texts()).texts ?? []).filter(t => t.fixed === false && !!t.text?.trim()).sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0]; if (d) { const [x, y, w, h] = d.rect; await this.send({ type: "click", x: Math.round(x + w / 2), y: Math.round(y + h / 2), space: "screen" }); await this.rest(60); /* Only when the page itself has the keyboard: else the key would go to something else. */ if ((await this.elements()).some(n => (n as { focused?: boolean }).focused && !!n.at && (n.role === "document" || !PRESSABLE.test(n.role)) && n.at.x >= x && n.at.x <= x + w && n.at.y >= y && n.at.y <= y + h)) { await this.send({ type: "keypress", keys: ["CTRL", "A"] }, { type: "keypress", keys: ["DELETE"] }); await this.rest(100); } } }
    // A switch that was turned, a key that is called something else now: pressed until it is as it was.
    const held = (t: Thing) => /^(on|selected)$/.test(t.state ?? "");
    for (const b of begin.filter(t => /button|check box/.test(t.role) && mayPress(t.name))) for (let n = 0; n < 3; n++) {
      const all = await this.look(), x = all.find(y => this.same(y, b)) ?? (b.id ? all.find(y => y.id === b.id && y.role === b.role) : undefined);
      if (!x || x.name === b.name && held(x) === held(b) || !mayPress(x.name)) break;
      await this.click(x).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; });
      await this.rest(80);
    }
    if (!(await same())) this.say("not as at the start", { was: want.slice(0, 6), is: says(await this.look()).slice(0, 6) });
  }
  begin: Thing[] | null = null;
  /** What its window had at the start and has no more: with something else open for editing the bars and menus are those of the other thing, and whatever is seen then is not true of the program. */
  async missing(): Promise<string[]> {
    const all = (this.begin ?? []).filter(b => PRESSABLE.test(b.role) && b.name.trim() && !/\d/.test(b.name)), now = await this.look(), gone = all.filter(b => !now.some(x => this.same(b, x) || !!b.id && this.like(b, x)));
    return gone.some(b => b.role === "menu item") || gone.length > all.length * .25 ? gone.map(b => b.name) : [];
  }
  /** Back to what it was: Esc, a press beside what is chosen, the page itself. False: it stays as it is. */
  async asAtStart(): Promise<boolean> {
    if (!(await this.missing()).length) return true;
    for (let n = 0; n < 3; n++) {
      await this.send({ type: "keypress", keys: ["ESC"] }); await this.rest(120); this.last = null;
      if (n === 1) { const d = this.flat ? (await this.look()).find(t => t.role === "document") : undefined; if (d) await this.click(d); }
      if (n === 2) { await this.home(); await this.normal(); }
      await this.rest(80); this.last = null;
      if (!(await this.missing()).length) return true;
    }
    this.say("not as at the start", { missing: (await this.missing()).slice(0, 8) });
    return false;
  }
  /** Tool, colour and sizes as they were at the start: what one trial chose must not draw in the next one. Said when it did not work. */
  async normal(): Promise<void> {
    if (!this.begin) return;
    if (this.flat) return this.plain(this.begin);
    const held = (t: Thing) => /^(on|selected)$/.test(t.state ?? ""), near = (a: Thing, b: Thing) => Math.abs(a.at[0] - b.at[0]) + Math.abs(a.at[1] - b.at[1]) < 6, key = (x: Thing) => this.things.find(t => !t.via && this.same(t, x)) ?? this.things.find(t => !t.via && this.like(t, x));
    const press = async (t: Thing | undefined) => { if (t && mayPress(t.name)) await this.press(t.k).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; }); };
    let now = await this.look();
    // "Color 1: Red" where "Color 1: Black" stood: the word that went is what has to be chosen.
    for (const b of this.begin.filter(x => /button|text/.test(x.role))) if (!now.some(x => this.same(x, b))) { const x = now.find(y => y.role === b.role && near(y, b)); if (!x) continue; let i = 0; while (i < b.name.length && b.name[i] === x.name[i]) i++; const word = b.name.slice(b.name.lastIndexOf(" ", i) + 1).trim(); if (word && word !== b.name && i > 2) await press(this.things.find(t => !t.via && t.name === word)); }
    for (const b of this.begin.filter(held)) { const x = now.find(y => this.same(y, b)) ?? now.find(y => this.like(y, b)); if (x && !held(x)) await press(key(b)); }
    if (this.begin.some(b => b.role === "slider")) now = await this.look();
    for (const b of this.begin.filter(x => x.role === "slider" && x.value !== undefined)) { const x = now.find(y => this.same(y, b)), n = parseFloat(b.value!.replace(",", ".")), t = key(b); if (x && t && Number.isFinite(n) && x.value !== b.value && !(await this.slideTo(t.k, n).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; return false; }))) this.say("not as at the start", { of: b.name, was: b.value }); }
  }

    spot(p: Paper, s: Spot): number[] { const [x, y, w, h] = p.paper!, c = (v: number) => Math.min(.97, Math.max(.03, Number(v) || 0)); return [Math.round(x + w * c(s[0])), Math.round(y + h * c(s[1]))]; }
  private async needPaper() {
    const p = await this.paper();
    // In a program to write in, the page is where its text stands.
    if (!p.paper && this.flat) { const t = ((await this.texts()).texts ?? []).filter(t => t.role === "document" || t.rect[3] > 60).sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0]; if (t) return { ...p, paper: t.rect }; }
    if (!p.paper) throw new Error("no paper to draw on was found in this window"); return p; }
  /** What PKM typed in this trial, and into which field: that it stands there proves nothing but the typing. */
  private wrote: Array<{ role: string; at: number[]; text: string }> = [];
  /** Why this plan is not carried out, before anything is done; null: it may. */
  refuses(plan: Plan): string | null {
    for (const s of [...plan.before ?? [], ...plan.steps, ...plan.undo ?? []]) {
      if ("press" in s) { let t: Thing; try { t = this.thing(s.press); } catch (error) { return (error as Error).message; } for (let x: Thing | undefined = t; x; x = x.via ? this.things.find(y => y.k === x!.via) : undefined) if (!/^(document|edit)$/.test(x.role) && !mayPress(x.name)) return `“${x.name}” may save, open, send or delete something`; if (this.keeps(t)) return `“${t.name}” may change what is open`; }
      if ("set" in s) { let t: Thing; try { t = this.thing(s.set); } catch (error) { return (error as Error).message; } if (t.role !== "slider") return `“${t.name}” is no slider`; if (!mayPress(t.name)) return `“${t.name}” may change a setting`; }
      if ("key" in s && this.view && changing({ type: "keypress", keys: chord(s.key) })) return `${s.key} may change what is open`;
      if ("key" in s && this.handed && changing({ type: "keypress", keys: chord(s.key) }) && !/^ctrl\+[zy]$/i.test(s.key.trim())) return `${s.key} may change his text`;
      if ("key" in s && !mayKey(s.key)) return `${s.key} may save, open, close or send something`;
      if ("type" in s && (typeof s.type !== "string" || s.type.length > 80)) return "too much text";
    }
    return null;
  }
  private shows = (c: Check): { expect?: "state" } => "selected" in c || "text" in c || "value" in c || "changes" in c ? { expect: "state" } : {};
  /** All of them; the last one is judged. */
  private async steps(all: Step[], c: Check) { for (const [i, s] of all.entries()) await this.step(s, i === all.length - 1 ? this.shows(c) : undefined); }
  /** `last`: what it does is judged now, so that is waited for; `expect`: it may show in what the controls say and not in the picture. */
  step(s: Step, last?: { expect?: "state" }): Promise<void> { return this.time.during("do", () => this.stepped(s, last)); }
  private async stepped(s: Step, last?: { expect?: "state" }) {
    // Between two steps never longer than the fixed time it was; keys and presses of a program without paper follow each other in its own queue.
    const watch = this.pace !== "brisk" || this.flat && !last ? null : last ?? { mostMs: 120 }, look = <T>(act: () => Promise<T>) => this.watched(watch, act);
    this.seen = null;
    if ("press" in s) { const t = await this.find(s.press); await look(() => this.click(t)); }
    else if ("set" in s) { if (!this.slid.has(s.set)) { const n = await this.numberOf(s.set); if (n !== undefined) this.slid.set(s.set, n); } await this.slide(s.set, s.to); }
    else if ("key" in s) await look(() => this.send({ type: "keypress", keys: chord(s.key) }));
    else if ("type" in s) {
      await look(() => this.send({ type: "type", text: s.type }));
      const f = (await this.elements()).find(n => (n as { focused?: boolean }).focused && /^(edit|document|combo box)$/.test(n.role));
      if (f?.at) this.wrote.push({ role: f.role, at: [f.at.x, f.at.y], text: s.type });
    }
    else if ("wait" in s) await this.rest(Math.min(3000, Math.max(0, Number(s.wait) || 0)));
    else if ("point" in s) { const p = await this.needPaper(), [x, y] = this.spot(p, s.point); this.over = true; await look(() => this.send({ type: "click", x, y, space: "screen" })); }
    else { this.over = true; const p = await this.needPaper(), way = s.drag.map(q => this.spot(p, q)), path = way.slice(1).flatMap((b, i) => Array.from({ length: 24 }, (_, n) => [Math.round(way[i][0] + (b[0] - way[i][0]) * n / 24), Math.round(way[i][1] + (b[1] - way[i][1]) * n / 24)]));
      // Straight, and held at both ends: a shape begins where the button went down and stays where the hand stood still.
      const all = [path[0], ...path, way.at(-1)!, way.at(-1)!];
      await look(() => this.send({ type: "path", space: "screen", path: all, gapUs: all.map((_, i) => i === 1 ? 80_000 : i === all.length - 1 ? 120_000 : 6000) })); }
    if (!this.seen) await this.rest(this.flat ? 40 : 120);
  }

  /** The last thing done on the paper by these steps. */
  way(steps: Step[]): Spot[] { const s = steps.findLast(x => "drag" in x || "point" in x); return !s ? [] : "drag" in s ? s.drag : "point" in s ? [s.point] : []; }
  /** The colours at the places a check will look at, to be taken before the steps. */
  async was(plan: Plan): Promise<Array<number[] | null>> { const c = plan.check, way = this.way(plan.steps), p = await this.paper(); if (!p.paper || !way.length || !("ink" in c)) return []; const w = wanted(c.ink, way, c.filled === true); return (await this.paper([...w.ink, ...w.bare].map(s => this.spot(p, s)))).at; }
  /** What its check has to know of before. */
  async notes({ check: c }: Plan): Promise<Omit<Start, "texts">> {
    const out: Omit<Start, "texts"> = {};
    if ("value" in c) { out.number = await this.numberOf(c.value); out.numbers = await this.numbers(c.value); }
    if ("size" in c) out.size = (await this.paper()).paper ?? undefined;
    if ("changes" in c || "opens" in c || "text" in c) { out.there = await this.look(); if ("changes" in c) { const x = this.nowOf(out.there, this.thing(c.changes)); if (x) out.told = sayingOf(x); } }
    // In a menu it says so only while the menu is open.
    const k = "changes" in c ? c.changes : "selected" in c ? c.selected : null;
    if (k && out.told === undefined && this.thing(k).via && !this.nowOf(await this.look(), this.thing(k))) { const x = await this.inside(k); if (x) out.told = sayingOf(x); }
    return out;
  }
  /** The colours at any places of the screen, inside of the window in front. */
  async colours(points: number[][]): Promise<Array<number[] | null>> { return (await this.ask<Paper>("paper", { points }, 20_000)).at; }
  /** Its own window comes back to the front, after another program was at work. */
  async front(): Promise<void> { await this.send({ type: "focus_app", app: this.app, window: this.window }); await this.settled(); }
  /** The number that stands there, as the program writes it; `like`: how it has to begin. */
  async reads(like: string, k?: string): Promise<string | null> {
    const all = await this.look(), first = k ? this.nowOf(all, this.thing(k)) : undefined, plain = (t: string) => t.replace(/(\d)[,\u00a0\u202f ](?=\d{3})/g, "$1");
    for (const t of [...first ? [first] : [], ...all]) for (const m of `${t.value ?? ""} ${t.name}`.matchAll(/-?\d+(?:[,\u00a0\u202f ]\d{3})*(?:\.\d+)?(?:e[+-]?\d+)?/gi)) if (plain(m[0]).startsWith(like)) return m[0];
    return null;
  }
  /** How broad the last stretch of a line is, in px: the middle one of three cuts across it. */
  private async across(p: Paper, way: Spot[]): Promise<number> {
    const [a, b] = [this.spot(p, way.at(-2)!), this.spot(p, way.at(-1)!)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len], half = 90, all: number[] = [];
    for (const t of [.35, .5, .65]) {
      const mid = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], r = await this.paper(Array.from({ length: half * 2 + 1 }, (_, i) => [Math.round(mid[0] + n[0] * (i - half)), Math.round(mid[1] + n[1] * (i - half))])), ink = r.at.map(x => far(x, r.colour) > INK);
      let k = half, m = half;
      while (k > 0 && ink[k - 1]) k--;
      while (m < half * 2 && ink[m + 1]) m++;
      all.push(ink[half] ? Math.max(1, m - k - 1) : 0);
    }
    return all.sort((x, y) => x - y)[1];
  }
  /** The same for a line that stands there; null: no line of two ends. */
  async broad(steps: Step[]): Promise<number | null> { const way = this.way(steps), p = await this.paper(); return p.paper && way.length > 1 ? this.across(p, way) : null; }
  /**
   * How broad this tool draws with the slider at these parts of its way: a short stroke for each, in a place of its own, all in one go; measured, and taken back.
   * `frame`: the tool makes a closed shape, and what counts is its edge.
   */
  async scale(slider: string, tool: string | undefined, frame: boolean, places: readonly number[]): Promise<Array<{ to: number; px: number }>> {
    if (tool) { await this.press(tool); await new Promise(r => setTimeout(r, 200)); }
    const p = await this.needPaper(), t = await this.find(slider), [w, h] = t.size ?? [0, 0], was = await this.numberOf(slider), part = .9 / places.length, half = 70;
    if (t.role !== "slider" || !w) return [];
    const at = (v: number) => h > w ? [t.at[0], Math.round(t.at[1] - h * (v - .5))] : [Math.round(t.at[0] + w * (v - .5)), t.at[1]], from = (i: number): Spot => [.05 + part * (i + .15), .4], to = (i: number): Spot => [.05 + part * (i + .75), frame ? .6 : .4];
    const strokes = places.map((v, i) => { const [x, y] = at(v), [a, b] = [this.spot(p, from(i)), this.spot(p, to(i))], n = 10; return { id: String(i), quiet: true, do: [{ type: "path", space: "screen", path: [[x, y], [x + 1, y + 1], [x, y]], gapUs: 15_000 }, { type: "path", space: "screen", path: [a, ...Array.from({ length: n + 1 }, (_, k) => [Math.round(a[0] + (b[0] - a[0]) * k / n), Math.round(a[1] + (b[1] - a[1]) * k / n)]), b], gapUs: 12_000 }] }; });
    // A cut across the stroke, or across the left edge of the shape. A point also has ink when one beside it has: 1 px more on either side.
    const cut = places.flatMap((_, i) => { const [a, b] = [this.spot(p, from(i)), this.spot(p, to(i))]; return Array.from({ length: half * 2 + 1 }, (_, k) => frame ? [a[0] + k - half, Math.round((a[1] + b[1]) / 2)] : [Math.round((a[0] + b[0]) / 2), a[1] + k - half]); });
    // What stands there already is his, or an earlier part of the task: only what is new counts, and no more is taken back than was drawn.
    const there = await this.paper(cut), news = (seen: Paper) => seen.at.map((x, i) => far(x, there.at[i]) > INK);
    this.over = true;
    const r = await this.task.link.request<{ status: string }>("batch", { steps: strokes }, 30_000);
    if (r.status !== "completed") throw new Interrupted(r.status);
    await new Promise(r => setTimeout(r, 150));
    const ink = news(await this.paper(cut)), out = places.flatMap((v, i) => { const line = ink.slice(i * (half * 2 + 1), (i + 1) * (half * 2 + 1)); let a = half, b = half; if (!line[half]) return []; while (a > 0 && line[a - 1]) a--; while (b < half * 2 && line[b + 1]) b++; return [{ to: v, px: Math.max(1, b - a - 1) }]; });
    for (let n = 0; n < places.length && news(await this.paper(cut)).some(Boolean); n++) { await this.send({ type: "keypress", keys: ["CTRL", "Z"] }); await new Promise(r => setTimeout(r, 120)); }
    if (was !== undefined) await this.slideTo(slider, was);
    return out;
  }

  /** What an entry of a menu says: the menu is opened for it, and closed again. */
  private async inside(k: string): Promise<Thing | undefined> {
    if (!this.thing(k).via) return undefined;
    try { const x = await this.find(k); return x; } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; return undefined; } finally { await this.home(); }
  }

  /** What is in sight and in no list yet: a program in a newer version, or after another mode was chosen. */
  async news(): Promise<Thing[]> { const all = (await this.look()).filter(x => x.name && !this.things.some(b => this.same(b, x) || !b.via && this.like(b, x))), out = all.map(x => { const t: Thing = { ...x, k: this.number() }; this.things.push(t); return t; }); return out; }

  // ---- a text ----

  /** How the letters of its text look, piece by piece; null: it does not tell. */
  async runs(): Promise<Run[] | null> { const r = await this.ask<{ runs: Run[] | null }>("text.runs", {}, 15_000).catch(e => { if (this.task.final) throw e; return { runs: null }; }), told = r.runs?.filter(x => x.text); return told?.some(x => x.size != null || x.bold != null || x.style != null) ? told : null; }
  /** Only its words. */
  async asRuns(): Promise<Run[] | null> { const all = (await this.texts()).texts?.filter(t => typeof t.text === "string"), t = all?.sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0]; return t ? [{ text: t.text! }] : null; }
  /** Into the text of the window, from where the cursor stands: what is chosen, what is typed, no look in between. */
  async writes(steps: Step[]) {
    const field = (await this.look()).filter(t => /^(document|edit)$/.test(t.role)).sort((a, b) => (b.size?.[0] ?? 0) * (b.size?.[1] ?? 0) - (a.size?.[0] ?? 0) * (a.size?.[1] ?? 0))[0];
    if (field) { await this.click(field); await this.rest(100); }
    this.over = true;
    // Keys and letters go in together; only what is pressed is looked for.
    let line: Array<Record<string, unknown>> = [];
    const out = async () => { if (line.length) await this.send(...line.splice(0)); };
    for (const s of steps) {
      if ("type" in s) line.push({ type: "type", text: s.type }); else if ("key" in s) line.push({ type: "keypress", keys: chord(s.key) }); else { await out(); await this.step(s); }
      if (line.length >= 20) await out();
    }
    await out();
    await this.rest(150);
  }
  /** What PKM wrote on its own page goes away; the page was empty before. */
  async clears() {
    if (this.view) return;
    await this.send({ type: "keypress", keys: ["CTRL", "A"] }); await this.send({ type: "keypress", keys: ["DELETE"] }); await this.rest(200); }
  /** What stands behind a control that opens a list belongs to it from now on. */
  async behind(k: string) { const t = this.thing(k); this.adopt(t, await this.unfolded(t)); await this.home(); }

  /** Whether it is so now, and in words what was read. */
  is(plan: Plan, start: { size?: number[]; /** How wide the same line is without what is new. */ width?: number; number?: number; numbers?: Map<string, number>; /** All that was there, and what one control said. */ there?: Thing[]; told?: string; texts: string[]; /** What `was(plan)` said before the steps: in a task there is other ink already, and only what changed counts. */ was?: Array<number[] | null> }): Promise<{ yes: boolean; saw: string; measured?: Record<string, unknown> }> { return this.time.during("judge", () => this.isSo(plan, start)); }
  private async isSo(plan: Plan, start: Parameters<Stage["is"]>[1]): Promise<{ yes: boolean; saw: string; measured?: Record<string, unknown> }> {
    const c = plan.check;
    if ("ink" in c || "gone" in c || "width" in c || "size" in c) await this.aside();
    if ("ink" in c || "gone" in c) {
      const shape = "ink" in c ? c.ink : "drag", way = this.way(plan.steps), p = await this.paper();
      if (!p.paper || !way.length) return { yes: false, saw: "no paper to look at" };
      const w = wanted(shape, way, "ink" in c && c.filled === true), spots = [...w.ink, ...w.bare], r = await this.paper(spots.map(s => this.spot(p, s))), changed = (x: number[] | null, i: number) => !start.was || far(x, start.was[i]) > INK / 2,
        // In the colour of the paper it is seen only over something else: then where it was put is that colour now, and some of it was not.
        blank = "ink" in c && !!c.colour && !!r.colour && !!HUES[c.colour.toLowerCase()]?.(r.colour[0], r.colour[1], r.colour[2]), over = blank && r.at.slice(0, w.ink.length).some(changed),
        inked = r.at.map((x, i) => blank ? i < w.ink.length ? over && far(x, r.colour) <= INK : changed(x, i) : far(x, r.colour) > INK && changed(x, i)), on = inked.slice(0, w.ink.length).filter(Boolean).length, off = inked.slice(w.ink.length).filter(Boolean).length;
      const seen = r.at.slice(0, w.ink.length).filter((_, i) => inked[i]) as number[][], mid = seen.length ? [0, 1, 2].map(i => seen.map(x => x[i]).sort((a, b) => a - b)[seen.length >> 1]) : null;
      const saw = `${on} of ${w.ink.length} places on the way have ink${w.bare.length ? `, ${off} of ${w.bare.length} beside it` : ""}${mid ? `, colour ${mid.join(",")}` : ""}`, measured = { on, of: w.ink.length, beside: off, bare: w.bare.length, colour: mid };
      if ("gone" in c) return { yes: on === 0, saw, measured };
      const hue = c.colour ? HUES[c.colour.toLowerCase()] : undefined;
      // How broad it became, when that was asked for.
      const broad = c.broad && way.length > 1 && /^(line|drag)$/.test(shape) && on ? await this.across(p, way) : null, fits = broad === null || Math.abs(broad - c.broad!) <= Math.max(2, c.broad! * .35);
      return { yes: fits && on >= w.ink.length * .8 && off <= w.bare.length * .15 && (!c.colour || !!mid && !!hue?.(mid[0], mid[1], mid[2])), saw: `${saw}${c.colour && mid ? hue ? hue(mid[0], mid[1], mid[2]) ? ` (${c.colour})` : ` (not ${c.colour})` : ` (“${c.colour}” cannot be measured)` : ""}${broad === null ? "" : `, ${broad} px broad${fits ? "" : `, not ${c.broad}`}`}`, measured };
    }
    if ("picture" in c || "view" in c) return { yes: false, saw: "" };
    if ("look" in c) {
      const typed = plan.steps.flatMap(s => "type" in s ? [s.type.trim()] : []).filter(Boolean).at(-1) ?? "", runs = await this.runs(), r = runs && looksLike(runs, typed, c.look);
      return { yes: r === true, saw: runs === null ? "it does not tell how its letters look" : r === null ? `“${clean(typed, 40)}” does not stand there` : `“${clean(typed, 40)}” ${r ? "looks" : "does not look"} so` };
    }
    if ("size" in c) { const p = await this.paper(), same = !p.paper || !start.size || Math.abs(p.paper[2] - start.size[2]) < 3 && Math.abs(p.paper[3] - start.size[3]) < 3; return { yes: !same, saw: `paper ${p.paper ? `${p.paper[2]} × ${p.paper[3]}` : "not found"}`, measured: { size: p.paper } }; }
    if ("width" in c) {
      const p = await this.paper(), way = this.way(plan.steps);
      if (!p.paper || way.length < 2) return { yes: false, saw: "no line to measure" };
      const width = await this.across(p, way), was = start.width;
      return { yes: !!was && width > 0 && (c.width === "more" ? width >= was * 1.4 && width - was >= 2 : width <= was * .7 && was - width >= 2), saw: `the line is ${width} px wide${was === undefined ? "" : `, ${was} px without this`}`, measured: { width, ...(was === undefined ? {} : { was }) } };
    }
    if ("value" in c) {
      // One that shows it may be slow or stay as it was: any of the same name counts, when none says the opposite.
      const now = await this.numbers(c.value), was = start.numbers ?? new Map(), moved = [...now].filter(([k, n]) => was.has(k) && was.get(k) !== n), up = moved.filter(([k, n]) => n > was.get(k)!), name = this.thing(c.value).name, [k, n] = moved[0] ?? [...now][0] ?? ["", undefined];
      // A number that was typed has to be the one that stands there.
      const typed = plan.steps.findLast(s => "type" in s), want = typed && "type" in typed ? /^\s*(-?\d+(?:[.,]\d+)?)\s*(?:%|[a-z]{1,3})?\s*$/i.exec(typed.type)?.[1].replace(",", ".") : undefined;
      return { yes: moved.length > 0 && (want === undefined || moved.some(([, n]) => Math.abs(n - Number(want)) <= Math.max(.01, Math.abs(Number(want)) * .02))) && (c.is === "more" ? up.length === moved.length : up.length === 0), saw: n === undefined ? `“${name}” shows no number` : `“${name}” is ${n}${was.has(k) ? `, it was ${was.get(k)}` : ""}`, measured: { now: n, was: was.get(k) } };
    }
    const now = await this.look();
    if ("selected" in c) { const t = this.thing(c.selected), out = now.find(y => this.same(y, t)), x = out ?? await this.inside(c.selected); return { yes: /^(on|selected|expanded)$/.test(x?.state ?? "") && (!!out || start.told !== undefined && sayingOf(x!) !== start.told), saw: x ? `“${t.name}” is ${x.state ?? "without a state"}` : `“${t.name}” is not in sight` }; }
    if ("changes" in c) { const t = this.thing(c.changes), x = this.nowOf(now, t) ?? await this.inside(c.changes), says = x ? sayingOf(x) : ""; return { yes: !!x && start.told !== undefined && says !== start.told && !(drifted(t.role, start.told, says) && !plan.steps.some(s => "press" in s && s.press === c.changes)), saw: x ? `“${clean(x.name, 60)}”${x.state ? ` is ${x.state}` : ""}${x.value ? ` shows ${clean(x.value, 40)}` : ""}${start.told !== undefined && says !== start.told ? `, it was ${start.told}` : ""}` : `“${t.name}” is not in sight` }; }
    // What was there before did not come from this.
    if ("opens" in c) { const want = c.opens.toLowerCase(), had = start.there ?? [], x = now.find(y => y.name.toLowerCase().includes(want) && !had.some(b => this.same(b, y))); return { yes: !!x, saw: x ? `“${x.name}” is there` : `nothing called “${c.opens}” is there`, ...(x && !PRESSABLE.test(x.role) ? { measured: { window: true } } : {}) }; }
    const typed = plan.steps.some(s => "type" in s), flat = (t: string) => t.replace(/[\s,\u200e\u00a0]/g, "").toLowerCase(), want = flat(String(c.text)), says = (t: string) => { const f = flat(t); if (want.length > 4) return f.includes(want); return new RegExp(`(^|[^\\p{L}\\p{N}.]|(?<=\\p{L})(?=\\p{N})|(?<=\\p{N})(?=\\p{L}))${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${/^-?\d+\.\d{2,}$/.test(want) ? "\\d*" : ""}($|[^\\p{L}\\p{N}.])`, "u").test(t.toLowerCase().replace(/[,\u200e\u00a0]/g, "")) || f === want; }, /* What was typed must be all that stands in a field: behind the old text it changed nothing. */ only = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === String(c.text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""), of = c.in ? this.thing(c.in) : null, new1 = start.there ? now.filter(y => !start.there!.some(b => b.role === y.role && b.name === y.name && (b.value ?? "") === (y.value ?? ""))) : now, /* What stood there before the steps, and stands there still, did not come from them. */ last = plan.steps.findLastIndex(s => "type" in s), more = plan.steps.slice(last + 1).some(s => "press" in s || "key" in s), own = (y: Thing) => more && this.wrote.some(w => w.role === y.role && Math.abs(w.at[0] - y.at[0]) + Math.abs(w.at[1] - y.at[1]) < 12) && flat(this.wrote.map(w => w.text).join("")).includes(want), find = (of: Thing | null) => new1.filter(y => !own(y)).find(y => (of ? y.role === of.role && (y.id ? y.id === of.id : true) : true) && (!typed || /^(edit|document|combo box)$/.test(y.role)) && (typed && y.role !== "document" ? only(y.value ?? "") : says(y.value ?? "") || !PRESSABLE.test(y.role) && says(y.name))), x = find(of) ?? (of && !typed && want.length > 2 ? find(null) : undefined);
    return { yes: !!want && !!x, saw: x ? `“${clean(says(x.value ?? "") ? x.value : x.name, 80)}” stands in ${x.role} ${says(x.value ?? "") ? `“${x.name}”` : ""}`.trim() : `“${c.text}” stands nowhere` };
  }

  /** The number a field, a slider or a line of the status bar shows; of one that is only there while its list is open, the list's own. */
  private async numberOf(k: string): Promise<number | undefined> {
    const all = await this.look();
    for (let t: Thing | undefined = this.thing(k); t; t = t.via ? this.things.find(x => x.k === t!.via) : undefined) {
      const x = all.find(y => this.same(y, t!)) ?? all.find(y => this.like(y, t!)), m = `${x?.value ?? ""} ${x?.name ?? ""}`.replace(/(\d)[,\u00a0](?=\d{3})/g, "$1").match(/-?\d+(?:[.,]\d+)?/);
      if (m) return Number(m[0].replace(",", "."));
    }
    return undefined;
  }

  private numbers(k: string) { return this.time.during("judge", () => this.numbered(k)); }
  private async numbered(k: string): Promise<Map<string, number>> {
    const t = this.thing(k), out = new Map<string, number>(), via = t.via ? this.thing(t.via) : undefined;
    // A line that shows the number as its name has another one now; it stands where it stood.
    const there = (x: Thing) => x.role === "text" && t.role === "text" && t.rect.length > 0 && Math.abs(x.at[1] - t.at[1]) < 4 && Math.abs(x.at[0] - t.at[0]) < 12;
    for (const x of await this.look()) if (x.name === t.name && !PRESSED_ONLY.test(x.role) || this.like(x, t) || there(x) || via && this.like(x, via)) { const m = `${x.value ?? ""} ${x.value === undefined ? x.name : ""}`.replace(/(\d)[,\u00a0](?=\d{3})/g, "$1").match(/-?\d+(?:[.,]\d+)?/); if (m) out.set(there(x) ? "there" : `${x.role}|${x.name}|${x.id ?? ""}`, Number(m[0].replace(",", "."))); }
    return out;
  }

  /** The same control now: by its id when its name tells its state, else by its place. */
  /** It stands where that one stood, as the same kind, and only a part of its name is another: "Color 1: Red" for "Color 1: Black". */
  private renamed(b: Thing, x: Thing) { let i = 0; while (i < b.name.length && b.name[i] === x.name[i]) i++; return b.role === x.role && i > 3 && b.rect.length > 0 && Math.abs(b.at[0] - x.at[0]) + Math.abs(b.at[1] - x.at[1]) < 6; }
  private readonly used = new Set<string>();
  private appeared(by: string, now: Thing[]) { for (const x of now) if (PRESSABLE.test(x.role) && x.name && !this.covers(x, x) && !this.things.some(b => this.same(b, x) || !b.via && (this.like(b, x) || this.renamed(b, x)))) this.things.push({ ...x, k: this.number(), via: by }); }
  private nowOf(now: Thing[], t: Thing): Thing | undefined {
    // "0 characters" is "7 characters" by now: a line that counts is the same line.
    const bare = (s: string) => s.replace(/\d+(?:[.,:]\d+)*/g, "#"), counts = /\d/.test(t.name) ? now.filter(y => y.role === t.role && bare(y.name) === bare(t.name)) : [];
    return now.find(y => this.same(y, t)) ?? now.find(y => this.like(y, t)) ?? now.find(y => y.role === t.role && t.rect.length > 0 && Math.abs(y.at[0] - t.at[0]) + Math.abs(y.at[1] - t.at[1]) < 8) ?? (counts.length === 1 ? counts[0] : undefined);
  }

  /** What is different now; what was not there before gets a number, and stands behind what was pressed last. */
  private learnt(plan: Plan, now: Thing[]) {
    const via = plan.steps.findLast(s => "press" in s) as { press: string } | undefined, out: Array<Record<string, unknown>> = [];
    for (const x of now) {
      const was = this.things.find(b => this.same(b, x)) ?? this.things.find(b => !b.via && (this.like(b, x) || this.renamed(b, x)));
      if (was && was.state === x.state && was.value === x.value && was.name === x.name) continue;
      let k = was?.k;
      if (!was && x.name) { k = `k${Math.max(0, ...this.things.map(t => Number(t.k.slice(1)))) + 1}`; this.things.push({ ...x, k, ...(via ? { via: this.thing(via.press).k } : {}) }); }
      if (out.length < 30) out.push({ k, role: x.role, name: x.name, state: x.state, value: x.value?.slice(0, 60) });
    }
    return out;
  }
  /** As before it: by its own way, else by Ctrl+Z until no ink of it is left. */
  private back(plan: Plan, start: { texts: string[]; size?: number[]; number?: number }): Promise<string> { return this.time.during("back", () => this.backed(plan, start)); }
  private async backed(plan: Plan, start: { texts: string[]; size?: number[]; number?: number }): Promise<string> {
    await this.home();
    const drew = this.way(plan.steps).length > 0;
    for (const [k, n] of [...this.slid]) { this.slid.delete(k); if (!(await this.slideTo(k, n).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; return false; }))) this.say("not as before", { of: this.thing(k).name, was: n }); }
    // A way back that does not work says nothing of the result; what is not as at the start is put right before the next trial.
    if (plan.undo?.length) for (const s of plan.undo) try { await this.step(s); } catch (e) { if (e instanceof Halt || e instanceof Interrupted || this.task.final) throw e; this.say("no way back so", { step: s, why: (e as Error).message }); break; }
    // Its own way back is only one when the number is what it was.
    if (plan.undo?.length && !drew && "value" in plan.check && start.number !== undefined && await this.numberOf(plan.check.value) !== start.number) return "its own way did not bring it back";
    if (!drew) return plan.undo?.length ? `by its own way` : `nothing to undo`;
    const drawn = this.places(plan), bare = () => this.bare(drawn);
    if (await bare()) return `nothing to undo`;
    for (let n = 1; n <= drawn.length && n <= 12; n++) { await this.takesBack(); if (await bare()) return `Ctrl+Z, ${n} time${n > 1 ? "s" : ""}`; }
    return "not";
  }

  /** What functions that are proven pressed: what is new in a plan is what it is about. */
  readonly known = new Set<string>();
  private sign = (s: Step) => "press" in s ? `press ${s.press}` : "set" in s ? `set ${s.set}` : "key" in s ? `key ${chord(s.key).join("+")}` : "";
  /** The same without what is new in it. When it comes out all the same, the new thing has nothing to do with it. */
  private without(plan: Plan): { steps: Step[]; left: string } | null {
    const fresh = (s: Step) => "width" in plan.check && plan.steps.some(x => "set" in x) ? "set" in s : !!this.sign(s) && !this.known.has(this.sign(s)), steps = plan.steps.filter(s => !fresh(s)), out = plan.steps.filter(fresh);
    return out.length && steps.length && !("gone" in plan.check) ? { steps, left: this.words(out).join(", ") } : null;
  }
  private newIn(plan: Plan): { name?: string } { const s = plan.steps.find(x => "press" in x && !this.known.has(this.sign(x))) as { press: string } | undefined; return s ? { name: this.thing(s.press).name } : {}; }
  /** These are tools now: a proven function pressed them. */
  knows(plan: Plan) { for (const s of plan.steps) if (this.sign(s)) this.known.add(this.sign(s)); }
  /** Others of its kind beside it, the nearest first: another tool, another colour. */
  private others(plan: Plan, k: string): Thing[] {
    const t = this.thing(k), n = (x: Thing) => Number(x.k.slice(1)), kind = (x: Thing) => /^(on|off)$/.test(x.state ?? "") ? "switch" : "other", used = new Set(plan.steps.flatMap(s => "press" in s ? [this.thing(s.press).name] : []));
    return this.things.filter(x => x.role === t.role && x.via === t.via && x.name && kind(x) === kind(t) && !x.opens && !used.has(x.name) && mayPress(x.name)).sort((a, b) => Math.abs(n(a) - n(t)) - Math.abs(n(b) - n(t))).slice(0, 3);
  }
  /** What is new on the paper since it was kept, judged by its form. */
  private async came(plan: Plan): Promise<Judged> {
    await this.aside();
    const way = this.way(plan.steps), p = await this.paper();
    if (!p.paper || !way.length || !("ink" in plan.check)) return { yes: false, saw: "no paper to look at" };
    const on = way.length > 1 ? wanted("drag", way).ink : way, r = await this.paper(on.map(s => this.spot(p, s)), { figures: "new" });
    return judge(plan.check, way, [p.paper[2], p.paper[3]], r.figures ?? [], r.at.map(c => far(c, r.colour) > INK ? c : null));
  }
  /** How much of what was made is there: ink on a paper; without one, letters in its fields. */
  private async inks(): Promise<number> { if (this.flat) { const n = (all: Thing[]) => all.filter(t => /^(edit|document)$/.test(t.role)).reduce((sum, t) => sum + (t.value?.length ?? 0), 0); return Math.max(0, n(await this.look()) - n(this.begin ?? [])); } await this.aside(); return ((await this.paper([], { figures: "new" })).figures ?? []).reduce((n, f) => n + f.ink, 0); }
  private result(plan: Plan, start: Start): Promise<Judged> { return this.time.during("judge", () => this.resulted(plan, start)); }
  private async resulted(plan: Plan, start: Start): Promise<Judged> {
    if ("ink" in plan.check) return this.came(plan);
    // Of what was drawn hardly anything is left.
    if ("gone" in plan.check) { const n = await this.inks(), was = start.ink ?? 0; return { yes: was > 0 && n <= was * .1, saw: `${n} of ${was} ${this.flat ? "letters" : "pixels"} of it are left`, measured: { left: n, was } }; }
    if ("view" in plan.check) { const part = (await this.ask<{ since?: { part: number } | null }>("view", { at: this.view, against: true })).since?.part ?? 0; return { yes: part > .002, saw: `${(part * 100).toFixed(1)} % of the view is another picture` }; }
    if ("picture" in plan.check) { const r = (await this.ask<{ relation?: { off: Record<string, number> } | null }>("paper", { points: [], against: true })).relation, off = r?.off[plan.check.picture]; return { yes: off !== undefined && off < .03 && (r!.off.same ?? 1) > .06, saw: off === undefined ? "no picture to compare" : `${Math.round((1 - off) * 100)} % of the picture is ${plan.check.picture}, ${Math.round((1 - (r!.off.same ?? 1)) * 100)} % is as it was` }; }
    return this.is(plan, start);
  }
  /** A press that nothing in the program confirms: neither is it chosen now, nor does anything say its name, nor could the result come from what was chosen before. */
  private unsure(plan: Plan, before: Thing[], now: Thing[]): Thing | null {
    const c = plan.check;
    if (!("ink" in c) || /^(rectangle|ellipse|area)$/.test(c.ink)) return null;
    for (const s of plan.steps) {
      if (!("press" in s) || this.known.has(this.sign(s))) continue;
      const t = this.thing(s.press), says = (x: Thing) => x.name !== t.name && x.name.toLowerCase().includes(t.name.toLowerCase()) && !before.some(b => this.same(b, x));
      if (!now.some(x => this.like(x, t) && /^(on|selected)$/.test(x.state ?? "") || says(x))) return t;
    }
    return null;
  }
  /** Only then: the same without it, and once with another of its kind. */
  private async instead(plan: Plan, start: Start): Promise<{ ok: boolean; before: string; why?: string; note?: string }> {
    const less = this.without(plan), i = plan.steps.findIndex(s => "press" in s && !this.known.has(this.sign(s))), go = async (steps: Step[]) => {
      try { await this.normal(); await this.paper([], { keep: true }); for (const s of plan.before ?? []) await this.step(s); await this.steps(steps, plan.check); return await this.result(plan, start); } catch (e) { if (e instanceof Halt || e instanceof Interrupted || this.task.final) throw e; return null; } finally { if (!this.task.final) await this.back(plan, start).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; }); }
    };
    if (!less) return { ok: true, before: "" };
    const r = await go(less.steps);
    if (!r?.yes) return { ok: true, before: `without it: ${r?.saw ?? "nothing"}` };
    const other = i < 0 ? undefined : this.others(plan, (plan.steps[i] as { press: string }).press)[0], o = other ? await go(plan.steps.map((s, n) => n === i ? { press: other.k } : s)) : null;
    if (other && o && !o.yes) return { ok: true, before: `with “${other.name}” instead it does not come out` };
    return other && o || less.steps.some(s => this.sign(s)) ? { ok: false, before: `without it: ${r.saw}`, why: `it comes out all the same without this: ${less.left}` } : { ok: true, before: "", note: `It also comes out without this: ${less.left}.` };
  }

  /** One try: a picture before, the steps, a picture after; what is new is the result. */
  async run(plan: Plan): Promise<Tried> {
    const at = Date.now(), no = this.refuses(plan), done = (t: Omit<Tried, "ms">): Tried => ({ ...t, ms: Date.now() - at }), c = plan.check, draws = "ink" in c || "gone" in c || "width" in c || "picture" in c || "view" in c;
    if (no) return done({ verdict: "not-tried", say: { is: "mayHarm", ...nameIn(no) }, why: no, saw: "", before: "", back: "" });
    this.byName.clear(); this.wrote = [];
    // Wider by the slider says nothing of a brush that is new as well: one new thing at a time.
    if ("width" in c && plan.steps.some(s => "set" in s)) {
      const more = plan.steps.filter(s => "press" in s && !this.known.has(this.sign(s)) && !/^(on|selected)$/.test(this.begin?.find(b => this.like(b, this.thing(s.press)))?.state ?? ""));
      if (more.length) return done({ verdict: "partly", say: { is: "notSure", ...this.newIn(plan) }, why: `two new things at once: ${this.words(more).join(", ")} and the slider. Prove what the new control does without moving a slider, or use only controls that are proven`, saw: "", before: "", back: "" });
    }
    await this.home();
    const p = await this.paper(), start: Start = { size: p.paper ?? undefined, texts: [] };
    let before = "", saw = "", note = "";
    try {
      await this.time.during("ready", () => this.into([...plan.before ?? [], ...plan.steps][0]));
      for (const s of plan.before ?? []) await this.step(s);
      Object.assign(start, await this.notes(plan));
      if (!draws) { const b = await this.is(plan, "text" in c ? { ...start, there: undefined } : start); before = b.saw; if (b.yes) return done({ verdict: "partly", say: { is: "before" }, why: "it was so before anything was done, so nothing is proven", saw: b.saw, before, back: await this.back(plan, start) }); }
      if ("width" in c) {
        // The same line without what is new, once: wider than what?
        const less = this.without(plan);
        if (less) { await this.steps(less.steps, c); const r = await this.is(plan, start); start.width = Number(r.measured?.width) || undefined; before = r.saw; await this.back(plan, start); }
      }
      if (draws) await this.paper([], { keep: true });
      if ("view" in c) { if (!this.view) throw new Error("no view is known in this window"); await this.ask("view", { at: this.view, keep: true }); }
      const was = "ink" in c && plan.steps.some(s => "press" in s && !this.known.has(this.sign(s))) ? await this.look() : [], steps = [...plan.steps], last = "gone" in c || "picture" in c ? steps.pop()! : null;
      let came: Seen | null = null;
      for (const [i, s] of steps.entries()) {
        const fresh = "press" in s && !this.used.has(s.press);
        await this.step(s, i === steps.length - 1 ? this.shows(c) : undefined); came = this.seen;
        // The first press of a control may bring others into sight, which the next step closes again.
        if (fresh && this.flat) { this.used.add((s as { press: string }).press); await this.rest(60); this.appeared((s as { press: string }).press, await this.look()); }
      }
      if (last && "picture" in c) { await this.home(); await this.aside(true); await this.paper([], { keep: true }); await this.step(last, {}); came = this.seen; }
      else if (last) {
        // First that it is there, then that it is gone.
        for (const end = Date.now() + 1200; !(start.ink = await this.inks()) && Date.now() < end;) await this.rest(200);
        before = `${start.ink} ${this.flat ? "letters" : "pixels"} were there`;
        if (!start.ink) return done({ verdict: "not-seen", say: { is: "nothing" }, why: "nothing was drawn that could go", saw: "nothing new on the paper", before, back: await this.back(plan, start) });
        await this.step(last, {}); came = this.seen;
      }
      let r = await this.result(plan, start);
      // The picture stood still before: only what a program says a little later than it shows is waited for.
      for (const end = Date.now() + (came ? 400 : this.flat ? 700 : 1500); !r.yes && Date.now() < end; r = await this.result(plan, start)) await this.time.during("judge", () => this.rest(200));
      // A shape may still be chosen, with a frame and handles around it: a click beside it lets it go.
      if (!r.yes && "ink" in c && /^(rectangle|ellipse|line)$/.test(c.ink) && await this.time.during("judge", () => this.letGo(plan))) { r = await this.result(plan, start); if (r.yes) note = "It is finished by a click beside it."; }
      saw = r.saw;
      const now = await this.look(), who = r.yes ? this.unsure(plan, was, now) : null, fresh = this.learnt(plan, now), seen = r.yes ? undefined : { new: fresh, paper: (await this.paper()).paper };
      const back = await this.back(plan, start);
      if (who) {
        const o = await this.instead(plan, start);
        [before, note] = [o.before, [note, o.note].filter(Boolean).join(" ")];
        if (!o.ok) return done({ verdict: "partly", say: { is: "notSure", name: who.name }, why: o.why, saw, before, back, ...(r.measured ? { measured: r.measured } : {}) });
      }
      if (r.yes) this.knows(plan);
      if (this.byName.size) note = `${note} Pressed by the program's own interface, not by the mouse: ${[...this.byName].join(", ")}.`.trim();
      return done({ verdict: r.yes ? "proven" : "not-seen", ...(r.yes ? {} : { say: { is: "nothing" as const } }), saw, before, back, ...(note ? { note } : {}), ...(r.measured ? { measured: r.measured } : {}), ...(seen ? { seen } : {}) });
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      if (this.task.final) throw new Halt("the task is over");
      if (await this.gone()) throw new Lost("closed", "its window was closed");
      const why = clean((error as Error).message, 200), back = await this.back(plan, start).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; return "not"; });
      return done({ verdict: "blocked", say: { is: stale(error) ? "covered" : /is not there now/.test(why) ? "gone" : "other", ...nameIn(why) }, why, saw, before, back });
    }
  }
  /** What is typed goes into the text, also when a menu had the keyboard before or something is still selected there. */
  private async into(first?: Step) {
    if (!this.flat || !first || !("type" in first || "key" in first)) return;
    const d = (await this.look()).filter(t => t.role === "document");
    if (d.length === 1) { await this.click(d[0]); await this.rest(60); }
  }
  /** A click on an empty corner of the paper, away from what was drawn. */
  async letGo(plan: Plan): Promise<boolean> {
    const way = this.way(plan.steps), p = await this.paper(), free = ([[.94, .94], [.06, .94], [.94, .06]] as Spot[]).find(s => way.every(w => Math.hypot(w[0] - s[0], w[1] - s[1]) > .12));
    if (!p.paper || !free) return false;
    const [x, y] = this.spot(p, free);
    this.over = true;
    await this.send({ type: "click", x, y, space: "screen" });
    await this.rest(200);
    return true;
  }

  /** The steps as a person reads them. */
  words(steps: Step[]): string[] {
    const place = ([x, y]: Spot) => `${Math.round(x * 100)} %, ${Math.round(y * 100)} %`;
    return steps.flatMap(s => {
      if ("press" in s) { const t = this.things.find(x => x.k === s.press) ?? this.thing(s.press), via = t.via ? this.things.find(x => x.k === t.via) : undefined; return [via ? `Open **${via.name}** and press **${t.name}**` : `Press **${t.name}** (${t.role})`]; }
      if ("set" in s) return [`Set **${this.thing(s.set).name}** to about ${Math.round(s.to * 100)} % of its way`];
      if ("key" in s) return [`Press ${chord(s.key).map(k => k[0] + k.slice(1).toLowerCase()).join("+")}`];
      if ("type" in s) return [`Type “${s.type}”`];
      if ("point" in s) return [`Click on the paper (tried at ${place(s.point)} of it)`];
      if ("drag" in s) return [`Drag on the paper (tried from ${place(s.drag[0])} to ${place(s.drag.at(-1)!)} of it)`];
      return [];
    });
  }
  checkWords(c: Check): string {
    if ("look" in c) return `what is typed then looks ${{ title: "like a title", heading: "like a heading", bold: "bold", italic: "italic", item: "like a point of a list" }[c.look]}`;
    if ("ink" in c) return `${{ drag: "ink along the way that was drawn", line: "a straight line between both ends", rectangle: "the four sides of a rectangle, nothing inside", shape: "a closed shape from one corner to the other", ellipse: "an oval, nothing inside", point: "ink at that place", area: "colour all around the place that was clicked" }[c.ink]}${c.filled ? ", filled" : ""}${c.colour ? `, in ${c.colour}` : ""}${c.broad ? `, about ${c.broad} px broad` : ""}`;
    if ("gone" in c) return "what was drawn last is gone";
    if ("picture" in c) return `the picture is ${c.picture}`;
    if ("view" in c) return "the view looks different";
    if ("selected" in c) return `“${this.thing(c.selected).name}” is chosen`;
    if ("value" in c) return `“${this.thing(c.value).name}” shows ${c.is === "more" ? "more" : "less"} than before`;
    if ("width" in c) return `the line is ${c.width === "more" ? "wider" : "thinner"} than before`;
    if ("size" in c) return "the paper has another size";
    if ("changes" in c) return `“${this.thing(c.changes).name}” says something else`;
    if ("opens" in c) return `“${c.opens}” appears`;
    return `“${c.text}” stands ${c.in ? `in ${this.thing(c.in).name || "the field"}` : "there"}`;
  }
}
export class Interrupted extends Error {}
const rectOf = (n: unknown): number[] => { const r = (n as { rect?: { x: number; y: number; width: number; height: number } }).rect; return r ? [r.x, r.y, r.width, r.height] : []; };
