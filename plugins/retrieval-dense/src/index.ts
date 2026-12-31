import { ApprovalRequiredError, type ApprovalRef, definePlugin, isApprovalRequired, type Operation, type PermissionRequest, permissionGate, type PkmEvent, type PluginContext,
  startOperation } from "@pkm/sdk";
import { CATALOG, catalogBytes } from "./catalog.js";
import { type BuildState, Checkpoints, identityKey } from "./checkpoint.js";
import { detached, type Embedder, HashEmbedder, HelperError, PythonEmbedder } from "./embedder.js";
import { alike, type BuildProgress, BuildStopped, type Document, type Generation, KEEP, type ModelRef, score, Store, unitsOf, unitText } from "./generations.js";
import { autoThreads, type Device, deviceWords, modelScale, Pace, priorRate, weight } from "./pace.js";
import { cancelDownload, download, downloadCustom, find, inspectRemote, type Installed, importFolder, installed, type Job, jobs, mb, modelDir, onJob, removeModel, verify } from "./models.js";
import { causeOf, type FolderTarget, inFolder, rootChanges } from "./root-changes.js";
import { hash } from "./sections.js";
import { denseSetup } from "./setup.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export { documentFor, rootChanges } from "./root-changes.js";
export { alike } from "./generations.js";
export { Checkpoints } from "./checkpoint.js";
export { autoThreads, Pace, plan, priorRate } from "./pace.js";

const BACKEND = "dense";
const KINDS = ["skill", "note", "research", "script"];
const RESYNC_MS = 6 * 60 * 60_000;
const IDLE_MS = 15 * 60_000;
/** How long a search waits for a model that is still loading before it answers "warming up" (the router falls back). */
const WARM_WAIT_MS = 1_500;
const DEFAULT_BASE_URL = "https://huggingface.co";

interface Config { model: string | null; environment: string | null; python: string | null; threads: number; baseUrl: string;
  /** The user set `threads` (else: half the cores, up to 8; before 1.3 every config saved the old default 2). */
  threadsSet?: boolean;
  /** `gpu`: run the model on the GPU (the user allowed it: the `device:gpu` grant); `cpu` by default. */
  device?: "cpu" | "gpu";
  /** Index builds continue only on mains power / only while the computer is otherwise idle. */
  onlyOnAc?: boolean; onlyWhenIdle?: boolean;
  /** The model used before the last switch, offered for removal until removed or kept. */
  unused?: string | null;
  /** Diagnostics and tests: run the pkm-hash test model in the Python helper too (it runs in process otherwise). */
  hashInPython: boolean;
  /** Diagnostics and tests: how often a build saves its checkpoint (ms; default 15 s). */
  checkpointMs?: number;
  /** Diagnostics and tests: how long the helper may be silent (ms; default 120 s), and a wait before each of its batches. */
  requestMs?: number; helperDelayMs?: number }
const DEFAULT_CONFIG: Config = { model: null, environment: null, python: null, threads: 2, baseUrl: DEFAULT_BASE_URL, hashInPython: false };

let active: Generation | null = null;
/** What changed, for an update (Status › Who is busy, the Router's "Updating index (12 changed)"). */
type Cause = { kind: "files" | "folder"; count: number; where: string };
let building: { since: number; reason: string; done: number; total: number; cause?: Cause; resumed?: number; reused?: number;
  etaMs?: number | null; rate?: number | null; device?: Device | null } | null = null;
/** The running build's stop switch (Pause / Cancel / the plugin stopping). */
let buildAbort: AbortController | null = null;
/** Why the last helper ended (plain words), for the status; and the retries of a failed build. */
let lastHelperProblem: string | null = null;
let retryTimer: NodeJS.Timeout | null = null, retries = 0;
const RETRY_MS = [30_000, 120_000, 600_000];
/** Measured pace (weight per second) per model and device, as saved (`rates` in the store). */
let rates: Record<string, number> | null = null;
let lastError: string | null = null;
/** Why the model cannot run; `needs`: what the user has to give (a Python environment, its packages, a permission). */
let runtimeProblem: { message: string; approval?: ApprovalRef | null; denied?: boolean; needs?: "environment" | "packages" | "permission" } | null = null;
/**
 * Permissions the model waits for (SDK permissionGate): the Python folder is asked once through PKM's global approvals
 * (Activity › Approvals, the VS Code notice, Allow / Deny right on this plugin's warning); once allowed the index build
 * goes on by itself.
 */
const gate = permissionGate();
/** The SDK's plain words about a permission ("It needs your permission to use the Python in ~/x"), with this plugin's name. */
const ownWords = (message: string) => message.replace(/^It /, "Dense retrieval ").replace(/^You did not allow it /, "You did not allow Dense retrieval ")
  .replace(/^You blocked this plugin /, "You blocked Dense retrieval ");
/** A sentence inside another: no final period (no "…pkm-dense.." when a message ends in one). */
const clause = (text: unknown) => String(text ?? "").trim().replace(/[.。]+$/, "");
/** A folder as people read it: the home folder as `~`. */
const tilde = (folder: string) => { const home = process.env.HOME; return home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder; };
/** The read access the model's Python needs (sandboxed, outside the system folders). */
const pythonRequest = (folder: string): PermissionRequest => ({ filesystem: [{ path: folder, access: "ro" }],
  reason: `Run the embedding model with the Python in ${tilde(folder)}`, want: { en: `use the Python in ${tilde(folder)}`, "zh-hans": `使用 ${tilde(folder)} 里的 Python` } });
/** A build that stopped to wait for the user's permission (its reason), run again once allowed. */
let waitingBuild: string | null = null;
/** Allowed: start again — the index build (or the model) goes on where it stopped. */
function resume(context: PluginContext) {
  runtimeProblem = null;
  lastError = null;
  const reason = waitingBuild;
  waitingBuild = null;
  void activeModel(context).then(({ cfg, model }) => {
    if (!model) return;
    if (reason || !current(context, model)) buildLater(context, reason ?? "permission");
    else void embedderFor(context, model, cfg).catch(() => undefined);
  });
}

// ---- live state (the Router's Retrieval worker; Status › Who is busy) --------------------------------------------
// Long work runs as SDK operations on `retrieval.backend.operation` (pkm.retrieval relays them to its views):
//   build / update  phases read → prepare → load → embed (done / total texts)
//   start           prepare (Python, packages, permission) → load (the model): the model starts outside a build
//   download        download (bytes) of a model package
const OPERATION_TOPIC = "retrieval.backend.operation";
const BUILD_PHASES = ["read", "prepare", "load", "embed"];
let buildOp: Operation | null = null, startOp: Operation | null = null;
/** The step the model start is in (null once it runs or failed). */
let starting: "prepare" | "load" | null = null;
const downloadOps = new Map<string, Operation>();
let lastActivity = 0;
const heartbeat = (context: PluginContext, activity: object | null) =>
  void context.call("pkm.monitor", "heartbeat", { status: "ok", activity }, { deadlineMs: 5_000 }).catch(() => undefined);
/** Status › Who is busy: what runs, at a phase change at once, its counts at most every 5 s. */
function reportActivity(context: PluginContext, force = false) {
  if (!force && Date.now() - lastActivity < 5_000) return;
  lastActivity = Date.now();
  const op = buildOp ?? startOp ?? [...downloadOps.values()][0] ?? null;
  if (!op) return heartbeat(context, null);
  const s = op.snapshot(), since = s.phases.find(p => p.id === s.phase)?.startedAt ?? s.startedAt;
  const phase = s.kind === "download" ? "download" : s.phase === "prepare" || s.phase === "load" ? s.phase : s.kind === "update" ? "update" : "build";
  const cause = building?.cause;
  heartbeat(context, { kind: cause ? cause.kind : "rebuild", ...(cause ? { count: cause.count, where: cause.where } : { reason: building?.reason ?? s.kind }),
    phase, since, ...(s.total ? { done: s.done ?? 0, total: s.total } : {}), ...(s.kind === "download" && s.subject ? { where: s.subject } : {}),
    // The build's own estimate (moving average; resumed work counted), so Status says the same time as the setup card.
    ...(s.kind !== "download" && Number.isFinite(s.etaMs) ? { etaMs: s.etaMs } : {}) });
}
/** The model start enters a step: inside a build, the build's phase; else a `start` operation of its own. */
function enterStep(context: PluginContext, step: "prepare" | "load") {
  starting = step;
  if (buildOp) buildOp.phase(step);
  else (startOp ??= startOperation(context, { topic: OPERATION_TOPIC, kind: "start", phases: ["prepare", "load"] })).phase(step);
  reportActivity(context, true);
}
function leaveStart(context: PluginContext, error?: unknown) {
  starting = null;
  if (startOp) { if (error) startOp.fail(error); else startOp.succeed(); startOp = null; reportActivity(context, true); }
}
function followJob(context: PluginContext, job: Job) {
  if (job.kind !== "download") return;
  let op = downloadOps.get(job.id);
  if (job.state === "running") {
    if (!op) {
      op = startOperation(context, { topic: OPERATION_TOPIC, kind: "download", subject: job.id, phases: ["download"], cancellable: true });
      op.phase("download", { done: job.done, total: job.total });
      downloadOps.set(job.id, op);
      reportActivity(context, true);
    } else { op.progress(job.done, job.total); reportActivity(context); }
    return;
  }
  if (!op) return;
  downloadOps.delete(job.id);
  if (job.state === "done") op.succeed();
  else { if (job.state === "cancelled") op.cancel(); op.fail(new Error(job.error ?? "the download was stopped")); }
  reportActivity(context, true);
}
let queue: Promise<unknown> = Promise.resolve();
const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
};

// ---- configuration -------------------------------------------------------------------------------------------
async function config(context: PluginContext): Promise<Config> {
  const { value } = await context.store.get<Partial<Config>>("config");
  return { ...DEFAULT_CONFIG, ...(value ?? {}) };
}
async function setConfig(context: PluginContext, change: Partial<Config>): Promise<Config> {
  const next = { ...(await config(context)), ...change };
  await context.store.commit({ changes: [{ key: "config", value: next }] });
  return next;
}

/** CPU threads for the model: the user's number, else half the cores (at most 8). */
const threadsOf = (cfg: Config) => cfg.threadsSet ? cfg.threads : autoThreads();

/** What this computer offers and the user allowed: a GPU (`pkm.permissions list` devices, PKM 5.1.24+). */
async function gpuState(context: PluginContext): Promise<{ available: boolean; kinds: string[]; granted: boolean }> {
  try {
    const gpu = (await context.call<any>("pkm.permissions", "list", {}, { deadlineMs: 5_000 })).devices?.gpu;
    return { available: gpu?.available === true, kinds: Array.isArray(gpu?.kinds) ? gpu.kinds : [], granted: gpu?.granted === true };
  } catch { return { available: false, kinds: [], granted: false }; }
}

/** Ask for the GPU on the user's click (Settings › Retrieval models, setup "Use the GPU"): granted by that click. */
async function askGpu(context: PluginContext): Promise<{ granted: boolean; code?: string; message: string }> {
  try {
    const r = await context.call<any>("pkm.permissions", "request", { devices: ["gpu"], reason: "Run the embedding model on the GPU (much faster)" });
    if (r.granted) return { granted: true, message: "The model may use the GPU." };
    return { granted: false, code: "user-action", message: "Click “Use the GPU” in PKM to allow it." };
  } catch (error) {
    return { granted: false, code: "unsupported", message: /devices|gpu/i.test((error as Error).message) ? (error as Error).message
      : "This PKM cannot give plugins the GPU yet (PKM 5.1.24 or newer)." };
  }
}

// ---- the plan: how many texts and how long, before a build ------------------------------------------------------
/** The corpus as the next build sees it (units and their weight), cached for a minute; a small sample for the warm-up. */
let corpusStats: { at: number; revision: string | null; units: number; weight: number; keys: Set<string>; sample: string[] } | null = null;
let warming: Promise<void> | null = null;
async function corpusPlan(context: PluginContext) {
  if (corpusStats && Date.now() - corpusStats.at < 60_000) return corpusStats;
  const { documents, corpusRevision } = await corpus(context);
  if (corpusStats && corpusStats.revision !== null && corpusStats.revision === corpusRevision) { corpusStats.at = Date.now(); return corpusStats; }
  const texts: string[] = [], keys = new Set<string>();
  documents.forEach((d, i) => { for (const u of unitsOf(d, i)) { keys.add(u.key); texts.push(unitText(d, u)); } });
  const sorted = [...texts].sort((a, b) => weight(a) - weight(b));
  const sample = sorted.length <= 32 ? sorted : Array.from({ length: 32 }, (_, i) => sorted[Math.floor((i + 0.5) * sorted.length / 32)]);
  corpusStats = { at: Date.now(), revision: corpusRevision, units: texts.length, weight: texts.reduce((n, t) => n + weight(t), 0), keys, sample };
  return corpusStats;
}

/**
 * What the next build has to do and how long it takes here: on the CPU (threads as configured) and on the GPU when
 * this computer has one; measured (the last build's pace, or a warm-up batch of the corpus's own texts) or else a
 * device-aware prior. `warm`: measure the CPU (or the allowed GPU) once now, if the model can start without asking.
 */
async function estimate(context: PluginContext, warm = false) {
  const { cfg, model } = await activeModel(context);
  const chosen = model ?? (() => { const id = (cfg as any).chosen; return id ? find(context, id) : null; })();
  if (!chosen) return null;
  let plan;
  try { plan = await corpusPlan(context); } catch { return null; }
  const base = current(context, chosen);
  const known = new Set(base?.units.map(u => u.key) ?? []);
  const todo = [...plan.keys].filter(k => !known.has(k)).length;
  const kept = checkpoints(context).state();
  const saved = kept?.identity === identityKey(identityOf(chosen)) ? Math.min(kept.done, todo) : 0;
  const left = Math.max(0, todo - saved), share = plan.units ? left / plan.units : 0;
  const all = await loadRates(context), gpu = await gpuState(context), scale = modelScale(chosen.bytes);
  const cpuDevice: Device = { kind: "cpu", threads: threadsOf(cfg) };
  const cpuKey = rateKey(chosen, cpuDevice), gpuKey = rateKey(chosen, { kind: "cuda" });
  const seconds = (rate: number) => Math.max(1, Math.round(plan.weight * share / rate));
  if (warm && !warming && !building && (cfg.device === "gpu" && gpu.granted ? !all[gpuKey] : !all[cpuKey]) && chosen.format !== "pkm-hash" && left > 0)
    warming = detached(() => warmUp(context, chosen, cfg)).finally(() => { warming = null; });
  return {
    texts: plan.units, todo, saved, left, measuring: !!warming,
    cpu: { threads: cpuDevice.threads, seconds: seconds(all[cpuKey] ?? priorRate(cpuDevice, scale)), measured: !!all[cpuKey] },
    gpu: { available: gpu.available, granted: gpu.granted, kinds: gpu.kinds, seconds: seconds(all[gpuKey] ?? priorRate({ kind: "cuda" }, scale)), measured: !!all[gpuKey] },
  };
}

/** Embed a few of the corpus's own texts (short to long) to measure the pace here; skipped when the model would have to ask first. */
async function warmUp(context: PluginContext, model: Installed, cfg: Config) {
  try {
    const py = await python(context, cfg);
    if (py.folder && py.folder !== "/usr" && !py.folder.startsWith("/usr/")) {
      const list = await context.call<any>("pkm.permissions", "list", {}, { deadlineMs: 5_000 });
      if (!(list.filesystem ?? []).some((g: { path: string }) => py.folder === g.path || py.folder!.startsWith(g.path.replace(/\/$/, "") + "/"))) return;
    }
    const e = await embedderFor(context, model, cfg);
    const sample = corpusStats?.sample ?? [];
    if (!sample.length) return;
    await e.embed(sample.slice(0, 4), model.prompts.document);
    const t0 = Date.now();
    await e.embed(sample, model.prompts.document);
    const ms = Date.now() - t0;
    if (ms > 0) await saveRate(context, rateKey(model, e.device), sample.reduce((n, t) => n + weight(t), 0) / (ms / 1000));
  } catch { /* the estimate stays a prior */ }
}

// ---- the embedder (one at a time; stopped when idle) ----------------------------------------------------------
let embedder: { key: string; ready: Promise<Embedder>; value: Embedder | null; used: number } | null = null;
let idleTimer: NodeJS.Timeout | null = null;

async function stopEmbedder() {
  const e = embedder;
  embedder = null;
  if (e) await (e.value ?? (await e.ready.catch(() => null)))?.close();
}

/** The Python interpreter for sentence-transformers models: the chosen environment, else PKM's retrieval runtime. */
async function python(context: PluginContext, cfg: Config): Promise<{ python: string; folder: string | null }> {
  if (cfg.python && !cfg.environment)
    return { python: cfg.python, folder: cfg.python.startsWith("/") && /\/bin\/[^/]+$/.test(cfg.python) ? cfg.python.replace(/\/bin\/[^/]+$/, "") : null };
  let list: any[] = [];
  try { list = (await context.call<any>("pkm.environments", "list", {})).environments ?? []; }
  catch { throw new Error("No Python environment is available: install the Python Environments plugin or choose a Python program"); }
  const env = cfg.environment ? list.find(e => e.id === cfg.environment)
    : list.find(e => e.managedKind === "retrieval-runtime" && !e.missing) ?? list.find(e => e.isDefault && !e.missing);
  if (!env) throw new Error(cfg.environment ? `The Python environment ${cfg.environment} is not registered any more` : "Choose the Python environment that has sentence-transformers");
  return { python: env.python, folder: env.path || null };
}

async function startEmbedder(context: PluginContext, m: Installed, cfg: Config): Promise<Embedder> {
  if (m.format === "pkm-hash" && !cfg.hashInPython) return HashEmbedder.load(modelDir(context, m.id));
  try {
    enterStep(context, "prepare");
    let py: { python: string; folder: string | null };
    try { py = await python(context, cfg); }
    catch (error) { runtimeProblem = { message: (error as Error).message, needs: "environment" }; throw error; }
    if (py.folder && py.folder !== "/usr" && !py.folder.startsWith("/usr/")) {
      const r = await gate.request(context, "python", pythonRequest(py.folder), () => resume(context));
      if (!r.granted) {
        runtimeProblem = { message: ownWords(r.message), approval: r.approval, denied: r.denied || r.blocked, needs: "permission" };
        throw new ApprovalRequiredError(runtimeProblem.message, r.approval, r.denied);
      }
    }
    enterStep(context, "load");
    let e: PythonEmbedder;
    const device = cfg.device === "gpu" && (await gpuState(context)).granted ? "gpu" : "cpu";
    try { e = await PythonEmbedder.start(context, { python: py.python, modelDir: modelDir(context, m.id), format: m.format, threads: threadsOf(cfg), device,
      ...(cfg.requestMs ? { requestMs: cfg.requestMs } : {}), ...(cfg.helperDelayMs ? { delayMs: cfg.helperDelayMs } : {}) }); }
    catch (error) {
      const message = (error as Error).message;
      if (/ModuleNotFoundError|No module named/.test(message)) runtimeProblem = { message, needs: "packages" };
      throw error;
    }
    if (e.dimensions !== m.dimensions) { await e.close(); throw new Error(`the model gives ${e.dimensions} values, its package says ${m.dimensions}`); }
    leaveStart(context);
    return e;
  } catch (error) { leaveStart(context, error); throw error; }
}

/** The running embedder of the active model, starting it in the background when needed. */
function embedderFor(context: PluginContext, m: Installed, cfg: Config): Promise<Embedder> {
  const key = `${m.id}:${m.digest}:${cfg.environment ?? cfg.python ?? ""}:${threadsOf(cfg)}:${cfg.device ?? "cpu"}:${cfg.hashInPython}:${cfg.requestMs ?? ""}:${cfg.helperDelayMs ?? ""}`;
  // A helper that is gone (it crashed, was killed, or was stopped for not answering) is started again.
  const gone = embedder?.value instanceof PythonEmbedder && !embedder.value.running;
  if (gone && embedder?.value instanceof PythonEmbedder) lastHelperProblem = embedder.value.problem;
  if (embedder?.key !== key || gone) {
    void stopEmbedder();
    const slot = { key, value: null as Embedder | null, used: Date.now(),
      ready: detached(() => startEmbedder(context, m, cfg)) };
    slot.ready.then(e => { slot.value = e; runtimeProblem = null; gate.forget("python"); }, error => {
      if (embedder === slot) embedder = null;
      runtimeProblem ??= { message: (error as Error).message };
    });
    embedder = slot;
  }
  embedder.used = Date.now();
  if (!idleTimer) {
    idleTimer = setInterval(() => { if (embedder && Date.now() - embedder.used > IDLE_MS) void stopEmbedder(); }, 60_000);
    idleTimer.unref();
  }
  return embedder.ready;
}

const modelRef = (m: Installed): ModelRef => ({ id: m.id, digest: m.digest, dimensions: m.dimensions });

async function activeModel(context: PluginContext): Promise<{ cfg: Config; model: Installed | null }> {
  const cfg = await config(context);
  return { cfg, model: cfg.model ? find(context, cfg.model) : null };
}

// ---- generations ---------------------------------------------------------------------------------------------
const store = (context: PluginContext) => new Store(context.dataDir);

function current(context: PluginContext, model: Installed | null): Generation | null {
  if (!model) return null;
  if (active && active.meta.model.id === model.id && active.meta.model.digest === model.digest) return active;
  const s = store(context), m = s.manifest();
  const g = m.active !== null ? s.load(m.active) : null;
  active = g && g.meta.model.id === model.id && g.meta.model.digest === model.digest ? g : null;
  return active;
}

// ---- builds: checkpointed, stoppable, in the background ----------------------------------------------------------
// A build never runs inside a caller's deadline (an event delivery, the setup click, the Router's Rebuild): it runs
// detached, one at a time, and saves what it embedded as it goes (checkpoint.ts). Pause keeps the progress and waits
// for Resume; Cancel stops it and keeps the progress for the next build; a restart (a PKM update restarts plugins)
// continues it by itself. Events only queue work and return at once.
const checkpoints = (context: PluginContext) => new Checkpoints(context.dataDir);
const identityOf = (m: Installed) => ({ model: modelRef(m), prompt: m.prompts.document });
/** The plugin is stopping (deactivate): a stopped build continues at the next start. */
let stopping = false;
/** Why the running build was asked to stop (`pause`, `cancel`, `stopping`). */
let stopReason: string | null = null;
/** Knowledge changes seen (events) and the last one a build or update covered; equal: nothing pending. */
let changeSeq = 0, appliedSeq = 0;
/** A full build (reads the whole corpus) is queued and has not started reading yet. */
let fullQueued = false;
let holdTimer: NodeJS.Timeout | null = null;

const rateKey = (m: Installed, d: Device) => `${m.id}:${m.digest}:${d.kind === "cpu" ? `cpu${d.threads ?? 1}` : "gpu"}`;
async function loadRates(context: PluginContext): Promise<Record<string, number>> {
  rates ??= ((await context.store.get<Record<string, number>>("rates")).value ?? {});
  return rates;
}
async function saveRate(context: PluginContext, key: string, rate: number) {
  rates = { ...(await loadRates(context)), [key]: rate };
  await context.store.commit({ changes: [{ key: "rates", value: rates }] }).catch(() => undefined);
}

async function track<T>(context: PluginContext, reason: string, work: () => Promise<T>, cause?: Cause): Promise<T> {
  building = { since: Date.now(), reason, done: 0, total: 0, ...(cause ? { cause } : {}) };
  const update = !!cause || reason === "knowledge.changed" || reason === "root.changed";
  const op = buildOp = startOperation(context, { topic: OPERATION_TOPIC, kind: update ? "update" : "build", phases: BUILD_PHASES, cancellable: true,
    ...(cause?.where ? { subject: cause.where } : {}) });
  // Cancel on the operation (a view's Stop) pauses the build: what it embedded is kept.
  op.signal.addEventListener("abort", () => { if (!stopReason) stopBuild(context, "pause"); }, { once: true });
  buildOp.phase("read");
  reportActivity(context, true);
  try { const r = await work(); lastError = null; op.succeed(); return r; }
  catch (error) {
    if (error instanceof BuildStopped || stopping || stopReason) {
      // Stopped on purpose: the operation ends as cancelled, its progress is in the checkpoint.
      stopReason ??= "stopped";
      op.cancel();
      op.fail(new Error(error instanceof BuildStopped && error.held ? `waiting (${error.held})` : `stopped (${stopReason})`), { code: error instanceof BuildStopped && error.held ? "held" : stopReason });
    } else if (isApprovalRequired(error)) {
      // Waiting for the user's permission: not a failed build; it runs again once allowed (`resume`).
      lastError = null; waitingBuild = reason; op.fail(error);
    } else { lastError = (error as Error).message; op.fail(error); }
    throw error;
  }
  finally { building = null; buildOp = null; buildAbort = null; stopReason = null; reportActivity(context, true); }
}

/** Stop the running build (its progress is saved): `pause` waits for Resume, `cancel` ends it (the next build continues from the saved progress). */
function stopBuild(context: PluginContext | null, why: "pause" | "cancel" | "stopping" | "restart") {
  if (context && (why === "pause" || why === "cancel")) {
    const cp = checkpoints(context);
    if (cp.state() || building) cp.setState({ paused: why === "pause", stopped: why === "cancel", held: null });
  }
  if (buildAbort && !stopReason) { stopReason = why; buildAbort.abort(new Error(why)); }
}

/** Resume a paused, cancelled or waiting build (or start one): it continues from the saved progress. */
function resumeBuild(context: PluginContext, reason = "resume") {
  checkpoints(context).setState({ paused: false, stopped: false, held: null });
  queueFull(context, reason);
}

/**
 * Whether the build has to wait now: `battery` (only on mains power), `busy` (only while the computer is otherwise
 * idle: other programs use more than a quarter of the cores). Checked at most every 20 s.
 */
let holdCache: { at: number; value: string | null } = { at: 0, value: null };
let cpuSample: { at: number; busy: number; total: number; ours: number } | null = null;
let embedMs = 0;
function readStat(): { busy: number; total: number } | null {
  try {
    const line = fs.readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
    const idle = (line[3] ?? 0) + (line[4] ?? 0), total = line.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    return { busy: total - idle, total };
  } catch { return null; }
}
async function holdReason(context: PluginContext, cfg: Config, device: Device | null, force = false): Promise<string | null> {
  if (!cfg.onlyOnAc && !cfg.onlyWhenIdle) return null;
  if (!force && Date.now() - holdCache.at < 20_000) return holdCache.value;
  let value: string | null = null;
  if (cfg.onlyOnAc) {
    const power = await context.call<any>("pkm.kernel", "power", {}, { deadlineMs: 5_000 }).catch(() => null);
    if (power?.source === "battery") value = "battery";
  }
  if (!value && cfg.onlyWhenIdle) {
    const stat = readStat(), cores = (os.availableParallelism?.() ?? os.cpus().length) || 1;
    if (stat && cpuSample && stat.total > cpuSample.total) {
      const busyCores = (stat.busy - cpuSample.busy) / (stat.total - cpuSample.total) * cores;
      const wall = Math.max(1, Date.now() - cpuSample.at);
      const ours = Math.min(1, (embedMs - cpuSample.ours) / wall) * (device?.kind === "cpu" ? device.threads ?? 1 : 1);
      if (busyCores - ours > Math.max(1, cores / 4)) value = "busy";
    }
    if (stat) cpuSample = { ...stat, at: Date.now(), ours: embedMs };
  }
  holdCache = { at: Date.now(), value };
  return value;
}
/** While a build waits for its condition: check every 30 s and continue it once the condition holds. */
function watchHold(context: PluginContext) {
  if (holdTimer) return;
  holdTimer = setInterval(() => detached(() => void (async () => {
    const st = checkpoints(context).state();
    if (!st?.held || st.paused || st.stopped) { if (holdTimer) clearInterval(holdTimer); holdTimer = null; return; }
    const { cfg } = await activeModel(context);
    if (await holdReason(context, cfg, embedder?.value?.device ?? null, true)) return;
    if (holdTimer) clearInterval(holdTimer);
    holdTimer = null;
    resumeBuild(context);
  })().catch(() => undefined)), 30_000);
  holdTimer.unref();
}

/**
 * Knowledge restarting while it is read (a PKM update, its memory budget): "plugin pkm.knowledge was stopped before
 * replying". The read starts again (a cursor of the stopped process means nothing to the new one), up to 4 times.
 */
const knowledgeAway = (error: unknown) => /was stopped before replying|plugin-unavailable|not running|is restarting|no enabled plugin provides|cancelled before it was sent/i
  .test(`${(error as Error)?.message ?? ""} ${(error as any)?.reason ?? ""}`);
async function corpus(context: PluginContext, waits = [1_000, 3_000, 10_000, 30_000]): Promise<{ documents: Document[]; corpusRevision: string | null }> {
  for (let attempt = 0; ; attempt++) {
    try { return await readCorpus(context); }
    catch (error) {
      if (!knowledgeAway(error) || attempt >= waits.length) throw error;
      context.log.warn(`dense: reading the documents again (${(error as Error).message})`);
      await new Promise(r => setTimeout(r, waits[attempt]));
    }
  }
}
async function readCorpus(context: PluginContext): Promise<{ documents: Document[]; corpusRevision: string | null }> {
  const documents: Document[] = [];
  let page: any = await context.call("pkm.knowledge", "documents", { kinds: KINDS });
  const corpusRevision = page.corpusRevision ?? null;
  for (;;) {
    documents.push(...page.documents);
    if (!page.next) break;
    page = await context.call("pkm.knowledge", "documents", { cursor: page.next });
  }
  return { documents, corpusRevision };
}

async function build(context: PluginContext, reason: string, documents?: Document[], corpusRevision: string | null = null, cause?: Cause): Promise<Generation | null> {
  const { cfg, model } = await activeModel(context);
  if (!model) return null;
  const cp = checkpoints(context);
  const kept = cp.state();
  // Paused or cancelled by the user: nothing continues it but the user's Resume / Build, which clear the mark when asked
  // (a build queued before the pause stays stopped). Another model's build is not held by it.
  if ((kept?.paused || kept?.stopped) && (!kept.identity || kept.identity === identityKey(identityOf(model)))) { markPending(context); return null; }
  if (stopping) return null;
  const abort = buildAbort = new AbortController();
  return track(context, reason, async () => {
    const started = Date.now();
    const base = current(context, model);
    const seq = changeSeq;
    const full = !documents;
    if (!documents) ({ documents, corpusRevision } = await corpus(context));
    let e = await embedderFor(context, model, cfg);
    const device = e.device;
    if (building) building.device = device;
    buildOp?.phase("embed", { done: 0 });
    reportActivity(context, true);
    const key = rateKey(model, device);
    const pace = new Pace((await loadRates(context))[key] ?? priorRate(device, modelScale(model.bytes)));
    cp.setState({ identity: identityKey(identityOf(model)), reason, startedAt: kept?.startedAt ?? started, paused: false, stopped: false, held: null });
    let saved = 0;
    // A helper that crashes, is killed (memory) or stops answering is started again and the batch retried (twice);
    // what was embedded before stays in the checkpoint either way.
    let restarts = 0;
    const embed = async (texts: string[]): Promise<Float32Array[]> => {
      const t0 = Date.now();
      try { return await e.embed(texts, model.prompts.document); }
      catch (error) {
        if (!(error instanceof HelperError) || restarts >= 2 || abort.signal.aborted) throw error;
        restarts++;
        lastHelperProblem = error.message;
        context.log.warn(`dense build: ${error.message}; starting the helper again (${restarts}/2)`);
        e = await embedderFor(context, model, cfg);
        return embed(texts);
      } finally { embedMs += Date.now() - t0; }
    };
    let g: Generation;
    try {
      g = await store(context).publish(documents, base, modelRef(model), embed, { corpusRevision, reason, started }, (p: BuildProgress) => {
        if (building) Object.assign(building, { done: p.done, total: p.total, resumed: p.resumed, reused: p.reused, etaMs: p.etaMs, rate: p.textsPerSec });
        buildOp?.progress(p.done, p.total, undefined, { etaMs: p.etaMs, rate: p.textsPerSec });
        reportActivity(context);
        if (Date.now() - saved > 15_000) { saved = Date.now(); cp.setState({ total: p.total, done: p.done }); }
      }, { checkpoint: { store: cp, identity: identityOf(model) }, signal: abort.signal, pace, flushMs: cfg.checkpointMs ?? 15_000, batch: device.kind === "cpu" ? (device.inProcess ? 256 : 32) : 256,
        hold: () => holdReason(context, cfg, device) });
    } catch (error) {
      if (error instanceof BuildStopped && error.held) { cp.setState({ held: error.held as BuildState["held"], total: building?.total ?? 0, done: building?.done ?? 0 }); watchHold(context); }
      else if (building?.total) cp.setState({ total: building.total, done: building.done });
      throw error;
    } finally { if (pace.isMeasured && pace.rate) await saveRate(context, key, pace.rate); }
    // Done: the generation holds every vector now. Changes that came while it ran are due (a resync reads them).
    if (full) appliedSeq = Math.max(appliedSeq, seq);
    cp.clear();
    const pending = changeSeq > appliedSeq || (!full && !!cp.state()?.pending);
    cp.setState(pending ? { identity: null, reason: "pending", total: 0, done: 0, paused: false, stopped: false, held: null, pending: true } : null);
    await context.call("pkm.gc", "register", { path: "generations", kind: "cache", pinned: true, group: "dense-index" }).catch(() => undefined);
    active = g;
    if (pending && full) queueFull(context, "resync");
    return g;
  }).finally(() => { if (buildAbort === abort) buildAbort = null; });
}

/** A full build in the background (never inside a caller's deadline); coalesced: one queued at a time. */
function queueFull(context: PluginContext, reason: string) {
  if (fullQueued || stopping) return;
  fullQueued = true;
  detached(() => void exclusive(() => { fullQueued = false; return build(context, reason); })
    .then(g => { if (g) retries = 0; }, error => {
      if (error instanceof BuildStopped || stopping) return;
      context.log.warn(`dense build failed: ${(error as Error).message}`);
      retryLater(context);
    }));
}

/** A failed build is tried again by itself (30 s, 2 min, 10 min); it continues from its checkpoint, never from zero. */
function retryLater(context: PluginContext) {
  if (retryTimer || retries >= RETRY_MS.length || runtimeProblem?.needs) return;
  const wait = RETRY_MS[retries++];
  retryTimer = setTimeout(() => detached(() => {
    retryTimer = null;
    const st = checkpoints(context).state();
    if (!stopping && !st?.paused && !st?.stopped && !st?.held && !building) queueFull(context, "retry");
  }), wait);
  retryTimer.unref();
}
const buildLater = queueFull;

/** Knowledge changed: remembered on disk (a restart resyncs) until an update or a build covers it. */
let pendingOnDisk = false;
function markPending(context: PluginContext) {
  if (pendingOnDisk) return;
  pendingOnDisk = true;
  try { checkpoints(context).setState({ pending: true }); } catch { /* the next resync timer covers it */ }
}
/** An event's work: queued, never awaited inside the delivery (an index build outlives any delivery deadline). */
function onChange(context: PluginContext, work: () => Promise<void>) {
  const seq = ++changeSeq;
  markPending(context);
  detached(() => void exclusive(async () => {
    await work();
    appliedSeq = Math.max(appliedSeq, seq);
    if (appliedSeq >= changeSeq && pendingOnDisk && !fullQueued) {
      pendingOnDisk = false;
      const st = checkpoints(context).state();
      if (st?.pending) checkpoints(context).setState(st.identity ? { pending: false } : null);
    }
  }).catch(error => { if (!(error instanceof BuildStopped) && !stopping) context.log.warn(`dense update failed: ${(error as Error).message}`); }));
}

async function update(context: PluginContext, reason: string, change: (docs: Map<string, Document>) => Promise<void>, cause?: Cause) {
  const { model } = await activeModel(context);
  if (!model) return;
  const base = current(context, model);
  if (!base) { queueFull(context, "initial"); return; }
  const docs = new Map(base.documents.map(d => [d.skill_id, d]));
  await change(docs);
  await build(context, reason, [...docs.values()], null, cause);
}

/** The documents below one folder, from Knowledge (paged). */
async function folderDocuments(context: PluginContext, folder: FolderTarget): Promise<Document[]> {
  const out: Document[] = [];
  let page: any = await context.call("pkm.knowledge", "documents", { kinds: [folder.kind], under: [folder.area, folder.path].filter(Boolean).join("/") });
  for (;;) {
    out.push(...page.documents);
    if (!page.next) return out;
    page = await context.call("pkm.knowledge", "documents", { cursor: page.next });
  }
}

async function applyChange(event: PkmEvent<any>, context: PluginContext) {
  const { model } = await activeModel(context);
  if (!model) return;
  if (event.kind === "gap" || !current(context, model)) { queueFull(context, event.kind === "gap" ? "gap" : "initial"); return; }
  const change = event.payload ?? {};
  if (typeof change.kind !== "string" || typeof change.path !== "string") return;
  await update(context, "knowledge.changed", async docs => {
    if (change.previousSkillId) docs.delete(change.previousSkillId);
    const { document } = await context.call<any>("pkm.knowledge", "document", { kind: change.kind, path: change.path });
    if (document) docs.set(document.skill_id, document);
    else if (change.skillId) docs.delete(change.skillId);
  }, { kind: "files", count: 1, where: change.path.split("/").slice(0, -1).join("/") || change.kind });
}

/** root.changed: refetch the changed documents and rescan changed folders; outside the content areas nothing happens. */
async function applyRootChange(event: PkmEvent<any>, context: PluginContext) {
  const { model } = await activeModel(context);
  if (!model) return;
  const payload = event.payload ?? {};
  if (event.kind === "gap" || payload.resync || !current(context, model)) { queueFull(context, payload.resync ? "resync" : "initial"); return; }
  const changes = rootChanges(Array.isArray(payload.paths) ? payload.paths : []);
  if (!changes.documents.length && !changes.folders.length) return;
  const cause = causeOf(changes);
  await update(context, `root.changed: ${cause.count} in ${cause.where}`, async docs => {
    for (const folder of changes.folders) {
      for (const [key, d] of docs) if (inFolder(d, folder)) docs.delete(key);
      for (const d of await folderDocuments(context, folder)) docs.set(d.skill_id, d);
    }
    for (const { kind, path: rel } of changes.documents) {
      const { document } = await context.call<any>("pkm.knowledge", "document", { kind, path: rel });
      if (kind === "script") {
        const uri = `pkm://scripts/${rel.split("/").map(encodeURIComponent).join("/")}`;
        for (const [key, d] of docs) if (d.content_type === "script" && d.metadata?.legacy_uri === uri) docs.delete(key);
      } else docs.delete(`${kind}:${rel.replace(/\.md$/i, "")}`);
      if (document) docs.set(document.skill_id, document);
    }
  }, cause);
}

// ---- status in plain language --------------------------------------------------------------------------------
type State = "no-model" | "needs-permission" | "runtime-error" | "building" | "ready" | "error" | "loading" | "preparing"
  // A build stopped with its progress kept: paused by the user, waiting for mains power / an idle computer, cancelled.
  | "paused" | "waiting" | "stopped" | "not-built";

async function status(context: PluginContext) {
  const { cfg, model } = await activeModel(context);
  // The permission the model waits for, as it is now (decided anywhere: here, Activity › Approvals, a VS Code notice);
  // the gate's events normally resume at once, this catches a decision made while this plugin was not running.
  const need = runtimeProblem?.needs === "permission" ? gate.need("python") : null;
  if (need) {
    const r = await gate.request(context, "python", need.request, () => resume(context)).catch(() => null);
    if (r?.granted) resume(context);
    else if (r && runtimeProblem) Object.assign(runtimeProblem, { approval: r.approval ?? runtimeProblem.approval, denied: r.denied || r.blocked, message: ownWords(r.message) });
  }
  const g = current(context, model), m = store(context).manifest();
  const loading = !!(model && embedder && !embedder.value);
  let state: State = !model ? "no-model" : runtimeProblem?.needs === "permission" ? "needs-permission" : building ? "building"
    : g ? (loading ? (starting === "prepare" ? "preparing" : "loading") : "ready") : runtimeProblem ? "runtime-error" : lastError ? "error" : "building";
  const downloaded = installed(context);
  const message = {
    "no-model": "Dense search is off: no model is selected. Keyword search (Exact + BM25) answers every search.",
    "needs-permission": `${clause(runtimeProblem?.message)}. Keyword search answers meanwhile.`,
    "runtime-error": `The model cannot run: ${clause(runtimeProblem?.message)}. Keyword search answers meanwhile.`,
    building: building?.total ? `Building the dense index: ${building.done} of ${building.total} texts embedded.` : "Building the dense index.",
    loading: "The model is loading. Searches use keyword results until it is ready.",
    preparing: "Preparing the model: starting Python and checking its packages.",
    ready: `Ready: ${model?.name}, ${g?.meta.documents ?? 0} documents and ${g?.meta.sections ?? 0} sections indexed.`,
    error: `The last index build failed: ${clause(lastError)}. Keyword search answers meanwhile.`,
  }[state as "ready"];
  // A build that stopped with its progress kept, and what a running one does now (pace, time left, device).
  const kept = model ? checkpoints(context).state() : null;
  const stoppedBuild = kept && !building && kept.identity && model && kept.identity === identityKey(identityOf(model)) && (kept.paused || kept.held || kept.stopped) ? kept : null;
  if (stoppedBuild && ["building", "ready", "loading", "preparing", "error"].includes(state))
    state = stoppedBuild.paused ? "paused" : stoppedBuild.held ? "waiting" : g ? state : "stopped";
  else if (state === "building" && !building && !fullQueued) state = "not-built";
  const progressWords = (done: number, total: number) => `${done.toLocaleString("en")} of ${total.toLocaleString("en")} texts`;
  const said = state === "building" && building?.total ? buildingMessage(building)
    : state === "paused" ? `Paused at ${progressWords(stoppedBuild!.done, stoppedBuild!.total)}: Resume continues from there.${g ? " The previous index answers meanwhile." : " Keyword search answers meanwhile."}`
    : state === "waiting" ? `Waiting ${stoppedBuild!.held === "battery" ? "for mains power" : "until the computer is idle"} to continue (${progressWords(stoppedBuild!.done, stoppedBuild!.total)} done).`
    : state === "stopped" ? `The dense index is not built: the build was cancelled at ${progressWords(stoppedBuild!.done, stoppedBuild!.total)}; Build continues from there. Keyword search answers meanwhile.`
    : state === "not-built" ? "The dense index is not built yet. Keyword search answers meanwhile." : message;
  return {
    backend: BACKEND, level: "dense", label: "Dense (local model)", state, message: said,
    // The router lists the semantic route once there is an index to answer it.
    ready: !!g, routes: g ? ["semantic"] : [], documents: g?.meta.documents ?? 0, sections: g?.meta.sections ?? 0,
    builtAt: g?.meta.builtAt ?? null, corpusRevision: g?.meta.corpusRevision ?? null, generation: g?.meta.id ?? null,
    // The approval a permission need waits for: UIs show Allow / Deny / Details for it (PKM.approvalBanner).
    approval: runtimeProblem?.needs === "permission" ? runtimeProblem.approval ?? null : null,
    building, error: lastError, runtime: { environment: cfg.environment, python: cfg.python, threads: cfg.threads, running: !!embedder?.value,
      versions: embedder?.value?.versions ?? null, problem: runtimeProblem, starting },
    // What the user has to give before dense search answers (the Router's "Needs setup" / "Choose model").
    needs: !model ? "model" : runtimeProblem?.needs ?? null,
    operation: (buildOp ?? startOp)?.snapshot() ?? null,
    downloads: [...jobs.values()].filter(j => j.kind === "download" && j.state === "running").map(j => ({ id: j.id, state: j.state, done: j.done, total: j.total, startedAt: j.startedAt })),
    // Models on this computer, whether used or not ("Downloaded, not in use" while none is selected).
    downloaded: downloaded.map(d => ({ id: d.id, name: d.name, bytes: d.bytes, catalog: d.catalog, verified: d.verified, inUse: d.id === model?.id })),
    model: model ? { id: model.id, name: model.name, dimensions: model.dimensions, digest: model.digest, revision: model.revision, pinned: model.pinned } : null,
    generations: m.generations.map(meta => ({ ...meta, state: meta.id === g?.meta.id ? "active" : !model ? "kept"
      : meta.model.id === model.id && meta.model.digest === model.digest ? "previous" : "other-model" })),
    profile: { engine: "dense-section (research l1_weighted dense route): document head + L2 Markdown sections, max-pool per document, exact cosine search",
      prompts: model?.prompts ?? null, keep: KEEP, l2: { granularity: "markdown_section" } },
    // A stopped build's saved progress (`held`: what it waits for), for Resume and the Router's Retrieval worker.
    paused: stoppedBuild ? { done: stoppedBuild.done, total: stoppedBuild.total, held: stoppedBuild.held, paused: stoppedBuild.paused, stopped: stoppedBuild.stopped,
      since: stoppedBuild.updatedAt } : null,
    checkpoint: { bytes: checkpoints(context).bytes() },
    // How it runs: the device (the running model's, else the configured one), CPU threads, the build conditions.
    speed: { device: embedder?.value?.device ?? building?.device ?? null, configured: cfg.device ?? "cpu", threads: threadsOf(cfg), threadsAuto: !cfg.threadsSet,
      gpuProblem: embedder?.value?.gpuProblem ?? null,
      // The helper's memory (MB, now and at its peak) and why the last one ended.
      helperRssMb: (embedder?.value as PythonEmbedder | null)?.rssMb ?? null, helperPeakRssMb: (embedder?.value as PythonEmbedder | null)?.peakRssMb ?? null,
      helperProblem: lastHelperProblem, retries, onlyOnAc: cfg.onlyOnAc === true, onlyWhenIdle: cfg.onlyWhenIdle === true },
  };
}

/** "Building the dense index: 4,200 of 12,944 texts embedded (4,120 resumed) · 9.8 texts/s · about 15 min left · on CPU, 8 threads." */
function buildingMessage(b: NonNullable<typeof building>): string {
  const parts = [`Building the dense index: ${b.done.toLocaleString("en")} of ${b.total.toLocaleString("en")} texts embedded${b.resumed ? ` (${b.resumed.toLocaleString("en")} resumed)` : ""}`];
  if (b.rate) parts.push(`${b.rate >= 10 ? Math.round(b.rate) : b.rate.toFixed(1)} texts/s`);
  if (Number.isFinite(b.etaMs) && b.done < b.total) parts.push(`about ${minutes(b.etaMs!)} left`);
  const where = deviceWords(b.device);
  if (where) parts.push(where.en);
  return `${parts.join(" · ")}.`;
}
const minutes = (ms: number) => ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`;

// ---- search --------------------------------------------------------------------------------------------------
/** Vectors of short texts somebody compares again and again (titles), for the model in use. In memory only. */
const nearKept: { model: string; vectors: Map<string, Float32Array>; making: Promise<void> | null } = { model: "", vectors: new Map(), making: null };
const NEAR_MOST = 500, NEAR_CHARS = 400, NEAR_AT_ONCE = 32, NEAR_KEPT = 2_000;
/** How near each text is to a question. New texts, when they are many, are embedded after the answer `preparing`: nobody waits for them. */
async function near(params: any, context: PluginContext): Promise<{ ok: boolean; code?: string; model?: string; scores: number[] }> {
  const { cfg, model } = await activeModel(context), query = String(params?.query ?? "").trim().slice(0, 1_000);
  const texts: string[] = (Array.isArray(params?.texts) ? params.texts : []).slice(0, NEAR_MOST).map((t: unknown) => String(t).slice(0, NEAR_CHARS));
  if (!model) return { ok: false, code: "no-model", scores: [] };
  if (!query || !texts.length) return { ok: true, model: model.id, scores: [] };
  const ready = embedderFor(context, model, cfg), e = embedder?.value ?? await Promise.race([ready, new Promise<null>(r => setTimeout(() => r(null), WARM_WAIT_MS))]).catch(() => null);
  if (!e) return { ok: false, code: runtimeProblem ? "runtime-error" : "loading", scores: [] };
  if (nearKept.model !== model.digest) { nearKept.model = model.digest; nearKept.vectors = new Map(); nearKept.making = null; }
  const { vectors } = nearKept, fresh = [...new Set(texts)].filter(t => !vectors.has(t));
  const make = async () => { for (let i = 0; i < fresh.length; i += NEAR_AT_ONCE) { const some = fresh.slice(i, i + NEAR_AT_ONCE); (await e.embed(some, model.prompts.document)).forEach((v, k) => vectors.set(some[k], v)); } while (vectors.size > NEAR_KEPT) vectors.delete(vectors.keys().next().value!); };
  if (fresh.length > NEAR_AT_ONCE) {
    nearKept.making ??= detached(make).catch(error => context.log.warn(`near: ${(error as Error).message}`)).finally(() => { if (nearKept.vectors === vectors) nearKept.making = null; });
    return { ok: false, code: "preparing", scores: [] };
  }
  if (fresh.length) await make();
  const [q] = await e.embed([query], model.prompts.query);
  return { ok: true, model: model.id, scores: texts.map(t => { const v = vectors.get(t); let sum = 0; if (v) for (let i = 0; i < q.length; i++) sum += q[i] * v[i]; return Math.round(sum * 1e4) / 1e4; }) };
}

async function searchDense(params: any, context: PluginContext) {
  const { cfg, model } = await activeModel(context);
  const unavailable = (code: string, error: string) => ({ backend: BACKEND, ok: false, code, error, hits: [] as any[] });
  if (!model) return unavailable("no-model", "No dense model is selected");
  const g = current(context, model);
  if (!g) {
    const kept = checkpoints(context).state();
    if (!building && !kept?.paused && !kept?.stopped && !kept?.held) queueFull(context, "initial");
    return unavailable("building", building ? "The dense index is being built" : "The dense index is not built");
  }
  const ready = embedderFor(context, model, cfg);
  const e = embedder?.value ?? await Promise.race([ready, new Promise<null>(r => setTimeout(() => r(null), WARM_WAIT_MS))]).catch(() => null);
  if (!e) return unavailable(runtimeProblem ? "runtime-error" : "loading", runtimeProblem?.message ?? "The model is loading");
  const query = String(params?.query ?? "");
  const [vector] = await e.embed([query], model.prompts.query);
  const limit = Math.max(1, Math.min(Math.trunc(Number(params?.limit) || 10), 100));
  const kinds = Array.isArray(params?.kinds) && params.kinds.length ? new Set(params.kinds.map(String)) : null;
  const scope = Array.isArray(params?.sourceIds) ? new Set(params.sourceIds.map(String)) : null;
  const ranked = score(g, vector, d => (!kinds || kinds.has(d.content_type) || kinds.has("subscription")) && (!scope || scope.has(d.source_id))).slice(0, limit);
  const max = Math.max(0, Math.min(Math.trunc(Number(params?.snippets ?? 2)), 10));
  const chars = Math.max(40, Math.min(Math.trunc(Number(params?.snippetChars) || 240), 2000));
  return { backend: BACKEND, ok: true, route: "semantic", corpusRevision: g.meta.corpusRevision, generation: g.meta.id, documents: g.meta.documents,
    model: { id: model.id, revision: model.revision, digest: model.digest, dimensions: model.dimensions },
    hits: ranked.map((s, i) => {
      const d = g.documents[s.doc], bodyHash = hash(d.body ?? "");
      const sections = [...s.sections].sort((a, b) => b.score - a.score).slice(0, max).map(x => {
        const u = g.units[x.unit];
        return { id: `passage:${hash(JSON.stringify([d.source_id, d.source_revision, bodyHash, u.start, u.end]))}`, level: "l2-section", scope: u.scope,
          start: u.start, end: u.end, chars: u.end - u.start, score: x.score };
      });
      const snippetOf = (start: number, end: number, scopeText: string, passage?: string) => {
        const text = (d.body ?? "").slice(start, Math.min(end, start + chars));
        return { text, start, end: start + text.length, scope: scopeText, ...(passage ? { passage } : {}) };
      };
      const snippets = max === 0 ? [] : sections.length ? sections.map(p => snippetOf(p.start, p.end, p.scope, p.id))
        : d.body ? [snippetOf(0, d.body.length, "")] : [];
      return {
        skill_id: d.skill_id, source_id: d.source_id, source_revision: d.source_revision, source_uri: d.source_uri, content_type: d.content_type,
        content_hash: d.content_hash, title: d.title, description: d.description, metadata: d.metadata, provenance: d.provenance, read_only: d.read_only,
        score: s.score, engine_rank: i + 1, evidence: { matched_field: s.bestUnit >= 0 && g.units[s.bestUnit].start >= 0 ? "section" : "document", match: "semantic" },
        dense: { cosine: s.score, head: Number.isFinite(s.head) ? s.head : null, section: Number.isFinite(s.section) ? s.section : null },
        passages: sections, snippets,
      };
    }),
  };
}

// ---- model packages (Settings › Retrieval models) ------------------------------------------------------------
async function overview(context: PluginContext) {
  const s = await status(context);
  const list = installed(context);
  const cfg = await config(context);
  let environments: any[] = [];
  try { environments = ((await context.call<any>("pkm.environments", "list", {})).environments ?? []).map((e: any) => ({ id: e.id, name: e.name, python: e.python, path: e.path, managedKind: e.managedKind ?? null, missing: !!e.missing, isDefault: !!e.isDefault })); }
  catch { environments = []; }
  return {
    status: s, config: cfg, environments, gpu: await gpuState(context), storage: { folder: `${context.dataDir}/models`, generations: `${context.dataDir}/generations` },
    catalog: CATALOG.map(c => ({ id: c.id, name: c.name, names: c.names, repository: c.repository, revision: c.revision, licence: c.licence,
      licenceUrl: c.licenceUrl, dimensions: c.dimensions, bytes: catalogBytes(c), languages: c.languages, installed: list.some(m => m.catalog === c.id),
      recommended: c.tier === "recommended", tier: c.tier, tradeoff: c.tradeoff, evidence: c.evidence, why: c.why, unavailable: c.unavailable ?? null })),
    // The model used before a switch, until it is removed or kept (the view offers to remove it, with its size).
    unused: cfg.unused && cfg.unused !== cfg.model ? list.filter(m => m.id === cfg.unused).map(m => ({ id: m.id, name: m.name, bytes: m.bytes }))[0] ?? null : null,
    models: list.map(m => ({ ...m, files: Object.keys(m.files).length, folder: modelDir(context, m.id), active: cfg.model === m.id })),
    jobs: [...jobs.values()],
  };
}

async function useModel(context: PluginContext, id: string | null) {
  if (id !== null) {
    const m = find(context, id);
    if (!m) throw new Error(`model ${id} is not installed`);
    if (m.verified === false) throw new Error(`model ${id} failed its last check; verify or reinstall it first`);
  }
  const before = await config(context);
  // Switching from one model to another: the old one is offered for removal.
  await setConfig(context, { model: id, ...(before.model && id && before.model !== id ? { unused: before.model } : {}) });
  // A build of the old model stops quietly (its saved progress stays for that model until another one builds).
  if (before.model !== id && building) stopBuild(context, "restart");
  if (before.model !== id) { await stopEmbedder(); active = null; runtimeProblem = null; lastError = null; }
  if (id) buildLater(context, "model");
}

const models = {
  list: (_p: any, c: PluginContext) => overview(c),
  /**
   * `{ model, replace?, use? }` → download a catalog model (asks for network access first). One download at a time:
   * `replace` stops another running one; `use` makes it the model of dense search once its files are checked.
   */
  install: async (p: any, c: PluginContext) => {
    const cfg = await config(c);
    const options = { replace: p?.replace === true, onDone: p?.use === true ? (id: string) => useModel(c, id) : undefined };
    const base = String(p?.baseUrl ?? cfg.baseUrl);
    let result;
    if (p?.custom) {
      // A custom model: the file list is read again here (never taken from the view), pinned to the revision.
      const spec = await inspectRemote(c, base, String(p.custom.repository ?? ""), String(p.custom.revision ?? ""));
      result = "state" in spec ? spec : await downloadCustom(c, spec, base, options);
    } else result = await download(c, String(p?.model ?? ""), base, options);
    return { result, overview: await overview(c) };
  },
  /** `{ repository, revision }` → a custom model's files and size (asks for network access first); nothing is downloaded. */
  inspect: async (p: any, c: PluginContext) => {
    const cfg = await config(c);
    const spec = await inspectRemote(c, String(p?.baseUrl ?? cfg.baseUrl), String(p?.repository ?? ""), String(p?.revision ?? ""));
    return { result: "state" in spec ? spec : { ...spec, bytes: Object.values(spec.files).reduce((n, f) => n + f.bytes, 0), measured: false } };
  },
  /** Keep the model used before a switch: no more offer to remove it. */
  keep: async (_p: any, c: PluginContext) => { await setConfig(c, { unused: null }); return overview(c); },
  /** `{ model }` → stop its download. */
  cancel: async (p: any, c: PluginContext) => ({ result: { cancelled: cancelDownload(String(p?.model ?? "")) }, overview: await overview(c) }),
  /** `{ path, id?, name?, prompts? }` → import a local model folder (asks to read it first). */
  import: async (p: any, c: PluginContext) => ({ result: await importFolder(c, p ?? {}), overview: await overview(c) }),
  verify: async (p: any, c: PluginContext) => {
    const m = await verify(c, String(p?.id ?? ""));
    return { result: { id: m.id, verified: m.verified, problems: m.problems ?? [], message: m.verified ? `${m.name}: all ${Object.keys(m.files).length} files match.` : `${m.name} is damaged: ${(m.problems ?? []).join("; ")}` }, overview: await overview(c) };
  },
  remove: async (p: any, c: PluginContext) => {
    const id = String(p?.id ?? "");
    if ((await config(c)).model === id) await useModel(c, null);
    await exclusive(async () => store(c).clear(id));
    const r = await removeModel(c, id);
    if ((await config(c)).unused === id) await setConfig(c, { unused: null });
    return { result: { ...r, message: r.removed ? `Removed; ${mb(r.freedBytes)} freed.` : "Nothing to remove." }, overview: await overview(c) };
  },
  /** `{ id | null }` → use this model for dense search (builds its index in the background), or turn dense search off. */
  use: async (p: any, c: PluginContext) => { await useModel(c, p?.id ?? null); return overview(c); },
  /**
   * `{ environment?, python?, threads? (n | "auto"), device? ("cpu" | "gpu"), onlyOnAc?, onlyWhenIdle?, baseUrl? }` → how
   * models run and where they download from. `device: "gpu"` asks for the GPU (granted on the user's click).
   */
  configure: async (p: any, c: PluginContext) => {
    const change: Partial<Config> = {};
    if (p && "environment" in p) change.environment = p.environment ? String(p.environment) : null;
    if (p && "python" in p) change.python = p.python ? String(p.python) : null;
    if (p?.hashInPython !== undefined) change.hashInPython = p.hashInPython === true;
    if (p?.checkpointMs !== undefined) change.checkpointMs = Math.max(0, Math.min(Math.trunc(Number(p.checkpointMs)) || 0, 600_000));
    if (p?.requestMs !== undefined) change.requestMs = Math.max(500, Math.min(Math.trunc(Number(p.requestMs)) || 120_000, 3_600_000));
    if (p?.helperDelayMs !== undefined) change.helperDelayMs = Math.max(0, Math.min(Math.trunc(Number(p.helperDelayMs)) || 0, 60_000));
    if (p?.threads !== undefined) {
      // `threads: "auto"` (or 0): half the cores, up to 8.
      const auto = p.threads === "auto" || Number(p.threads) === 0;
      change.threadsSet = !auto;
      if (!auto) change.threads = Math.max(1, Math.min(Math.trunc(Number(p.threads)) || 2, 64));
    }
    if (p?.onlyOnAc !== undefined) change.onlyOnAc = p.onlyOnAc === true;
    if (p?.onlyWhenIdle !== undefined) change.onlyWhenIdle = p.onlyWhenIdle === true;
    if (p?.device !== undefined) {
      change.device = p.device === "gpu" ? "gpu" : "cpu";
      // The GPU is the user's own choice: this click lets the model's process use it (kernel grant `device:gpu`).
      if (change.device === "gpu" && !(await gpuState(c)).granted) {
        const r = await askGpu(c);
        if (!r.granted) return { result: { ok: false, code: r.code, message: r.message }, overview: await overview(c) };
      }
    }
    if (p?.baseUrl !== undefined) {
      const url = new URL(String(p.baseUrl || DEFAULT_BASE_URL));
      if (url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("model downloads need an https address");
      change.baseUrl = url.toString().replace(/\/$/, "");
    }
    const before = await config(c);
    await setConfig(c, change);
    const after = await config(c);
    // Only what the build conditions change: the model keeps running.
    const restart = ["environment", "python", "hashInPython", "threads", "threadsSet", "device", "requestMs", "helperDelayMs"].some(k => k in change && (before as any)[k] !== (after as any)[k]);
    holdCache.at = 0;
    if (!restart && !("baseUrl" in change)) {
      const st = checkpoints(c).state();
      if (st?.held && !(await holdReason(c, after, embedder?.value?.device ?? null, true))) resumeBuild(c);
      return overview(c);
    }
    // A build running on the old settings stops (its progress is saved) and continues on the new ones.
    const wasBuilding = !!building;
    if (wasBuilding) stopBuild(c, "restart");
    await stopEmbedder();
    runtimeProblem = null;
    const { model } = await activeModel(c);
    if (model && (wasBuilding || !current(c, model))) buildLater(c, wasBuilding ? "resume" : "model");
    return overview(c);
  },
  /**
   * `{ action }` → the index build: `pause` (stops, keeps what it embedded, Resume continues), `resume`, `cancel` (stops;
   * the next build continues from the saved progress), `discard` (deletes the saved progress), `start` (build now).
   */
  build: async (p: any, c: PluginContext) => {
    const action = String(p?.action ?? "");
    if (action === "pause" || action === "cancel") stopBuild(c, action);
    else if (action === "resume" || action === "start") resumeBuild(c, action === "start" ? "manual" : "resume");
    else if (action === "discard") {
      stopBuild(c, "cancel");
      await exclusive(async () => { const cp = checkpoints(c); cp.clear(); const st = cp.state(); cp.setState(st?.pending ? { identity: null, total: 0, done: 0, paused: false, stopped: false, held: null } : null); });
    } else throw new Error("action is pause, resume, cancel, discard or start");
    return overview(c);
  },
  /** The plan before a build: texts to embed and the time on the CPU and on the GPU (measured on this computer when it can). */
  estimate: async (_p: any, c: PluginContext) => ({ estimate: await estimate(c, true) }),
  /** Start the model now and embed a probe (load errors, dimensions, finite non-zero vectors), as research `model_validation`. */
  check: async (_p: any, c: PluginContext) => {
    const { cfg, model } = await activeModel(c);
    if (!model) return { ok: false, message: "No model is selected." };
    runtimeProblem = null;
    try {
      const e = await embedderFor(c, model, cfg);
      const [q, d] = [...await e.embed(["multilingual retrieval validation"], model.prompts.query), ...await e.embed(["local model validation document"], model.prompts.document)];
      const bad = [q, d].some(v => v.length !== model.dimensions || !v.every(Number.isFinite) || v.every(x => x === 0));
      return { ok: !bad, message: bad ? "The model returned invalid vectors." : `The model works (${model.dimensions} dimensions).`, versions: e.versions };
    } catch (error) { return { ok: false, message: (error as Error).message, problem: runtimeProblem }; }
  },
};

const sizeOf = (dir: string): number => {
  let total = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) total += e.isDirectory() ? sizeOf(path.join(dir, e.name)) : e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0; } catch { /* none */ }
  return total;
};

/** At uninstall (the shell asks): the model packages and the index, with their sizes; deleted only when ticked. */
const cleanup = {
  plan: async (_p: unknown, c: PluginContext) => ({ items: [
    { id: "models", bytes: sizeOf(path.join(c.dataDir, "models")), count: installed(c).length, title: { en: "the model packages", "zh-hans": "模型包" } },
    { id: "indexes", bytes: sizeOf(path.join(c.dataDir, "generations")), title: { en: "the dense index", "zh-hans": "向量索引" } },
  ] }),
  purge: async (p: any, c: PluginContext) => {
    const items: string[] = Array.isArray(p?.items) ? p.items : [];
    const freed: Record<string, number> = {};
    if (items.length) { await useModel(c, null); await stopEmbedder(); }
    for (const [id, folder] of [["models", "models"], ["indexes", "generations"]] as const) {
      if (!items.includes(id)) continue;
      freed[id] = sizeOf(path.join(c.dataDir, folder));
      fs.rmSync(path.join(c.dataDir, folder), { recursive: true, force: true });
      await c.call("pkm.gc", "release", { path: folder }).catch(() => undefined);
    }
    return { freed };
  },
};

export default definePlugin({
  async activate(context) {
    onJob(job => followJob(context, job));
    await context.timers.set("resync", { everyMs: RESYNC_MS });
    stopping = false; fullQueued = false; changeSeq = appliedSeq = 0; rates = null; holdCache = { at: 0, value: null }; retries = 0; lastHelperProblem = null;
    const { cfg, model } = await activeModel(context);
    if (!model) return;
    // A build stopped by a restart (a PKM update restarts plugins, a reboot) continues from its checkpoint; one the
    // user paused or cancelled waits; one waiting for mains power / an idle computer keeps waiting.
    const st = checkpoints(context).state();
    pendingOnDisk = !!st?.pending;
    const free = !st?.paused && !st?.stopped;
    if (st?.held && free) watchHold(context);
    // Warm the model and build a first generation in the background; searches fall back to keyword search meanwhile.
    if (!current(context, model)) { if (free && !st?.held) buildLater(context, st?.identity ? "resume" : "initial"); }
    else {
      void embedderFor(context, model, cfg).catch(() => undefined);
      if (free && !st?.held && (st?.pending || (st?.identity && st.total > st.done))) buildLater(context, "resync");
    }
  },
  async deactivate() {
    // Stop a running build at the next request; what it embedded is saved and it continues at the next start.
    stopping = true;
    stopBuild(null, "stopping");
    await Promise.race([queue, new Promise(r => setTimeout(r, 3_000))]);
    active = null; await stopEmbedder(); if (idleTimer) clearInterval(idleTimer); idleTimer = null;
    // The request the model was answering fails now: the build saves what it has before the process ends.
    await Promise.race([queue, new Promise(r => setTimeout(r, 2_000))]);
    if (holdTimer) clearInterval(holdTimer); holdTimer = null;
    if (retryTimer) clearTimeout(retryTimer); retryTimer = null;
  },
  events: {
    ...gate.events,
    // Queued, never awaited: an index build outlives any delivery deadline (a delivery that waits for it times out,
    // is retried and starts the build again from the beginning — PKM 5.1.22).
    "knowledge.changed": async (event, context) => onChange(context, () => applyChange(event, context)),
    "root.changed": async (event, context) => onChange(context, () => applyRootChange(event, context)),
  },
  timers: {
    resync: async (_timer, context) => queueFull(context, "resync"),
  },
  capabilities: {
    "pkm.retrieval.backend": {
      /** `{ query, limit?, kinds?, route?, snippets?, sourceIds? }` → documents by cosine similarity, with their best L2 sections. */
      search: async (params, context) => {
        const route = params?.route ?? "semantic";
        if (route !== "semantic") return { backend: BACKEND, ok: false, code: "route-unavailable", error: `Dense retrieval serves semantic search, not ${route}.`, hits: [] };
        return searchDense(params, context);
      },
      /** Online-learning hook: the dense candidate list with its features (no snippets). */
      candidates: async (params, context) => {
        const r: any = await searchDense({ ...params, snippets: 0 }, context);
        if (!r.ok) return { schema: "pkm.retrieval-dense.candidates/v1", ok: false, code: r.code, error: r.error, candidates: [] };
        return { schema: "pkm.retrieval-dense.candidates/v1", ok: true, generation: r.generation, model: r.model,
          candidates: r.hits.map((h: any) => ({ skill_id: h.skill_id, source_id: h.source_id, content_type: h.content_type, rank: h.engine_rank,
            score: h.score, head_score: h.dense.head, section_score: h.dense.section, best_section: h.passages[0]?.scope ?? null })) };
      },
      /**
       * `{ kinds, least?, limit? }` → `{ ok, generation, pairs: [{ a, b, score }] }`: sections of different documents that mean about
       * the same (`a`, `b`: `skill_id`, `line` in the body, `scope`), from the index as it is. Loads no model and embeds nothing.
       */
      alike: async (params, context) => {
        const { model } = await activeModel(context), g = model && current(context, model);
        if (!g) return { ok: false, code: model ? "building" : "no-model", pairs: [] };
        const kinds = (Array.isArray(params?.kinds) ? params.kinds : []).map(String);
        const least = Math.max(0.5, Math.min(Number(params?.least) || 0.7, 1)), limit = Math.max(1, Math.min(Math.trunc(Number(params?.limit) || 200), 1000));
        return { ok: true, generation: g.meta.id, pairs: await alike(g, { kinds, least, limit }) };
      },
      /**
       * `{ query, texts }` → `{ ok, scores }`: how near each short text (a title, at most 500) is to the question. Needs a model, no
       * index. `ok: false` with `code` (no-model, loading, preparing, runtime-error) at once instead of waiting: do without it this time.
       */
      near: (params, context) => near(params, context),
      status: async (_params, context) => status(context),
      // In the background (never inside this call's deadline); the caller may wait for it or give up.
      rebuild: async (_params, context) => {
        checkpoints(context).setState({ paused: false, stopped: false, held: null });
        await detached(() => exclusive(() => build(context, "manual"))).catch(error => { if (!(error instanceof BuildStopped)) throw error; });
        return status(context);
      },
      activate: (params, context) => exclusive(async () => {
        const { model } = await activeModel(context);
        const id = Math.trunc(Number(params?.generation));
        const g = store(context).load(id);
        if (!g) throw new Error(`generation ${params?.generation} is not kept`);
        if (!model || g.meta.model.id !== model.id || g.meta.model.digest !== model.digest) throw new Error(`generation ${id} was built with another model`);
        store(context).writeManifest({ ...store(context).manifest(), active: id });
        active = g;
        return status(context);
      }),
    },
    "pkm.retrieval.models": models,
    "pkm.setup": denseSetup({ config, setConfig: (c, change) => setConfig(c, change as Partial<Config>), python, useModel, pythonRequest, permissionNeed: () => gate.need("python"),
      rebuild: c => { checkpoints(c).setState({ paused: false, stopped: false, held: null }); return detached(() => exclusive(() => build(c, "setup"))); },
      pause: c => stopBuild(c, "pause"), status, building: () => building, estimate: c => estimate(c, true), gpu: gpuState, askGpu }),
    "pkm.cleanup": cleanup,
  },
});
