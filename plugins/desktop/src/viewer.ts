/**
 * The quick round in a program that shows something (a part, a plan, a map): what each control does is seen in the picture of its view alone, or in numbers and
 * lists that appear. Then what any person tries with the mouse in a view. Everything is put back; nothing of what is open is changed or stored.
 */
import { drifted } from "./evidence.js";
import type { Thing } from "./trial.js";
import { Halt, Interrupted, mayPress, type Stage } from "./trial.js";
import type { Verdict } from "./sweep.js";

interface Part { box: [number, number, number, number]; ink: number; middle: [number, number] }
interface Seen { since: { part: number; was: Part | null } | null; part: Part | null }
export interface Viewed { k: string; ms: number; /** How much of the view is another picture. */ view?: number; how?: string; told: string[]; opened: string[]; none?: true; why?: string; /** It brings the view back to how it was at the start. */ home?: true }
export interface Habit { name: string; zh: string; does: string; how: string; part: number }

const says = (t: Thing) => [t.name, t.state, t.value].filter(Boolean).join(" · "), sign = (t: Thing) => `${t.role}|${t.id || t.name}`;
/** So much of a view is noise: a frame rate that is written on it, a blinking point. */
const NOISE = .002;
/** What became of the part: larger, elsewhere, or another side of it. */
export function moved(was: Part | null, now: Part | null): string {
  if (!was || !now) return was ? "it is gone" : now ? "it is there" : "nothing to be seen";
  const [, , w, h] = was.box, [, , W, H] = now.box, a = W / Math.max(1, w), b = H / Math.max(1, h), dx = now.box[0] + W / 2 - was.box[0] - w / 2, dy = now.box[1] + H / 2 - was.box[1] - h / 2;
  if (Math.abs(a - b) < .06 && Math.abs(a - 1) > .04) return a > 1 ? "larger" : "smaller";
  if (Math.abs(a - 1) < .03 && Math.abs(b - 1) < .03 && Math.hypot(dx, dy) > 6) return "moved";
  if (Math.abs(a - 1) < .02 && Math.abs(b - 1) < .02 && Math.abs(now.ink / Math.max(1, was.ink) - 1) > .15) return now.ink < was.ink ? "less of it is drawn" : "more of it is drawn";
  return "another side or part of it";
}

export class Viewer {
  readonly marks = new Map<string, Viewed>();
  readonly habits: Habit[] = [];
  constructor(private readonly stage: Stage, private readonly at: number[], private readonly say: (what: string, more?: Record<string, unknown>) => void) {}
  private see = (more: Record<string, unknown>) => this.stage.ask<Seen>("view", { at: this.at, ...more });
  /** The first picture of all, to come back to. */
  async begin() { await this.stage.aside(true); await this.see({ keep: true }); this.start = (await this.see({})).part; this.say("a view", { at: this.at, part: this.start }); }
  private start: Part | null = null;
  private windows = 0;
  /** Until something came and stands still. */
  private async after(was: Thing[], most: number) {
    const { stage } = this, old = new Map(was.map(x => [sign(x), says(x)]));
    let last = -1, seen!: Seen, now: Thing[] = [];
    for (const end = Date.now() + most; ;) {
      stage.last = null; [seen, now] = [await this.see({ against: true }), await stage.look()];
      const part = seen.since?.part ?? 0, came = part > NOISE || now.length !== was.length || now.some(x => old.get(sign(x)) !== says(x));
      if (came && Math.abs(part - last) < .0005 || Date.now() > end) break;
      last = part; await stage.rest(40);
    }
    return { seen, now, old };
  }
  async alone(t: Thing) {
    const { stage } = this, from = Date.now(), m: Viewed = { k: t.k, ms: 0, told: [], opened: [] };
    this.marks.set(t.k, m);
    try {
      await stage.home();
      await this.see({ keep: true });
      const was = await stage.look();
      this.windows = (await stage.windows()).length;
      await stage.click(t.via ? await stage.find(t.k) : t);
      const { seen, now, old } = await this.after(was, 700), part = seen.since?.part ?? 0;
      for (const x of now) { const o = old.get(sign(x)); if (stage.covers(x, t) || stage.opens1(x, t)) continue; if (o === undefined) m.opened.push(x.name || x.value || x.role); else if (o !== says(x) && (sign(x) === sign(t) || !drifted(x.role, o, says(x)))) m.told.push(`${o} → ${says(x)}`); }
      if (m.opened.length && t.state === undefined) stage.adopt(t, now);
      if (part > NOISE) { m.view = part; m.how = moved(seen.since?.was ?? null, seen.part); }
      if (!m.view && !m.told.length && !m.opened.length) m.none = true;
      await this.back(t, m, was);
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      m.none = true; m.why = (error as Error).message;
      await stage.home();
    }
    m.ms = Date.now() - from;
  }
  private same = async () => ((await this.see({ against: true })).since?.part ?? 1) <= NOISE;
  /** The view as before: a switch once more, the one of its row that was chosen before, or what shows the whole again. */
  private async back(t: Thing, m: Viewed, was: Thing[]) {
    const { stage } = this, press = async (o: Thing) => { try { await stage.click(o.via ? await stage.find(o.k) : o); await stage.rest(80); await stage.home(); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; } };
    // A window of its own that it opened is closed again.
    if ((await stage.windows()).length > this.windows) { await stage.send({ type: "keypress", keys: ["ESC"] }); await stage.rest(120); }
    await stage.home();
    const quiet = async () => { stage.last = null; const l = await stage.look(), set = new Set(l.map(x => `${sign(x)}|${x.state ?? ""}`)); return was.every(x => !x.state || set.has(`${sign(x)}|${x.state}`)); };
    if (await this.same() && await quiet()) return;
    const row = stage.things.filter(o => o !== t && o.via === t.via && mayPress(o.name) && was.some(x => stage.like(x, o) && /^(on|selected)$/.test(x.state ?? "")) && Math.abs(o.at[1] - t.at[1]) < 8);
    if (t.state !== undefined || m.told.length || m.opened.length) { await press(t); if (await this.same() && await quiet()) return; }
    for (const o of row.slice(0, 3)) { await press(o); if (await this.same()) return; }
    for (const [k, h] of this.marks) if (h.home) { const o = stage.things.find(x => x.k === k); if (o) await press(o); if (await this.same()) return; }
    this.left.push(t);
  }
  /** What could not be put back until the control for it was found. */
  private readonly left: Thing[] = [];
  /** Which control brings the start back: found when one is pressed while the view is another one. */
  async homes(likely: Thing[]) {
    const { stage } = this;
    const box = (p: Part | null) => p?.box.join() ?? "", close = (a: Part | null, b: Part | null) => !!a && !!b && a.box.every((v, i) => Math.abs(v - b.box[i]) <= 4) && Math.abs(a.ink / Math.max(1, b.ink) - 1) < .05;
    for (const t of likely.slice(0, 6)) {
      const [x, y, w, h] = this.at, c = [Math.round(x + w / 2), Math.round(y + h / 2)];
      await stage.send({ type: "scroll", x: c[0], y: c[1], dy: -300, space: "screen" }, { type: "path", space: "screen", path: [c, [c[0] + 60, c[1] + 10], [c[0] + 110, c[1] + 20]], gapUs: 8000 });
      await stage.rest(200);
      const other = (await this.see({})).part;
      if (close(other, this.start)) continue;
      try { await stage.click(t.via ? await stage.find(t.k) : t); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; continue; }
      await stage.rest(300);
      const now = (await this.see({})).part, m = this.marks.get(t.k);
      if (close(now, this.start) && m) { m.home = true; m.how = "the whole part is shown again as at the start"; m.view ??= 1; delete m.none; this.say("home", { of: t.name, from: box(other), to: box(now) }); return; }
    }
  }
  /** What people try in a view with the mouse, each measured: it is what is true here, whatever is usual elsewhere. */
  async mouse() {
    const { stage } = this, [x, y, w, h] = this.at, a = [Math.round(x + w * .42), Math.round(y + h * .5)], b = [Math.round(x + w * .56), Math.round(y + h * .58)];
    const drag = (button: string, hold?: string[]) => ({ type: "drag", space: "screen", path: [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b].map(p => ({ x: Math.round(p[0]), y: Math.round(p[1]), space: "screen" })), ...(button === "left" ? {} : { button }), ...(hold ? { hold } : {}) });
    const all: Array<[string, string, Record<string, unknown>]> = [
      ["dragging with the left button", "按住左键拖动", drag("left")], ["dragging with the right button", "按住右键拖动", drag("right")], ["dragging with the wheel pressed", "按住滚轮拖动", drag("middle")],
      ["turning the wheel up", "向上滚动滚轮", { type: "scroll", x: a[0], y: a[1], dy: -300, space: "screen" }], ["turning the wheel down", "向下滚动滚轮", { type: "scroll", x: a[0], y: a[1], dy: 300, space: "screen" }],
      ["Shift and dragging", "按住 Shift 拖动", drag("left", ["SHIFT"])], ["Ctrl and dragging", "按住 Ctrl 拖动", drag("left", ["CTRL"])],
    ];
    for (const [name, zh, act] of all) {
      await this.see({ keep: true });
      try { await stage.send(act); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; this.say("not possible with the mouse", { what: name, why: (e as Error).message }); continue; }
      const { seen } = await this.after(await stage.look(), 500), part = seen.since?.part ?? 0;
      await stage.home();
      const plain = this.habits[0], how = part > NOISE && act.hold && plain?.part > NOISE && moved(seen.since?.was ?? null, seen.part) === plain.does ? "the same as without it" : part > NOISE ? moved(seen.since?.was ?? null, seen.part) : "nothing";
      this.habits.push({ name, zh, does: how, how: String(act.type), part });
    }
    for (const [k, m] of this.marks) if (m.home) { const t = stage.things.find(x => x.k === k); if (t) await stage.click(t.via ? await stage.find(t.k) : t).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; }); }
    this.say("mouse in the view", { habits: this.habits.map(h => `${h.name}: ${h.does}`) });
  }
  verdict(t: Thing, claim: string): Verdict {
    const m = this.marks.get(t.k), c = claim.trim().toLowerCase(), press = { press: t.k };
    if (!m) return { yes: null, saw: "" };
    if (m.why) return { yes: null, saw: "", why: m.why };
    if (m.home && /^(fits|view|look)/.test(c)) return { yes: true, saw: m.how!, plan: { steps: [press], check: { view: true } } };
    if (m.view && /^(view|look|fits|switch|zoom|cuts|hides)/.test(c)) return { yes: true, saw: `the view: ${m.how} (${(m.view * 100).toFixed(m.view < .1 ? 1 : 0)} % of it changed)`, plan: { steps: [press], check: { view: true } } };
    if (/^(opens|list|number|status|switch)/.test(c) && m.opened.length) return { yes: true, saw: `new: ${m.opened.slice(0, 4).join(", ")}`, plan: { steps: [press], check: { opens: m.opened[0] } } };
    if (/^(switch|status)/.test(c) && m.told.length) return { yes: true, saw: m.told.slice(0, 2).join("; "), plan: { steps: [press], check: { changes: t.k } } };
    return { yes: null, saw: [m.view ? `the view: ${m.how}` : "", ...m.told, ...m.opened].filter(Boolean).slice(0, 2).join("; ") };
  }
}
