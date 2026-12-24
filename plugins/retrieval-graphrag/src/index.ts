/**
 * pkm.retrieval-graphrag — Microsoft GraphRAG (upstream `graphrag`, MIT) as an optional `pkm.retrieval.backend`.
 *
 * Experimental and off by default: installing it adds a Router method card; it does nothing until the user picks a
 * model in its setup, and once its graph is built it runs in SHADOW (the Router does not use it for answers) unless the
 * user turns it on (`serving: "on"`: it then also serves the semantic route, fused like a dense backend). Its own tool
 * `graphrag_search` (local / global / DRIFT / basic) and the Graph view use it in any case.
 *
 * Upstream does the work (python/pkm_graphrag.py runs `graphrag.api.build_index` and the upstream query engines);
 * this file maps PKM documents in and PKM ids out, keeps generations, and turns upstream's progress into the
 * Retrieval worker's lifecycle (lifecycle.ts).
 */
import { definePlugin, type Operation, type PermissionRequest, permissionGate, type PkmEvent, type PluginContext, requestPermission, startOperation } from "@pkm/sdk";
import { BuildProcess, type BuildEvent, detached, provision, Server } from "./adapter.js";
import { type BuildProgress, type Counts, Pace, type Phase, PHASES, plan, PRIOR_SECONDS_PER_CHUNK, progressWords, readyWords, unitOf } from "./lifecycle.js";
import { graphSetup, TOKENIZER_HOST } from "./setup.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export { Pace, plan, progressWords, readyWords, unitOf } from "./lifecycle.js";

export const UPSTREAM = { name: "Microsoft GraphRAG", package: "graphrag", version: "3.3.0", url: "https://github.com/microsoft/graphrag",
  licence: "MIT", pypi: "https://pypi.org/project/graphrag/3.3.0/" };
const BACKEND = "graphrag";
const OPERATION_TOPIC = "retrieval.backend.operation";
const KEEP_GENERATIONS = 2;
const WARM_WAIT_MS = 1_500;
const SAVE_EVERY_MS = 15_000;

export interface Endpoint { baseUrl: string; model: string }
export interface Config {
  environment: string | null; python: string | null;
  /** The chat model upstream extracts entities and writes reports with; null: no model chosen (the worker is Off). */
  llm: Endpoint | null;
  embedding: Endpoint | null;
  /** Upstream indexing method: `standard` (LLM extraction) or `fast` (NLP noun phrases, English only; LLM reports). */
  method: "standard" | "fast";
  kinds: string[];
  /** shadow: ready but the Router does not use it for answers; on: it also answers the semantic route. */
  serving: "shadow" | "on";
  concurrency: number; maxTokens: number;
  /**
   * Changes wait this long, then one update build covers them all. Extraction is paid only for changed chunks, but
   * Leiden re-partitions the graph, so most community reports are written again: an update costs close to the report
   * half of a full build (measured: 3 changed notes of 350 → most of 1,350 reports again). Hence hours, not minutes.
   */
  updateDelayMs: number;
  /** Tests: the deterministic stand-in of python/pkm_graphrag.py instead of upstream. */
  fake?: boolean;
}
export const DEFAULT_CONFIG: Config = { environment: null, python: null, llm: null, embedding: null, method: "standard",
  kinds: ["note", "research", "skill"], serving: "shadow", concurrency: 16, maxTokens: 3000, updateDelayMs: 6 * 60 * 60_000 };

interface BuildState { generation: number; reason: string; since: number; paused?: boolean; stopped?: boolean; done: number; total: number;
  phase: Phase; chunks: number | null; error?: string | null; cause?: { count: number; where: string } | null }
interface Current { generation: number; builtAt: number; seconds: number; counts: Counts; documents: number; chars: number; reason: string;
  versions: Record<string, string>; llmModel: string | null; embeddingModel: string | null; llmCalls?: number; cachedCalls?: number }
interface DocMeta { skill_id: string; source_id: string; source_revision: string; source_uri: string; content_type: string; content_hash?: string;
  title: string; description: string; read_only?: boolean }

// ---- state ----------------------------------------------------------------------------------------------------
let building: BuildProgress | null = null;
let buildProc: BuildProcess | null = null;
let buildOp: Operation | null = null;
let lastError: string | null = null;
let runtimeProblem: { message: string; needs?: "environment" | "packages" | "permission"; approval?: any } | null = null;
let waitingBuild: string | null = null;
let server: { key: string; ready: Promise<Server>; value: Server | null } | null = null;
let metaCache: { generation: number; docs: Map<string, DocMeta> } | null = null;
let stopping = false;
/** A stop asked for while the build was still starting (no process yet): applied as soon as it exists. */
let stopWanted = false;
const pace = new Pace();
const gate = permissionGate();
let queue: Promise<unknown> = Promise.resolve();
const exclusive = <T>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; };

const work = (context: PluginContext) => path.join(context.dataDir, "graph");
const genDir = (context: PluginContext, g: number) => path.join(work(context), `gen-${String(g).padStart(6, "0")}`);

async function get<T>(context: PluginContext, key: string): Promise<T | null> { return (await context.store.get<T>(key)).value ?? null; }
async function put(context: PluginContext, key: string, value: unknown) { await context.store.commit({ changes: [{ key, value }] }); }

export async function config(context: PluginContext): Promise<Config> { return { ...DEFAULT_CONFIG, ...(await get<Partial<Config>>(context, "config") ?? {}) }; }
export async function setConfig(context: PluginContext, change: Partial<Config>): Promise<Config> {
  const next = { ...(await config(context)), ...change };
  await put(context, "config", next);
  return next;
}

// ---- permissions (PKM's global approvals) ---------------------------------------------------------------------
const tilde = (folder: string) => { const home = process.env.HOME; return home && (folder === home || folder.startsWith(`${home}/`)) ? `~${folder.slice(home.length)}` : folder; };
export const pythonRequest = (folder: string): PermissionRequest => ({ filesystem: [{ path: folder, access: "ro" }],
  reason: `Run Microsoft GraphRAG with the Python in ${tilde(folder)}`, want: { en: `use the Python in ${tilde(folder)}`, "zh-hans": `使用 ${tilde(folder)} 里的 Python` } });
/** host:port of the model server(s): the only network the build and the searches reach. */
export function endpointHosts(cfg: Pick<Config, "llm" | "embedding">): string[] {
  const out = new Set<string>();
  for (const e of [cfg.llm, cfg.embedding]) {
    if (!e) continue;
    try { const u = new URL(e.baseUrl); out.add(`${u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`); } catch { /* checked at configure */ }
  }
  return [...out].sort();
}
export const networkRequest = (hosts: string[]): PermissionRequest => ({ network: hosts,
  reason: `Reach the model server GraphRAG uses (${hosts.join(", ")}); your notes go to it to build the graph`,
  want: { en: `reach the model server at ${hosts.join(", ")}`, "zh-hans": `访问 ${hosts.join("、")} 上的模型服务` } });
const tokenizerRequest: PermissionRequest = { network: [TOKENIZER_HOST], reason: "Download the tokenizer table Microsoft GraphRAG splits notes with (tiktoken o200k_base, about 3.6 MB, once)",
  want: { en: `download the tokenizer table from ${TOKENIZER_HOST}`, "zh-hans": `从 ${TOKENIZER_HOST} 下载分词表` } };
const ownWords = (m: string) => m.replace(/^It /, "GraphRAG ").replace(/^You did not allow it /, "You did not allow GraphRAG ");

function resume(context: PluginContext) {
  runtimeProblem = null;
  const reason = waitingBuild;
  waitingBuild = null;
  if (reason) queueBuild(context, reason);
}

/** The Python with upstream graphrag: the chosen environment, else the one PKM created for it. */
export async function python(context: PluginContext, cfg: Config): Promise<{ python: string; folder: string | null }> {
  if (cfg.python && !cfg.environment)
    return { python: cfg.python, folder: cfg.python.startsWith("/") && /\/bin\/[^/]+$/.test(cfg.python) ? cfg.python.replace(/\/bin\/[^/]+$/, "") : null };
  let list: any[] = [];
  try { list = (await context.call<any>("pkm.environments", "list", {})).environments ?? []; }
  catch { throw new Error("No Python environment is available: install the Python Environments plugin or choose a Python program"); }
  const env = cfg.environment ? list.find(e => e.id === cfg.environment) : list.find(e => e.name === "pkm-graphrag" && !e.missing);
  if (!env) throw new Error(cfg.environment ? `The Python environment ${cfg.environment} is not registered any more` : "Choose the Python environment that has graphrag 3.3.0");
  return { python: env.python, folder: env.path || null };
}

/** Everything the helper needs before it may run: the Python folder and the model server, through the approvals. */
const outsideUsr = (folder: string | null): folder is string => !!folder && folder !== "/usr" && !folder.startsWith("/usr/");
/**
 * The interpreter a venv links to (pyvenv.cfg `home`, e.g. a conda or pyenv Python): the sandboxed child must see that
 * folder too, or `python` does not even start. Read with `readlink -m` in a child once the venv folder is granted.
 */
async function baseFolder(context: PluginContext, python: string): Promise<string | null> {
  try {
    const r = await context.call<any>("pkm.process", "run", { argv: ["readlink", "-m", python], limits: { timeoutMs: 10_000 } }, { deadlineMs: 15_000 });
    const target = String(r.stdout ?? "").trim();
    return r.exitCode === 0 && target.startsWith("/") ? path.dirname(path.dirname(target)) : null;
  } catch { return null; }
}
async function permitted(context: PluginContext, cfg: Config, py: { python: string; folder: string | null }): Promise<boolean> {
  if (outsideUsr(py.folder)) {
    const r = await gate.request(context, "python", pythonRequest(py.folder), () => resume(context));
    if (!r.granted) { runtimeProblem = { message: ownWords(r.message), needs: "permission", approval: r.approval }; return false; }
    const base = await baseFolder(context, py.python);
    if (outsideUsr(base) && base !== py.folder && !base.startsWith(`${py.folder}/`)) {
      const b = await gate.request(context, "python-base", pythonRequest(base), () => resume(context));
      if (!b.granted) { runtimeProblem = { message: ownWords(b.message), needs: "permission", approval: b.approval }; return false; }
    }
  }
  const hosts = endpointHosts(cfg);
  if (hosts.length && !cfg.fake) {
    const r = await gate.request(context, "network", networkRequest(hosts), () => resume(context));
    if (!r.granted) { runtimeProblem = { message: ownWords(r.message), needs: "permission", approval: r.approval }; return false; }
  }
  return true;
}

const adapterConfig = (cfg: Config) => ({ llm: cfg.llm, embedding: cfg.embedding, concurrency: cfg.concurrency, maxTokens: cfg.maxTokens });

// ---- corpus ---------------------------------------------------------------------------------------------------
async function corpus(context: PluginContext, kinds: string[]) {
  const docs: any[] = [];
  let page: any = await context.call("pkm.knowledge", "documents", { kinds });
  const corpusRevision = page.corpusRevision ?? null;
  for (;;) {
    docs.push(...page.documents);
    if (!page.next) break;
    page = await context.call("pkm.knowledge", "documents", { cursor: page.next });
  }
  // Hidden documents never enter the graph: community reports summarize what they read, so filtering later is too late.
  return { documents: docs.filter(d => (d.visibility ?? "available") === "available" && String(d.body ?? "").trim()), corpusRevision };
}
const revisionOf = (d: any) => createHash("sha256").update(`${d.title}\n${d.body}`).digest("hex").slice(0, 8);

/** The generation's input (upstream JSONL) and the PKM metadata its results map back to. */
function writeInput(dir: string, documents: any[]) {
  fs.mkdirSync(path.join(dir, "input"), { recursive: true });
  const lines: string[] = [], meta: DocMeta[] = [];
  let chars = 0;
  for (const d of documents) {
    const id = `${d.skill_id}@${revisionOf(d)}`;
    const text = `# ${d.title}\n\n${d.body}`;
    chars += text.length;
    lines.push(JSON.stringify({ id, title: id, text }));
    meta.push({ skill_id: d.skill_id, source_id: d.source_id, source_revision: d.source_revision, source_uri: d.source_uri, content_type: d.content_type,
      content_hash: d.content_hash, title: d.title, description: d.description ?? "", read_only: d.read_only });
  }
  fs.writeFileSync(path.join(dir, "input", "docs.jsonl.tmp"), lines.join("\n") + "\n");
  fs.renameSync(path.join(dir, "input", "docs.jsonl.tmp"), path.join(dir, "input", "docs.jsonl"));
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta));
  return { chars, documents: documents.length };
}

function metaOf(context: PluginContext, generation: number): Map<string, DocMeta> {
  if (metaCache?.generation === generation) return metaCache.docs;
  let list: DocMeta[] = [];
  try { list = JSON.parse(fs.readFileSync(path.join(genDir(context, generation), "meta.json"), "utf8")); } catch { list = []; }
  metaCache = { generation, docs: new Map(list.map(d => [d.skill_id, d])) };
  return metaCache.docs;
}

// ---- builds (checkpoint / resume through upstream's LLM cache) -------------------------------------------------
function queueBuild(context: PluginContext, reason: string, cause?: BuildState["cause"]) {
  if (stopping) return;
  detached(() => void exclusive(() => build(context, reason, cause)).catch(error => { if (!stopping) context.log.warn(`graphrag build failed: ${(error as Error).message}`); }));
}

async function saveBuild(context: PluginContext, b: BuildState | null) { await put(context, "build", b); }

async function build(context: PluginContext, reason: string, cause?: BuildState["cause"]): Promise<void> {
  const cfg = await config(context);
  if (!cfg.llm || !cfg.embedding) return;
  const saved = await get<BuildState>(context, "build");
  if (saved?.paused && reason !== "resume" && reason !== "manual" && reason !== "setup") return;
  let py: { python: string; folder: string | null };
  try { py = await python(context, cfg); }
  catch (error) { runtimeProblem = { message: (error as Error).message, needs: "environment" }; return; }
  if (!await permitted(context, cfg, py)) { waitingBuild = reason; return; }
  runtimeProblem = null;
  const current = await get<Current>(context, "current");
  // A stopped or interrupted build continues in its own generation: the same input, upstream's cache has its answers.
  const generation = saved && !saved.error ? saved.generation : (current?.generation ?? 0) + 1;
  const dir = genDir(context, generation);
  const { documents } = await corpus(context, cfg.kinds);
  const input = writeInput(dir, documents);
  const pending = await get<{ count: number; where: string }>(context, "pending");
  const state: BuildState = { generation, reason, since: Date.now(), done: 0, total: 0, phase: "read", chunks: null, error: null,
    cause: cause ?? pending ?? saved?.cause ?? null };
  await saveBuild(context, state);
  await put(context, "pending", null);
  building = { generation, reason, since: state.since, phase: "read", done: 0, total: 0, unit: null, chunks: null, etaMs: null, rate: null, cause: state.cause };
  pace.reset();
  lastError = null;
  buildOp = startOperation(context, { topic: OPERATION_TOPIC, kind: reason === "update" ? "update" : "build", phases: [...PHASES], cancellable: true });
  buildOp.phase("read");
  let lastSave = Date.now(), stats: any = null;
  const onEvent = (e: BuildEvent) => {
    if (!building) return;
    if (e.event === "workflow" && PHASES.includes(e.phase)) {
      if (e.phase !== building.phase) { building.phase = e.phase; building.done = 0; building.total = 0; pace.reset(); buildOp?.phase(e.phase); }
    } else if (e.event === "progress" && PHASES.includes(e.phase)) {
      if (e.phase !== building.phase) { building.phase = e.phase; pace.reset(); buildOp?.phase(e.phase); }
      const done = Number(e.done) || 0, total = Number(e.total) || 0;
      if (building.phase === "extract" && building.chunks === null) building.chunks = total;
      const unit = unitOf(building.phase, total, building.chunks);
      if (unit !== building.unit) pace.reset();
      Object.assign(building, { done, total, unit });
      building.rate = pace.observe(done, Date.now());
      building.etaMs = pace.eta(total - done);
      buildOp?.progress(done, total, progressWords(building).en);
      if (Date.now() - lastSave > SAVE_EVERY_MS) {
        lastSave = Date.now();
        void saveBuild(context, { ...state, phase: building.phase, done, total, chunks: building.chunks });
      }
    }
  };
  try {
    buildProc = await BuildProcess.start(context, { python: py.python, work: work(context), config: adapterConfig(cfg), fake: cfg.fake, egress: !cfg.fake && endpointHosts(cfg).length > 0,
      generation, method: cfg.method }, onEvent);
    if (stopWanted || stopping) await buildProc.kill();
    await buildProc.done;
    stats = buildProc.stats;
    if (buildProc.killed) {
      const kept = await get<BuildState>(context, "build");
      buildOp.cancel();
      return void (kept && await saveBuild(context, { ...kept, phase: building.phase, done: building.done, total: building.total, chunks: building.chunks }));
    }
    if (!stats) throw new Error(buildProc.error ?? "the build stopped");
  } catch (error) {
    lastError = (error as Error).message;
    buildOp?.fail(error);
    await saveBuild(context, { ...state, phase: building?.phase ?? "read", done: building?.done ?? 0, total: building?.total ?? 0, error: lastError });
    return;
  } finally {
    buildProc = null;
    building = null;
    stopWanted = false;
  }
  const next: Current = { generation, builtAt: Date.now(), seconds: Number(stats.seconds) || (Date.now() - state.since) / 1000,
    counts: stats, documents: input.documents, chars: input.chars, reason, versions: {}, llmModel: cfg.llm.model, embeddingModel: cfg.embedding.model,
    llmCalls: stats.llmCalls, cachedCalls: stats.cachedCalls };
  await context.store.commit({ changes: [{ key: "current", value: next }, { key: "build", value: null },
    // The measured pace on this computer (a full, uncached build), for the next estimate.
    ...(reason === "initial" || reason === "manual" || reason === "setup") && stats.text_units ? [{ key: "rate", value: { secondsPerChunk: next.seconds / stats.text_units, at: next.builtAt } }] : []] });
  buildOp.succeed();
  buildOp = null;
  prune(context, generation);
  await restartServer(context);
}

/** Keep the serving generation and the one before it (rollback); upstream's cache stays (it is the checkpoint). */
function prune(context: PluginContext, keep: number) {
  let names: string[] = [];
  try { names = fs.readdirSync(work(context)).filter(n => /^gen-\d{6}$/.test(n)); } catch { return; }
  for (const n of names) if (Number(n.slice(4)) <= keep - KEEP_GENERATIONS) fs.rmSync(path.join(work(context), n), { recursive: true, force: true });
}

async function stopBuild(context: PluginContext, why: "pause" | "cancel" | "stopping") {
  const saved = await get<BuildState>(context, "build");
  if (saved && why !== "stopping") await saveBuild(context, { ...saved, paused: why === "pause", stopped: why === "cancel" });
  if (building && !buildProc) stopWanted = true;
  await buildProc?.kill();
}

// ---- the query helper -------------------------------------------------------------------------------------------
async function restartServer(context: PluginContext) {
  const s = server;
  server = null;
  if (s) await (s.value ?? await s.ready.catch(() => null))?.close();
  void serverFor(context).catch(() => undefined);
}

async function serverFor(context: PluginContext): Promise<Server> {
  const cfg = await config(context);
  const current = await get<Current>(context, "current");
  if (!current) throw new Error("The graph is not built");
  const key = `${current.generation}:${cfg.environment ?? cfg.python}:${JSON.stringify(adapterConfig(cfg))}`;
  if (server?.key !== key) {
    const old = server;
    server = null;
    if (old) void old.ready.then(s => s.close(), () => undefined);
    const slot = { key, value: null as Server | null, ready: detached(async () => {
      const py = await python(context, cfg);
      if (!await permitted(context, cfg, py)) throw new Error(runtimeProblem?.message ?? "waiting for permission");
      return Server.start(context, { python: py.python, work: work(context), config: adapterConfig(cfg), fake: cfg.fake, egress: !cfg.fake && endpointHosts(cfg).length > 0,
        generation: current.generation });
    }) };
    slot.ready.then(s => { slot.value = s; }, error => { if (server === slot) server = null; lastError ??= (error as Error).message; });
    server = slot;
  }
  return server.ready;
}

// ---- status ---------------------------------------------------------------------------------------------------
type State = "no-model" | "needs-permission" | "runtime-error" | "building" | "paused" | "stopped" | "not-built" | "ready" | "error" | "loading";

export async function status(context: PluginContext) {
  const cfg = await config(context);
  const current = await get<Current>(context, "current");
  const saved = await get<BuildState>(context, "build");
  const loading = !!(current && server && !server.value);
  const state: State = !cfg.llm ? "no-model" : runtimeProblem?.needs === "permission" ? "needs-permission" : runtimeProblem ? "runtime-error"
    : building ? "building" : saved?.paused ? "paused" : saved?.stopped ? "stopped" : saved?.error ? "error" : !current ? "not-built" : loading ? "loading" : "ready";
  const words = building ? progressWords(building) : current ? readyWords(current.generation, current.counts, cfg.serving) : null;
  const message: string = {
    "no-model": "GraphRAG is off: no model is chosen. Set it up to build a knowledge graph of your notes (experimental).",
    "needs-permission": `${runtimeProblem?.message ?? ""}`.trim(),
    "runtime-error": `GraphRAG cannot run: ${runtimeProblem?.message ?? ""}`,
    building: words?.en ?? "Building graph.",
    paused: `Paused at ${saved?.done ?? 0} of ${saved?.total ?? 0} (${saved?.phase}): Resume continues from there; upstream's cache keeps every answer already computed.`,
    stopped: "The build was cancelled; Build continues from what it already computed.",
    "not-built": "The graph is not built yet.",
    error: `The last build failed: ${saved?.error ?? lastError ?? ""}`,
    loading: "Loading the graph.",
    ready: words?.en ?? "Ready.",
  }[state];
  const routes = current ? (cfg.serving === "on" ? ["graph", "semantic"] : ["graph"]) : [];
  return {
    backend: BACKEND, level: "graphrag", label: `GraphRAG (${UPSTREAM.name} ${UPSTREAM.version})`, state, message, words,
    upstream: UPSTREAM, experimental: true, serving: cfg.serving,
    ready: !!current, routes, documents: current?.documents ?? 0, sections: current?.counts.text_units ?? 0,
    generation: current?.generation ?? null, builtAt: current?.builtAt ?? null,
    graph: current ? { nodes: current.counts.entities ?? 0, edges: current.counts.relationships ?? 0, communities: current.counts.communities ?? 0,
      reports: current.counts.community_reports ?? 0, chunks: current.counts.text_units ?? 0, seconds: current.seconds, llmCalls: current.llmCalls ?? null } : null,
    model: cfg.llm ? { id: `${UPSTREAM.package}@${UPSTREAM.version}`, name: `${UPSTREAM.name} ${UPSTREAM.version} · ${cfg.llm.model}` } : null,
    models: { llm: cfg.llm, embedding: cfg.embedding },
    // The Router's Retrieval worker: building (done / total in this phase, the time left), paused, needs.
    building: building ? { since: building.since, reason: building.reason, done: building.done, total: building.total, etaMs: building.etaMs, rate: building.rate,
      phase: building.phase, unit: building.unit, ...(building.cause ? { cause: { kind: "files", ...building.cause } } : {}) } : null,
    paused: !building && (saved?.paused || saved?.stopped) ? { done: saved.done, total: saved.total, phase: saved.phase, paused: !!saved.paused, stopped: !!saved.stopped } : null,
    needs: !cfg.llm ? "model" : runtimeProblem?.needs ?? null,
    approval: runtimeProblem?.needs === "permission" ? runtimeProblem.approval ?? null : null,
    runtime: { environment: cfg.environment, python: cfg.python, running: !!server?.value, versions: server?.value?.versions ?? {}, problem: runtimeProblem },
    operation: buildOp?.snapshot() ?? null,
    error: lastError,
    checkpoint: { bytes: sizeOf(path.join(work(context), "cache")) },
    pending: await get<{ count: number; where: string }>(context, "pending"),
    privacy: endpointHosts(cfg).every(h => /^(127\.|localhost|\[::1\])/.test(h)) ? "this-computer" : "provider",
  };
}

// ---- search -----------------------------------------------------------------------------------------------------
const MODES = new Set(["local", "global", "drift", "basic"]);

async function graphSearch(context: PluginContext, params: any, opts: { answer: boolean; ms: number }) {
  const cfg = await config(context);
  const unavailable = (code: string, error: string) => ({ backend: BACKEND, ok: false, code, error, hits: [] as any[], documents: [] as any[] });
  if (!cfg.llm) return unavailable("no-model", "GraphRAG has no model chosen");
  const current = await get<Current>(context, "current");
  if (!current) return unavailable(building ? "building" : "not-built", building ? "The graph is being built" : "The graph is not built");
  const ready = serverFor(context);
  const s = server?.value ?? await Promise.race([ready, new Promise<null>(r => setTimeout(() => r(null), opts.answer ? opts.ms : WARM_WAIT_MS))]).catch(() => null);
  if (!s) return unavailable(runtimeProblem ? "runtime-error" : "loading", runtimeProblem?.message ?? "The graph is loading");
  const mode = MODES.has(params?.mode) ? params.mode : "local";
  const limit = Math.max(1, Math.min(Math.trunc(Number(params?.limit) || 10), 100));
  const r = await s.request<any>("search", { mode, query: String(params?.query ?? ""), limit: limit * 3, answer: opts.answer }, opts.ms);
  const meta = metaOf(context, current.generation);
  const kinds = Array.isArray(params?.kinds) && params.kinds.length ? new Set(params.kinds.map(String)) : null;
  const scope = Array.isArray(params?.sourceIds) ? new Set(params.sourceIds.map(String)) : null;
  const hits = (r.documents as any[]).map(d => ({ d, m: meta.get(d.id) })).filter(x => x.m && (!kinds || kinds.has(x.m.content_type)) && (!scope || scope.has(x.m.source_id)))
    .slice(0, limit).map(({ d, m }, i) => ({
      skill_id: m!.skill_id, source_id: m!.source_id, source_revision: m!.source_revision, source_uri: m!.source_uri, content_type: m!.content_type,
      content_hash: m!.content_hash, title: m!.title, description: m!.description, read_only: m!.read_only,
      score: 1 / (i + 1), engine_rank: i + 1, evidence: { matched_field: "graph", match: mode },
      snippets: d.passage ? [{ text: String(d.passage).slice(0, 240), start: 0, end: 0, scope: "" }] : [],
    }));
  return { backend: BACKEND, ok: true, route: "graph", mode, generation: current.generation, ms: r.ms, answer: r.answer ?? null, reports: r.reports ?? [], hits,
    upstream: UPSTREAM };
}

// ---- the view and the tool ---------------------------------------------------------------------------------------
async function browse(context: PluginContext, op: string, params: object) {
  const s = await serverFor(context);
  return s.request(op, params, 60_000);
}

async function overview(context: PluginContext) {
  const cfg = await config(context);
  const current = await get<Current>(context, "current");
  const rate = await get<{ secondsPerChunk: number }>(context, "rate");
  let environments: any[] = [];
  try { environments = ((await context.call<any>("pkm.environments", "list", {})).environments ?? []).map((e: any) => ({ id: e.id, name: e.name, python: e.python, missing: !!e.missing })); }
  catch { environments = []; }
  return { status: await status(context), config: { ...cfg }, environments, upstream: UPSTREAM, current,
    estimate: current ? { ...plan(current.chars, rate?.secondsPerChunk ?? PRIOR_SECONDS_PER_CHUNK), measured: !!rate } : null,
    storage: { folder: work(context), bytes: sizeOf(work(context)) } };
}

function sizeOf(dir: string): number {
  let total = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) total += e.isDirectory() ? sizeOf(path.join(dir, e.name)) : e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0; } catch { /* none */ }
  return total;
}

const checkUrl = (u: unknown) => { const url = new URL(String(u)); if (!/^https?:$/.test(url.protocol)) throw new Error("the model server address must be http(s)"); return url.toString().replace(/\/$/, ""); };
const endpointOf = (e: any): Endpoint | null => e ? { baseUrl: checkUrl(e.baseUrl), model: String(e.model ?? "").slice(0, 200) || (() => { throw new Error("name the model"); })() } : null;

async function configure(context: PluginContext, p: any) {
  const change: Partial<Config> = {};
  if (p?.llm !== undefined) change.llm = endpointOf(p.llm);
  if (p?.embedding !== undefined) change.embedding = endpointOf(p.embedding);
  if (p?.serving === "shadow" || p?.serving === "on") change.serving = p.serving;
  if (p?.method === "standard" || p?.method === "fast") change.method = p.method;
  if (Array.isArray(p?.kinds)) change.kinds = p.kinds.filter((k: unknown) => ["note", "research", "skill", "script"].includes(String(k))).map(String);
  if (p?.environment !== undefined) { change.environment = p.environment ? String(p.environment) : null; change.python = null; }
  if (p?.python !== undefined && p.python) { change.python = String(p.python); change.environment = null; }
  for (const [k, lo, hi] of [["concurrency", 1, 256], ["maxTokens", 256, 32_000], ["updateDelayMs", 0, 86_400_000]] as const)
    if (p?.[k] !== undefined) (change as any)[k] = Math.max(lo, Math.min(hi, Math.trunc(Number(p[k])) || lo));
  if (p?.fake !== undefined) change.fake = !!p.fake;
  return setConfig(context, change);
}

async function buildAction(context: PluginContext, action: string) {
  if (action === "pause" || action === "cancel") await stopBuild(context, action);
  else if (action === "discard") { await stopBuild(context, "cancel"); await saveBuild(context, null); fs.rmSync(path.join(work(context), "cache"), { recursive: true, force: true }); }
  else if (action === "resume" || action === "start") {
    const saved = await get<BuildState>(context, "build");
    if (saved) await saveBuild(context, { ...saved, paused: false, stopped: false, error: null });
    queueBuild(context, action === "resume" ? "resume" : "manual");
  } else throw new Error(`unknown build action ${action}`);
  return status(context);
}

/** knowledge.changed / root.changed: remembered, then one update build after `updateDelayMs` covers every change. */
async function onChange(context: PluginContext, count: number, where: string) {
  const cfg = await config(context);
  if (!cfg.llm || !(await get<Current>(context, "current"))) return;
  const pending = await get<{ count: number; where: string }>(context, "pending");
  await put(context, "pending", { count: (pending?.count ?? 0) + count, where: pending && pending.where !== where ? "several folders" : where });
  await context.timers.set("update", { delayMs: cfg.updateDelayMs });
}

const textOf = (r: any) => {
  if (!r.ok) return `GraphRAG: ${r.error}`;
  const lines = [r.answer ? String(r.answer) : `GraphRAG ${r.mode} search: ${r.hits.length} documents.`, "", "Sources:",
    ...r.hits.map((h: any) => `- ${h.title} (${h.source_uri ?? h.source_id})`)];
  if (r.reports?.length) lines.push("", "Communities:", ...r.reports.map((x: any) => `- ${x.title}`));
  lines.push("", `(${UPSTREAM.name} ${UPSTREAM.version}, generation ${r.generation}, ${Math.round(r.ms)} ms)`);
  return lines.join("\n");
};

export default definePlugin({
  async activate(context) {
    stopping = false; stopWanted = false;
    const saved = await get<BuildState>(context, "build");
    // A build interrupted by a restart (a PKM update, a reboot, kill -9) continues; a paused or cancelled one waits.
    if (saved && !saved.paused && !saved.stopped && !saved.error) queueBuild(context, "resume");
  },
  async deactivate(context) {
    stopping = true;
    if (building && !buildProc) stopWanted = true;
    await buildProc?.kill();
    await Promise.race([queue, new Promise(r => setTimeout(r, 3_000))]);
    const s = server; server = null;
    if (s) await (s.value ?? await s.ready.catch(() => null))?.close();
    void context;
  },
  events: {
    ...gate.events,
    "knowledge.changed": async (event: PkmEvent<any>, context) => {
      if (event.kind === "gap") return onChange(context, 1, "everything");
      const p = event.payload ?? {};
      return onChange(context, 1, typeof p.path === "string" ? p.path.split("/").slice(0, -1).join("/") || String(p.kind ?? "") : "");
    },
    "root.changed": async (event: PkmEvent<any>, context) => {
      const paths = Array.isArray(event.payload?.paths) ? event.payload.paths : [];
      const relevant = paths.filter((x: any) => /^(notes|skills|papers)\//.test(String(x?.path ?? x)));
      if (relevant.length || event.kind === "gap") await onChange(context, Math.max(1, relevant.length), "files");
    },
  },
  timers: {
    update: async (_t, context) => queueBuild(context, "update"),
  },
  capabilities: {
    "pkm.retrieval.backend": {
      /** Shadow by default: the Router asks only `semantic` (when the user turned it on); `graph` is its own route. */
      search: async (params, context) => {
        const route = params?.route ?? "graph";
        if (route !== "graph" && route !== "semantic") return { backend: BACKEND, ok: false, code: "route-unavailable", error: `GraphRAG serves graph search, not ${route}.`, hits: [] };
        if (route === "semantic" && (await config(context)).serving !== "on") return { backend: BACKEND, ok: false, code: "shadow", error: "GraphRAG runs in shadow: turn it on to use it for answers.", hits: [] };
        return graphSearch(context, { ...params, mode: params?.mode ?? "local" }, { answer: false, ms: 4_000 });
      },
      candidates: async (params, context) => {
        const r: any = await graphSearch(context, { ...params, mode: "local" }, { answer: false, ms: 4_000 });
        return { schema: "pkm.retrieval-graphrag.candidates/v1", ok: r.ok, ...(r.ok ? {} : { code: r.code, error: r.error }), generation: r.generation ?? null,
          candidates: r.hits.map((h: any) => ({ skill_id: h.skill_id, source_id: h.source_id, content_type: h.content_type, rank: h.engine_rank, score: h.score })) };
      },
      status: async (_p, context) => status(context),
      rebuild: async (_p, context) => { await buildAction(context, "start"); return status(context); },
    },
    "pkm.retrieval-graphrag": {
      overview: async (_p, context) => overview(context),
      /** Upstream's tokenizer table into the plugin's folder (once; the network access is asked through the approvals). */
      provision: async (_p, context) => {
        const cfg = await config(context);
        const py = await python(context, cfg);
        if (!await permitted(context, { ...cfg, llm: null, embedding: null }, py)) return { state: "needs-approval", approval: runtimeProblem?.approval ?? null, message: runtimeProblem?.message };
        const r = await requestPermission(context, tokenizerRequest);
        if (!r.granted) return { state: "needs-approval", approval: r.approval, message: r.message };
        await provision(context, { python: py.python, work: work(context), config: {} });
        runtimeProblem = null;
        return { state: "done" };
      },
      configure: async (p, context) => { await configure(context, p); return overview(context); },
      build: async (p, context) => buildAction(context, String(p?.action ?? "start")),
      search: async (p, context) => graphSearch(context, p, { answer: p?.answer !== false, ms: 600_000 }),
      communities: async (p, context) => browse(context, "communities", { level: p?.level ?? null, limit: p?.limit ?? 50 }),
      community: async (p, context) => browse(context, "community", { community: String(p?.community ?? "") }),
      entities: async (p, context) => browse(context, "entities", { query: p?.query ?? null, limit: p?.limit ?? 50 }),
      entity: async (p, context) => browse(context, "entity", { title: String(p?.title ?? "") }),
    },
    // At uninstall (the shell asks): the graph and upstream's cache (which holds the model's answers about your notes).
    "pkm.cleanup": {
      plan: async (_p, c) => ({ items: [{ id: "graph", bytes: sizeOf(work(c)), title: { en: "the knowledge graph and the saved model answers", "zh-hans": "知识图谱和保存的模型回答" } }] }),
      purge: async (p, c) => {
        const items: string[] = Array.isArray(p?.items) ? p.items : [];
        const freed: Record<string, number> = {};
        if (items.includes("graph")) {
          await stopBuild(c, "cancel");
          const s = server; server = null;
          if (s) await (s.value ?? await s.ready.catch(() => null))?.close();
          freed.graph = sizeOf(work(c));
          fs.rmSync(work(c), { recursive: true, force: true });
          await c.store.commit({ changes: [{ key: "current", value: null }, { key: "build", value: null }, { key: "pending", value: null }] });
        }
        return { freed };
      },
    },
    "pkm.setup": graphSetup({ config, setConfig, python, pythonRequest, networkRequest, endpointHosts, status,
      provision: (c, py) => provision(c, { python: py, work: work(c), config: {} }),
      build: c => buildAction(c, "start"), pause: c => stopBuild(c, "pause"), building: () => building }),
  },
  tools: {
    graphrag_search: async (args: any, context) => {
      const r = await graphSearch(context, args, { answer: args?.answer !== false, ms: 600_000 });
      return { content: [{ type: "text", text: textOf(r) }], structuredContent: r };
    },
  },
});
