import { ApprovalRequiredError, type ApprovalRef, definePlugin, isApprovalRequired, type Operation, type PermissionRequest, permissionGate, type PkmEvent, type PluginContext,
  startOperation } from "@pkm/sdk";
import { CATALOG, catalogBytes } from "./catalog.js";
import { detached, type Embedder, HashEmbedder, PythonEmbedder } from "./embedder.js";
import { type Document, type Generation, KEEP, type ModelRef, score, Store } from "./generations.js";
import { cancelDownload, download, downloadCustom, find, inspectRemote, type Installed, importFolder, installed, type Job, jobs, mb, modelDir, onJob, removeModel, verify } from "./models.js";
import { causeOf, type FolderTarget, inFolder, rootChanges } from "./root-changes.js";
import { hash } from "./sections.js";
import { denseSetup } from "./setup.js";
import fs from "node:fs";
import path from "node:path";

export { documentFor, rootChanges } from "./root-changes.js";

const BACKEND = "dense";
const KINDS = ["skill", "note", "research", "script"];
const RESYNC_MS = 6 * 60 * 60_000;
const IDLE_MS = 15 * 60_000;
/** How long a search waits for a model that is still loading before it answers "warming up" (the router falls back). */
const WARM_WAIT_MS = 1_500;
const DEFAULT_BASE_URL = "https://huggingface.co";

interface Config { model: string | null; environment: string | null; python: string | null; threads: number; baseUrl: string;
  /** The model used before the last switch, offered for removal until removed or kept. */
  unused?: string | null;
  /** Diagnostics and tests: run the pkm-hash test model in the Python helper too (it runs in process otherwise). */
  hashInPython: boolean }
const DEFAULT_CONFIG: Config = { model: null, environment: null, python: null, threads: 2, baseUrl: DEFAULT_BASE_URL, hashInPython: false };

let active: Generation | null = null;
/** What changed, for an update (Status › Who is busy, the Router's "Updating index (12 changed)"). */
type Cause = { kind: "files" | "folder"; count: number; where: string };
let building: { since: number; reason: string; done: number; total: number; cause?: Cause } | null = null;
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
    phase, since, ...(s.total ? { done: s.done ?? 0, total: s.total } : {}), ...(s.kind === "download" && s.subject ? { where: s.subject } : {}) });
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
    try { e = await PythonEmbedder.start(context, { python: py.python, modelDir: modelDir(context, m.id), format: m.format, threads: cfg.threads }); }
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
  const key = `${m.id}:${m.digest}:${cfg.environment ?? cfg.python ?? ""}:${cfg.threads}:${cfg.hashInPython}`;
  if (embedder?.key !== key) {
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

async function track<T>(context: PluginContext, reason: string, work: () => Promise<T>, cause?: Cause): Promise<T> {
  building = { since: Date.now(), reason, done: 0, total: 0, ...(cause ? { cause } : {}) };
  const update = !!cause || reason === "knowledge.changed" || reason === "root.changed";
  buildOp = startOperation(context, { topic: OPERATION_TOPIC, kind: update ? "update" : "build", phases: BUILD_PHASES, ...(cause?.where ? { subject: cause.where } : {}) });
  buildOp.phase("read");
  reportActivity(context, true);
  try { const r = await work(); lastError = null; buildOp.succeed(); return r; }
  catch (error) {
    if (isApprovalRequired(error)) { lastError = null; waitingBuild = reason; } else lastError = (error as Error).message;
    buildOp.fail(error);
    throw error;
  }
  finally { building = null; buildOp = null; reportActivity(context, true); }
}

async function corpus(context: PluginContext): Promise<{ documents: Document[]; corpusRevision: string | null }> {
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
  return track(context, reason, async () => {
    const started = Date.now();
    const base = current(context, model);
    if (!documents) ({ documents, corpusRevision } = await corpus(context));
    const e = await embedderFor(context, model, cfg);
    buildOp?.phase("embed", { done: 0 });
    reportActivity(context, true);
    const g = await store(context).publish(documents, base, modelRef(model), texts => e.embed(texts, model.prompts.document),
      { corpusRevision, reason, started }, (done, total) => {
        if (building) Object.assign(building, { done, total });
        buildOp?.progress(done, total);
        reportActivity(context);
      });
    await context.call("pkm.gc", "register", { path: "generations", kind: "cache", pinned: true, group: "dense-index" }).catch(() => undefined);
    active = g;
    return g;
  });
}

/** Rebuild in the background (never inside a caller's deadline). */
const buildLater = (context: PluginContext, reason: string) =>
  detached(() => void exclusive(() => build(context, reason)).catch(error => context.log.warn(`dense build failed: ${(error as Error).message}`)));

async function update(context: PluginContext, reason: string, change: (docs: Map<string, Document>) => Promise<void>, cause?: Cause) {
  const { model } = await activeModel(context);
  if (!model) return;
  const base = current(context, model);
  if (!base) { await build(context, "initial"); return; }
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
  if (event.kind === "gap" || !current(context, model)) { await build(context, event.kind === "gap" ? "gap" : "initial"); return; }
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
  if (event.kind === "gap" || payload.resync || !current(context, model)) { await build(context, payload.resync ? "resync" : "initial"); return; }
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
type State = "no-model" | "needs-permission" | "runtime-error" | "building" | "ready" | "error" | "loading" | "preparing";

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
  const state: State = !model ? "no-model" : runtimeProblem?.needs === "permission" ? "needs-permission" : building ? "building"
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
  }[state];
  return {
    backend: BACKEND, level: "dense", label: "Dense (local model)", state, message,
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
  };
}

// ---- search --------------------------------------------------------------------------------------------------
async function searchDense(params: any, context: PluginContext) {
  const { cfg, model } = await activeModel(context);
  const unavailable = (code: string, error: string) => ({ backend: BACKEND, ok: false, code, error, hits: [] as any[] });
  if (!model) return unavailable("no-model", "No dense model is selected");
  const g = current(context, model);
  if (!g) { if (!building) buildLater(context, "initial"); return unavailable("building", "The dense index is being built"); }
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
    status: s, config: cfg, environments, storage: { folder: `${context.dataDir}/models`, generations: `${context.dataDir}/generations` },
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
  /** `{ environment?, python?, threads?, baseUrl? }` → how models run and where they download from. */
  configure: async (p: any, c: PluginContext) => {
    const change: Partial<Config> = {};
    if (p && "environment" in p) change.environment = p.environment ? String(p.environment) : null;
    if (p && "python" in p) change.python = p.python ? String(p.python) : null;
    if (p?.hashInPython !== undefined) change.hashInPython = p.hashInPython === true;
    if (p?.threads !== undefined) change.threads = Math.max(1, Math.min(Math.trunc(Number(p.threads)) || 2, 32));
    if (p?.baseUrl !== undefined) {
      const url = new URL(String(p.baseUrl || DEFAULT_BASE_URL));
      if (url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("model downloads need an https address");
      change.baseUrl = url.toString().replace(/\/$/, "");
    }
    await setConfig(c, change);
    await stopEmbedder();
    runtimeProblem = null;
    const { model } = await activeModel(c);
    if (model && !current(c, model)) buildLater(c, "model");
    return overview(c);
  },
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
    const { cfg, model } = await activeModel(context);
    if (!model) return;
    // Warm the model and build a first generation in the background; searches fall back to keyword search meanwhile.
    if (!current(context, model)) buildLater(context, "initial");
    else void embedderFor(context, model, cfg).catch(() => undefined);
  },
  async deactivate() { active = null; await stopEmbedder(); if (idleTimer) clearInterval(idleTimer); idleTimer = null; },
  events: {
    ...gate.events,
    "knowledge.changed": (event, context) => exclusive(() => applyChange(event, context)).then(() => undefined),
    "root.changed": (event, context) => exclusive(() => applyRootChange(event, context)).then(() => undefined),
  },
  timers: {
    resync: (_timer, context) => exclusive(() => build(context, "resync")).then(() => undefined),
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
      status: async (_params, context) => status(context),
      rebuild: (_params, context) => exclusive(() => build(context, "manual")).then(() => status(context)),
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
      rebuild: c => exclusive(() => build(c, "setup")), status, building: () => building }),
    "pkm.cleanup": cleanup,
  },
});
