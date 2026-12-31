/**
 * Trying out a program without a model looking at every step: PKM rests the pointer on each button, presses what is harmless, sees what is
 * different, goes back and proves that it is as before. All of it comes back at once, in words and in one picture (helper, core/survey.rs).
 *
 * Nothing that saves, prints, sends, deletes, buys, signs in, opens or closes is ever pressed here, nor a button whose name nobody knows.
 */
import type { PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import { addTo, type Button, type Does, doesInWords, guideOf, sameLook, saysSame } from "./guide.js";
import { clean } from "./request.js";
import { kindOf } from "./safety.js";

interface Item { n: number; at: [number, number]; rect: number[]; name?: string | null; role?: string | null; look?: string | null }
interface After { what: Does["what"]; part: number; tip?: string | null; side?: string; title?: string; new?: string[]; place?: number[]; moved?: { how: string; by?: number[]; times?: number; degrees?: number } }
export interface Tried { n: number; name?: string; from?: Button["from"]; role?: string; look?: string; does?: Does; not?: string }
export interface Survey { app: string; title: string; found: number; tried: Tried[]; /** They have neither a name nor a tip: somebody has to look at the picture. */ nameless: number[]; stopped?: string; seconds: number }
export interface Try { do: "hover" | "click" | "drag" | "wheel" | "keys"; at?: number[] | string; by?: number[]; button?: string; hold?: string[]; keys?: string[]; /** A tool to choose before a drag, by its name or place. */ first?: number[] | string; /** How to undo it, when Esc, the same again or the way back do not. */ back?: string[] }

/** By its name it may do more than show something. Rather one too many: such a button is only named. */
const NEVER = /\b(save|export|import|print|open|new|load|recent|close|exit|quit|end|log ?(in|out|on|off)|sign ?(in|out)|account|share|send|e-?mail|publish|upload|download|sync|connect|buy|order|upgrade|update|install|activate|licen[cs]e|delete|remove|clear|discard|reset all|restart|record|stamp|markup|comment|note|annotate|draw|sketch|erase|cut|paste|format|web ?site|online|store|feedback|run|execute|start|apply|submit|ok|yes)s?\b|保存|另存|导出|导入|打印|打开|新建|加载|最近|关闭|退出|登录|注销|账户|分享|共享|发送|邮件|发布|上传|下载|同步|连接|购买|升级|更新|安装|激活|许可|删除|移除|清空|清除|放弃|重启|录制|图章|标记|批注|注释|绘制|草图|擦除|剪切|粘贴|格式|网站|在线|商店|反馈|运行|执行|开始|应用|提交|确定/i;
const HOME = /\b(reset|home|fit|default view)\b|重置|复位|默认视图|适合窗口|全屏显示/i;
const LONGEST_MS = 150_000, REST_MS = 650;
export const harmless = (name: string) => !NEVER.test(name) && kindOf(name) === null;

const STAYS = Symbol("stays");
class Interrupted extends Error {}

export class Tries {
  private items: Item[] = [];
  private rest: [number, number] = [0, 0];
  private window: number[] = [];
  private app = "";
  private title = "";
  private results = new Map<number, Tried>();
  /** What the user said yes to: a button nobody can name, or a click into the drawing. */
  private asked = new Set<string>();
  constructor(private readonly ctx: PluginContext, private readonly task: DesktopTask) {}

  /** What the user has open is tried only after they said yes, once. */
  private async send(...actions: Array<Record<string, unknown>>) {
    if (!(await this.task.myTurn())) throw new Interrupted("the task is not PKM's to go on with now");
    const r = await this.task.acts<{ status: string; reason?: string }>({ actions: actions.map(a => "x" in a ? { ...a, space: "screen" } : a), speed: "fast", in: -1 }, 60_000, true, true);
    if (r.status === "interrupted" || r.status === "paused") throw new Interrupted("the user took the mouse or the keyboard");
    if (r.status !== "completed") throw new Interrupted(r.reason ?? r.status);
  }
  private move(at: number[]) { return this.send({ type: "move", x: at[0], y: at[1] }); }
  private after(p: Record<string, unknown>) { return this.task.link.request<After>("tries.after", p, 20_000); }

  async begin() {
    const b = await this.task.link.request<{ app: string; title: string; items: Item[]; rest: [number, number]; window: number[] }>("tries.begin", {}, 30_000);
    [this.items, this.rest, this.window, this.app, this.title] = [b.items, b.rest, b.window, b.app, b.title];
    this.results.clear();
  }
  private keep(i: Item, more: Partial<Tried>) { this.results.set(i.n, { ...this.results.get(i.n), n: i.n, ...(i.role ? { role: i.role } : {}), ...(i.look ? { look: i.look } : {}), ...more }); }

  /** The names nobody told: by the tip that comes when the pointer rests on it. */
  private async names(until: number, said: (n: number) => void) {
    const known = (await guideOf(this.ctx, this.app))?.buttons ?? [];
    for (const [k, i] of this.items.entries()) {
      said(k + 1);
      if (i.name) { this.keep(i, { name: clean(i.name, 80), from: "program" }); continue; }
      if (Date.now() > until) { this.keep(i, { not: "there was no time left" }); continue; }
      await this.move(i.at);
      await new Promise(r => setTimeout(r, REST_MS));
      const tip = clean((await this.after({ n: i.n, hover: true })).tip, 80);
      // Without a tip a look from before may tell it; a tip that is there is always right.
      const same = tip ? undefined : known.find(b => b.from === "model" && sameLook(b.look, i.look));
      this.keep(i, tip ? { name: tip, from: "tip" } : same ? { name: same.name, from: same.from } : {});
    }
    await this.move(this.rest);
  }

  /** As it was before: the likely way first. Which one it was; null: none of them. */
  private async undo(what: Does["what"], was: number, again: (() => Promise<void>) | null, more: string[] = []): Promise<string | null | undefined | typeof STAYS> {
    const same = async () => { await this.move(this.rest); return (await this.task.link.request<{ same: boolean }>("tries.back", { was }, 20_000)).same; };
    if (await same()) return undefined;
    const esc: [string, () => Promise<void>] = ["Esc", () => this.send({ type: "keypress", keys: ["ESC"] })], twice: Array<[string, () => Promise<void>]> = again ? [["the same again", again]] : [];
    const home = [...this.results.values()].find(t => t.name && HOME.test(t.name) && harmless(t.name)), at = home && this.items.find(i => i.n === home.n)?.at;
    const ways: Array<[string, () => Promise<void>]> = [...(more.length ? [[more.join("+"), () => this.send({ type: "keypress", keys: more })] as [string, () => Promise<void>]] : []), ...(what === "popup" || what === "dialog" ? [esc, ...twice] : [...twice, esc]),
      ...(at && what === "view" ? [[`“${home!.name}”`, () => this.send({ type: "click", x: at[0], y: at[1] })] as [string, () => Promise<void>]] : [])];
    for (const [name, go] of ways) { await go(); if (await same()) return name; }
    return (await this.task.link.request<{ kept: boolean }>("tries.back", { was, keep: true }, 20_000)).kept ? STAYS : null;
  }

  /** Presses what is harmless by its name, one after the other. Why it stopped, if it did. */
  private async press(until: number, said: (n: number) => void): Promise<string | undefined> {
    for (const i of this.items) {
      const t = this.results.get(i.n);
      if (!t || t.does || t.not) continue;
      said(i.n);
      if (!t.name) { this.keep(i, { not: "nobody knows what it is" }); continue; }
      if (!harmless(t.name)) { this.keep(i, { not: "by its name it may change, open or send something" }); continue; }
      if (Date.now() > until) { this.keep(i, { not: "there was no time left" }); continue; }
      const click = () => this.send({ type: "click", x: i.at[0], y: i.at[1] });
      await click();
      const a = await this.after({ n: i.n }), back = await this.undo(a.what, a.part, click);
      this.keep(i, { does: { what: a.what, ...(a.side ? { side: a.side } : {}), ...(a.title ? { title: clean(a.title, 80) } : {}), ...(a.new?.length ? { new: a.new.slice(0, 12) } : {}), ...(back === STAYS ? { stays: true } : back !== undefined ? { back } : {}) } });
      if (back === null) {
        for (const j of this.items) { const o = this.results.get(j.n); if (o && !o.does && !o.not) this.keep(j, { not: "the trial had to stop before it" }); }
        return `after “${t.name}” it could not be brought back to how it was; the rest was not tried`;
      }
    }
    return undefined;
  }

  /** All its buttons. `click`: also press the harmless ones; without it they are only named. */
  async survey(click: boolean, said: (n: number, of: number) => void): Promise<Survey> {
    const from = Date.now(), until = from + LONGEST_MS;
    await this.begin();
    return this.finish(from, async () => {
      await this.names(until, n => said(n, this.items.length));
      const nameless = this.nameless();
      // With many that nobody can name yet, somebody looks first: a press may change what the others look like.
      return click && !nameless.length ? await this.press(until, n => said(n, this.items.length)) : undefined;
    });
  }
  private nameless() { return this.items.filter(i => { const t = this.results.get(i.n); return !t?.name && !t?.not; }).map(i => i.n); }

  /** Somebody looked at the picture and says what they are called. */
  async named(names: Record<string, unknown>, click: boolean, said: (n: number, of: number) => void): Promise<Survey> {
    const from = Date.now();
    if (!this.items.length) throw new Error("input: survey first; then these numbers mean something");
    for (const i of this.items) {
      const name = clean(names[String(i.n)], 80), t = this.results.get(i.n);
      if (name && !t?.name) this.keep(i, { name, from: "model" });
      else if (!t?.name && !t?.not) this.keep(i, { not: "nobody knows what it is" });
    }
    return this.finish(from, () => click ? this.press(from + LONGEST_MS, n => said(n, this.items.length)) : Promise.resolve(undefined));
  }

  private async finish(from: number, work: () => Promise<string | undefined>): Promise<Survey> {
    let stopped: string | undefined;
    try { stopped = await work(); } catch (error) { stopped = (error as Error).message; if (!(error instanceof Interrupted) && !/^(busy|different|window-gone|not-allowed)/.test(stopped)) throw error; }
    const tried = this.items.map(i => this.results.get(i.n) ?? { n: i.n });
    await addTo(this.ctx, this.app, { title: this.title, buttons: tried.filter(t => t.name).map(t => ({ name: t.name!, from: t.from!, at: Date.now(), ...(t.look && t.from !== "program" ? { look: t.look } : {}), ...(t.does ? { does: t.does } : {}), ...(t.not ? { not: t.not } : {}) })) });
    return { app: this.app, title: this.title, found: this.items.length, tried, nameless: this.nameless(), ...(stopped ? { stopped } : {}), seconds: Math.round((Date.now() - from) / 100) / 10 };
  }

  /** A place in the window, or the button of this name. */
  private place(at: number[] | string | undefined): number[] {
    if (Array.isArray(at)) return [this.window[0] + at[0], this.window[1] + at[1]];
    const wanted = String(at ?? "").toLowerCase(), found = this.items.find(i => (this.results.get(i.n)?.name ?? i.name ?? "").toLowerCase() === wanted);
    if (!found) throw new Error(`input: ${at === undefined ? "at is missing" : `no button “${at}” is known here; survey the window first, or give its place`}`);
    return found.at;
  }

  /** What the caller wants to know, one after the other; it stops where it cannot be brought back. */
  async steps(tries: Try[]): Promise<{ app: string; results: Array<Record<string, unknown>>; stopped?: string }> {
    const known = this.results.size ? [...this.results.values()] : [];
    await this.begin();
    for (const i of this.items) { const t = known.find(k => sameLook(k.look, i.look)); this.keep(i, i.name ? { name: i.name, from: "program" } : t?.name ? { name: t.name, from: t.from } : {}); }
    const learned = (await guideOf(this.ctx, this.app))?.buttons ?? [];
    for (const i of this.items) if (!this.results.get(i.n)?.name) { const b = learned.find(l => sameLook(l.look, i.look)); if (b) this.keep(i, { name: b.name, from: b.from }); }
    const results: Array<Record<string, unknown>> = [], lines: Array<{ text: string; from: "tried" }> = [];
    let stopped: string | undefined;
    try {
      for (const [k, t] of tries.entries()) {
        const n = 100 + k + 1, hold = t.hold ?? [];
        const drag = (from: number[], by: number[]) => this.send({ type: "path", space: "screen", path: Array.from({ length: 21 }, (_, i) => [from[0] + by[0] * i / 20, from[1] + by[1] * i / 20].map(Math.round)), gapUs: 8000, ...(t.button ? { button: t.button } : {}), ...(hold.length ? { hold } : {}) });
        const wheel = (at: number[], by: number) => this.send({ type: "scroll", x: at[0], y: at[1], dx: 0, dy: by });
        const at = t.do === "keys" ? this.rest : this.place(t.at), says = `${t.first !== undefined ? `“${typeof t.first === "string" ? t.first : t.first.join(", ")}”, then ` : ""}${hold.length ? `${hold.join("+")} + ` : ""}${t.button && t.button !== "left" ? `${t.button} ` : ""}${t.do}${t.by ? ` ${t.by.join(", ")}` : ""}${t.keys ? ` ${t.keys.join("+")}` : typeof t.at === "string" ? ` “${t.at}”` : ""}`;
        if (t.do === "click") {
          const i = this.items.find(x => at[0] >= x.rect[0] && at[1] >= x.rect[1] && at[0] < x.rect[0] + x.rect[2] && at[1] < x.rect[1] + x.rect[3]);
          let name = i && this.results.get(i.n)?.name;
          // What it is called says its tip, also when it looks like one that is known; and what nobody can name is pressed only when the user
          // says so, as everywhere.
          {
            await this.move(at);
            await new Promise(r => setTimeout(r, REST_MS));
            const tip = clean((await this.after({ hover: true })).tip, 80);
            if (tip && !(name && saysSame(tip, name))) name = tip;
            if (name && i) this.keep(i, { name, from: "tip" });
            await this.move(this.rest);
          }
          if (!name && !this.asked.has(i ? `button ${i.n}` : "surface")) {
            const w = this.task.judged();
            if (!(await this.task.mayI({ level: "approve", kind: "unknown", label: this.title, why: i ? w.nameless : w.surface }))) { results.push({ try: says, not: "the user did not allow it" }); continue; }
            this.asked.add(i ? `button ${i.n}` : "surface");
            if (this.task.waitsForUser) await this.task.myTurn();
          }
          if (name && !harmless(name)) { results.push({ try: says, not: `“${name}” may change, open or send something: use run_stretch for it, where the user is asked` }); continue; }
        }
        const tool = t.first !== undefined ? this.place(t.first) : null;
        if (tool) await this.send({ type: "click", x: tool[0], y: tool[1] });
        let again: (() => Promise<void>) | null = null;
        if (t.do === "hover") { await this.move(at); await new Promise(r => setTimeout(r, REST_MS)); }
        else if (t.do === "click") { again = () => this.send({ type: "click", x: at[0], y: at[1], ...(t.button ? { button: t.button } : {}) }); await again(); }
        else if (t.do === "drag") { const by = t.by ?? [100, 0]; await drag(at, by); again = () => drag([at[0] + by[0], at[1] + by[1]], by.map(v => -v)); }
        else if (t.do === "wheel") { const by = t.by?.at(-1) ?? 100; await wheel(at, by); again = () => wheel(at, -by); }
        else { if (!t.keys?.length) throw new Error("input: keys is missing"); await this.send({ type: "keypress", keys: t.keys }); again = () => this.send({ type: "keypress", keys: t.keys! }); }
        const a = await this.after({ n, ...(t.do === "hover" ? { hover: true } : {}), ...(["drag", "wheel", "keys"].includes(t.do) ? { moved: true, about: at } : {}) });
        const m = a.moved, moved = !m || m.how === "no" ? "" : m.how === "shifted" ? `the view moved by ${m.by!.join(", ")} pixels` : m.how === "zoomed" ? `the view is ${m.times} times as large` : m.how === "turned-flat" ? `the view turned by ${m.degrees}° in the plane of the screen` : "the view changed, not by moving or zooming: it was turned in space or drawn anew";
        const back = t.do === "hover" ? (await this.move(this.rest), undefined) : await this.undo(a.what === "nothing" ? "nothing" : t.do === "click" ? a.what : "view", a.part, again, t.back ?? []);
        const found = moved && a.what !== "popup" && a.what !== "dialog" ? moved : doesInWords({ what: a.what, side: a.side, title: a.title, new: a.new });
        results.push({ n, try: says, found, ...(a.tip ? { tip: a.tip } : {}), ...(m && m.how !== "no" ? { moved: m } : {}), ...(a.new?.length ? { new: a.new } : {}), ...(back === STAYS ? { stays: "a small part stays like that" } : back !== undefined ? { back } : {}) });
        if (t.do !== "hover") lines.push({ text: `${says}: ${found}${back === STAYS ? "; a small part stays like that" : back ? `; ${back === "the same again" && (t.do === "drag" || t.do === "wheel") ? "the way back" : back} undoes it` : back === null ? "; it could not be undone" : ""}`, from: "tried" });
        if (back === null) { stopped = `after “${says}” it could not be brought back to how it was; the rest was not tried`; break; }
      }
    } catch (error) { if (!(error instanceof Interrupted)) throw error; stopped = (error as Error).message; }
    if (lines.length) await addTo(this.ctx, this.app, { title: this.title, lines });
    return { app: this.app, results, ...(stopped ? { stopped } : {}) };
  }

  /** Everything in one picture. `icons`: only the buttons themselves, to be named. */
  sheet(p: { only?: number[]; icons?: boolean; to?: string }) {
    return this.task.link.request<{ cells: number; width?: number; height?: number; image?: string; path?: string }>("tries.sheet", p, 20_000);
  }
}

/** One line for each, for a model. */
export const surveyText = (s: Survey) => [`${s.found} buttons were found in ${s.app}${s.stopped ? `; ${s.stopped}` : ""}:`, ...s.tried.map(t => `${t.n} ${t.name ? `“${t.name}”` : "(no name)"}: ${t.does ? doesInWords(t.does) : t.not ? `not tried, ${t.not}` : "not tried yet"}`)].join("\n");
