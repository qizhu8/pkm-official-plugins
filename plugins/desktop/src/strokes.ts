/**
 * The quick round on a paper: each control is pressed and one drag is made with it in a cell of its own, many in one go (helper: `batch`), and what came is told
 * by the ink of its cell. What was drawn stays: it is what the controls that act on a picture are tried with afterwards. No names of any program here.
 */
import { type DragRule, type DragTrial, fitDrag, guessDrag, type Ink, offBy, placeDrag, type Point, type Span } from "./drag.js";
import { drifted } from "./evidence.js";
import { colourOf, colourSeen, shapeOf } from "./figures.js";
import { type Fresh, thick } from "./judge.js";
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

/** How a tool turns the mouse into ink, and the proof with a size that was not tried before. `pen`: how thick its line was then. */
export interface Sized extends DragRule { pen: number; asked: [number, number]; became: [number, number]; px: number }

export class Strokes {
  readonly sizes = new Map<string, Sized>();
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
    const { stage } = this, ink = async () => (await this.see({ ink: true })).ink ?? 0, empty = async () => (await ink()) === 0;
    stage.cleanings++;
    await stage.home();
    // The tip of the button under the pointer may lie over the paper.
    await stage.aside(true);
    if (!(await empty())) {
      await stage.send({ type: "keypress", keys: ["CTRL", "A"] }, { type: "keypress", keys: ["DELETE"] });
      for (let n = 0; n < 4 && !(await empty()); n++) await stage.rest(120);
    }
    for (let n = 0, was = -1, same = 0; n < 90; n += 5) {
      const is = await ink();
      if (!is || (same = is === was ? same + 1 : 0) > 2) break;
      was = is;
      await stage.send(...Array.from({ length: 5 }, () => ({ type: "keypress", keys: ["CTRL", "Z"] }))); await stage.rest(60); }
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
  private stays?: string;
  private async sized(): Promise<void> {
    const { stage } = this, now = async () => { const r = await stage.ask<{ paper: number[] | null; colour: number[] | null }>("paper", { points: [] }).catch(() => ({ paper: null, colour: null })); /* The grey field around a sheet that has become small is no paper. */ return far(r.colour, this.blank) < 30 ? r.paper : null; }, as = (p: number[] | null) => !this.real || !!p && Math.abs(p[2] - this.real[2]) < this.real[2] * .08 && Math.abs(p[3] - this.real[3]) < this.real[3] * .08, away = async () => { const own = await stage.own(); return !own || own.front === false; };
    this.real ??= await now() ?? undefined;
    const first = await now();
    // It was tried already, in vain.
    if (as(first) || await away() || this.stays === String(first)) return;
    await stage.home();
    if (as(await now())) return;
    // A field that says how large it is shown gets back what stood in it.
    const size = (stage.begin ?? []).find(b => b.role === "edit" && /^\d[\d.,]*\s*%$/.test(b.value ?? "")), field = size && (stage.last = null, await stage.look()).find(t => t.role === "edit" && stage.like(t, size) && t.value !== size.value);
    if (size && field) {
      await stage.click(field); await stage.send({ type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: size.value! }, { type: "keypress", keys: ["ENTER"] }); await stage.rest(200);
      if (as(await now())) { this.zooms(); await stage.normal(); return; }
    }
    for (const key of ["Z", "Z", "Z", "0", "1"]) { await (key === "Z" ? this.undo() : stage.send({ type: "keypress", keys: ["CTRL", key] })); await stage.rest(150); if (as(await now())) return; }
    // What makes it larger with the one button of the mouse makes it smaller with the other.
    for (const t of [...this.since].reverse().slice(0, 3)) {
      const m = await now(), [x, y] = m ? [m[0] + m[2] / 2, m[1] + m[3] / 2].map(Math.round) : [0, 0];
      if (!m) break;
      await stage.click(t);
      for (let n = 0; n < 25; n++) {
        await stage.send({ type: "click", button: "right", x, y, space: "screen" }); await stage.rest(120);
        const p = await now();
        if (as(p)) { this.zooms(t); await stage.home(); await stage.normal(); return; }
      }
      await stage.home();
    }
    const p = await now();
    this.say("the paper is shown in another size", { was: this.real, is: p });
    this.stays = String(p);
    if (p) { this.real = p; this.paper = p as Box; stage.last = null; await stage.keepPaper(); await this.cells(); this.closed = []; this.inked = []; }
  }
  /** Only one was pressed since the size was as before: that one changes it. */
  private zooms(t = this.since.length === 1 && this.since[0].role !== "menu item" ? this.since[0] : undefined) { const m = t && this.marks.get(t.k); if (m) { m.on = "zooms"; delete m.none; } this.since = this.since.filter(x => x !== t); }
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
    for (const t of idle.filter(t => this.marks.get(t.k)?.on !== "picks").slice(0, 16)) { this.since = [t]; await this.over(t); await this.sized(); if (this.marks.get(t.k)?.none) { this.since = [t]; await this.sound(first ?? start); } }
    this.first = first;
  }
  /** Boxes of these sizes on the paper, row by row; what has no room is null. */
  private rooms(sizes: Array<[number, number]>): Array<Box | null> {
    const [px, py, pw, ph] = this.paper, G = 14;
    let x = px + G, y = py + G, high = 0;
    return sizes.map(([w, h]) => {
      if (x + w + G > px + pw) { x = px + G; y += high + G; high = 0; }
      if (w + 2 * G > pw || y + h + G > py + ph) return null;
      const at: Box = [x, y, w, h];
      x += w + G; high = Math.max(high, h);
      return at;
    });
  }
  /** Drags in boxes of these sizes, on as many papers as it takes: what the mouse did, and where the ink is then. */
  private async drags(all: Array<{ id: string; t: Thing; box: [number, number]; way: (b: Box) => [Point, Point] | null }>): Promise<Map<string, DragTrial & { pen: number }>> {
    const out = new Map<string, DragTrial & { pen: number }>();
    for (let left = all, n = 0; left.length && n < 12; n++) {
      await this.clean();
      const at = this.rooms(left.map(a => a.box)), now = left.flatMap((a, i) => { const b = at[i], w = b && a.way(b); return b && w ? [{ ...a, cell: [b[0] - 6, b[1] - 6, b[2] + 12, b[3] + 12] as Box, w }] : []; });
      if (!now.length) break;
      await this.see({ keep: true });
      const part = (c: Box, p: Point): Spot => [(p[0] - c[0]) / c[2], (p[1] - c[1]) / c[3]], { did } = await this.batch(now.map(a => ({ id: a.id, press: [a.t], cell: a.cell, way: [part(a.cell, a.w[0]), part(a.cell, a.w[1])] })), this.first), [px, py] = this.paper;
      const figures = ((await this.see({ figures: "new" })).figures ?? []);
      for (const a of now) {
        const [x, y, w, h] = a.cell, all = figures.filter(f => { const cx = px + f.box[0] + f.box[2] / 2, cy = py + f.box[1] + f.box[3] / 2; return cx > x && cx < x + w && cy > y && cy < y + h; }).sort((m, n) => n.ink - m.ink), sides = did.get(a.id)?.ink?.sides as Span[] | undefined, f = all[0];
        // One that is thin at a corner comes in two parts.
        if (f) out.set(a.id, { start: a.w[0], end: a.w[1], ink: [px + Math.min(...all.map(f => f.box[0])), py + Math.min(...all.map(f => f.box[1])), px + Math.max(...all.map(f => f.box[0] + f.box[2])), py + Math.max(...all.map(f => f.box[1] + f.box[3]))], ...(sides?.length === 4 ? { sides } : {}), pen: thick(f) });
      }
      // One that had room and drew nothing is not asked again.
      left = left.filter(a => !now.some(b => b.id === a.id));
      if (left.length && left.every(a => a.box[0] + 28 > this.paper[2] || a.box[1] + 28 > this.paper[3])) break;
    }
    return out;
  }
  /**
   * From where the button goes down and up to how large it becomes: each tool drags a few sizes (wide, tall, large, from the other corner), the rule that fits them
   * is worked out, and a size never tried is asked for. What is said then is how many px that one was off.
   */
  async learnSizes(only?: (t: Thing) => boolean): Promise<void> {
    const { stage } = this, tools = [...this.marks.values()].filter(m => m.drew && (m.drew.f.closed || !m.drew.bent) && !this.sizes.has(m.k)).map(m => ({ m, t: stage.things.find(t => t.k === m.k)! })).filter(x => x.t && !x.t.via && (!only || only(x.t)));
    // What draws as the one before it did is no tool of its own (a colour).
    const own = tools.filter(({ m: { drew: d, after: a } }) => !a || d!.form !== a.form || d!.straight !== a.straight || d!.bent !== a.bent && !d!.f.closed || Math.abs(d!.f.full - a.f.full) > .012 || Math.abs(d!.f.round - a.f.round) > .012 || far(d!.colour, a.colour) < 40).slice(0, 40);
    if (!own.length || !this.paper[2]) return;
    await this.sized();
    const from = Date.now(), k = Math.min(1, (this.paper[2] - 40) / 340, (this.paper[3] - 40) / 230), of = (w: number, h: number): [number, number] => [Math.round(w * k), Math.round(h * k)];
    const TRY: Array<{ size: [number, number]; way: (b: Box) => [Point, Point] }> = [
      { size: of(90, 34), way: ([x, y, w, h]) => [[x, y], [x + w, y + h]] },
      { size: of(38, 84), way: ([x, y, w, h]) => [[x, y + h], [x + w, y]] },
      { size: of(150, 100), way: ([x, y, w, h]) => [[x + w, y + h], [x, y]] },
    ];
    // Room for one that takes the press as its middle: it becomes twice as large, to both sides.
    const middle = ([x, y, w, h]: Box, way: (b: Box) => [Point, Point]) => way([x + Math.round(w / 4), y + Math.round(h / 4), Math.round(w / 2), Math.round(h / 2)]);
    const tries = (some: typeof own, twice: boolean) => this.drags(some.flatMap(({ t }) => TRY.map((r, i) => ({ id: `${t.k}/${i}`, t, box: (twice ? [r.size[0] * 2, r.size[1] * 2] : r.size) as [number, number], way: (b: Box) => twice ? middle(b, r.way) : r.way(b) }))));
    // The tools of one program have one habit more often than not: how much room the others need is seen by the first of them.
    const head = own.find(x => x.m.drew!.f.closed) ?? own[0], got = await tries([head], true), its = fitDrag(TRY.map((_, i) => got.get(`${head.t.k}/${i}`)).filter(x => !!x));
    const others = own.filter(x => x !== head), lineOf = (m: Mark) => !m.drew!.f.closed && m.drew!.straight, alike = its ? others.filter(x => !lineOf(x.m)) : [];
    type Rule = { t: Thing; rule: DragRule; pen: number };
    const fitted = (some: typeof own): Rule[] => some.flatMap(({ t, m }) => { const all = TRY.map((_, i) => got.get(`${t.k}/${i}`)).filter(x => !!x), rule = fitDrag(all, lineOf(m)); return rule ? [{ t, rule, pen: Math.round(all.reduce((s, x) => s + x.pen, 0) / all.length) }] : []; });
    // The proof: a size that none of them had.
    const wanted = (r: DragRule, small = false): [number, number] => r.kind === "longer" || r.kind === "shorter" ? of(120, 120) : small ? of(130, 80) : of(200, 120);
    const place = (r: DragRule, [x, y, w, h]: Box): [Point, Point] | null => { const p = placeDrag(r, r.kind === "line" ? { from: [x, y], to: [x + w, y + h] } : { x, y, width: w, height: h }); return p && [p.start, p.end]; };
    const proves = async (rules: Rule[], small: boolean, most: number) => {
      const last = await this.drags(rules.map(({ t, rule }) => ({ id: t.k, t, box: wanted(rule, small), way: (b: Box) => place(rule, b) })));
      for (const { t, rule, pen } of rules) {
        const l = last.get(t.k), asked = wanted(rule, small);
        if (!l) continue;
        const became: [number, number] = [l.ink[2] - l.ink[0], l.ink[3] - l.ink[1]], px = offBy(rule, l.start, l.end, l.ink as Ink);
        if (px <= most) this.sizes.set(t.k, { ...rule, pen, asked, became, px });
      }
    };
    await proves(fitted([head]), false, 6);
    // The others are expected to have the habit of the first: one drag each for their edges, one more for the proof. Those that have not learn it from the start.
    if (its && this.sizes.has(head.t.k) && alike.length) {
      const one = await this.drags(alike.map(({ t }) => ({ id: t.k, t, box: (its.kind === "centre" ? [TRY[0].size[0] * 2, TRY[0].size[1] * 2] : TRY[0].size) as [number, number], way: (b: Box) => its.kind === "centre" ? middle(b, TRY[0].way) : TRY[0].way(b) })));
      await proves(alike.flatMap(({ t }) => { const o = one.get(t.k); return o ? [{ t, rule: guessDrag(its, o), pen: o.pen }] : []; }), true, 3);
    }
    const left = others.filter(x => !this.sizes.has(x.t.k));
    if (left.length) { for (const [k, v] of await tries(left, true)) got.set(k, v); await proves(fitted(left), false, 6); }
    this.say("sizes", { tools: own.length, known: this.sizes.size, seconds: Math.round((Date.now() - from) / 100) / 10, not: own.filter(x => !this.sizes.has(x.t.k)).map(x => ({ name: x.t.name, drags: TRY.map((_, i) => got.get(`${x.t.k}/${i}`)).map(g => g && [g.start, g.end, g.ink].flat().join(" ")) })) });
    await this.settle();
    await this.clean();
  }
  /** The button that took a drawing back when it was tried. */
  private undoer?: Thing;
  /** Taken back: by the keys, and by its button while the keyboard is in a field of the window, which would take back only what stands in the field. */
  private async undo() {
    const { stage } = this, by = this.undoer;
    if (by && !by.via && (await stage.elements()).some(n => (n as { focused?: boolean }).focused && /^(edit|combo box)$/.test(n.role))) await stage.click(by); else await stage.send({ type: "keypress", keys: ["CTRL", "Z"] });
  }
  private async takeBack(most: number) { const { stage } = this; for (let n = 0; n < most; n++) { const r = (await this.see({ against: true })).relation; if (r && !r.new) return true; await this.undo(); await stage.rest(60); } return false; }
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
      this.say("takes the colour it touches", { of: t.name, k: t.k, since: this.since.map(x => x.name) });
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
      // Something to turn and to mirror for what acts on a picture: it looks different from every side.
      if (this.first && (await this.see({ ink: true })).ink === 0 && this.free.length > 1) { await stage.home(); await this.batch([{ id: "0", press: [this.first], cell: this.free.shift()! }]); await this.settle(); }
      // As it is found, not where it was at the start: what is compared afterwards is found the same way.
      await stage.ask("paper", { points: [], keep: true });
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
      for (let n = 0; n < 3 && m.turned && await other(); n++) { await this.undo(); await stage.rest(80); }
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
      if (m.undid && c === "undoes") this.undoer = t;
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
      if (m.on === "zooms") return { yes: true, saw: "the paper is shown in another size", plan: { steps: [press, drag], check: { size: true } } };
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
