/**
 * Runs a table job: the steps of each row in the page, in order, without a model. Before each step PKM looks, after it it
 * compares. The first thing that is not as the steps say stops the row before the next action, and the user decides. What
 * submits is pressed at most once for a row: that it is about to be pressed is written down first, and when nobody can tell
 * what came of it the row is "to check", for ever.
 */
import type { DesktopTask, Sent, StepRecord } from "./desktop.js";
import { clean } from "./request.js";
import { forRow, holds, isElement, locate, review, took, within, type Element, type Miss, type Page, type Step } from "./routine.js";
import { fill, words, type Lang } from "./text.js";
import type { Web, WebAction } from "./web.js";

/** How long something may take to appear, unless the step says otherwise: a menu is there at once, a page takes longer. */
const WAIT_S = 10, AFTER_SUBMIT_S = 45;

/** The row stops here. `sent`: its submit was pressed, or may have been. */
class Different extends Error { constructor(why: string, readonly sent = false, readonly refused = false) { super(why); } }
/** The task is over. */
class Over extends Error {}

export async function runRows(task: DesktopTask, web: Web, lang: Lang): Promise<void> {
  const w = words(lang).web;
  try {
    await task.way("browser");
    while (!task.final && task.nextItem()) {
      const row = task.current!;
      for (;;) {
        try {
          const work = new Row(task, web, lang);
          await work.run(task.record.job!.steps!.map(s => forRow(s, row.values!)));
          if (!(await task.itemEnds("done", work.answer))) return;
          break;
        } catch (error) {
          if (task.final || error instanceof Over) return;
          const sent = row.sending || error instanceof Different && error.sent, why = clean((error as Error).message, 300);
          // The user's own no is an answer already.
          if (error instanceof Different && error.refused) { if (!(await task.itemEnds("failed", why))) return; break; }
          if (sent) {
            const last = !task.record.job!.items.some(i => i.state === "open");
            const go = last ? 0 : await task.askRow(fill(w.unknown, { row: row.name }), why, [w.next, w.stopJob]);
            if (go === null || !(await task.itemEnds("check", why))) return;
            if (go === 1) { await task.end("stopped", "you stopped it"); return; }
            break;
          }
          const say = await task.askRow(fill(w.differs, { row: row.name }), why, [w.again, w.skip, w.stopJob]);
          if (say === null) return;
          if (say === 0) continue;
          if (say === 2) { await task.end("stopped", "you stopped it"); return; }
          if (!(await task.itemEnds("failed", why))) return;
          break;
        }
      }
    }
  } catch (error) {
    if (!task.final) await task.end("failed", (error as Error).message.slice(0, 500));
  }
}

/** The steps a model chose, in the job's tab. What came of them, for the model. */
export async function runSteps(task: DesktopTask, web: Web, lang: Lang, steps: Step[]): Promise<{ ok: boolean; text: string }> {
  await task.way("browser");
  const row = new Row(task, web, lang);
  try {
    if (!web.tab && steps[0]?.do !== "open") await web.open(web.plan.url);
    await row.run(steps);
    return { ok: true, text: "completed" };
  } catch (error) {
    if (task.final || error instanceof Over) return { ok: false, text: "the task ended" };
    const e = error as Different;
    return { ok: false, text: `${e.message}. Done: ${row.done} of ${steps.length} steps. ${e.sent ? "It MAY HAVE BEEN SENT: never do it again; look whether it happened, and if you cannot tell, call done with status check" : e.refused ? "The user decided: do not do it and do not ask for it again" : "The step that failed was not done; look at the page and go on from there"}` };
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

class Row {
  private readonly w;
  /** The page as it was after the last step, when nothing happened since. */
  private fresh: Page | null = null;
  done = 0;
  /** The line in which the page says that the submit worked: often with a number of its own. */
  answer = "";
  constructor(private readonly task: DesktopTask, private readonly web: Web, private readonly lang: Lang) { this.w = words(lang).web; }

  async run(steps: Step[]) {
    for (const [i, step] of steps.entries()) {
      const next = steps[i + 1];
      this.task.record.next = next ? this.said(next) : undefined;
      const record = this.task.begins(this.said(step), step.do);
      try {
        await this.step(step, record);
        this.task.stepEnds(record);
        this.done++;
      } catch (error) {
        if (!this.task.final) this.task.stepEnds(record, (error as Error).message);
        throw error;
      }
    }
    this.task.record.next = undefined;
  }

  private said(s: Step): string {
    if (s.say) return s.say;
    const d = this.w.done, text = fill(d[s.do === "check" && s.on === false ? "uncheck" : s.do], { name: s.name ?? "", what: s.url ?? s.text ?? (s.after ? `${s.after}: ${s.value}` : s.name) ?? "", option: s.option ?? "", file: s.file?.split(/[\\/]/).pop() ?? "", key: s.keys?.[0] ?? "" });
    return s.in ? fill(d.at, { step: text, in: s.in }) : text;
  }

  /** What Real Browser answers when it is PKM's turn; what came in between is waited for, and then the page is another. */
  private async page(): Promise<Page> {
    for (;;) {
      const p = await this.task.inPage(web => web.see());
      if (this.task.final) throw new Over();
      if (p) return p;
      this.fresh = null;
      await sleep(0);
    }
  }

  /** Looks until `so` gives something; null after `seconds`. The time in which the user has the tab does not count. */
  private async until<T>(seconds: number, so: (page: Page) => T | null): Promise<{ page: Page; found: T } | null> {
    let left = seconds * 1000;
    for (let page = this.fresh ?? await this.page(); ; page = await this.page()) {
      this.fresh = page;
      const found = so(page);
      if (found !== null) return { page, found };
      if (left <= 0) return null;
      const from = Date.now(), r = await this.task.inPage(web => web.wait(Math.min(1000, Math.max(50, left))));
      if (this.task.final) throw new Over();
      if (r) left -= Date.now() - from;
    }
  }

  private async element(s: Step): Promise<{ page: Page; found: Element }> {
    let miss: Miss = { why: "none" };
    const r = await this.until(s.seconds ?? WAIT_S, p => { const e = locate(p.elements, { name: s.name!, role: s.role, in: s.in }, s.do); if (isElement(e)) return e; miss = e; return null; });
    if (r) return r;
    throw new Different(fill(this.w[miss.why], { name: s.in ? `${s.name} (${s.in})` : s.name!, n: miss.n ?? 0 }));
  }

  /** One action. It is sent once: whatever is unsure afterwards stops the row. */
  private async act(action: WebAction): Promise<boolean> {
    const r = await this.task.inPage(web => web.do([action]));
    this.fresh = null;
    if (this.task.final) throw new Over();
    if (!r) return false;
    if (r.status === "site") throw new Different(fill(this.w.site, { site: r.site ?? "?" }));
    // A step that sends something has to say so: then the user sees it first.
    if (r.status === "review") throw new Different(fill(this.w.sends, { name: clean(r.label, 80) }));
    if (r.status !== "ok") throw new Different(clean(r.results?.[0]?.error ?? r.status, 200));
    return true;
  }

  private async step(s: Step, record: StepRecord): Promise<void> {
    switch (s.do) {
      case "open": {
        if (!(await this.task.myTurn())) throw new Over();
        // The same page again: in the tab the job has.
        const r = await this.web.open(s.url!);
        this.fresh = null;
        if (r.status === "site") throw new Different(fill(this.w.site, { site: r.site }));
        return;
      }
      case "expect": {
        let last: { is?: string } = {};
        const what = s.text ?? s.name ?? s.after!;
        if (await this.until(s.seconds ?? WAIT_S, p => { const h = holds(s, p); if (h.ok) return true; last = h; return null; })) return;
        throw new Different(last.is !== undefined && s.value !== undefined ? fill(this.w.isValue, { what, is: last.is, wanted: s.value }) : fill(s.gone ? this.w.expectedGone : this.w.expected, { what }));
      }
      case "press": while (!(await this.act({ type: "press", keys: s.keys! }))) await this.page(); return;
      case "submit": return this.submit(s, record);
      case "upload": {
        for (;;) {
          const { found } = await this.element(s), r = await this.task.inPage(web => web.upload(found.ref, [s.file!]));
          this.fresh = null;
          if (this.task.final) throw new Over();
          if (!r) continue;
          if (r.status !== "ok") throw new Different(fill(this.w.refusedFile, { why: r.status === "folder" ? r.folder : clean(r.error, 160) }));
          const is = took(s, await this.page(), found.ref);
          if (is !== null) throw new Different(fill(this.w.took, { name: s.name!, is, wanted: s.file!.split(/[\\/]/).pop()! }));
          return;
        }
      }
      default: {
        for (;;) {
          const { found } = await this.element(s);
          const done = await this.act(s.do === "fill" ? { type: "fill", ref: found.ref, text: s.with! } : s.do === "choose" ? { type: "choose", ref: found.ref, option: s.option! }
            : s.do === "check" ? { type: "check", ref: found.ref, on: s.on !== false } : { type: "click", ref: found.ref });
          // The user came in between, and nothing was done: look again.
          if (!done) continue;
          if (s.do === "click") return;
          let is: string | null = null;
          // A page may need a moment to show it.
          if (await this.until(2, p => { is = took(s, p, found.ref); return is === null ? true : null; })) return;
          throw new Different(fill(this.w.took, { name: s.name!, is: is ?? "", wanted: s.do === "fill" ? s.with! : s.do === "choose" ? s.option! : String(s.on !== false) }));
        }
      }
    }
  }

  /** The user's word on exactly what the page shows; then one click, and what came of it. */
  private async submit(s: Step, record: StepRecord): Promise<void> {
    const say = { missing: (label: string) => fill(this.w.noSee, { label }), differs: (label: string, is: string, wanted: string) => fill(this.w.isNot, { label, is, wanted }) };
    const read = (page: Page, button: Element) => { const r = review(s, page, button, say); if (typeof r === "string") throw new Different(r); return r; };
    /** A yes that was not used because the tab was the user's in that moment: it still counts for exactly the same lines. */
    let kept: { lines: string; d: Sent; at: number } | null = null;
    for (let round = 0; round < 3; ) {
      this.fresh = null;
      const { page, found } = await this.element(s), lines = read(page, found);
      const same = async () => {
        const p = await this.web.see();
        if (p.status !== "ok") return true;
        const e = locate(p.elements, { name: s.name!, role: s.role, in: s.in }, "submit"), now = isElement(e) ? review(s, p, e, say) : "";
        return typeof now !== "string" && JSON.stringify(now.lines) === JSON.stringify(lines.lines);
      };
      const now = JSON.stringify(lines.lines), had: { d: Sent; at: number } | null = kept?.lines === now ? kept : null, at: number = had?.at ?? Date.now();
      const d: Sent = had?.d ?? await this.task.mayISend(lines, record, same);
      kept = null;
      if (this.task.final || d.answer === "end") throw new Over();
      if (d.answer === "changed") { round++; continue; }
      if (d.answer === "timeout") throw new Different(this.w.noAnswer, false, true);
      if (d.answer === "no" || d.answer === "denied") throw new Different(d.answer === "no" ? this.w.notOk : clean(d.by, 200) || this.w.notOk, false, true);
      if (!(await this.task.myTurn())) throw new Over();
      this.task.sending(true);
      let r: Awaited<ReturnType<Web["do"]>>;
      try {
        r = await this.web.do([{ type: "click", ref: lines.ref }], { id: `${this.task.id}:${record.n}:${round}`, ...(d.approval ? { approval: d.approval } : {}), by: d.by, at, label: lines.button, values: lines.values, shown: lines.lines });
      } catch (error) {
        throw new Different(clean((error as Error).message, 200), true);
      }
      this.fresh = null;
      const sent = "results" in r ? r.results?.[0]?.sent ?? (r.status === "ok" ? "yes" : "no") : "no";
      if (sent === "no") {
        this.task.sending(false);
        // Changed after the yes, or the user has the tab: that yes is void.
        if (r.status === "changed") { round++; continue; }
        if (!("results" in r)) { kept = { lines: now, d, at }; round++; await this.page(); continue; }
        throw new Different(r.status === "site" ? fill(this.w.site, { site: r.site ?? "?" }) : clean(r.results?.[0]?.error ?? r.status, 200));
      }
      let there: unknown = null;
      try { there = await this.until(s.seconds ?? AFTER_SUBMIT_S, p => { if (!holds({ do: "expect", text: s.then }, p).ok) return null; this.answer = clean(p.text.split("\n").find(l => within(l, s.then!)), 200); return true; }); } catch (error) {
        if (error instanceof Over) throw error;
        throw new Different(clean((error as Error).message, 200), true);
      }
      if (sent === "unknown" && !there || !there) throw new Different(fill(this.w.expected, { what: s.then! }), true);
      this.task.sending(false);
      return;
    }
    throw new Different(this.w.changed);
  }
}
