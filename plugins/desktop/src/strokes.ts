/**
 * The quick round on a paper: each control is pressed and one drag is made with it in a cell of its own, many in one go (helper: `batch`), and what came is told
 * by the ink of its cell. What was drawn stays: it is what the controls that act on a picture are tried with afterwards. No names of any program here.
 */
import { drifted } from "./evidence.js";
import { colourOf, colourSeen, shapeOf } from "./figures.js";
import type { Fresh } from "./judge.js";
import type { Verdict } from "./sweep.js";
import { byInterface, Halt, HUES, Interrupted, mayPress, type Spot, type Stage, type Thing } from "./trial.js";

type Box = [number, number, number, number];
/** What one control drew: its form, its colour, and whether it followed the bend of the drag. */
interface Drew { f: Fresh; form: string; colour: number[]; bent: boolean; /** From the press to the release, by where it touches its box. */ straight: boolean }
export interface Mark {
  k: string; ms: number; drew?: Drew; /** The control before it: what is new came from this one. */ after?: Drew; /** A tool that has to be chosen first (for a colour). */ with?: string;
  /** What it did to something that was there: taken away, filled. */ on?: "erases" | "fills" | "selects" | "picks" | "zooms"; colour?: number[];
  /** What became of the whole picture. */ turned?: string; /** What else says something new. */ told: string[]; opened: string[]; none?: true; why?: string; /** It took the last drawing back, or brought it again. */ undid?: boolean;
}
interface Did { id: string; status: string; ms?: number; ink?: { box: Box; count: number; colour: number[]; sides?: number[][] } | null; why?: string }

/** The drag of the quick round, in parts of its cell: not along the diagonal, so that a line, a shape and a pen are three things. */
const WAY: Spot[] = [[.12, .15], [.22, .7], [.88, .85]];
const far = (a: number[] | null | undefined, b: number[] | null | undefined) => !a || !b ? 999 : Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const samey = (a: Drew, b: Drew) => a.form === b.form && a.bent === b.bent && Math.abs(a.f.full - b.f.full) < .012 && Math.abs(a.f.round - b.f.round) < .012 && far(a.colour, b.colour) < 40 && Math.abs(a.f.ink - b.f.ink) < Math.max(12, b.f.ink * .06);
const says = (t: Thing) => [t.name, t.state, t.value].filter(Boolean).join(" · "), sign = (t: Thing) => `${t.role}|${t.id || t.name}`;

export class Strokes {
  readonly marks = new Map<string, Mark>();
  private free: Box[] = [];
  private paper: Box = [0, 0, 0, 0];
  private blank: number[] = [255, 255, 255];
  /** Something closed to try on, on the screen. */
  private closed: Box[] = [];
  constructor(private readonly stage: Stage, private readonly say: (what: string, more?: Record<string, unknown>) => void, private readonly at: (n: number) => void) {}

  /** The paper where it was found at the start: covered all over, it would be looked for somewhere else. */
  private see<T = { at: Array<number[] | null>; colour: number[] | null; paper: number[] | null; figures?: Fresh[] | null; ink?: number | null; relation?: { off: Record<string, number>; new: number; ink: number; inkNow: number; size: number[]; was: number[] } | null }>(more: Record<string, unknown> = {}) { return this.stage.ask<T>("paper", { points: [], at: this.paper, blank: this.blank, ...more }); }
  /** Cells of about 100 × 80 points, none at the very edge. */
  private async cells() {
    if (!this.paper[2]) { const r = await this.stage.paper(); if (!r.paper) throw new Error("no paper to draw on was found in this window"); [this.paper, this.blank] = [r.paper as Box, r.colour ?? this.blank]; }
    const p = this.paper;
    await this.see({ keep: true });
    const cols = Math.max(2, Math.min(8, Math.floor(p[2] / 100))), rows = Math.max(2, Math.min(6, Math.floor(p[3] / 80))), w = p[2] / cols, h = p[3] / rows;
    this.free = Array.from({ length: cols * rows }, (_, i) => [Math.round(p[0] + i % cols * w + 4), Math.round(p[1] + Math.floor(i / cols) * h + 4), Math.round(w - 8), Math.round(h - 8)] as Box);
  }
  /** The paper as it was at the start, in the same document: taken back, or everything chosen and deleted; compared by program. */
  async clean(): Promise<boolean> {
    const { stage } = this, empty = async () => { return (await this.see({ ink: true })).ink === 0; };
    stage.cleanings++;
    await stage.home();
    if (!(await empty())) {
      await stage.send({ type: "keypress", keys: ["CTRL", "A"] }, { type: "keypress", keys: ["DELETE"] });
      await stage.rest(150);
    }
    for (let n = 0; n < 90 && !(await empty()); n += 5) { await stage.send(...Array.from({ length: 5 }, () => ({ type: "keypress", keys: ["CTRL", "Z"] }))); await stage.rest(60); }
    await stage.aside(true);
    const is = await empty();
    this.say("paper is clean", { is });
    this.closed = [];
    await stage.normal();
    await this.cells();
    return is;
  }
  /** How large the paper really is now: a tool may have changed how large it is shown. Shown as before by the usual keys, or measured anew. */
  private real?: number[];
  private async sized(): Promise<void> {
    const { stage } = this, now = async () => { const r = await stage.ask<{ paper: number[] | null; colour: number[] | null }>("paper", { points: [] }).catch(() => ({ paper: null, colour: null })); /* The grey field around a sheet that has become small is no paper. */ return far(r.colour, this.blank) < 30 ? r.paper : null; }, as = (p: number[] | null) => !this.real || !!p && Math.abs(p[2] - this.real[2]) < this.real[2] * .08 && Math.abs(p[3] - this.real[3]) < this.real[3] * .08, away = async () => { const own = await stage.own(); return !own || own.front === false; };
    this.real ??= await now() ?? undefined;
    if (as(await now()) || await away()) return;
    await stage.home();
    if (as(await now())) return;
    for (const key of ["Z", "Z", "Z", "0", "1"]) { await stage.send({ type: "keypress", keys: ["CTRL", key] }); await stage.rest(150); if (as(await now())) return; }
    // What makes it larger with the one button of the mouse makes it smaller with the other.
    for (const t of [...this.since].reverse().slice(0, 3)) {
      const m = await now(), [x, y] = m ? [m[0] + m[2] / 2, m[1] + m[3] / 2].map(Math.round) : [0, 0];
      if (!m) break;
      await stage.click(t);
      let is = "";
      for (let n = 0; n < 8; n++) {
        await stage.send({ type: "click", button: "right", x, y, space: "screen" }); await stage.rest(120);
        const p = await now();
        if (as(p)) { const k = this.marks.get(t.k); if (k) { k.on = "zooms"; delete k.none; } this.since = this.since.filter(x => x !== t); await stage.home(); await stage.normal(); return; }
        if (String(p) === is) break;
        is = String(p);
      }
      await stage.home();
    }
    const p = await now();
    this.say("the paper is shown in another size", { was: this.real, is: p });
    if (p) { this.real = p; this.paper = p as Box; stage.last = null; await stage.keepPaper(); await this.cells(); this.closed = []; this.inked = []; }
  }
  private point = ([x, y, w, h]: Box, s: Spot) => [Math.round(x + w * s[0]), Math.round(y + h * s[1])];
  private drag = (c: Box, way: Spot[] = WAY) => ({ type: "path", space: "screen", path: way.map(s => this.point(c, s)), gapUs: 2500 });

  /** These presses, each with its drag in a cell of its own, in one go. */
  private async batch(all: Array<{ id: string; press: Thing[]; cell: Box; way?: Spot[] }>, end?: Thing): Promise<{ did: Map<string, Did>; drew: Map<string, Drew> }> {
    const { stage } = this, did = new Map<string, Did>(), drew = new Map<string, Drew>();
    let left = all;
    for (let n = 0; left.length && n < 6; n++) {
      const r = await stage.ask<{ status: string; reason?: string; next?: number; steps: Did[] }>("batch", { steps: [...left.map(a => ({ id: a.id, see: a.cell, do: [...a.press.map(byInterface), this.drag(a.cell, a.way)] })), ...(end ? [{ id: "", quiet: true, do: [byInterface(end)] }] : [])] }, 120_000);
      for (const s of r.steps) if (s.id) did.set(s.id, s);
      if (r.status === "completed") break;
      if (r.status === "interrupted" || r.status === "paused") { if (!(await stage.task.myTurn())) throw new Halt("the task is over"); } else if (r.next === undefined) throw new Error(r.reason ?? r.status);
      left = left.slice(Math.max(1, r.next ?? left.length));
      await stage.home();
    }
    stage.last = null;
    await stage.aside(true);
    // The bend of each: a pen goes through it, a line and a shape do not.
    const p = await this.see({ points: all.map(a => this.point(a.cell, WAY[1])), figures: "new" }), [px, py] = this.paper;
    for (const [i, a] of all.entries()) {
      const [x, y, w, h] = a.cell, f = (p.figures ?? []).filter(f => { const cx = px + f.box[0] + f.box[2] / 2, cy = py + f.box[1] + f.box[3] / 2; return cx > x && cx < x + w && cy > y && cy < y + h; }).sort((m, n) => n.box[2] * n.box[3] - m.box[2] * m.box[3])[0];
      const sides = did.get(a.id)?.ink?.sides;
      if (f) for (const t of a.press) stage.easy.add(t.k);
      if (f) drew.set(a.id, { straight: !f.closed && (!sides || sides[0][1] < .4 && sides[1][1] < .4 && sides[2][0] > .6 && sides[3][0] > .6), f, form: shapeOf(f), colour: f.outline ?? did.get(a.id)?.ink?.colour ?? [], bent: far(p.at[i], p.colour) > 60 });
    }
    return { did, drew };
  }

  /** Every control that may make something, group by group. What draws nothing is tried on something that is there. */
  async makers(groups: Thing[][]) {
    if (!groups.length && this.paper[2]) return;
    const { stage } = this;
    await this.cells();
    let first: Thing | undefined, done = 0;
    const chosen = (stage.begin ?? []).find(t => /^(on|selected)$/.test(t.state ?? "") && groups.some(g => g.some(x => stage.like(x, t)))), start = chosen && stage.things.find(t => stage.like(t, chosen));
    const idle: Thing[] = [];
    let healed = 0;
    for (const group of groups) for (let i = 0, single = group.some(t => t.state); i < group.length;) {
      await this.sized();
      if (this.free.length < 4) await this.clean();
      // Tools are many things: one that fills would cover the cells of all others. What only changes the form or the colour goes in one go.
      const part = group.slice(i, i + (single ? 1 : Math.min(24, this.free.length - 1))); i += part.length;
      const from = Date.now(), cell0 = this.free.shift()!, with0 = first ?? start, all = [{ id: "", press: with0 ? [with0] : [], cell: cell0 }, ...part.map(t => ({ id: t.k, press: [t], cell: this.free.shift()! }))];
      await this.see({ keep: true });
      const { did, drew } = await this.batch(all.map(a => ({ ...a, id: a.id || "0" })), with0);
      // One that covers its whole cell fills: it has covered all others, too. Taken back; the rest of its group goes one by one.
      const flood = part.find((t, n) => (did.get(t.k)?.ink?.count ?? 0) > all[n + 1].cell[2] * all[n + 1].cell[3] * .95);
      if (flood) {
        await this.takeBack(part.length + 3);
        await this.settle();
        if (part.length > 1) { single = true; i -= part.length; continue; }
        const m: Mark = { k: flood.k, ms: Date.now() - from, told: [], opened: [], none: true };
        this.marks.set(flood.k, m); idle.push(flood); this.at(++done);
        continue;
      }
      let before = drew.get("0");
      if (before && !before.f.closed) this.inked.unshift(this.point(cell0, before.bent ? WAY[1] : [.5, .5]));
      // Healed, and the same ones once more.
      if (!before && this.inked.length && this.since.length && healed < 4) { healed++; if (await this.heal(with0)) { i -= part.length; await this.settle(); continue; } }
      if (before) this.since = [];
      this.since.push(...part);
      const again: Array<{ t: Thing; others: Thing[] }> = [];
      for (const [n, t] of part.entries()) {
        const d = drew.get(t.k), s = did.get(t.k), m: Mark = { k: t.k, ms: Math.round((Date.now() - from) / part.length), told: [], opened: [] };
        this.marks.set(t.k, m);
        this.at(++done);
        if (s?.status === "failed") m.why = s.why;
        const cell = all[n + 1].cell;
        if (d && d.f.closed && d.f.empty) { this.closed.push(cell); this.closer ??= t; }
        // As the one before drew: it was so already, or this one does nothing. Told apart after another one.
        if (d && before && samey(d, before)) { again.push({ t, others: [part.find(o => o !== t && drew.has(o.k) && far(drew.get(o.k)!.colour, d.colour) > 40), part.find(o => o !== t && drew.has(o.k) && drew.get(o.k)!.form !== d.form)].flatMap(o => o ?? []) }); continue; }
        if (d) { Object.assign(m, { drew: d, ...(before ? { after: before } : {}) }); first ??= t; before = d; } else { m.none = true; if (s?.status === "changed" && s.ink && s.ink.box[2] > cell[2] / 2) m.on = "selects"; }
      }
      await this.settle();
      for (let n = 0; n < 2; n++) {
        const some = again.filter(a => a.others[n] && !this.marks.get(a.t.k)!.drew);
        if (!some.length) continue;
        if (this.free.length < some.length + 1) await this.clean();
        await this.see({ keep: true });
        const r = await this.batch(some.map(a => ({ id: a.t.k, press: [a.others[n], a.t], cell: this.free.shift()! })), with0);
        for (const { t, others } of some) { const d = r.drew.get(t.k), o = drew.get(others[n].k); if (d && o && !samey(d, o)) Object.assign(this.marks.get(t.k)!, { drew: d, after: o }); }
        await this.settle();
      }
      for (const { t } of again) if (!this.marks.get(t.k)!.drew) this.marks.get(t.k)!.none = true;
      idle.push(...part.filter(t => this.marks.get(t.k)?.none && !this.marks.get(t.k)?.on && !this.marks.get(t.k)?.why));
    }
    // The ones that drew nothing: on something that is there.
    await this.sound(first ?? start);
    for (const t of idle.filter(t => this.marks.get(t.k)?.on !== "picks").slice(0, 16)) { await this.over(t); if (this.marks.get(t.k)?.none) { this.since = [t]; await this.sound(first ?? start); } }
    this.first = first;
  }
  private async takeBack(most: number) { const { stage } = this; for (let n = 0; n < most; n++) { const r = (await this.see({ against: true })).relation; if (r && !r.new) return true; await stage.send({ type: "keypress", keys: ["CTRL", "Z"] }); await stage.rest(60); } return false; }
  private first?: Thing;
  /** What draws something closed. */
  private closer?: Thing;
  /** Tools and colours as at the start, nothing open: what one leaves behind must not colour the next. */
  private async settle() { await this.stage.home(); await this.stage.normal(); }
  /** Places that have ink, or had it before the paper was cleaned. */
  private inked: number[][] = [];
  /** What was pressed since the usual tool last drew as it does. */
  private since: Thing[] = [];
  /**
   * The usual tool draws nothing any more: one of those pressed since then took the colour of the bare paper for the one that is drawn with. It is pressed once more,
   * now on ink, and when the usual tool draws again, that is what it does.
   */
  private async heal(usual: Thing | undefined): Promise<boolean> {
    const { stage } = this;
    if (!usual) return false;
    const spot = async () => { const at = (await this.see({ points: this.inked })).at; return this.inked.filter((_, i) => far(at[i], this.blank) > 300)[0]; };
    let p = await spot();
    // The paper was cleaned in between: what was on it comes back for a moment.
    for (let n = 0; !p && n < 3; n++) { await stage.send({ type: "keypress", keys: ["CTRL", "Z"] }); await stage.rest(80); p = await spot(); }
    if (!p) return false;
    for (const t of [...this.since].reverse()) {
      if (!this.free.length) return false;
      await stage.click(t); await stage.send({ type: "click", x: p[0], y: p[1], space: "screen" }); await stage.rest(60);
      await this.see({ keep: true });
      const { drew } = await this.batch([{ id: "0", press: [usual], cell: this.free.shift()! }]);
      if (!drew.has("0")) continue;
      const m = this.marks.get(t.k);
      if (m) { m.on = "picks"; delete m.none; }
      this.say("takes the colour it touches", { of: t.name });
      this.since = [];
      return true;
    }
    return false;
  }
  /** Whether the usual tool still draws. */
  private async sound(usual: Thing | undefined): Promise<void> {
    await this.sized();
    if (!usual || !this.since.length) return;
    if (this.free.length < 3) await this.clean();
    await this.see({ keep: true });
    if ((await this.batch([{ id: "0", press: [usual], cell: this.free.shift()! }])).drew.has("0")) this.since = []; else await this.heal(usual);
  }
  /** Pressed, then from inside of something closed over its edge. */
  private async over(t: Thing) {
    const { stage } = this, m = this.marks.get(t.k)!;
    if (!this.closed.length && this.closer) {
      if (this.free.length < 2) await this.clean();
      const c = this.free.shift()!;
      if ((await this.batch([{ id: "0", press: [this.closer], cell: c }], this.first ?? undefined)).drew.get("0")?.f.closed) this.closed.push(c);
    }
    const cell = this.closed[0];
    if (!cell) return;
    await this.see({ keep: true });
    const { did } = await this.batch([{ id: t.k, press: [t], cell, way: [[.5, .5], [.7, .5], [.97, .5]] }]), s = did.get(t.k), n = s?.ink?.count ?? 0, r = await this.see({ against: true }), rel = r.relation;
    if (rel?.new) {
      if (rel.inkNow > rel.ink + 200) { m.on = "fills"; m.colour = s?.ink?.colour; } else if (rel.inkNow < rel.ink) m.on = "erases";
      if (m.on) { delete m.none; this.closed.shift(); }
    } else if (n) m.on = "selects";
    await this.settle();
  }

  private rest0?: Thing[];
  /** One control of its own: what it does to the picture that is there and what the window says then; both taken back. */
  async alone(t: Thing) {
    const { stage } = this, from = Date.now(), m: Mark = { k: t.k, ms: 0, told: [], opened: [] };
    this.marks.set(t.k, m);
    try {
      await this.sized();
      await this.see({ keep: true });
      stage.last = null;
      if (t.via) { await stage.home(); this.rest0 = await stage.look(); } else this.rest0 = undefined;
      const x = t.via ? await stage.find(t.k) : t, was = this.rest0 ?? await stage.look(), old = new Map(was.map(y => [sign(y), says(y)])), // With a dialog in front there is no paper.
        rel = async () => { try { return (await stage.ask<{ relation?: { off: Record<string, number>; new: number; size: number[]; was: number[] } | null }>("paper", { points: [], against: true })).relation; } catch { return null; } };
      await stage.click(x);
      let r = await rel(), now = await stage.look();
      for (const end = Date.now() + 400; Date.now() < end && !r?.new && now.every(y => old.get(sign(y)) === says(y));) { await stage.rest(25); stage.last = null; r = await rel(); now = await stage.look(); }
      await stage.rest(40); r = await rel(); stage.last = null; now = await stage.look();
      for (const y of now) { const o = old.get(sign(y)); if (o === undefined) { if (/button|item|check box|radio/.test(y.role) && !stage.covers(y, y) && !stage.things.some(b => stage.same(b, y))) m.opened.push(y.name); } else if (o !== says(y) && !stage.opens1(y, t) && !/^(edit|document)$/.test(y.role) && (sign(y) === sign(t) || !drifted(y.role, o, says(y)))) m.told.push(`${o} → ${says(y)}`); }
      const best = r && Object.entries(r.off).filter(([k]) => k !== "same").sort((a, b) => a[1] - b[1])[0];
      if (r?.new || r && (r.size[0] !== r.was[0] || r.size[1] !== r.was[1])) m.turned = best && best[1] < .03 && (r.off.same ?? 1) > .06 ? best[0] : Math.abs(r.size[0] - r.was[0]) > 2 || Math.abs(r.size[1] - r.was[1]) > 2 ? "another size" : "changed";
      if (!m.turned && !m.told.length && !m.opened.length) m.none = true;
      await stage.home();
      const other = async () => { const r = await rel(); return !r || (r.new > 0 || r.size[0] !== r.was[0] || r.size[1] !== r.was[1]); };
      for (let n = 0; n < 3 && m.turned && await other(); n++) { await stage.send({ type: "keypress", keys: ["CTRL", "Z"] }); await stage.rest(80); }
      if (m.told.length) {
        // What it changed is changed back by itself, or by the one beside it (larger, smaller); else by the general way.
        const back = async () => { stage.last = null; const l = await stage.look(); return was.every(y => l.some(z => sign(z) === sign(y) && says(z) === says(y))); };
        const beside = stage.things.filter(o => o !== t && o.via === t.via && o.role === t.role && mayPress(o.name) && Math.abs(o.at[1] - t.at[1]) < 6).sort((a, b) => Math.abs(a.at[0] - t.at[0]) - Math.abs(b.at[0] - t.at[0])).slice(0, 2);
        for (const o of t.via ? [] : [t, ...beside.flatMap(b => [b, b, b])]) { if (await back()) break; await stage.click(o).catch(e => { if (e instanceof Halt || e instanceof Interrupted) throw e; }); await stage.rest(60); }
        if (!(await back())) await stage.normal();
      }
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      m.none = true; m.why = (error as Error).message;
      await stage.home();
    }
    m.ms = Date.now() - from;
  }

  /** A claim that needs something done before or after the press: a pen in a menu, taking back. */
  async tell(t: Thing, claim: string) {
    const c = claim.trim().toLowerCase(), m = this.marks.get(t.k), { stage } = this;
    if (!m || m.drew || m.undid !== undefined || !this.first) return;
    if (/^(draws|erases|fills|colou?r)/.test(c) && t.via) {
      if (this.free.length < 3) await this.clean();
      const ref = this.free.shift()!, cell = this.free.shift()!;
      await this.see({ keep: true });
      const one = await this.batch([{ id: "0", press: [this.first], cell: ref }]);
      await stage.click(await stage.find(t.k));
      await this.see({ keep: true });
      const two = await this.batch([{ id: t.k, press: [], cell }]), d = two.drew.get(t.k), o = one.drew.get("0");
      if (d && (!o || !samey(d, o))) { Object.assign(m, { drew: d, after: o }); delete m.none; delete m.turned; }
      await this.settle();
    } else if (/^(undoes|redoes)$/.test(c)) {
      if (this.free.length < 2) await this.clean();
      await this.see({ keep: true });
      await this.batch([{ id: "0", press: [this.first], cell: this.free.shift()! }]);
      const drawn = (await this.see({ against: true })).relation?.new ?? 0;
      if (c === "redoes") { await stage.send({ type: "keypress", keys: ["CTRL", "Z"] }); await stage.rest(80); }
      await stage.click(t); await stage.rest(80);
      const left = (await this.see({ against: true })).relation?.new ?? 0;
      m.undid = drawn > 0 && (c === "undoes" ? left === 0 : left === drawn); m.told = [`${left} of ${drawn} points are left`];
      await this.settle();
    }
  }

  verdict(t: Thing, claim: string): Verdict {
    const m = this.marks.get(t.k), c = claim.trim().toLowerCase(), press = { press: t.k }, drag = { drag: [[.2, .3], [.6, .7]] as Spot[] };
    if (!m) return { yes: null, saw: "" };
    if (m.undid !== undefined) return { yes: m.undid, saw: m.told[0], ...(m.undid ? {} : { why: m.told[0] }), plan: { steps: [...(this.first ? [{ press: this.first.k }] : []), drag, ...(c === "redoes" ? [{ key: "Ctrl+Z" }] : []), press], check: c === "undoes" ? { gone: true } : { ink: "drag" } } };
    if (m.why) return { yes: null, saw: "", why: m.why };
    if (m.drew) {
      const { f, form, colour, bent } = m.drew, name = colour.length ? colourSeen(colour) : "", rgb = colour.join(","), line = !f.closed && !bent && m.drew.straight, ink = line ? "line" as const : !f.closed && bent && m.drew.straight ? "drag" as const : /rect|square/.test(form) ? "rectangle" as const : /oval|circle/.test(form) ? "ellipse" as const : "shape" as const;
      const want0 = /^draws\s+(\w+)/.exec(c)?.[1];
      const say = `${ink === "drag" ? "a line along the way" : ink === "line" ? "a straight line" : ink === "shape" || want0 === "shape" ? "a shape" : form} ${f.box[2]} × ${f.box[3]} px, ${name} ${rgb}`;
      const hue = /^colou?r\s+(.+)$/.exec(c)?.[1];
      if (hue) {
        // "Light turquoise" is a turquoise; a name nobody knows is taken from the button, what counts is the value.
        const word = colourOf(hue) ?? hue.split(/[\s-]+/).map(w => colourOf(w)).find(Boolean), is = !!HUES[hue]?.(colour[0], colour[1], colour[2]) || !word || colourSeen(colour) === word, other = !!m.after && far(m.after.colour, colour) > 40, plan: Verdict["plan"] = { steps: [...(this.first ? [{ press: this.first.k }] : []), press, drag], check: { ink: this.kindOf(m.after ?? m.drew), ...(word ? { colour: colourSeen(colour) } : {}) } };
        return is && other ? { yes: true, saw: `${name} ${rgb}`, plan } : other ? { yes: false, saw: `${name} ${rgb}`, why: `${name} ${rgb}, not ${hue}`, plan } : { yes: null, saw: "" };
      }
      const want = /^draws\s+(\w+)/.exec(c)?.[1];
      if (want) { const yes = want === "freehand" ? ink === "drag" : want === "line" ? ink === "line" : want === "rectangle" ? ink === "rectangle" : want === "oval" || want === "ellipse" ? ink === "ellipse" : !(ink === "line" || ink === "drag"); return { yes, saw: say, ...(yes ? {} : { why: `${say}, not: ${claim}` }), plan: { steps: [press, drag], check: { ink } } }; }
      return { yes: null, saw: say };
    }
    // In the colour of the paper it is seen only over something else.
    if (m.on === "erases" && /^colou?r/.test(c) && colourSeen(this.blank) === colourOf(c)) return { yes: true, saw: `${colourSeen(this.blank)} over what was there`, plan: { steps: [...(this.first ? [{ press: this.first.k }, drag] : []), press, { drag: [[.18, .3], [.62, .3], [.62, .7], [.18, .7], [.18, .3]] }], check: { gone: true } } };
    if (m.on) {
      if (m.on === "picks" && this.first) return { yes: true, saw: "what is drawn next has the colour that was touched", plan: { steps: [{ press: this.first.k }, drag, press, { point: [.4, .5] }, { press: this.first.k }, { drag: [[.3, .8], [.7, .85]] }], check: { ink: "drag" } } };
      if (m.on === "zooms") return { yes: true, saw: "the paper is shown larger, and with the right button smaller", plan: { steps: [press, drag], check: { size: true } } };
      const want = c.replace(/^erase$/, "erases").replace(/^fill$/, "fills").replace(/^select$/, "selects"), tool = this.first ? [{ press: this.first.k }, drag] : [];
      if (m.on === "fills" && this.first) return { yes: want === "fills" ? true : null, saw: `the inside is ${m.colour ? colourSeen(m.colour) : ""} ${m.colour?.join(",") ?? ""}`, plan: { steps: [...tool, press, { point: [.4, .5] }], check: { ink: "area" } } };
      if (m.on === "erases") return { yes: want === "erases" ? true : null, saw: "what was there is gone where it went", plan: { steps: [...tool, press, { drag: [[.18, .3], [.62, .3], [.62, .7], [.18, .7], [.18, .3]] }], check: { gone: true } } };
      return { yes: null, saw: "a frame that goes again" };
    }
    if (m.turned && c === "paper") return m.turned === "changed" ? { yes: null, saw: "the picture changed" } : { yes: true, saw: `the picture is ${m.turned}`, plan: { steps: [...(this.first ? [{ press: this.first.k }, drag] : []), press], check: m.turned === "another size" ? { size: true } : { picture: m.turned } } };
    if ((c === "opens" || c === "switch" || c === "zoom") && (m.opened.length || m.told.length)) return { yes: true, saw: m.opened.length ? `new: ${m.opened.slice(0, 4).join(", ")}` : m.told.slice(0, 2).join("; "), plan: { steps: [press], check: m.opened.length ? { opens: m.opened[0] } : { changes: this.changed(m.told[0]) ?? t.k } } };
    return { yes: null, saw: [...m.told, ...m.opened].slice(0, 2).join("; ") };
  }
  private changed(told: string) { const name = told.split(" → ")[0].split(" · ")[0]; return this.stage.things.find(t => t.name === name)?.k; }
  private kindOf(d: Drew) { return !d.f.closed && d.straight ? d.bent ? "drag" as const : "line" as const : /rect|square/.test(d.form) ? "rectangle" as const : /oval|circle/.test(d.form) ? "ellipse" as const : "shape" as const; }
}
