/**
 * A table without exact steps. The model does the first row; what it did is kept as steps for any row (rows.ts, signs.ts) and
 * runs for the others without a model. Where a row turns out different, nothing more is done, and the model looks: what it does
 * there takes the place of the step that did not fit, for this row and those after it. The old way stays beside it.
 *
 * What must be right before a submit is settled in the first row, which the user reviews. The model cannot change it later:
 * other lines, or another value, are asked about again. A submit that was pressed is never pressed again for a row.
 */
import { randomUUID } from "node:crypto";
import type { DesktopTask } from "./desktop.js";
import { clean } from "./request.js";
import { forRow, readSteps, type Element, type Page, type Step, type Values } from "./routine.js";
import { asks, Different, Over, Row, Theirs } from "./rows.js";
import { hole, plain, proofOf, put, withParts } from "./signs.js";
import { fill, words, type Lang } from "./text.js";
import type { Raw } from "./plan.js";
import { elementOf, stepsOf, type Node } from "./screen.js";
import type { TreeView } from "./tree.js";
import { Verify } from "./verify.js";
import type { Web } from "./web.js";

/** So often the model looks at one row; then the user is asked. */
const REPAIRS = 3;
/** Steps that put something into the page. */
const ENTERS = new Set(["fill", "choose", "check", "upload"]);
export interface Way { site: string; columns: string[]; steps: Step[]; at?: number; /** What the page's own number is called. */ result?: string }
export type Went = "done" | "over" | { note: string };

export class Lesson {
  private row!: Row;
  private values: Values = {};
  /** Where the recorded steps stopped in this row; -1: they were not used. */
  private stuck = -1;
  /** The user saw a whole row of this way. */
  private seen = false;
  private repairs = 0;
  /** How often what the model said proves the submit was not so. */
  private wrong = 0;
  /** The submit was pressed, and it is not known yet whether it worked: the page's text matters now. */
  get sent() { return this.row.sent; }
  private readonly w;
  constructor(private readonly task: DesktopTask, private readonly web: Web | null, private readonly lang: Lang, public way: Way | null, private readonly keep: (way: Way) => void) {
    this.w = words(lang).web;
    const host = (url: string) => { try { return new URL(url).host; } catch { return ""; } };
    if (way && host(way.site) !== host(web?.plan.url ?? "app://")) this.way = null;
  }

  get columns() { return Object.keys(this.values).filter(plain); }
  get right() { return this.task.record.job?.right; }

  /** A row begins: by the recorded steps when there are any. */
  async begin(): Promise<Went> {
    this.task.theirHand = false;
    this.values = withParts(this.task.current!.values!);
    [this.stuck, this.repairs, this.wrong, this.told] = [-1, 0, 0, false];
    this.row = new Row(this.task, this.web, this.lang, this.values, true);
    this.row.watch = this.task.watch;
    if (!(await this.task.myTurn())) return "over";
    const item = this.task.current!, { save } = this.task.record.job!;
    if (this.brokeIn !== item) [this.brokeIn, this.broke] = [item, 0];
    // PKM ended in the middle of it: the file may be there. It is not fetched a second time.
    if (save && item.had?.length && this.web) {
      const r = await this.web.files(save.folder!, item.had, true), f = r.status === "ok" && r.files.find(x => x.exists && x.size);
      delete item.had;
      if (f) { await this.row.file(item, save.folder!, { name: f.name, size: f.size, lines: f.lines }, undefined, []); return this.saved(); }
    }
    const { start } = this.task.record.job! as { start?: string };
    // A job of PKM's Jobs looks in the tool's list itself and counts in the end: done is here what the page said for the row.
    if (this.web && !this.verify && !this.task.ofJob && !save) {
      this.verify = new Verify(this.task, this.web, this.lang, start ? null : this.web.plan.url);
      if (this.task.watch && this.task.showPage) await this.task.watch.place();
      await this.task.way("browser");
      await this.verify.begin();
      if (this.task.final) return "over";
    }
    if (this.web) {
      await this.task.way("browser");
      if (save && this.task.watch && this.task.showPage && !this.placed) { this.placed = true; await this.task.watch.place(); }
      const watch = this.task.watch, place = watch && this.task.showPage && !this.web.tab ? await watch.place() : null;
      const r = await this.web.open(this.task.record.job!.start ? put(this.task.record.job!.start!, this.values) : this.web.plan.url);
      if (watch) { watch.first = !this.seen; await watch.arrived(this.web.own && !!place && !place.other); }
      if (r.status === "site") throw new Error(`Real Browser does not let this task open ${r.site}`);
      this.row.loaded = this.web.loaded;
    }
    const now = await this.row.now().catch(() => null);
    this.row.start = now && "text" in now ? now.text : null;
    return this.way ? this.repeat(0) : { note: this.table() };
  }

  private placed = false;
  /** How often this row's download broke off. */
  private broke = 0;
  private brokeIn: unknown;
  /** The row's file came, or it is known why not: the row is over. */
  private async saved(): Promise<Went> {
    const { row, task } = this;
    if (row.got) { task.current!.got = row.got; task.record.job!.result ??= words(this.lang).save.file; }
    this.seen = true;
    if (this.way) this.keep(this.way);
    return await task.itemEnds(row.doubt ? "check" : "done", row.doubt || row.answer) ? "done" : "over";
  }

  /** For the model: the row, and how its values are written. */
  private table(): string {
    const right = this.right ? `\nBefore anything is submitted this must be right (name each as a line in shows, with is): ${this.right}` : "";
    return `This row of the table:\n${this.columns.map(k => `{${k}} = ${this.values[k]}`).join("\n")}\nPKM repeats what you do here for the other rows, so write a value of the table as its column: with: "{${this.columns.find(c => c !== "name") ?? "name"}}", also inside a text. Name an element by its id. Do only what is needed.${right}\n${this.task.record.job!.save ? "This job saves one file for each row and changes nothing in the tool: never mark, disable, archive or delete anything. Open what offers the file and set only the options the goal names. The last step is do: download on the element that gives the file; PKM shows the user all options of the dialog, names the file and waits until it is complete. Is the number of lines in the page's text, give after: the words before it. Then the row is over by itself: do not call done." : "After the submit look what the page says, and call done with proof: the words of the page that say it worked, best with the number it gave."}`;
  }

  /** The recorded steps from `from` on. */
  private async repeat(from: number): Promise<Went> {
    const { task } = this, steps = this.way!.steps, row = new Row(task, this.web, this.lang, this.values);
    row.after(this.row);
    row.watch = this.task.watch;
    this.row = row;
    try {
      await row.run(steps.slice(from));
      if (row.over) return await this.saved();
      if (row.answer) return await this.over(row.answer, row.got);
      // All of it went through, and nothing shows that it worked: the model may look, and say where it is to be seen.
      this.stuck = steps.length;
      return this.different(this.w.unseen);
    } catch (error) {
      if (task.final || error instanceof Over) return "over";
      if (error instanceof Theirs) return await task.itemEnds("done", this.w.byUser) ? "done" : "over";
      // Pressed, and the page cannot be read: a model sees no more than PKM.
      if (row.sent && !(error instanceof Different && !error.unread)) return await task.itemEnds("check", clean((error as Error).message, 200)) ? "done" : "over";
      if (!(error instanceof Different)) throw error;
      if (error.broke && ++this.broke <= 2) return this.begin();
      if (error.refused || error.broke) return await task.itemEnds("failed", error.message) ? "done" : "over";
      this.stuck = from + row.done;
      // A value that is there and is another one: no question of how the page is to be used. The user says whether it is right.
      if (error.value && !row.sent) {
        const say = await asks(task, this.web, this.w, clean(error.message, 300), error.value, true);
        if (say === "over") return "over";
        if (say === "next") return "done";
        if (say === "again") return this.repeat(this.stuck);
        this.row.right = [...this.row.right, error.value];
        return this.repeat(this.stuck);
      }
      return this.different(error.message);
    }
  }

  private async different(why: string): Promise<Went> {
    const { task } = this, sent = this.row.sent || !!task.current?.sending;
    if (++this.repairs > REPAIRS) {
      if (sent) return await task.itemEnds("check", why) ? "done" : "over";
      const say = await asks(task, this.web, this.w, why, undefined, true);
      if (say === "over") return "over";
      if (say === "next") return "done";
      this.repairs = 1;
    }
    const list = this.way!.steps.map((s, i) => `${i + 1}. ${this.row.said(s)}${s.do === "submit" ? " (submit)" : ""}${i < this.stuck ? " — done" : i === this.stuck ? ` — DID NOT WORK: ${why}` : ""}`).join("\n");
    const before = this.row;
    this.row = new Row(task, this.web, this.lang, this.values, true);
    this.row.after(before);
    this.row.watch = task.watch;
    return { note: `${this.table()}\n\nThese steps were recorded in an earlier row. In this row PKM stopped at step ${this.stuck + 1}:\n${list}\n\n${sent
      ? "The submit was pressed already, once and for all: do not submit. Only look whether it worked, and call done with proof, or with status check if the page does not say it."
      : "Look at the page. Do with web what gets past this step, and give resume: the number of the step where the list goes on (the same number if something was only in the way). PKM then does the rest itself. What must be right stays as it is."}` };
  }

  /** What the model sees now: its ids mean these elements, also when the page has drawn others in their place by then. */
  looked(page: Page) { this.page = new Map(page.elements.map(e => [e.ref, e])); }
  private page = new Map<string, Element>();
  private verify: Verify | null = null;

  /** Steps of the model. What came of them, for the model; or the row is over. */
  async teach(raw: unknown, resume: unknown, aim?: unknown): Promise<Went | { text: string }> {
    return this.taught(Array.isArray(raw) && raw.length ? readSteps(raw, this.columns, true).map(s => s.id && this.page.has(s.id) ? { ...s, found: this.page.get(s.id) } : s) : [], resume, aim);
  }

  /** The same on the screen. Null: something in it cannot be repeated; it is done as in any task, and the next row needs the model again. */
  async act(actions: Raw[], tree: TreeView, title: string, aim?: unknown): Promise<Went | { text: string } | null> {
    const nodes = tree.lines.map(l => l.node) as unknown as Node[], steps = stepsOf(actions, id => { const n = tree.find(id.split("@")[0]); return n ? elementOf(n as unknown as Node, nodes, title) : undefined; });
    if (!steps) { this.loose = true; return null; }
    return this.taught(steps, actions.findLast(a => a.resume !== undefined)?.resume, aim);
  }
  private loose = false;
  /** It was told what is missing in this row. */
  private told = false;

  private async taught(plan: Step[], resume: unknown, aim: unknown): Promise<Went | { text: string }> {
    // What gets past a step that did not fit serves the purpose of that step, in another way.
    const at = this.way && this.stuck >= 0 ? this.way.steps[this.stuck] : undefined, node = at?.node ?? randomUUID().slice(0, 8), purpose = at?.aim ?? hole(clean(aim, 200), this.values);
    const steps = plan.map(s => ({ ...s, node, ...(purpose ? { aim: purpose } : {}) }));
    let text = "completed";
    if (steps.length) {
      if (this.row.sent && steps.some(s => s.do === "submit")) return { text: "not done: the submit of this row was pressed already; it is never pressed again. Look whether it worked" };
      // What it wanted to enter and did not get done is said once more before anything is sent. If it submits all the same, the user sees it.
      const enters = steps.map(s => forRow(s, this.values)).map(s => ENTERS.has(s.do) ? { say: this.row.said(s), name: s.name, value: s.with ?? s.option ?? s.file } : null);
      const open = (done: typeof enters) => this.row.lost.filter(l => !done.some(e => e && (e.value !== undefined && e.value === l.value || !!e.name && e.name === l.name)));
      if (!this.told && steps.some(s => s.do === "submit") && open(enters).length) {
        this.told = true;
        return { text: `not submitted: a step before it failed, so this was not done: ${open(enters).map(l => l.say).join("; ")}. Do it first (look at the page). If the row is right without it, submit again: the user is shown what is missing` };
      }
      try { await this.row.run(steps); this.row.lost = open(enters); } catch (error) {
        const { done } = this.row;
        this.row.lost = [...open(enters.slice(0, done)), ...enters.slice(done).filter(e => e !== null).filter(e => !this.row.lost.some(l => l.say === e.say))];
        this.told = false;
        if (this.task.final || error instanceof Over) return "over";
        if (error instanceof Theirs) return await this.task.itemEnds("done", this.w.byUser) ? "done" : "over";
        if (!(error instanceof Different)) throw error;
        if (error.refused || error.broke && ++this.broke > 2) return await this.task.itemEnds("failed", error.message) ? "done" : "over";
        return { text: `${error.message}. Done: ${this.row.done} of ${steps.length} steps. ${this.row.sent ? "The submit WAS pressed: never do it again; look whether it worked" : "The step that failed was not done; look at the page and go on from there"}` };
      }
      if (this.row.over) {
        this.way = { site: this.web!.plan.url, columns: this.columns, steps: [...this.stuck >= 0 ? this.way!.steps.slice(0, this.stuck) : [], ...this.row.kept] };
        return this.saved();
      }
      if (this.row.sent) await this.row.settles(); else await this.row.rests();
      if (this.row.sent) text = "completed. The submit was pressed: look what the page says now, then call done with proof";
    }
    const k = Number(resume);
    if (!this.way || this.stuck < 0 || !Number.isInteger(k)) return { text };
    if (k < 1 || k > this.way.steps.length || k - 1 < this.stuck) return { text: `${text}; resume must be ${this.stuck + 1} to ${this.way.steps.length}` };
    this.learn(k - 1);
    return this.repeat(this.stuck + this.row.kept.length);
  }

  /** What the model did stands where the step was that did not fit; the list goes on at `to`. */
  private learn(to: number) {
    const { steps } = this.way!, old = steps.slice(this.stuck, to), now = this.row.kept;
    // The same thing done in another place: both ways are tried from now on. Something that was only in the way: when it is there.
    const alike = old.length === now.length && old.every((s, i) => s.do === now[i].do);
    const put = alike ? now.map((s, i) => ({ ...s, ...(s.signs || old[i].signs ? { signs: [...s.signs ?? [], ...old[i].signs ?? []].slice(0, 4) } : {}) })) : old.length ? now : now.map(s => ({ ...s, maybe: true }));
    this.way = { ...this.way!, steps: [...steps.slice(0, this.stuck), ...put, ...steps.slice(to)] };
  }

  /** The model says how the row went. `proof`: words of the page. A text: not accepted. */
  async finish(status: string, summary: string, proof: unknown): Promise<Went | { text: string }> {
    const { row, task } = this;
    if (status !== "done") return await task.itemEnds(status === "check" || row.sent ? "check" : "failed", summary) ? "done" : "over";
    const said = clean(proof, 300);
    if (task.record.job!.save) return this.wrong >= 3 ? await task.itemEnds("failed", this.w.noFile) ? "done" : "over" : this.no("not accepted: no file was saved in this row. Press what gives the file with do: download, or call done with status failed and say why it cannot be done");
    // It said so three times, and nobody saw it: not done, or to check when something was sent.
    if (this.wrong >= 3) return await task.itemEnds(row.pressed ? "check" : "failed", this.w.unseen) ? "done" : "over";
    if ((row.tried || this.way?.steps.some(s => s.do === "submit")) && !row.pressed) return this.no("not accepted: nothing was submitted in this row. Do the rest of it, or call done with status failed and say why it cannot be done");
    if (!said) return this.no(row.sent ? "not accepted: the submit was pressed, and nobody knows yet whether it worked. Call done with proof: words of the page that say so; or with status check"
      : "not accepted without proof: give words that are there now, that were not there when the row began, and that are about this row");
    const page = await row.now();
    if (task.final) return "over";
    let line = summary, got: string | undefined;
    const kept = [...row.kept];
    if (!page || !("text" in page)) return this.no("not accepted: the page cannot be read now");
    const pattern = proofOf(said, this.values), found = row.proven(page.text, pattern);
    if (!found) return this.no(`not accepted: “${said}” is not in the page's text now, or it stood there before the submit, or it could be about any row. Give words that are in the page now with a value of this row or a number of its own (web with read: true shows them); if it does not say that it worked, call done with status check`);
    [line, got] = [found.line, found.got];
    const at = this.way && this.stuck >= 0 ? this.way.steps.findLast(s => s.proof) : undefined;
    const last = kept.at(-1) ?? this.way?.steps.at(-1);
    kept.push({ ...(last?.node ? { node: last.node, ...(last.aim ? { aim: last.aim } : {}) } : {}), do: "expect", proof: true, text: pattern, say: this.w.readBack, ...(at ? { or: [at.text!, ...at.or ?? []].filter(t => t !== pattern).slice(0, 4) } : {}) });
    row.worked(line, got);
    const before = this.stuck >= 0 ? this.way!.steps.slice(0, this.stuck) : [];
    const result = clean(/^(.*?)\*/.exec(kept.at(-1)?.text ?? "")?.[1].split(/[.;!。；]/).pop()?.replace(/[\s:：#=]+$/, ""), 40);
    // What nobody can repeat is done by the model for each row.
    if (this.loose) { [this.way, this.loose] = [null, false]; return this.over(line, got ?? ""); }
    this.way = { site: this.web?.plan.url ?? "app://", columns: this.columns, steps: [...before, ...kept], ...(got && result ? { result } : this.way?.result ? { result: this.way.result } : {}) };
    return this.over(line, got ?? "");
  }

  private no(text: string) { this.wrong++; return { text }; }

  private async over(line: string, got: string): Promise<Went> {
    const job = this.task.record.job!;
    if (got) { this.task.current!.got = got; job.result ??= this.way?.result; }
    this.seen = true;
    // Kept only when a whole row went through with it.
    if (this.way) this.keep(this.way);
    return await this.task.itemEnds("done", line) ? "done" : "over";
  }
}
