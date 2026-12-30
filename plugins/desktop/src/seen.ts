/**
 * What a model was shown: each picture and the list of elements beside it, what it answered and what came of that. On this computer only, in the
 * plugin's own folder, for three days; when a task went wrong the user can look at it, and hand it on as one file. What was typed is not in it.
 */
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";

const DAYS = 3, MOST = 400;
export interface Look { n: number; at: number; window: string; /** What the picture shows, in words. */ shows?: string; text: string; picture?: { width: number; height: number; bytes: number }; answer?: string; outcome?: string; model?: string }

const folder = (ctx: PluginContext) => path.join(ctx.dataDir, "seen");
/** Of this plugin's making only: an id is never a way to another folder. */
const of = (ctx: PluginContext, task: string) => { if (!/^[\w-]{8,64}$/.test(task)) throw new Error("no such task"); return path.join(folder(ctx), task); };
const file = (n: number, end: string) => `${String(n).padStart(4, "0")}.${end}`;

/** An answer of the model without what it types. */
export function answerWithout(name: string, args: any): string {
  const hidden = (v: unknown): unknown => Array.isArray(v) ? v.map(hidden) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ["text", "value", "to"].includes(k) && typeof x === "string" ? `(${x.length} characters)` : hidden(x)])) : v;
  return `${name} ${JSON.stringify(hidden(args))}`.slice(0, 6000);
}

export class Seen {
  private n = 0;
  constructor(private readonly ctx: PluginContext, private readonly task: string, private readonly on: boolean) {}
  /** One call of the model; what came of it is added with the returned function. A full disk is no reason to stop the task. */
  async keep(look: Omit<Look, "n" | "at">, jpeg?: Buffer): Promise<(outcome: string) => Promise<void>> {
    if (!this.on || this.n >= MOST) return async () => undefined;
    const n = ++this.n, dir = of(this.ctx, this.task), all: Look = { n, at: Date.now(), ...look, text: look.text.slice(0, 40_000) };
    const write = () => writeFile(path.join(dir, file(n, "json")), JSON.stringify(all), { mode: 0o600 }).catch(error => this.ctx.log.warn(`what the model saw: ${(error as Error).message}`));
    await mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => undefined);
    if (jpeg) await writeFile(path.join(dir, file(n, "jpg")), jpeg, { mode: 0o600 }).catch(() => undefined);
    await write();
    return async outcome => { all.outcome = outcome.slice(0, 4000); await write(); };
  }
}

export async function looks(ctx: PluginContext, task: string): Promise<Look[]> {
  const dir = of(ctx, task), names = (await readdir(dir).catch(() => [] as string[])).filter(n => /^\d{4}\.json$/.test(n)).sort();
  return (await Promise.all(names.map(async n => { try { return JSON.parse(await readFile(path.join(dir, n), "utf8")) as Look; } catch { return null; } }))).filter(l => l !== null);
}
export const picture = (ctx: PluginContext, task: string, n: number) => readFile(path.join(of(ctx, task), file(Math.floor(Number(n)), "jpg")));

/** Those older than three days. */
export async function tidySeen(ctx: PluginContext) {
  const old = Date.now() - DAYS * 86_400_000;
  for (const name of await readdir(folder(ctx)).catch(() => [] as string[])) {
    const at = path.join(folder(ctx), name);
    if (((await stat(at).catch(() => null))?.mtimeMs ?? Infinity) < old) await rm(at, { recursive: true, force: true }).catch(() => undefined);
  }
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Everything in one page that needs nothing else: to read, and to hand on. `facts`: about the task and this computer. */
export async function onePage(ctx: PluginContext, task: string, title: string, facts: unknown): Promise<string> {
  const parts = await Promise.all((await looks(ctx, task)).map(async l => {
    const jpeg = l.picture ? await picture(ctx, task, l.n).catch(() => null) : null;
    return `<section><h2>${l.n} · ${esc(new Date(l.at).toLocaleTimeString())} · ${esc(l.window)}</h2>${jpeg ? `<p>${esc(l.shows)}</p><img src="data:image/jpeg;base64,${jpeg.toString("base64")}">` : "<p>No picture</p>"}<details><summary>Text</summary><pre>${esc(l.text)}</pre></details><pre>${esc(l.answer)}</pre><pre>→ ${esc(l.outcome)}</pre></section>`;
  }));
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>body{font:14px system-ui;margin:24px;max-width:1100px}img{max-width:100%;border:1px solid #888}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{border-top:1px solid #888;margin-top:24px}</style><h1>${esc(title)}</h1><details open><summary>Facts</summary><pre>${esc(JSON.stringify(facts, null, 1))}</pre></details>${parts.join("")}`;
}
