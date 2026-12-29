/**
 * Desktop Control as a doer of PKM's Jobs (`pkm.job.doer` v1, called by pkm.workflows): the job owns the table and decides what is
 * next; here one Action is done for some of its rows, or only looked at, in the open list on the user's screen. The kernel's one
 * permission for the job covers it, so there is no card of its own. One row at a time: what came of it is written down and the job
 * has heard it before the next one begins. A submit is written down before the button is pressed: after a restart such a row is
 * `unsure`, never done a second time.
 */
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { Consent, type Line } from "./consent.js";
import type { DesktopTask } from "./desktop.js";
import type { Item, Job } from "./job.js";
import { plan, today, type Saved } from "./files.js";
import { listedIn } from "./list.js";
import type { Way } from "./lesson.js";
import { clean } from "./request.js";
import { type Step, type Values } from "./routine.js";
import { proofs, put } from "./signs.js";
import type { Web, WebPlan } from "./web.js";

export const DOER = "pkm.job.doer";
const OWNER = "pkm.workflows", BEGUN = "doer-begun:";
/** So many runs are remembered; on the disk, for a job that asks after a restart, so many. */
const KEEP = 20, KEEP_WRITTEN = 100;
/** A job asks every few seconds. When it does not any more, nobody would hear of the next row. */
const UNHEARD_MS = 60_000;
/** A run goes on after the call that began it. */
const outside = AsyncLocalStorage.snapshot();

export interface Node { id: string; name: string; holds?: Array<Record<string, unknown>>; all?: Node[]; any?: Node[]; act?: Record<string, unknown>; final?: boolean }
export interface Action { id: string; name: string; kind: "do" | "look" | "check"; site?: string; start?: string; list?: string; goal?: string; right?: string; way?: Node; gives?: string[]; review?: string[]; once?: boolean }
interface Given { key: string; values: Record<string, string>; right?: Array<{ what: string; is: string }> }
interface Start { job: string; run: string; title: string; action: Action; rows: Given[]; answers?: Record<string, unknown>; mode: "do" | "look" }
type RowState = "done" | "there" | "none" | "differs" | "unsure" | "failed";
export interface Told { key: string; state: RowState; values?: Record<string, string>; note?: string; differs?: { what: string; is: string; wanted: string }; said?: { choice: "right" | "leave"; is: string; by: "user:screen" }; times?: number; link?: string }
export interface Reply { state: "working" | "paused" | "waiting" | "done" | "stopped" | "failed" | "gone"; [more: string]: unknown }

const str = (v: unknown, most: number) => clean(typeof v === "string" ? v : "", most);
const host = (url: string) => { try { return new URL(url).host; } catch { return ""; } };

// ---- the tree of an Action and the steps of a row ------------------------------------------------------------------------------

/** What a purpose's sign is as a step; null: it is not about the page of this row (`listed`), or not known here. */
function sign(h: Record<string, unknown>): Step | null {
  const t = (k: string) => typeof h[k] === "string" && h[k] ? h[k] as string : undefined;
  if (t("proof")) return { do: "expect", proof: true, text: t("proof")! };
  if (t("listed")) return null;
  if (t("text")) return { do: "expect", text: t("text")! };
  const name = t("name") ?? t("field"), value = t("value");
  if (t("after") && value) return { do: "expect", after: t("after")!, value };
  return name && value ? { do: "expect", name, value } : null;
}
/** Depth first; of several ways the first, which is the one that worked last. Null: somewhere only the purpose is known. */
export function stepsOf(root: Node): Step[] | null {
  const out: Step[] = [];
  let known = true;
  const go = (n: Node, of: Node) => {
    if (n.act) { out.push({ ...structuredClone(n.act) as unknown as Step, node: of.id, aim: of.name, ...(n.name && !n.act.say && !n.act.signs ? { say: n.name } : {}) }); return; }
    const kids = n.all ?? (n.any ? [n.any[0]] : []);
    if (!kids.length) { known = false; return; }
    for (const k of kids) go(k, k.act ? n : k);
    // Kept with its signs in their own places by PKM; written by hand they stand at the end.
    if (!kids.some(k => k.act?.do === "expect")) for (const h of n.holds ?? []) { const s = sign(h); if (s && !out.some(o => o.do === "expect" && o.text === s.text && o.after === s.after && o.name === s.name)) out.push({ ...s, node: n.id, aim: n.name }); }
  };
  go(root, root);
  return known && out.length ? out : null;
}
/** The other way round, as a row was done: purposes with their steps; the submit is the point of no return. */
export function treeOfSteps(steps: Step[], action: Pick<Action, "id" | "name" | "way">, said: (s: Step) => string): Node {
  const groups: Array<{ id: string; name: string; steps: Step[] }> = [], ids = new Set(["row"]);
  for (const s of steps) {
    const last = groups.at(-1), node = s.node ?? "";
    if (last && last.id === node) { last.steps.push(s); continue; }
    groups.push({ id: node, name: s.aim ?? "", steps: [s] });
  }
  const own = (id: string) => { let out = /^[a-zA-Z0-9][\w-]{0,50}$/.test(id) ? id : "step"; for (let n = 2; ids.has(out); n++) out = `${out.replace(/-\d+$/, "")}-${n}`; ids.add(out); return out; };
  const hold = (s: Step) => s.proof ? { proof: s.text } : s.text ? { text: s.text } : s.after ? { after: s.after, value: s.value } : { name: s.name, value: s.value };
  const proof = steps.findLast(s => s.proof), all = groups.map(g => {
    const id = own(g.id), checks = g.steps.filter(s => s.do === "expect");
    return { id, name: g.name || said(g.steps[0]), ...(checks.length ? { holds: checks.slice(-8).map(hold) } : {}), all: g.steps.slice(0, 40).map((s, i): Node => {
      const { node: _n, aim: _a, id: _i, found: _f, ...act } = s;
      return { id: own(`${id}-${i + 1}`), name: said(s) || s.do, act: act as unknown as Record<string, unknown>, ...(s.do === "submit" ? { final: true } : {}) };
    }) };
  });
  // Where the tool's own list says it was the job's, and stays.
  const holds = [...(action.way?.holds ?? []).filter(h => h.listed), ...(proof ? [{ proof: proof.text }] : [])];
  return { id: "row", name: action.name, ...(holds.length ? { holds } : {}), all };
}

// ---- the tool's own list -------------------------------------------------------------------------------------------------------

interface Seen { state: "there" | "none"; times: number; values: Record<string, string>; line?: string }
/** Where a row stands in the lines of the list. `gives`: the column its number goes into. */
export function rowIn(lines: string[], holds: Array<Record<string, unknown>>, values: Values, gives?: string): Seen {
  const h = holds.find(x => typeof x.listed === "string"), name = put(String(h?.listed ?? "{name}"), values), mine = lines.filter(l => listedIn(l, name));
  if (!mine.length) return { state: "none", times: 0, values: {} };
  const line = mine[0], pattern = typeof h?.id === "string" ? h.id : "", rest = Object.values(values).reduce((t, v) => v.length > 1 ? t.split(v).join(" ") : t, line);
  const numbers = [...new Set(rest.match(/(?<![\p{L}\p{N}.,:/-])\d{4,}(?![\p{L}\p{N}.,:/-])/gu) ?? [])], got = pattern ? proofs(line, pattern, values)[0]?.got : numbers.length === 1 ? numbers[0] : undefined;
  return { state: "there", times: mine.length, values: gives && got ? { [gives]: got } : {}, line };
}

// ---- the runs ------------------------------------------------------------------------------------------------------------------

export interface DoerHost {
  say(what: "openBrowser" | "oldBrowser" | "cut", values?: Record<string, string>): string;
  /** For tests. */
  unheardMs?: number;
  /** The task that has the screen now. */
  busy(): DesktopTask | null;
  plan(url: string, files: string[]): Promise<WebPlan>;
  begin(goal: { goal: string; job: Job; web: WebPlan }, more: { consent: Consent | null; allowed: boolean; looks: boolean; rest: Set<string>; way: Way | null; keep: (way: Way) => void }): Promise<DesktopTask>;
  /** The whole list on that page. */
  look(task: DesktopTask, web: Web, url: string): Promise<{ lines: string[]; whole: boolean }>;
  said(step: Step): string;
}
interface Kept { /** One of these; none of them was there before. */ names: string[]; file?: Saved }
interface Written { job?: string; action?: string; at?: number; gives?: string[]; way?: Way; rest?: string[]; rows?: Told[]; saves?: Record<string, Kept>; folder?: string }
interface Run { /** Of a check: the files of the rows. */ files?: Map<string, Record<string, string>>; /** The last thing the job heard, and when it asked. */ heard: string; asked: number; /** Only the user can go on: before there is a task. */ hand?: string; p: Start; state: "waiting" | "working" | "done" | "stopped" | "failed"; task?: DesktopTask; error?: string; way?: { row: string; tree: Node }; seen: Map<string, Told>; at: number; /** The steps of a row, as they were done in this job. */ steps?: Way; /** What his "OK for the rest of this job" covers. */ rest: Set<string> }

export class Doer {
  private readonly runs = new Map<string, Run>();
  constructor(private readonly ctx: PluginContext, private readonly host: DoerHost) {}

  private only(info: CallInfo) { if (info.caller !== OWNER) throw new Error("NOT_FOR_YOU: only PKM's Jobs (pkm.workflows) gives work this way; use desktop_task or pkm.desktop tasks.start"); }
  private tell(run: string) { void this.ctx.publish("desktop.job.changed", { run }, { durable: false }).catch(() => undefined); }

  // ---- permission: one card of the kernel for the whole job

  /** Files a row brings along, by their whole path. */
  private filesOf(rows: Given[]) { return rows.flatMap(r => Object.values(r.values).filter(v => /^([A-Za-z]:[\\/]|\\\\|\/).*\.\w{1,8}$/.test(v))); }
  async allow(p: { job: string; execution?: string; title?: string; actions?: Action[]; rows?: Given[]; approval?: string }, info: CallInfo): Promise<{ state: "allowed" | "asked" | "denied"; approval?: string }> {
    this.only(info);
    if (p.approval) {
      const a = await this.ctx.call<{ state: string }>("pkm.approvals", "get", { id: p.approval }, { deadlineMs: 5000 });
      return { state: a.state === "pending" ? "asked" : a.state === "approved" ? "allowed" : "denied", approval: p.approval };
    }
    const lines: Line[] = [], add = (l: Line) => { if (!lines.some(x => JSON.stringify([x.action, x.resource, x.with]) === JSON.stringify([l.action, l.resource, l.with]))) lines.push(l); }, rows = p.rows ?? [];
    for (const a of p.actions ?? []) {
      const site = a.site ?? host(a.start ?? "");
      if (!site) continue;
      add({ action: "realbrowser.navigate", resource: site });
      if (a.kind !== "do") continue;
      for (const file of this.filesOf(rows)) add({ action: "realbrowser.upload", resource: site, with: { folder: (/^([A-Za-z]:[\\/]|\\\\)/.test(file) ? path.win32 : path.posix).dirname(file) } });
      const steps = a.way ? stepsOf(a.way) : null;
      // A way nobody looked through yet: its submits are each shown before they are sent, until he says "the rest too".
      for (const s of steps?.filter(s => s.do === "submit") ?? []) add({ action: "realbrowser.submit", resource: site, with: { kind: "submit", label: s.name ?? "" }, times: Math.max(1, rows.length), ...(a.review?.length ? { askEach: true } : {}) });
    }
    if (!lines.length) return { state: "allowed" };
    const consent = Consent.forJob(this.ctx, { id: p.job, name: str(p.title, 120) });
    try {
      const r = await consent.job(str(p.title, 300) || "A job", lines, p.execution);
      return { state: r.state, ...(r.approval ? { approval: r.approval } : {}) };
    } catch (error) {
      // An older kernel has no permission for a whole job: then the card on the screen asks, as for any task.
      if (!/no method|no provider|not enabled|unknown capability/i.test((error as Error).message)) throw error;
      this.older = true;
      return { state: "allowed" };
    }
  }
  private older = false;

  // ---- a run

  async start(p: Start, info: CallInfo): Promise<{ state: string }> {
    this.only(info);
    const was = this.runs.get(p.run);
    if (was) return { state: was.state };
    if (!/^[\w.-]{1,80}$/.test(String(p.run)) || !Array.isArray(p.rows) || !p.rows.length || !p.action?.id) throw new Error("INVALID_ARGUMENT: run, action and rows are required");
    // Known here before the restart: it is not begun again, and what was begun is not clear.
    if ((await this.begun(p.run)).known) return { state: "gone" };
    const run: Run = { heard: "", asked: Date.now(), p, state: "waiting", seen: new Map(), rest: new Set(), at: Date.now() };
    this.runs.set(p.run, run);
    for (const [id, r] of this.runs) if (this.runs.size > KEEP && ["done", "stopped", "failed"].includes(r.state)) this.runs.delete(id);
    await this.write(run);
    void this.prune();
    void outside(() => this.go(run)).catch(error => { run.state = "failed"; run.error = clean((error as Error).message, 300); }).finally(() => this.tell(p.run));
    return { state: "working" };
  }

  private async begun(run: string): Promise<{ known: boolean; rows: Told[] }> {
    const v = (await this.ctx.store.get<{ rows: Told[] }>(BEGUN + run))?.value;
    return { known: !!v, rows: v?.rows ?? [] };
  }
  /** What a job is told when PKM ends now. A row that is just being sent is not clear, whatever comes next. */
  private write(run: Run) {
    const saves = Object.fromEntries((run.task?.record.job?.save ? run.task.record.job.items : []).flatMap((i, n): Array<[string, Kept]> => i.file || i.saving ? [[run.p.rows[n].key, { names: i.file ? [i.file.name] : i.saving!, ...(i.file ? { file: i.file } : {}) }]] : []));
    const rows = this.rows(run), sending = (run.task?.record.job?.items ?? []).flatMap((i, n) => i.sending ? [run.p.rows[n].key] : []);
    return this.ctx.store.commit({ changes: [{ key: BEGUN + run.p.run, value: { job: run.p.job, action: run.p.action.id, at: run.at, ...(run.p.mode === "do" && run.p.action.gives ? { gives: run.p.action.gives } : {}), ...(run.steps ? { way: run.steps } : {}), ...(run.rest.size ? { rest: [...run.rest] } : {}), ...(Object.keys(saves).length ? { saves, folder: run.task!.record.job!.save!.folder } : {}), rows: [...rows.filter(r => !sending.includes(r.key)), ...sending.map((key): Told => ({ key, state: "unsure", note: this.host.say("cut") }))] } }] });
  }
  /** From the rounds of this job before, also after a restart: how a row was done, and what he said yes to for the rest of the job. */
  private async earlier(job: string, action: string): Promise<{ way: Way | null; rest: string[] }> {
    const mine = await this.before(job, action);
    return { way: mine.find(v => v.way)?.way ?? null, rest: mine.flatMap(v => v.rest ?? []) };
  }
  /** The newest first. */
  private async before(job: string, action?: string) {
    const { entries } = await this.ctx.store.list<Written>({ prefix: `${BEGUN}${job}.`, limit: 200 });
    return entries.map(e => e.value).filter(v => v.job === job && (!action || v.action === action)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }
  /** What a run before this one saved. A row it was still at, or that the job never heard of, may have its file there already. */
  private async saves(run: Run, items: Item[], folder: string): Promise<Saved[]> {
    const others = new Map<string, Saved>(), seen = new Set<string>(), keys = run.p.rows.map(r => r.key);
    for (const v of (await this.before(run.p.job, run.p.action.id)).filter(v => v.saves && v.folder === folder)) for (const [key, s] of Object.entries(v.saves!)) {
      if (seen.has(key)) continue;
      seen.add(key);
      const at = keys.indexOf(key);
      if (at < 0) { if (s.file) others.set(key, s.file); } else if (!v.rows?.some(r => r.key === key)) items[at].had = s.names;
    }
    return [...others.values()];
  }
  private async prune() {
    try {
      const { entries } = await this.ctx.store.list<{ at?: number }>({ prefix: BEGUN, limit: 200 }), old = entries.filter(e => !this.runs.has(e.key.slice(BEGUN.length))).sort((a, b) => (b.value.at ?? 0) - (a.value.at ?? 0)).slice(KEEP_WRITTEN);
      if (old.length) await this.ctx.store.commit({ changes: old.map(e => ({ key: e.key, value: null })) });
    } catch (error) { this.ctx.log.warn(`old runs of jobs: ${(error as Error).message}`); }
  }
  /** A row is over, whatever came of it. Whether the next one may begin: only when it is on the disk and the job has heard it. */
  async over(task: DesktopTask): Promise<boolean> {
    const run = [...this.runs.values()].find(r => r.task === task);
    if (!run) return true;
    await this.write(run);
    this.tell(run.p.run);
    for (const from = Date.now(); !task.final && run.state !== "stopped"; await new Promise(r => setTimeout(r, 20))) {
      if (run.heard === JSON.stringify(this.rows(run))) { const told = this.rows(run).map(r => r.key); for (const [n, i] of task.record.job!.items.entries()) if (told.includes(run.p.rows[n].key)) i.heard = true; return true; }
      if (Date.now() - Math.max(from, run.asked) > (this.host.unheardMs ?? UNHEARD_MS)) { await task.end("stopped", "the job did not ask any more how it goes"); return false; }
    }
    return false;
  }

  private async go(run: Run): Promise<void> {
    const { p } = run;
    const a = p.action, looks = p.mode === "look" || a.kind !== "do", first = { ...p.rows[0].values };
    const template = looks ? a.list ?? a.start : a.start, url = template ? put(template, first) : a.site ? `https://${a.site}/` : "";
    if (!url) throw new Error("this Action does not say where it begins (start)");
    const holds = a.way?.holds ?? [];
    if (a.kind === "look" && !holds.some(h => h.listed && h.with)) throw new Error("this Action does not say what it waits for: its holds needs {listed, with}");
    // One screen, one list: another task there is finished first.
    while (this.host.busy()) { if (run.state === "stopped") return; await new Promise(r => setTimeout(r, 300)); }
    if ((run.state as string) === "stopped") return;
    const steps = !looks && a.way ? stepsOf(a.way) : null, columns = Object.keys(first).filter(k => k !== "name");
    const items = p.rows.map((r): Item => ({ name: r.values.name || r.key, values: { ...r.values, name: r.values.name || r.key }, state: "open", ...(r.right?.length ? { right: r.right } : {}) }));
    const job: Job = { title: str(p.title, 80) || a.name, items, learn: true, round: looks ? "look" : "do", way: `${p.job}:${a.id}`, ...(a.right ? { right: clean(a.right, 1000) } : {}), ...(template && /\{/.test(template) ? { start: template } : {}) };
    const folder = !looks && typeof p.answers?.folder === "string" ? p.answers.folder : "";
    if (folder) {
      const pattern = typeof p.answers!.names === "string" && p.answers!.names || "{name}", given = p.answers!.files as Record<string, string> | undefined, date = today(), own = plan(pattern, items, date).files;
      job.save = { asked: {}, date, folder, names: pattern, files: p.rows.map((r, n) => given?.[r.key] || own[n]), others: await this.saves(run, items, folder) };
    }
    const consent = this.older ? null : Consent.forJob(this.ctx, { id: p.job, name: job.title }), web = await this.browser(run, url, looks ? [] : this.filesOf(p.rows));
    if (!web) return;
    if (folder && !web.features?.includes("download")) throw new Error(this.host.say("oldBrowser"));
    const before = looks ? { way: null, rest: [] } : await this.earlier(p.job, a.id);
    for (const r of before.rest) run.rest.add(r);
    if (before.way) run.steps = before.way;
    const task = run.task = await this.host.begin({ goal: clean(a.goal || a.name, 2000), job, web }, { consent, allowed: !this.older, looks, rest: run.rest,
      way: steps ? { site: url, columns, steps } : before.way,
      keep: way => { run.steps = way; const i = items.findLastIndex(x => x.state === "working"); run.way = { row: p.rows[i < 0 ? 0 : i].key, tree: treeOfSteps(way.steps, a, s => this.host.said(s)) }; } });
    if ((run.state as string) === "stopped") { await task.end("stopped", "the job was stopped"); return; }
    run.state = "working";
    this.tell(p.run);
    if (looks) await this.looks(run, task).catch(async error => { if (!task.final) await task.end("failed", clean((error as Error).message, 300)); });
    while (!task.final) await task.waitChange(5000).then(() => this.tell(p.run));
    run.state = task.state === "done" ? "done" : task.state === "stopped" ? "stopped" : task.state === "denied" ? "stopped" : this.rows(run).length === p.rows.length ? "done" : "failed";
    if (run.state === "failed") run.error = clean(task.record.result?.summary ?? task.record.reason, 300);
    // It stays there: the job may hear of the end only after a restart.
    await this.write(run);
  }

  /** The window of Real Browser. After a restart there may be none: only he can open it and sign in, and then it goes on by itself. */
  private async browser(run: Run, url: string, files: string[]): Promise<WebPlan | null> {
    for (;;) {
      if (run.state === "stopped") return null;
      try { const plan = await this.host.plan(url, files); delete run.hand; return plan; } catch (error) {
        if (!/no window of Real Browser is open|name the browser/.test((error as Error).message)) throw error;
        if (!run.hand) { run.hand = this.host.say("openBrowser", { site: host(url) }); this.tell(run.p.run); }
      }
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  /** Before a submit is pressed; the task waits for it. */
  async sending(task: DesktopTask): Promise<void> {
    const run = [...this.runs.values()].find(r => r.task === task);
    if (!run) return;
    await this.write(run);
  }

  /** Only reads: the whole list first, then each row in it. */
  private async looks(run: Run, task: DesktopTask): Promise<void> {
    if (run.p.action.kind === "check" && Array.isArray(run.p.answers?.folders)) await this.filesThere(run, task);
    if (task.final) return;
    // A row whose file was saved is no matter of the tool's list, where its task stands before and after.
    if (run.p.action.kind === "do" && typeof run.p.answers?.folder === "string") { await this.savedBefore(run, task); return this.looked(run, task); }
    const { p } = run, a = p.action, holds = a.way?.holds ?? [], { lines, whole } = await this.host.look(task, task.web!, task.web!.plan.url);
    if (task.final) return;
    const wanted = holds.find(h => typeof h.with === "string");
    // A check does not say into which column the tool's number goes: into the one it went into when the rows were made.
    const gives = a.gives?.[0] ?? (a.kind === "check" ? (await this.ctx.store.list<Written>({ prefix: `${BEGUN}${p.job}.`, limit: 200 })).entries.find(e => e.value.job === p.job && e.value.gives && !e.value.saves)?.value.gives?.[0] : undefined);
    for (const r of p.rows) {
      const values = { ...r.values, name: r.values.name || r.key }, seen = rowIn(lines, holds, values, a.kind === "look" ? undefined : gives);
      let told: Told;
      if (a.kind === "look") {
        const ready = seen.line && listedIn(seen.line, put(String(wanted!.with), values));
        told = ready ? { key: r.key, state: "done", values: a.gives?.[0] ? { [a.gives[0]]: put(String(wanted!.with), values) } : {} } : { key: r.key, state: "none", note: seen.line ? clean(seen.line, 200) : whole ? "it is not in the list" : "the list could not be read to its end" };
      } else if (seen.state === "there") told = { key: r.key, state: "there", times: seen.times, values: seen.values };
      // "Not there" is only said about a list that was read to its end.
      else told = whole ? { key: r.key, state: "none", times: 0 } : { key: r.key, state: "unsure", note: "the list could not be read to its end" };
      const files = run.files?.get(r.key);
      if (files) told.values = { ...told.values, ...files };
      run.seen.set(r.key, told);
    }
    await this.looked(run, task, gives);
  }
  private async looked(run: Run, task: DesktopTask, gives?: string) {
    const { p } = run;
    for (const [n, i] of task.record.job!.items.entries()) { const t = run.seen.get(p.rows[n].key)!; Object.assign(i, { state: "done", got: t.values?.[gives ?? ""] ?? "", note: t.note ?? "" }); }
    await task.end("done", "looked at the list");
  }
  /** What came of the rows before, by what was written down then and what is in the folder now. What is not clear is done, not guessed. */
  private async savedBefore(run: Run, task: DesktopTask): Promise<void> {
    const { p } = run, gives = p.action.gives?.[0], before = await this.before(p.job, p.action.id);
    for (const r of p.rows) {
      const v = before.find(x => x.saves?.[r.key] || x.rows?.some(t => t.key === r.key)), told = v?.rows?.find(t => t.key === r.key), file = v?.saves?.[r.key]?.file;
      const there = told?.state === "done" && file ? await task.web!.files(v!.folder!, [file.name]) : null;
      run.seen.set(r.key, told?.state === "unsure" ? told : there?.status === "ok" && there.files[0]?.size === file!.size ? { key: r.key, state: "there", times: 1, values: gives ? { [gives]: file!.name } : {} } : { key: r.key, state: "none", times: 0 });
    }
  }
  /** Each row's file as this job wrote it down when it was saved: whether it lies there now. One with the content of another row's is none. */
  private async filesThere(run: Run, task: DesktopTask): Promise<void> {
    const known = new Map<string, { folder: string; file: Saved; gives: string }>(), seen = new Set<string>();
    for (const v of await this.before(run.p.job)) for (const [key, s] of Object.entries(v.saves ?? {})) if (s.file && v.folder && v.gives?.[0] && !known.has(key)) known.set(key, { folder: v.folder, file: s.file, gives: v.gives[0] });
    run.files = new Map();
    for (const r of run.p.rows) {
      const k = known.get(r.key), there = k && await task.web!.files(k.folder, [k.file.name]);
      if (!k || there?.status !== "ok" || there.files[0]?.size !== k.file.size) continue;
      const digest = await task.digest(k.folder, k.file.name);
      if (digest && seen.has(digest)) continue;
      seen.add(digest);
      run.files.set(r.key, { [k.gives]: k.file.name });
    }
  }

  private rows(run: Run): Told[] {
    if (run.seen.size) return [...run.seen.values()];
    const { p, task } = run, gives = p.action.gives?.[0], link = task?.web?.plan.url;
    const items = task?.record.job?.items ?? [], few = !!task?.record.job?.save && items.filter(i => i.file).length + (task.record.job.save.others?.length ?? 0) < 3 && items.some(i => i.state === "open" || i.state === "working");
    return items.flatMap((i, n): Told[] => {
      // Whether a file is much too small is seen beside others: until then nobody says that it is done.
      if (few && i.state === "done") return [];
      const key = p.rows[n].key, note = i.note ? { note: i.note } : {};
      if (i.state === "done") return [{ key, state: "done", ...(gives && i.got ? { values: { [gives]: i.got } } : {}) }];
      if (i.state === "check" || i.sending && task!.final) return [{ key, state: "unsure", ...(gives && i.file ? { values: { [gives]: i.file.name } } : {}), ...note, ...(link ? { link } : {}) }];
      if (i.differs?.what) return [{ key, state: "differs", differs: i.differs, ...note, ...(link ? { link } : {}), ...(i.said ? { said: { ...i.said, by: "user:screen" } } : {}) }];
      return i.state === "failed" ? [{ key, state: "failed", ...note, ...(link ? { link } : {}) }] : [];
    });
  }

  async get(p: { run: string }, info: CallInfo): Promise<Reply> {
    this.only(info);
    const run = this.runs.get(p.run);
    if (!run) { const { rows } = await this.begun(String(p.run)); return { state: "gone", rows }; }
    run.asked = Date.now();
    const { task } = run, r = task?.record, rows = this.rows(run), over = ["done", "stopped", "failed"].includes(run.state), url = task?.web?.plan.url;
    run.heard = JSON.stringify(rows);
    if (run.state === "waiting" && run.hand) return { state: "paused", rows, takeover: { kind: "browser", what: run.hand } };
    if (run.state === "waiting") return { state: "waiting", rows, waits: { kind: "busy", what: this.host.busy()?.record.goal.slice(0, 120) ?? "" } };
    const job = r?.job, at = job?.items.findIndex(i => i.state === "working") ?? -1, step = r?.steps.findLast(s => s.status === "running" || s.item === at);
    const now = !over && at >= 0 && step ? { now: { row: run.p.rows[at].key, step: clean(step.intent, 160), ...(r!.next ? { next: clean(r!.next, 160) } : {}) } } : {};
    const more = { rows, ...now, ...(run.way ? { way: run.way } : {}), ...(run.error ? { error: run.error } : {}), credits: (r?.usage.copilotNanoAiu ?? 0) / 1e9 };
    if (over) return { state: run.state, ...more, steps: this.steps(run), counts: this.counts(run) };
    const asked = r?.request;
    if (asked?.type === "do") return { state: "paused", ...more, takeover: { kind: asked.kind === "captcha" ? "check" : asked.kind, what: clean(asked.steps?.join(" ") || r!.banner?.text, 200), ...(url ? { where: { url } } : {}) } };
    if (r?.state === "confirm") return { state: "waiting", ...more, waits: { kind: "review", ...(r.confirm?.approvalId ? { approval: r.confirm.approvalId } : {}), what: clean(r.confirm?.label, 200) } };
    if (asked || r?.state === "paused" || r?.state === "needs-grant") return { state: "waiting", ...more, waits: { kind: asked ? "answer" : "busy", what: clean(asked?.type === "answer" ? asked.question : r!.banner?.text, 200) } };
    return { state: "working", ...more };
  }

  private steps(run: Run) {
    const r = run.task?.record;
    return (r?.steps ?? []).slice(-2000).map(s => ({ row: run.p.rows[s.item ?? 0]?.key ?? "", node: s.node ?? "", name: clean(s.intent, 160), visit: "act", who: s.who ?? "rule", state: s.status === "completed" ? "done" : "failed", ...(s.error ? { why: clean(s.error, 300) } : {}) }));
  }
  /** How often it was looked after a step, and how often somebody had to be asked then. */
  private counts(run: Run) {
    const steps = run.task?.record.steps ?? [], who: Record<string, number> = {};
    for (const s of steps) who[s.who ?? "rule"] = (who[s.who ?? "rule"] ?? 0) + 1;
    return { in: steps.length, asked: steps.filter(s => s.status !== "completed").length, who };
  }

  // ---- the user

  /** He did his part: the page is looked at anew. */
  resume(p: { run: string }, info: CallInfo) { this.only(info); const t = this.runs.get(p.run)?.task; if (t?.request?.type === "do") t.answer(t.request.id, "done", undefined, "job"); else if (t?.state === "paused" && !t.request) void t.resume("user:job"); return {}; }
  /** He answered in the job about a row whose card is open here. */
  answered(p: { run: string; key: string; choice: string }, info: CallInfo) {
    this.only(info);
    const run = this.runs.get(p.run), n = run?.p.rows.findIndex(r => r.key === p.key) ?? -1, item = run?.task?.record.job?.items[n];
    return { taken: !!item && run!.task!.answeredInJob(item.name, p.choice) };
  }
  async stop(p: { job?: string; run?: string; approval?: string }, info: CallInfo) {
    this.only(info);
    if (p.approval) await this.ctx.call("pkm.approvals", "cancel", { id: p.approval }, { deadlineMs: 5000 }).catch(() => undefined);
    for (const run of this.runs.values()) if ((p.run ? run.p.run === p.run : run.p.job === p.job) && ["waiting", "working"].includes(run.state)) { run.state = "stopped"; await run.task?.end("stopped", "the job was stopped"); this.tell(run.p.run); }
    return {};
  }
}
