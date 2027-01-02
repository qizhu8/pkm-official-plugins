/**
 * pkm.desktop — Desktop Control (Preview, Windows): PKM Chat uses the user's screen, mouse and keyboard to do a task
 * while the user watches, only during a session the user allows on the screen.
 *
 * - Tools for agents: `desktop_task` (start; returns at once), `desktop_task_status` (follow, may wait),
 *   `desktop_task_steer`, `desktop_task_stop`, `desktop_status`.
 * - `pkm.desktop` v1 for PKM's UI (the PKM Chat card): `status`, `tasks.get|list`, and the user's own decisions
 *   `user.grant`, `user.control`, `user.confirm`, `user.answer` (accepted only from a click: a view call with `userAction`, a local
 *   user client, or pkm.chat relaying its view's click).
 * - `pkm.desktop` `tasks.start|stop|get|list` for other plugins with the privilege `desktop.tasks`, for their own tasks (asker.ts).
 * - `pkm.desktop` `teams.*` for a plugin with the privilege `desktop.teams`: the user's own Teams chat, nothing else (teams.ts).
 * - `pkm.computer` v2 (environment `local-desktop`) for other agents that run their own loop.
 *
 * One task at a time (the desktop is one). The helper runs per task, in a kernel execution.
 */
import { asDepth } from "./depth.js";
import { mkdir, stat } from "node:fs/promises";
import { definePlugin, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { checkParamsV2, type ActionV2 } from "@pkm/sdk/contracts/computer-v2";
import { appNames } from "./apps.js";
import { fits, meant, namesOf, type Program, Programs, search } from "./programs.js";
import { askerOf, notYours, readTask, refuse, shownName, stateFor, type Asker } from "./asker.js";
import { Doer, DOER } from "./doer.js";
import { type BehaviorArgs, mouseBehavior } from "./behavior.js";
import { type CommandArgs, typeCommands } from "./commands.js";
import { Gains } from "./gained.js";
import { type FillArgs, fillField, type ReadArgs, readInView } from "./inview.js";
import { Drawing, type DrawingHost, PICTURE_RECIPE } from "./drawing.js";
import { readList } from "./list.js";
import { copyOfRun, copyOfStart, copyOfTask, dropLogs, keepLog, results, Starts } from "./results.js";
import { veiling, masked } from "./mask.js";
import { AUTHORITY, here, linkOf, LOCAL, nameOf, placeOf, readLink, readThere } from "./links.js";
import { treeOf, type Concept } from "./concept.js";
import { DEFAULTS, DesktopTask, FINAL, grantCard, withUsed, type Display, type Settings, type TaskRecord, type Timing } from "./desktop.js";
import { answeredBy, clean, each, lineOf, NEEDS_PREFIX, stateOf } from "./request.js";
import { helperPath, ProcessLink, type HelperLink } from "./link.js";
import { chooseModel, modelSources, runTask, type ModelChoice } from "./runner.js";
import { OWN_CHAT, PRIVILEGE as TEAMS, TeamsAccess } from "./teams.js";
import { fill, systemLang, words, type Lang } from "./text.js";
import { Consent } from "./consent.js";
import { progress, readJob, readTable, type ItemState, type Job } from "./job.js";
import { forRow, rowKey } from "./routine.js";
import { runRows, stepWords } from "./rows.js";
import type { Way } from "./lesson.js";
import { HandsTest } from "./hands.js";
import { fitting } from "./his.js";
import { DRAWS, draws, exe, meant as manualMeant, named, opened, ordinary, usable } from "./auto.js";
import type { Other } from "./split.js";
import { Loop } from "./loop.js";
import { attempts, oneRow, dropRuns, fromTask, keepRun as keepLearned, putBack as putAttemptBack, sessions as learnRuns, undoable } from "./attempts.js";
import { purposeFrom, purposeOf, purposeSaid } from "./purpose.js";
import { copyOf, copyOfHis, Explorer, modes, type Mode, type Session } from "./explore.js";
import { knownTree, routesNode, sayOf } from "./known.js";
import { filled as filledIn, forgetOf as forgetWays, removeRoute, routeOf, routes as routesOf, type Values, wrongWay } from "./route.js";
import { avoid, careIs, putBack as putLearnedBack, takeOut, type Danger, forget as forgetLearned, functionText, groups, idOf, manuals as learnedManuals, restart, setData, tidy as tidyLearned } from "./store.js";
import { again, programName, proved, RECORD, Showing, showMethods } from "./show/index.js";
import { handsOf } from "./show/hands.js";
import { answered, byId, left, Lesson, MOST, toPractise } from "./show/guide.js";
import { keepTask, kindOfFile, numberRead } from "./keep.js";
import { Line } from "./line.js";
import type { Said } from "./says.js";
import { doShown, showOne } from "./show/one.js";
import { filled, type Tried } from "./show/steps.js";
import { sentence, type Tongue } from "./show/words.js";
import * as manuals from "./manual.js";
import { Trace } from "./route.js";
import { checksOf, emptyBin, keepRun, looks, onePage, pathOf, picture, putBack, remove, runs, shareRun, stillThere, tidySeen } from "./seen.js";
import { checksFor, type Check } from "./checks.js";
import { OwnHands, Refusal, tidy, type StretchArgs, type Stretched } from "./own.js";
import { planWeb, Web, type TabState, type WebPlan } from "./web.js";
import { total, used } from "./usage.js";
import { isChat, isPortal, NextTasks, Refused, whoAsks, type Who } from "./who.js";

export { HandsTest };
export * as manual from "./manual.js";
export { fitDrag, offBy, placeDrag } from "./drag.js";
export { drawPicture, namedTools, ownColours, toolsOf, goodEnough, nearEnough, pictureText, wrongText, said as drawnSaid } from "./picture.js";
export { made, meant, PRESETS } from "./behavior.js";
export { commandsIn, itsOwn, packedCommands, pages as gainedPages, together, usedOf } from "./gained.js";
export { fieldsOf, Mixer, mixOf } from "./mix.js";
export { fitPaper } from "./sheet.js";
export { drawTogether, room as roomBeside } from "./four.js";
export * as route from "./route.js";
export { fetchPicture, findPictures, given, waysToGive, wikis } from "./give.js";
export * as known from "./known.js";
export * as calibrate from "./calibrate.js";
export * as curve from "./curve.js";
export { filesKept, filesMeant } from "./wanted.js";
export { attempts, fromTask, oneRow } from "./attempts.js";
export { copyOfTask, results, Starts } from "./results.js";
export { linkOf, readLink } from "./links.js";
export { review } from "./safety.js";
export { Lines, Wire } from "./link.js";
export { exitWords, startWords } from "./exit.js";
export { misplaced, TAKES, tidyActions } from "./tidy.js";
export { claims as claimed, numbers, unread } from "./claims.js";
export { asksOnly, drops, filesIn, kept, means, names } from "./whose.js";
export { ordinary } from "./auto.js";
export * as manualStore from "./store.js";
import { readWays, type Way as Given } from "./ways.js";
export { byNames, readWays, toolsFor, wayLine } from "./ways.js";
export { mayKey, mayPress, wanted } from "./trial.js";
export { askable, forgetOpen, hide, hideOpen, mask, masked as maskAll, veiled } from "./mask.js";
export { Content, contentIn, named1 } from "./content.js";
export { asDepth, Depth, families, further, nextCosts, rootsOf, seenBefore, timeLeft } from "./depth.js";
export { cover, levels, nextOf, usable } from "./cover.js";
export { Reading } from "./expect.js";
export { judge } from "./judge.js";
export { agrees, formula, shown as numberShown } from "./value.js";
export { readNames } from "./names.js";
export { about as partOf, claims, official } from "./read.js";
export { planned, queue as queueOf, remap } from "./goon.js";
export { read as readPlans } from "./expect.js";
export type { HelperLink } from "./link.js";

export interface Options {
  /** A test wants to see each task. */ opened?: (task: DesktopTask) => void;
  /** Start the helper for a task (default: the pinned helper through pkm.process). */
  link?: (ctx: PluginContext, executionId?: string) => Promise<HelperLink>;
  /** Start the helper for the user's own Teams chat. */
  teams?: (ctx: PluginContext) => Promise<HelperLink>;
  /** The helper program and its arguments (default: the pinned helper). */
  helper?: string[];
  timing?: Partial<Timing>;
  lang?: Lang;
  /** Skip model selection (tests). */
  model?: (ctx: PluginContext, preferred: string) => Promise<ModelChoice>;
}

const LEASE_MS = 60_000;
const TREE = "job-tree:";
const PLACES = "list-places";
/** Whether a job works in the open tab of a site, or apart from it: what the user chose last. */
const PAGE_IN = "page-in";
/** What came of the rows of table jobs, by the job's title: a row that was submitted, or may have been, is never submitted
 *  again because the job is started again. */
const ROWS = "job-rows:", WAY = "job-way:";
const ROWS_KEPT = 60 * 24 * 3600_000;

/** Whole paths in a table: files the job may give to the page. */
const filesIn = (job: Job) => job.items.flatMap(i => Object.values(i.values!)).filter(v => /^([A-Za-z]:[\\/]|\\\\|\/).*\.\w{1,8}$/.test(v));

export function createPlugin(options: Options = {}) {
  let ctx: PluginContext;
  const tasks = new Map<string, DesktopTask>();
  let current: DesktopTask | null = null;
  /** It is over, and its list is still on the screen with the result. */
  let ended: DesktopTask | null = null;
  const sessions = new Map<string, DesktopTask>(), SHARE_PREFIX = "pkm.desktop/share:";
  const timing: Timing = { grantTimeoutMs: 5 * 60_000, ...options.timing };
  const lang = options.lang ?? systemLang();
  /** Jobs whose items an agent starts one by one, by asker and title. */
  const jobs = new Map<string, Job>();
  const next = new NextTasks(), refused = new Refused();
  const saveTimers = new Map<string, NodeJS.Timeout>();

  async function settings(): Promise<Settings> {
    try {
      const { values } = await ctx.call<{ values: Partial<Settings> }>("pkm.settings", "values", { plugin: ctx.id }, { deadlineMs: 5000 });
      return { ...DEFAULTS, ...Object.fromEntries(Object.entries(values ?? {}).filter(([, v]) => v !== undefined && v !== null)) } as Settings;
    } catch {
      return { ...DEFAULTS };
    }
  }

  /** What the models saw: not older and not more than the settings say. Without them nothing is deleted. */
  const tidied = async () => {
    try {
      const { values } = await ctx.call<{ values: Partial<Settings> }>("pkm.settings", "values", { plugin: ctx.id }, { deadlineMs: 5000 }), n = (v: unknown, or: number) => typeof v === "number" && v > 0 ? v : or;
      await tidySeen(ctx, { days: n(values?.seenDays, DEFAULTS.seenDays), bytes: n(values?.seenMegabytes, DEFAULTS.seenMegabytes) * 1e6 }, task => { const t = tasks.get(task); return !!t && !t.final; });
    } catch (error) { ctx.log.warn(`what models saw is not tidied: ${(error as Error).message}`); }
  };
  const recordOf = async (id: string) => tasks.get(id)?.record ?? (await ctx.store.get<TaskRecord>(`task:${id}`).catch(() => null))?.value ?? undefined;
  /** Whole tasks that were just deleted, for the seconds in which it can be undone. */
  const deleted = new Map<string, TaskRecord[]>();

  async function deleteTasks(ids: string[], whole: boolean, n?: number[]) {
    const over = ids.filter(id => { const t = tasks.get(id); return !t || t.final; });
    if (!over.length) throw new Error("the task still works; it can be deleted when it is over");
    const r = await remove(ctx, over.map(task => ({ task, ...(whole || !n ? {} : { pictures: n }) })));
    if (whole) {
      const records = (await Promise.all(over.map(recordOf))).filter(x => x !== undefined);
      await ctx.store.commit({ changes: over.map(id => ({ key: `task:${id}`, value: null })) });
      for (const id of over) tasks.delete(id);
      deleted.set(r.undo, records);
      setTimeout(() => deleted.delete(r.undo), r.ms + 2000).unref?.();
    }
    return { ...r, tasks: over.length };
  }
  async function tasksBack(undo: string) {
    const records = deleted.get(undo), back = await putBack(ctx, undo);
    if (records?.length) await ctx.store.commit({ changes: records.map(r => ({ key: `task:${r.id}`, value: r })) });
    deleted.delete(undo);
    return back.length;
  }
  /** Every task that is kept, also the one at work. */
  async function allTasks(most = 200): Promise<TaskRecord[]> {
    const live = [...tasks.values()].map(t => t.view()), seen = new Set(live.map(t => t.id));
    const { entries } = await ctx.store.list<TaskRecord>({ prefix: "task:", limit: 1000 }).catch(() => ({ entries: [] as Array<{ key: string; value: TaskRecord }> }));
    return [...live, ...entries.map(e => e.value).filter(t => !seen.has(t.id))].sort((a, b) => b.createdAt - a.createdAt).slice(0, most);
  }

  function persist(task: DesktopTask, durable: boolean) {
    const write = () => {
      saveTimers.delete(task.id);
      void ctx.store.commit({ changes: [{ key: `task:${task.id}`, value: task.view() }] }).catch(e => ctx.log.warn(`saving task ${task.id}: ${(e as Error).message}`));
    };
    clearTimeout(saveTimers.get(task.id));
    if ((task.record.job?.steps || task.record.job?.learn) && !task.ofJob && durable) keepRows(task.record.job);
    if (durable) write();
    else { const t = setTimeout(write, 400); t.unref?.(); saveTimers.set(task.id, t); }
    void ctx.publish("desktop.task.changed", { taskId: task.id, state: task.state, step: task.record.step }, { durable: false }).catch(() => undefined);
    if (task.final && durable) void ctx.publish("desktop.task.ended", { taskId: task.id, state: task.state, reason: task.record.reason ?? null }).catch(() => undefined);
  }

  const rowsOf = async (title: string) => (await ctx.store.get<{ at: number; rows: Record<string, ItemState> }>(`${ROWS}${title.toLowerCase()}`).catch(() => null))?.value?.rows ?? {};
  /** How a table was done: kept under the job's name, and used again for a table with the same columns in the same place. */
  async function wayOf(job: Job | undefined): Promise<{ way: Way | null; keep: (way: Way) => void }> {
    if (!job?.learn) return { way: null, keep: () => undefined };
    const key = `${WAY}${job.way!.toLowerCase()}`, columns = Object.keys(job.items[0].values!).sort().join("|");
    const was = (await ctx.store.get<Way>(key).catch(() => null))?.value;
    if (!(await settings()).keepWays) return { way: null, keep: () => undefined };
    const treeKey = `${TREE}${job.way!.toLowerCase()}`;
    let last = "", tree = (await ctx.store.get<Concept>(treeKey).catch(() => null))?.value ?? undefined;
    return { way: was && [...was.columns].sort().join("|") === columns ? was : null, keep: way => {
      tree = treeOf(way, job.title, job.right, tree);
      const now = JSON.stringify([way.steps, way.columns]), same = now === last, value = tree;
      last = now;
      keeping = keeping.then(() => ctx.store.commit({ changes: [...(same ? [] : [{ key, value: { ...way, at: Date.now() } }]), { key: treeKey, value }] })).catch(error => ctx.log.warn(`keeping how a job is done: ${(error as Error).message}`));
    } };
  }
  let keeping: Promise<unknown> = Promise.resolve();
  /** Before the button is pressed (`sending`), and when a row is over. */
  /** Whether the last of these is on the disk. */
  let rowsKept = true;
  function keepRows(job: Job) {
    // What was saved is seen in the folder (saving.ts).
    if (job.save) return;
    const now = Object.fromEntries(job.items.flatMap(i => i.sending || i.state === "check" ? [[rowKey(i.values!), "check"]] : i.state === "done" ? [[rowKey(i.values!), "done"]] : []));
    if (job.steps && !job.steps.some(s => s.do === "submit") || !Object.keys(now).length) return;
    keeping = keeping.then(async () => {
      const before = await rowsOf(job.title), key = `${ROWS}${job.title.toLowerCase()}`;
      // Not submitted after all: then it is open again.
      const open = new Set(job.items.filter(i => i.state === "working" && !i.sending).map(i => rowKey(i.values!)));
      await ctx.store.commit({ changes: [{ key, value: { at: Date.now(), rows: { ...Object.fromEntries(Object.entries(before).filter(([k]) => !open.has(k))), ...now } } }] });
      rowsKept = true;
    }).catch(error => { rowsKept = false; ctx.log.warn(`keeping the rows of a job: ${(error as Error).message}`); });
  }

  /** Keeps the plugin awake while a window of it is open, and holds nothing back (PKM before 5.1.59 keeps nothing back for any). What ends it; null: it could not be. */
  async function resting(en: string, zh: string): Promise<(() => Promise<void>) | null> {
    try {
      const made = await ctx.executions.create({ kind: "desktop-list", start: true, leaseMs: LEASE_MS, standing: true, title: { en, "zh-hans": zh } } as never), { id } = made.execution, epoch = made.lease!.epoch;
      const end = () => ctx.executions.update(id, epoch, { state: "succeeded", result: {} }).then(() => undefined, () => undefined);
      const beat = setInterval(() => void ctx.executions.heartbeat(id, epoch, { leaseMs: LEASE_MS }).catch(() => undefined), LEASE_MS / 3);
      beat.unref?.();
      return async () => { clearInterval(beat); await end(); };
    } catch { return null; }
  }

  async function startLink(executionId?: string): Promise<HelperLink> {
    if (options.link) return options.link(ctx, executionId);
    if (options.helper) return ProcessLink.start(ctx, options.helper[0], executionId, options.helper.slice(1));
    const program = helperPath(ctx);
    if (!program) throw new Error(`Desktop Control works on Windows; this PKM runs on ${process.platform}. From another machine, ask the Windows PKM (Portal) — coming in a later version.`);
    return ProcessLink.start(ctx, program, executionId);
  }

  const hands = new HandsTest(() => ctx, () => readyLink(displays => grantCard(lang, { kind: "task", goal: "…", model: "…", settings: DEFAULTS, displays })), lang, options.timing?.handsAskMs);

  /** He shows PKM how something is done (src/show). It and a task never have the desktop at the same time. */
  const showHost = { ctx: () => ctx, book: (exe: string, about: Record<string, string> | null) => programs.bookOf(exe, about), get version() { return ctx.manifest.version; }, start: async () => (await readyLink(displays => grantCard(lang, { kind: "task", goal: "…", model: "…", settings: DEFAULTS, displays }))).link,
    busy: () => current && !current.final && !(showing.forTask === current.id && current.state === "paused") ? words(lang).hands.busy : hands.now ? "you test mouse and keyboard just now" : null };
  const showing = new Showing(showHost), starts = new Starts(() => ctx);
  let cleared: Promise<void> | null = null;

  const teams = new TeamsAccess(() => ctx, async () => {
    if (options.teams) return options.teams(ctx);
    const program = helperPath(ctx);
    if (!program) throw refuse("windows-only", "this works on Windows only");
    return ProcessLink.start(ctx, program, undefined, ["--teams", OWN_CHAT]);
  }, () => !!current && !current.final);
  const teamsPossible = () => !!options.teams || !!helperPath(ctx);

  /** A started helper that reaches the desktop and can draw `card`; throws, with the helper closed, when it cannot. */
  async function readyLink(card: (displays: Display[]) => Record<string, unknown>, executionId?: string): Promise<{ link: HelperLink; version: string; displays: Display[] }> {
    const link = await startLink(executionId);
    try {
      const hello = await link.request<{ version?: string; interactive: boolean; reason?: string | null; displays?: Display[] }>("hello", {}, 10_000);
      if (!hello.interactive) throw new Error(hello.reason || "PKM cannot reach your desktop now");
      const displays = (hello.displays ?? []).filter(d => typeof d.number === "number");
      await link.request("check", card(displays), 10_000).catch(error => {
        throw link.alive ? new Error(`the desktop helper cannot draw the permission card: ${(error as Error).message}`) : error;
      });
      return { link, version: hello.version ?? "", displays };
    } catch (error) {
      await link.close().catch(() => undefined);
      throw error;
    }
  }

  const programs = new Programs({ ctx: () => ctx, link: async () => (await readyLink(displays => grantCard(lang, { kind: "task", goal: "…", model: "…", settings: DEFAULTS, displays }))).link,
    blocked: async () => { const s = await settings(); return { blocked: s.blockedApps, allowed: s.allowedApps }; } });
  /** "Do you mean this one?" on his screen. His Yes makes the word a name of that program: it is asked once. */
  async function askWhich(task: DesktopTask, link: HelperLink, name: string, ask: Program[]): Promise<Program | null> {
    const w = words(lang), g = grantCard(lang, { kind: "task", goal: name, model: "", settings: DEFAULTS });
    const label = (p: Program) => [p.names?.[0] ?? p.name, p.maker, p.store ? w.which.store : p.exe].filter(Boolean).join(" · ");
    const said = new Promise<Program | null>(resolve => {
      const off = link.onEvent(e => { if (e.event !== "card" || e.card !== "which" || !["yes", "no"].includes(String(e.button))) return; over(e.button === "yes" ? ask[Number((e.options as { program?: string } | undefined)?.program ?? 0)] ?? null : null); });
      const timer = setInterval(() => { if (task.final) over(null); }, 300), late = setTimeout(() => over(null), 5 * 60_000);
      const over = (p: Program | null) => { off(); clearInterval(timer); clearTimeout(late); resolve(p); };
    });
    await link.request("card", { ...g, card: "which", title: fill(w.which.title, { name }), rows: [...(ask.length > 1 ? [{ style: "choice", id: "program", text: w.which.one, value: "0", items: ask.map((p, i) => ({ id: String(i), label: label(p), ...(p.id ? { icon: p.id } : {}) })) }] : [{ style: "text", text: label(ask[0]), ...(ask[0].id ? { icons: [ask[0].id] } : {}) }]), { style: "note", text: fill(w.which.note, { name }) }],
      buttons: [{ id: "yes", label: ask.length > 1 ? w.which.this : w.which.yes, primary: true }, { id: "no", label: w.which.no }] });
    const p = await said;
    await link.request("card.hide", { card: "which" }).catch(() => undefined);
    if (!p) return null;
    await programs.named(p, name, true).catch(error => ctx.log.warn(`the name ${name}: ${(error as Error).message}`));
    return { ...p, names: [...(p.names ?? []), name] };
  }

  /** A task with its helper and execution; ends both with the task. Nothing is asked of the user before the helper is ready. */
  async function open(asked: { goal: string; context?: string; apps?: unknown; asker?: Asker; kind?: "task" | "session"; job?: Job; web?: WebPlan; hands?: boolean; ways?: Given[] }, s: Settings, model: string, who?: Who, fromChat = false, again?: (names: string[]) => Promise<void>, forJob?: { consent: Consent | null; allowed: boolean; looks: boolean; rest: Set<string> }, chosen?: Program): Promise<DesktopTask> {
    const { web: plan, ...rest } = asked;
    const site = plan?.sites[0] ?? "", kept = plan?.open ? (await ctx.store.get<Record<string, "open" | "window">>(PAGE_IN).catch(() => null))?.value ?? {} : {};
    if (plan?.open) plan.in = plan.open.why ? "window" : kept[site] ?? "open";
    const keepPage = (where: "open" | "window") => { if (kept[site] !== where) void ctx.store.commit({ changes: [{ key: PAGE_IN, value: Object.fromEntries([...Object.entries(kept).filter(([k]) => k !== site), [site, where]].slice(-50)) }] }).catch(() => undefined); };
    const web = plan ? { browser: plan.browser, sites: plan.sites, folders: plan.folders, ...(plan.open ? { open: plan.open, in: plan.in } : {}) } : undefined;
    const goal = { ...rest, apps: appNames(asked.apps), ...(web ? { web } : {}) };
    // Now, while the agent's own call is served: the kernel says who asks.
    const consent = asked.kind === "session" ? null : forJob ? forJob.consent : await Consent.of(ctx);
    // One helper at a time: that of the list is not needed any more.
    await programs.close();
    if (current && !current.final) throw new Error(`another desktop task is ${current.state === "needs-grant" ? "waiting for your permission" : "running"} (${current.id}); stop it first`);
    if (hands.now) throw new Error("the user tests mouse and keyboard just now; try again in a minute");
    if (showing.now) throw new Error("USER_RECORDS: the user shows PKM something on the desktop just now; try again when they are done");
    // The list of the job before makes room.
    ended?.closeList();
    const created = await ctx.executions.create({ kind: "desktop-task", input: { goal: goal.goal.slice(0, 200) }, start: true, leaseMs: LEASE_MS, title: each(l => words(l).running.task) } as never);
    const execution = { id: created.execution.id, epoch: created.lease!.epoch };
    let link: HelperLink, displays: Display[];
    try {
      ({ link, displays } = await readyLink(found => grantCard(lang, { kind: goal.kind ?? "task", goal: goal.goal, hands: goal.hands, ways: goal.ways, job: goal.job, web, apps: goal.apps, who: goal.asker ? shownName(goal.asker) : who?.name, model, settings: s, displays: found }), execution.id));
    } catch (error) {
      await ctx.executions.update(execution.id, execution.epoch, { state: "failed", error: { message: (error as Error).message } }).catch(() => undefined);
      await starts.missed("task", goal.apps?.[0]?.replace(/\.exe$/i, "") ?? "", error);
      throw error;
    }
    // The privilege `approvals.screen` is declared with the PKM that knows it.
    const vouched = !!forJob && await ctx.call<{ plugins: Array<{ id: string; grantedPrivileges?: string[] }> }>("pkm.kernel", "plugins", {}, { deadlineMs: 5000 }).then(r => !!r.plugins.find(p => p.id === ctx.id)?.grantedPrivileges?.includes("approvals.screen"), () => false);
    const places = (await ctx.store.get<Record<string, unknown>>(PLACES).catch(() => null))?.value ?? {};
    const task: DesktopTask = new DesktopTask(ctx, link, goal, s, lang, timing, persist, fromChat, { displays, places, pace: await hands.pace(), keepPlace, keepPage, written: async (): Promise<boolean> => { if (forJob) return doer().sending(task).then(() => true, (error: Error) => { ctx.log.warn(`a row of a job: ${error.message}`); return false; }); await keeping; return rowsKept; },
      ...(forJob ? { job: { allowed: forJob.allowed, vouched, rest: forJob.rest, over: () => doer().over(task) } } : {}), again, who, until: goal.kind === "session" ? null : next.covers(who, goal.apps),
      allowNext: until => next.allow(who?.key, until, goal.apps), refused: () => { next.end(); refused.say(who); } });
    task.consent = consent;
    // The names are looked up when he is asked, with the helper that is there; `chosen`: he picked it from the list himself.
    task.which = async () => {
      const names = task.record.apps;
      if (!names?.length) return null;
      const all = chosen ? [chosen] : await programs.all(link).catch(error => { ctx.log.warn(`the list of programs: ${(error as Error).message}`); return [] as Program[]; }), got: Program[] = [];
      for (const name of names) {
        const f = meant(all, name), p = f.program ?? (f.ask?.length ? await askWhich(task, link, name, f.ask) : null);
        if (task.final) return null;
        if (!p) return fill(words(lang).which.none, { name });
        if (p.never) return fill(words(lang).which.never, { name: p.name });
        got.push(p);
      }
      task.record.apps = [...new Set(got.map(p => p.exe.toLowerCase()))];
      task.record.appNames = Object.fromEntries(got.map(p => [p.exe.toLowerCase(), p.names?.[0] ?? p.name]));
      task.record.appEntries = Object.fromEntries(got.flatMap(p => p.id || p.path ? [[p.exe.toLowerCase(), p.id || p.path]] : []));
      task.programs = Object.fromEntries(got.filter(p => p.id).map(p => [p.exe.toLowerCase(), p.id]));
      return null;
    };
    task.entryOf = exe => programs.entry(exe, link);
    task.program = async name => {
      if (task.opens?.[name.toLowerCase()]) return { exe: task.opens[name.toLowerCase()] };
      const limit = task.record.apps, all = (await programs.all(link).catch(() => [] as Program[])).filter(p => !p.never && (!limit?.length || limit.includes(p.exe.toLowerCase()))), hits = search(all, name).filter(p => limit?.length || fits(p, name) >= 80), exes = [...new Set(hits.map(p => p.exe.toLowerCase()))];
      if (exes.length === 1 || limit?.length && exes.length) { if (hits[0].id) await link.request("programs.use", { programs: { [exes[0]]: hits[0].id } }, 5000).catch(() => undefined); return { exe: exes[0] }; }
      return { why: exes.length ? `“${name}” can be ${hits.slice(0, 5).map(p => `${p.name} (${p.exe})`).join(", ")}: say which` : `no program called “${name}” is installed here${limit?.length ? `; this task may use ${limit.join(", ")}` : ""}` };
    };
    task.showOne = a => showOne(ctx, showing, task, a);
    task.doShown = a => doShown(showing, task, { ...a, taken: words(lang).againTaken });
    options.opened?.(task);
    if (plan) {
      task.web = new Web(ctx, task.id, plan, state => task.tabIs(state));
      try { await task.web.begin(goal.job?.title ?? goal.goal, forJob?.looks); } catch (error) {
        await task.end("failed", `Real Browser: ${(error as Error).message}`);
        await link.close().catch(() => undefined);
        await ctx.executions.update(execution.id, execution.epoch, { state: "failed", error: { message: (error as Error).message } }).catch(() => undefined);
        throw error;
      }
    }
    link.onEvent(e => { if (e.event === "stop") next.end(); });
    // The emergency stop means everything PKM does on this screen.
    link.onEvent(e => { if (e.event === "stop" && e.reason !== "overlay") void teams.endAll().catch(error => ctx.log.warn(`turning Teams access off: ${(error as Error).message}`)); });
    tasks.set(task.id, task);
    current = task;
    void line.view().then(v => task.waits(v.line.map(w => w.title)), () => undefined);
    const beat = setInterval(() => void ctx.executions.heartbeat(execution.id, execution.epoch, { leaseMs: LEASE_MS }).catch(() => undefined), LEASE_MS / 3);
    beat.unref?.();
    void (async () => {
      while (!task.final) await task.waitChange(5000);
      clearInterval(beat);
      // The next one can begin while this list is still read.
      if (current === task) [current, ended] = [null, task];
      // The screen says what came of it first.
      const over = () => ctx.executions.update(execution.id, execution.epoch, task.state === "failed"
        ? { state: "failed", error: { message: task.record.reason ?? "failed" } } : { state: "succeeded", result: { state: task.state, ...(task.record.result?.status === "partly" ? { status: "partly" } : {}) } }).catch(() => undefined);
      // The list that is still read only keeps the helper alive: an update need not wait for it.
      const list = await resting(words("en").running.list, words("zh-hans").running.list);
      if (list) await over();
      await Promise.race([task.said(), link.alive ? new Promise(() => undefined) : Promise.resolve()]);
      await link.close().catch(() => undefined);
      if (list) await list(); else await over();
      if (current === task) current = null;
      if (ended === task) ended = null;
      void line.next(task.state === "stopped");
      void tidied();
      // Keep the last 20 tasks in memory; the store keeps their text record.
      if (tasks.size > 20) for (const id of [...tasks.keys()].slice(0, tasks.size - 20)) tasks.delete(id);
    })();
    persist(task, true);
    return task;
  }

  /** Where the user had the task list, by screen layout; the last 12 layouts. */
  let kept: Promise<unknown> = Promise.resolve();
  function keepPlace(layout: string, place: unknown) {
    if (!layout || layout.length > 600 || !place || typeof place !== "object") return;
    kept = kept.then(async () => {
      const { [layout]: _, ...others } = (await ctx.store.get<Record<string, unknown>>(PLACES))?.value ?? {};
      await ctx.store.commit({ changes: [{ key: PLACES, value: Object.fromEntries([...Object.entries(others), [layout, place]].slice(-12)) }] });
    }).catch(error => ctx.log.warn(`keeping the task list's place: ${(error as Error).message}`));
  }

  /** A page the task is about, when a window of Real Browser can show it: named by the caller, or an address in the goal whose
   *  site such a window shows already. Without Real Browser everything is as before. */
  async function pageFor(args: any, goal: string): Promise<WebPlan | undefined> {
    const words = `${goal}\n${String(args?.context ?? "")}`, files = [...words.matchAll(/[A-Za-z]:\\[^"<>|*?\n]+?\.\w{1,5}\b/g)].map(m => m[0]);
    if (args?.web?.url) return planWeb(ctx, { url: String(args.web.url), browser: args.web.browser === undefined ? undefined : String(args.web.browser) }, [], files);
    const url = /https:\/\/[^\s"'<>()，。；]+/.exec(words)?.[0].replace(/[.,;:]+$/, "");
    if (!url) return undefined;
    return planWeb(ctx, { url }, [], files, true).catch(() => undefined);
  }

  async function startTask(goal: { goal: string; context?: string; apps?: unknown; asker?: Asker; job?: Job; web?: WebPlan; most?: TaskRecord["most"]; given?: string; checks?: Check[]; ways?: Given[]; /** He chose it from the list, for this task. */ program?: Program; /** A step of an automation: its words with {names}, and their values. The way it went is kept with them. */ way?: { template: string; values: Values } }, fromChat: boolean, who?: Who, again?: (names: string[]) => Promise<void>) {
    const minutes = refused.minutes(who);
    if (minutes) throw new Error(`REFUSED_RECENTLY: the user did not allow a task of ${who!.name} just now; they are not asked again for ${minutes} min. Do not repeat the call; ask them first if it is still needed.`);
    const s = await settings();
    if (goal.job?.steps) {
      // No model decides anything here.
      const task = await open(goal, s, "", who, fromChat, again);
      void (async () => {
        try { if (await task.requestGrant("")) await runRows(task, task.web!, lang); } catch (error) { await task.end("failed", (error as Error).message); }
      })();
      return task;
    }
    const choice = options.model ? await options.model(ctx, s.model) : chooseModel(await modelSources(ctx), s.model);
    const { program, ...asked } = goal, task = await open(program ? { ...asked, apps: [program.exe.toLowerCase()] } : asked, s, choice.label, who, fromChat, again, undefined, program);
    void (async () => {
      try {
        // A program whose manual has proven functions: they are taken first, from wherever the task comes. The rest goes on as in any task.
        const byManual = (app: string, here: boolean, others: Other[] = [], fresh?: string) => new Loop(ctx, task, { provider: choice.provider, model: choice.model, label: choice.label }, { app, goal: goal.goal, limits: { nano: Math.min(s.maxCredits, goal.most?.credits ?? Infinity) * 1e9, minutes: s.workMinutes }, auto: { here, his: !who || fromChat }, others, ...(fresh ? { fresh } : {}) }, lang);
        const works = async (loop: Loop): Promise<boolean> => {
          task.onSaid = s => loop.hears(s);
          const rest = await (working = loop).run().finally(() => { task.onSaid = null; });
          if (loop.again && !task.final) return anew(loop, loop.again);
          if (rest === null || task.final) return true;
          if (rest) task.record.context = [task.record.context, rest].filter(Boolean).join("\n");
          return false;
        };
        // He said something in the middle: the same with his words in it. They count more than what was asked first. His picture is the picture.
        const anew = async (was: Loop, s: Said): Promise<boolean> => {
          goal.goal = `${goal.goal}\nWhile it was done the user said, and that counts more: ${s.text || "take the picture I give you"}`;
          const next = byManual(was.app, true);
          await next.follows(was, s).catch(error => ctx.log.warn(`what he said: ${(error as Error).message}`));
          return works(next);
        };
        const his = !who || fromChat, meansIt = async () => { const m = await manualMeant(ctx, task.record); if (m) return byManual(m.app, false, m.others); if (!his || !ordinary(task.record)) return null; const p = program ?? named(goal.goal, await programs.all(task.link).catch(() => [])); 
          if (p) return byManual(p.exe.toLowerCase(), false, [], p.name);
          // What to draw and not where: a program whose manual draws, else one that is looked for by its name.
          if (!DRAWS.test(goal.goal)) return null;
          const known = (await learnedManuals(ctx).catch(() => [])).find(draws);
          if (known) return byManual(exe(known), false);
          const mine = byManual("", false, [], ""), can = (await programs.all(task.link).catch(() => [])).filter(x => !x.never);
          return await mine.picks(can.slice(0, 250).map(x => ({ name: x.names?.[0] ?? x.name, exe: x.exe }))).catch(() => false) ? mine : null;
        };
        // The same task was done before: the same steps, without thinking.
        task.kept = goal.way;
        let route = (his || goal.way) && ordinary(task.record) ? await routeOf(ctx, goal.way?.template ?? goal.goal, goal.way?.values).catch(() => null) : null;
        if (route) { const { steps } = route; task.chose = async word => { if (word === "anew") route = null; }; task.ahead = { parts: route.need.map(n => steps[n - 1]?.intent ?? "").filter(Boolean), doubt: null, note: fill(words(lang).loop.knownWay, { n: Math.max(1, Math.round(route.ms / 60_000)) }), other: { id: "anew", label: words(lang).loop.anew } }; }
        // His own words: what will be done is worked out first, so that the card can say it. For anybody else nothing is spent before he allows it.
        const knew = !!route;
        let loop = his && !route ? await meansIt() : null;
        if (loop) {
          const mine = loop;
          task.chose = word => mine.chose(word);
          task.settles = word => mine.settles(word);
          task.takes = way => mine.takes(way);
          task.thinks(true);
          try { task.ahead = await loop.ahead(); } catch (error) { ctx.log.warn(`the parts of the task: ${(error as Error).message}`); }
          task.thinks(false);
        }
        if (!(await task.requestGrant(choice.label, choice.source, choice.direct))) return;
        if (!his && !route || knew && !route) loop = await meansIt();
        if (loop && await works(loop)) return;
        if (ordinary(task.record) && !loop?.didParts) task.trace = new Trace();
        await runTask(ctx, task, choice, lang, await wayOf(goal.job), loop ? undefined : async name => await opened(ctx, task.record, name) && await works(byManual(name, true)), route, !ordinary(task.record) ? null : async () => {
          // What a stage can be done with beside the hand. Where the manual was used already for all of it, it is not taken twice.
          const [found, books] = await Promise.all([fitting(ctx, goal.goal), loop ? [] : learnedManuals(ctx).catch(() => [])]);
          return { his: found, manuals: books.filter(usable).slice(0, 8).map(m => ({ app: exe(m), name: m.name })), manual: async (app, what) => {
            const by = new Loop(ctx, task, { provider: choice.provider, model: choice.model, label: choice.label }, { app, goal: what, limits: { nano: Math.min(s.maxCredits, goal.most?.credits ?? Infinity) * 1e9 - (task.record.usage.copilotNanoAiu ?? 0), minutes: s.workMinutes }, auto: { here: false, inner: true }, exam: true }, lang);
            task.onSaid = said => { by.hears(said); return false; };
            const r = await by.exam().finally(() => { task.onSaid = null; });
            return { done: r.status === "done", saw: clean(r.status === "done" ? r.parts.map(p => `${p.name}: ${p.saw ?? p.state}`).join("; ") : r.why ?? r.status, 400) };
          } };
        });
      } catch (error) {
        await task.end("failed", (error as Error).message);
      }
    })();
    return task;
  }

  /** What he starts while something is at work (line.ts). */
  const line = new Line({ ctx: () => ctx, busy: () => !!current && !current.final, pauseMs: options.timing?.lineMs, start: w => w.kind === "learn" ? learnProgram(w.args) : his(w.args), changed: titles => {
    if (current && !current.final) current.waits(titles); else void ctx.publish("desktop.task.changed", { taskId: "", state: "", step: 0 }, { durable: false }).catch(() => undefined);
  } });
  /** What he typed on the page. */
  async function his(args: any): Promise<{ taskId: string }> {
    const goal = clean(args?.goal, 2000);
    // The program whose User manual he sees beside his words.
    if (args?.app || args?.program) { const credits = Math.min(300, Math.max(1, Number(args.credits) || 20)); return { taskId: (await startTask({ goal, program: await chosenBy(args), most: { credits } }, false)).id }; }
    const web = await pageFor({}, goal);
    return { taskId: (await startTask({ goal, ...(web ? { web } : {}) }, false)).id };
  }

  /** Tasks whose caller does the work itself (own.ts). */
  const own = new Map<string, OwnHands>();
  const IDLE_MS = options.timing?.ownIdleMs ?? 10 * 60_000;
  async function startOwn(goal: { goal: string; context?: string; apps?: unknown; asker?: Asker }, fromChat: boolean, who?: Who): Promise<DesktopTask> {
    const minutes = refused.minutes(who);
    if (minutes) throw new Error(`REFUSED_RECENTLY: the user did not allow a task of ${who!.name} just now; they are not asked again for ${minutes} min. Do not repeat the call; ask them first if it is still needed.`);
    const task = await open({ ...goal, hands: true }, await settings(), "", who, fromChat), mine = new OwnHands(ctx, task);
    own.set(task.id, mine);
    void (async () => {
      try {
        if (await task.requestGrant("")) while (!task.final) {
          await task.waitChange(Math.min(5000, IDLE_MS / 2));
          // The user has the computer, or is asked something: that is no idling.
          if (mine.busy || task.state !== "running") mine.used = Date.now();
          else if (Date.now() - mine.used > IDLE_MS) await task.end("done", words(lang).ownIdle, words(lang).ownDone);
        }
      } catch (error) { await task.end("failed", (error as Error).message); }
      setTimeout(() => own.delete(task.id), 30 * 60_000).unref?.();
    })();
    return task;
  }
  /** The program of a call of the page: the one he chose from the list; a word only when it is exactly the name of one, else the page asks. */
  async function chosenBy(args: any): Promise<Program> {
    if (args?.program?.id || args?.program?.window !== undefined) return programs.one(args.program);
    const name = clean(args?.app, 80);
    if (!name) throw new Error("which program?");
    const f = meant(await programs.all(), name);
    if (!f.program) throw Object.assign(new Error(fill(words(lang).which.none, { name })), { code: "WHICH" });
    if (f.program.never) throw new Error(fill(words(lang).which.never, { name: f.program.name }));
    return f.program;
  }
  /** One manual, one program: what he chose is the manual's program from now on, unless that one is still there. */
  async function owns(p: Program): Promise<void> {
    const other = await programs.taken(p);
    if (other) throw new Error(fill(words(lang).which.taken, { name: p.names?.[0] ?? p.name, other }));
    await programs.bind(p.book ?? idOf(p.exe), p);
  }
  /** A task from the User manual (loop.ts), inside a task of its own. */
  let working: Loop | null = null;
  async function workFromManual(args: any): Promise<{ taskId: string }> {
    const goal = clean(args?.goal, 2000), credits = Math.min(300, Math.max(1, Number(args?.credits) || 20)), minutes = Math.min(60, Math.max(1, Number(args?.minutes) || 10));
    if (!goal) throw new Error("what, and in which program?");
    const s = await settings(), choice = options.model ? await options.model(ctx, s.model) : chooseModel(await modelSources(ctx), s.model), program = await chosenBy(args), file = program.exe.toLowerCase(), app = program.book ? `${program.book}.exe` : file, title = program.names?.[0] ?? program.name;
    await owns(program);
    const task = await open({ goal: fill(words(lang).loop.goal, { app: title, goal, credits, minutes }), apps: [file], hands: true }, s, choice.label, undefined, false, undefined, undefined, program);
    if (app !== file) task.opens = { [app]: file };
    const mine = working = new Loop(ctx, task, { provider: choice.provider, model: choice.model, label: choice.label }, { app, goal, limits: { nano: credits * 1e9, minutes }, ...(args?.exam === true ? { exam: true as const } : {}) }, lang);
    void (async () => {
      try {
        if (await task.requestGrant(choice.label, choice.source, choice.direct)) {
          if (args?.exam !== true) await mine.run();
          else { const r = await mine.exam(Array.isArray(args.page) ? args.page : []); mine.log.push({ what: "examined", ...r }); await task.end(r.status === "done" ? "done" : "failed", r.why ?? "", r.why ?? ""); }
        }
      } catch (error) { await task.end("failed", (error as Error).message); }
      await keepLog(ctx, task.view(), mine.log).catch(e => ctx.log.warn(`what the task did is not kept: ${(e as Error).message}`));
    })();
    return { taskId: task.id };
  }
  /** "Learn a program" (explore.ts): one at a time, inside a task of its own. */
  let learning: Explorer | null = null;
  /** The run is kept while it goes on, so that a PKM that ends in the middle leaves what was found. */
  let learnSaved = 0;
  const keepLearning = (session: Session, now: boolean) => { if (now || Date.now() - learnSaved > 5000) { learnSaved = Date.now(); void keepLearned(ctx, session).catch(e => ctx.log.warn(`the learning run is not kept: ${(e as Error).message}`)); } };
  async function learnProgram(args: any): Promise<{ taskId: string; attempt: string }> {
    const limit = Number(args?.limit), mode: Mode = args?.mode === "with" ? "with" : "own";
    const look = args?.look === true, want = Array.isArray(args?.want) ? args.want.map(String).slice(0, 20) as string[] : [], under = args?.under && (args.under.area || args.under.fn) ? { ...(args.under.fn ? { fn: clean(args.under.fn, 200) } : { area: idOf(clean(args.under.area, 200)) }), name: clean(args.under.name, 120) } : undefined;
    if (!look && !(Number.isInteger(limit) && limit >= 1 && limit <= 1_000_000)) throw new Error("limit: a whole number of credits, 1 or more");
    if (!modes().includes(mode)) throw new Error("this way of learning is not there yet");
    const s = await settings(), choice = options.model ? await options.model(ctx, s.model) : chooseModel(await modelSources(ctx), s.model), program = await chosenBy(args), file = program.exe.toLowerCase(), app = program.book ? `${program.book}.exe` : file, title = program.names?.[0] ?? program.name;
    await owns(program);
    const task = await open({ goal: fill(look ? words(lang).learnLook : words(lang).learnGoal, { app: title, limit }), apps: [file], hands: true }, s, choice.label, undefined, false, undefined, undefined, program);
    if (app !== file) task.opens = { [app]: file };
    if (args?.over === true) await restart(ctx, app);
    const mine = learning = new Explorer(ctx, task, { provider: choice.provider, model: choice.model, label: choice.label }, { app, title, limit: look ? 0 : limit * 1e9, mode, about: clean(args?.about, 300), want, look, ...(args?.exam === true ? { exam: true } : {}), depth: asDepth(args?.depth), ...(under ? { under } : {}), ...(options.timing?.quick === false ? { sweep: false } : {}), ...(options.timing?.waitMs ? { waitMs: options.timing.waitMs } : {}) }, () => {
      keepLearning(mine.session, !!mine.session.endedAt);
      void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
    });
    // Before anything can go wrong with it: a run that ends at once is there too.
    await keepLearned(ctx, mine.session).catch(e => ctx.log.warn(`the learning run is not kept: ${(e as Error).message}`));
    void (async () => {
      try { if (await task.requestGrant(choice.label, choice.source, choice.direct)) await mine.run(); else { mine.session.state = "stopped"; mine.session.why = task.record.reason; } } catch (error) { mine.session.state = "failed"; mine.session.why = (error as Error).message; await task.end("failed", (error as Error).message); }
      mine.session.endedAt ??= Date.now();
      await programs.bind(program.book ?? idOf(app), program).catch(() => undefined);
      keepLearning(mine.session, true);
      void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
    })();
    return { taskId: task.id, attempt: `learn:${mine.session.id}` };
  }
  /** `run`: its functions stand in the tree of its program, with what came of them. */
  async function known(run?: Session) {
    await (cleared ??= tidyLearned(ctx).catch(() => undefined));
    const [books, told, all, runsKept] = await Promise.all([learnedManuals(ctx), manuals.list(ctx), allTasks(), learnRuns(ctx, learning?.session)]);
    const own = (await ctx.store.get<Record<string, string>>("row-names").catch(() => null))?.value ?? {};
    const names = (m: { data: Record<string, unknown> }) => Array.isArray(m.data.names) ? m.data.names as string[] : [], called = (app: string) => { const m = books.find(b => b.app === app), t = told.find(x => idOf(x.app) === app); return (m && (names(m)[0] ?? m.name)) || own[app] || t?.title || undefined; };
    let recorded: ReturnType<typeof showing.list> = [];
    try { recorded = showing.list(); } catch { /* none here */ }
    const tried = oneRow(attempts({ sessions: runsKept, recordings: recorded, tasks: all, name: called }), books.map(b => ({ app: b.app, names: [b.name, ...names(b), ...b.match.map(x => x.replace(/\.exe$/i, ""))] }))), keys = new Map<string, string>();
    for (const b of books) keys.set(b.app, called(b.app)!);
    for (const t of told) if (!keys.has(idOf(t.app))) keys.set(idOf(t.app), called(idOf(t.app)) ?? t.app.replace(/\.exe$/i, ""));
    // One that was tried and of which nothing is known yet stands there too.
    for (const a of tried) if (a.app && a.kind !== "task" && !keys.has(a.app)) keys.set(a.app, a.program);
    if (run && !keys.has(idOf(run.app))) keys.set(idOf(run.app), run.title);
    const again = await routesOf(ctx).catch(() => []);
    for (const r of again) if (!keys.has(r.app)) keys.set(r.app, called(r.app) ?? r.app.replace(/\.exe$/i, ""));
    const trees = [...keys].map(([app, name]) => { const m = books.find(b => b.app === app) ?? null, t = told.find(x => idOf(x.app) === app) ?? null, its = tried.filter(a => a.app === app); const tree = knownTree(app, name, m, t, run && idOf(run.app) === app ? run : null, lang), same = routesNode(app, again.filter(r => r.app === app)); if (same) tree.children.push(same); return { ...tree, tried: its.length, learned: its.filter(a => a.kind !== "task").length, at: Math.max(m?.at ?? 0, t?.at ?? 0, its[0]?.at ?? 0), app: t?.app ?? app, version: m?.version ?? t?.version, names: m ? names(m) : [], ...(m?.data.program ? { program: m.data.program } : {}), mine: !!m, told: !!t }; }).sort((a, b) => b.at - a.at);
    const dock = (await ctx.store.get<{ order: string[]; gone: string[] }>("dock").catch(() => null))?.value ?? { order: [], gone: [] };
    // A new one comes at the end and stays where it is, whatever is learned in the others.
    const fresh = trees.filter(r => r.mine && !dock.order.includes(r.id)).sort((a, b) => a.at - b.at).map(r => r.id);
    if (fresh.length) { dock.order = [...dock.order, ...fresh]; void ctx.store.commit({ changes: [{ key: "dock", value: dock }] }).catch(() => undefined); }
    return { trees, attempts: tried, dock };
  }
  const tidyLogs = async () => { const all = new Set((await allTasks(1000)).map(t => t.id)); await dropLogs(ctx, id => all.has(id)).catch(() => undefined); };
  const recordings = () => { try { return showing.list(); } catch { return []; } };
  /** `desktop_results`: everything that was tried, without its texts. */
  async function resultList(since: unknown) {
    const from = since === undefined ? 0 : typeof since === "number" ? since : Date.parse(String(since));
    if (!Number.isFinite(from)) throw new Error("since: a time such as 2026-01-31T18:00:00Z, or milliseconds");
    const [{ attempts }, sessions, tasks, runs, failed] = await Promise.all([known(), learnRuns(ctx, learning?.session), allTasks(), hands.all(), starts.list()]);
    return results({ attempts, sessions, tasks, runs, starts: failed, recorded: recordings() }, from);
  }
  /** Of a function its steps and its proof, of a program or an area what is known, as in the User manual. */
  async function manualText(manual: string): Promise<string> {
    const { trees } = await known(), n = placeOf(trees, manual), root = n && trees.find(r => r.id === n.id || n.id.startsWith(`${r.id}/`)), book = root && (await learnedManuals(ctx)).find(m => m.app === root.id);
    if (!n || !root) throw new Error("this place in the User manuals is no longer there");
    const its = (book?.functions ?? []).filter(f => { const id = `${root.id}/${f.id}`; const holds = (k: Pick<typeof n, "id" | "children">): boolean => k.id === id || k.children.some(holds); return holds(n); });
    return masked([`User manual ${root.name}${book?.version ? ` ${book.version}` : ""}${n.id === root.id ? "" : `: ${n.name}`}`, ...(its.length === 1 ? [functionText(book!, its[0])] : its.map(f => `- [${f.state}] ${f.area} › ${f.name}`))].join("\n\n"));
  }
  /** `id` as the list has it, or a link. */
  async function textOf(id: string, passed: boolean): Promise<string> {
    if (!id.startsWith("pkm:")) return copyText(id);
    const to = readLink(id);
    if (!to) throw new Error("this is no link of Desktop Control");
    if (to.host !== LOCAL && to.host !== await here(ctx)) {
      // What this computer may read elsewhere is not for a third one.
      if (passed) throw new Error("this link belongs to another computer; ask that one");
      return readThere(ctx, to.host, readLinkUrl(to));
    }
    return to.run ? copyText(to.run) : manualText(to.manual!);
  }
  const readLinkUrl = (to: { host: string; run?: string; manual?: string }) => to.run ? linkOf(to.host, to.run) : `pkm://${AUTHORITY}/${to.host}/manual/${to.manual}`;
  /** The text of its “Copy result”. */
  async function copyText(id: string): Promise<string> {
    const [, kind, key] = /^(learn|task|rec|room|start):(.+)$/.exec(id) ?? [], version = ctx.manifest.version;
    if (kind === "rec" && recordings().some(r => r.id === key)) return masked(showing.copy(key, "en", { plugin: version, node: process.version, lang }));
    if (kind === "room") return copyOfRun(await hands.one(key), version);
    if (kind === "start") { const s = (await starts.list()).find(x => x.id === key); if (s) return copyOfStart(s); }
    if (kind === "task") { const r = tasks.get(key)?.view() ?? await recordOf(key); if (r && !fromTask(r)) return copyOfTask(ctx, r, working?.taskId === key ? working.log : undefined); }
    if (kind === "learn" || kind === "task") return copyOf((await runOf(id)).session, version);
    throw new Error("no such result; without id you get the list");
  }
  async function runOf(id: string): Promise<{ session: Session; id: string }> {
    const [, kind, key] = /^(learn|task):(.+)$/.exec(id) ?? [], session = kind === "learn" ? (await learnRuns(ctx, learning?.session)).find(s => s.id === key) : kind === "task" ? await recordOf(key).then(r => r && fromTask(r)) : null;
    if (!session) throw new Error("no such run");
    return { session, id };
  }
  /** What he showed, done once more by PKM (show/again.ts): an ordinary task for this one program, without a model. */
  async function showAgain(a: { id: string; first: string; only?: string; values: Record<string, string>; lang: Tongue }): Promise<void> {
    const r = showing.get(a.id), p = r.parts.find(x => x.first === a.first)!, exe = r.program.exe, w = words(lang), began = Date.now();
    const name = a.only ? sentence(r.steps.find(s => s.id === a.only)!, a.lang, t => filled(t, r.params, a.values)) : p.name || "…";
    const task = await open({ goal: fill(w.againGoal, { name, app: programName(r) }), apps: [exe], hands: true }, await settings(), "", undefined, false);
    const { hands, own } = handsOf(task, r, a.values, { lang: a.lang, taken: w.againTaken, name: p.name, ...(p.kept ? { ref: { app: p.kept.manual, function: p.kept.function } } : {}) });
    const is = (t: Omit<Tried, "at" | "values">) => showing.triedIs(a.id, a.only ? `only:${a.only}` : a.first, { ...t, at: began, values: a.values });
    is({ state: "running" });
    void (async () => {
      try {
        if (!await task.requestGrant("")) { is({ state: "stopped", why: JSON.stringify({ is: "no" }) }); return; }
        const open1 = await own();
        if (!open1.length) { is({ state: "differs", why: JSON.stringify({ is: "window" }) }); await task.end("failed", w.againClosed); return; }
        await hands.do([{ type: "focus_app", app: exe }]);
        const came = await again(hands, r, p, a.values, a.only ? { only: a.only } : {}), about = await task.link.request<{ version?: string } | null>("about", { window: open1[0].window }, 5000).catch(() => null), ms = Date.now() - began;
        const good = came.state === "proven" || came.state === "done";
        const { pattern: _, ...said } = came;
        // While the manual is written he still sees that it runs.
        if (came.state === "proven" && !a.only) { is({ ...said, ms, state: "running" }); const now = showing.get(a.id); now.tried = { ...now.tried, [a.first]: { ...said, ms, at: began } }; await proved(ctx, now, now.parts.find(x => x.first === a.first)!, came.pattern!, { ms, lang: a.lang, ...(about?.version ? { version: about.version } : {}) }); }
        is({ ...said, ms });
        if (!task.final) await task.end(good ? "done" : "failed", came.why?.replace(/^\{.*\}$/, w.againDiffers) ?? came.saw ?? "", good ? fill(w.againDone, { saw: came.saw ?? "–" }) : undefined);
      } catch (error) { is({ state: "stopped", why: (error as Error).message }); if (!task.final) await task.end("failed", (error as Error).message); }
    })();
  }
  /** He shows what the Agent could not do (show/guide.ts), inside one task: one permission for all of it. */
  let lesson: Lesson | null = null;
  const changedLesson = () => void ctx.publish("desktop.show.changed", {}, { durable: false }).catch(() => undefined);
  async function lessonNow(): Promise<Record<string, unknown>> {
    const s = learning?.session, over = s && ["done", "stopped", "failed"].includes(s.state);
    return { ...(lesson ? { lesson: lesson.guide } : {}), learning: !!s && !over, ...(over && !lesson ? { left: { app: s.app, title: s.title, ...await left(ctx, s.app, s).catch(() => ({ items: [], untried: 0 })), practise: (await toPractise(ctx, s.app).catch(() => [])).length } } : {}) };
  }
  async function showLeft(a: { app: string; ids: string[]; lang: Tongue }): Promise<void> {
    const w = words(lang), s = learning?.session?.app === a.app ? learning.session : null, { items: all } = await left(ctx, a.app, s), show = [...all.filter(x => a.ids.includes(x.id)), ...await byId(ctx, a.app, a.ids.filter(id => !all.some(x => x.id === id)))].slice(0, MOST), practise = a.ids.length ? [] : await toPractise(ctx, a.app);
    if (!show.length && !practise.length) throw new Error("nothing is left to show");
    const program = await programs.one({ exe: a.app });
    const title = program.names?.[0] ?? program.name, task = await open({ goal: fill(show.length ? w.lessonGoal : w.practiseGoal, { app: title, n: show.length || practise.length }), apps: [program.exe.toLowerCase()], hands: true }, await settings(), "", undefined, false, undefined, undefined, program);
    const mine = lesson = new Lesson(ctx, showing, task, { app: program.exe, title, show, practise }, { lang: a.lang, taken: w.againTaken, changed: changedLesson });
    changedLesson();
    void (async () => {
      try {
        if (!await task.requestGrant("")) return;
        await mine.run();
        const learned = mine.guide.items.filter(i => i.state === "learned").length;
        if (!task.final) await task.end("done", fill(w.lessonDone, { n: learned, of: mine.guide.items.length }), fill(w.lessonDone, { n: learned, of: mine.guide.items.length }));
      } catch (error) { if (!task.final) await task.end("failed", (error as Error).message, (error as Error).message); }
      finally { mine.guide.phase = "over"; changedLesson(); }
    })();
  }
  /** While the Agent explores: "Let me show you" for what it tries just now; then it goes on by itself. */
  async function showNow(lang0: Tongue): Promise<void> {
    const s = learning?.session, task = [...tasks.values()].find(t => t.id === s?.taskId), i = s?.items.find(x => x.state === "trying") ?? s?.items.find(x => x.state === "expected");
    if (!s || !task || task.final || !i) throw new Error("the Agent explores nothing just now");
    void (async () => {
      const one = await task.showOne!({ app: s.app, name: i.name, area: i.area, expect: i.expect, lang: lang0 }).catch(error => { ctx.log.warn(`show now: ${(error as Error).message}`); return null; });
      if (one) { i.state = "partly"; i.by = "you"; i.why = "you showed it; PKM practises it later"; }
      if (!task.final) await task.resume("lesson");
    })();
  }
  const ownOf = (taskId: unknown): OwnHands => {
    const task = find(taskId), mine = own.get(task.id);
    if (!mine) throw new Error("in this task PKM's own model works; for these tools start one with desktop_task and hands: true");
    if (task.state === "needs-grant") throw new Refusal("busy", "the user did not allow it yet; wait with desktop_task_status");
    return mine;
  };
  /** The window that is meant: by its number, or the only one of that program (and title, and screen). */
  async function windowOf(mine: OwnHands, args: { window?: unknown; find?: { app?: string; title?: string; screen?: number } }): Promise<number> {
    if (Number.isInteger(args.window)) return args.window as number;
    const { app = "", title = "", screen } = args.find ?? {}, low = (s: unknown) => String(s ?? "").toLowerCase().replace(/\.exe$/, "");
    if (!app && !title) throw new Refusal("input", "which window: its number from look_around, or find {app, title, screen}");
    const { windows } = await mine.lookAround({}) as { windows: Array<{ window?: number; app: string; title?: string; screen?: number; minimized?: boolean }> };
    const fits = windows.filter(w => w.window !== undefined && (!app || low(w.app) === low(app) || low(w.title).includes(low(app))) && (!title || low(w.title).includes(low(title))));
    // One that shows, on that screen, comes before one that was made small.
    const best = [fits.filter(w => !w.minimized && (!screen || w.screen === screen)), screen ? [] : fits].find(x => x.length) ?? [];
    if (best.length !== 1) throw new Refusal(best.length ? "input" : "window-gone", best.length ? `several windows fit: ${best.map(w => `${w.window} “${w.title}”`).join(", ")}` : `no open window of ${app || title}${screen ? ` on screen ${screen}` : ""}`);
    return best[0].window!;
  }

  /** `run_stretch` as an Action: with the run it belongs to, it says how far it is, stops at a safe point and goes on there. */
  const KEPT = "stretch:";
  /** How a run ended, once Workflows wants to know it. False: it is over for PKM, nobody answered, or it was begun again meanwhile. */
  async function finished(run: string, output: Record<string, unknown>, begun = () => false): Promise<boolean> {
    for (let i = 0; i < 60 && !begun(); i++) {
      const said = await ctx.call<{ later?: boolean; gone?: boolean } | null>("pkm.workflows", "automations.finished", { run, output }, { deadlineMs: 30_000 }).catch(() => ({ gone: true, later: false }));
      if (!said?.later) return !said?.gone;
      await new Promise(r => { setTimeout(r, 2000).unref?.(); });
    }
    return false;
  }
  /** PKM ended while such a run was at work: said at once, or it would count as working for minutes. */
  async function cutRuns() {
    const { entries } = await ctx.store.list<{ run?: string; at?: number; said?: boolean }>({ prefix: KEPT, limit: 50 });
    await Promise.all(entries.map(async ({ key, value }) => {
      // PKM may begin it again itself, and that may be what woke this plugin: then it is not over.
      const begun = () => begunHere.has(key.slice(KEPT.length));
      if (!value.run || Date.now() - (value.at ?? 0) > 7 * 86_400_000) { await ctx.store.commit({ changes: [{ key, value: null }] }); return; }
      // Its call comes some seconds after the start of this plugin (6 measured).
      if (!value.said) await new Promise(r => { setTimeout(r, 20_000).unref?.(); });
      for (let i = 0; i < 12 && !value.said && !begun(); i++) {
        // A PKM that does not say `later` says `gone` also while Workflows itself is still beginning.
        if (await finished(value.run, { $failed: { code: "interrupted", message: "PKM ended while the steps were being done" } }, begun)) {
          if (!begun()) await ctx.store.commit({ changes: [{ key, value: { ...value, said: true } }] });
          break;
        }
        await new Promise(r => { setTimeout(r, i < 5 ? 1000 : 8000).unref?.(); });
      }
    }));
  }
  const begunHere = new Set<string>();
  const works = new Map<string, { task: string; started: boolean }>();
  async function stretchRun(args: any, info: CallInfo): Promise<Record<string, unknown>> {
    const { $run: run, task: given, goal, apps, ...rest } = args as StretchArgs & { find?: { app?: string; title?: string; screen?: number }; $run?: { id: string; work: string; goesOn: boolean; doubt?: "done" | "again" }; task?: string; goal?: string; apps?: string[] };
    if (run) begunHere.add(run.work);
    const flow = async (): Promise<Record<string, unknown>> => {
      const failed = (code: string, message: string, more: Record<string, unknown> = {}) => ({ $failed: { code, message }, ...more });
      const numbers = (r: Stretched) => ({ summary: r.summary, done: r.done, of: r.of, left: r.left, again: r.again, kept: r.kept, unproven: r.unproven, seconds: Math.round(r.seconds) });
      let task: DesktopTask | undefined, started = false;
      try {
        const before = run && works.get(run.work), alive = before && tasks.get(before.task);
        const goesOn = !!alive && !alive.final && !!own.get(alive.id)?.state;
        const noted = run?.goesOn && !goesOn ? (await ctx.store.get<{ parts: string[]; once: boolean }>(`${KEPT}${run.work}`).catch(() => null))?.value : null;
        // PKM ended in the middle of a piece in which something may happen only once.
        if (noted?.once && !run!.doubt) return { ...failed("unclear", "PKM ended in the middle of a piece in which something may be done only once. Whether it was done nobody saw"), $doubt: true };
        if (noted?.once && run!.doubt === "done") return failed("different", "go on with what is left: give the parts that are still to be done with only");
        started = goesOn && before!.started;
        task = goesOn ? alive : given ? find(given) : [...tasks.values()].find(t => !t.final && own.has(t.id));
        if (!task) {
          task = await startOwn({ goal: String(goal || rest.title || "Run steps on the screen"), apps }, false, run ? undefined : await whoAsks(ctx, info, lang));
          started = true;
          while (task.state === "needs-grant") await task.waitChange(1000);
          if (task.final) return failed("needs-ok", "the user did not allow it");
        }
        const mine = ownOf(task.id), window = goesOn ? undefined : await windowOf(mine, rest);
        if (run) works.set(run.work, { task: task.id, started });
        const tell = run && (async (done: number, of: number, now: string) => {
          const v = mine.progress;
          await ctx.store.commit({ changes: [{ key: `${KEPT}${run.work}`, value: { run: run.id, at: Date.now(), parts: v.parts, once: v.once } }] }).catch(() => undefined);
          const said = await ctx.call<{ stop?: boolean; gone?: boolean }>("pkm.workflows", "automations.progress", { run: run.id, done, of, now: now.slice(0, 200) }, { deadlineMs: 10_000 });
          // `later`: PKM was begun anew and comes back to this run in a moment.
          return { stop: !!said?.stop || !!said?.gone };
        });
        const { find: _f, ...plain } = rest;
        const r = await mine.run(goesOn ? { go: true, decide: run!.doubt } : { ...plain, window, ...(noted?.parts.length ? { skip: noted.parts } : {}) }, 24 * 3600_000, tell || undefined);
        const out = { ...numbers(r), $changed: r.done ? [String(rest.title || goal || "window")] : [] };
        if (r.status === "done") { if (run) { works.delete(run.work); await ctx.store.commit({ changes: [{ key: `${KEPT}${run.work}`, value: null }] }).catch(() => undefined); } if (started) await task.end("done", "the steps are done", words(lang).ownDone); return out; }
        return { ...failed(r.code ?? "different", `${r.why ?? "it stopped"}${r.part ? ` (part ${r.part}${r.step ? `, step ${r.step}` : ""})` : ""}`, out), ...(r.code === "unclear" ? { $doubt: true } : {}) };
      } catch (error) {
        const e = error as Error;
        if (started && task && !task.final) await task.end("failed", e.message);
        return failed(error instanceof Refusal && /^(different|covered|unclear|needs-ok|needs-user)$/.test(error.code) ? error.code : error instanceof Refusal && error.code === "input" ? "input" : "different", e.message);
      }
    };
    if (!run) return flow();
    // It may take longer than one call may.
    void flow().then(output => finished(run.id, output)).catch(error => ctx.log.warn(`run_stretch: ${(error as Error).message}`));
    return { $goesOn: true };
  }

  /** The drawing engine as Actions (drawing.ts). */
  /** A helper for one question, outside of any task. */
  async function forAMoment<T>(use: (link: HelperLink) => Promise<T>): Promise<T> { const { link } = await readyLink(displays => grantCard(lang, { kind: "task", goal: "…", model: "…", settings: DEFAULTS, displays })); try { return await use(link); } finally { await link.close().catch(() => undefined); } }
  const gains = new Gains(() => ctx, options.timing?.keepMs);
  const handsHost: DrawingHost = {
    gains,
    ctx: () => ctx, lang: () => lang, find: id => find(id), hands: task => own.get(task.id), finished: (run, output) => finished(run, output),
    helper: use => forAMoment(use),
    open: () => [...tasks.values()].find(t => !t.final && own.has(t.id)) ?? null,
    begin: async (goal, program, info) => startOwn({ goal, apps: [program] }, false, info ? await whoAsks(ctx, info, lang) : undefined),
    keep: async (run, open) => { if (open) begunHere.add(run.work); await ctx.store.commit({ changes: [{ key: `${KEPT}${run.work}`, value: open ? { run: run.id, at: Date.now(), parts: [], once: false } : null }] }); },
  };
  const drawing = new Drawing(handsHost);
  /** A task of his that was kept in Automation, or a step of a Recipe: the same as in his box, and the run learns what came of it. */
  async function ownPlace(name: string): Promise<string> {
    const day = new Date(), two = (n: number) => String(n).padStart(2, "0"), folder = `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())} ${two(day.getHours())}.${two(day.getMinutes())} ${name.replace(/\.\w+$/, "")}`;
    return (await forAMoment(l => l.request<{ file: string }>("place.make", { folder, name }, 10_000))).file;
  }
  const kept_ = (goal: unknown, file: boolean) => `${clean(goal, 2000)}${file && !/\{file\}/.test(String(goal)) ? " Save it as {file}." : ""}`;
  /** Why the last try at a task did not come out right: the next one begins with it instead of finding it out again. */
  const lastTry = new Map<string, string>(), lastDone = new Map<string, string>();
  async function keptRun(args: any): Promise<Record<string, unknown>> {
    const { $run: run, task: goal, app, credits, values: given, file: asked } = args as { $run?: { id: string; work: string; goesOn?: boolean }; task?: string; app?: string; credits?: number; values?: Values; file?: string };
    // A name without a folder: each run has one of its own among his documents, so that nothing of his is ever overwritten.
    const file = asked && !/[\\/]/.test(asked) ? await ownPlace(asked) : asked;
    const values: Values = { ...given, ...(file ? { file } : {}) }, own = Object.keys(values).length > 0, template = kept_(goal, !!file), from = Date.now();
    const words = own ? filledIn(template, values) : clean(goal, 2000), failed = (code: string, message: string) => ({ $failed: { code, message } });
    if (!words) return failed("input", "what is to be done?");
    if (run) begunHere.add(run.work);
    const flow = async (): Promise<Record<string, unknown>> => {
      if (current && !current.final) return failed("busy", "another desktop task is at work");
      const before = lastTry.get(template);
      const task = await startTask({ goal: words, ...(before ? { context: `An earlier try at the same did not come out right, begin anew and do that part differently: ${before}` } : {}), ...(app ? { apps: [app] } : {}), ...(own ? { way: { template, values } } : {}), most: { credits: Math.min(300, Math.max(0.01, Number(credits) || 20)) } }, false, { name: "PKM Automation", short: "Automation", kind: "plugin" });
      if (run) await ctx.store.commit({ changes: [{ key: `${KEPT}${run.work}`, value: { run: run.id, at: Date.now() } }] }).catch(() => undefined);
      while (!task.final) {
        await task.waitChange(3000);
        if (!run || task.final) continue;
        const all = task.record.trail?.steps.filter(s => !s.under) ?? [], said = await ctx.call<{ stop?: boolean; gone?: boolean }>("pkm.workflows", "automations.progress", { run: run.id, done: all.filter(s => s.state === "done").length, of: all.length || 1, now: clean(all.findLast(s => s.state === "now")?.words, 200) }, { deadlineMs: 10_000 }).catch(() => null);
        if (said?.stop) await task.end("stopped", "stopped in Automation");
      }
      if (run) await ctx.store.commit({ changes: [{ key: `${KEPT}${run.work}`, value: null }] }).catch(() => undefined);
      const summary = clean(task.record.result?.summary ?? task.record.reason, 600);
      if (task.state === "done") { lastTry.delete(template); lastDone.set(template, clean(summary, 900)); } else if (task.state === "failed") lastTry.set(template, clean(task.record.result?.summary ?? task.record.reason, 1500));
      // A file it was to make counts when it is there, not empty, and new: whatever was said about it.
      if (task.state === "done" && file) {
        const s = await forAMoment(l => l.request<{ size: number; modified?: number } | null>("file.look", { path: file }, 10_000)).catch(() => null);
        if (!s?.size || (s.modified ?? Infinity) < from - 2000) {
          const why = !s ? `it said it is done, but there is no file ${file}` : !s.size ? `the file ${file} is empty` : `the file ${file} is older than this run`;
          if (own) await wrongWay(ctx, template);
          lastTry.set(template, `${why}. ${summary}`);
          return failed("not-done", why);
        }
      }
      const kind = kindOfFile(file ?? ""), read = numberRead(Object.values(task.record.values ?? {}).at(-1));
      return task.state === "done" ? { summary, ...read, ...(file ? { file, ...(kind ? { [kind]: file } : {}) } : {}), $changed: file ? [file] : [task.record.appNames ? Object.values(task.record.appNames)[0] : "window"] } : failed(task.state === "denied" ? "needs-ok" : task.state === "stopped" ? "stopped" : "not-done", summary);
    };
    if (!run) return flow().catch(error => failed("internal", (error as Error).message));
    void flow().catch(error => failed("internal", (error as Error).message)).then(output => finished(run.id, output)).catch(error => ctx.log.warn(`do_in_program: ${(error as Error).message}`));
    return { $goesOn: true };
  }

  /** Work of PKM's Jobs (doer.ts): rows of the job's table, with its permission and its question in Needs You. */
  let doer_: Doer | undefined;
  const doer = (): Doer => doer_ ??= new Doer(ctx, {
    busy: () => current && !current.final && !(showing.forTask === current.id && current.state === "paused") ? current : null,
    plan: (url, files) => planWeb(ctx, { url }, [], files),
    said: step => stepWords(step, lang),
    say: (what, values = {}) => fill(words(lang).web[what], values),
    ...(options.timing?.unheardMs ? { unheardMs: options.timing.unheardMs } : {}),
    look: (task, web, url) => readList(task, web, url, words(lang).web.listLook),
    begin: async (goal, { consent, allowed, looks, rest, way, keep }) => {
      const s = await settings(), who: Who = { name: "PKM Jobs", short: "Jobs", kind: "plugin" }, of = { consent, allowed, looks, rest };
      if (looks) {
        const task = await open(goal, s, "", who, false, undefined, of);
        if (await task.requestGrant("")) { await task.way("browser"); if (task.watch && task.showPage) await task.watch.place(); }
        return task;
      }
      const choice = options.model ? await options.model(ctx, s.model) : chooseModel(await modelSources(ctx), s.model), task = await open(goal, s, choice.label, who, false, undefined, of);
      void (async () => {
        try { if (await task.requestGrant(choice.label, choice.source, choice.direct)) await runTask(ctx, task, choice, lang, { way, keep }); } catch (error) { await task.end("failed", (error as Error).message); }
      })();
      return task;
    },
  });

  /** Tasks PKM ended in the middle of: nobody waits for an answer to them any more, neither here nor in a request of the kernel. */
  async function cutOff() {
    const { entries } = await ctx.store.list<TaskRecord>({ prefix: "task:", limit: 200 }), open = entries.filter(e => !FINAL.includes(e.value.state) && !tasks.has(e.value.id));
    for (const { key, value: r } of open) {
      for (const id of [r.confirm?.approvalId, r.approvalId]) if (id) await ctx.call("pkm.approvals", "cancel", { id }, { deadlineMs: 5000 }).catch(() => undefined);
      const items = r.job?.items.map(({ sending, ...i }) => i.state === "working" ? { ...i, state: sending || i.pressed ? "check" as const : "open" as const } : i);
      await ctx.store.commit({ changes: [{ key, value: { ...r, state: "stopped", reason: "PKM ended", endedAt: Date.now(), confirm: null, banner: null, request: null, approvalId: null, ...(items ? { job: { ...r.job!, items } } : {}) } }] });
    }
  }

  const find = (taskId: unknown): DesktopTask => {
    const t = typeof taskId === "string" ? tasks.get(taskId) ?? sessions.get(taskId) : undefined;
    if (!t) throw new Error(`no desktop task ${String(taskId)} (it may have ended before PKM restarted)`);
    return t;
  };

  /** Whether another plugin calls: it sees and stops only its own tasks. PKM Chat shows every task's card and relays clicks. */
  const other = (info: CallInfo) => !!info.caller && info.caller !== "pkm.chat";
  const findFor = (taskId: unknown, info: CallInfo): DesktopTask => {
    const t = typeof taskId === "string" ? tasks.get(taskId) : undefined;
    if (other(info) && t?.record.asker?.id !== info.caller) throw notYours(taskId);
    return find(taskId);
  };

  /** The user's own pages. An agent may call this capability, too; what a model saw and what PKM learned is not for it. */
  const pageOnly = (info: CallInfo) => {
    const who = info.caller ? isChat(info) ? info.origin : null : info.actor;
    if (!/^user:/.test(who ?? "")) throw new Error("only the user looks at this, in PKM › Tools › Desktop Control");
  };

  /** A click by the user: a view call, a local user's client, or pkm.chat relaying its view's click. */
  const byUser = (info: CallInfo, args: any): string | null => {
    if (info.userAction) return "user:click";
    if (info.caller === null && /^user:/.test(info.actor ?? "")) return info.actor!;
    if (info.caller === "pkm.chat" && args?.userAction === true && !info.scopes) return "user:chat";
    return null;
  };
  const needUser = (info: CallInfo, args: any): string => {
    const who = byUser(info, args);
    if (!who) throw new Error("only you can do this, with a click in PKM or on your screen");
    return who;
  };

  /** What the model saw, for the caller that started the task. */
  const seenBy = async (args: any, info: CallInfo) => {
        const id = String(args?.taskId ?? ""), run = (await runs(ctx)).find(r => r.task === id), who = await whoAsks(ctx, info ?? {} as CallInfo, lang);
        // Another agent does not even learn that there is such a task.
        if (!run || !run.asker || run.asker !== who.key) throw new Error(`no pictures of a task ${clean(id, 64)} that you started`);
        if (!run.shared) {
          if (run.refused && Date.now() - run.refused < 60 * 60_000) throw new Error("the user does not want you to see the pictures of this task. Do not ask again; they can give you what you need");
          // This call is the question: the one place where the user sees what it is about, and answers.
          if (!run.asks) {
            await shareRun(ctx, id, { asks: Date.now() });
            const n = (await looks(ctx, id)).filter(l => l.picture && !l.whole).length;
            await ctx.call("pkm.attention", "raise", { item: { key: `${SHARE_PREFIX}${id}`, view: "pkm.desktop/task", severity: "info", requiresAction: true, reason: each(l => fill(words(l).share.asks, { who: run.askerName ?? "", n })), todo: each(l => words(l).share.todo), openLabel: each(l => words(l).share.open) } }, { deadlineMs: 5000 }).catch(error => ctx.log.warn(`asking for the pictures of a task: ${(error as Error).message}`));
            void ctx.publish("desktop.task.changed", { taskId: id }, { durable: false }).catch(() => undefined);
          }
          return { taskId: id, asked: true, message: "The user is asked now, with the pictures in front of them (PKM › Tools › Desktop Control). Go on with something else and call again later; do not ask them another way" };
        }
        const there = await stillThere(ctx, id), all = await looks(ctx, id);
        if (args?.n === undefined) {
          const r = await recordOf(id);
          return { taskId: id, goal: run.goal, ...(r?.result ? { result: r.result } : {}), looks: all.map(l => ({ n: l.n, ...(l.step ? { after: l.step } : {}), ...(l.check ? { check: l.check } : {}), ...(l.read ? { read: l.read } : {}), ...(l.outcome ? { then: clean(l.outcome, 160) } : {}),
            picture: !l.picture ? "none" : l.whole ? "of the whole screen: only for the user" : !there(l) ? "deleted" : l.same ? `the same as ${l.same}` : l.like ? "nearly the same as the one before" : "yes" })) };
        }
        const l = all.find(x => x.n === Number(args.n));
        if (!l?.picture || !there(l)) throw new Error(`there is no picture ${args.n}`);
        if (l.whole) throw new Error("this picture shows the whole screen: only the user can look at it");
        return { content: [{ type: "text", text: JSON.stringify({ n: l.n, after: l.step, read: l.read, window: l.window, width: l.picture.width, height: l.picture.height }) }, { type: "image", data: (await picture(ctx, id, l.n)).toString("base64"), mimeType: "image/jpeg" }] };
      };

  function summary(task: DesktopTask) {
    const r = task.record;
    const last = r.steps[r.steps.length - 1];
    const waiting = {
      "needs-grant": "Waiting for the user to allow it on their screen.",
      paused: r.banner?.kind === "tab" || r.banner?.kind === "hidden" ? `${r.banner.text} Do not work around it.` : r.request?.type === "more" ? `Not finished: ${lineOf(r.request, "en")} It goes on only when the user clicks Keep going, on their screen or in PKM.` : r.banner?.auto ? "The user uses the mouse or keyboard just now; the task goes on by itself when they stop. Nothing for you to do." : r.banner?.kind === "takeover" ? "The user took over (moved the mouse or typed); it waits until they click Resume."
        : r.request?.type === "answer" ? r.request.userOnly
          ? `Only the user may answer this, on their screen or in PKM › Needs You: “${r.request.question}” Tell them it waits; do not answer it for them.`
          : `The task asks: “${r.request.question}”${r.request.choices.length ? ` (${r.request.choices.join(" · ")})` : ""} The user can answer on their screen or in PKM › Needs You; if you know the answer, pass it with desktop_task_steer.` : `Paused (${r.reason ?? "paused"}); the user resumes it.`,
      confirm: `Waiting for the user's review: ${r.confirm?.label ?? ""}. Only the user can answer it.`,
      handoff: `The user must do a step themselves: ${r.banner?.text ?? ""}`,
    } as Record<string, string>;
    const q = r.request;
    const mine = own.get(r.id), busy = !!mine?.busy;
    if (mine && r.state === "running") Object.assign(waiting, { running: busy ? "Your steps are being done. Nothing for you to do." : "Allowed. It waits for you: look_around, capture, run_stretch, read_back with this taskId; desktop_task_stop {done: true} when the work is done." });
    return { taskId: r.id, state: mine && r.state === "running" && !busy ? "ready" : r.state, ...(mine?.state ? { stretch: mine.state } : {}), step: r.step, goal: r.goal, ...(waiting[r.state] ? { waiting: waiting[r.state] } : {}), ...(task.timesAsked.count ? { asked: { times: task.timesAsked.count, slowestSeconds: Math.round(task.timesAsked.slowest / 100) / 10 } } : {}),
      ...(q ? { request: { ...(q.type === "do" ? { type: "do", kind: q.kind } : q.type === "more" ? { type: "keep-going", why: q.why, done: q.done, left: q.left } : { type: "answer", question: q.question, choices: q.choices, youMayAnswer: !q.userOnly }), waitsUntil: new Date(q.until).toISOString() } } : {}),
      ...(last ? { lastStep: { intent: last.intent, status: last.status, ...(last.error ? { error: last.error } : {}) } } : {}),
      ...(r.job ? { job: { title: r.job.title, progress: progress(r.job, "en"), items: r.job.items.map(({ values: _v, sending: _s, pressed: _p, sent, ...i }) => task.final && sent ? { ...i, sent } : i), ...(r.job.checked && task.final ? { checked: r.job.checked } : {}) } } : {}),
      ...(r.checks ? { checks: r.checks.map((c, i) => ({ n: i + 1, what: c.what, ...(c.proof ? { proven: c.proof.slice(0, 400), by: c.by === "code" ? "found on the screen by the program" : "read in a picture by the model" } : { proven: null }) })) } : {}),
      ...(r.ways ? { ways: { only: r.ways.only, ...(r.ways.told ? { sent: { ...r.ways.told.sent, ...(r.ways.pages ? { pages: r.ways.pages } : {}) }, refused: r.ways.told.refused, startedOrBroughtToTheFront: r.ways.told.fronts, by: "counted by the program where it is sent" } : {}), ...(r.ways.cannot ? { cannotBeDoneThatWay: true } : {}) } } : {}),
      // What explains a failure without a picture.
      ...(r.refused ? { firstRefusedPlace: r.refused } : {}), ...(r.paper ? { paper: r.paper } : {}),
      ...(r.result ? { result: r.result } : {}), ...(r.reason && r.state !== "running" ? { reason: r.reason } : {}),
      ...(r.usage.calls ? { usage: { ...(r.looks?.n ? { looks: { n: r.looks.n, withASecond: r.looks.second, nothingChanged: r.looks.quiet ?? 0, msEach: Object.fromEntries((["hidden", "still", "capture", "compare", "elements", "encode", "pipe", "store"] as const).map(k => [k, Math.round(r.looks![k] / r.looks!.n)])), msSecond: r.looks.second ? Math.round(r.looks.secondMs / r.looks.second) : 0 } } : {}), ...(r.time ? { seconds: Object.fromEntries(Object.entries(r.time).map(([k, v]) => [k, Math.round(v / 100) / 10])) } : {}), steps: r.steps.length, stepsWithPicture: r.steps.filter(s => s.usage?.picture).length, modelCalls: r.usage.calls, pictures: r.usage.pictures, tokens: total(r.usage), inputTokens: r.usage.input, cachedInputTokens: r.usage.cached,
        outputTokens: r.usage.output, estimated: r.usage.about, ...(r.limits ? { mostTokens: r.limits.tokens } : {}), model: r.model, text: used(r, "en").line, details: used(r, "en").details,
        // Null: GitHub Copilot did not report them for every call. Absent: the model is not billed in credits.
        ...(r.source?.copilot || r.usage.creditCalls ? { copilotCredits: (r.usage.creditCalls ?? 0) >= r.usage.calls ? r.usage.copilotNanoAiu! / 1e9 : null, creditsReportedFor: r.usage.creditCalls ?? 0 } : {}),
        ...(r.source ? { source: r.source.name, answeredBy: r.answered ?? null } : {}) } } : {}),
      ...(r.list ? { list: r.list } : {}), ...(r.grant ? { allowedUntil: new Date(r.grant.expiresAt).toISOString() } : {}) };
  }

  /** What a task needs before it asks the user: a model that sees images, and a helper that can draw the card. */
  async function preflight() {
    const s = await settings();
    const model = async () => {
      const found = await modelSources(ctx).catch((error: Error) => error);
      if (found instanceof Error) return { ok: false, reason: `the model sources cannot be asked: ${found.message}`, sources: [] };
      const sources = found.map(x => ({ source: x.label, ok: !x.reason, ...(x.reason ? { reason: x.reason } : {}) }));
      try {
        const choice = options.model ? await options.model(ctx, s.model) : chooseModel(found, s.model);
        return { ok: true, uses: choice.label, sources };
      } catch (error) {
        return { ok: false, reason: (error as Error).message, sources };
      }
    };
    const helper = async () => {
      if (current && !current.final && current.link.alive) return { ok: true, running: true };
      try {
        const { link, version } = await readyLink(displays => grantCard(lang, { kind: "task", goal: "…", model: "…", settings: s, displays }));
        await link.close();
        return { ok: true, version };
      } catch (error) {
        return { ok: false, reason: (error as Error).message };
      }
    };
    const [m, h] = await Promise.all([model(), helper()]);
    return { model: m, helper: h };
  }

  /** `check`: also start the helper and look for a model, as a task does before it asks the user. */
  const possibleHere = () => !!options.link || !!options.helper || process.platform === "win32" && !!(() => { try { return helperPath(ctx); } catch { return null; } })();
  async function status(check = true) {
    const possible = possibleHere();
    const checks = possible && check ? await preflight() : null;
    const ready = possible && (!checks || (checks.model.ok && checks.helper.ok));
    return { ready, platform: `${process.platform}-${process.arch}`,
      ...(ready ? {} : { reason: checks ? [checks.helper, checks.model].flatMap(c => "reason" in c && c.reason ? [c.reason] : []).join("; ") : process.platform === "win32" ? "the desktop helper is missing from this installation; reinstall Desktop Control" : `Desktop Control works on Windows; this PKM runs on ${process.platform}` }),
      ...(checks ? { checks } : {}),
      task: current && !current.final ? summary(current) : null };
  }

  const remaining = (info: CallInfo, max: number) => Math.max(0, Math.min(max, (info.deadline ?? Date.now() + max) - Date.now() - 2000));

  return definePlugin({
    activate(context) {
      queueMicrotask(() => { try { showing.sweep(); } catch (error) { context.log.warn(`recordings: ${(error as Error).message}`); } });
      ctx = veiling(context); void programs.remember();
      // Tasks do not survive a restart of PKM, so neither do their requests.
      void ctx.call("pkm.attention", "clear", { prefix: NEEDS_PREFIX }, { deadlineMs: 5000 }).catch(() => undefined);
      void tidy(context).catch(() => undefined);
      void emptyBin(context).then(tidied);
      void cutRuns().catch(error => ctx.log.warn(`runs that ended with PKM: ${(error as Error).message}`));
      void cutOff().catch(error => ctx.log.warn(`tasks that ended with PKM: ${(error as Error).message}`));
    },
    async deactivate() {
      await gains.flush().catch(() => undefined);
      await teams.stop();
      await showing.gone("PKM ended");
      await hands.close();
      for (const t of [...tasks.values(), ...sessions.values()]) if (!t.final) await t.end("stopped", "PKM stopped Desktop Control").catch(() => undefined);
    },
    events: {
      // The grant decided as its global approval (Activity › Approvals, the VS Code notice, a view's banner).
      "pkm.approval.changed": (event: PkmEvent<{ id?: string; owner?: string; state?: string; decidedBy?: string | null }>) => {
        const a = event.payload;
        if (!a?.id || a.owner !== ctx?.id || !a.state || a.state === "pending" || a.state === "cancelled") return;
        // Of this plugin's own card: it knows already.
        if (a.decidedBy === `screen:${ctx.id}`) return;
        const task = [...tasks.values()].find(t => t.record.approvalId === a.id && t.state === "needs-grant");
        task?.decideGrant(a.state === "approved", `approval:${a.decidedBy ?? "user"}`);
        for (const t of tasks.values()) if (t.record.confirm?.approvalId === a.id) void t.decideSend(t.record.confirm.confirmId, a.state === "approved" ? "once" : "no", `approval:${a.decidedBy ?? "user"}`);
      },
      "realbrowser.job.changed": (event: PkmEvent<{ job?: string; tab?: string; state?: string }>) => {
        const e = event.payload, web = tasks.get(String(e?.job))?.web;
        if (e && web && web.tab === e.tab && ["ok", "hidden", "user", "closed"].includes(String(e.state))) web.is(e.state as TabState);
      },
    },
    commands: {
      status: () => status(),
      "stop-all": async () => {
        const live = [...tasks.values(), ...sessions.values()].filter(t => !t.final);
        for (const t of live) await t.end("stopped", "you stopped every session");
        return { stopped: live.length, teams: await teams.endAll() > 0 };
      },
    },
    links: {
      [AUTHORITY]: { resolve: async link => {
        const to = readLink(link.url), gone = { exists: false, reason: { en: "This is no longer there", "zh-hans": "它已经不在了" }[lang] };
        if (!to) return gone;
        if (to.host !== LOCAL && to.host !== await here(ctx)) {
          const name = await nameOf(ctx, to.host) || { en: "another computer", "zh-hans": "另一台电脑" }[lang];
          return { exists: true, kind: "desktop-result", title: { en: `Desktop Control on ${name}`, "zh-hans": `${name} 上的桌面操控` }[lang], target: { view: "desktop", params: { far: link.url, name } } };
        }
        const { trees, attempts } = await known();
        if (to.manual) { const n = placeOf(trees, to.manual); return n ? { exists: true, kind: "user-manual", title: n.name, target: { view: "desktop", params: { open: n.id } } } : gone; }
        const a = attempts.find(x => x.id === to.run), room = to.run!.startsWith("room:") && (await hands.all()).some(r => `room:${r.id}` === to.run), start = to.run!.startsWith("start:") && (await starts.list()).some(s => `start:${s.id}` === to.run);
        // A start that failed has no page of its own: its text is shown.
        return a || room ? { exists: true, kind: "desktop-result", title: a?.what || a?.program || "Showroom", target: { view: "desktop", params: { open: to.run! } } } : start ? { exists: true, kind: "desktop-result", title: "Desktop Control", target: { view: "desktop", params: { far: link.url, name: "" } } } : gone;
      } },
    },
    tools: {
      desktop_task: async (args: any, _c, info) => {
        const goal = String(args?.goal ?? "").trim();
        if (!goal) throw new Error("goal is required");
        const ways = readWays(args?.ways);
        if (ways && args?.hands === true) throw new Error("ways is for a task that PKM's own model does; with hands: true you choose the way yourself");
        if (ways && args?.web && !ways.includes("api")) throw new Error("web works in the page without mouse and keys: that is the way api. Leave web out, or add api to ways");
        if (args?.hands === true) {
          if (args.job || args.web) throw new Error("hands: true is for a caller that does all of it itself; without job and web");
          const task = await startOwn({ goal, context: args.context ? String(args.context) : undefined, apps: args.apps }, isChat(info) || !isPortal(info) && /^agent:/.test(info?.actor ?? ""), await whoAsks(ctx, info ?? {} as CallInfo, lang));
          return { ...summary(task), message: words("en")[(await settings()).continueByItself ? "grantStop" : "grantStopOnly"] };
        }
        const who = await whoAsks(ctx, info ?? {} as CallInfo, lang), key = `${who.key ?? who.name}|${String(args?.job?.title ?? "")}`;
        const table = args?.job && (args.job.rows !== undefined || args.job.steps !== undefined);
        if (args?.job?.steps !== undefined && !args.web?.url) throw new Error("a job with rows and steps works in Real Browser: give web.url, the page it starts at");
        const job = table ? readTable(args.job, await rowsOf(String(args.job.title ?? "").trim())) : readJob(args?.job, jobs.get(key));
        if (table && !job!.items.some(i => i.state === "open")) throw new Error("every row of this job was done or submitted before; look at them, or give the job another title to do them again");
        const at = (v: unknown, least: number) => typeof v === "number" && Number.isFinite(v) ? Math.max(least, v) : undefined, credits = at(args?.limits?.credits, 0.01), pictures = at(args?.limits?.pictures, 0);
        const most = credits !== undefined || pictures !== undefined ? { ...(credits !== undefined ? { credits } : {}), ...(pictures !== undefined ? { pictures: Math.floor(pictures) } : {}) } : undefined;
        const each = (what: "url" | "file") => (job?.steps ?? []).flatMap(x => x[what] ? job!.items.map(i => forRow(x, i.values!)[what]!) : []);
        const web = table && args.web?.url ? await planWeb(ctx, { url: String(args.web.url), browser: args.web.browser === undefined ? undefined : String(args.web.browser) }, each("url"), [...each("file"), ...(job!.learn ? filesIn(job!) : [])]) : ways && !ways.includes("api") ? undefined : await pageFor(args, goal);
        if (job?.save && !web) throw new Error("a job that saves files works in Real Browser: give web.url, the page it starts at");
        if (job?.save && !web!.features?.includes("download")) throw new Error("this Real Browser cannot save files for a job yet; the user has to update it (0.10 or later)");
        const chat = isChat(info) || !isPortal(info) && /^agent:/.test(info?.actor ?? "");
        const checks = checksFor(goal, args?.checks);
        const start = (job: Job | undefined, by: Who): Promise<DesktopTask> => startTask({ goal, context: args?.context ? String(args.context) : undefined, apps: args?.apps, ...(job ? { job } : {}), ...(web ? { web } : {}), ...(most ? { most } : {}), ...(typeof args?.guide === "string" && args.guide.trim() ? { given: args.guide.trim().slice(0, 40_000) } : {}), ...(checks && !job ? { checks: structuredClone(checks) } : {}), ...(ways ? { ways } : {}) }, chat, by, table ? again : undefined);
        // The user's click on the end of the job: the same for the rows that were left out. It is asked on their screen again.
        const again = async (names: string[]) => {
          const rows = readTable(args.job, await rowsOf(String(args.job.title ?? "").trim()));
          for (const i of rows.items) if (!names.includes(i.name)) Object.assign(i, { state: "done", earlier: true });
          for (let n = 0; n < 100 && current; n++) await new Promise(r => setTimeout(r, 100));
          await start(rows, who).catch(error => ctx.log.warn(`doing the rest of a job again: ${(error as Error).message}`));
        };
        const task = await start(job, who);
        // An agent that starts the items one by one sees the whole progress, too.
        if (task.record.job && !table) { jobs.delete(key); jobs.set(key, task.record.job); if (jobs.size > 20) jobs.delete(jobs.keys().next().value!); }
        return { ...summary(task), message: words("en")[(await settings()).continueByItself ? "grantStop" : "grantStopOnly"] };
      },
      desktop_task_status: async (args: any, _c, info) => {
        // The same as desktop_task_seen: from another machine this one needs no question of Portal before ours.
        if (args?.seen !== undefined && args.seen !== false) return seenBy({ taskId: args.taskId, ...(typeof args.seen === "number" ? { n: args.seen } : {}) }, info);
        const task = find(args?.taskId);
        const wait = remaining(info, Math.min(Number(args?.waitSeconds ?? 0), 100) * 1000);
        const mine = own.get(task.id);
        if (mine && wait > 0 && !task.final && task.state !== "needs-grant") {
          // Its caller works: what is waited for is the end of the stretch, or a question to the user.
          const until = Date.now() + wait, asks = () => task.state === "confirm" || !!task.request;
          while (mine.busy && !task.final && !asks() && Date.now() < until) await Promise.race([mine.wait(until - Date.now()), task.waitChange(Math.min(1000, until - Date.now()))]);
          return summary(task);
        }
        if (wait > 0 && !task.final) {
          // What it needs somebody for, if anything: a step that was done is no reason to answer.
          const needs = () => { const { state, request, confirm, banner } = task.record; return state === "running" || task.waitsForUser ? "" : JSON.stringify([state, request?.id, confirm?.confirmId, banner?.kind]); };
          const until = Date.now() + wait;
          for (let had = needs(), now = had; !task.final && Date.now() < until; now = needs()) {
            if (!now || now === had) { had = now; await task.waitChange(until - Date.now()); continue; }
            // Between an answer and going on it is paused for a moment.
            await new Promise(r => setTimeout(r, 250));
            if (needs() === now) break;
          }
        }
        return summary(task);
      },
      desktop_task_seen: (args: any, _c, info) => seenBy(args, info),
      look_around: async (args: any) => {
        const mine = ownOf(args?.taskId);
        if (typeof args?.open === "string" && args.open.trim()) await mine.open(args.open.trim(), typeof args.target === "string" ? args.target : undefined);
        return mine.lookAround({ ...(args?.window !== undefined || args?.find ? { window: await windowOf(mine, args) } : {}), region: args?.region });
      },
      capture: async (args: any) => { const mine = ownOf(args?.taskId); return mine.capture({ ...(args?.screen !== undefined && args?.window === undefined ? { screen: Number(args.screen) } : { window: await windowOf(mine, args) }), region: args?.region, small: args?.small === true }); },
      run_stretch: async (args: any, _c, info) => {
        const mine = ownOf(args?.taskId), wait = Math.max(0, remaining(info, Math.min(Number(args?.waitSeconds ?? 50), 100) * 1000));
        if (args?.stop === true) { await mine.stop(); return { taskId: args.taskId, ...await mine.wait(Math.max(wait, 5000)) }; }
        const { taskId, find: _find, waitSeconds: _w, ...rest } = args;
        const r = await mine.run({ ...rest, ...(rest.go ? {} : { window: await windowOf(mine, args) }) }, wait);
        return { taskId, ...r, ...(r.status === "running" ? { next: "It works on. Wait with desktop_task_status {taskId, waitSeconds}; it needs nothing from you" } : {}) };
      },
      try_steps: async (args: any) => {
        const mine = ownOf(args?.taskId);
        return mine.tryOut({ window: await windowOf(mine, args), survey: args?.survey === true, click: args?.click !== false, names: args?.names, tries: args?.tries, guide: typeof args?.guide === "string" ? args.guide : undefined, ...(typeof args?.page === "string" ? { page: args.page } : {}) });
      },
      read_back: async (args: any) => { const mine = ownOf(args?.taskId); return mine.readBack({ window: await windowOf(mine, args), region: args?.region, points: args?.points, controls: args?.controls === true, file: args?.file === true }); },
      desktop_task_steer: async (args: any) => {
        const task = find(args?.taskId);
        if (task.final) throw new Error(`the task is ${task.state}`);
        const asked = task.request;
        if (asked?.type === "answer") {
          // Who the user is, whom they mean and what they allow is not an agent's to say, also not in their name.
          if (asked.userOnly) throw new Error(`only the user may answer this, on their screen or in PKM › Needs You: “${asked.question}”`);
          if (!clean(args?.message, 2000)) throw new Error("message is required");
          task.answer(asked.id, "text", String(args.message), "agent:steer");
          return { taskId: task.id, state: task.state, answered: asked.question };
        }
        task.steer(String(args?.message ?? ""));
        return summary(task);
      },
      desktop_task_stop: async (args: any) => {
        const task = find(args?.taskId);
        if (args?.done === true && own.has(task.id)) await task.end("done", "the caller says that it is done", clean(args?.reason, 400) || words(lang).ownDone);
        else await task.end("stopped", `stopped: ${String(args?.reason ?? "asked to stop")}`);
        return summary(task);
      },
      desktop_status: () => status(),
      /** Read only. Whether another computer may read it is Portal's question (its permission for exactly this tool). */
      desktop_results: async (args: any, _c, info) => {
        const peer = args?.portalPeer as { may?: string } | undefined;
        if (peer?.may === "none") throw new Error("the user lets your computer read nothing here (Portal Connections)");
        return args?.id !== undefined ? { id: String(args.id), text: await textOf(String(args.id), !!peer || isPortal(info)) } : { results: await resultList(args?.since) };
      },
    },
    capabilities: {
      "pkm.desktop": {
        status: () => status(),
        /** Another plugin's task (asker.ts). Returns at once; the user allows it on the screen or in PKM. */
        "tasks.start": async (args: any, _c, info) => {
          const asker = await askerOf(ctx, info);
          return { taskId: (await startTask({ ...readTask(args), asker }, false, { key: `plugin:${asker.id}`, name: shownName(asker), short: asker.name, kind: "plugin" })).id };
        },
        "tasks.stop": async (args: any, _c, info) => {
          const task = findFor(args?.taskId, info);
          await task.end("stopped", `stopped by ${info.caller ?? "the user"}`);
          return { task: other(info) ? stateFor(task.record) : task.view() };
        },
        // What its model was shown: for the user on this computer only.
        "seen.runs": async (_args: any, _c, info) => {
          pageOnly(info);
          const live = (id: string) => { const t = tasks.get(id); return !!t && !t.final; }, all = await runs(ctx, recordOf);
          return { runs: all.map(({ asker, goal: _goal, ...r }) => ({ ...r, askerName: asker ? r.askerName : undefined, running: live(r.task) })), bytes: all.reduce((sum, r) => sum + r.bytes, 0) };
        },
        "seen.list": async (args: any, _c, info) => {
          pageOnly(info);
          const id = String(args?.taskId), r = await recordOf(id), there = await stillThere(ctx, id);
          return { looks: (await looks(ctx, id)).map(({ text: _, ...l }) => { if (!there(l as never)) delete l.picture; return l; }), checks: checksOf(r?.goal ?? ""), state: r?.state, summary: r?.result?.summary ?? r?.reason ?? "" };
        },
        "seen.picture": async (args: any, _c, info) => { pageOnly(info); return { data: (await picture(ctx, String(args?.taskId), args?.n)).toString("base64") }; },
        "seen.page": async (args: any, _c, info) => {
          pageOnly(info);
          const id = String(args?.taskId), r = await recordOf(id), only = Array.isArray(args?.n) ? args.n.map(Number) as number[] : undefined;
          if (!r) throw new Error("no such task");
          return { name: `PKM ${new Date(r.createdAt).toISOString().slice(0, 16).replace(/[T:]/g, "-")}.html`, html: await onePage(ctx, id, r.goal, r.result?.summary ?? "", { plugin: ctx.manifest.version, state: r.state, reason: r.reason, result: r.result, model: r.answered ?? r.model, source: r.source, usage: r.usage, time: r.time, looks: r.looks, limits: r.limits, most: r.most, apps: r.apps, steps: r.steps.map(s => ({ n: s.n, at: s.at, intent: s.intent, actions: s.actions, status: s.status, error: s.error, app: s.app })) }, only) };
        },
        /** Into the clipboard of this computer, one below the other: a page in a frame cannot put a picture there. */
        "seen.copy": async (args: any, _c, info) => {
          pageOnly(info);
          const paths = await Promise.all((Array.isArray(args?.n) ? args.n : []).slice(0, 12).map((n: unknown) => pathOf(ctx, String(args?.taskId), Number(n))));
          if (!paths.length) throw new Error("no picture is chosen");
          const link = await startLink();
          try { return await link.request("pictures.copy", { paths }, 20_000); } finally { await link.close().catch(() => undefined); }
        },
        "seen.share": async (args: any, _c, info) => {
          pageOnly(info);
          const id = String(args?.taskId);
          await shareRun(ctx, id, args?.on === true ? { shared: true, refused: undefined } : { shared: false, refused: Date.now() });
          await ctx.call("pkm.attention", "clear", { key: `${SHARE_PREFIX}${id}` }, { deadlineMs: 5000 }).catch(() => undefined);
          return {};
        },
        "seen.keep": async (args: any, _c, info) => { pageOnly(info); const id = String(args?.taskId); await keepRun(ctx, id, args?.keep === true, await recordOf(id)); return {}; },
        /** `n`: these pictures of one task; else all that was kept of these tasks, and with `what: "run"` the tasks themselves, too. */
        "seen.delete": async (args: any, _c, info) => {
          pageOnly(info);
          return deleteTasks(args?.all === true ? (await runs(ctx)).filter(r => !r.keep).map(r => r.task) : (Array.isArray(args?.tasks) ? args.tasks : [args?.taskId]).map(String) as string[], args?.what === "run", Array.isArray(args?.n) ? args.n.map(Number) as number[] : undefined);
        },
        "seen.undo": async (args: any, _c, info) => {
          pageOnly(info);
          return { tasks: await tasksBack(String(args?.undo)) };
        },
        "tasks.get": (args: any, _c, info) => { const task = findFor(args?.taskId, info); return { task: other(info) ? stateFor(task.record) : task.view() }; },
        "tasks.list": async (_args: any, _c, info) => {
          if (other(info)) return { tasks: [...tasks.values()].filter(t => t.record.asker?.id === info.caller).map(t => stateFor(t.record)) };
          return { tasks: (await allTasks(50)).map(withUsed), ...await line.view() };
        },
        /** What waits its turn: away with it, or this one now. */
        "line.drop": async (args: any, _c, info) => { needUser(info, args); await line.drop(String(args?.id)); return line.view(); },
        "line.go": async (args: any, _c, info) => { needUser(info, args); await line.go(args?.id ? String(args.id) : undefined); return line.view(); },
        /** The user's own Teams chat (teams.ts). */
        "teams.state": async (_args: any, _c, info) => {
          const asker = await askerOf(ctx, info, TEAMS);
          return teamsPossible() ? { supported: true, ...await teams.state(asker) } : { supported: false, access: "off" };
        },
        "teams.ask": async (_args: any, _c, info) => {
          const asker = await askerOf(ctx, info, TEAMS);
          if (!teamsPossible()) throw refuse("windows-only", "this works on Windows only");
          return teams.ask(asker);
        },
        "teams.read": async (args: any, _c, info) => teams.read(await askerOf(ctx, info, TEAMS), args ?? {}),
        "teams.open": async (_args: any, _c, info) => teams.open(await askerOf(ctx, info, TEAMS)),
        "teams.send": async (args: any, _c, info) => teams.send(await askerOf(ctx, info, TEAMS), args?.text),
        "teams.end": async (_args: any, _c, info) => { await teams.end(await askerOf(ctx, info, TEAMS)); return { access: "off" }; },
        "user.grant": async (args: any, _c, info) => {
          const by = needUser(info, args);
          await find(args?.taskId).known;
          const ok = find(args?.taskId).decideGrant(args?.decision === "allow", by, { minutes: Number(args?.minutes) || undefined, screen: Number(args?.screen) || undefined, next: args?.next === true });
          if (!ok) throw new Error("this task is not waiting for your permission");
          return { decided: true };
        },
        "user.control": async (args: any, _c, info) => {
          if (other(info)) throw new Error("only you can do this, with a click in PKM or on your screen; a plugin stops its own task with tasks.stop");
          const task = find(args?.taskId);
          const op = String(args?.op ?? "");
          if (op === "pause") await task.pause(byUser(info, args) ?? `plugin:${info.caller ?? "client"}`);
          else if (op === "stop") { if (byUser(info, args)) next.end(); await task.end("stopped", `stopped by ${byUser(info, args) ?? info.caller ?? "a client"}`); }
          else if (op === "resume") { if (!(await task.resume(needUser(info, args)))) throw new Error(`the task is ${task.state}; nothing to resume`); }
          else if (op === "extend") { if (!(await task.extend(needUser(info, args)))) throw new Error("only a session has a time to extend"); }
          else if (op === "speed") { needUser(info, args); await task.setSpeed(String(args?.value ?? "normal")); }
          else throw new Error("op must be pause, resume, extend, stop or speed");
          return { task: task.view() };
        },
        "user.confirm": async (args: any, _c, info) => {
          const by = needUser(info, args);
          const rest = args?.decision === "rest" ? find(args?.taskId) : null;
          if (rest) { if (!rest.record.confirm?.rest || !(await rest.decideSend(String(args?.confirmId ?? ""), "rest", by))) throw new Error("this review is no longer open"); return { decided: true }; }
          if (!(await find(args?.taskId).decideConfirm(String(args?.confirmId ?? ""), args?.decision === "proceed" ? "proceed" : "stop", by))) throw new Error("this review is no longer open");
          return { decided: true };
        },
        "user.answer": (args: any, _c, info) => {
          const by = needUser(info, args);
          if (!find(args?.taskId).answer(String(args?.requestId ?? ""), String(args?.action ?? ""), typeof args?.text === "string" ? args.text : undefined, by, { place: "computer" })) throw new Error("this request is no longer open, or this is not one of its answers");
          return { decided: true };
        },
        /** How jobs are done, as PKM keeps it: the names of their steps; all of it can be deleted. */
        /** The manuals of programs (manual.ts): for PKM's own pages only, it says which programs he uses. */
        "manuals.list": async (_args: any, _c, info) => { pageOnly(info); return { manuals: await manuals.list(ctx) }; },
        "manuals.page": async (args: any, _c, info) => { pageOnly(info); const p = await manuals.page(ctx, String(args?.app ?? ""), String(args?.id ?? "")); if (!p) throw new Error("no such function"); return p; },
        "manuals.forget": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); await manuals.forget(ctx, String(args?.app ?? ""), args?.id === undefined ? undefined : String(args.id)); return {}; },
        "ways.list": async (_args: any, _c, info) => {
          if (other(info)) throw new Error("only PKM's own pages show this");
          const { entries } = await ctx.store.list<Concept>({ prefix: TREE, limit: 200 });
          return { jobs: entries.map(e => ({ name: e.key.slice(TREE.length), title: e.value.purpose, steps: (e.value.parts ?? []).map(p => ({ purpose: p.purpose, holds: p.holds, ways: p.forms?.length ?? 0 })) })) };
        },
        /** The plugin's page: whether it works here; if not, which Windows computers of the user are online in Portal. */
        page: async (_args: any, _c, info) => {
          if (other(info)) throw new Error("only PKM's own pages show this");
          const possible = possibleHere();
          const mine = possible ? null : await ctx.call<{ members?: Array<{ presence?: string; identity?: { alias?: string; machine?: string; os?: string } }> }>("pkm.portal", "status", { grants: false }, { deadlineMs: 5000 }).catch(() => null);
          return { possible, windows: (mine?.members ?? []).filter(m => m.presence === "online" && /^win/i.test(m.identity?.os ?? "")).map(m => m.identity!.alias || m.identity!.machine || "").filter(Boolean).slice(0, 5) };
        },
        /** `run_stretch` as an Action (the card is in the manifest). */
        stretch: (args: any, _c, info) => stretchRun(args ?? {}, info),
        /** The Recipe that uses the three, made once with his click; one that he has already stays as he left it. */
        "picture.recipe": async (args: any, _c, info) => {
          pageOnly(info); needUser(info, args);
          const { name } = PICTURE_RECIPE.card, { cards } = await ctx.call<{ cards: unknown[] }>("pkm.workflows", "automations.cards", { names: [name] }, { deadlineMs: 10_000 }).catch(() => ({ cards: [] }));
          if (!cards?.some(c => (c as { name?: string }).name === name)) {
            // Automation keeps what does not fit together as a draft only: then there is nothing to open.
            const r = await ctx.call<{ draft?: boolean; problems?: Array<{ text?: string }> }>("pkm.workflows", "automations.save", { automation: PICTURE_RECIPE }, { deadlineMs: 30_000 });
            if (r?.draft) throw new Error(r.problems?.map(p => p.text).filter(Boolean).slice(0, 3).join("; ") || "Automation could not take this Recipe");
          }
          return { name };
        },
        "mouse.behavior": (args: BehaviorArgs, _c, info) => mouseBehavior(handsHost, args ?? {}, info),
        "commands.type": (args: CommandArgs, _c, info) => typeCommands(handsHost, args ?? {}, info),
        "view.read": (args: ReadArgs, _c, info) => readInView(handsHost, args ?? {}, info),
        "field.fill": (args: FillArgs, _c, info) => fillField(handsHost, args ?? {}, info),
        "picture.read": (args: any) => drawing.read(args ?? {}), "picture.draw": (args: any, _c, info) => drawing.draw(args ?? {}, args?.$run ? null : info), ...Object.fromEntries((["sketch", "dots", "outlines", "close"] as const).map(way => [`picture.draw.${way}`, (args: any, _c: any, info: any) => drawing.draw({ ...args, way }, args?.$run ? null : info)])), "picture.check": (args: any, _c, info) => drawing.check(args ?? {}, args?.$run ? null : info),
        kept: (args: any) => keptRun(args ?? {}),
        // Who looked at what it made says that it is not right: nobody goes that way again.
        "kept.wrong": async (args: any) => {
          const said = lastDone.get(kept_(args?.task, true)) ?? "";
          for (const file of [false, true]) { const key = kept_(args?.task, file); await wrongWay(ctx, key); if (args?.why) lastTry.set(key, lastTry.get(key) ?? `${clean(args.why, 600)}${said ? ` It was said to be done like this: ${said}` : ""}`); }
          return {};
        },
        /** "Keep in Automation", on the page of a task that PKM can repeat by itself. */
        "task.keep": async (args: any, _c, info) => {
          needUser(info, args);
          const r = await recordOf(String(args?.taskId));
          if (!r?.keeps) throw new Error("only a task that was done from the User manual can be kept");
          const { name } = r.kept ? { name: r.kept } : await keepTask(ctx, r.goal, r.apps?.[0], Object.values(r.values ?? {}).at(-1)), live = tasks.get(r.id);
          if (live) { live.record.kept = name; persist(live, true); } else await ctx.store.commit({ changes: [{ key: `task:${r.id}`, value: { ...r, kept: name } }] });
          return { name };
        },
        /** What the user typed on that page. Like every task it asks for permission before anything is done. */
        "user.start": async (args: any, _c, info) => {
          needUser(info, args);
          const goal = clean(args?.goal, 2000);
          if (!goal) throw new Error("goal is required");
          return current && !current.final ? line.add("task", goal, args) : his(args);
        },
        /** The test of mouse and keyboard: only the user starts it, on the plugin's page. */
        "hands.get": async (_args: any, _c, info) => {
          if (other(info)) throw new Error("only PKM's own pages show this");
          return { possible: possibleHere(), ...await hands.state() };
        },
        "hands.test": (args: any, _c, info) => {
          needUser(info, args);
          if (current && !current.final || showing.now) throw new Error(words(lang).hands.busy);
          hands.begin({ ...(Array.isArray(args?.tests) ? { tests: args.tests.map(String) } : {}), ...(args?.limits === true ? { limits: true } : {}), ...(Number.isInteger(args?.seed) ? { seed: Number(args.seed) } : {}) });
          return { begun: true };
        },
        // A task from the User manual: he starts it on the page.
        "loop.start": async (args: any, _c, info) => { needUser(info, args); return starts.watch("task", clean(args?.app, 80), () => workFromManual(args)); },
        "loop.copy": (_args: any, _c, info) => { pageOnly(info); if (!working) throw new Error("nothing was done yet"); return { text: JSON.stringify(working.log) }; },
        /** An answer to the one question of a running task. */
        "trail.answer": async (args: any, _c, info) => { needUser(info, args); return { answered: tasks.get(String(args?.taskId))?.trail.answered(String(args?.ask), String(args?.button)) ?? false }; },
        // "Learn a program": the user starts it, on the plugin's page.
        "learn.start": async (args: any, _c, info) => { needUser(info, args); if (current && !current.final) return line.add("learn", fill(words(lang).lineLearn, { app: clean(args?.app, 80) || (await chosenBy(args)).name }), args); return starts.watch("learn", clean(args?.app, 80), () => learnProgram(args)); },
        "learn.get": async (_args: any, _c, info) => {
          pageOnly(info);
          const s = learning?.session;
          return { possible: possibleHere(), modes: modes(), session: s ? { ...s, log: undefined, limit: s.limit / 1e9, spent: s.spent / 1e9 } : null,
            manuals: (await (cleared ??= tidyLearned(ctx).catch(() => undefined)), await learnedManuals(ctx)).map(m => ({ app: m.app, name: m.name, names: namesOf(m), version: m.version, about: m.about, ...(purposeOf(m.data) ? { purpose: purposeSaid(purposeOf(m.data)!, lang) } : {}), at: m.at, cautions: m.cautions, places: groups(m), functions: m.functions.map(({ machine: _m, tasks: _t, ...f }) => ({ ...f, text: functionText(m, { ...f } as never) })) })) };
        },
        // The program chooser (ui/programs.js): only for his pages, never for an agent or a model.
        "programs.find": async (args: any, _c, info) => { pageOnly(info); return programs.find(String(args?.q ?? "").slice(0, 100)); },
        "programs.fresh": async (_args: any, _c, info) => { pageOnly(info); programs.again(); return {}; },
        "programs.icon": async (args: any, _c, info) => { pageOnly(info); return { data: await programs.icon(String(args?.id ?? "")) }; },
        "programs.file": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); return { program: await programs.file() }; },
        "programs.mine": async (args: any, _c, info) => { pageOnly(info); return programs.mine((Array.isArray(args?.also) ? args.also : []).map(String).slice(0, 500)); },
        "programs.bind": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); const p = await programs.one(args?.program ?? {}), app = String(args?.app ?? idOf(p.exe)); if (idOf(p.exe) !== app) throw new Error(fill(words(lang).which.other, { name: p.name })); await programs.bind(app, p); void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined); return {}; },
        "programs.named": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); await programs.named(await programs.one(args?.program ?? {}), clean(args?.name, 80), args?.move === true); return {}; },
        "programs.names": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); const app = String(args?.app ?? ""), list = (Array.isArray(args?.names) ? args.names : []).map(String);
          // Only tried, nothing learned yet: there is no manual to keep the name in.
          if (args?.row === true && !(await learnedManuals(ctx)).some(m => m.app === app)) { const was = (await ctx.store.get<Record<string, string>>("row-names").catch(() => null))?.value ?? {}, name = clean(list[0], 80), next = Object.fromEntries(Object.entries({ ...was, [app]: name }).filter(([, v]) => v).slice(-200)); await ctx.store.commit({ changes: [{ key: "row-names", value: next }] }); return {}; }
          await programs.setNames(app, list, args?.move === true); return {}; },
        "learn.purpose": async (args: any, _c, info) => {
          pageOnly(info); needUser(info, args);
          const app = clean(args?.app, 120), p = purposeFrom(String(args?.line ?? ""));
          if (!app || !p) throw new Error("what is it for?");
          await setData(ctx, app, { purpose: p });
          if (learning?.session.app === app && !current?.final) learning.aims(p);
          void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
          return { purpose: purposeSaid(p, lang) };
        },
        "learn.his": (args: any, _c, info) => { pageOnly(info); const text = copyOfHis(String(args?.id ?? "")); if (text === null) throw new Error("the copy is gone"); return { text }; },
        "learn.copy": (_args: any, _c, info) => { pageOnly(info); if (!learning) throw new Error("nothing was learned yet"); return { text: copyOf(learning.session, ctx.manifest.version) }; },
        /** More or less than he said first, while it runs. */
        "learn.limit": async (args: any, _c, info) => { needUser(info, args); const n = Number(args?.limit); if (!learning || learning.session.endedAt) throw new Error("nothing is being learned now"); if (!(Number.isInteger(n) && n >= 1 && n <= 1_000_000)) throw new Error("limit: a whole number of credits, 1 or more"); learning.setLimit(n * 1e9); return { limit: n }; },
        "learn.stop": async (args: any, _c, info) => { needUser(info, args); const t = learning && tasks.get(learning.session.taskId); if (t && !t.final) await t.end("stopped", "stopped by the user"); return {}; },
        "learn.forget": async (args: any, _c, info) => { needUser(info, args); await forgetLearned(ctx, String(args?.app)); await forgetWays(ctx, String(args?.app)); return {}; },
        /** The programs with what is known of them as trees, and everything that was done ("Attempts"). */
        "known.list": async (_args: any, _c, info) => { pageOnly(info); return known(); },
        /** One of them: the tree with what this run tried and changed. */
        "tried.get": async (args: any, _c, info) => {
          pageOnly(info);
          const task = String(args?.id).startsWith("task:") ? await recordOf(String(args.id).slice(5)) : null;
          if (task && !fromTask(task)) return { id: String(args.id), task: withUsed(tasks.get(task.id)?.view() ?? task) };
          const { session, id } = await runOf(String(args?.id)), { trees } = await known(session), live = learning?.session.id === session.id && !session.endedAt;
          const can = ((await learnedManuals(ctx)).find(m => m.app === idOf(session.app))?.functions ?? []).filter(f => f.state === "proven").map(f => ({ name: f.name, ...(f.labels[0] ? { zh: f.labels[0] } : {}) }));
          return { id, live, can, session: { ...session, log: undefined, limit: session.limit / 1e9, spent: session.spent / 1e9, ...(session.why ? { say: sayOf(session.why) } : {}) }, tree: trees.find(t => t.id === idOf(session.app)) ?? null };
        },
        "link.of": async (args: any, _c, info) => { pageOnly(info); return { url: linkOf(await here(ctx), String(args?.id)) }; },
        /** What a link shows, also of another computer of his. */
        "link.read": async (args: any, _c, info) => { pageOnly(info); return { text: await textOf(String(args?.url), false) }; },
        "result.copy": async (args: any, _c, info) => { pageOnly(info); return { text: await copyText(String(args?.id)) }; },
        "tried.copy": async (args: any, _c, info) => { pageOnly(info); return { text: copyOf((await runOf(String(args?.id))).session, ctx.manifest.version) }; },
        "tried.delete": async (args: any, _c, info) => {
          needUser(info, args);
          const ids = (Array.isArray(args?.ids) ? args.ids : []).map(String) as string[], of = (kind: string) => ids.filter(i => i.startsWith(`${kind}:`)).map(i => i.slice(kind.length + 1));
          if (!ids.length) throw new Error("which ones?");
          if (learning && !learning.session.endedAt && of("learn").includes(learning.session.id)) throw new Error("PKM is still at it; stop it first");
          // The task of a learning run goes with it: otherwise it would stand there as a run of its own.
          const with_ = (await learnRuns(ctx)).filter(s => of("learn").includes(s.id)).map(s => s.taskId), its = [...new Set([...of("task"), ...with_])];
          const tasksGone = its.length ? await deleteTasks(its, true).catch(e => { if (of("task").length) throw e; return null; }) : null, runsBack = await dropRuns(ctx, of("learn")), shown = of("rec").map(id => showing.away(id));
          if (learning && of("learn").includes(learning.session.id)) learning = null;
          return undoable(async () => { if (tasksGone) await tasksBack(tasksGone.undo); await runsBack(); for (const s of shown) s.back(); }, () => { for (const s of shown) s.forget(); void tidyLogs(); });
        },
        "tried.undo": async (args: any, _c, info) => { needUser(info, args); await putAttemptBack(String(args?.undo)); return {}; },
        /** The row of programs on the page: his order, and which he took away from it. */
        "known.dock": async (args: any, _c, info) => { needUser(info, args); const ids = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string").slice(0, 300); await ctx.store.commit({ changes: [{ key: "dock", value: { order: ids(args?.order), gone: ids(args?.gone) } }] }); return {}; },
        /** A caution of the user's own, or one that he changes or takes away. */
        "known.care": async (args: any, _c, info) => {
          needUser(info, args);
          const KINDS = ["loses", "final", "costs", "asks", "sends"], text = (v: unknown) => typeof v === "string" ? v : null, now = args?.now;
          if (now?.kind !== undefined && !KINDS.includes(now.kind)) throw new Error("no such kind of caution");
          await careIs(ctx, String(args?.app), { ...(args?.fn ? { fn: String(args.fn) } : {}), ...(args?.area ? { area: String(args.area) } : {}) }, text(args?.was), now ? { ...(now.kind ? { kind: now.kind as Danger } : {}), text: String(now.text ?? "") } : null);
          void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
          return {};
        },
        /** He takes something out of what was learned, by hand, or puts it back. */
        "known.remove": async (args: any, _c, info) => {
          needUser(info, args);
          const app = String(args?.app ?? "");
          if (typeof args?.avoid === "string") await avoid(ctx, app, args.avoid);
          else if (typeof args?.route === "string") await removeRoute(ctx, args.route, args?.forGood === true);
          else if (args?.back === "avoid") await avoid(ctx, app, "");
          else if (typeof args?.back === "string") await putLearnedBack(ctx, app, args.back); else await takeOut(ctx, app, typeof args?.area === "string" ? { area: args.area } : { fn: String(args?.fn ?? "") });
          void ctx.publish("desktop.learn.changed", {}, { durable: false }).catch(() => undefined);
          return {};
        },
        /** One of the past runs with all that was measured, and the small picture of a drawing. */
        "hands.run": async (args: any, _c, info) => { pageOnly(info); return hands.one(String(args?.id)); },
        "hands.picture": async (args: any, _c, info) => { pageOnly(info); return hands.picture(String(args?.id), String(args?.test)); },
        "hands.forget": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); return hands.forget(String(args?.id)); },
        "hands.back": async (args: any, _c, info) => { pageOnly(info); needUser(info, args); await hands.back(String(args?.id)); return {}; },
        "hands.stop": async () => { await hands.stop(); return {}; },
        "ways.forget": async (args: any, _c, info) => {
          needUser(info, args);
          const names = args?.name === undefined ? (await ctx.store.list({ prefix: TREE, limit: 200 })).entries.map(e => e.key.slice(TREE.length)) : [String(args.name)];
          if (names.length) await ctx.store.commit({ changes: names.flatMap(n => [{ key: `${TREE}${n}`, value: null }, { key: `${WAY}${n}`, value: null }]) });
          return { forgotten: names.length };
        },
        "history.clear": async (_args: any, _c, info) => {
          needUser(info, _args);
          const { entries } = await ctx.store.list({ prefix: "task:", limit: 1000 });
          const done = entries.filter(e => !tasks.get(e.key.slice(5)) || tasks.get(e.key.slice(5))!.final);
          if (done.length) await ctx.store.commit({ changes: done.map(e => ({ key: e.key, value: null })) });
          await Promise.all([starts.clear(), tidyLogs()]);
          return { cleared: done.length };
        },
      },
      [RECORD]: showMethods(showing, showHost, { user: (info, args) => needUser(info, args), page: pageOnly, possible: possibleHere, again: a => showAgain(a), lesson: lessonNow, program: c => programs.one((c ?? {}) as { id?: unknown }), limits: () => programs.limits(), show: a => showLeft(a), now: l => showNow(l), later: async (app, ids) => { await answered(ctx, app, "later", ids); changedLesson(); }, over: async () => { lesson = null; changedLesson(); } }),
      // The user's answer in Needs You.
      [DOER]: {
        allow: (args: any, _c, info) => doer().allow(args, info),
        start: (args: any, _c, info) => doer().start(args, info),
        get: (args: any, _c, info) => doer().get(args, info),
        resume: (args: any, _c, info) => doer().resume(args, info),
        answered: (args: any, _c, info) => doer().answered(args, info),
        stop: (args: any, _c, info) => doer().stop(args, info),
      },
      "pkm.attention.owner": {
        respond: (args: any, _c, info) => {
          const from = answeredBy(info, args?.from), id = String(args?.key ?? "").slice(NEEDS_PREFIX.length);
          const task = tasks.get(id) ?? sessions.get(id), asked = task?.request;
          if (!task || !asked) return { state: "gone" };
          if (args.state !== stateOf(asked)) return { state: "stale" };
          // At another computer nobody can do or see the step.
          if (from.place === "device" && (asked.type === "do" ? args.action === "done" : asked.type === "more" ? args.action === "keep" : asked.permission && args.action !== "stop")) return { state: "refused", message: each(l => words(l).ask.atComputer) };
          if (!task.answer(asked.id, String(args.action), typeof args.text === "string" ? args.text : undefined, `user:needs-you${from.place === "device" ? ":device" : ""}`, from)) return { state: "refused", message: each(l => words(l).ask.notAnswer) };
          return { state: "done", message: each(l => args.action === "stop" ? words(l).ask.stopped : asked.type === "do" ? words(l).ask.checking : words(l).ask.passedOn) };
        },
      },
      "pkm.computer": {
        describe: async () => {
          const s = await status(false);
          return { environment: "local-desktop", ready: s.ready, ...(s.reason ? { reason: s.reason } : {}),
            actions: ["click", "double_click", "triple_click", "move", "drag", "scroll", "type", "keypress", "key_down", "key_up", "wait", "focus_app", "annotate", "annotate_clear", "handoff"],
            displays: [], features: { stream: false, uiTree: true, overlay: true, elementTargets: true, speed: true } };
        },
        "session.open": async (args: any, _c, info) => {
          const problems = checkParamsV2("session.open", args);
          if (problems.length) throw new Error(problems.join("; "));
          const s = await settings();
          const model = info.caller ?? "the calling agent's model";
          // With a goal it can finish it is a task: allowed until it ends. Without one it is allowed for a time.
          const goal = typeof args.goal === "string" ? clean(args.goal, 2000) : "";
          const who = await whoAsks(ctx, info, lang);
          const task = await open({ goal: goal || String(args.title), apps: args.apps?.allow, kind: goal ? "task" : "session" }, s, model, info.caller ? { ...who, key: `plugin:${info.caller}`, name: who.kind === "agent" ? info.caller : who.name } : who);
          tasks.delete(task.id);
          sessions.set(task.id, task);
          const granted = task.requestGrant(model);
          await Promise.race([granted, new Promise(r => setTimeout(r, remaining(info, 120_000)).unref?.())]);
          return { sessionId: task.id, state: task.state === "running" || task.waitsForUser ? "active" : task.final ? "ended" : "needs-grant", displays: [],
            expiresAt: task.record.grant?.expiresAt ?? null };
        },
        observe: async (args: any) => {
          const task = find(args?.sessionId);
          // The user moves the mouse just now: it waits for them.
          if (task.waitsForUser) await task.myTurn();
          if (task.state !== "running") throw new Error(`the session is ${task.state}`);
          const f = await task.observe({ uiTree: args?.uiTree !== false, maxEdge: args?.maxEdge, image: { what: "screen" } });
          return { frame: f.ref, seq: f.seq, width: f.width, height: f.height, scale: f.scale, cursor: f.cursor, foreground: f.foreground, uiTree: f.uiTree, changed: f.changed };
        },
        "ui.tree": async (args: any) => { const task = find(args?.sessionId); if (task.waitsForUser) await task.myTurn(); return (await task.observe({ uiTree: true, image: { what: "none" } })).uiTree; },
        act: async (args: any) => find(args?.sessionId).act((args?.actions ?? []) as ActionV2[], String(args?.intent ?? ""), args?.expect),
        control: async (args: any, _c, info) => {
          const task = find(args?.sessionId);
          if (args?.op === "resume") { if (!(await task.resume(needUser(info, args)))) throw new Error(`the session is ${task.state}`); }
          else if (args?.op === "pause") await task.pause(info.caller ?? "client");
          else if (args?.op === "stop") await task.end("stopped", "stopped by the caller");
          else if (args?.op === "speed") await task.setSpeed(String(args?.value));
          return { state: task.waitsForUser ? "running" : task.state };
        },
        "confirm.decide": async (args: any, _c, info) => ({ decided: await find(args?.sessionId).decideConfirm(String(args?.confirmId), args?.decision === "proceed" ? "proceed" : "stop", needUser(info, args)) }),
        "session.close": async (args: any) => {
          const task = find(args?.sessionId);
          await task.end("done", "closed by the caller");
          return { closed: true };
        },
      },
    },
  });
}

export default createPlugin();

export { panel, result, PanelSender } from "./panel.js";
export { akin, meant as meantProgram, search as findPrograms } from "./programs.js";
export { digitsOf, follows, forgotten, promised, shaky } from "./split.js";
export { filled, shownAs, worked } from "./sums.js";
export { bits as examBits, converted, endOf, endText, judge as judgeExam, made as madeExams, numbersIn, question as examQuestion, useless } from "./exam.js";
export { examsOf, pagesOf as examPages } from "./exams.js";
export { nameFor, numberRead, recipeOf } from "./keep.js";
export { clauses, fitting, runHis } from "./his.js";
export { byCode, JUDGE, opensOnly, planning, simple } from "./stages.js";
export { counts, Trail } from "./trail.js";
export { doingLine, stepsOf as trailSteps, summary, withHow } from "./bar.js";
export { Doer, rowIn, stepsOf, treeOfSteps } from "./doer.js";
export { listedIn } from "./list.js";
export { clean, needsItem, readHandoff, readQuestion, requestCard, withoutTyped } from "./request.js";
export { left as leftOf } from "./show/guide.js";
export { Steps, derive, cutsOf } from "./show/steps.js";
export { programName } from "./show/index.js";
export { how as shownHow, sentence, markdown, outcome, then as shownThen, asks as shownAsks } from "./show/words.js";
export { TreeView } from "./tree.js";
export { Talk } from "./talk.js";
export { firstOf, purposeFrom, purposeSaid } from "./purpose.js";
export { doubtful, drifted, wroteIt } from "./evidence.js";
export { answeredBy, bestModel, chooseModel, needsPicture, replacing, SYSTEM, TOOLS } from "./runner.js";
export { add, callUsage, estimateInput, pictureTokens, head, used } from "./usage.js";
export { grantCard } from "./desktop.js";
export { overlayLabels, words as textOf } from "./text.js";
export { NextTasks, Refused } from "./who.js";
export { NO_OTHER, ordinary as ordinaryTask } from "./auto.js";
