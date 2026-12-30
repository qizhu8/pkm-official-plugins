/**
 * The user's recorded steps again, with other values and without a model. Each step finds its element by its names, waits for the
 * thing itself and not for a time, and looks afterwards whether what changed is what changed then. When something is different it
 * stops there and says what, and what can be done next; it never guesses and never says that it is done when it did not see it.
 * What submits, sends, buys or deletes is asked first, each time, like any step of an agent. What only the user may enter stays his.
 */
import type { PluginContext } from "@pkm/sdk";
import type { Driver } from "./driver.js";
import { Frames, type Frame } from "./frames.js";
import { Highlight } from "./highlight.js";
import type { Aim, Click } from "./jobpage.js";
import type { Classification } from "./page.js";
import { filled, sameUrl, type Mark, type Param, type Step, type Target } from "./recordmodel.js";
import type { Found, Kind } from "./trackpage.js";
import type { BrowserWindow } from "./window.js";

export type Choice = "again" | "skip" | "myself" | "values" | "approve" | "stop";
export type Outcome =
  | { status: "completed"; done: Ran[] }
  | { status: "stopped" | "yours" | "approval-required" | "denied"; why: string; reason: string; step: string; index: number; choices: Choice[]; seen?: string[]; missing?: string[]; approvalId?: string; done: Ran[] };
/** `proof`: it was seen that it worked. No: nothing showed it, but the next step could be done. */
export interface Ran { step: string; result: "done" | "already" | "skipped"; proof?: boolean; ms: number }

export interface ReplayHost {
  driver(w: BrowserWindow, tab: string): Driver;
  /** The usual question before something that submits, sends, buys or deletes. Null: yes. */
  ask(w: BrowserWindow, url: string, risk: Classification, approval?: string): Promise<{ status: "approval-required" | "denied"; approvalId?: string; reason?: string } | null>;
  /** Whether this address may be opened; null: yes. */
  site(w: BrowserWindow, url: string, approval?: string): Promise<{ status: string; approvalId?: string; reason?: string } | null>;
  /** Files of the user's for this address, as the browser takes them. */
  files(w: BrowserWindow, url: string, files: string[], approval?: string): Promise<{ files: string[] } | { status: string; approvalId?: string; reason?: string }>;
  /** Shown on the step that runs. */
  told(step: string, index: number): void;
  /** Throws when it has to stop now. */
  check(): void;
}
export interface ReplayRequest { steps: Step[]; params?: Param[]; values?: Record<string, string>; tabs?: Array<{ key: string; url: string; opened: string }>; from?: number; approval?: string; waitMs?: number; /** Which tab each of the recording is, when it goes on. */ map?: Record<string, string> }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
class Halt extends Error { constructor(readonly out: { status?: "stopped" | "yours" | "approval-required" | "denied"; why: string; choices?: Choice[]; seen?: string[]; missing?: string[]; approvalId?: string }, words: string) { super(words); } }
/** Words of other languages and of clouds that end or cost something: asked too, although `page.ts` knows no such button. */
const ENDS = /^(terminate|purge|destroy|deploy|revoke|cancel (job|run|subscription))\b|删除|移除|清除|提交|确认|发送|发布|付款|支付|购买|下单|订阅|部署|终止/i;
const PAUSE = { "sign-in": "sign in", code: "enter the code", payment: "pay", check: "answer the check for people", pkm: "use PKM itself" } satisfies Record<Kind, string>;

export class Replay {
  private readonly frames = new Map<string, Frames>();
  private readonly tabs = new Map<string, string>();
  private marks: Highlight | null = null;
  private shownIn = "";
  private touched = false;
  private click: { id: number; state: "" | Click } = { id: 0, state: "" };
  /** The page's pixels for each of the mouse's: another one when the user zoomed. */
  private readonly ratio = new Map<string, number>();
  private readonly params: Param[];
  private readonly values: Record<string, string>;
  private readonly wait: number;
  private readonly done: Ran[] = [];

  constructor(private readonly w: BrowserWindow, private readonly p: ReplayRequest, private readonly host: ReplayHost) {
    this.params = p.params ?? [];
    this.values = Object.fromEntries(Object.entries(p.values ?? {}).map(([k, v]) => [k, String(v)]));
    this.wait = Math.min(60_000, Math.max(1000, Number(p.waitMs) || 20_000));
  }

  /** Which tab of the browser each one of the recording is: to go on from where it stopped. */
  get map() { return Object.fromEntries(this.tabs); }

  async run(tab: string): Promise<Outcome> {
    const { steps } = this.p, from = Math.max(0, this.p.from ?? 0);
    let i = from;
    for (const [k, id] of Object.entries(this.p.map ?? {})) if (this.w.tabs.has(id)) this.tabs.set(k, id);
    try {
      const unknown = Object.keys(this.values).filter(k => !this.params.some(p => p.key === k));
      if (unknown.length) throw new Halt({ why: "values", choices: ["values", "stop"], missing: this.params.map(p => p.key) }, `there is nothing called ${unknown.map(k => `“${k}”`).join(", ")} in these steps`);
      if (steps[i] && !this.tabs.has(steps[i].tab)) this.tabs.set(steps[i].tab, tab);
      const first = this.p.tabs?.find(t => t.key === steps[0]?.tab);
      if (from === 0 && first?.url && steps[0].do.tool !== "navigate") await this.begin(steps[0].tab, this.fill(first.url));
      let approval = this.p.approval;
      for (; i < steps.length; i++) {
        this.host.check();
        const start = Date.now(), raw = steps[i], step = this.filled(raw);
        this.host.told(raw.id, i);
        const ran = await this.one(step, raw, steps[i + 1] && this.filled(steps[i + 1]), approval);
        approval = undefined;
        this.done.push({ step: raw.id, ...ran, ms: Date.now() - start });
      }
      return { status: "completed", done: this.done };
    } catch (error) {
      const at = steps[Math.min(i, steps.length - 1)], halt = error instanceof Halt ? error.out : null;
      if (!halt && (error as { code?: string }).code) throw error;
      return { status: halt?.status ?? "stopped", why: halt?.why ?? "failed", reason: (error as Error).message.slice(0, 300), step: at?.id ?? "", index: i, choices: halt?.choices ?? ["again", "myself", "stop"], ...(halt?.seen?.length ? { seen: halt.seen } : {}), ...(halt?.missing ? { missing: halt.missing } : {}), ...(halt?.approvalId ? { approvalId: halt.approvalId } : {}), done: this.done };
    } finally {
      await this.marks?.close().catch(() => undefined);
      await Promise.all([...this.frames.values()].map(async f => { await Promise.all([...f.all.values()].map(x => f.track(x, "replay", false).catch(() => undefined))); await f.close(); }));
    }
  }

  private open = (key: string) => !(key in this.values) && this.params.find(p => p.key === key)?.from === "address";
  /** The values in: for doing it. An id in an address nobody named is what it was. */
  private fill(text: string) { return filled(text, this.params, this.values); }
  private filled(s: Step): Step { return { ...filled(s, this.params, this.values), ...(s.after ? { after: filled(s.after, this.params, this.values, this.open) } : {}) }; }

  // ---- tabs and frames ------------------------------------------------------------------------------------------------------

  private async framesOf(tab: string): Promise<Frames> {
    let f = this.frames.get(tab);
    if (!f) {
      f = new Frames(this.w, tab);
      this.frames.set(tab, f);
      f.onFrame = x => void f!.track(x, "replay", true).catch(() => undefined);
      f.onSay = (_, m) => { try { if (JSON.parse(m).t === "user") this.touched = true; } catch { /* not for here */ } };
      f.onJob = (_, m) => { try { const c = JSON.parse(m).click; if (c?.id === this.click.id && this.click.state !== "yes") this.click.state = c.state; } catch { /* not for here */ } };
      await f.open();
      await Promise.all([...f.all.values()].map(x => f!.track(x, "replay", true).catch(() => undefined)));
    }
    return f;
  }
  private tabOf(s: Step): string {
    const id = this.tabs.get(s.tab);
    if (id && this.w.tabs.has(id)) return id;
    throw new Halt({ why: "tab", choices: ["myself", "stop"] }, "the tab of this step is not open");
  }
  private async begin(key: string, url: string) {
    // Also when the address is this one already: how the page stands there now is not known.
    const tab = this.tabs.get(key)!;
    if (this.w.tabs.get(tab)?.url === url) await this.host.driver(this.w, tab).reload(); else await this.go(tab, url);
  }
  private async go(tab: string, url: string, approval?: string) {
    if (!/^https?:\/\//i.test(url)) throw new Halt({ why: "address", choices: ["myself", "stop"] }, "this step has no address that can be opened");
    const no = await this.host.site(this.w, url, approval);
    if (no) throw this.refused(no, `opening ${new URL(url).host} needs your yes`);
    await this.host.driver(this.w, tab).navigate(url);
  }
  private refused(r: { status: string; approvalId?: string; reason?: string }, words: string) {
    return r.status === "denied" ? new Halt({ status: "denied", why: "denied", choices: ["skip", "stop"] }, "you said no to this step") : new Halt({ status: "approval-required", why: "asks", choices: ["approve", "myself", "stop"], ...(r.approvalId ? { approvalId: r.approvalId } : {}) }, words);
  }

  /** The user is there, or a page that is his alone. */
  private async stand(f: Frames) {
    this.host.check();
    if (this.touched) throw new Halt({ why: "user", choices: ["again", "skip", "stop"] }, "you are working in this page");
    for (const x of f.all.values()) {
      const kind = await f.track<Kind | null>(x, "kind").catch(() => null);
      if (kind) throw new Halt({ status: "yours", why: kind, choices: ["again", "stop"] }, `only you can ${PAUSE[kind]} here; then it goes on`);
    }
  }
  private async seen(f: Frames): Promise<Mark[]> { return (await Promise.all([...f.all.values()].map(x => f.track<{ marks: Mark[] }>(x, "now").then(n => n.marks, () => [])))).flat(); }

  // ---- one step -------------------------------------------------------------------------------------------------------------

  private async one(s: Step, raw: Step, next: Step | undefined, approval?: string): Promise<Omit<Ran, "step" | "ms">> {
    if (s.do.tool === "tab") {
      if (s.do.action === "new") this.tabs.set(s.tab, await this.w.newTab());
      else { await this.w.closeTab(this.tabOf(s)); this.tabs.delete(s.tab); }
      return { result: "done", proof: true };
    }
    // A tab that was open before he began.
    if (!this.tabs.has(s.tab)) { const known = this.p.tabs?.find(t => t.key === s.tab); if (known?.opened === "before" && known.url) { this.tabs.set(s.tab, await this.w.newTab()); await this.begin(s.tab, this.fill(known.url)); } }
    const tab = this.tabOf(s), d = this.host.driver(this.w, tab), f = await this.framesOf(tab);
    if (this.w.activeTarget !== tab) await this.w.activate(tab);
    if (s.do.tool === "navigate") {
      if (s.do.action === "reload") await d.reload(); else if (s.do.action) await d.history(s.do.action); else await this.go(tab, s.do.url ?? "", approval);
      return { result: "done", proof: await this.proven(s, [], tab, next) };
    }
    if (s.weak === "drag") throw new Halt({ status: "yours", why: "drag", choices: ["myself", "stop"] }, "PKM cannot repeat dragging; do this step yourself");
    const action = s.do.tool === "act" ? s.do.action : null;
    if (action?.type === "keypress" && !s.target) {
      const at = f.top!;
      await this.stand(f);
      const risk = await f.job<Classification>(at, "pressed", "enter");
      if (/^(ENTER|SPACE|DELETE)$/.test(action.keys.at(-1)!) && (risk.risky || risk.signs || s.risk || action.keys.at(-1) === "DELETE")) await this.ask(f, at, { ...risk, risky: true, kind: risk.kind ?? s.risk ?? "delete", label: risk.label ?? action.keys.join("+") }, approval);
      const before = await this.seen(f);
      await this.keys(f, () => d.press(action.keys));
      return { result: "done", proof: await this.proven(s, before, tab, next) };
    }
    const { frame, ref } = await this.reach(f, s);
    if (action?.type === "type") return this.type(s, raw, f, frame, ref, d, tab, next);
    if (action?.type === "choose") {
      if (/\b(delete|remove|erase)\b/i.test(action.option) || ENDS.test(action.option)) await this.ask(f, frame, { found: true, risky: true, kind: "delete", label: action.option }, approval);
      await this.show(f, frame, ref);
      const before = await this.seen(f), r = await this.hold(f, () => f.job<{ why?: string }>(frame, "choose", ref, action.option));
      if (r.why) throw new Halt({ why: "option", choices: ["values", "myself", "stop"] }, r.why);
      return { result: "done", proof: await this.proven(s, before, tab, next, true) };
    }
    if (s.do.tool === "upload") return this.upload(s, f, frame, ref, tab, next, approval);
    if (action?.type === "keypress") {
      const field = await f.job<{ why?: string }>(frame, "ready", ref, "").catch(() => ({ why: "" }));
      if (field.why !== undefined) await f.run(frame, `__pkmTrack.element(${JSON.stringify(ref)})?.focus()`);
      const enter = /^(ENTER|SPACE)$/.test(action.keys.at(-1)!), risk = enter ? await f.job<Classification>(frame, "pressed", action.keys.at(-1) === "SPACE" ? "space" : "enter") : null;
      if (risk?.risky || risk?.signs || enter && s.risk || action.keys.at(-1) === "DELETE") await this.ask(f, frame, { found: true, label: s.target!.name, ...risk, risky: true, kind: risk?.kind ?? s.risk ?? "delete" }, approval);
      const before = await this.seen(f);
      await this.keys(f, () => d.press(action.keys));
      return { result: "done", proof: await this.proven(s, before, tab, next) };
    }
    if (s.makes && await this.is(f, frame, ref, s.makes)) return { result: "already", proof: true };
    return this.press(s, f, frame, ref, d, tab, next, approval);
  }

  private async is(f: Frames, frame: Frame, ref: string, want: NonNullable<Step["makes"]>) { const now = await f.track<{ checked: boolean | null; open: boolean | null }>(frame, "state", ref).catch(() => null); return !!now && (want.checked !== undefined ? now.checked === want.checked : now.open === want.open); }
  /** Until it is there, seen and stands still. In a list that shows only a part of itself it is looked for. */
  private async reach(f: Frames, s: Step): Promise<{ frame: Frame; ref: string }> {
    const t = s.target!, start = Date.now(), end = () => start + this.wait;
    let found: Found | null = null, frame: Frame | null = null, why = "", swept = 0, at: { x: number; y: number } | null = null;
    for (;;) {
      await this.stand(f);
      frame = s.frame?.length ? f.find(s.frame) : f.top;
      if (!found?.ref && Date.now() - start > 1500) await f.mend();
      // Not where it was: perhaps in another part of the page, when only one has it.
      if (Date.now() - start > 4000 && !(frame && found?.ref)) { const l = (await Promise.all([...f.all.values()].map(async x => (await f.track<Found>(x, "find", t).catch(() => null))?.ref ? x : null))).filter(x => !!x); if (l.length === 1) frame = l[0]; }
      if (frame) {
        found = await f.track<Found>(frame, "find", t).catch(() => null);
        if (found?.ref) {
          if (!t.tag.startsWith("input") || await f.track<boolean>(frame, "editorAt", found.ref).catch(() => false) || s.do.tool !== "upload") {
            const a = await f.job<Aim | { why: string }>(frame, "aim", found.ref).catch(() => ({ why: "it moved" }));
            if (a.why === undefined) { if (at && Math.abs(at.x - (a as Aim).x) < 2 && Math.abs(at.y - (a as Aim).y) < 2) return { frame, ref: found.ref }; at = a as Aim; await sleep(50); continue; }
            why = a.why; at = null;
          } else return { frame, ref: found.ref };
        } else {
          why = ""; at = null;
          // It may be further down in a list; first the page gets a moment to show it by itself.
          if (found && !found.several && (t.list || t.row || /^(option|treeitem|listitem|row|gridcell|cell)$/.test(t.role)) && Date.now() - start > 700 * (1 + swept * 4) && swept < 3) { swept++; const r = await this.sweep(f, frame, t); if (r) { at = null; continue; } }
        }
      }
      if (Date.now() > end()) break;
      await sleep(120);
    }
    const name = `“${(t.name || t.near || t.row?.key || t.role).slice(0, 80)}”`;
    if (!frame) throw new Halt({ why: "frame", choices: ["again", "myself", "stop"] }, `the part of the page with ${name} did not come`);
    if (found?.ref) throw new Halt({ why: "not-ready", choices: ["again", "myself", "stop"] }, `${name} is there, but ${why}`);
    if (found && found.several > 1) throw new Halt({ why: "several", choices: ["myself", "stop"] }, `there are ${found.several} called ${name}, and it is not clear which one`);
    throw new Halt({ why: "not-found", choices: t.row || Object.keys(this.values).length ? ["values", "again", "myself", "skip", "stop"] : ["again", "myself", "skip", "stop"], ...(found?.seen.length ? { seen: found.seen } : {}) }, `${name} is not in the page`);
  }
  private async sweep(f: Frames, frame: Frame, t: Target): Promise<boolean> {
    const until = Date.now() + Math.min(45_000, this.wait * 3);
    for (const list of await f.track<string[]>(frame, "lists", t).catch(() => [] as string[])) {
      await f.track(frame, "roll", list, true).catch(() => undefined);
      for (let ends = 0; Date.now() < until && ends < 4;) {
        await this.stand(f);
        await sleep(ends ? 250 : 60);
        const r = await f.track<Found>(frame, "find", t).catch(() => null);
        if (!r) return false;
        if (r.ref || r.several > 1) return true;
        // At the end more may still come.
        if (await f.track<boolean>(frame, "roll", list, false).catch(() => false)) ends = 0; else ends++;
      }
    }
    return false;
  }

  private async ask(f: Frames, frame: Frame, risk: Classification, approval?: string) {
    const url = this.w.tabs.get(f.tab)?.url ?? frame.url, no = await this.host.ask(this.w, url, risk, approval);
    if (no) throw this.refused(no, `“${(risk.label ?? "").slice(0, 80)}” ${{ delete: "deletes", send: "sends", purchase: "buys" }[risk.kind ?? ""] ?? "submits"} something: PKM asks you first`);
  }

  /** What the user sees of it: a frame around it and PKM's pointer. */
  private async show(f: Frames, frame: Frame, ref: string) {
    if (this.shownIn !== f.tab) { await this.marks?.close(); this.marks = new Highlight(this.w, f.tab); this.shownIn = f.tab; }
    const where = async () => { const [at, r] = await Promise.all([f.corner(frame), f.job<{ boxes: Array<{ x: number; y: number; width: number; height: number } | null> }>(frame, "places", [ref], false)]), b = r.boxes[0]; return [at && b ? { ...b, x: b.x + at.x, y: b.y + at.y } : null]; };
    await this.marks!.show(await where(), "act", true, where).catch(() => undefined);
  }

  /** PKM's own input: not taken for the user's. */
  private async hold<T>(f: Frames, fn: () => Promise<T>, ms = 4000): Promise<T> {
    const all = [...f.all.values()], say = (n: number) => Promise.all(all.map(x => f.track(x, "mine", n).catch(() => undefined)));
    await say(ms);
    try { return await fn(); } finally { await say(60); }
  }
  private keys<T>(f: Frames, fn: () => Promise<T>) { return this.hold(f, fn, 30_000); }

  /** The mouse on it, for sure: the page itself says where it saw it. */
  private async point(f: Frames, frame: Frame, first: string, d: Driver, t: Target): Promise<{ x: number; y: number; ref: string }> {
    let why = "it moved", ref = first;
    for (let n = 0; n < 8; n++) {
      // Lists draw their rows anew at any time: then it is another element with the same names.
      if (n) ref = (await f.track<Found>(frame, "find", t).catch(() => null))?.ref ?? ref;
      const a = await f.job<Aim | { why: string }>(frame, "aim", ref), at = await f.corner(frame);
      if (a.why !== undefined || !at) { why = a.why ?? "its frame is gone"; await sleep(150); continue; }
      // In sight in its frame, but the frame itself reaches out of the window.
      const view = await f.run<[number, number]>(f.top!, "[innerWidth, innerHeight]"), px = at.x + (a as Aim).x, py = at.y + (a as Aim).y;
      if (n < 6 && (n === 2 || n === 4 || px < 1 || py < 1 || px >= view[0] - 1 || py >= view[1] - 1)) { why = "it is out of sight"; await f.job(frame, "scroll", ref); await sleep(n ? 120 : 30); if (n !== 2 && n !== 4) continue; }
      const k = this.ratio.get(f.tab) ?? 1, to = { x: (at.x + (a as Aim).x) * k, y: (at.y + (a as Aim).y) * k };
      await f.track(frame, "away");
      await this.hold(f, () => d.mouse("mouseMoved", to.x, to.y));
      let o = { on: false, x: null as number | null, y: null as number | null };
      for (let m = 0; m < 12 && o.x === null; m++) { if (m) await sleep(15); o = await f.track(frame, "over", ref); }
      if (o.on) return { ...to, ref };
      if (await f.job<Aim | { why: string }>(frame, "aim", ref).then(x => x.why !== undefined, () => true)) continue;
      // The page counts in other pixels than the mouse when it is zoomed: measured on the page's own word.
      const top = f.top!;
      await f.track(top, "away");
      await this.hold(f, () => d.mouse("mouseMoved", 7, 3));
      await sleep(30);
      const saw = await f.track<{ x: number | null; y: number | null }>(top, "over", ref), m = await f.send<{ layoutViewport: { clientWidth: number }; cssLayoutViewport: { clientWidth: number } }>("Page.getLayoutMetrics");
      const zoom = m.layoutViewport.clientWidth / m.cssLayoutViewport.clientWidth, dpr = await f.run<number>(top, "devicePixelRatio");
      this.ratio.set(f.tab, saw.x ? 7 / saw.x : n % 2 ? zoom : zoom / Math.max(1, Math.round(dpr / zoom)) || 1);
      why = "something covers it";
    }
    throw new Halt({ why: "not-ready", choices: ["again", "myself", "stop"] }, `the mouse does not get to it: ${why}`);
  }

  private async press(s: Step, f: Frames, frame: Frame, ref: string, d: Driver, tab: string, next: Step | undefined, approval?: string): Promise<Omit<Ran, "step" | "ms">> {
    const a = s.do.tool === "act" ? s.do.action as { type: string; button?: string; modifiers?: string[] } : { type: "click" }, aim = await f.job<Aim | { why: string }>(frame, "aim", ref);
    const risk = "risk" in aim ? aim.risk : null, name = s.target!.name;
    if (a.type !== "right_click" && (risk?.risky || risk?.signs || s.risk || ENDS.test(name))) await this.ask(f, frame, { found: true, label: name, ...risk, risky: true, kind: risk?.kind ?? s.risk ?? "submit" }, approval);
    await this.show(f, frame, ref);
    const before = await this.seen(f), files = new Set(this.w.downloads.keys()), tabs = new Set(this.w.tabs.keys());
    // Should a file dialog open, it must not stand in front of the user.
    await f.send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => undefined);
    const mods = (a.modifiers ?? []).reduce((m, k) => m | ({ ALT: 1, CTRL: 2, META: 4, SHIFT: 8 }[k] ?? 0), 0), plain = a.type !== "right_click" && a.button !== "middle";
    let unsure = false;
    for (let n = 0; ; n++) {
      const at = await this.point(f, frame, ref, d, s.target!);
      ref = at.ref;
      this.click = { id: this.click.id + 1, state: "" };
      if (plain) await f.job(frame, "arm", ref, this.click.id);
      this.marks?.pressed({ x: at.x, y: at.y });
      await this.hold(f, () => d.withNavigation(() => d.click(at.x, at.y, a.type === "right_click" ? "right" : a.button ?? "left", a.type === "double_click" ? 2 : 1, mods)), 20_000);
      if (!plain) break;
      for (let m = 0; m < 150 && (this.click.state === "" || this.click.state === "down"); m++) { if (this.click.state === "down" && m > 12) break; await sleep(20); }
      await f.job(frame, "disarm").catch(() => undefined);
      if (this.click.state === "yes" || this.click.state === "down") break;
      // The page said nothing. It may have got the click: never pressed twice, what follows has to show it.
      if (this.click.state === "") { unsure = true; break; }
      // It fell on something else, and that was held back: nothing was pressed.
      if (this.click.state === "no" && n < 2 && await f.job<boolean>(frame, "scroll", ref).catch(() => false)) continue;
      throw new Halt({ why: "not-pressed", choices: ["again", "myself", "stop"] }, `something came in front of “${name.slice(0, 80)}”, so it was not pressed`);
    }
    await f.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => undefined);
    if (s.opens) {
      const come = await this.until(() => [...this.w.tabs.keys()].find(t => !tabs.has(t) && this.w.tabs.get(t)?.sessionId));
      if (!come) throw new Halt({ why: "different", choices: ["again", "myself", "stop"] }, "it opened no new tab this time");
      this.tabs.set(s.opens, come);
      return { result: "done", proof: await this.proven(s, [], come, next) };
    }
    if (s.download) {
      const come = await this.until(() => [...this.w.downloads.values()].find(x => !files.has(x.guid)));
      if (!come) throw new Halt({ why: "different", choices: ["again", "myself", "stop"] }, "no file came this time");
      // Begun is not there: said only when it is.
      const end = await this.until(() => { const now = this.w.downloads.get(come.guid)?.state; return now && now !== "inProgress" ? now : null; }, 60_000);
      if (end !== "completed") throw new Halt({ why: "different", choices: ["again", "myself", "stop"] }, end ? "the file did not come through" : "the file is still coming after a minute");
      return { result: "done", proof: true };
    }
    if (s.makes?.checked !== undefined) {
      const ok = await this.until(() => this.is(f, frame, ref, s.makes!), 3000);
      if (!ok && !s.after) throw new Halt({ why: "different", choices: ["again", "myself", "stop"] }, `“${name.slice(0, 80)}” did not change`);
      return { result: "done", proof: !!ok };
    }
    const proof = await this.proven(s, before, tab, next);
    if (unsure && !proof) throw new Halt({ why: "unproven", choices: ["again", "skip", "myself", "stop"] }, `it is not known whether “${name.slice(0, 80)}” was pressed: the page did not say it, and nothing changed`);
    return { result: "done", proof };
  }

  private async type(s: Step, raw: Step, f: Frames, frame: Frame, ref: string, d: Driver, tab: string, next: Step | undefined): Promise<Omit<Ran, "step" | "ms">> {
    const a = (s.do as { action: { text?: string; secret?: true; editor?: true } }).action, name = s.target!.name || s.target!.near || "this field";
    if (a.secret || await f.track<boolean>(frame, "secretAt", ref)) {
      // His own: it goes on when he did it.
      if (await f.track<boolean>(frame, "empty", ref)) { await this.show(f, frame, ref); throw new Halt({ status: "yours", why: "secret", choices: ["again", "stop"] }, `enter “${name.slice(0, 80)}” yourself; PKM never recorded it`); }
      return { result: "already", proof: true };
    }
    const text = a.text ?? "";
    await this.show(f, frame, ref);
    const before = await this.seen(f), set = await this.hold(f, () => f.job<{ why?: string; set?: boolean }>(frame, "ready", ref, text));
    if (set.set) return { result: "done", proof: true };
    if (set.why) throw new Halt({ why: "not-ready", choices: ["again", "myself", "stop"] }, `“${name.slice(0, 80)}”: ${set.why}`);
    const at = await this.point(f, frame, ref, d, s.target!);
    ref = at.ref;
    await this.hold(f, () => d.click(at.x, at.y));
    if (a.editor) await this.keys(f, () => f.send("Input.insertText", { text }));
    else {
      await this.hold(f, () => f.job(frame, "ready", ref, text));
      await this.keys(f, () => text ? d.typeText(text.replace(/\n/g, s.target!.tag === "input" ? " " : "\n")) : d.press(["DELETE"]));
      const same = (v: string | null) => (v ?? "").replace(/\s+/g, " ").trim() === text.replace(/\s+/g, " ").trim();
      const ok = await this.until(async () => same((await f.job<Array<{ value: string | null }>>(frame, "values", [ref]).catch(() => [{ value: null }]))[0].value), 1500);
      // Some fields are made anew while one types.
      if (!ok) { const now = await f.track<Found>(frame, "find", s.target).catch(() => null), v = now?.ref ? (await f.job<Array<{ value: string | null }>>(frame, "values", [now.ref]))[0].value : null; if (!same(v)) throw new Halt({ why: "value", choices: ["again", "values", "myself", "stop"] }, `“${name.slice(0, 80)}” shows “${(v ?? "").slice(0, 60)}” instead of what was entered`); }
    }
    return { result: "done", proof: await this.proven(s, before, tab, next, true) };
  }

  private async upload(s: Step, f: Frames, frame: Frame, ref: string, tab: string, next: Step | undefined, approval?: string): Promise<Omit<Ran, "step" | "ms">> {
    const names = (s.do as { files: string[] }).files, key = this.params.find(p => p.from === "file" && p.steps.includes(s.id))?.key ?? "File";
    if (names.some(n => !/[\\/]/.test(n))) throw new Halt({ status: "yours", why: "file", choices: ["values", "myself", "stop"], missing: [key] }, `which file is it now? Give its whole path as “${key}”`);
    const r = await this.host.files(this.w, this.w.tabs.get(tab)?.url ?? "", names, approval);
    if ("status" in r) throw this.refused(r, "giving files of this folder to this site needs your yes");
    await this.show(f, frame, ref);
    const before = await this.seen(f), { result } = await f.send("Runtime.evaluate", { contextId: frame.context, expression: `__pkmJob.file(${JSON.stringify(ref)})` }, frame.session);
    if (!result?.objectId) throw new Halt({ why: "not-ready", choices: ["again", "myself", "stop"] }, "the page's field for files is not there");
    await this.hold(f, () => f.send("DOM.setFileInputFiles", { files: r.files, objectId: result.objectId }, frame.session));
    return { result: "done", proof: await this.proven(s, before, tab, next, true) };
  }

  // ---- the proof ------------------------------------------------------------------------------------------------------------

  private async until<T>(fn: () => T | Promise<T>, ms = this.wait): Promise<T | null> {
    for (const end = Date.now() + ms; ; await sleep(80)) { this.host.check(); const v = await fn(); if (v) return v; if (Date.now() > end) return null; }
  }
  /**
   * What changed then has changed now: the same heading, dialog, tab or words that were not there before, or the address. Nothing to
   * compare: the step after it finds its element, or this was the last one and is told as not proven.
   */
  private async proven(s: Step, before: Mark[], tab: string, next: Step | undefined, optional = false): Promise<boolean> {
    const want = s.after?.marks ?? [], strong = want.filter(m => m.kind !== "text"), had = new Set(before.map(m => m.name)), f = await this.framesOf(tab), gone = s.after?.gone ?? [];
    const news = (strong.length ? strong : want).filter(m => !had.has(m.name)), url = s.after?.url;
    if (!want.length && !url && !gone.length) return false;
    let onward = false;
    const ok = await this.until(async () => {
      const now = await this.seen(f), names = new Set(now.map(m => m.name)), any = want.filter(m => !had.has(m.name) && names.has(m.name));
      if (any.length && (!strong.length || any.some(m => m.kind !== "text") || any.length > 1)) return true;
      if (url && sameUrl(url, this.w.tabs.get(tab)?.url ?? "") && (!news.length || any.length)) return true;
      if (!next && want.length && want.every(m => names.has(m.name))) return true;
      if (gone.length && gone.every(m => had.has(m.name) && !names.has(m.name))) return true;
      if (optional) return onward = true;
      // The next thing is there already: it can go on.
      if (next && next.tab === s.tab && next.target && next.do.tool !== "tab") { const at = next.frame?.length ? f.find(next.frame) : f.top, r = at && await f.track<Found>(at, "find", next.target).catch(() => null); if (r?.ref && !news.length) return onward = true; }
      return false;
    }, optional ? 400 : next ? Math.min(this.wait, 12_000) : this.wait);
    if (ok && !onward) return true;
    if (next && !s.risk || optional) return false;
    for (const x of f.all.values()) { const kind = await f.track<Kind | null>(x, "kind").catch(() => null); if (kind) throw new Halt({ status: "yours", why: kind, choices: ["again", "stop"] }, `only you can ${PAUSE[kind]} here; then it goes on`); }
    throw new Halt({ why: "unproven", choices: ["again", "myself", "stop"], seen: news.slice(0, 5).map(m => m.name) }, `the step was done, but ${news.length ? `“${news[0].name.slice(0, 80)}” did not appear` : "nothing shows that it worked"}`);
  }
}
