/**
 * The quick round: every control that shows at once what it does, pressed one after the other straight on, and measured by program. No model decides here and
 * nobody waits for one; what the controls are called and what is expected of them (names.ts) is compared afterwards. What shows nothing is put aside for
 * the closer look: that is no failure.
 */
import { drifted } from "./evidence.js";
import type { Named, Paper } from "./names.js";
import { byInterface, Halt, Interrupted, mayPress, type Plan, type Stage, type Thing } from "./trial.js";
import { agrees, formula, INPUTS, PAIR, type Read, shown } from "./value.js";

/** What one control did. */
export interface Hit {
  k: string; ms: number;
  /** What the display showed for each input; with a second number; as the end of a sum. */ one?: Read[]; two?: string; total?: string;
  /** What else says something new since: "Degrees toggle → Radians toggle". */ told: string[]; /** Controls that were not there before. */ opened: string[];
  /** With what it needs before it: several presses in a row. */ chain?: { yes: boolean; saw: string; steps: Plan["steps"]; out: string };
  /** What it left as it was. */ same?: Read[]; /** It had its longer look. */ tired?: true;
  /** Nothing came: for a closer look. */ none?: true; /** It could not be pressed. */ why?: string;
}
export interface Verdict { yes: boolean | null; saw: string; why?: string; plan?: Pick<Plan, "steps" | "check"> }

const says = (t: Thing) => [t.name, t.state, t.value].filter(Boolean).join(" · "), sign = (t: Thing) => `${t.role}|${t.id || t.name}`;
const numeric = (t: Thing) => /^(text|edit|document)$/.test(t.role);

export class Sweep {
  /** The line that shows the number. */
  private display: Thing | null = null;
  private start = "";
  private comma = false;
  private byHand = 0;
  private windows = 0;
  private readonly base = new Map<string, Thing[]>();
  readonly hits = new Map<string, Hit>();
  constructor(private readonly stage: Stage, private readonly say: (what: string, more?: Record<string, unknown>) => void) {}

  /** What stands there now, as soon as it stands still; `until`: something has to have come, for at most so long. */
  private async still(until?: (now: Thing[]) => boolean, most = this.patience()): Promise<Thing[]> {
    let was = "", now: Thing[] = [], told = false;
    const from = Date.now();
    for (const end = from + most; ;) {
      this.stage.last = null;
      now = await this.stage.look();
      const is = now.map(says).join("\n"), came = !until || until(now);
      if (until && came && !told) { told = true; this.first.push(Date.now() - from); }
      if (came && is === was || Date.now() > end) return now;
      was = came ? is : "";
      await this.stage.rest(came ? 12 : 20);
    }
  }
  /** How long the first sign of each press took: three times the slowest is waited for one that shows nothing. */
  private readonly first: number[] = [];
  /** For what showed nothing: once more, and longer. */
  long = false;
  private patience = () => this.long || this.first.length < 6 ? this.long ? 500 : 250 : Math.min(600, Math.max(80, 3 * Math.max(...this.first.slice(-40))));
  private at = (all: Thing[]) => { const d = this.display!; return all.find(t => t.role === d.role && (d.id ? t.id === d.id : Math.abs(t.at[0] - d.at[0]) + Math.abs(t.at[1] - d.at[1]) < 12)) ?? (d.id ? all.find(t => t.role === d.role && Math.abs(t.at[1] - d.at[1]) < 12 && /\d/.test(says(t))) : undefined); };
  private out = (all: Thing[]) => { const t = this.at(all); return t ? (t.value ?? t.name).trim() : ""; };
  /** The words around the number do not belong to it. */
  private bare = (text: string) => /[-−–]?\s?\d[\d.,'\u00a0\u202f]*(?:\s?[eE]\s?[+−-]?\s?\d+)?\.?/.exec(text)?.[0].trim() ?? text;

  /** What kind of page it is, found by typing a number and looking who shows it. */
  async paper(drawing: boolean, text: boolean): Promise<Paper> {
    if (drawing) return "drawing";
    if (text) return "text";
    const before = await this.stage.look(), said = new Map(before.filter(numeric).map(t => [sign(t), says(t)]));
    const own = before.filter(t => numeric(t) && /^\D*0\D*$/.test(says(t)));
    // Its number may stand in a field that is empty now.
    const fields = own.length ? [] : ((await this.stage.texts()).texts ?? []).filter(t => /^(edit|document)$/.test(t.role) && t.text === "");
    if (!own.length && !(fields.length && before.filter(t => /button/.test(t.role) && /^[\d.,+−×÷=-]$/.test(t.name.trim())).length > 5)) return "none";
    await this.stage.send({ type: "type", text: INPUTS[0] });
    const now = await this.still(all => all.some(t => numeric(t) && /\b0[.,]6\b/.test(says(t)) && said.get(sign(t)) !== says(t)), 800);
    this.display = now.find(t => numeric(t) && /\b0[.,]6\b/.test(says(t)) && said.get(sign(t)) !== says(t)) ?? null;
    if (!this.display) return "none";
    this.comma = says(this.display).includes("0,6");
    await this.stage.send({ type: "keypress", keys: ["ESC"] });
    const clean = await this.still(all => !/0[.,]6/.test(this.out(all)), 600);
    this.start = this.out(clean);
    if (/0[.,]6/.test(this.start)) { this.display = null; return "none"; }
    this.say("display", { of: this.display.name.replace(/[\d.,]+/g, "‹n›"), id: this.display.id, start: this.start, comma: this.comma });
    return "number";
  }
  /** Pressed by the program's own interface: no way for the mouse, and nothing lies over it. */
  private press(t: Thing): Record<string, unknown> { return this.byHand > 2 ? { type: "click", x: t.at[0], y: t.at[1], space: "screen", verify: { name: t.name, role: t.role, ...(t.id ? { id: t.id } : {}) } } : byInterface(t); }
  private typed(text: string): Array<Record<string, unknown>> { return [{ type: "keypress", keys: ["ESC"] }, { type: "type", text }]; }
  private diff(was: Thing[], now: Thing[]) {
    const told: string[] = [], opened: string[] = [], old = new Map(was.map(t => [sign(t), t])), place = (t: Thing) => was.find(x => x.role === t.role && !now.some(y => sign(y) === sign(x)) && Math.abs(x.at[0] - t.at[0]) + Math.abs(x.at[1] - t.at[1]) < 6);
    const d = this.display ? this.at(now) : undefined;
    for (const t of now) {
      if (t === d) continue;
      const x = old.get(sign(t)) ?? place(t);
      if (!x) { if (/\p{L}{2}|\p{Script=Han}/u.test(t.name) && !this.stage.covers(t, t) && !/\d/.test(t.name)) opened.push(t.name); continue; }
      if (says(x) !== says(t) && !drifted(t.role, says(x), says(t))) told.push(`${says(x)} → ${says(t)}`);
    }
    return { told, opened };
  }
  /** One press with this put in before; what the display says then, and what else is new. */
  private async once(t: Thing, input: string, after: Array<Record<string, unknown>> = []): Promise<{ out: string; now: Thing[]; was: Thing[] }> {
    const stage = this.stage;
    if (!this.base.has(input)) { await stage.send(...this.typed(input)); this.base.set(input, await this.still()); }
    const was = this.base.get(input)!, old = this.out(was), seen = new Set(was.map(says));
    const news = (all: Thing[]) => this.out(all) !== old || all.length !== was.length || all.some(x => !seen.has(says(x)));
    if (t.via) { await stage.send(...this.typed(input)); const x = await stage.find(t.k); await stage.send(this.press(x), ...after); }
    else await stage.send(...this.typed(input), this.press(t), ...after);
    const now = await this.still(news);
    return { out: this.out(now), now, was };
  }
  /** Every state it turned is turned back, by the same control; else by the general way. */
  private async restore(t: Thing) {
    const stage = this.stage, begin = stage.begin ?? [], held = (x: Thing) => `${x.name}|${x.state ?? ""}`, want = new Map(begin.filter(x => !numeric(x)).map(x => [sign(x), held(x)]));
    for (let n = 0; n < 4; n++) {
      if (n || t.via) await stage.send({ type: "keypress", keys: ["ESC"] });
      const now = await this.still(), there = new Map(now.filter(x => !numeric(x)).map(x => [sign(x), held(x)]));
      if ([...want].every(([k, v]) => there.get(k) === v) && there.size === want.size) return;
      const x = now.find(y => stage.like(y, t));
      if (t.via || !x) break;
      await stage.send(this.press(x));
    }
    await stage.home();
    if (t.via) {
      const now = await stage.look(), lines = begin.filter(x => numeric(x) && x !== this.at(begin) && !now.some(y => says(y) === says(x))).map(says), back = stage.things.filter(x => x.via === t.via && lines.some(l => l.includes(x.name))).sort((a, b) => b.name.length - a.name.length)[0];
      if (back) { await stage.send(this.press(await stage.find(back.k))); await this.still(all => begin.every(b => !numeric(b) || b === this.at(begin) || all.some(y => says(y) === says(b))), 1500); await stage.home(); }
    }
    await stage.normal();
    this.base.clear();
  }

  async number(t: Thing): Promise<Hit> {
    const from = Date.now(), hit: Hit = { k: t.k, ms: 0, one: [], told: [], opened: [] };
    let dirty = !!t.via;
    this.windows ||= (await this.stage.windows()).length;
    try {
      for (const input of INPUTS) {
        const r = await this.once(t, input), d = this.diff(r.was, r.now);
        // A window of its own came: the number is behind it.
        if (!d.opened.length && !this.at(r.now)) d.opened.push(...r.now.filter(x => x.name && !/\d/.test(x.name) && !r.was.some(y => this.stage.same(x, y))).map(x => x.name).slice(0, 6));
        hit.one!.push({ in: input, out: this.bare(r.out) });
        if (d.opened.length) this.stage.adopt(t, r.now);
        if (d.told.length || d.opened.length) { hit.told.push(...d.told.filter(x => !hit.told.includes(x))); hit.opened.push(...d.opened.filter(x => !hit.opened.includes(x))); dirty = true; }
        // It turned something: whether that is all it does, the second number does not tell.
        if (d.opened.length || d.told.some(x => !/^[^a-z]*→[^a-z]*$/i.test(x)) && r.out === this.out(r.was)) { hit.one = []; break; }
      }
      if (hit.one!.length && !hit.opened.length && (await this.stage.windows()).length > this.windows) {
        // A window that came late: what is typed now would go into it.
        const before = this.base.get(INPUTS[0]) ?? [];
        await this.stage.rest(150); this.stage.last = null;
        const now = await this.stage.look().catch(() => [] as Thing[]), names = now.filter(x => /\p{L}{2}/u.test(x.name) && !/\d/.test(x.name) && !before.some(y => this.stage.same(x, y))).map(x => x.name);
        hit.opened.push(...names.slice(0, 6)); hit.one = []; dirty = true;
        this.stage.adopt(t, now);
      }
      if (hit.one!.length && !hit.opened.length && hit.one!.every(r => r.out === this.bare(this.out(this.base.get(r.in)!)))) {
        // It leaves the number as it is: it may wait for a second one, or end what was begun.
        await this.stage.send(...this.typed(PAIR.join("*")));
        const was = await this.still(), old = this.out(was);
        await this.stage.send(this.press(t));
        const total = this.out(await this.still(all => this.out(all) !== old));
        if (total !== old && Math.abs(shown(total, this.comma) - 21) < 1e-6) hit.total = this.bare(total);
        else {
          const plain = `${PAIR[0]}${PAIR[1]}`, r = await this.once(t, PAIR[0], [{ type: "type", text: PAIR[1] }, { type: "keypress", keys: ["ENTER"] }]);
          const n = shown(this.out(await this.still(all => { const v = shown(this.out(all), this.comma); return Number.isFinite(v) && v !== Number(PAIR[1]) && v !== Number(plain); }, 200)), this.comma);
          if (Number.isFinite(n) && n !== Number(plain) && n !== Number(PAIR[1]) && n !== Number(PAIR[0])) hit.two = this.bare(this.out(r.now));
          if (hit.two !== undefined && shown(hit.two, this.comma) !== n) hit.two = String(n);
        }
        hit.same = hit.one; hit.one = [];
        if (hit.two === undefined && hit.total === undefined && !hit.told.length) hit.none = true;
      }
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      this.byHand++;
      this.say("not pressed", { of: t.name, why: (error as Error).message });
      hit.why = (error as Error).message; hit.none = true; dirty = true;
      this.hits.set(t.k, hit);
    }
    if (!hit.why && !hit.none && this.byHand <= 2) this.stage.easy.add(t.k);
    if (dirty) await this.restore(t);
    hit.ms = Date.now() - from;
    this.hits.set(t.k, hit);
    return hit;
  }
  /**
   * A claim that says what the control needs: a second number, something kept before, a bracket, a number below zero. Then it gets that, once.
   * `with`: the other controls of the window by their claims.
   */
  async tell(t: Thing, claim: string, by: Map<string, Thing>): Promise<void> {
    const h = this.hits.get(t.k), c = claim.trim().toLowerCase().replace(/^=\s*/, "");
    if (!h || h.why || h.two !== undefined && /\by\b/.test(c) || h.chain) return;
    const run = async (...parts: Array<string | Thing>): Promise<string> => {
      const actions = parts.map(p => typeof p === "string" ? /^(ESC|ENTER)$/.test(p) ? { type: "keypress", keys: [p] } : { type: "type", text: p } : this.press(p));
      await this.stage.send({ type: "keypress", keys: ["ESC"] }, ...actions.slice(0, -1));
      const was = await this.still();
      await this.stage.send(actions.at(-1)!);
      return this.bare(this.out(await this.still(all => this.out(all) !== this.out(was))));
    };
    const saw = async (want: number, say: string, ...parts: Array<string | Thing>) => { const out = await run(...parts), n = shown(out, this.comma); h.chain = { yes: Math.abs(n - want) < 1e-6, saw: `${say} → ${out}`, steps: parts.map(p => typeof p === "string" ? /^(ESC|ENTER)$/.test(p) ? { key: p === "ESC" ? "Escape" : "Enter" } : { type: p } : { press: p.k }), out }; };
    const kept = by.get("keeps"), recall = by.get("recalls"), open = by.get("bracket ("), shut = by.get("bracket )");
    const from = Date.now();
    try {
      if (!/\by\b/.test(c) && !h.none && INPUTS.some(x => Number.isFinite(formula(c, Number(x)))) && agrees(claim, h.one ?? [], null, null, { start: this.bare(this.start), comma: this.comma }).yes !== true) {
        // It may want its number behind it, or a key that ends it: "√5 =".
        const want = formula(c, 5), near = (o: string) => Math.abs(shown(o, this.comma) - want) <= Math.max(1e-9, Math.abs(want) * 1e-5);
        if (Number.isFinite(want) && want !== 5) for (const parts of [[t, "5", "ENTER"], ["5", t, "ENTER"]] as Array<Array<string | Thing>>) { const out = await run(...parts); if (near(out)) { await saw(want, `${parts[0] === t ? `${t.name} 5` : `5 ${t.name}`} =`, ...parts); h.chain!.yes = near(h.chain!.out); break; } }
      }
      if (/\by\b/.test(c)) { const want = formula(c, 7, 3); if (Number.isFinite(want)) await saw(want, "7 and 3", PAIR[0], t, PAIR[1], "ENTER"); }
      else if (kept && recall && /^(keeps|recalls)$/.test(c)) await saw(5, "5, kept and recalled", "5", kept, "ESC", recall);
      else if (kept && recall && /^keeps\s*[+-]$/.test(c)) { const plus = c.endsWith("+"); await saw(plus ? 8 : 2, `5, then ${plus ? "+" : "−"} 3`, "5", kept, "ESC", "3", t, "ESC", recall); }
      else if (kept && recall && c === "forgets") { const out = await run("5", kept, "ESC", t).then(() => run("ESC", recall)).catch(() => ""), n = shown(out, this.comma); h.chain = { yes: !(n === 5), saw: `5, kept, forgotten, recalled → ${out || "cannot be pressed"}`, steps: [{ type: "5" }, { press: kept.k }, { press: t.k }], out }; }
      else if (open && shut && /^bracket [()]$/.test(c)) await saw(14, "2 × (3 + 4)", "2*", open, "3+4", shut, "ENTER");
      else if (h.none && Number.isFinite(formula(c, -5)) && formula(c, -5) !== -5) await saw(formula(c, -5), "−5", "0-5", "ENTER", t);
      // It showed nothing in the short time, and nothing it needs is known: one longer look, some answers come late.
      if ((h.none || h.two !== undefined && !/\by\b/.test(c)) && !h.chain && !h.tired && !/^(keeps|recalls|forgets|bracket)/.test(c)) { this.long = true; try { (await this.number(t)).tired = true; } finally { this.long = false; } }
    } catch (error) { if (error instanceof Halt || error instanceof Interrupted) throw error; h.why = (error as Error).message; }
    h.ms += Date.now() - from;
  }
  /** What was measured against what is claimed of it. */
  verdict(t: Thing, claim: string): Verdict {
    const h = this.hits.get(t.k);
    if (!h) return { yes: null, saw: "" };
    if (h.chain) return { yes: h.chain.yes, saw: h.chain.saw, ...(h.chain.yes ? {} : { why: h.chain.saw }), plan: { steps: h.chain.steps, check: { text: h.chain.out } } };
    if (h.why) return { yes: null, saw: "", why: h.why };
    const c = claim.trim().toLowerCase(), press = { press: t.k };
    // A field that takes what is pressed is no switch.
    const state = h.told.filter(x => !/^\W*→\W*$/.test(x) && !/^[^a-z]*→[^a-z]*$/i.test(x)), opens = h.opened;
    if (c === "opens" || c === "switch" || c === "zoom") {
      if (opens.length) return { yes: true, saw: `new: ${opens.slice(0, 4).join(", ")}`, plan: { steps: [press], check: { opens: opens[0] } } };
      if (state.some(x => !/\d/.test(x)) || state.length && !h.one?.some(r => r.out !== r.in)) return { yes: true, saw: state.slice(0, 2).join("; "), plan: { steps: [press], check: { changes: t.k } } };
    }
    if (h.one?.length || h.two !== undefined || h.total !== undefined) {
      const a = agrees(claim, h.one ?? [], h.two ?? null, h.total ?? null, { start: this.bare(this.start), comma: this.comma }), told = h.one?.find(r => r.out !== r.in && Number.isFinite(shown(r.out, this.comma)));
      const plan: Verdict["plan"] | undefined = h.two !== undefined ? { steps: [{ type: PAIR[0] }, press, { type: PAIR[1] }, { key: "Enter" }], check: { text: h.two } } : h.total !== undefined ? { steps: [{ type: PAIR.join("*") }, press], check: { text: h.total } } : told ? { steps: [{ type: told.in }, press], check: { text: told.out } } : undefined;
      return { yes: a.yes, saw: a.saw, ...(a.wrong ? { why: `${a.saw}; it should be ${a.wrong}` } : {}), ...(plan ? { plan } : {}) };
    }
    // It left the number as it was, twice: for an operation that changes it, that is a result, too.
    if (h.none && h.tired && h.same?.length) { const a = agrees(claim, h.same, null, null, { start: this.bare(this.start), comma: this.comma }); if (a.yes === false) return { yes: false, saw: a.saw, why: `${a.saw}; it should be ${a.wrong}`, plan: { steps: [{ type: h.same[0].in }, press], check: { text: a.wrong! } } }; }
    return { yes: null, saw: h.none ? "" : [...state, ...opens].slice(0, 2).join("; ") };
  }
}
/**
 * What stands in PKM's own empty page before anything is tried there, each line for a reason: on an empty page nothing can be seen to change. Long without a
 * break (wrapping), a word seven times in both cases (find, replace), tabs and blanks at the start, an empty line, numbers, an address, two scripts, marks that
 * some editors show in another way, and more lines than a window has.
 */
export const SAMPLE = [
  `Wide line without a break: ${"the quick brown fox jumps over the lazy dog, ".repeat(8)}end.`,
  "Maple is here once, and maple twice.", "\tOne tab before it, then MAPLE.", "    Four blanks before it: Maple, maple.", "", "Numbers: 12, 345 and 6.78", "An address: https://example.com/page",
  "\u4e2d\u6587\u548c English \u5728\u4e00\u8d77\u3002", "# Heading", "**bold** and *italic* and `code`", "- first", "- second", "1. one", "2. two", "[link](https://example.com)", "| a | b |", "| 1 | 2 |",
  ...Array.from({ length: 12 }, (_, i) => `Line ${i + 18} of the sample${i === 4 ? ", maple" : i === 9 ? ", Maple" : ""}.`),
].join("\n");
interface Rows { lines: number; high: number | null; right: number; ink: number }
export interface Told { k: string; ms: number; told: string[]; opened: string[]; text?: string; rows?: string; undid?: boolean; none?: true; why?: string }

/** The quick round in a text: every control pressed with all of the sample chosen; what changed is read from the text, from the window and from how the lines look. */
export class Text {
  readonly marks = new Map<string, Told>();
  private place: number[] = [];
  private want = "";
  constructor(private readonly stage: Stage, private readonly say: (what: string, more?: Record<string, unknown>) => void) {}
  private async doc() { const r = await this.stage.texts(), t = r.texts?.filter(t => !t.fixed && (t.role === "document" || t.role === "edit" && t.rect[3] > 60)).sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0]; if (t) this.place = t.rect; return t ? (t.text ?? "").replace(/\r\n?/g, "\n") : null; }
  private rows = () => this.stage.ask<Rows>("rows", { at: this.place });
  private key = (...keys: string[]) => ({ type: "keypress", keys });
  /** The sample into the page; true when it stands there. */
  async fill(): Promise<boolean> {
    const { stage } = this;
    if (await this.doc() === null) return false;
    const [x, y, w, h] = this.place;
    if (w) await stage.send({ type: "click", x: Math.round(x + w / 2), y: Math.round(y + h / 2), space: "screen" });
    await stage.send(this.key("CTRL", "A"), { type: "type", text: SAMPLE });
    await stage.rest(120);
    this.want = await this.doc() ?? "";
    this.say("sample text", { letters: this.want.length, whole: this.want.replace(/\s+/g, "") === SAMPLE.replace(/\s+/g, "") });
    return this.want.length > SAMPLE.length * .8;
  }
  /** As before the trial: the text by Ctrl+Z, else put in anew; settings by the same control or the one beside it. */
  private async back(t: Thing, was: Thing[], look: Rows) {
    const { stage } = this, says = (x: Thing) => [x.name, x.state].filter(Boolean).join("|"), rest = (l: Thing[]) => l.filter(x => !/\d/.test(x.name) || /%/.test(x.name)).map(says).sort().join("\n"), want = rest(was);
    await stage.home();
    for (let n = 0; n < 6 && await this.doc() !== this.want; n++) { await stage.send(this.key("CTRL", "Z")); await stage.rest(60); }
    if (await this.doc() !== this.want) await this.fill();
    const same = async () => { stage.last = null; const r = await this.rows(); return rest(await stage.look()) === want && r.lines === look.lines && r.high === look.high && Math.abs(r.ink - look.ink) <= look.ink * .03; };
    const beside = stage.things.filter(o => o !== t && o.via === t.via && o.role === t.role && mayPress(o.name)).sort((a, b) => Math.hypot(a.at[0] - t.at[0], a.at[1] - t.at[1]) - Math.hypot(b.at[0] - t.at[0], b.at[1] - t.at[1])).slice(0, 2);
    for (const o of [t, ...beside.flatMap(b => [b, b])]) {
      if (await same()) return;
      try { await stage.click(o.via ? await stage.find(o.k) : o); await stage.rest(60); await stage.home(); } catch (e) { if (e instanceof Halt || e instanceof Interrupted) throw e; }
      for (let n = 0; n < 3 && await this.doc() !== this.want; n++) { await stage.send(this.key("CTRL", "Z")); await stage.rest(60); }
    }
    if (!(await same())) this.say("not as before", { of: t.name });
  }
  async alone(t: Thing) {
    const { stage } = this, from = Date.now(), m: Told = { k: t.k, ms: 0, told: [], opened: [] };
    this.marks.set(t.k, m);
    try {
      await stage.home();
      await stage.send(this.key("CTRL", "A"));
      await stage.rest(40); stage.last = null;
      const was = await stage.look(), look = await this.rows(), old = new Map(was.map(x => [sign(x), says(x)]));
      await stage.click(t.via ? await stage.find(t.k) : t);
      const news = (now: Thing[]) => now.filter(x => old.get(sign(x)) !== says(x) && !(t.via && stage.things.some(b => b.via === t.via && stage.same(b, x))));
      // More lines than the window has: their number may stay, and what is written there is another part.
      const other = (r: Rows) => Math.abs(r.ink - look.ink) > look.ink * .03;
      let now: Thing[] = [], text: string | null = null, rows = look;
      for (const end = Date.now() + 350; ;) { stage.last = null; [now, text, rows] = [await stage.look(), await this.doc(), await this.rows()]; if (stage.up(now, t) && Date.now() < end) { await stage.rest(25); continue; } if (Date.now() > end || text !== this.want || rows.lines !== look.lines || rows.high !== look.high || other(rows) || news(now).some(x => !stage.covers(x, t))) break; await stage.rest(25); }
      const came = t.state === undefined ? news(now).filter(x => old.get(sign(x)) === undefined && /button|menu item|list item|check box|radio/.test(x.role) && !stage.covers(x, t) && !stage.opens1(x, t)) : [];
      if (came.length) stage.adopt(t, now);
      // A menu that stays open lies over the text: closed, before anything is measured.
      if (stage.up(now, t)) await stage.home();
      await stage.rest(40); stage.last = null; [now, text, rows] = [await stage.look(), await this.doc(), await this.rows()];
      for (const x of news(now)) { const o = old.get(sign(x)); if (stage.covers(x, t) || stage.opens1(x, t)) continue; if (o === undefined) { if (!(x.role === "text" && /\d/.test(x.name))) m.opened.push(x.name || x.role); } else if (sign(x) === sign(t) || !drifted(x.role, o, says(x))) m.told.push(`${o} → ${says(x)}`); }
      if (!m.opened.length) m.opened.push(...came.map(x => x.name).filter(Boolean).slice(0, 6));
      if (text !== null && text !== this.want) m.text = text.length < this.want.length * .5 ? `${this.want.length} letters became ${text.length}` : `${text.length - this.want.length} letters more`;
      if (text === this.want && (rows.lines !== look.lines || rows.high !== look.high || Math.abs(rows.right - look.right) > 12 || other(rows))) m.rows = rows.lines === look.lines && rows.high === look.high ? "the lines run in another way" : `${look.lines} lines ${look.high} px high became ${rows.lines}, ${rows.high} px high`;
      if (!m.text && !m.rows && !m.told.length && !m.opened.length) m.none = true;
      await this.back(t, was, look);
      // The same lines in another shade: opening the menu alone may do that to what is selected.
      if (m.rows === "the lines run in another way" && Math.abs(rows.right - look.right) <= 12 && t.via) {
        await stage.send(this.key("CTRL", "A")); await stage.find(t.k); await stage.home(); await stage.rest(60); stage.last = null;
        const bare = await this.rows();
        if (Math.abs(bare.ink - rows.ink) <= look.ink * .03 || Math.abs(bare.ink - look.ink) > look.ink * .03) { delete m.rows; if (!m.text && !m.told.length && !m.opened.length) m.none = true; }
      }
    } catch (error) {
      if (error instanceof Halt || error instanceof Interrupted) throw error;
      m.none = true; m.why = (error as Error).message;
      await stage.home();
    }
    m.ms = Date.now() - from;
  }
  /** Taking back needs something to take back. */
  async tell(t: Thing, claim: string) {
    const c = claim.trim().toLowerCase(), m = this.marks.get(t.k), { stage } = this;
    if (!m || m.undid !== undefined || !/^(undoes|redoes)$/.test(c)) return;
    await stage.home();
    await stage.send(this.key("CTRL", "END"), { type: "type", text: " maple" });
    await stage.rest(80);
    const more = await this.doc();
    if (c === "redoes") { await stage.send(this.key("CTRL", "Z")); await stage.rest(60); }
    await stage.click(t.via ? await stage.find(t.k) : t); await stage.rest(80);
    const now = await this.doc();
    m.undid = c === "undoes" ? more !== this.want && now === this.want : now === more && more !== this.want; m.text = m.undid ? "what was typed last is gone" : "what was typed last is still there";
    await stage.home();
    if (await this.doc() !== this.want) await this.fill();
  }
  verdict(t: Thing, claim: string): Verdict {
    const m = this.marks.get(t.k), c = claim.trim().toLowerCase(), press = { press: t.k }, type = { type: "Maple maple" }, all = { key: "Ctrl+A" };
    if (!m) return { yes: null, saw: "" };
    if (m.why) return { yes: null, saw: "", why: m.why };
    if (m.undid !== undefined) return { yes: m.undid, saw: m.text!, ...(m.undid ? {} : { why: m.text }), plan: { steps: [type, press], check: { gone: true } } };
    const status = m.told[0] && this.stage.things.find(x => x.name === m.told[0].split(" → ")[0].split(" · ")[0])?.k;
    if (c === "text" && m.text) return { yes: true, saw: m.text, plan: { steps: [type, all, press], check: /became/.test(m.text) ? { gone: true } : { changes: t.k } } };
    if ((c === "look" || c === "zoom" || c === "switch" || c === "status") && (m.rows || m.told.length)) return { yes: true, saw: [m.rows, ...m.told].filter(Boolean).slice(0, 2).join("; "), plan: { steps: [press], check: { changes: status ?? t.k } } };
    if ((c === "opens" || c === "status" || c === "look") && m.opened.length) return { yes: true, saw: `new: ${m.opened.slice(0, 4).join(", ")}`, plan: { steps: [press], check: { opens: m.opened[0] } } };
    return { yes: null, saw: [m.text, m.rows, ...m.told, ...m.opened].filter(Boolean).slice(0, 2).join("; ") };
  }
  /** The page empty again, as PKM found it. */
  async clean() { await this.stage.home(); await this.stage.send(this.key("CTRL", "A"), this.key("DELETE")); await this.stage.rest(60); }
}
/** Pressed in the quick round: harmless by its name, and no list or panel, which has its own turn. */
export const quick = (t: Thing) => /^(button|split button|menu item|list item|check box|radio button|tab item|app bar)$/.test(t.role) && mayPress(t.name) && !t.opens && t.state !== "collapsed" && !/^(system|系统)$/i.test(t.name) && !/dismiss/i.test(t.id ?? "");
export const whole = (n: Named) => Object.keys(n.of);
