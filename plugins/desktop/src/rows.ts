/**
 * Runs a table job: the steps of each row in the page, in order, without a model. Before each step PKM looks, after it it
 * compares. The first thing that is not as the steps say stops the row before the next action, and the user decides. What
 * submits is pressed at most once for a row: that it is about to be pressed is written down first, and when nobody can tell
 * what came of it the row is "to check", for ever.
 */
import { Gone, type DesktopTask, type Sent, type StepRecord } from "./desktop.js";
import { changes, extOf, linesFit, numbered, sizeOf, small, type Saved } from "./files.js";
import { clean } from "./request.js";
import { forRow, holds, isElement, locate, nameOf, review, same, took, labelled, textAfter, valueOf, within, type Element, type Miss, type Page, type Shown, type Step, type Values } from "./routine.js";
import { evidence, valuesOf } from "./proof.js";
import { Verify } from "./verify.js";
import { columnsIn, find, hasHole, hole, signsOf, withParts } from "./signs.js";
import { fill, words, type Lang } from "./text.js";
import { Screen } from "./screen.js";
import { mayBe } from "./saving.js";
import { stopped, type Did, type Got, type Mark, type Stop, type Web, type WebAction } from "./web.js";

/** How long something may take to appear, unless the step says otherwise: a menu is there at once, a page takes longer. */
const WAIT_S = 10, AFTER_SUBMIT_S = 45;

/** The row stops here. `sent`: its submit was pressed, or may have been. */
export class Different extends Error {
  constructor(why: string, readonly sent = false, readonly refused = false, /** A value that is there, and another one was expected. */ readonly value?: Odd, /** The page did not answer: nobody can look there now, a model neither. */ readonly unread = false, /** A download broke off: nothing changed, so the row is begun once more. */ readonly broke = false) { super(why); }
}
/** `at`: the words beside it, or its element. */
export interface Odd { what: string; is: string; wanted: string; ref?: string }
/** The task is over. */
export class Over extends Error {}

export async function runRows(task: DesktopTask, web: Web, lang: Lang): Promise<void> {
  const w = words(lang).web;
  try {
    await task.way("browser");
    if (task.watch && task.showPage) await task.watch.place();
    let rows = 0;
    const steps = task.record.job!.steps!, first = steps[0].do === "open" && !hasHole(steps[0].url) ? steps[0].url! : null, verify = steps.some(s => s.do === "submit") ? new Verify(task, web, lang, first) : null;
    // Once: read again later, it would have the first rows in it, and nothing would be new in the end.
    let begun = false;
    while (!task.final && task.nextItem()) {
      if (!begun) { begun = true; await verify?.begin(); }
      const row = task.current!, begins = task.record.job!.steps![0].do === "open";
      let work = new Row(task, web, lang, row.values!), broke = 0;
      for (;;) {
        try {
          work.watch = task.watch;
          task.theirHand = false;
          await work.run(task.record.job!.steps!);
          // Every step went through; whether the row was taken over is seen on the page only.
          if (work.pressed && !work.answer) throw new Different(w.unseen, true);
          if (work.got) row.got = work.got;
          if (task.watch && !rows++) task.watch.first = false;
          if (!(await task.itemEnds(work.doubt ? "check" : "done", work.doubt || work.answer))) return;
          break;
        } catch (error) {
          if (task.final || error instanceof Over) return;
          if (error instanceof Theirs) { if (!(await task.itemEnds("done", w.byUser))) return; break; }
          // Nothing changed by it: once more from the beginning, twice at most.
          if (error instanceof Different && error.broke) { if (broke++ < 2) { work = new Row(task, web, lang, row.values!); continue; } if (!(await task.itemEnds("failed", error.message))) return; break; }
          const e = error as Error, sent = row.sending || e instanceof Different && e.sent, why = clean(e.message, 300);
          // The user's own no is an answer already.
          if (e instanceof Different && e.refused) { if (!(await task.itemEnds("failed", why))) return; break; }
          if (sent) {
            const last = !task.record.job!.items.some(i => i.state === "open");
            const go = last ? 0 : await task.askRow(fill(w.unknown, { row: row.name }), why, [w.next, w.stopJob]);
            if (go === null || !(await task.itemEnds("check", why))) return;
            if (go === 1) { await task.end("stopped", "you stopped it"); return; }
            break;
          }
          const say = await asks(task, web, w, why, e instanceof Different ? e.value : undefined, begins);
          if (say === "over") return;
          if (say === "next") break;
          // From the beginning of the row, with what the user said is right.
          const right = say === "right" ? [...work.right, (e as Different).value!] : work.right;
          work = new Row(task, web, lang, row.values!);
          work.right = right;
        }
      }
    }
  } catch (error) {
    if (!task.final) await task.end("failed", (error as Error).message.slice(0, 500));
  }
}

/** Answered in the job, not on the card: look at the row anew. */
const AGAIN = -2;

/**
 * A row that is different: the place is shown in the page, and the user decides. When they do not answer, the other rows go on
 * and this one comes again at the end (`later`). `right`: this value is right; `again`; `next`: the row is over; `over`: the job is.
 */
export async function asks(task: DesktopTask, web: Web | null, w: ReturnType<typeof words>["web"], why: string, odd: Odd | undefined, later: boolean): Promise<"right" | "again" | "next" | "over"> {
  const row = task.current!, all = [odd ? fill(w.isRight, { is: odd.is }) : w.again, w.look, w.skip, w.stopJob], fitting = task.ofJob?.vouched === false ? all.filter(c => c !== w.skip) : all;
  task.differs(odd ?? null, why);
  await web?.problem(odd ? odd.ref ? { ref: odd.ref } : { text: odd.what } : null, odd ? [`${odd.what}: ${odd.is}`, fill(w.wanted, { wanted: odd.wanted })] : [why]);
  const said = task.answeredEarly() ?? await task.askRow(fill(w.differs, { row: row.name }), why, fitting, task.ofJob || later && task.othersLeft ? task.timing.laterMs ?? 60_000 : undefined), say = said !== null && said >= 0 && !task.jobSaid ? all.indexOf(fitting[said]) : said;
  await web?.point(null);
  if (say === null) return "over";
  task.answers(odd && say === 0 ? { choice: "right", is: odd.is } : say === 2 ? { choice: "leave", is: odd?.is ?? "" } : null);
  if (say === AGAIN) return "again";
  // The job asks on, for days when it has to be; here the row makes room.
  if (say === -1 && task.ofJob) return await task.itemEnds("failed", why) ? "next" : "over";
  if (say === -1) return task.postpone(fill(w.nobody, { why })) ? "next" : "over";
  if (say === 0) return odd ? "right" : "again";
  if (say === 3) { await task.end("stopped", "you stopped it"); return "over"; }
  if (say === 1) {
    // As long as they need; what they did there is asked before anything is done again.
    if (!(await task.looksThemselves(fill(w.looks, { row: row.name })))) return "over";
    const did = await theirs(task, web, w);
    return did === "yes" ? await task.itemEnds("done", w.byUser) ? "next" : "over" : did === "over" ? "over" : "again";
  }
  return await task.itemEnds("failed", why) ? "next" : "over";
}

/** The user had the tab in this row: only they know whether the row is done now. */
export async function theirs(task: DesktopTask, web: Web | null, w: ReturnType<typeof words>["web"]): Promise<"yes" | "no" | "over"> {
  const seen = web?.pressed ? fill(w.yoursSeen, { label: clean(web.pressed.label, 60) }) : undefined;
  task.theirHand = false;
  if (web) web.pressed = null;
  const say = await task.askRow(fill(w.yours, { row: task.current!.name }), seen, [w.yoursYes, w.yoursNo]);
  return say === null ? "over" : say === 0 ? "yes" : "no";
}
/** The user did this row themselves. */
export class Theirs extends Error {}

/** The steps a model chose, in the job's tab. What came of them, for the model. */
export async function runSteps(task: DesktopTask, web: Web, lang: Lang, steps: Step[]): Promise<{ ok: boolean; text: string; row?: Row }> {
  await task.way("browser");
  const row = new Row(task, web, lang, task.current ? valuesOf(task.current) : {});
  try {
    if (!web.tab && steps[0]?.do !== "open") await web.open(web.plan.url);
    await row.run(steps);
    return { ok: true, text: "completed", row };
  } catch (error) {
    if (task.final || error instanceof Over) return { ok: false, text: "the task ended" };
    const e = error as Different;
    return { ok: false, row, text: `${e.message}. Done: ${row.done} of ${steps.length} steps. ${e.sent ? "It MAY HAVE BEEN SENT: never do it again; look whether it happened, and if you cannot tell, call done with status check" : e.refused ? "The user decided: do not do it and do not ask for it again" : "The step that failed was not done; look at the page and go on from there"}` };
  }
}

/** A step in the user's words. `values`: of a table also what is entered; it is their own, on their own screen. */
export function stepWords(s: Step, lang: Lang, values = !!s.signs): string {
  if (s.say) return s.say;
  const w = words(lang).web, d = w.done, text = fill(d[s.do === "check" && s.on === false ? "uncheck" : s.do], { name: s.name ?? "", what: s.target ?? s.app ?? s.url ?? s.text ?? (s.after ? `${s.after}: ${s.value}` : s.name) ?? "", option: s.option ?? "", file: s.file?.split(/[\\/]/).pop() ?? "", key: s.keys?.[0] ?? "" });
  return `${s.in && !s.signs ? fill(d.at, { step: text, in: s.in }) : text}${values && s.do === "fill" && s.with ? `${w.colon}${clean(s.with, 80)}` : ""}`;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** How long it is waited for what the first row had, before it counts as different. */
const SETTLE_S = 8;
/** A page that waits for its server says nothing until it answers: so long its silence is waited for beside a file that is on its way. */
const CLICKED_MS = 10_000, SILENT_MS = 3000;
/** So long a click is tried again that provably did nothing because the page drew itself anew under it; for any other reason twice. */
const AGAIN_MS = 10_000, MOVED = /not in the page|moved away|hold still/;
/** After so long the list says what is waited for. A value that is another one and stays so is told at once. */
const SAY_MS = 3000, HOLDS_MS = 1500;
/** Nothing changes any more: what is not there now does not come. */
const STILL_MS = 2500;
/** What an element is called, for the user and in the list. */
const called = (e: Element) => clean(nameOf(e), 120);

/** `step`: waits until the user clicks "Next step". */
export interface Pace { ms: number; step?: () => Promise<void> }

/** The steps of one row, one after the other. `learning`: they come from a model, and what each did is kept for the other rows. */
export class Row {
  /** Programs' windows, when the step is there; else the page. */
  private onScreen = false;
  private record: StepRecord | undefined;
  private readonly screen: Screen;
  private async inWeb<T extends { status: string }>(call: (web: Web) => Promise<T | Stop>): Promise<T | null> {
    const r = await this.by(() => call(this.web!));
    if (this.task.final) throw new Over();
    return r;
  }
  private get hand(): Pick<Web, "see" | "do" | "upload" | "wait"> { return this.onScreen || !this.web ? this.screen : this.web; }
  private async by<T extends { status: string }>(call: (hand: Pick<Web, "see" | "do" | "upload" | "wait">) => Promise<T | Stop>): Promise<T | null> {
    if (!this.onScreen && this.web) {
      const r = await this.task.inPage(web => call(web));
      // They clicked or typed in the job's tab: before anything goes on, what it was. Of a model's own steps outside a job too little is known.
      if (r === null && this.task.theirHand && this.task.record.job?.items.some(i => i.values) && !this.task.final && this.task.state === "running") {
        const did = await theirs(this.task, this.web, this.w);
        if (did === "over") throw new Over();
        if (did === "yes") throw new Theirs();
      }
      return r;
    }
    if (!(await this.task.myTurn())) return null;
    const r = await call(this.screen);
    return r.status === "user" ? null : r as T;
  }
  /** What is there now, where the last step was. */
  now() { return this.by(h => h.see()); }

  /** How long what comes next is shown before it is done, and whether the user says when. */
  watch: { pace: Pace } | null = null;
  private get pace(): Pace { return this.watch?.pace ?? { ms: 0 }; }
  private async shows(ref: string, kind: Mark) {
    const { step, ms } = this.pace;
    if (!this.onScreen && this.web) await this.web.point(ref, kind, ms);
    if (step) await step();
  }
  /** As it is done, at its place: a click may bring another page, and then there is no place any more. */
  private async did(kind: Mark, text = "") { if (!this.onScreen) await this.web?.did(kind, text); }
  /** Shown first; and then it may be another element already (a page that draws itself anew). */
  private async shown(s: Step, e: Element, kind: Mark): Promise<string> {
    await this.shows(e.ref, kind);
    if (this.onScreen || !this.pace.ms && !this.pace.step) return e.ref;
    this.fresh = null;
    const now = this.look(await this.page(), s);
    return isElement(now) ? now.ref : e.ref;
  }

  private readonly values: Values;
  /** What was done, for any row. */
  kept: Step[] = [];
  /** What was put into fields in this row, for the review. */
  private entered: Shown[] = [];
  /** Values the user said are right in this row, although others were expected. */
  right: Odd[] = [];
  private readonly isRight = (is: string, wanted: string, ...names: Array<string | undefined>) => this.right.some(r => same(r.is, is) && same(r.wanted, wanted)) || !!this.task.current?.right?.some(r => same(r.is, is) && names.some(n => n && same(r.what, n)));
  /** What it waits for, in words with what is there now. */
  private wants: (() => string) | null = null;
  /** Since when and how often an action is tried again that provably did nothing. */
  private tries = { since: 0, n: 0 };
  private again(error: string | undefined, tries: { since: number; n: number }) {
    tries.since ||= Date.now();
    return tries.n++ < 2 || MOVED.test(error ?? "") && Date.now() - tries.since < AGAIN_MS;
  }
  /** The element of the step. */
  private hit: Element | null = null;
  /** The page's text when the submit was pressed: what it says afterwards must be new. */
  before: string | null = null;
  /** What it said when the user was asked. */
  private asked = "";
  /** The submit of this row was pressed. */
  pressed = false;
  /** One was tried, whatever came of it. */
  tried = false;
  /** What the model wanted in this row and did not get done, in words: the user sees it before a submit. */
  lost: Array<{ say: string; name?: string; value?: string }> = [];
  /** The page was loaded for this row; and what it said when the row began. */
  loaded = false;
  start: string | null = null;
  /** The row's file was asked for and it is known what came: the row is over. `doubt`: what speaks against it. */
  over = false;
  doubt = "";
  /** The number or code the page gave this row. */
  got = "";
  /** Its submit was pressed, and nobody saw yet whether it worked. */
  get sent() { return this.before !== null; }
  private readonly w;
  /** The page as it was after the last step, when nothing happened since. */
  private fresh: Page | null = null;
  done = 0;
  /** The line in which the page says that the submit worked: often with a number of its own. */
  answer = "";
  constructor(private readonly task: DesktopTask, private readonly web: Web | null, private readonly lang: Lang, values: Values = {}, private readonly learning = false) {
    this.values = withParts(values); this.w = words(lang).web; this.screen = new Screen(task, () => this.record); }

  /** `done`: how many of these steps are done when it stops. */
  async run(steps: Step[]) {
    this.done = 0;
    for (const [i, template] of steps.entries()) {
      const step = forRow(template, this.values), there = step.at === "screen";
      if (there !== this.onScreen) this.fresh = null;
      this.onScreen = there;
      await this.task.way(there || !this.web ? "screen" : "browser");
      if (step.id && !step.name) { const e = (this.fresh ?? await this.page()).elements.find(e => e.ref === step.id); if (e) step.name = called(e) || e.role; }
      const next = steps[i + 1] && forRow(steps[i + 1], this.values);
      this.task.record.next = next ? this.said(next) : undefined;
      if (step.maybe && !(await this.needed(step, steps.slice(i + 1).map(s => forRow(s, this.values)).find(s => !s.maybe && (s.signs || s.name))))) { this.done++; continue; }
      [this.hit, this.tries] = [null, { since: 0, n: 0 }];
      const record = this.record = this.task.begins(this.said(step), step.do, !there && !!this.web);
      if (step.node) record.node = step.node;
      if (this.task.record.job?.learn) record.who = this.learning ? "model" : "rule";
      try {
        await this.step(step, record, template);
        if (this.learning) this.keep(template);
        this.task.stepEnds(record);
        this.done++;
      } catch (error) {
        if (!this.task.final) this.task.stepEnds(record, (error as Error).message);
        throw error;
      }
    }
    this.task.record.next = undefined;
  }

  /** A step that was needed once: whether its element is there now, or the one of the step after it. */
  private async needed(s: Step, next: Step | undefined): Promise<boolean> {
    const r = await this.until(3, p => isElement(this.look(p, s)) ? "it" : next && isElement(this.look(p, next)) ? "next" : null);
    return r?.found === "it";
  }

  private keep(t: Step) {
    const { id: _, fixed: _f, shows: _s, found: _e, ...step } = t, e = this.hit;
    if (step.do === "submit" || step.do === "download") return;
    for (const k of ["text", "after", "value", "in", "name", "app", "target", "accept"] as const) if (step[k] && !t.fixed) step[k] = hole(step[k]!, this.values);
    this.kept.push(e ? { ...step, name: clean(step.name ?? hole(called(e), this.values), 200) || e.role, signs: [signsOf(e, this.values)] } : step);
  }

  /** What stands in the table, too: only the model knows whether it is meant for this row or for all. Nothing is done before it says so. */
  private asColumn(t: Step, text: string | undefined, whole = false) {
    if (!this.learning || !text || t.fixed || hasHole(text)) return;
    const columns = columnsIn(text, this.values).filter(c => !whole || same(this.values[c], text));
    if (columns.length) throw new Different(`“${clean(text, 80)}” is also in the table: write ${columns.map(c => `{${c}}`).join(" or ")} in its place if it is this row's value, or add fixed: true if it is the same for every row`);
  }

  said(s: Step): string { return stepWords(s, this.lang, !!s.signs || this.learning); }

  /** What Real Browser answers when it is PKM's turn; what came in between is waited for, and then the page is another. */
  private async page(): Promise<Page> {
    for (const run = this.run_; ; ) {
      const p = await this.by(web => web.see());
      // Nobody waits for this look any more.
      if (run !== this.run_) throw new Error("given up");
      if (this.task.final) throw new Over();
      if (p) return p;
      this.fresh = null;
      await sleep(0);
    }
  }

  private run_ = 0;
  /** Looks until `so` gives something; null after `seconds`. The time in which the user has the tab does not count. */
  private async until<T>(seconds: number, so: (page: Page) => T | null, still = Infinity): Promise<{ page: Page; found: T } | null> {
    let left = seconds * 1000, quiet = 0, unread = false;
    const began = Date.now(), worked = this.task.workedMs;
    // The looks take time, too, and one may never answer: after twice the time it is over in any case.
    const rest = () => 2 * seconds * 1000 - (this.task.workedMs - worked);
    /** Null: it did not answer, or not yet. */
    const asks = async <R>(call: () => Promise<R>): Promise<R | null> => {
      const run = ++this.run_;
      let over = false;
      const late = (async () => { while (!over && rest() > 0 && !this.task.final) await sleep(Math.min(500, rest())); return null; })();
      try { const r = await Promise.race([call(), late]); unread = r === null; return r; } catch (error) {
        if (this.task.final) throw new Over();
        if (error instanceof Over || error instanceof Theirs || error instanceof Different || error instanceof Gone) throw error;
        unread = true;
        await sleep(Math.min(300, Math.max(0, rest())));
        return null;
      } finally { over = true; if (rest() <= 0 && this.run_ === run) this.run_++; }
    };
    try {
    for (let page = this.fresh ?? await asks(() => this.page()); ; page = await asks(() => this.page())) {
      if (this.task.final) throw new Over();
      if (page) {
        this.fresh = page;
        const found = so(page);
        if (found !== null) return { page, found };
      }
      if (rest() <= 0 && unread) throw new Different(fill(this.w.unread, { n: Math.round(2 * seconds) }), this.sent, false, undefined, true);
      if (left <= 0 && page || rest() <= 0 || quiet >= still) return null;
      const from = Date.now(), r = await asks(() => this.by(web => web.wait(Math.min(1000, Math.max(50, left)))));
      if (this.task.final) throw new Over();
      if (r) { left -= Date.now() - from; quiet = r.changed === false ? quiet + Date.now() - from : 0; }
      if (this.wants && Date.now() - began >= SAY_MS) this.task.waitsFor(this.wants());
    }
    } finally { this.task.waitsFor(null); }
  }

  /** The element of a step in this page: by the model's id, by the signs it was recorded with, or by its name. */
  private look(p: Page, s: Step): Element | Miss {
    if (s.id) { const e = p.elements.find(e => e.ref === s.id); if (e || !s.found) return e ?? { why: "none" }; }
    if (s.found) return find(p.elements, signsOf(s.found, {}), {}, s.do as "click");
    if (!s.signs) return locate(p.elements, { name: s.name!, role: s.role, in: s.in }, s.do);
    let miss: Miss = { why: "none" };
    for (const signs of s.signs) { const e = find(p.elements, signs, this.values, s.do as "click"); if (isElement(e)) return e; if (miss.why === "none") miss = e; }
    return miss;
  }

  private async element(s: Step): Promise<{ page: Page; found: Element }> {
    let miss: Miss = { why: "none" };
    const r = await this.until(s.id ? 1 : s.seconds ?? WAIT_S, p => { const e = this.look(p, s); if (isElement(e)) return e; miss = e; return null; }, this.learning || s.signs ? STILL_MS : undefined);
    if (r) { this.hit = r.found; if (s.id) s.found ??= r.found; return r; }
    throw new Different(fill(this.w[miss.why], { name: s.in && !s.signs ? `${s.name} (${s.in})` : s.name ?? s.id!, n: miss.n ?? 0 }));
  }

  /** One action. It is sent once: whatever is unsure afterwards stops the row. */
  private async act(action: WebAction, t?: Step): Promise<boolean> {
    const r = await this.by(web => web.do([action]));
    this.fresh = null;
    if (this.task.final) throw new Over();
    if (!r) return false;
    if (r.status === "site") throw new Different(fill(this.w.site, { site: r.site ?? "?" }));
    // A step that sends something has to say so: then the user sees it first.
    if (r.status === "review") throw new Different(fill(this.w.sends, { name: clean(r.label, 80) }));
    // The page asks something in a window of its own; it was told no. The model decides whether that is part of the way.
    if (r.kind === "page-dialog") throw new Different(this.learning ? `the page asks: “${clean(r.text, 300)}” and was answered no, nothing was done. If yes is right, do the click again with accept: "${clean(r.text, 300)}"` : fill(this.w.asks, { text: clean(r.text, 200) }));
    if (r.kind === "file-dialog") throw new Different(this.learning ? `this click opens a file dialog; none was opened. Use upload with id ${r.ref} and the file` : fill(this.w.none, { name: t?.name ?? "" }));
    if (r.status !== "ok") {
      const e = new Different(clean(r.results?.[0]?.error ?? r.status, 200));
      // A page that draws itself anew: what was looked at a moment ago is another element now. Nothing was done.
      if ("ref" in action && r.results?.[0]?.sent === "no" && this.again(r.results[0].error, this.tries)) return false;
      throw e;
    }
    this.tries = { since: 0, n: 0 };
    return true;
  }

  private async step(s: Step, record: StepRecord, t: Step = s): Promise<void> {
    switch (s.do) {
      case "open": {
        if (!(await this.task.myTurn())) throw new Over();
        // The same page again: in the tab the job has.
        const fresh = !this.web!.tab, r = await this.web!.open(s.url!);
        this.loaded = this.web!.loaded;
        if (fresh) await this.task.watch?.arrived(this.web!.own && this.task.oneScreen);
        this.fresh = null;
        if (r.status === "site") throw new Different(fill(this.w.site, { site: r.site }));
        return;
      }
      case "expect": {
        if (s.proof) return this.proof(t);
        const l = s.text ? labelled(s.text) : null, what = s.name ?? s.after ?? l?.label ?? s.text!, wanted = s.value ?? l?.value;
        let is: string | undefined, since = Date.now();
        this.wants = () => wanted !== undefined && !s.gone ? fill(this.w.waitsFor, { what, wanted, is: is || this.w.empty }) : fill(this.w.waitsText, { what });
        const r = await this.until(s.seconds ?? WAIT_S, p => {
          const h = holds(s, p);
          if (h.ok || h.is && wanted !== undefined && this.isRight(h.is, wanted, what)) return "as expected";
          if (h.is !== is) [is, since] = [h.is, Date.now()];
          // It is there, it is another one, and it stays: no use to wait for the rest of the time.
          return is && !s.gone && Date.now() - since >= HOLDS_MS ? "different" : null;
        }).finally(() => { this.wants = null; });
        if (r?.found === "as expected") return;
        if (wanted === undefined || is === undefined || s.gone) throw new Different(fill(s.gone ? this.w.expectedGone : this.w.expected, { what: s.text ?? what }));
        const e = s.name && r ? this.look(r.page, { ...s, do: "expect" } as Step) : null;
        throw new Different(fill(this.w.isValue, { what, is: is || this.w.empty, wanted }), false, false, is ? { what, is, wanted, ...(e && isElement(e) ? { ref: e.ref } : {}) } : undefined);
      }
      case "press": while (!(await this.act({ type: "press", keys: s.keys! }))) await this.page(); return;
      case "start": {
        this.asColumn(t, t.target);
        for (;;) {
          if (!(await this.task.myTurn())) throw new Over();
          const r = await this.screen.start(s);
          if (this.task.final) throw new Over();
          if (r.status === "user") continue;
          this.fresh = null;
          if (r.status !== "ok") throw new Different(clean("results" in r ? r.results?.[0]?.error : r.status, 200));
          return;
        }
      }
      case "submit": if (this.task.record.job?.save) throw new Different(fill(this.w.onlySaves, { name: s.name ?? "" })); return this.submit(s, record, t);
      case "download": return this.download(s, record, t);
      case "upload": {
        this.asColumn(t, t.file);
        for (;;) {
          const { found } = await this.element(s);
          const ref = await this.shown(s, found, "upload");
          await this.did("upload", s.file!.split(/[\\/]/).pop()!);
          const r = await this.by(web => web.upload(ref, [s.file!]));
          this.fresh = null;
          if (this.task.final) throw new Over();
          if (!r) continue;
          if (r.status !== "ok") throw new Different(fill(this.w.refusedFile, { why: r.status === "folder" ? r.folder : clean(r.error, 160) }));
          const is = took(s, await this.page(), found.ref);
          if (is !== null) throw new Different(fill(this.w.took, { name: s.name!, is, wanted: s.file!.split(/[\\/]/).pop()! }));
          // The name of the file is what the page shows.
          this.enter(found, hole(s.file!.split(/[\\/]/).pop()!, this.values));
          return;
        }
      }
      default: {
        for (;;) {
          const { found } = await this.element(s);
          if (this.task.record.job?.save && (s.do === "choose" ? changes(s.option!) : !(s.do === "check" && s.on === false) && s.do !== "fill" && changes(called(found)))) throw new Different(fill(this.w.onlySaves, { name: s.do === "choose" ? s.option! : called(found) }));
          if (s.do === "click") this.asColumn(t, t.name && hasHole(t.name) ? undefined : found.name, true);
          else this.asColumn(t, s.do === "fill" ? t.with : s.do === "choose" ? t.option : undefined);
          if (s.do === "fill" && s.had && !same(valueOf(found), s.had)) await this.until(SETTLE_S, p => { const e = this.look(p, s); return isElement(e) && same(valueOf(e), s.had!) ? true : null; }, STILL_MS);
          if (s.do === "fill" && this.learning && valueOf(found) && !same(valueOf(found), s.with!)) t.had = hole(valueOf(found), this.values);
          const ref = await this.shown(s, found, s.do as Mark);
          await this.did(s.do as Mark, s.do === "fill" ? s.with : s.do === "choose" ? s.option : "");
          const done = await this.act(s.do === "fill" ? { type: "fill", ref, text: s.with! } : s.do === "choose" ? { type: "choose", ref, option: s.option! }
            : s.do === "check" ? { type: "check", ref, on: s.on !== false } : { type: "click", ref, ...(s.accept ? { accept: s.accept } : {}) }, t);
          // The user came in between, and nothing was done: look again.
          if (!done) continue;
          if (s.do === "click") return;
          let is: string | null = null;
          // A page may need a moment to show it.
          if (await this.until(2, p => { is = took(s, p, p.elements.some(e => e.ref === ref) || !s.id && !s.signs ? ref : (e => isElement(e) ? e.ref : ref)(this.look(p, s))); return is === null ? true : null; })) { this.enter(found, s.do === "fill" ? t.with! : s.do === "choose" ? t.option! : String(s.on !== false)); return; }
          throw new Different(fill(this.w.took, { name: s.name!, is: is ?? "", wanted: s.do === "fill" ? s.with! : s.do === "choose" ? s.option! : String(s.on !== false) }));
        }
      }
    }
  }

  private enter(e: Element, is: string) {
    const line: Shown = { label: called(e) || e.role, signs: signsOf(e, this.values), is, entered: true }, key = JSON.stringify(line.signs);
    this.entered = [...this.entered.filter(x => JSON.stringify(x.signs) !== key), line];
  }

  /** The page says that it worked: something that it did not say before the submit. */
  private async proof(t: Step) {
    this.wants = () => fill(this.w.waitsText, { what: forRow(t, this.values).text! });
    const say = (text: string) => [t.text!, ...t.or ?? []].map(p => this.proven(text, p)).find(Boolean) ?? null;
    const r = await this.until(t.seconds ?? this.task.timing.afterSubmitS ?? AFTER_SUBMIT_S, p => say(p.text)).finally(() => { this.wants = null; });
    if (!r) throw new Different(fill(this.w.expected, { what: t.text! }), this.sent);
    this.worked(r.found.line, r.found.got);
  }
  /** Whether the page says it for this very row, and did not before (proof.ts). */
  proven(text: string, pattern: string) { const job = this.task.record.job; return evidence(text, [this.before ?? this.start ?? "", this.asked], pattern, this.values, this.task.current, job?.items ?? [], this.loaded); }
  worked(line: string, got?: string) {
    [this.answer, this.got, this.before] = [clean(line, 200), got ?? "", null];
    this.task.sending(false);
  }
  /** Until the page is still, at most a moment. */
  async rests() {
    for (let i = 0; i < 6; i++) { const r = await this.pauses(250); if (!r || r.changed === false) break; }
    this.fresh = null;
  }
  /** After the submit: until the page says something else, and a moment longer. */
  async settles() {
    await this.until(this.task.timing.afterSubmitS ?? 20, p => p.text !== this.before ? true : null).catch(error => { if (!(error instanceof Different && error.unread)) throw error; });
    await this.pauses(300);
    this.fresh = null;
  }
  /** What was done is done, also when the page does not answer now. */
  private pauses(ms: number) { return this.by(web => web.wait(ms)).catch(error => { if (error instanceof Over || error instanceof Theirs || error instanceof Gone) throw error; return null; }); }

  /**
   * The lines of the review of a model's submit: those it named, and everything that was put into fields in this row. What it did
   * not say what it must be is what it is now, for the other rows too; so is everything else in the form.
   */
  private lesson(t: Step, page: Page, button: Element): Step {
    const signs = (e: Element) => signsOf(e, this.values), value = (e: Element) => hole(valueOf(e), this.values);
    const shows = (t.shows ?? []).map((s): Shown => {
      const { id, ...line } = s as Shown & { id?: string };
      if (line.after) return { ...line, ...(line.is === undefined ? { was: hole(this.behind(page, line.after), this.values) } : { is: hole(line.is, this.values) }) };
      const e = id ? page.elements.find(x => x.ref === id) : page.elements.filter(x => (x.value !== undefined || x.checked !== undefined || x.files) && (same(nameOf(x), line.name!) || within(nameOf(x), line.name!))).at(0);
      if (!e) throw new Different(fill(this.w.noSee, { label: line.label }));
      const known = this.entered.find(x => JSON.stringify(x.signs) === JSON.stringify(signs(e)));
      return { label: line.label, signs: signs(e), ...(known ? { is: known.is, entered: true } : line.is !== undefined ? { is: hole(line.is, this.values) } : { was: value(e) }) };
    });
    const has = (e: { signs?: Shown["signs"] }) => shows.some(s => JSON.stringify(s.signs) === JSON.stringify(e.signs));
    shows.push(...this.entered.filter(e => !has(e)));
    const home = button.in?.find(a => ["dialog", "form"].includes(a.role)), rest = page.elements.filter(x => (x.value !== undefined || x.checked !== undefined) && x.type !== "password" && (!home || x.in?.some(a => a.role === home.role && a.name === home.name)));
    return { do: "submit", name: clean(button.name, 200), ...(t.node ? { node: t.node } : {}), ...(t.aim ? { aim: t.aim } : {}), signs: [signs(button)], ...(t.say ? { say: t.say } : {}), shows: shows.slice(0, 40), same: rest.map(e => ({ signs: signs(e), label: called(e) || e.role, value: value(e) })).filter(e => !has(e)).slice(0, 60) };
  }
  private behind(page: Page, words: string) { return textAfter(page.text, words) ?? ""; }

  /** Goes on where another one stopped in this row. */
  after(row: Row | undefined) { if (row) [this.lost, this.entered, this.before, this.asked, this.pressed, this.right, this.tried, this.loaded, this.start] = [row.lost, row.entered, row.before, row.asked, row.pressed, row.right, row.tried, row.loaded, row.start]; }

  /** What the page has for a review; what is not there, or another value than it must be, stops the row. */
  private reader() {
    let odd: Odd | undefined;
    const say = { missing: (label: string) => fill(this.w.noSee, { label }), differs: (label: string, is: string, wanted: string) => { odd = { what: label, is, wanted }; return fill(this.w.isNot, { label, is: is || this.w.empty, wanted }); }, was: (label: string, was: string) => fill(this.w.was, { label, was }), right: this.isRight, planned: (label: string, wanted: string) => fill(this.w.planned, { label, wanted }) };
    return { say, read: (s: Step, page: Page, button: Element) => { const r = review(s, page, button, say, this.values); if (typeof r === "string") throw new Different(r, false, false, odd?.is ? odd : undefined); return r; } };
  }

  /**
   * Presses what gives this row's file and waits until all of it is at its place. The options of the dialog are shown before the first one;
   * his yes is for all rows that have the same. Nothing in the tool changes by it, so what broke off may be done again.
   */
  private async download(s: Step, record: StepRecord, t: Step): Promise<void> {
    const { task, web } = this, job = task.record.job, save = job?.save, item = task.current;
    if (!save?.folder || !save.files || !item || !web || this.onScreen) throw new Different(this.w.noSave);
    const { read, say } = this.reader(), folder = save.folder, planned = save.files[job!.items.indexOf(item)];
    let learned: Step | null = null, allowed = "";
    for (let round = 0, tries = { since: 0, n: 0 }; round < 3; ) {
      this.fresh = null;
      const { page, found } = await this.element(s), home = found.in?.find(a => ["dialog", "form"].includes(a.role));
      const options = page.elements.filter(e => (e.value !== undefined || e.checked !== undefined) && e.type !== "password" && !!home && e.in?.some(a => a.role === home.role && a.name === home.name));
      const bad = changes(called(found)) ? found : options.find(e => e.checked && changes(called(e)));
      if (bad) throw new Different(fill(bad === found ? this.w.onlySaves : this.w.wouldChange, { name: called(bad) }));
      if (this.learning && !learned || !this.learning && !t.shows?.some(x => x.signs)) {
        const l = this.lesson(t, page, found), known = new Set(l.shows!.map(x => JSON.stringify(x.signs)));
        // Every option, also those nobody touched; of a choice with buttons only the one that is on.
        const rest = options.filter(e => e.role !== "radio" || e.checked).map((e): Shown => ({ label: called(e) || e.role, signs: signsOf(e, this.values), was: hole(valueOf(e), this.values) })).filter(x => !known.has(JSON.stringify(x.signs)));
        const { then: _t, same: _s, ...more } = l;
        if (this.learning) { learned = { ...more, do: "download", shows: [...l.shows!, ...rest].slice(0, 40), ...(t.after ? { after: t.after } : {}), ...(t.value ? { value: hole(t.value, this.values) } : {}), ...(t.seconds ? { seconds: t.seconds } : {}), ...(t.accept ? { accept: t.accept } : {}) }; [s, t] = [forRow(learned, this.values), learned]; }
        else { t.shows = [...t.shows ?? [], ...rest].slice(0, 40); s = forRow(t, this.values); }
      }
      const r = read(s, page, found), raw = JSON.stringify(r.lines), shown = r.lines.map(l => ({ ...l, value: l.value === "true" ? this.w.on : l.value === "false" ? this.w.off : l.value }));
      const still = async () => { const p = await this.hand.see(); if (p.status !== "ok") return true; const e = this.look(p, s), now = isElement(e) ? review(s, p, e, say, this.values) : ""; return typeof now !== "string" && JSON.stringify(now.lines) === raw; };
      if (allowed !== raw) {
        await web.point([...r.values.map(v => v.ref), found.ref], "review");
        const d = await task.mayISend({ ...r, saves: true, scope: JSON.stringify((t.shows ?? []).map(x => x.label)), lines: [...shown, { label: this.w.savedAs, value: planned }, { label: this.w.inFolder, value: folder }] }, record, still);
        if (task.final || d.answer === "end") throw new Over();
        if (d.answer === "changed") { round++; continue; }
        if (d.answer !== "once" && d.answer !== "rest") throw new Different(d.answer === "timeout" ? this.w.noAnswer : d.answer === "no" ? this.w.notOk : clean(d.by, 200) || this.w.notOk, false, true);
        // He said that another option is right: it is, for the rows that come.
        if (r.other) for (const x of t.shows ?? []) { const e = x.signs && find(page.elements, x.signs, this.values, "expect"); if (e && isElement(e) && x.was !== undefined) x.was = hole(valueOf(e), this.values); }
        allowed = raw;
      }
      if (!(await task.myTurn())) throw new Over();
      let name = planned, n = 1;
      const notes: string[] = [], next = async () => { name = numbered(planned, ++n); await this.names(item, folder, name); };
      await this.names(item, folder, name);
      let waits = await this.inWeb(w => w.expect(folder, name));
      while (waits?.status === "exists") { await next(); waits = await this.inWeb(w => w.expect(folder, name)); }
      if (!waits) continue;
      if (waits.status !== "ok") throw new Different(fill(this.w.noFolder, { folder }));
      const { expect } = waits;
      let kept = false;
      try {
        await web.point(found.ref, "click", Math.min(this.pace.ms, 600));
        await this.did("click");
        // While the tool prepares the file, the page may not answer at all: whether it was pressed is seen by what comes.
        const late = (error: Error): Did => { if (/deadline/i.test(error.message)) return { status: "ok" }; throw error; };
        const said = this.saidLines(s, page.text), at = page.url.split("#")[0], did = await this.inWeb(w => w.do([{ type: "click", ref: r.ref, ...(s.accept ? { accept: s.accept } : {}) }], { id: `${task.id}:${record.n}:${round}:${n}:${tries.n}`, by: "user:job", at: Date.now(), label: r.button, values: r.values, shown: r.lines }, CLICKED_MS).catch(late));
        if (!did) continue;
        if (did.kind === "page-dialog") throw new Different(this.learning ? `the page asks: “${clean(did.text, 300)}” and was answered no. If yes is right, do the download again with accept: "${clean(did.text, 300)}"` : fill(this.w.asks, { text: clean(did.text, 200) }));
        if (did.status === "changed") { round++; continue; }
        if (did.status === "failed" && did.results?.[0]?.sent === "no") { if (this.again(did.results[0].error, tries)) continue; throw new Different(clean(did.results[0].error, 200)); }
        const g = did.status === "site" ? { site: did.site ?? "?" } : await this.arrives(expect, at, name, s.seconds, async () => { await next(); return name; }, notes);
        if ("site" in g) {
          if (await task.askRow(fill(this.w.fileFrom, { site: g.site }), undefined, [fill(this.w.takeFrom, { site: g.site }), this.w.skip]) !== 0) throw new Different(fill(this.w.site, { site: g.site }), false, true);
          await web.allowSite(g.site, "user:screen");
          continue;
        }
        kept = true;
        delete item.saving;
        this.over = true;
        if (learned) this.kept.push(learned);
        if ("doubt" in g) { this.doubt = g.doubt; return; }
        if (n > 1) notes.unshift(fill(this.w.wasThere, { name: planned }));
        await this.file(item, folder, g, said, notes);
        return;
      } finally { task.waitsFor(null); if (!kept) await web.drop(expect); }
    }
    throw new Different(this.w.changed);
  }
  /** Written down before the click: under which names, not there now, the file may be when PKM ends in the middle. */
  private async names(item: NonNullable<DesktopTask["current"]>, folder: string, name: string) {
    const all = mayBe(name), r = await this.inWeb(w => w.files(folder, all));
    item.saving = all.filter(n => !r?.files.some(f => f.name === n && f.exists));
    this.task.savingAs();
    if (!(await this.task.written())) throw new Different(this.w.notWritten);
  }
  /** The number of lines the page tells, before the click. */
  private saidLines(s: Step, text: string): number | undefined {
    const t = s.after ? textAfter(text, s.after) : s.value, d = /\d[\d.,\s']*/.exec(t ?? "")?.[0].replace(/\D/g, "");
    return d ? Number(d) : undefined;
  }
  /** Until all of it is at its place, or it is clear that it does not come. */
  private async arrives(expect: string, at: string, name: string, seconds: number | undefined, next: () => Promise<string>, notes: string[]): Promise<Got | { site: string } | { doubt: string }> {
    const { task } = this, no = (why: string, broke = false, refused = !this.learning) => new Different(why, false, refused, undefined, false, broke);
    let moved = task.workedMs, bytes = -1, elsewhere = 0, rename: string | undefined;
    for (;;) {
      const g = await this.inWeb(w => w.got(expect, 700, rename));
      if (!g) { moved = task.workedMs; continue; }
      rename = undefined;
      if (g.status === "site") return { site: g.site };
      if (g.state === "saved") return g;
      if (g.state === "failed") switch (g.kind) {
        // Never over another one.
        case "exists": rename = await next(); continue;
        // It keeps its own ending: a .csv called .tsv would be a lie.
        case "type": if (/^\.html?$/i.test(extOf(g.suggested ?? ""))) return { doubt: this.w.webPage }; rename = name.slice(0, name.length - extOf(name).length); await this.names(task.current!, task.record.job!.save!.folder!, rename); notes.push(fill(this.w.ownType, { type: extOf(g.suggested ?? "") })); name = rename; continue;
        case "empty": return { doubt: this.w.emptyFile };
        case "web-page": return { doubt: this.w.webPage };
        case "cancelled": throw no(this.w.brokeOff, true);
        default: throw no(clean(g.error, 200) || this.w.noFile);
      }
      if (g.state === "running") {
        if ((g.received ?? 0) > bytes) [bytes, moved] = [g.received ?? 0, task.workedMs];
        task.waitsFor(fill(this.w.loading, { name, got: sizeOf(g.received ?? 0), all: g.total ? ` / ${sizeOf(g.total)}` : "" }));
      } else {
        task.waitsFor(fill(this.w.preparing, { name }));
        const p = await this.inWeb(w => w.see(SILENT_MS).catch(error => { if (/deadline/i.test((error as Error).message)) return { status: "ok" as const, url: at }; throw error; }));
        // The page went to the file itself: the browser shows it, and nothing is saved.
        if (p && p.url.split("#")[0] !== at && ++elsewhere > 2) throw no(fill(this.w.inPage, { url: clean(p.url, 120) }), false, true);
      }
      if (task.workedMs - moved > (g.state === "running" ? task.timing.fileS ?? 60 : seconds ?? task.timing.fileS ?? 120) * 1000) throw no(g.state === "running" ? this.w.stalled : this.w.noFile, g.state === "running");
    }
  }
  /** It arrived: looked at once more where it lies, and compared with what the page said and with the other rows' files. */
  async file(item: NonNullable<DesktopTask["current"]>, folder: string, g: Pick<Got, "name" | "size" | "lines">, said: number | undefined, notes: string[]) {
    const { items, save } = this.task.record.job!, there = (await this.inWeb(w => w.files(folder, [g.name!], true)))?.files[0];
    if (!there?.exists || there.size !== g.size) { this.doubt = fill(this.w.notThere, { name: g.name! }); return; }
    const digest = await this.task.digest(folder, g.name!), f: Saved = { name: g.name!, size: g.size!, ...(typeof there.lines === "number" ? { lines: there.lines } : {}), ...(said !== undefined ? { said } : {}), ...(digest ? { digest } : {}) };
    item.file = f;
    const twin = digest ? items.find(i => i !== item && i.file?.digest === digest)?.name ?? save?.others?.find(o => o.digest === digest)?.name : undefined;
    this.doubt = [...(linesFit(f) ? [] : [fill(this.w.otherLines, { lines: f.lines!, said: f.said! })]), ...(small(item, items, save?.others) ? [fill(words(this.lang).save.small, { size: sizeOf(f.size) })] : []), ...(twin ? [fill(this.w.twin, { row: twin })] : [])].join("; ");
    this.got = f.name;
    this.answer = [f.name, sizeOf(f.size), ...(f.lines !== undefined ? [fill(this.w.lines, { n: f.lines! })] : []), ...notes].join(" · ");
  }

  /** The user's word on exactly what the page shows; then one click, and what came of it. */
  private async submit(s: Step, record: StepRecord, t: Step = s): Promise<void> {
    // Pressed, and nobody knows yet what came of it: never a second time.
    if (this.sent) throw new Different(this.w.pressedAlready, true);
    this.tried = true;
    let learned: Step | null = null;
    // Learned is only a submit that was really pressed: one that failed and was tried again would else be in the way twice.
    const keep = () => { if (learned) this.kept.push(learned); learned = null; };
    if (this.learning) {
      const { page, found } = await this.element(s);
      learned = this.lesson(t, page, found);
      [s, t] = [forRow(learned, this.values), learned];
    }
    const scope = t.signs ? JSON.stringify((t.shows ?? []).map(x => [x.label, x.after, x.is])) : undefined;
    const { say, read: of } = this.reader(), read = (page: Page, button: Element) => of(s, page, button);
    const more = (r: { lines: Array<{ label: string; value: string; earlier?: boolean }> }) => {
      if (s.accept) r.lines.push({ label: this.w.pageAsks, value: s.accept, earlier: true });
      for (const { say: value } of this.lost) r.lines.push({ label: this.w.notEntered, value });
    };
    /** A yes that was not used because the tab was the user's in that moment: it still counts for exactly the same lines. */
    let kept: { lines: string; d: Sent; at: number } | null = null;
    let asks = false, asked = 0;
    const tries = { since: 0, n: 0 };
    for (let round = 0; round < 3; ) {
      this.fresh = null;
      let { page, found } = await this.element(s);
      // A page may still be at it: what is not as it should be gets a moment.
      if (s.signs) {
        const r = await this.until(SETTLE_S, p => { const e = this.look(p, s), l = isElement(e) ? review(s, p, e, say, this.values) : ""; return isElement(e) && typeof l !== "string" && !l.other ? { p, e } : null; }, STILL_MS);
        if (r) [page, found] = [r.found.p, r.found.e]; else ({ page, found } = await this.element(s));
      }
      const lines = read(page, found);
      if (asks) lines.other = true;
      asks = false;
      more(lines);
      if (!this.onScreen && this.web) await this.web.point([...lines.values.map(v => v.ref), found.ref], "review");
      if (scope !== undefined) lines.scope = scope;
      const still = async () => {
        const p = await this.hand.see();
        if (p.status !== "ok") return true;
        const e = this.look(p, s), now = isElement(e) ? review(s, p, e, say, this.values) : "";
        if (typeof now !== "string") more(now);
        return typeof now !== "string" && JSON.stringify(now.lines) === JSON.stringify(lines.lines);
      };
      const now = JSON.stringify(lines.lines), had: { d: Sent; at: number } | null = kept?.lines === now ? kept : null, at: number = had?.at ?? Date.now();
      const d: Sent = had?.d ?? await this.task.mayISend(lines, record, still);
      kept = null;
      if (this.task.final || d.answer === "end") throw new Over();
      if (d.answer === "changed") { round++; continue; }
      if (d.answer === "timeout") throw new Different(this.w.noAnswer, false, true);
      if (d.answer === "no" || d.answer === "denied") throw new Different(d.answer === "no" ? this.w.notOk : clean(d.by, 200) || this.w.notOk, false, true);
      // A field that may be different from now on.
      if (d.answer === "rest" && lines.other && t.signs) {
        t.same = t.same?.filter(x => { const e = find(page.elements, x.signs, this.values, "expect"); return !isElement(e) || same(valueOf(e), forRow({ do: "expect", value: x.value }, this.values).value!); });
        for (const x of t.shows ?? []) delete x.was;
      }
      if (!(await this.task.myTurn())) throw new Over();
      if (!this.onScreen && this.web) await this.web.point(found.ref, "submit", Math.min(this.pace.ms, 600));
      await this.did("submit");
      // As it is right before the click: since the user was asked, an answer to the row before may have come. (In a window another
      // look would give every element another id.)
      const last = this.hand === this.screen ? null : await this.hand.see().catch(() => null), text = last?.status === "ok" ? last.text : page.text;
      this.asked = page.text;
      this.task.sending(true, lines.lines);
      // Before the button, not at the same time: when it cannot be written down, it is not pressed.
      if (!(await this.task.written())) { this.task.sending(false); throw new Different(this.w.notWritten); }
      let r: Awaited<ReturnType<Web["do"]>>;
      try {
        r = await this.hand.do([{ type: "click", ref: lines.ref, ...(s.accept ? { accept: s.accept } : {}) }], { id: `${this.task.id}:${record.n}:${asked++}`, ...(d.approval ? { approval: d.approval } : {}), by: d.by, at, label: lines.button, values: lines.values, shown: lines.lines });
        // The page asks once more, in a window of its own, and was told no: what it asks is a line of the review.
        if (!("site" in r) && !stopped(r) && r.kind === "page-dialog" && r.text) {
          // It asked after it had sent, not before: the form is another one by now.
          this.before = text;
          const after = await this.hand.see();
          if (!(await still()) || s.then && after.status === "ok" && this.proven(after.text, t.then!)) {
            this.pressed = true;
            if (this.task.current) this.task.current.pressed = true;
            keep();
            throw new Different(fill(this.w.asks, { text: clean(r.text, 200) }), true);
          }
          this.before = null;
          asks = true;
          this.task.sending(false);
          s.accept = r.text;
          t.accept = hole(r.text, this.values);
          round = 0;
          continue;
        }
      } catch (error) {
        [this.before, this.pressed] = [text, true];
        if (this.task.current) this.task.current.pressed = true;
        keep();
        throw new Different(clean((error as Error).message, 200), true);
      }
      this.fresh = null;
      const sent = "results" in r ? r.results?.[0]?.sent ?? (r.status === "ok" ? "yes" : "no") : "no";
      if (sent === "no") {
        this.task.sending(false);
        // Changed after the yes, or the user has the tab: that yes is void.
        if (r.status === "changed") { round++; continue; }
        if (!("results" in r)) { kept = { lines: now, d, at }; round++; await this.page(); continue; }
        // The button is another one by now (a page that draws itself anew): once more, for exactly the same lines.
        if (r.status === "failed" && this.again(r.results?.[0]?.error, tries)) { kept = { lines: now, d, at }; continue; }
        throw new Different(r.status === "site" ? fill(this.w.site, { site: r.site ?? "?" }) : clean(r.results?.[0]?.error ?? r.status, 200));
      }
      [this.before, this.pressed] = [text, true];
      if (this.task.current) this.task.current.pressed = true;
      keep();
      if (!s.then) return;
      let there: { found: { line: string; got?: string } } | null = null;
      this.wants = () => fill(this.w.waitsText, { what: s.then! });
      try { there = await this.until(s.seconds ?? AFTER_SUBMIT_S, p => this.proven(p.text, t.then!)); } catch (error) {
        if (error instanceof Over) throw error;
        throw new Different(clean((error as Error).message, 200), true, false, undefined, (error as Different).unread);
      } finally { this.wants = null; }
      if (!there) throw new Different(fill(this.w.expected, { what: s.then! }), true);
      this.worked(there.found.line, there.found.got);
      return;
    }
    throw new Different(this.w.changed);
  }
}
