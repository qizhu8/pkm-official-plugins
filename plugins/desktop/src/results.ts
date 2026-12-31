/**
 * `desktop_results`: what came of everything Desktop Control did here, for whoever repairs it: a list, and of one the text of "Copy result". Never a
 * picture; accounts, mails, paths, file names and what was typed are taken out. Who may read it is decided before, by Portal and the kernel.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginContext } from "@pkm/sdk";
import type { Attempt } from "./attempts.js";
import type { TaskRecord } from "./desktop.js";
import type { Session } from "./explore.js";
import type { Run } from "./hands.js";
import { masked } from "./mask.js";

export type Kind = "learn" | "shown" | "task" | "showroom" | "start";
export interface Result { id: string; kind: Kind; program: string; result: string; /** When it began. */ at: string; /** Of Desktop Control, then. */ version?: string }

// ---- starts of which nothing else is left ----

/** `why` is missing while it begins: one that still stands there without it ended before anything was written. */
export interface Start { id: string; what: "learn" | "shown" | "task"; program: string; at: number; version: string; why?: string }
const START = "start:", STARTS = 50;
export class Starts {
  /** Those that begin just now, and the errors that are written down already. */
  private readonly now = new Set<string>();
  private readonly told = new WeakMap<object, string>();
  constructor(private readonly ctx: () => PluginContext) {}
  /** `run` returns when its own record is written; what goes wrong before that stays here. */
  async watch<T>(what: Start["what"], program: string, run: () => Promise<T>): Promise<T> {
    const { store, manifest } = this.ctx(), s: Start = { id: randomUUID(), what, program: program.slice(0, 120), at: Date.now(), version: manifest.version }, key = START + s.id;
    this.now.add(s.id);
    const put = (value: Start | null) => store.commit({ changes: [{ key, value }] }).then(() => undefined, () => undefined);
    await put(s);
    try { const r = await run(); await put(null); return r; } catch (error) {
      await this.missed(what, s.program, error, s);
      throw error;
    } finally { this.now.delete(s.id); }
  }
  /** Written down once, however many see it pass: the outermost knows best what he wanted. */
  async missed(what: Start["what"], program: string, error: unknown, began?: Start): Promise<void> {
    const { store, manifest } = this.ctx(), s: Start = { ...(began ?? { id: randomUUID(), what, program: program.slice(0, 120), at: Date.now(), version: manifest.version }), why: String((error as Error)?.message ?? error).slice(0, 2000) };
    const before = error instanceof Object ? this.told.get(error) : undefined;
    if (error instanceof Object) this.told.set(error, s.id);
    await store.commit({ changes: [{ key: START + s.id, value: s }, ...(before && before !== s.id ? [{ key: START + before, value: null }] : [])] }).catch(() => undefined);
  }
  async list(): Promise<Start[]> {
    const { store } = this.ctx(), all = (await store.list<Start>({ prefix: START, limit: 1000 })).entries.map(e => e.value).sort((a, b) => b.at - a.at), old = all.splice(STARTS);
    if (old.length) await store.commit({ changes: old.map(s => ({ key: START + s.id, value: null })) }).catch(() => undefined);
    return all.filter(s => s.why !== undefined || !this.now.has(s.id));
  }
  async clear(): Promise<void> {
    const { store } = this.ctx(), all = (await store.list({ prefix: START, limit: 1000 })).entries.filter(e => !this.now.has(e.key.slice(START.length)));
    if (all.length) await store.commit({ changes: all.map(e => ({ key: e.key, value: null })) });
  }
}

// ---- what a task from a manual did, beside its record ----

type Log = Array<Record<string, unknown>>;
const LOGS = 50, ID = /^[0-9a-f-]{8,60}$/i, folder = (ctx: PluginContext) => path.join(ctx.dataDir, "task-logs");
export async function keepLog(ctx: PluginContext, r: TaskRecord, log: Log): Promise<void> {
  const dir = folder(ctx), file = path.join(dir, `${r.createdAt}-${r.id}.json`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(`${file}.new`, JSON.stringify(hidden(log, typedIn(r, log))), { mode: 0o600 });
  await rename(`${file}.new`, file);
  for (const old of (await logs(ctx)).slice(LOGS)) await rm(path.join(dir, old), { force: true });
}
const logs = async (ctx: PluginContext) => (await readdir(folder(ctx)).catch(() => [] as string[])).filter(f => f.endsWith(".json")).sort().reverse();
const logOf = async (ctx: PluginContext, id: string): Promise<Log | null> => { const f = (await logs(ctx)).find(x => x.endsWith(`-${id}.json`)); try { return f ? JSON.parse(await readFile(path.join(folder(ctx), f), "utf8")) as Log : null; } catch { return null; } };
export async function dropLogs(ctx: PluginContext, keep: (id: string) => boolean): Promise<void> {
  for (const f of await logs(ctx)) if (!keep(f.replace(/^\d+-/, "").replace(/\.json$/, ""))) await rm(path.join(folder(ctx), f), { force: true });
}

// ---- without what was typed ----

const TYPED = /^(text|value|values|typed|content)$/;
/** Every text that this task typed or was given to type. */
function typedIn(r: TaskRecord, log: Log): string[] {
  const all = new Set<string>(), add = (v: unknown) => { if (typeof v === "string" && v.trim().length > 1) all.add(v.trim()); else if (v && typeof v === "object") Object.values(v).forEach(add); };
  const walk = (v: unknown): void => {
    // The answer of the model holds the same values once more, as JSON inside a text.
    if (typeof v === "string") { for (const m of v.matchAll(/"(?:text|value|typed|content)"\s*:\s*("(?:[^"\\]|\\.)*")/g)) try { add(JSON.parse(m[1])); } catch { /* cut off */ } return; }
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) { if (TYPED.test(k)) add(x); walk(x); }
  };
  walk(log);
  for (const i of r.job?.items ?? []) add(i.values);
  for (const text of [r.goal, r.context ?? ""]) for (const m of text.matchAll(/[“"「『‘]([^”"」』’]{2,})[”"」』’]/g)) add(m[1]);
  return [...all].sort((a, b) => b.length - a.length);
}
function hidden<T>(v: T, typed: string[], key = ""): T {
  if (typeof v === "string") return (TYPED.test(key) ? `‹text, ${v.length}›` : typed.reduce((t, x) => t.replaceAll(x, "‹text›").replaceAll(JSON.stringify(x).slice(1, -1), "‹text›"), v as string)) as T;
  if (Array.isArray(v)) return v.map(x => hidden(x, typed, key)) as T;
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hidden(x, typed, TYPED.test(k) ? k : TYPED.test(key) ? key : "")])) as T;
}

// ---- the texts ----

const short = (text: string | undefined, most = 240) => { const t = (text ?? "").replace(/\s+/g, " ").trim(); return t.length > most ? `${t.slice(0, most)}…` : t; };
const NOTHING = "PKM ended before anything was written";
const passed = (r: Run) => { const all = Object.values(r.items); return `${all.filter(i => i.ok).length} of ${all.length} right`; };

/** The newest first, `since`: only what began later. */
export function results(all: { attempts: Attempt[]; sessions: Session[]; tasks: TaskRecord[]; runs: Run[]; starts: Start[]; recorded: Array<{ id: string; plugin?: string }> }, since = 0, most = 20): Result[] {
  const list = [
    ...all.attempts.map(a => {
      const key = a.id.slice(a.id.indexOf(":") + 1), s = a.id.startsWith("learn:") ? all.sessions.find(x => x.id === key) : undefined, task = all.tasks.find(t => t.id === (s?.taskId ?? key));
      const kind: Kind = a.id.startsWith("rec:") ? "shown" : a.kind === "task" ? "task" : "learn", version = s?.plugin ?? task?.plugin ?? all.recorded.find(r => a.id === `rec:${r.id}`)?.plugin;
      const why = short(s?.why ?? (a.state === "done" ? undefined : task?.reason)), typed = task ? typedIn(task, []) : [];
      const more = kind === "learn" ? `${a.proven ?? 0} of ${a.of ?? 0} proven, ${a.tried ?? 0} tried` : kind === "task" ? short(a.what, 120) : "";
      return { id: a.id, kind, program: a.program, result: hidden([a.state, more, why].filter(Boolean).join(" · "), typed), at: a.at, version };
    }),
    ...all.runs.map(r => ({ id: `room:${r.id}`, kind: "showroom" as const, program: "Showroom", result: [r.done ? "done" : r.why === "stopped" ? "stopped" : "failed", passed(r), r.done || r.why === "stopped" ? "" : short(r.why)].filter(Boolean).join(" · "), at: r.at, version: r.plugin })),
    ...all.starts.map(s => ({ id: `start:${s.id}`, kind: "start" as const, program: s.program, result: `did not start (${s.what}) · ${short(s.why) || NOTHING}`, at: s.at, version: s.version })),
  ];
  return list.filter(r => r.at > since).sort((a, b) => b.at - a.at).slice(0, most).map(({ version, at, ...r }) => ({ ...masked(r), at: new Date(at).toISOString(), ...(version ? { version } : {}) }));
}

export const copyOfRun = (r: Run, now: string) => [`PKM Desktop Control ${r.plugin ?? now}: Showroom, helper ${r.helper || "did not start"}`, `${r.done ? "done" : `not done (${r.why ?? "?"})`}. ${passed(r)}.`, "",
  ...Object.entries(r.items).map(([id, i]) => `${i.ok ? "✓" : "✗"} ${id}${i.seconds ? ` (${i.seconds} s)` : ""}${i.value !== undefined ? `: ${i.value}` : ""}`), "", JSON.stringify(masked(r))].join("\n");
export const copyOfStart = (s: Start) => [`PKM Desktop Control ${s.version}: did not start (${s.what}): ${s.program}`, masked(s.why ?? NOTHING), "", JSON.stringify(masked(s))].join("\n");

/** Each step with what became of it; what it read in his windows is only counted. */
export async function copyOfTask(ctx: PluginContext, r: TaskRecord, live?: Log): Promise<string> {
  const log = live ?? (ID.test(r.id) ? await logOf(ctx, r.id) : null) ?? [], typed = typedIn(r, log);
  const steps = r.steps.map(s => ({ n: s.n, s: Math.round((s.at - r.createdAt) / 100) / 10, intent: s.intent, actions: s.actions, status: s.status, ...(s.error ? { error: s.error } : {}),
    ...(s.review ? { review: s.review } : {}), ...(s.moved ? { moved: true } : {}), ...(s.way ? { way: s.way } : {}) }));
  const about = { goal: r.goal, apps: r.apps, state: r.state, reason: r.reason, result: r.result, checks: r.checks, refused: r.refused, paper: r.paper, usage: r.usage, time: r.time, looks: r.looks, limits: r.limits, model: r.model, answered: r.answered, how: r.how, ...(r.found?.length ? { read: r.found.length } : {}) };
  const out = masked(hidden({ about, steps, log }, typed)), a = out.about;
  return [`PKM Desktop Control ${r.plugin ?? ctx.manifest.version}: task ${short(a.goal, 300)}`, `${a.state}${a.reason ? ` (${a.reason})` : ""}. ${steps.length} steps.`, "",
    ...out.steps.map(s => `- ${s.n} [${s.status}] ${s.intent}: ${s.actions.join("; ")}${s.error ? ` | ${s.error}` : ""}`), "", JSON.stringify(a), ...out.log.map(l => JSON.stringify(l))].join("\n");
}
