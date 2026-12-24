/**
 * pkm.retrieval-sag2: SAG2 multi-hop retrieval (upstream Zleap-AI/SAG-Benchmark, MIT) as a `pkm.retrieval.backend`.
 *
 * The Router asks it only for the `multi-hop` route and decides how to use it (its `multiHop` setting): `shadow`
 * (default: after the answer, with the Router's top hits as seeds; this plugin only records what SAG2 would have
 * returned), `parallel` (with the query, fused by RRF) or `stage` (expanding the Router's top hits, fused by RRF).
 *
 * Everything runs on this computer: upstream SAG2 (SQLite FTS5 + BM25, term activation, expansion rounds,
 * diversification) in a sandboxed Python helper with a local decision model (Qwen3-Reranker, Apache-2.0). Nothing is
 * downloaded before the user clicks in Plugins › Set up; no text is ever sent off this computer.
 *
 * Index generations: upstream SAG2 indexes a whole corpus at once (its index has no per-document update), so a change
 * in the Knowledge Root builds the next generation in the background (debounced) while the previous one answers.
 */
import { definePlugin, type Localized, type Operation, type PkmEvent, type PluginContext, startOperation } from "@pkm/sdk";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MODELS, UPSTREAM } from "./catalog.js";
import { detached, type Engine, PythonEngine, type SearchReply, TestEngine } from "./engine.js";
import { slice } from "./sections.js";
import { sag2Setup } from "./setup.js";

export { extractTarGz, fetchFiles, verified } from "./downloads.js";
export { slice } from "./sections.js";

const BACKEND = "sag2";
const ROUTE = "multi-hop";
const OPERATION_TOPIC = "retrieval.backend.operation";
export const TEST_MODEL = "pkm-test-lexical";
/** Changes wait this long for more before the next generation is built. */
const DEBOUNCE_MS = 30_000;
const KEEP_GENERATIONS = 2;
const SHADOW_KEEP = 2_000;

export interface Config {
  model: string | null; python: string | null; environment: string | null; device: "cpu" | "gpu";
  /** Expansion rounds (upstream default 2) for shadow searches; parallel / stage use `servingRounds` to fit the Router's deadline. */
  rounds: number; servingRounds: number;
  /** Keep the query text in the shadow log (off: only its SHA-256). */
  shadowText: boolean;
}
const DEFAULT_CONFIG: Config = { model: null, python: null, environment: null, device: "gpu", rounds: 2, servingRounds: 0, shadowText: false };

interface GenerationMeta { id: number; documents: number; chunks: number; builtAt: number; seconds: number; corpusRevision: string | null; model: string }
interface Building { reason: string; done: number; total: number; since: number; etaMs: number | null; cause?: { kind: "files" | "folder"; count: number; where: string } }

// ---- state ------------------------------------------------------------------------------------------------------
let engine: { key: string; value: Engine | null; promise: Promise<Engine> } | null = null;
let building: Building | null = null;
let buildOp: Operation | null = null;
let lastError: string | null = null;
let runtimeProblem: { message: string; needs?: string } | null = null;
let pending: { count: number; where: Set<string>; timer: ReturnType<typeof setTimeout> | null } = { count: 0, where: new Set(), timer: null };
let queue: Promise<unknown> = Promise.resolve();
let docs: Map<string, any> = new Map();
let starting: "prepare" | "load" | null = null;
let startOp: Operation | null = null;

const file = (c: PluginContext, ...p: string[]) => path.join(c.dataDir, ...p);
const readJson = (f: string, fallback: any) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const writeJson = (f: string, value: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(value)); fs.renameSync(`${f}.tmp`, f); };

export const config = (c: PluginContext): Config => ({ ...DEFAULT_CONFIG, ...readJson(file(c, "config.json"), {}) });
export function setConfig(c: PluginContext, change: Partial<Config>): Config {
  const next = { ...config(c), ...change };
  writeJson(file(c, "config.json"), next);
  if (["model", "python", "device"].some(k => k in change)) void stopEngine();
  return next;
}
const generations = (c: PluginContext): { active: number | null; list: GenerationMeta[] } => readJson(file(c, "index", "generations.json"), { active: null, list: [] });
const active = (c: PluginContext) => { const g = generations(c); return g.list.find(x => x.id === g.active) ?? null; };
export const upstreamDir = (c: PluginContext) => file(c, "upstream", UPSTREAM.commit);
export const upstreamReady = (c: PluginContext) => fs.existsSync(path.join(upstreamDir(c), "sag2", "scripts", "sag2.py"));
export const modelDir = (c: PluginContext, id: string) => file(c, "models", id);
export const modelReady = (c: PluginContext, id: string | null) => !!id && (id === TEST_MODEL || fs.existsSync(path.join(modelDir(c, id), ".verified")));

/** Serialize builds and engine starts. */
const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
};

// ---- engine -----------------------------------------------------------------------------------------------------
async function stopEngine() {
  const e = engine;
  engine = null;
  if (e) await e.promise.then(x => x.close(), () => undefined);
}

function engineFor(c: PluginContext): Promise<Engine> {
  const cfg = config(c);
  if (!cfg.model) return Promise.reject(Object.assign(new Error("no decision model is chosen"), { needs: "model" }));
  const key = JSON.stringify([cfg.model, cfg.python, cfg.device]);
  if (engine?.key === key && (engine.value?.running ?? true)) return engine.promise;
  void stopEngine();
  const promise = (async (): Promise<Engine> => {
    if (cfg.model === TEST_MODEL) return new TestEngine();
    if (!cfg.python) throw Object.assign(new Error("no Python environment is chosen for SAG2"), { needs: "environment" });
    if (!upstreamReady(c)) throw Object.assign(new Error("the SAG2 source is not downloaded"), { needs: "model" });
    if (!modelReady(c, cfg.model)) throw Object.assign(new Error(`the decision model ${cfg.model} is not downloaded`), { needs: "model" });
    startOp = startOperation(c, { topic: OPERATION_TOPIC, kind: "start", phases: ["prepare", "load"] });
    starting = "prepare"; startOp.phase("prepare");
    try {
      const e = await PythonEngine.start(c, { python: cfg.python, upstream: upstreamDir(c), model: modelDir(c, cfg.model!), device: cfg.device, dataDir: c.dataDir });
      startOp.succeed();
      runtimeProblem = null;
      const g = active(c);
      if (g) { starting = "load"; await e.open(docsFile(c, g.id), g.id); }
      return e;
    } catch (error) {
      startOp.fail(error);
      runtimeProblem = { message: (error as Error).message, ...((error as any).needs ? { needs: (error as any).needs } : /No module named|ModuleNotFoundError/.test((error as Error).message) ? { needs: "packages" } : {}) };
      throw error;
    } finally { starting = null; startOp = null; }
  })();
  engine = { key, value: null, promise };
  promise.then(v => { if (engine?.promise === promise) engine.value = v; }, () => { if (engine?.promise === promise) engine = null; });
  return promise;
}

// ---- corpus and builds ------------------------------------------------------------------------------------------
const docsFile = (c: PluginContext, id: number) => file(c, "index", `docs-${id}.json`);

async function corpus(c: PluginContext, op: Operation): Promise<{ documents: any[]; corpusRevision: string | null }> {
  const out: any[] = [];
  let cursor: string | null = null, revision: string | null = null;
  do {
    const page: any = await c.call("pkm.knowledge", "documents", { ...(cursor ? { cursor } : {}) }, { deadlineMs: 60_000 });
    revision = page.corpusRevision ?? revision;
    for (const d of page.documents ?? []) if (d.visibility !== "hidden") out.push(d);
    op.progress(out.length, undefined, `${out.length} documents read`);
    cursor = page.next ?? null;
  } while (cursor);
  return { documents: out, corpusRevision: revision };
}

/** Build the next generation from the whole corpus (upstream indexes a corpus at once); the previous one answers meanwhile. */
function build(c: PluginContext, reason: string, cause?: Building["cause"]): Promise<GenerationMeta | null> {
  return exclusive(async () => {
    const cfg = config(c);
    if (!cfg.model) return null;
    const update = !!active(c);
    const op = buildOp = startOperation(c, { topic: OPERATION_TOPIC, kind: update ? "update" : "build", phases: ["read", "index"] });
    const previous = active(c);
    const estimate = previous ? previous.seconds * 1000 : null;
    building = { reason, done: 0, total: 0, since: Date.now(), etaMs: null, ...(cause ? { cause } : {}) };
    writeJson(file(c, "state.json"), { pending: true, reason });
    try {
      op.phase("read");
      const { documents, corpusRevision } = await corpus(c, op);
      building.total = documents.length;
      const rows = documents.map(d => ({ ...d, sections: slice(d.body ?? "").map(s => ({ ...s, id: `${d.skill_id}#${s.start}-${s.end}` })) }));
      const id = (generations(c).list.reduce((n, g) => Math.max(n, g.id), 0)) + 1;
      writeJson(docsFile(c, id), rows);
      op.phase("index", { done: 0, total: documents.length, detail: `Indexing ${documents.length} documents with SAG2` });
      building.etaMs = estimate;
      const e = await engineFor(c);
      const r = await e.build(docsFile(c, id), id);
      building.done = documents.length;
      const meta: GenerationMeta = { id, documents: r.documents, chunks: r.chunks, builtAt: Date.now(), seconds: r.seconds, corpusRevision, model: cfg.model };
      const g = generations(c);
      const list = [...g.list, meta].slice(-KEEP_GENERATIONS);
      for (const old of g.list) if (!list.includes(old)) {
        fs.rmSync(docsFile(c, old.id), { force: true });
        fs.rmSync(file(c, "index", `gen-${old.id}.db`), { force: true });
      }
      writeJson(file(c, "index", "generations.json"), { active: id, list });
      docs = new Map(rows.map(d => [d.skill_id, d]));
      writeJson(file(c, "state.json"), { pending: false });
      lastError = null;
      op.succeed({ generation: id, documents: r.documents, chunks: r.chunks });
      return meta;
    } catch (error) {
      lastError = (error as Error).message;
      op.fail(error);
      return null;
    } finally { building = null; buildOp = null; }
  });
}

function onChange(c: PluginContext, where: string) {
  if (!config(c).model) return;
  pending.count++;
  if (where) pending.where.add(where);
  if (pending.timer) clearTimeout(pending.timer);
  pending.timer = setTimeout(() => detached(() => {
    const cause = { kind: pending.where.size > 1 ? "folder" as const : "files" as const, count: pending.count, where: [...pending.where][0] ?? "" };
    pending = { count: 0, where: new Set(), timer: null };
    void build(c, "knowledge.changed", cause);
  }), DEBOUNCE_MS);
}

// ---- status -----------------------------------------------------------------------------------------------------
function shadowStats(c: PluginContext) {
  const rows = (() => { try { return fs.readFileSync(file(c, "shadow.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } })();
  if (!rows.length) return { searches: 0 };
  const ms = rows.map(r => r.ms).sort((a, b) => a - b);
  const q = (p: number) => ms[Math.min(ms.length - 1, Math.max(0, Math.ceil(p * ms.length) - 1))];
  const mean = (k: string) => Math.round(rows.reduce((n, r) => n + (r[k] ?? 0), 0) / rows.length * 100) / 100;
  return { searches: rows.length, p50Ms: q(0.5), p95Ms: q(0.95), meanOverlap10: mean("overlap10"), meanNew10: mean("new10"), lastAt: rows[rows.length - 1].at };
}

export async function status(c: PluginContext) {
  const cfg = config(c), g = active(c);
  const model = MODELS.find(m => m.id === cfg.model) ?? (cfg.model === TEST_MODEL ? { id: TEST_MODEL, name: "Test (word overlap)" } : null);
  const needs = !cfg.model ? "model" : runtimeProblem?.needs ?? (cfg.model === TEST_MODEL ? null : !cfg.python ? "environment"
    : !upstreamReady(c) || !modelReady(c, cfg.model) ? "model" : null);
  const state = !cfg.model ? "no-model" : building ? "building" : needs && needs !== "model" ? "runtime-error"
    : runtimeProblem ? "runtime-error" : g ? (engine && !engine.value ? (starting === "load" ? "loading" : "preparing") : "ready") : lastError ? "error" : "not-built";
  const message = {
    "no-model": "SAG2 is off: no decision model is chosen (Plugins › Set up). Other methods answer every search.",
    building: building?.total ? `Indexing ${building.total} documents with SAG2${building.cause ? ` (${building.cause.count} changed)` : ""}.` : "Reading the documents for SAG2.",
    "runtime-error": `SAG2 cannot run: ${runtimeProblem?.message ?? `it needs ${needs}`}.`,
    loading: "SAG2 is loading its index.", preparing: "Starting the SAG2 helper and its decision model.",
    ready: `Ready: ${g?.documents ?? 0} documents, ${g?.chunks ?? 0} passages (generation ${g?.id}).`,
    error: `The last SAG2 index build failed: ${lastError}.`, "not-built": "The SAG2 index is not built yet.",
  }[state as "ready"];
  return {
    backend: BACKEND, level: BACKEND, label: "SAG2 multi-hop", state, message,
    ready: !!g && state !== "runtime-error", routes: g ? [ROUTE] : [], documents: g?.documents ?? 0, sections: g?.chunks ?? 0,
    generation: g?.id ?? null, builtAt: g?.builtAt ?? null, corpusRevision: g?.corpusRevision ?? null,
    generations: generations(c).list.map(x => ({ ...x, state: x.id === g?.id ? "active" : "previous" })),
    building, error: lastError, needs, operation: (buildOp ?? startOp)?.snapshot() ?? null,
    model: model ? { id: model.id, name: model.name } : null,
    upstream: { project: UPSTREAM.project, url: UPSTREAM.url, version: UPSTREAM.version, commit: UPSTREAM.commit, license: UPSTREAM.license, paper: UPSTREAM.paper },
    runtime: { environment: cfg.environment, python: cfg.python, running: !!engine?.value?.running, versions: engine?.value?.versions ?? null,
      device: engine?.value?.device ?? { kind: cfg.device === "gpu" ? "gpu (when allowed)" : "cpu" }, problem: runtimeProblem },
    profile: { engine: `upstream SAG2 ${UPSTREAM.commit.slice(0, 7)}: FTS5 + BM25 seeds, decision-model scoring, term activation, ${cfg.rounds} expansion rounds (shadow) / ${cfg.servingRounds} (serving), local DPP`,
      l2: { granularity: "upstream sentence chunks → PKM markdown_section ids" }, privacy: "local only" },
    performance: { shadow: shadowStats(c), lastBuildSeconds: g?.seconds ?? null },
  };
}

// ---- search -----------------------------------------------------------------------------------------------------
function hitsOf(reply: SearchReply, limit: number, snippets: number) {
  return reply.documents.slice(0, limit).flatMap((d, i) => {
    const doc = docs.get(d.doc_id);
    if (!doc) return [];
    const passages = d.sections.slice(0, Math.max(1, snippets)).map(id => {
      const [a, b] = id.slice(id.lastIndexOf("#") + 1).split("-").map(Number);
      return { id, level: "l2-section", start: a, end: b, scope: (doc.sections ?? []).find((s: any) => s.id === id)?.scope ?? "" };
    });
    return [{ skill_id: doc.skill_id, source_id: doc.source_id, source_revision: doc.source_revision, source_uri: doc.source_uri, content_type: doc.content_type,
      content_hash: doc.content_hash, title: doc.title, description: doc.description, metadata: doc.metadata ?? {}, provenance: doc.provenance ?? {},
      read_only: !!doc.read_only, score: d.score, engine_rank: i + 1, passages,
      snippets: passages.slice(0, snippets).map(p => ({ text: String(doc.body ?? "").slice(p.start, Math.min(p.end, p.start + 600)), start: p.start, end: Math.min(p.end, p.start + 600), scope: p.scope, passage: p.id })),
      evidence: { matched_field: "multi-hop-expansion", match: ROUTE } }];
  });
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function search(params: any, c: PluginContext) {
  const route = params?.route ?? ROUTE;
  if (route !== ROUTE) return { backend: BACKEND, ok: false, code: "route-unavailable", error: `SAG2 serves the multi-hop route, not ${route}.`, hits: [] };
  const g = active(c);
  if (!g) return { backend: BACKEND, ok: false, code: "not-ready", error: "The SAG2 index is not built yet.", hits: [] };
  if (!docs.size) docs = new Map((readJson(docsFile(c, g.id), []) as any[]).map(d => [d.skill_id, d]));
  const cfg = config(c), mode = String(params?.mode ?? "parallel");
  const query = String(params?.query ?? "").trim();
  if (!query) return { backend: BACKEND, ok: true, hits: [] };
  const seeds = Array.isArray(params?.seeds) ? params.seeds.map(String).slice(0, 20) : [];
  const started = Date.now();
  const e = await engineFor(c);
  const reply = await e.search(query, { ...(mode !== "parallel" && seeds.length ? { seeds } : {}), max_hops: mode === "shadow" ? cfg.rounds : cfg.servingRounds });
  const ms = Date.now() - started;
  if (mode === "shadow") {
    // Only recorded: what SAG2 would have returned next to what the Router served.
    const served: string[] = Array.isArray(params?.served) ? params.served.map(String).slice(0, 10) : [];
    const mine = reply.documents.slice(0, 10).map(d => d.doc_id);
    const row = { at: Date.now(), retrievalId: params?.retrievalId ?? null, querySha256: sha(query), ...(cfg.shadowText ? { query } : {}),
      generation: g.id, served, sag2: mine, overlap10: mine.filter(d => served.includes(d)).length, new10: mine.filter(d => !served.includes(d)).length,
      ms, judgments: reply.judgments, rounds: cfg.rounds };
    const log = file(c, "shadow.jsonl");
    fs.appendFileSync(log, JSON.stringify(row) + "\n");
    const lines = fs.readFileSync(log, "utf8").trim().split("\n");
    if (lines.length > SHADOW_KEEP * 1.5) fs.writeFileSync(log, lines.slice(-SHADOW_KEEP).join("\n") + "\n");
    return { backend: BACKEND, ok: true, shadow: true, generation: g.id, ms, hits: [] };
  }
  const limit = Math.max(1, Math.min(100, Number(params?.limit ?? 20)));
  return { backend: BACKEND, ok: true, generation: g.id, corpusRevision: g.corpusRevision, ms, judgments: reply.judgments,
    hits: hitsOf(reply, limit, Math.max(0, Math.min(10, Number(params?.snippets ?? 2)))) };
}

// ---- cleanup ----------------------------------------------------------------------------------------------------
const sizeOf = (dir: string): number => {
  let total = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) total += e.isDirectory() ? sizeOf(path.join(dir, e.name)) : e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0; } catch { /* none */ }
  return total;
};
const L = (en: string, zh: string): Localized => ({ en, "zh-hans": zh });
const cleanup = {
  plan: async (_p: unknown, c: PluginContext) => ({ items: [
    { id: "models", bytes: sizeOf(file(c, "models")), title: L("the decision models", "判分模型") },
    { id: "index", bytes: sizeOf(file(c, "index")), title: L("the SAG2 index and its shadow log", "SAG2 索引和影子日志") },
    { id: "upstream", bytes: sizeOf(file(c, "upstream")), title: L("the SAG2 source code", "SAG2 源代码") },
  ] }),
  purge: async (p: any, c: PluginContext) => {
    const items: string[] = Array.isArray(p?.items) ? p.items : [];
    const freed: Record<string, number> = {};
    if (items.length) await stopEngine();
    for (const id of ["models", "index", "upstream"]) {
      if (!items.includes(id)) continue;
      freed[id] = sizeOf(file(c, id));
      fs.rmSync(file(c, id), { recursive: true, force: true });
      if (id === "index") fs.rmSync(file(c, "shadow.jsonl"), { force: true });
    }
    return { freed };
  },
};

export default definePlugin({
  async activate(context) {
    building = null; lastError = null; runtimeProblem = null; docs = new Map();
    // A build a restart interrupted runs again (upstream indexes the whole corpus; there is nothing partial to keep).
    if (config(context).model && (readJson(file(context, "state.json"), {}).pending || !active(context))) detached(() => void build(context, "resume"));
  },
  async deactivate() {
    if (pending.timer) clearTimeout(pending.timer);
    pending = { count: 0, where: new Set(), timer: null };
    await stopEngine();
  },
  events: {
    "knowledge.changed": async (event: PkmEvent<any>, context) => onChange(context, String(event.payload?.area ?? event.payload?.kind ?? "")),
    "root.changed": async (event: PkmEvent<any>, context) => {
      const p = String(event.payload?.path ?? "");
      if (/^(notes|skills|papers|scripts)\//.test(p)) onChange(context, p.split("/").slice(0, 2).join("/"));
    },
  },
  capabilities: {
    "pkm.retrieval.backend": {
      /** `{ query, route: "multi-hop", mode: shadow | parallel | stage, seeds?, served?, limit?, snippets? }`. */
      search: async (params, context) => search(params, context),
      status: async (_params, context) => status(context),
      rebuild: async (_params, context) => { const g = await detached(() => build(context, "manual")); return { ...(await status(context)), built: g?.id ?? null }; },
      activate: async (params, context) => {
        const id = Math.trunc(Number(params?.generation));
        const g = generations(context);
        if (!g.list.some(x => x.id === id)) throw new Error(`generation ${params?.generation} is not kept`);
        writeJson(file(context, "index", "generations.json"), { ...g, active: id });
        docs = new Map();
        await stopEngine();
        return status(context);
      },
    },
    "pkm.setup": sag2Setup({ config, setConfig, status, build: (c, reason) => detached(() => build(c, reason)), stopEngine }),
    "pkm.cleanup": cleanup,
  },
});
