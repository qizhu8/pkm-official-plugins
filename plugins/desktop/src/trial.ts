/**
 * One function of a program, tried out on a new, empty document of its own: do this, and this must be seen. Whoever thought of it (a model, its
 * help, the user), only what this program reads back counts: the same check must say no before and yes after.
 *
 * What may change, open, save, send or delete something is never pressed here, whatever the plan says.
 */
import type { DesktopTask } from "./desktop.js";
import { clean } from "./request.js";
import { kindOf } from "./safety.js";

export interface Thing { k: string; role: string; name: string; id?: string; state?: string; value?: string; /** What has to be opened first. */ via?: string; at: [number, number]; rect: number[] }
export type Spot = [number, number];
/** Places are parts of the paper, from 0,0 at its upper left to 1,1. */
export type Step = { press: string } | { key: string } | { drag: Spot[] } | { point: Spot } | { type: string } | { wait: number };
export type Shape = "drag" | "line" | "rectangle" | "ellipse" | "point" | "area";
export type Check = { ink: Shape; colour?: string; filled?: boolean } | { gone: true } | { selected: string } | { text: string; in?: string } | { size: true } | { opens: string };
export interface Plan { name: string; zh?: string; area: string; role?: string; expect: string; before?: Step[]; steps: Step[]; check: Check; undo?: Step[]; cautions?: Array<{ kind?: string; text: string }>; from?: string }
export type Verdict = "proven" | "partly" | "not-seen" | "not-tried" | "stopped";
export interface Tried { verdict: Verdict; saw: string; why?: string; before: string; ms: number; /** Not needed, but true. */ note?: string; /** Whether it was brought back, and how. */ back: string; measured?: Record<string, unknown>; seen?: Record<string, unknown> }
interface Paper { window: number[]; app: string; scale: number; paper: number[] | null; colour: number[] | null; at: Array<number[] | null> }
export class Halt extends Error {}

/** On paper of its own much may be done that would be too much elsewhere (cut, format, clear). Never what goes out of the program, saves, opens, deletes, costs something, or changes settings. */
const NEVER = /\b(save|export|import|print|scan|open|new|load|recent|close|exit|quit|log ?(in|out|on|off)|sign ?(in|out)|accounts?|profile|share|send|e-?mail|publish|upload|download|sync|connect|buy|order|upgrade|update|install|activate|licen[cs]e|restart|delete|remove|web ?site|online|store|feedback|rate|run|execute|macro|settings?|options|preferences|desktop background|wallpaper|copilot|cocreator|image creator|generative|generate|record|camera|microphone)s?\b|保存|另存|导出|导入|打印|扫描|打开|新建|加载|最近|关闭|退出|登录|注销|账户|帐户|分享|共享|发送|邮件|发布|上传|下载|同步|连接|购买|升级|更新|安装|激活|许可|重启|删除|移除|网站|在线|商店|反馈|运行|执行|宏|设置|选项|首选项|桌面背景|壁纸|生成|录制|相机|麦克风/i;
export const mayPress = (name: string) => !!name.trim() && !NEVER.test(name) && kindOf(name) === null;

/** Beside the names nobody presses here: keys that save, open, print, close, send, or belong to Windows. */
const FORBIDDEN_KEYS = /WIN|^ALT\+F4$|^F(1[0-2]|[1-9])$|^CTRL\+(SHIFT\+)?(S|O|P|N|W|T|Q|F4|ENTER|DELETE)$|^ALT\+(ENTER|SPACE|TAB)$|^SHIFT\+DELETE$|^CTRL\+(ALT|SHIFT)\+(DELETE|ESC)$|PRINT/;
export const chord = (k: string) => k.toUpperCase().replace(/\s+/g, "").replace(/CONTROL/, "CTRL").replace(/ESCAPE/, "ESC").split("+").filter(Boolean);
export const mayKey = (k: string) => { const c = chord(k); return c.length > 0 && c.length < 5 && !FORBIDDEN_KEYS.test(c.join("+")) && c.every(x => /^([A-Z0-9]|CTRL|ALT|SHIFT|ESC|ENTER|TAB|SPACE|BACKSPACE|DELETE|HOME|END|UP|DOWN|LEFT|RIGHT|PAGEUP|PAGEDOWN|PLUS|MINUS|EQUALS)$/.test(x)); };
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

export class Stage {
  things: Thing[] = [];
  /** The window made for this: nothing is done in another one. */
  window = 0;
  app = "";
  /** What it looked like on the way, for Copy result. */
  log: Array<Record<string, unknown>> = [];
  constructor(readonly task: DesktopTask) {}

  private ask<T>(op: string, p: Record<string, unknown> = {}, ms = 20_000) { if (this.task.final) throw new Halt("the task is over"); return this.task.link.request<T>(op, p, ms); }
  async send(...actions: Array<Record<string, unknown>>) {
    if (!(await this.task.myTurn())) throw new Halt("the task is over");
    const r = await this.ask<{ status: string; reason?: string; results?: Array<{ error?: string }> }>("act", { actions, speed: "fast" }, 60_000);
    if (r.status === "interrupted" || r.status === "paused") throw new Interrupted("you took the mouse or the keyboard");
    if (r.status !== "completed") throw new Error(r.results?.map(x => x.error).find(Boolean) ?? r.reason ?? r.status);
  }
  async windows() { return (await this.ask<{ windows: Array<{ window?: number; app: string; title?: string; front?: boolean; minimized?: boolean }> }>("own.windows", {}, 15_000)).windows.filter(w => w.window !== undefined); }
  /** Where the paper was before anything was on it: a line over all of it, or a fill, makes two of it to the eye. It goes along with its window. */
  private kept: { window: number[]; paper: number[]; colour: number[] | null } | null = null;
  async keepPaper() { this.kept = null; const p = await this.paper(); this.kept = p.paper ? { window: p.window, paper: p.paper, colour: p.colour } : null; }
  async paper(points: number[][] = []): Promise<Paper> { const none: Paper = { window: [], app: "", scale: 1, paper: null, colour: null, at: [] }; if (this.flat) return none; const p = await this.ask<Paper>("paper", { points }).catch(() => none), k = this.kept; return k && p.window.length && p.window[2] === k.window[2] && p.window[3] === k.window[3] ? { ...p, paper: [k.paper[0] + p.window[0] - k.window[0], k.paper[1] + p.window[1] - k.window[1], k.paper[2], k.paper[3]], colour: k.colour } : p; }
  /** A calm part of a window looks like paper; with buttons on it, it is none. */
  private flat = false;
  private async isPaper() {
    this.flat = false;
    const p = (await this.paper()).paper;
    if (p) this.flat = (await this.look()).filter(t => PRESSABLE.test(t.role) && t.at[0] > p[0] && t.at[0] < p[0] + p[2] && t.at[1] > p[1] && t.at[1] < p[1] + p[3]).length > 1;
  }

  /** A new window of the program, or why there is none: a document of his that is open is never touched. */
  async open(app: string, ms = 15_000): Promise<void> {
    const before = new Set((await this.windows()).map(w => w.window));
    await this.send({ type: "open", app });
    for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 250))) {
      const now = await this.windows(), mine = now.find(w => !before.has(w.window) && (w.front || now.length === 1)) ?? (Date.now() > end - ms * .6 ? now.find(w => !before.has(w.window)) : undefined);
      if (mine) { this.window = mine.window!; this.app = mine.app; await new Promise(r => setTimeout(r, 700)); return; }
      if (Date.now() > end) throw new Error(now.some(w => before.has(w.window)) ? "it opened no new window: it is open already. Close it first, so that PKM touches nothing of yours." : "it opened no window");
    }
  }
  /** `first`: a window just opened; whether it has paper at all is found out once. */
  async isEmpty(first = false): Promise<string | null> {
    if (first) await this.isPaper();
    const p = await this.paper();
    if (p.paper) { const [x, y, w, h] = p.paper, grid = [.1, .3, .5, .7, .9].flatMap(i => [.1, .3, .5, .7, .9].map(j => [Math.round(x + w * i), Math.round(y + h * j)])), { at, colour } = await this.paper(grid); return at.some(c => far(c, colour) > INK) ? "there is something on the paper already" : null; }
    const text = (await this.look()).find(t => /^(document|edit)$/.test(t.role) && t.value?.trim());
    return text ? "there is text in it already" : null;
  }

  /** What is in the window now; names, never pictures. */
  async look(): Promise<Thing[]> {
    const nodes = await this.task.elements();
    return nodes.filter(n => n.at && (n.name || n.value)).map(n => ({ k: "", role: n.role, name: clean(n.name, 80), ...((n as { automationId?: string }).automationId ? { id: (n as { automationId?: string }).automationId } : {}), ...((n as { state?: string }).state ? { state: (n as { state?: string }).state } : {}), ...(n.value !== undefined ? { value: String(n.value).slice(0, 400) } : {}), at: [n.at!.x, n.at!.y], rect: rectOf(n) }));
  }
  private same = (a: Thing, b: Thing) => a.role === b.role && a.name === b.name && (a.id ?? "") === (b.id ?? "");
  /** Everything with a name, and what stands in menus that only show something. */
  async survey(said: (n: number) => void): Promise<Thing[]> {
    let n = 0;
    const base = await this.look(), all: Thing[] = base.map(t => ({ ...t, k: `k${++n}` }));
    this.things = all;
    const opens = all.filter(t => t.state === "collapsed" || t.role === "menu item").filter(t => mayPress(t.name)).slice(0, 25);
    for (const t of opens) {
      said(all.length);
      try {
        await this.click(t);
        await new Promise(r => setTimeout(r, 350));
        const now = await this.look();
        for (const x of now) if (!base.some(b => this.same(b, x)) && !all.some(b => b.via === t.k && this.same(b, x))) all.push({ ...x, k: `k${++n}`, via: t.k });
      } catch (error) { if (error instanceof Halt || error instanceof Interrupted) throw error; }
      await this.home();
    }
    return all;
  }
  /** Menus are closed, and the window made for this is the one in front. */
  async home() {
    for (let i = 0; i < 3; i++) {
      const w = (await this.windows()).find(x => x.window === this.window);
      if (!w) throw new Halt("its window is gone");
      const now = await this.look(), more = now.filter(x => !this.things.some(b => !b.via && this.same(b, x)));
      if (w.front !== false && !more.length) return;
      await this.send({ type: "keypress", keys: ["ESC"] });
      await new Promise(r => setTimeout(r, 150));
    }
  }
  private async click(t: Thing) {
    // Into a text, to write there: that changes nothing.
    if (/^(document|edit)$/.test(t.role)) return this.send({ type: "click", x: t.at[0], y: t.at[1], space: "screen" });
    if (!PRESSABLE.test(t.role)) throw new Error(`“${t.name}” is no button`);
    if (!mayPress(t.name)) throw new Error(`“${t.name}” may save, open, send or delete something`);
    await this.send({ type: "click", x: t.at[0], y: t.at[1], space: "screen", verify: { name: t.name, role: t.role } });
  }
  thing(k: string) { const t = this.things.find(x => x.k === k) ?? this.things.find(x => x.name.toLowerCase() === k.toLowerCase()); if (!t) throw new Error(`nothing here is called ${k}`); return t; }
  /** Where it is now: a list may have moved, a menu has to be opened first. */
  private async find(k: string): Promise<Thing> {
    const t = this.thing(k), look = async () => (await this.look()).find(x => this.same(x, t));
    let now = await look();
    if (!now && t.via) { await this.press(t.via); await new Promise(r => setTimeout(r, 350)); now = await look(); }
    if (!now) throw new Error(`“${t.name}” is not there now`);
    return { ...now, k: t.k };
  }
  private async press(k: string) { await this.click(await this.find(k)); }

  spot(p: Paper, s: Spot): number[] { const [x, y, w, h] = p.paper!, c = (v: number) => Math.min(.97, Math.max(.03, Number(v) || 0)); return [Math.round(x + w * c(s[0])), Math.round(y + h * c(s[1]))]; }
  private async needPaper() { const p = await this.paper(); if (!p.paper) throw new Error("no paper to draw on was found in this window"); return p; }
  /** Why this plan is not carried out, before anything is done; null: it may. */
  refuses(plan: Plan): string | null {
    for (const s of [...plan.before ?? [], ...plan.steps, ...plan.undo ?? []]) {
      if ("press" in s) { let t: Thing; try { t = this.thing(s.press); } catch (error) { return (error as Error).message; } for (let x: Thing | undefined = t; x; x = x.via ? this.things.find(y => y.k === x!.via) : undefined) if (!/^(document|edit)$/.test(x.role) && !mayPress(x.name)) return `“${x.name}” may save, open, send or delete something`; }
      if ("key" in s && !mayKey(s.key)) return `${s.key} may save, open, close or send something`;
      if ("type" in s && (typeof s.type !== "string" || s.type.length > 80)) return "too much text";
    }
    return null;
  }
  async step(s: Step) {
    if ("press" in s) await this.press(s.press);
    else if ("key" in s) await this.send({ type: "keypress", keys: chord(s.key) });
    else if ("type" in s) await this.send({ type: "type", text: s.type });
    else if ("wait" in s) await new Promise(r => setTimeout(r, Math.min(3000, Math.max(0, Number(s.wait) || 0))));
    else if ("point" in s) { const p = await this.needPaper(), [x, y] = this.spot(p, s.point); await this.send({ type: "click", x, y, space: "screen" }); }
    else { const p = await this.needPaper(), way = s.drag.map(q => this.spot(p, q)), path = way.slice(1).flatMap((b, i) => Array.from({ length: 24 }, (_, n) => [Math.round(way[i][0] + (b[0] - way[i][0]) * n / 24), Math.round(way[i][1] + (b[1] - way[i][1]) * n / 24)])); await this.send({ type: "path", space: "screen", path: [...path, way.at(-1)!], gapUs: 6000 }); }
    await new Promise(r => setTimeout(r, 120));
  }

  /** The last thing done on the paper by these steps. */
  way(steps: Step[]): Spot[] { const s = steps.findLast(x => "drag" in x || "point" in x); return !s ? [] : "drag" in s ? s.drag : "point" in s ? [s.point] : []; }
  /** The colours at the places a check will look at, to be taken before the steps. */
  async was(plan: Plan): Promise<Array<number[] | null>> { const c = plan.check, way = this.way(plan.steps), p = await this.paper(); if (!p.paper || !way.length || !("ink" in c)) return []; const w = wanted(c.ink, way, c.filled === true); return (await this.paper([...w.ink, ...w.bare].map(s => this.spot(p, s)))).at; }
  /** Whether it is so now, and in words what was read. */
  async is(plan: Plan, start: { size?: number[]; texts: string[]; /** What `was(plan)` said before the steps: in a task there is other ink already, and only what changed counts. */ was?: Array<number[] | null> }): Promise<{ yes: boolean; saw: string; measured?: Record<string, unknown> }> {
    const c = plan.check;
    if ("ink" in c || "gone" in c) {
      const shape = "ink" in c ? c.ink : "drag", way = this.way(plan.steps), p = await this.paper();
      if (!p.paper || !way.length) return { yes: false, saw: "no paper to look at" };
      const w = wanted(shape, way, "ink" in c && c.filled === true), spots = [...w.ink, ...w.bare], r = await this.paper(spots.map(s => this.spot(p, s))), inked = r.at.map((x, i) => far(x, r.colour) > INK && (!start.was || far(x, start.was[i]) > INK / 2)), on = inked.slice(0, w.ink.length).filter(Boolean).length, off = inked.slice(w.ink.length).filter(Boolean).length;
      const seen = r.at.slice(0, w.ink.length).filter((_, i) => inked[i]) as number[][], mid = seen.length ? [0, 1, 2].map(i => seen.map(x => x[i]).sort((a, b) => a - b)[seen.length >> 1]) : null;
      const saw = `${on} of ${w.ink.length} places on the way have ink${w.bare.length ? `, ${off} of ${w.bare.length} beside it` : ""}${mid ? `, colour ${mid.join(",")}` : ""}`, measured = { on, of: w.ink.length, beside: off, bare: w.bare.length, colour: mid };
      if ("gone" in c) return { yes: on === 0, saw, measured };
      const hue = c.colour ? HUES[c.colour.toLowerCase()] : undefined;
      return { yes: on >= w.ink.length * .8 && off <= w.bare.length * .15 && (!c.colour || !!mid && !!hue?.(mid[0], mid[1], mid[2])), saw: `${saw}${c.colour && mid ? hue ? hue(mid[0], mid[1], mid[2]) ? ` (${c.colour})` : ` (not ${c.colour})` : ` (“${c.colour}” cannot be measured)` : ""}`, measured };
    }
    if ("size" in c) { const p = await this.paper(), same = !p.paper || !start.size || Math.abs(p.paper[2] - start.size[2]) < 3 && Math.abs(p.paper[3] - start.size[3]) < 3; return { yes: !same, saw: `paper ${p.paper ? `${p.paper[2]} × ${p.paper[3]}` : "not found"}`, measured: { size: p.paper } }; }
    const now = await this.look();
    if ("selected" in c) { const t = this.thing(c.selected), x = now.find(y => this.same(y, t)); return { yes: /^(on|selected|expanded)$/.test(x?.state ?? ""), saw: x ? `“${t.name}” is ${x.state ?? "without a state"}` : `“${t.name}” is not in sight` }; }
    if ("opens" in c) { const want = c.opens.toLowerCase(), x = now.find(y => y.name.toLowerCase().includes(want)); return { yes: !!x, saw: x ? `“${x.name}” is there` : `nothing called “${c.opens}” is there` }; }
    const typed = plan.steps.some(s => "type" in s), flat = (t: string) => t.replace(/[\s,\u200e\u00a0]/g, "").toLowerCase(), want = flat(String(c.text)), says = (t: string) => { const f = flat(t); if (want.length > 4) return f.includes(want); return new RegExp(`(^|[^\\p{L}\\p{N}.]|(?<=\\p{L})(?=\\p{N})|(?<=\\p{N})(?=\\p{L}))${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}.])`, "u").test(t.toLowerCase().replace(/[,\u200e\u00a0]/g, "")) || f === want; }, of = c.in ? this.thing(c.in) : null, x = now.find(y => (of ? y.role === of.role && (y.id ? y.id === of.id : true) : !typed || !PRESSABLE.test(y.role)) && (says(y.value ?? "") || says(y.name)));
    return { yes: !!want && !!x, saw: x ? `“${clean(x.value ?? x.name, 80)}” stands there` : `“${c.text}” stands nowhere` };
  }

  /** What is different now; what was not there before gets a number, and stands behind what was pressed last. */
  private learnt(plan: Plan, now: Thing[]) {
    const via = plan.steps.findLast(s => "press" in s) as { press: string } | undefined, out: Array<Record<string, unknown>> = [];
    for (const x of now) {
      const was = this.things.find(b => this.same(b, x));
      if (was && was.state === x.state && was.value === x.value) continue;
      let k = was?.k;
      if (!was && x.name) { k = `k${Math.max(0, ...this.things.map(t => Number(t.k.slice(1)))) + 1}`; this.things.push({ ...x, k, ...(via ? { via: this.thing(via.press).k } : {}) }); }
      if (out.length < 30) out.push({ k, role: x.role, name: x.name, state: x.state, value: x.value?.slice(0, 60) });
    }
    return out;
  }
  /** As before it: by its own way, else by Ctrl+Z until no ink of it is left. */
  private async back(plan: Plan, start: { texts: string[]; size?: number[] }): Promise<string> {
    await this.home();
    const drew = this.way(plan.steps).length > 0;
    if (plan.undo?.length) for (const s of plan.undo) await this.step(s);
    if (!drew) return plan.undo?.length ? "by its own way" : "nothing to undo";
    // Everything these steps drew, not only the last of it.
    const drawn = [...plan.before ?? [], ...plan.steps].flatMap(s => "drag" in s ? wanted("drag", s.drag).ink : "point" in s ? wanted("area", [s.point]).ink : []);
    const bare = async () => { const p = await this.paper(); if (!p.paper) return true; const r = await this.paper(drawn.map(s => this.spot(p, s))); return !r.at.some(c => far(c, r.colour) > INK) && (await this.isEmpty()) === null; };
    if (await bare()) return "nothing to undo";
    for (let n = 1; n <= drawn.length && n <= 12; n++) { await this.send({ type: "keypress", keys: ["CTRL", "Z"] }); await new Promise(r => setTimeout(r, 180)); if (await bare()) return `Ctrl+Z, ${n} time${n > 1 ? "s" : ""}`; }
    return "not";
  }

  /** What functions that are proven pressed: what is new in a plan is what it is about. */
  readonly known = new Set<string>();
  private sign = (s: Step) => "press" in s ? `press ${s.press}` : "key" in s ? `key ${chord(s.key).join("+")}` : "";
  /** The same without what is new in it. When it comes out all the same, the new thing has nothing to do with it. */
  private without(plan: Plan): { steps: Step[]; left: string } | null {
    const fresh = (s: Step) => !!this.sign(s) && !this.known.has(this.sign(s)), steps = plan.steps.filter(s => !fresh(s)), out = plan.steps.filter(fresh);
    return out.length && steps.length && !("gone" in plan.check) ? { steps, left: this.words(out).join(", ") } : null;
  }
  async run(plan: Plan): Promise<Tried> {
    const at = Date.now(), no = this.refuses(plan), done = (t: Omit<Tried, "ms">): Tried => ({ ...t, ms: Date.now() - at });
    if (no) return done({ verdict: "not-tried", why: no, saw: "", before: "", back: "" });
    await this.home();
    const p = await this.paper(), start = { size: p.paper ?? undefined, texts: [] as string[] };
    let before = "", saw = "", note: string | undefined;
    try {
      for (const s of plan.before ?? []) await this.step(s);
      const undoes = "gone" in plan.check, steps = [...plan.steps], last = undoes ? steps.pop()! : null;
      if (!undoes) { const b = await this.is(plan, start); before = b.saw; if (b.yes) return done({ verdict: "partly", why: "it was so before anything was done, so nothing is proven", saw: b.saw, before, back: await this.back(plan, start) }); }
      const less = this.without(plan);
      if (less) {
        let came = false, said = "";
        try { for (const s of less.steps) await this.step(s); const r = await this.is(plan, start); [came, said] = [r.yes, r.saw]; } catch (error) { if (error instanceof Halt || error instanceof Interrupted || this.task.final) throw error; }
        const back = await this.back(plan, start);
        before = `without the new part: ${said || "nothing"}`;
        // Only a drag or a click did it: what was chosen before does it too, and that is no lie. With something that is proven for another function it is.
        if (came && !less.steps.some(s => this.sign(s))) note = `It also comes out without this: ${less.left}.`;
        else if (came) return done({ verdict: "partly", why: `it comes out all the same without this: ${less.left}. Choose something else first (before), so that this is what makes the difference`, saw: said, before, back });
        for (const s of plan.before ?? []) await this.step(s);
      }
      for (const s of steps) await this.step(s);
      // What is to go must have been there.
      if (last) { const b = await this.is({ ...plan, check: { ink: "drag" } }, start); before = b.saw; if (!b.yes) return done({ verdict: "not-seen", why: "nothing was drawn that could go", saw: b.saw, before, back: await this.back(plan, start) }); await this.step(last); }
      let r = await this.is(plan, start);
      for (const end = Date.now() + 1500; !r.yes && Date.now() < end; r = await this.is(plan, start)) await new Promise(x => setTimeout(x, 250));
      saw = r.saw;
      const seen = r.yes ? undefined : { new: this.learnt(plan, await this.look()) };
      if (r.yes) for (const s of plan.steps) if (this.sign(s)) this.known.add(this.sign(s));
      return done({ verdict: r.yes ? "proven" : "not-seen", saw, before, back: await this.back(plan, start), ...(note ? { note } : {}), ...(r.measured ? { measured: r.measured } : {}), ...(seen ? { seen } : {}) });
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      if (this.task.final) throw new Halt("the task is over");
      const why = clean((error as Error).message, 200), back = await this.back(plan, start).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; return "not"; });
      return done({ verdict: "not-seen", why, saw, before, back });
    }
  }

  /** The steps as a person reads them. */
  words(steps: Step[]): string[] {
    const place = ([x, y]: Spot) => `${Math.round(x * 100)} %, ${Math.round(y * 100)} %`;
    return steps.flatMap(s => {
      if ("press" in s) { const t = this.things.find(x => x.k === s.press) ?? this.thing(s.press), via = t.via ? this.things.find(x => x.k === t.via) : undefined; return [via ? `Open **${via.name}** and press **${t.name}**` : `Press **${t.name}** (${t.role})`]; }
      if ("key" in s) return [`Press ${chord(s.key).map(k => k[0] + k.slice(1).toLowerCase()).join("+")}`];
      if ("type" in s) return [`Type “${s.type}”`];
      if ("point" in s) return [`Click on the paper (tried at ${place(s.point)} of it)`];
      if ("drag" in s) return [`Drag on the paper (tried from ${place(s.drag[0])} to ${place(s.drag.at(-1)!)} of it)`];
      return [];
    });
  }
  checkWords(c: Check): string {
    if ("ink" in c) return `${{ drag: "ink along the way that was drawn", line: "a straight line between both ends", rectangle: "the four sides of a rectangle, nothing inside", ellipse: "an oval, nothing inside", point: "ink at that place", area: "colour all around the place that was clicked" }[c.ink]}${c.filled ? ", filled" : ""}${c.colour ? `, in ${c.colour}` : ""}`;
    if ("gone" in c) return "what was drawn last is gone";
    if ("selected" in c) return `“${this.thing(c.selected).name}” is chosen`;
    if ("size" in c) return "the paper has another size";
    if ("opens" in c) return `“${c.opens}” is there`;
    return `“${c.text}” stands ${c.in ? `in ${this.thing(c.in).name || "the field"}` : "there"}`;
  }
}
export class Interrupted extends Error {}
const rectOf = (n: unknown): number[] => { const r = (n as { rect?: { x: number; y: number; width: number; height: number } }).rect; return r ? [r.x, r.y, r.width, r.height] : []; };
