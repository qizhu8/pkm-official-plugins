/**
 * What a model was shown: each picture and the list of elements beside it, what it read there, what it answered and what came of that. On this
 * computer only, in the plugin's own folder, for some days and up to some size (Settings); the user looks through it, takes what they need and
 * deletes the rest. What was typed is not in it.
 *
 * One folder for each task: run.json (which task), and for each call of the model 0001.json and 0001.jpg.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";

const MOST = 400, UNDO_MS = 10_000;
export interface Look { n: number; at: number; window: string; /** What the picture shows, in words. */ shows?: string; text: string; picture?: { width: number; height: number; bytes: number }; answer?: string; outcome?: string; model?: string;
  /** What had been done just before it. */ step?: string; /** What the model read there, and for which of the task's numbered checks. */ read?: string; check?: number;
  /** The very same picture as that one: it is stored once. */ same?: number; /** Nearly nothing in it is different from the picture before. */ like?: boolean;
  /** More than the window of the task. */ whole?: boolean; /** Not of the window: many buttons and what each does. */ sheet?: boolean }
export interface Run { task: string; title: string; goal: string; at: number; app?: string; /** Who started the task; and whether the user lets them see its pictures. */ asker?: string; /** As the user knows them. */ askerName?: string; shared?: boolean; /** They asked for the pictures then; the user said no then. */ asks?: number; refused?: number; /** Kept until the user deletes it. */ keep?: boolean }
export interface Listed extends Run { pictures: number; bytes: number }

const folder = (ctx: PluginContext) => path.join(ctx.dataDir, "seen");
const bin = (ctx: PluginContext) => path.join(folder(ctx), ".bin");
/** Of this plugin's making only: an id is never a way to another folder. */
const of = (ctx: PluginContext, task: string) => { if (!/^[\w-]{8,64}$/.test(task)) throw new Error("no such task"); return path.join(folder(ctx), task); };
const file = (n: number, end: string) => `${String(Math.floor(Number(n))).padStart(4, "0")}.${end}`;
const save = (at: string, value: unknown) => writeFile(at, JSON.stringify(value), { mode: 0o600 });
const names = (dir: string) => readdir(dir).catch(() => [] as string[]);

/** An answer of the model without what it types. */
export function answerWithout(name: string, args: any): string {
  const hidden = (v: unknown): unknown => Array.isArray(v) ? v.map(hidden) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ["text", "value", "to"].includes(k) && typeof x === "string" ? `(${x.length} characters)` : hidden(x)])) : v;
  return `${name} ${JSON.stringify(hidden(args))}`.slice(0, 6000);
}

/** The numbered checks of a goal: "1. Is it 40 mm wide? 2. How many parts?" */
export function checksOf(goal: string): Array<{ n: number; text: string }> {
  const at = [...goal.matchAll(/(^|\s)\(?(\d{1,2})[.):、：]\s*(?=\D)/g)], out: Array<{ n: number; text: string }> = [];
  for (const [i, m] of at.entries()) {
    if (Number(m[2]) !== out.length + 1) continue;
    const next = at.slice(i + 1).find(x => Number(x[2]) === out.length + 2);
    out.push({ n: out.length + 1, text: goal.slice(m.index! + m[0].length, next?.index).split("\n")[0].trim().slice(0, 160) });
  }
  return out.length > 1 ? out : [];
}
/** "2: it has 12 parts" → check 2. */
export function readOf(text: string, checks: Array<{ n: number }>): { read?: string; check?: number } {
  const m = /^\s*(?:check\s*|#)?\(?(\d{1,2})[.):、：]\s*(?=\D)/i.exec(text), n = Number(m?.[1]);
  return !text.trim() ? {} : m && checks.some(c => c.n === n) ? { read: text.slice(m[0].length).trim(), check: n } : { read: text.trim() };
}

export class Seen {
  private n = 0;
  private run: Run;
  private begun = false;
  private checks: Array<{ n: number }>;
  /** Pictures by what is in them; and of which frame the last one was. */
  private had = new Map<string, number>();
  private last = -1;
  constructor(private readonly ctx: PluginContext, private readonly on: boolean, about: Run) {
    this.run = about;
    this.checks = checksOf(about.goal);
  }
  /** The user lets whoever asked for the task look at its pictures. */
  async share() { this.run.shared = true; if (this.begun) await this.write(); }
  private async write() {
    const dir = of(this.ctx, this.run.task);
    await mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => undefined);
    // What he chose on the page meanwhile stays.
    const now = await about(this.ctx, this.run.task);
    await save(path.join(dir, "run.json"), { ...this.run, ...(now?.keep ? { keep: true } : {}), ...(now?.shared ? { shared: true } : {}) }).catch(() => undefined);
  }
  /** One call of the model; what came of it is added with the returned function. A full disk is no reason to stop the task. */
  async keep(look: Omit<Look, "n" | "at" | "read" | "check" | "same" | "like"> & { read?: string }, jpeg?: Buffer, frame?: { seq: number; like?: number[] }): Promise<(outcome: string) => Promise<void>> {
    if (!this.on || this.n >= MOST) return async () => undefined;
    const n = ++this.n, dir = of(this.ctx, this.run.task), app = look.window.split(" — ")[0];
    const { read, ...rest } = look, all: Look = { n, at: Date.now(), ...rest, text: look.text.slice(0, 40_000), ...readOf(read ?? "", this.checks) };
    const write = () => save(path.join(dir, file(n, "json")), all).catch(error => this.ctx.log.warn(`what the model saw: ${(error as Error).message}`));
    if (!this.begun || !this.run.app && app) { this.begun = true; if (app) this.run.app = app; await this.write(); }
    if (jpeg) {
      const key = createHash("sha256").update(jpeg).digest("base64"), same = this.had.get(key);
      if (same) all.same = same; else { this.had.set(key, n); await writeFile(path.join(dir, file(n, "jpg")), jpeg, { mode: 0o600 }).catch(() => undefined); }
      if (!look.sheet && this.last >= 0 && (frame?.seq === this.last || frame?.like?.includes(this.last))) all.like = true;
      this.last = look.sheet ? -1 : frame?.seq ?? -1;
    }
    await write();
    return async outcome => { all.outcome = outcome.slice(0, 4000); await write(); };
  }
}

const about = async (ctx: PluginContext, task: string): Promise<Run | null> => { try { return JSON.parse(await readFile(path.join(of(ctx, task), "run.json"), "utf8")) as Run; } catch { return null; } };
export async function looks(ctx: PluginContext, task: string): Promise<Look[]> {
  const dir = of(ctx, task), all = (await names(dir)).filter(n => /^\d{4}\.json$/.test(n)).sort();
  return (await Promise.all(all.map(async n => { try { return JSON.parse(await readFile(path.join(dir, n), "utf8")) as Look; } catch { return null; } }))).filter(l => l !== null);
}
export async function pathOf(ctx: PluginContext, task: string, n: number): Promise<string> {
  const dir = of(ctx, task), look = JSON.parse(await readFile(path.join(dir, file(n, "json")), "utf8")) as Look;
  return path.join(dir, file(look.same ?? look.n, "jpg"));
}
export const picture = async (ctx: PluginContext, task: string, n: number) => readFile(await pathOf(ctx, task, n));

/** All tasks of which something is kept, the newest first. `record`: what is known of one from before run.json. */
export async function runs(ctx: PluginContext, record?: (task: string) => Promise<{ goal: string; createdAt: number } | undefined>): Promise<Listed[]> {
  const out = await Promise.all((await names(folder(ctx))).filter(n => /^[\w-]{8,64}$/.test(n)).map(async task => {
    const dir = of(ctx, task), files = await names(dir), sizes = await Promise.all(files.map(f => stat(path.join(dir, f)).then(s => s.size, () => 0)));
    if (!files.length) return null;
    const run = await about(ctx, task), old = run ? undefined : await record?.(task);
    return { ...(run ?? { task, title: old?.goal ?? "", goal: old?.goal ?? "", at: old?.createdAt ?? (await stat(dir)).mtimeMs }), pictures: files.filter(f => f.endsWith(".jpg")).length, bytes: sizes.reduce((a, b) => a + b, 0) };
  }));
  return out.filter(r => r !== null).sort((a, b) => b.at - a.at);
}
export async function keepRun(ctx: PluginContext, task: string, keep: boolean, old?: { goal: string; createdAt: number }) {
  const run = await about(ctx, task) ?? (old ? { task, title: old.goal, goal: old.goal, at: old.createdAt } : null);
  if (!run) throw new Error("no such task");
  await save(path.join(of(ctx, task), "run.json"), { ...run, keep });
}

/** Whether whoever asked for the task may see its pictures (`shared`), or that they ask for it. */
export async function shareRun(ctx: PluginContext, task: string, change: Pick<Run, "shared" | "asks" | "refused">): Promise<Run> {
  const run = await about(ctx, task);
  if (!run?.asker) throw new Error("nobody else asked for this task");
  const next = { ...run, asks: undefined, ...change };
  await save(path.join(of(ctx, task), "run.json"), next);
  return next;
}

/** Too old, or too much: the oldest first. What he keeps and what works now stays. */
export async function tidySeen(ctx: PluginContext, limit: { days: number; bytes: number }, busy: (task: string) => boolean) {
  const old = Date.now() - limit.days * 86_400_000, all = await runs(ctx);
  let total = all.reduce((sum, r) => sum + r.bytes, 0);
  for (const r of all.reverse()) {
    if (r.keep || busy(r.task) || r.at >= old && total <= limit.bytes) continue;
    await rm(of(ctx, r.task), { recursive: true, force: true }).catch(() => undefined);
    total -= r.bytes;
  }
}

// ---- deleting: out of sight at once, gone after ten seconds ----

const timers = new Map<string, NodeJS.Timeout>();
export const emptyBin = (ctx: PluginContext) => rm(bin(ctx), { recursive: true, force: true }).catch(() => undefined);
/** `pictures`: only these of the task; without it everything that was kept of it. */
export async function remove(ctx: PluginContext, what: Array<{ task: string; pictures?: number[] }>): Promise<{ undo: string; ms: number }> {
  const undo = randomUUID(), to = path.join(bin(ctx), undo);
  await mkdir(to, { recursive: true, mode: 0o700 });
  for (const { task, pictures } of what) {
    const dir = of(ctx, task);
    if (!pictures) { await rename(dir, path.join(to, task)).catch(() => undefined); continue; }
    const all = await looks(ctx, task), files = new Set(all.filter(l => pictures.includes(l.n)).map(l => l.same ?? l.n));
    await mkdir(path.join(to, task), { recursive: true });
    for (const n of files) await rename(path.join(dir, file(n, "jpg")), path.join(to, task, file(n, "jpg"))).catch(() => undefined);
  }
  const timer = setTimeout(() => { timers.delete(undo); void rm(to, { recursive: true, force: true }).catch(() => undefined); }, UNDO_MS + 2000);
  timer.unref?.();
  timers.set(undo, timer);
  return { undo, ms: UNDO_MS };
}
export async function putBack(ctx: PluginContext, undo: string): Promise<string[]> {
  if (!timers.has(undo)) throw new Error("it is too late: this is deleted");
  clearTimeout(timers.get(undo));
  timers.delete(undo);
  const from = path.join(bin(ctx), undo), tasks = await names(from);
  for (const task of tasks) {
    if (await stat(of(ctx, task)).catch(() => null)) for (const f of await names(path.join(from, task))) await rename(path.join(from, task, f), path.join(of(ctx, task), f)).catch(() => undefined);
    else await rename(path.join(from, task), of(ctx, task));
  }
  await rm(from, { recursive: true, force: true }).catch(() => undefined);
  return tasks;
}
/** Which of these have a picture that is still there. */
export async function stillThere(ctx: PluginContext, task: string): Promise<(l: Look) => boolean> {
  const files = new Set(await names(of(ctx, task)));
  return l => !!l.picture && files.has(file(l.same ?? l.n, "jpg"));
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Everything, or only these pictures, in one page that needs nothing else: to read, and to hand on. `facts`: about the task and this computer. */
export async function onePage(ctx: PluginContext, task: string, title: string, said: string, facts: unknown, only?: number[]): Promise<string> {
  const parts = await Promise.all((await looks(ctx, task)).filter(l => !only || only.includes(l.n)).map(async l => {
    const jpeg = l.picture ? await picture(ctx, task, l.n).catch(() => null) : null, head = `<h2>${l.n} · ${esc(l.step ?? l.window)}</h2>${l.read ? `<p><b>${esc(l.read)}</b></p>` : ""}${jpeg ? `<img src="data:image/jpeg;base64,${jpeg.toString("base64")}">` : ""}`;
    return only ? `<section>${head}</section>` : `<section>${head}<p>${esc(new Date(l.at).toLocaleTimeString())} · ${esc(l.window)}${l.shows ? ` · ${esc(l.shows)}` : ""}</p><details><summary>Text</summary><pre>${esc(l.text)}</pre></details><pre>${esc(l.answer)}</pre><pre>→ ${esc(l.outcome)}</pre></section>`;
  }));
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>body{font:14px system-ui;margin:24px;max-width:1100px}img{max-width:100%;border:1px solid #888}pre,.said{white-space:pre-wrap;overflow-wrap:anywhere}section{border-top:1px solid #888;margin-top:24px}</style><h1>${esc(title)}</h1><p class="said">${esc(said)}</p>${only ? "" : `<details><summary>Facts</summary><pre>${esc(JSON.stringify(facts, null, 1))}</pre></details>`}${parts.join("")}`;
}
