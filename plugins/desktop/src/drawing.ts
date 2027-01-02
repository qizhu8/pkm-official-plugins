/**
 * The drawing engine as Actions of PKM: `read_picture` (a file, the clipboard, or a name that is looked up), `draw_picture` and `check_drawing` (how like it
 * is, and what is missing drawn once more). They do in any Recipe, for any agent and in a task what picture.ts does; none of them has a way of its own.
 * With the run they belong to they say how far they are, end at the next stroke when asked, and go on with what is missing.
 */
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { CallInfo, PluginContext } from "@pkm/sdk";
import type { DesktopTask } from "./desktop.js";
import { fetchPicture, findPictures, tidy } from "./give.js";
import type { Gains } from "./gained.js";
import type { HelperLink } from "./link.js";
import { type OwnHands, Refusal } from "./own.js";
import { drawPicture, type Drawn, goodEnough, keepWidths, type Tools, toolsOf, WAYS, wrongText } from "./picture.js";
import { clean } from "./request.js";
import { manual, idOf } from "./store.js";
import { fill, type Lang, words } from "./text.js";

interface RunOf { id: string; work: string; goesOn: boolean }
interface Args { picture?: string; number?: number; program?: string; way?: typeof WAYS[number]; seconds?: number; repair?: number; goes_on?: boolean; more?: boolean; /** Where the drawing is kept as a png. */ file?: string; tools?: Tools; task?: string; $run?: RunOf }
export interface DrawingHost {
  /** What is found out about a program is kept here. */ gains?: Gains;
  ctx(): PluginContext; lang(): Lang;
  /** A helper for a moment, outside of any task. */ helper<T>(use: (link: HelperLink) => Promise<T>): Promise<T>;
  find(task: string): DesktopTask;
  /** A session of a caller's own hands that is open, else null. */ open(): DesktopTask | null;
  begin(goal: string, program: string, info: CallInfo | null): Promise<DesktopTask>;
  hands(task: DesktopTask): OwnHands | undefined;
  finished(run: string, output: Record<string, unknown>): Promise<boolean>;
  /** What a run of which PKM saw the beginning is remembered by; null: it is over. */ keep(run: RunOf, open: boolean): Promise<void>;
}
/** What the caller hears when it did not work; `code` is one of the card's reasons. */
class Not extends Error { constructor(readonly code: string, message: string, readonly more: Record<string, unknown> = {}) { super(message); } }
const TOLD_MS = 2000, PAPER = "drawing:paper:";

/** So long each way takes when nobody says: a sketch is there soon, colours cover the whole paper. */
const DRAWS_S = { sketch: 60, dots: 180, outlines: 180, close: 180 };
export class Drawing {
  private readonly works = new Map<string, { task: string; started: boolean }>();
  constructor(private readonly host: DrawingHost) {}

  /** `picture`: the path of a file, "clipboard", or the name of a picture. The file it is in afterwards, and what it is. */
  async read(args: Args): Promise<Record<string, unknown>> {
    try {
      const ctx = this.host.ctx(), what = String(args.picture ?? "").trim(), size = (file: string) => this.host.helper(l => l.request<{ width: number; height: number }>("paint.read", { path: file }, 30_000));
      if (!what) throw new Not("input", "which picture: a file, \"clipboard\", or its name?");
      if (/^clipboard$/i.test(what) || /^剪贴板$/.test(what)) {
        const dir = path.join(ctx.dataDir, "given"), file = path.join(dir, `${randomUUID().slice(0, 16)}.png`);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        const r = await this.host.helper(l => l.request<{ width: number; height: number }>("paint.read", { clipboard: true, save: file }, 15_000)).catch(e => { throw new Not("no-picture", (e as Error).message); });
        await tidy(dir);
        return { file, title: "", by: "", source: "", width: r.width, height: r.height, others: [] };
      }
      if (/[\\/]|\.(png|jpe?g)$/i.test(what)) {
        const r = await size(what).catch(e => { throw new Not("no-picture", (e as Error).message); });
        return { file: what, title: path.win32.basename(what), by: "", source: "", width: r.width, height: r.height, others: [] };
      }
      const all = await findPictures(what, this.host.lang()).catch(e => { throw new Not("network", (e as Error).message); }), f = all[Math.max(1, Math.round(args.number ?? 1)) - 1];
      if (!f) throw new Not("no-picture", `no free picture called “${clean(what, 80)}” was found on Wikipedia`);
      const file = await fetchPicture(ctx, f).catch(e => { throw new Not("network", (e as Error).message); }), r = await size(file);
      return { file, title: f.title, by: f.by ?? "", source: f.page, width: r.width, height: r.height, others: all.filter(x => x !== f).map(x => x.title).slice(0, 7) };
    } catch (error) { return this.failed(error); }
  }
  private failed(error: unknown, more: Record<string, unknown> = {}) { const e = error as Error; return { ...more, ...(e instanceof Not ? e.more : {}), $failed: { code: e instanceof Not ? e.code : e instanceof Refusal && /^(covered|needs-ok|input)$/.test(e.code) ? e.code : "different", message: e.message } }; }

  draw(args: Args, info: CallInfo | null) { return this.followed(args, info, "draw"); }
  /** How like it is; with `repair` seconds what is missing is drawn, too. */
  check(args: Args, info: CallInfo | null) { return this.followed(args, info, "check"); }

  private async followed(args: Args, info: CallInfo | null, what: "draw" | "check"): Promise<Record<string, unknown>> {
    const run = args.$run;
    if (!run) return this.work(args, info, what);
    // It may take longer than one call may.
    void this.work(args, info, what).then(out => this.host.finished(run.id, out)).catch(error => this.host.ctx().log.warn(`drawing: ${(error as Error).message}`));
    return { $goesOn: true };
  }

  private async work(args: Args, info: CallInfo | null, what: "draw" | "check"): Promise<Record<string, unknown>> {
    const { host } = this, ctx = host.ctx(), run = args.$run, w = words(host.lang()).picture;
    let task: DesktopTask | null = null, started = false;
    try {
      const picture = String(args.picture ?? "").trim(), program = clean(args.program, 120), name = clean(path.win32.basename(picture), 80);
      if (!picture) throw new Not("input", "which picture: the path of a file (read_picture finds one)");
      const to = String(args.file ?? "").trim(), kept = path.join(ctx.dataDir, "drawings"), save = to || path.join(kept, `${randomUUID().slice(0, 16)}.png`);
      if (to && !(/\.png$/i.test(to) && (path.win32.isAbsolute(to) || path.posix.isAbsolute(to)))) throw new Not("input", "file: the whole path of a .png");
      if (!to) { await mkdir(kept, { recursive: true, mode: 0o700 }); await tidy(kept); }
      const before = run && this.works.get(run.work), alive = before && host.open()?.id === before.task ? host.open() : null;
      task = alive ?? (args.task ? host.find(args.task) : host.open());
      started = !!alive && before!.started;
      if (!task) {
        if (!program) throw new Not("input", "in which program?");
        task = await host.begin(fill(what === "draw" || args.repair ? w.goal : w.checks, { what: name, app: program }), program, info);
        started = true;
        while (task.state === "needs-grant") await task.waitChange(1000);
        if (task.final) throw new Not("needs-ok", "the user did not allow it");
      }
      if (run) { this.works.set(run.work, { task: task.id, started }); await host.keep(run, true); }
      const mine = host.hands(task);
      // In a task of PKM's own model the window it works in is in front already.
      if (mine && program) await mine.front(program);
      // What stands there from a run that was cut off is part of this drawing.
      const goesOn = args.goes_on === true || run?.goesOn === true || !!alive, repair = Math.min(600, Math.max(0, Math.round(args.repair ?? 0)));
      const seconds = what === "check" ? repair : args.seconds ?? DRAWS_S[(args.way ?? "dots") as keyof typeof DRAWS_S] ?? 180, stop = new AbortController();
      const told = run && seconds ? this.tell(run, seconds, fill(w.draws, { what: name }), stop) : null;
      let r: Drawn;
      try {
        const app = program || (await task.inFront())?.window.app || "", step = task.begins(fill(what === "draw" ? w.draws : repair ? w.repairs : w.looks, { what: name }), what === "draw" ? "draw_picture" : "check_drawing", false);
        const paper = (await ctx.store.get<number[]>(`${PAPER}${idOf(app)}`).catch(() => null))?.value ?? undefined;
        const book = app ? await manual(host.ctx(), idOf(app)).catch(() => null) : null;
        r = await task.timed("act", drawPicture(task, { picture, paper, way: args.way, seconds, tools: args.tools, goesOn: goesOn || what === "check", fresh: what === "draw" && !goesOn, only: what === "check" && !repair ? "compare" : undefined, save, signal: stop.signal }, book));
        task.stepEnds(step, r.ok ? undefined : r.why);
        await keepWidths(ctx, idOf(r.app ?? app), book, { ...toolsOf(book), ...args.tools }, r).catch(error => ctx.log.warn(`the widths: ${(error as Error).message}`));
        if (r.paper) await ctx.store.commit({ changes: [{ key: `${PAPER}${idOf(r.app ?? app)}`, value: r.paper }] }).catch(() => undefined);
      } finally { told?.(); }
      const out = { like: r.like ?? r.lines ?? 0, most: r.most ?? 100, good: r.ok && goodEnough(r), bare: r.bare ?? 0, strokes: r.strokes ?? 0, seconds: Math.round(r.seconds ?? 0), way: r.way ?? "dots", program: r.app ?? program, ...(r.file ? { drawing: r.file } : {}), $changed: [...(r.strokes ? [program || r.app || name] : []), ...(to && r.file ? [r.file] : [])] };
      if (r.stopped) return { ...out, $failed: { code: "stopped", message: "it was stopped; what stands on the paper stays" } };
      if (!r.ok) throw new Not(r.used ? "paper-used" : task.final ? "needs-ok" : "different", r.why ?? "it did not work", { ...out, ...(r.used ? { $next: [{ choice: "draw-over", with: { goes_on: true } }] } : {}) });
      if (run) { this.works.delete(run.work); await host.keep(run, false); }
      const off = wrongText(r, task.lang), says = `${fill(r.detail === undefined ? w.came : w.cameSeen, { what: name, like: r.detail ?? out.like, most: out.most, app: out.program })}${off ? ` ${fill(words(task.lang).picture.wrong.is, { what: off })}` : ""}`;
      // Another step of the same Recipe comes: the permission holds for it.
      if (started && !args.more || !started && args.more === false && mine) await task.end("done", says, says);
      return { ...out, summary: says };
    } catch (error) {
      if ((started || args.more === false && task && host.hands(task)) && task && !task.final) await task.end("failed", (error as Error).message);
      if (run) await host.keep(run, false).catch(() => undefined);
      return this.failed(error, { like: 0, most: 100, good: false, bare: 0, strokes: 0, seconds: 0, way: args.way ?? "dots", program: args.program ?? "" });
    }
  }
  /** Says how far it is while it draws, and hears when it is to stop. */
  private tell(run: RunOf, seconds: number, now: string, stop: AbortController): () => void {
    const from = Date.now(), ctx = this.host.ctx();
    let busy = false;
    const say = async () => {
      if (busy) return;
      busy = true;
      const r = await ctx.call<{ stop?: boolean; gone?: boolean }>("pkm.workflows", "automations.progress", { run: run.id, done: Math.min(seconds, Math.round((Date.now() - from) / 1000)), of: seconds, now }, { deadlineMs: 10_000 }).catch(() => null);
      busy = false;
      if (r?.stop || r?.gone) stop.abort();
    };
    void say();
    const timer = setInterval(() => void say(), TOLD_MS);
    return () => clearInterval(timer);
  }
}

/** The three as one Recipe of his. A plugin brings Actions, not Recipes: it is made with his click, and then it is his to change. */
export const PICTURE_RECIPE = {
  schema: "pkm.automation/v1",
  card: { name: "draw_picture_in_program", title: { en: "Draw a picture in a program", "zh-hans": "在程序里画一张图片" },
    about: { en: "Gets the picture, draws it stroke by stroke in the program, measures how like it is, and mends what is missing.", "zh-hans": "取得图片，在程序里一笔一笔画出来，量出有多像，并补上缺的部分。" }, version: "1.0",
    when: "Use this when the user wants a picture drawn by hand in a drawing program on the screen: a painting by its name, a file, or the one in the clipboard.",
    asks: ["draw Liberty Leading the People in Paint", "在画图里画《自由引导人民》", "draw the picture in the clipboard"],
    inputs: { type: "object", additionalProperties: false, required: ["picture", "program"], properties: {
      picture: { type: "string", minLength: 1, maxLength: 1000, title: "Picture", titles: { "zh-hans": "图片" }, description: "Its name, a file, or clipboard" },
      program: { type: "string", minLength: 1, maxLength: 120, title: "Program", titles: { "zh-hans": "程序" } },
      seconds: { type: "integer", minimum: 5, maximum: 3600, default: 60, title: "Seconds", titles: { "zh-hans": "秒数" } },
      way: { type: "string", enum: [...WAYS], default: "dots", title: "Way of drawing", titles: { "zh-hans": "画法" } } } },
    output: { type: "object", additionalProperties: false, required: ["like", "most", "good", "file"], properties: { like: { type: "number" }, most: { type: "number" }, good: { type: "boolean" }, file: { type: "string", kind: "file" } } },
    effects: ["read", "write-local"], again: "once" },
  steps: [
    { id: "find", title: "Get the picture", use: "read_picture@1", with: { picture: "$inputs.picture" } },
    { id: "draw", title: "Draw it", use: "draw_picture@1", with: { picture: "$steps.find.output.file", program: "$inputs.program", seconds: "$inputs.seconds", way: "$inputs.way", more: true } },
    { id: "mend", title: "Compare and mend", use: "check_drawing@1", with: { picture: "$steps.find.output.file", program: "$inputs.program", way: "$inputs.way", repair: 20, more: false } }],
  result: { like: "$steps.mend.output.like", most: "$steps.mend.output.most", good: "$steps.mend.output.good", file: "$steps.find.output.file" },
};
