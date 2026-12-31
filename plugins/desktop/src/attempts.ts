/**
 * "Attempts": everything Desktop Control did here, newest first: programs it learned by itself, what the user showed it, and tasks. Each learning run is
 * kept as a file of its own (the newest hundred); recordings (show/) and tasks (the store) stay where they are and are only listed. A run of an older
 * version, of which only the task is left, is read from the steps of that task.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { TaskRecord } from "./desktop.js";
import type { Item, Session } from "./explore.js";
import { type Say, sayOf } from "./known.js";
import { idOf } from "./store.js";

export interface Attempt {
  /** `learn:…`, `rec:…` or `task:…`. */ id: string; kind: "own" | "with" | "task"; /** The program, as its manual is called. */ app: string; program: string; what: string;
  state: "running" | "asks" | "done" | "failed" | "stopped"; say?: Say; at: number; ms?: number; /** As a whole number of nano credits; absent: nobody said. */ nano?: number;
  /** Of a learning run: functions tried and proven. */ tried?: number; proven?: number; of?: number; task?: string;
}
export interface Recorded { id: string; title: string; program: string; exe?: string; startedAt: number; endedAt: number | null; steps: number; kept: number }

const KEEP = 100, OVER = ["done", "stopped", "failed"], ID = /^[0-9a-f-]{8,60}$/i;
const folder = (ctx: PluginContext) => path.join(ctx.dataDir, "learn-runs");
let writing: Promise<unknown> = Promise.resolve();
/** As it is now; at most the newest hundred stay. */
export function keepRun(ctx: PluginContext, s: Session): Promise<void> {
  const text = JSON.stringify(s), next = writing.then(async () => {
    const dir = folder(ctx), file = path.join(dir, `${s.startedAt}-${s.id}.json`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(`${file}.new`, text, { mode: 0o600 });
    await rename(`${file}.new`, file);
    for (const old of (await files(ctx)).slice(KEEP)) await rm(path.join(dir, old), { force: true });
  });
  writing = next.catch(() => undefined);
  return next;
}
const files = async (ctx: PluginContext) => (await readdir(folder(ctx)).catch(() => [] as string[])).filter(f => /^\d+-.+\.json$/.test(f)).sort().reverse();
const one = async (ctx: PluginContext, file: string): Promise<Session | null> => { try { const s = JSON.parse(await readFile(path.join(folder(ctx), file), "utf8")) as Session; return Array.isArray(s.items) ? s : null; } catch { return null; } };
/** `live`: the one that works now; every other one without an end was cut off when PKM ended. */
export async function sessions(ctx: PluginContext, live?: Session | null): Promise<Session[]> {
  const all = (await Promise.all((await files(ctx)).map(f => one(ctx, f)))).filter(s => s !== null).filter(s => s.id !== live?.id);
  for (const s of all) if (!OVER.includes(s.state)) { s.state = "stopped"; s.why = "PKM ended"; for (const i of s.items) if (i.state === "trying") i.state = "expected"; }
  return [...(live ? [live] : []), ...all].sort((a, b) => b.startedAt - a.startedAt);
}

/** A learning run of which only its task is left: each function was a step called “Program: function”. */
export function fromTask(r: TaskRecord): Session | null {
  const steps = r.steps.filter(s => s.actions[0] === "explore");
  if (!steps.length) return null;
  const cut = steps[0].intent.indexOf(": "), title = steps[0].intent.slice(0, cut), items: Item[] = [];
  for (const s of steps) {
    const name = s.intent.slice(cut + 2), was = items.find(i => i.name === name), item = was ?? { id: `other/${idOf(name)}`, name, area: "", expect: name, state: "expected" as const, tries: 0 };
    item.tries++;
    // One that was proven stays so.
    if (item.state !== "proven") { item.state = s.status === "completed" ? "proven" : /^stale-target/.test(s.error ?? "") ? "blocked" : "partly"; if (s.error && item.state !== "proven") item.why = s.error; else delete item.why; }
    if (!was) items.push(item);
  }
  return { id: r.id, app: r.apps?.[0] ?? title, title, mode: "own", state: r.state === "done" ? "done" : r.state === "failed" ? "failed" : "stopped", ...(r.reason ? { why: r.reason } : {}), startedAt: r.createdAt, ...(r.endedAt ? { endedAt: r.endedAt } : {}), taskId: r.id, limit: 0, spent: r.usage?.copilotNanoAiu ?? 0, calls: r.usage?.calls ?? 0, ...(r.usage?.copilotNanoAiu === undefined ? { unpriced: true as const } : {}), things: 0, before: 0, fresh: 0, confirmed: 0, items, log: [] };
}

const TRIED = (i: Item) => !["expected", "trying"].includes(i.state);
const ofSession = (s: Session, whole: boolean): Attempt => ({ id: whole ? `learn:${s.id}` : `task:${s.id}`, kind: s.mode === "with" ? "with" : "own", app: idOf(s.app), program: s.title, what: s.title, state: s.state === "asks" || s.asks ? "asks" : OVER.includes(s.state) ? s.state as "done" : "running", ...(s.why ? { say: sayOf(s.why) } : {}), at: s.startedAt,
  ...(s.endedAt ? { ms: s.endedAt - s.startedAt } : {}), ...(s.unpriced ? {} : { nano: s.spent }), tried: s.items.filter(TRIED).length, proven: s.items.filter(i => i.state === "proven").length, of: s.items.length, task: s.taskId });
const FINAL = ["done", "failed", "stopped", "denied"];
export function attempts(all: { sessions: Session[]; recordings: Recorded[]; tasks: Array<TaskRecord & { appNames?: Record<string, string> }>; name: (app: string) => string | undefined }): Attempt[] {
  const known = new Set(all.sessions.map(s => s.taskId)), called = (exe: string | undefined, own?: string) => exe ? all.name(idOf(exe)) ?? own ?? exe.replace(/\.exe$/i, "") : own ?? "";
  return [...all.sessions.map(s => ofSession(s, true)),
    ...all.recordings.map((r): Attempt => ({ id: `rec:${r.id}`, kind: "with", app: idOf(r.exe ?? r.program), program: called(r.exe, r.program.replace(/\.exe$/i, "")), what: r.title || "", state: r.endedAt === null ? "running" : "done", at: r.startedAt, ...(r.endedAt ? { ms: r.endedAt - r.startedAt } : {}), nano: 0, proven: r.kept, of: r.steps })),
    ...all.tasks.filter(t => !known.has(t.id)).map((t): Attempt => {
      const learned = fromTask(t), exe = t.apps?.[0];
      if (learned && FINAL.includes(t.state)) return { ...ofSession(learned, false), program: called(exe, learned.title) };
      const start = t.startedAt ?? t.createdAt;
      return { id: `task:${t.id}`, kind: "task", app: exe ? idOf(exe) : "", program: called(exe, exe && t.appNames?.[exe]), what: t.job?.title ?? t.goal, state: t.state === "done" ? "done" : t.state === "failed" ? "failed" : FINAL.includes(t.state) ? "stopped" : t.confirm || t.request || t.state === "handoff" || t.state === "needs-grant" ? "asks" : "running", at: t.createdAt, ...(t.endedAt ? { ms: t.endedAt - start } : {}), ...(t.usage?.copilotNanoAiu === undefined ? {} : { nano: t.usage.copilotNanoAiu }), task: t.id };
    })].sort((a, b) => b.at - a.at);
}

/**
 * A run that knew only what the program is called ("Calculator") belongs to the one program of that name PKM knows ("calculatorapp"), not in a row of its own.
 * Two of the same name stay apart.
 */
export function oneRow(tried: Attempt[], books: Array<{ app: string; names: string[] }>): Attempt[] {
  const mine = new Set(books.map(b => b.app)), to = new Map<string, string>();
  for (const id of new Set(tried.map(a => a.app))) if (id && !mine.has(id)) { const its = books.filter(b => b.names.some(n => idOf(n) === id)); if (its.length === 1) to.set(id, its[0].app); }
  return to.size ? tried.map(a => to.has(a.app) ? { ...a, app: to.get(a.app)! } : a) : tried;
}

// ---- deleted, and back again for some seconds ----

const UNDO_MS = 10_000, gone = new Map<string, () => Promise<void>>();
export const undoable = (back: () => Promise<void>, over?: () => void): { undo: string; ms: number } => {
  const undo = randomUUID();
  gone.set(undo, back);
  setTimeout(() => { if (gone.delete(undo)) over?.(); }, UNDO_MS + 2000).unref?.();
  return { undo, ms: UNDO_MS };
};
export async function putBack(undo: string): Promise<void> { const back = gone.get(undo); if (!back) throw new Error("it is too late: this is deleted"); gone.delete(undo); await back(); }
/** What it returns puts them back. */
export async function dropRuns(ctx: PluginContext, ids: string[]): Promise<() => Promise<void>> {
  const all = (await sessions(ctx)).filter(s => ids.includes(s.id));
  for (const id of ids) if (!ID.test(id)) throw new Error("no such run");
  await Promise.all(all.map(s => rm(path.join(folder(ctx), `${s.startedAt}-${s.id}.json`), { force: true })));
  return async () => { for (const s of all) await keepRun(ctx, s); };
}
