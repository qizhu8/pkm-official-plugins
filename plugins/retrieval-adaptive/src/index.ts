/**
 * Adaptive retrieval (`pkm.retrieval-adaptive`): learns, on this computer only, which L1 results get used, and
 * re-ranks the L1 list with a small residual model once a trained version has earned it.
 *
 *   search ─pkm.retrieval─▶ router: L1 (bm25 / grep / dense) ─▶ pkm.retrieval.reranker rerank ─▶ served order
 *                                                                   │ records query features + candidates,
 *                                                                   │ the served order and the shadow order
 *   content.used (open / read / cite), votes, retrieval_feedback ─▶ attribution ─▶ labels per search
 *   pkm.scheduler job "train" (hourly, or after new feedback; CPU budget) ─▶ new version → shadow
 *   shadow: scored after the reply, never served; compared with the served order on the same searches
 *   promotion (Settings, or automatic in mode "auto") / rollback (previous version, then the plain L1 order)
 */
import { definePlugin, type PluginContext } from "@pkm/sdk";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { type Candidate, FEATURE_SPEC, featurize, queryInfo, saltedHash, storeCandidate } from "./features.js";
import { type Interaction, Log, type Signal, writeAtomic } from "./collector.js";
import { type Evaluation, evaluate, type Example, order, reciprocalRank, train, type Weights } from "./model.js";

const SCHEDULER = "pkm.scheduler";
const INSTANCE = "train";
const WORKER = "pkm.retrieval-adaptive";
const TRAIN_EVERY_MS = 60 * 60_000;
/** New searches with feedback after which a training run is queued without waiting for the hourly one. */
const TRAIN_AFTER_NEW = 10;
export const MIN_TRAIN = 8;
export const MIN_HOLDOUT = 5;
export const MIN_SHADOW = 10;
/** Shadow must beat what is served by this much MRR on the same searches before automatic promotion. */
export const PROMOTION_MARGIN = 0.02;
const MAX_CANDIDATES = 100;
const MAX_VERSIONS = 8;
const MODES = ["off", "shadow", "auto"] as const;
type Mode = typeof MODES[number];
const PRIVACY_TYPE: Record<string, string> = { skill: "skills", note: "notes", research: "papers", script: "scripts" };

export interface VersionInfo {
  version: string; createdAt: number; state: "shadow" | "serving" | "retired" | "rejected";
  featureSpec: string; trainedOn: { searches: number; epochs: number; stopped: boolean };
  offline: { holdout: number; baseline: Evaluation; model: Evaluation; serving: Evaluation | null; sufficient: boolean };
  promotedAt?: number; retiredAt?: number; reason?: string;
}
export interface Registry { schema: 1; next: number; serving: string | null; shadow: string | null; history: string[]; versions: Record<string, VersionInfo> }
interface Run { at: number; outcome: "trained" | "rejected" | "waiting" | "budget" | "failed"; reason?: string; ms: number; cpuMs: number; budgetMs: number; version?: string; have?: number; need?: number }

interface State {
  log: Log; salt: string; dir: string;
  registry: Registry;
  weights: Map<string, Weights>;
  queue: Promise<unknown>; training: Promise<unknown>;
  newLabeled: number; trainQueued: boolean; trainedOn: number;
  settings: { at: number; mode: Mode; budgetMs: number } | null;
  privacy: { at: number; folders: Record<string, string[]> } | null;
}

const states = new WeakMap<PluginContext, Promise<State>>();
const emptyRegistry = (): Registry => ({ schema: 1, next: 1, serving: null, shadow: null, history: [], versions: {} });

function state(context: PluginContext): Promise<State> {
  let s = states.get(context);
  if (!s) { s = open(context); states.set(context, s); s.catch(() => states.delete(context)); }
  return s;
}

async function open(context: PluginContext): Promise<State> {
  let salt = (await context.store.get<string>("salt")).value;
  if (!salt) {
    await context.store.commit({ operationId: "salt:init", changes: [{ key: "salt", value: randomBytes(32).toString("hex") }] });
    salt = (await context.store.get<string>("salt")).value!;
  }
  const reg = await context.store.get<Registry>("registry");
  const dir = context.dataDir;
  const s: State = { log: new Log(path.join(dir, "log")), salt, dir, registry: reg.value ?? emptyRegistry(),
    weights: new Map(), queue: Promise.resolve(), training: Promise.resolve(), newLabeled: 0, trainQueued: false, trainedOn: -1, settings: null, privacy: null };
  cleanModels(s);
  return s;
}

/** Serialize everything that writes (log, registry, model files) — reads never wait on training. */
function serial<T>(s: State, work: () => Promise<T> | T): Promise<T> {
  const next = s.queue.then(work, work);
  s.queue = next.catch(() => undefined);
  return next;
}

// ── settings, privacy ────────────────────────────────────────────────────────────────────────────────────────────

async function setting(context: PluginContext, key: string): Promise<unknown> {
  const fallback = context.manifest.contributes?.settings?.find(s => s.key === key)?.default ?? null;
  try { return (await context.call<{ value: unknown }>("pkm.settings", "get", { key: `${context.id}/${key}`, default: fallback }, { deadlineMs: 2_000 })).value; }
  catch { return fallback; }
}

async function settings(context: PluginContext, s: State) {
  if (s.settings && Date.now() - s.settings.at < 2_000) return s.settings;
  const [mode, budget] = await Promise.all([setting(context, "learningMode"), setting(context, "cpuBudgetMs")]);
  s.settings = { at: Date.now(), mode: MODES.includes(mode as Mode) ? mode as Mode : "off",
    budgetMs: Number.isInteger(budget) ? Math.max(100, Math.min(60_000, budget as number)) : 2_000 };
  return s.settings;
}

/** Top-level folders marked private in Knowledge (content-privacy markers), cached 30 s. */
async function privateFolders(context: PluginContext, s: State): Promise<Record<string, string[]>> {
  if (s.privacy && Date.now() - s.privacy.at < 30_000) return s.privacy.folders;
  let folders: Record<string, string[]> = {};
  try { folders = (await context.call<{ private?: Record<string, string[]> }>("pkm.knowledge", "privacy.get", {}, { deadlineMs: 2_000 })).private ?? {}; }
  catch { folders = s.privacy?.folders ?? {}; }
  s.privacy = { at: Date.now(), folders };
  return folders;
}

const typeOf = (c: Pick<Candidate, "skill_id" | "content_type">) => String(c.content_type || c.skill_id.split(":")[0] || "unknown");

export function isPrivate(c: Candidate, folders: Record<string, string[]>): boolean {
  if (c.private === true) return true;
  const type = typeOf(c);
  const marked = folders[PRIVACY_TYPE[type] ?? ""] ?? [];
  if (!marked.length) return false;
  const key = c.skill_id.includes(":") && !c.skill_id.startsWith("pkm://") ? c.skill_id.slice(c.skill_id.indexOf(":") + 1) : "";
  const top = key ? key.split("/")[0] : String(c.category ?? "").split("/")[0];
  return !!top && marked.includes(top);
}

// ── models and registry ──────────────────────────────────────────────────────────────────────────────────────────

const modelFile = (s: State, v: string) => path.join(s.dir, "models", `${v}.json`);

function weightsOf(s: State, v: string | null): Weights | null {
  if (!v) return null;
  let w = s.weights.get(v);
  if (!w) {
    try { w = JSON.parse(fs.readFileSync(modelFile(s, v), "utf8")).weights as Weights; }
    catch { return null; }
    s.weights.set(v, w);
  }
  return w;
}

/** Model files no registry entry names (a run killed between writing the model and committing) are removed. */
function cleanModels(s: State) {
  const dir = path.join(s.dir, "models");
  let files: string[] = [];
  try { files = fs.readdirSync(dir); } catch { return; }
  for (const f of files) if (f.endsWith(".tmp") || (f.endsWith(".json") && !s.registry.versions[f.slice(0, -5)])) fs.rmSync(path.join(dir, f), { force: true });
}

async function commitRegistry(context: PluginContext, s: State, change: (r: Registry) => void) {
  const next: Registry = structuredClone(s.registry);
  change(next);
  // Keep at most MAX_VERSIONS; never the serving, shadow or rollback versions.
  const keep = new Set([next.serving, next.shadow, ...next.history].filter(Boolean) as string[]);
  const old = Object.values(next.versions).filter(v => !keep.has(v.version)).sort((a, b) => a.createdAt - b.createdAt);
  const drop = old.slice(0, Math.max(0, Object.keys(next.versions).length - MAX_VERSIONS));
  for (const v of drop) delete next.versions[v.version];
  // Every registry write goes through `serial` in this one process, so no version check is needed (the store's
  // version counts all of this plugin's keys).
  await context.store.commit({ changes: [{ key: "registry", value: next }] });
  s.registry = next;
  for (const v of drop) { fs.rmSync(modelFile(s, v.version), { force: true }); s.weights.delete(v.version); }
}

async function promote(context: PluginContext, s: State, version: string, reason: string) {
  const info = s.registry.versions[version];
  if (!info || info.state === "rejected" && reason === "auto") throw new Error(`invalid: no version ${version} to promote`);
  if (!weightsOf(s, version)) throw new Error(`invalid: the model file of ${version} is missing`);
  if (s.registry.serving === version) return;
  await commitRegistry(context, s, r => {
    if (r.serving) { r.history = [...r.history.filter(v => v !== r.serving), r.serving].slice(-4); r.versions[r.serving].state = "retired"; r.versions[r.serving].retiredAt = Date.now(); }
    r.history = r.history.filter(v => v !== version);
    if (r.shadow === version) r.shadow = null;
    r.serving = version;
    Object.assign(r.versions[version], { state: "serving", promotedAt: Date.now(), reason });
  });
}

/** Back to the version served before (or the plain L1 order when there is none). */
async function rollback(context: PluginContext, s: State) {
  if (!s.registry.serving) throw new Error("invalid: nothing to roll back; the L1 order is served");
  await commitRegistry(context, s, r => {
    const current = r.serving!;
    Object.assign(r.versions[current], { state: "retired", retiredAt: Date.now(), reason: "rolled-back" });
    const previous = r.history.pop() ?? null;
    r.serving = previous;
    if (previous) Object.assign(r.versions[previous], { state: "serving", promotedAt: Date.now(), reason: "rollback" });
  });
}

// ── serving: rerank (served order now, shadow after the reply) ───────────────────────────────────────────────────

function validCandidates(value: unknown): Candidate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_CANDIDATES).filter((c: any) => c && typeof c.skill_id === "string" && typeof c.source_id === "string")
    .map((c: any, i: number) => ({ ...c, content_type: typeOf(c), rank: Number.isFinite(Number(c.rank)) && Number(c.rank) >= 1 ? Number(c.rank) : i + 1 }))
    .sort((a, b) => a.rank - b.rank);
}

/** Model order over the learnable candidates; private ones keep their L1 positions. Returns indices into `all`. */
function servedOrder(all: Candidate[], learnable: number[], modelOrder: number[]): number[] {
  const learnableSet = new Set(learnable);
  const queue = modelOrder.map(i => learnable[i]);
  return all.map((_, i) => (learnableSet.has(i) ? queue.shift()! : i));
}

interface Prepared { all: Candidate[]; learnable: number[]; stored: ReturnType<typeof storeCandidate>[]; features: ReturnType<typeof featurize>; q: ReturnType<typeof queryInfo> }

async function prepare(context: PluginContext, s: State, candidates: Candidate[], query: string, intent?: string, exactTerms = 0, terms?: unknown[]): Promise<Prepared> {
  const folders = await privateFolders(context, s);
  const learnable = candidates.map((c, i) => (isPrivate(c, folders) ? -1 : i)).filter(i => i >= 0);
  const stored = learnable.map((i, n) => ({ ...storeCandidate(s.salt, candidates[i]), rank: n + 1 }));
  const q = queryInfo(s.salt, query, intent, exactTerms, terms);
  return { all: candidates, learnable, stored, features: featurize(q, stored), q };
}

async function rerank(context: PluginContext, params: any) {
  const s = await state(context);
  const { mode } = await settings(context, s);
  const all = validCandidates(params?.candidates);
  const retrievalId = String(params?.retrievalId ?? params?.retrieval_id ?? "");
  if (mode === "off") return { ok: true, apply: false, reason: "off", model: { version: null, state: "baseline" } };
  if (!retrievalId || all.length < 2) return { ok: true, apply: false, reason: "nothing-to-rank", model: { version: null, state: "baseline" } };
  const p = await prepare(context, s, all, String(params?.query ?? ""), params?.intent?.query_intent ?? params?.intent, Array.isArray(params?.intent?.exact_terms) ? params.intent.exact_terms.length : 0);
  const serving = s.registry.serving, w = weightsOf(s, serving);
  const ranks = p.stored.map(c => c.rank);
  const modelOrder = w ? order(w, p.features, ranks) : ranks.map((_, i) => i);
  const served = servedOrder(all, p.learnable, modelOrder);
  const shadow = s.registry.shadow;
  // The shadow model runs after the reply, on what was recorded; nothing it computes reaches this result.
  void serial(s, () => record(s, { t: "i", id: retrievalId, at: Date.now(), route: String(params?.route ?? "lexical"), q: p.q, c: p.stored,
    served: { v: w ? serving : null, order: modelOrder } }, shadow)).catch(error => context.log.warn(`collector: ${(error as Error).message}`));
  return { ok: true, apply: !!w, order: served.map(i => all[i].skill_id), model: { version: w ? serving : null, state: w ? "serving" : "baseline" },
    reason: w ? "serving" : shadow ? "shadow-only" : "no-model", private: all.length - p.learnable.length };
}

function record(s: State, interaction: Interaction, shadow: string | null) {
  if (s.log.interactions.has(interaction.id) || !interaction.c.length) return;
  const sw = shadow ? weightsOf(s, shadow) : null;
  if (shadow && sw) {
    try { interaction.shadow = { v: shadow, order: order(sw, featurize(interaction.q, interaction.c), interaction.c.map(c => c.rank)) }; }
    catch { /* a broken shadow model only loses its evaluation */ }
  }
  s.log.append(interaction);
}

/** `retrieval.searched` (router event): the search is recorded when the reranker was not asked (L1 served). */
async function searched(context: PluginContext, payload: any) {
  const s = await state(context);
  if ((await settings(context, s)).mode === "off") return;
  const id = String(payload?.retrieval_id ?? "");
  const all = validCandidates(payload?.candidates);
  if (!id || all.length < 2 || s.log.interactions.has(id)) return;
  const p = await prepare(context, s, all, String(payload?.query ?? ""), payload?.query_intent, 0, Array.isArray(payload?.query_terms) ? payload.query_terms : undefined);
  await serial(s, () => record(s, { t: "i", id, at: Number(payload?.at) || Date.now(), route: String(payload?.route ?? "lexical"), q: p.q, c: p.stored,
    served: { v: null, order: p.stored.map((_, i) => i) } }, s.registry.shadow));
}

// ── outcomes ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function addSignal(context: PluginContext, s: State, signal: Omit<Signal, "t">) {
  const before = s.log.interactions.get(signal.id);
  if (!before) return false;
  const wasLabeled = s.log.labels(before).gains.some(g => g > 0);
  const ok = s.log.append({ t: "l", ...signal });
  if (ok && !wasLabeled && s.log.labels(before).gains.some(g => g > 0)) {
    s.newLabeled++;
    if (s.newLabeled >= TRAIN_AFTER_NEW) await queueTraining(context, s, "feedback");
    await autoPromote(context, s);
  }
  return ok;
}

const ACTIONS = new Set(["open", "read", "cite"]);

/** `content.used {action: open | read | cite, source_id, retrieval_id?, at?}`. */
async function used(context: PluginContext, payload: any) {
  const s = await state(context);
  if ((await settings(context, s)).mode === "off") return { applied: false, reason: "off" };
  const action = String(payload?.action ?? ""), source = String(payload?.source_id ?? "");
  if (!ACTIONS.has(action) || !source) return { applied: false, reason: "invalid" };
  const d = saltedHash(s.salt, `d:${source}`);
  const at = Number(payload?.at) || Date.now();
  return serial(s, async () => {
    const id = payload?.retrieval_id ? String(payload.retrieval_id) : s.log.attribute(d, at)?.id;
    if (!id || !s.log.interactions.get(id)?.c.some(c => c.d === d)) return { applied: false, reason: "not-attributed" };
    return { applied: await addSignal(context, s, { id, at, kind: action as Signal["kind"], d }) };
  });
}

/** Explicit judgment (`retrieval_feedback`): `{ retrievalId, relevant, complete, provenance, returned }`. */
async function feedback(context: PluginContext, payload: any) {
  const s = await state(context);
  if ((await settings(context, s)).mode === "off") return { applied: false, reason: "off" };
  const id = String(payload?.retrievalId ?? payload?.retrieval_id ?? "");
  const relevant = payload?.relevant ?? payload?.relevant_source_ids;
  if (!id || !Array.isArray(relevant)) return { applied: false, reason: "invalid" };
  const hash = (v: unknown) => saltedHash(s.salt, `d:${String(v)}`);
  return serial(s, async () => ({ applied: await addSignal(context, s, { id, at: Number(payload?.at) || Date.now(), kind: "judged",
    relevant: relevant.slice(0, 1000).map(hash), returned: Array.isArray(payload?.returned) ? payload.returned.slice(0, 1000).map(hash) : [],
    complete: payload?.complete === true, provenance: payload?.provenance === "user" ? "user" : "model" }) }));
}

/** Thumbs: `{ retrievalId, sourceId, vote: "up" | "down" | "none" }`. */
async function vote(context: PluginContext, payload: any) {
  const s = await state(context);
  if ((await settings(context, s)).mode === "off") return { applied: false, reason: "off" };
  const id = String(payload?.retrievalId ?? payload?.retrieval_id ?? ""), source = String(payload?.sourceId ?? payload?.source_id ?? "");
  const kind = payload?.vote === "up" ? "up" : payload?.vote === "down" ? "down" : payload?.vote === "none" ? "clear" : null;
  if (!id || !source || !kind) return { applied: false, reason: "invalid" };
  return serial(s, async () => ({ applied: await addSignal(context, s, { id, at: Date.now(), kind, d: saltedHash(s.salt, `d:${source}`) }) }));
}

// ── training (scheduled job) ─────────────────────────────────────────────────────────────────────────────────────

const holdout = (id: string) => createHash("sha256").update(id).digest()[0] % 5 === 0;

export function examples(log: Log): Example[] {
  const out: Example[] = [];
  for (const x of log.interactions.values()) {
    const { gains, negative } = log.labels(x);
    if (!gains.some(g => g > 0)) continue;
    out.push({ id: x.id, features: featurize(x.q, x.c), ranks: x.c.map(c => c.rank), gains, negative });
  }
  return out;
}

async function queueTraining(context: PluginContext, s: State, reason: string) {
  if (s.trainQueued) return;
  try {
    await context.call(SCHEDULER, "enqueue", { instance: INSTANCE, task: { kind: "train", queue: "jobs", payload: { reason } } });
    s.trainQueued = true;
  } catch (error) { context.log.warn(`training not queued: ${(error as Error).message}`); }
}

/** One training run inside the CPU budget: at most `budgetMs` of compute, in slices, at most half of one core. */
async function runTraining(context: PluginContext, reason: string, options: { abortAfter?: number } = {}): Promise<Run> {
  const s = await state(context);
  // One run at a time: a manual run waits for a scheduled one and then trains on everything.
  const previous = s.training;
  const current = previous.then(() => trainOnce(context, s, reason, options), () => trainOnce(context, s, reason, options));
  s.training = current.catch(() => undefined);
  return current;
}

async function trainOnce(context: PluginContext, s: State, reason: string, options: { abortAfter?: number }): Promise<Run> {
  const { budgetMs, mode } = await settings(context, s);
  const started = Date.now();
  if (mode === "off") return saveRun(context, { at: started, outcome: "waiting", reason: "off", ms: 0, cpuMs: 0, budgetMs });
  const all = examples(s.log);
  // Scheduled runs only when there is feedback the current models have not seen; a manual run always trains.
  if (reason !== "manual" && all.length === s.trainedOn)
    return saveRun(context, { at: started, outcome: "waiting", reason: "no-new-feedback", ms: 0, cpuMs: 0, budgetMs, have: all.length, need: all.length + 1 });
  const train_ = all.filter(e => !holdout(e.id)), test = all.filter(e => holdout(e.id));
  if (train_.length < MIN_TRAIN)
    return saveRun(context, { at: started, outcome: "waiting", reason: "not-enough-feedback", ms: Date.now() - started, cpuMs: 0, budgetMs, have: train_.length, need: MIN_TRAIN });
  let cpu = 0, slice = performance.now(), steps = 0;
  const SLICE_MS = 20;
  const result = await train(train_, {
    seed: train_.length,
    pace: async () => {
      if (options.abortAfter !== undefined && ++steps > options.abortAfter) throw new Error("training interrupted");
      const now = performance.now();
      if (now - slice < SLICE_MS) return true;
      cpu += now - slice;
      if (cpu >= budgetMs) return false;
      await new Promise(resolve => setTimeout(resolve, SLICE_MS));   // duty cycle: rest as long as we worked
      slice = performance.now();
      return true;
    },
  });
  cpu += performance.now() - slice;
  const cpuMs = Math.round(cpu);
  if (!result.epochs) return saveRun(context, { at: started, outcome: "budget", reason: "cpu-budget", ms: Date.now() - started, cpuMs, budgetMs });
  const servingWeights = weightsOf(s, s.registry.serving);
  const offline = { holdout: test.length, baseline: evaluate(null, test), model: evaluate(result.weights, test),
    serving: servingWeights ? evaluate(servingWeights, test) : null, sufficient: test.length >= MIN_HOLDOUT };
  const worse = offline.sufficient && offline.model.mrr < offline.baseline.mrr;
  return serial(s, async () => {
    const version = `m${s.registry.next}`;
    const info: VersionInfo = { version, createdAt: Date.now(), state: worse ? "rejected" : "shadow", featureSpec: FEATURE_SPEC,
      trainedOn: { searches: result.examples, epochs: result.epochs, stopped: result.stopped }, offline, ...(worse ? { reason: "worse-than-l1" } : { reason }) };
    // Model file first, then the registry: a kill in between leaves an unnamed file that the next start removes.
    writeAtomic(modelFile(s, version), JSON.stringify({ schema: "pkm.retrieval-adaptive.model/v1", version, featureSpec: FEATURE_SPEC, weights: result.weights }));
    await commitRegistry(context, s, r => {
      r.next++;
      r.versions[version] = info;
      if (!worse) {
        if (r.shadow && r.versions[r.shadow]) Object.assign(r.versions[r.shadow], { state: "retired", retiredAt: Date.now(), reason: "superseded" });
        r.shadow = version;
      }
    });
    s.newLabeled = 0;
    s.trainedOn = all.length;
    const run = await saveRun(context, { at: started, outcome: worse ? "rejected" : "trained", ...(worse ? { reason: "worse-than-l1" } : {}), version, ms: Date.now() - started, cpuMs, budgetMs });
    await autoPromote(context, s);
    return run;
  });
}

async function saveRun(context: PluginContext, run: Run): Promise<Run> {
  await context.store.commit({ changes: [{ key: "run", value: run }] });
  return run;
}

async function runJobs(context: PluginContext) {
  const s = await state(context);
  for (;;) {
    const { claimed } = await context.call<{ claimed: Array<{ task: { id: string; payload?: { reason?: string } }; leaseId: string }> }>(SCHEDULER, "claim",
      { instance: INSTANCE, worker: WORKER, queue: "jobs", leaseMs: 10 * 60_000 });
    if (!claimed.length) return;
    const [{ task, leaseId }] = claimed;
    s.trainQueued = false;
    try {
      const run = await runTraining(context, task.payload?.reason ?? "schedule");
      await context.call(SCHEDULER, "complete", { instance: INSTANCE, id: task.id, leaseId, outcome: "succeeded", result: { outcome: run.outcome, version: run.version ?? null } });
    } catch (error) {
      await saveRun(context, { at: Date.now(), outcome: "failed", reason: (error as Error).message.slice(0, 300), ms: 0, cpuMs: 0, budgetMs: 0 }).catch(() => undefined);
      await context.call(SCHEDULER, "complete", { instance: INSTANCE, id: task.id, leaseId, outcome: "failed", error: { message: (error as Error).message } });
    }
  }
}

// ── shadow evaluation, automatic promotion ───────────────────────────────────────────────────────────────────────

interface Online { searches: number; served: number; candidate: number; baseline: number }

/** On the same recorded searches with feedback: MRR of what was served, of `version` (shadow or served) and of L1. */
function online(s: State, version: string, as: "shadow" | "served"): Online {
  const out: Online = { searches: 0, served: 0, candidate: 0, baseline: 0 };
  for (const x of s.log.interactions.values()) {
    const ord = as === "shadow" ? (x.shadow?.v === version ? x.shadow.order : null) : (x.served.v === version ? x.served.order : null);
    if (!ord) continue;
    const { gains } = s.log.labels(x);
    if (!gains.some(g => g > 0)) continue;
    out.searches++;
    out.served += reciprocalRank(x.served.order, gains);
    out.candidate += reciprocalRank(ord, gains);
    out.baseline += reciprocalRank(x.c.map((_, i) => i), gains);
  }
  if (out.searches) { out.served /= out.searches; out.candidate /= out.searches; out.baseline /= out.searches; }
  return out;
}

async function autoPromote(context: PluginContext, s: State) {
  const shadow = s.registry.shadow;
  if (!shadow || (await settings(context, s)).mode !== "auto") return;
  const o = online(s, shadow, "shadow"), info = s.registry.versions[shadow];
  if (o.searches < MIN_SHADOW || o.candidate < o.served + PROMOTION_MARGIN) return;
  if (info.offline.sufficient && info.offline.model.mrr < info.offline.baseline.mrr) return;
  await promote(context, s, shadow, "auto");
}

// ── status (plain language in the Settings page) ─────────────────────────────────────────────────────────────────

async function status(context: PluginContext) {
  const s = await state(context);
  await s.queue;
  const { mode, budgetMs } = await settings(context, s);
  const r = s.registry;
  let labeled = 0, trainable = 0;
  for (const x of s.log.interactions.values()) if (s.log.labels(x).gains.some(g => g > 0)) { labeled++; if (!holdout(x.id)) trainable++; }
  // One in five searches is kept aside to test models, so more than MIN_TRAIN searches with feedback are needed.
  const needed = Math.max(MIN_TRAIN, labeled - trainable + MIN_TRAIN);
  const run = (await context.store.get<Run>("run")).value;
  const summary = mode === "off" ? "off" : r.serving ? "serving" : r.shadow ? "shadow"
    : Object.keys(r.versions).length ? "idle" : trainable < MIN_TRAIN ? "collecting" : "learning";
  const version = (v: VersionInfo) => ({ ...v, ...(v.state === "shadow" ? { online: online(s, v.version, "shadow") } : v.state === "serving" ? { online: online(s, v.version, "served") } : {}) });
  return {
    schema: "pkm.retrieval-adaptive.status/v1", mode, summary, budgetMs,
    collected: { searches: s.log.interactions.size, withFeedback: labeled, needed, retention: 2_000 },
    serving: r.serving, shadow: r.shadow, rollbackTo: r.serving ? (r.history.at(-1) ?? null) : null,
    gates: { minTrain: MIN_TRAIN, minHoldout: MIN_HOLDOUT, minShadow: MIN_SHADOW, margin: PROMOTION_MARGIN },
    versions: Object.values(r.versions).sort((a, b) => b.createdAt - a.createdAt).map(version),
    lastRun: run, privacy: { local: true, queryText: false, hashed: true },
  };
}

async function setMode(context: PluginContext, mode: unknown) {
  if (!MODES.includes(mode as Mode)) throw new Error("invalid: mode must be off, shadow or auto");
  await context.call("pkm.settings", "set", { key: `${context.id}/learningMode`, value: mode });
  const s = await state(context);
  s.settings = null;
}

async function forget(context: PluginContext) {
  const s = await state(context);
  await serial(s, async () => {
    s.log.forget();
    s.newLabeled = 0;
    const versions = Object.keys(s.registry.versions);
    await commitRegistry(context, s, r => Object.assign(r, emptyRegistry(), { next: r.next }));
    for (const v of versions) fs.rmSync(modelFile(s, v), { force: true });
    s.weights.clear();
    await context.store.commit({ changes: [{ key: "run", value: null }] });
  });
}

async function setupSchedule(context: PluginContext) {
  const sched = (method: string, params: object = {}) => context.call(SCHEDULER, method, { instance: INSTANCE, ...params });
  await sched("create", { template: "job-queue", overrides: { maxConcurrent: 1 } });
  await sched("putSchedule", { schedule: { name: "train", everyMs: TRAIN_EVERY_MS, catchUp: "latest", task: { kind: "train", queue: "jobs", payload: { reason: "schedule" } } } });
  await sched("watch", { states: ["ready"] });
  await runJobs(context);
}

export default definePlugin({
  async activate(context) {
    await state(context);
    try { await setupSchedule(context); }
    catch (error) { context.log.warn(`training schedule not set: ${(error as Error).message}`); }
  },
  async onScheduler(event, context) {
    if (event.instance === INSTANCE && event.to === "ready") await runJobs(context);
  },
  events: {
    "content.used": (event, context) => used(context, event.payload),
    "retrieval.searched": (event, context) => searched(context, event.payload),
    "retrieval.feedback": (event, context) => feedback(context, { ...event.payload, retrievalId: event.payload?.retrieval_id, relevant: event.payload?.relevant_source_ids }),
  },
  capabilities: {
    "pkm.retrieval.reranker": {
      /** `{ retrievalId, query, route, limit?, intent?, candidates }` → `{ apply, order, model }`: the serving model's order (or none). */
      rerank: (params, context) => rerank(context, params),
      feedback: (params, context) => feedback(context, params),
      vote: (params, context) => vote(context, params),
      used: (params, context) => used(context, params),
      status: (_params, context) => status(context),
    },
    "pkm.retrieval-adaptive": {
      status: (_params, context) => status(context),
      setMode: async (params, context) => { await setMode(context, params?.mode); return status(context); },
      /** Run a training job now (through the scheduler when it is available). */
      train: async (_params, context) => {
        const run = await runTraining(context, "manual");
        return { run, status: await status(context) };
      },
      promote: async (params, context) => { const s = await state(context); await serial(s, () => promote(context, s, String(params?.version ?? ""), "manual")); return status(context); },
      rollback: async (_params, context) => { const s = await state(context); await serial(s, () => rollback(context, s)); return status(context); },
      forget: async (_params, context) => { await forget(context); return status(context); },
    },
  },
});

/** For tests: one training run with an injected interruption. */
export const testing = { runTraining, examples, state, open: async (context: PluginContext) => { const s = open(context); states.set(context, s); return s; } };
