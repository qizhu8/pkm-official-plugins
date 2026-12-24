import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import definition, { Pace, plan, progressWords, readyWords, unitOf } from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "../pkm-plugin.json"), "utf8"));
const ID = "pkm.retrieval-graphrag";
// The router is a PKM core plugin: from a built PKM checkout (PKM_REPO).
const routerDir = process.env.PKM_REPO ? path.join(path.resolve(process.env.PKM_REPO), "plugins/retrieval") : path.join(here, "../../retrieval");
const hasRouter = fs.existsSync(path.join(routerDir, "dist/index.js")) && fs.existsSync(path.join(routerDir, "../settings/dist/index.js"));
const python3 = (() => { try { execFileSync("python3", ["-c", "pass"]); return true; } catch { return false; } })();

const doc = (kind, name, title, body, extra = {}) => ({
  skill_id: `${kind}:${name}`, source_id: `pkm://${kind}s/${name}.md`, source_revision: "r1", source_uri: `pkm://${kind}s/${name}.md`,
  content_type: kind, content_hash: `h-${name}`, title, description: "", body, metadata: {}, provenance: { provider: "pkm" }, read_only: false, ...extra,
});
const DOCS = [
  doc("note", "Research/Retrieval", "Retrieval notes", "Generative Retrieval maps queries to Docids. ColBERT and Dense Retrieval are baselines. 生成式检索 用 文档标识。"),
  doc("note", "Research/Continual", "Continual learning", "Continual Learning avoids Catastrophic Forgetting; Replay and Adapters help Generative Retrieval too."),
  doc("skill", "Coding/Profile", "Profile inference", "Profile the CUDA Kernel with Nsight; Batching and Padding change Throughput."),
  doc("note", "Private/Hidden", "Hidden note", "Generative Retrieval secret", { visibility: "hidden" }),
];

function knowledge(documents) {
  const corpus = new Map(documents.map(d => [d.skill_id, d]));
  return {
    corpus,
    stub: {
      documents: params => {
        const all = [...corpus.values()].filter(d => !params.kinds || params.kinds.includes(d.content_type)), offset = params.cursor ? Number(params.cursor) : 0;
        return { corpusRevision: `rev-${corpus.size}`, documents: all.slice(offset, offset + 2), next: offset + 2 < all.length ? String(offset + 2) : null };
      },
    },
  };
}

const LOCAL = { llm: { baseUrl: "http://127.0.0.1:18126/v1", model: "qwen3-4b-instruct-2507" }, embedding: { baseUrl: "http://127.0.0.1:18127/v1", model: "qwen3-embedding-0.6b" } };

async function setup(t, { documents = DOCS, env = {}, plugins = [] } = {}) {
  const old = {};
  for (const [k, v] of Object.entries(env)) { old[k] = process.env[k]; process.env[k] = v; }
  const k = knowledge(documents);
  const host = await createTestHost([{ manifest, definition }, ...plugins], { "pkm.knowledge": k.stub });
  t.after(async () => { await host.dispose(); for (const [key, v] of Object.entries(old)) if (v === undefined) delete process.env[key]; else process.env[key] = v; });
  const gr = (method, params = {}) => host.call("pkm.retrieval-graphrag", method, params);
  const backend = (method, params = {}) => host.call("pkm.retrieval.backend", method, params, undefined, { provider: ID });
  return { host, k, gr, backend };
}

const until = async (check, ms = 20_000, label = "") => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out ${label}`);
    await new Promise(r => setTimeout(r, 50));
  }
};
let lastStatus = null;
const ready = (backend, label = "ready") => until(async () => { const s = lastStatus = await backend("status"); return s.state === "ready" ? s : null; }, 20_000, label).catch(e => { throw new Error(`${e.message}: ${JSON.stringify(lastStatus)?.slice(0, 600)}`); });

test("lifecycle words, units and the pace", () => {
  assert.equal(unitOf("extract", 579, null), "chunks");
  assert.equal(unitOf("extract", 2949, 579), "descriptions", "upstream's summarize loop reuses extract_graph's workflow");
  assert.equal(unitOf("reports", 104, 579), "communities");
  const b = { generation: 1, reason: "initial", since: 0, phase: "extract", done: 120, total: 579, unit: "chunks", chunks: 579, etaMs: 40 * 60_000, rate: 0.2 };
  assert.equal(progressWords(b).en, "Building graph: extracting entities 120 / 579 chunks · about 40 min left");
  assert.match(progressWords(b)["zh-hans"], /抽取实体 120 \/ 579 个分块 · 约剩 40 分钟/);
  assert.match(readyWords(3, { entities: 1599, relationships: 1274, communities: 104 }, "shadow").en, /1,599 nodes \/ 1,274 edges · 104 communities · shadow/);
  const p = new Pace(1);
  p.observe(0, 0); p.observe(10, 10_000);
  assert.equal(p.eta(20), 20_000);
  assert.deepEqual(plan(3_200 * 100, 10), { chunks: 100, seconds: 1000 });
});

test("off until a model is chosen: the Router sees a GraphRAG card that serves no route", async t => {
  const { backend, gr } = await setup(t);
  const s = await backend("status");
  assert.equal(s.level, "graphrag");
  assert.equal(s.state, "no-model");
  assert.equal(s.needs, "model");
  assert.deepEqual(s.routes, []);
  assert.equal(s.upstream.version, "3.3.0");
  assert.equal(s.upstream.url, "https://github.com/microsoft/graphrag");
  const r = await backend("search", { query: "x", route: "graph" });
  assert.equal(r.ok, false);
  assert.equal(r.code, "no-model");
  assert.equal((await gr("overview")).config.serving, "shadow");
});

test("builds through the adapter, serves graph search with PKM ids, stays in shadow until turned on", { skip: !python3 && "needs python3" }, async t => {
  const { backend, gr, host } = await setup(t);
  await gr("configure", { python: "python3", fake: true, ...LOCAL });
  await gr("build", { action: "start" });
  const s = await ready(backend);
  assert.deepEqual(s.routes, ["graph"], "shadow: not offered to the Router's semantic route");
  assert.equal(s.documents, 3, "the hidden note never enters the graph");
  assert.ok(s.graph.nodes > 0 && s.graph.communities > 0);
  const input = fs.readFileSync(path.join(host.dataDir(ID), "graph/gen-000001/input/docs.jsonl"), "utf8");
  assert.doesNotMatch(input, /secret/);
  assert.match(input, /"id": ?"note:Research\/Retrieval@[0-9a-f]{8}"/);

  const shadow = await backend("search", { query: "Generative Retrieval", route: "semantic" });
  assert.equal(shadow.code, "shadow");
  const r = await backend("search", { query: "Generative Retrieval Docids", route: "graph", limit: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.hits[0].skill_id, "note:Research/Retrieval");
  assert.equal(r.hits[0].source_uri, "pkm://notes/Research/Retrieval.md");
  assert.ok(r.hits.every(h => h.skill_id !== "note:Private/Hidden"));
  const scoped = await backend("search", { query: "Generative Retrieval", route: "graph", kinds: ["skill"] });
  assert.ok(scoped.hits.every(h => h.content_type === "skill"));

  await gr("configure", { serving: "on" });
  assert.deepEqual((await backend("status")).routes, ["graph", "semantic"]);
  assert.equal((await backend("search", { query: "Continual Learning", route: "semantic" })).ok, true);

  const tool = await host.callTool(ID, "graphrag_search", { query: "Generative Retrieval", mode: "global" });
  assert.match(tool.content[0].text, /Themes: /);
  assert.match(tool.content[0].text, /Sources:\n(- .*\n)*- Retrieval notes \(pkm:\/\/notes\/Research\/Retrieval\.md\)/);
  assert.match(tool.content[0].text, /Microsoft GraphRAG 3\.3\.0/);
  const { communities } = await gr("communities", { limit: 5 });
  assert.ok(communities.length > 0);
  const { community } = await gr("community", { community: communities[0].id });
  assert.ok(community.documents.length > 0);
  const { entity } = await gr("entity", { title: "Generative" });
  assert.ok(entity.documents.includes("note:Research/Retrieval"));
});

test("Pause keeps every model answer; Resume continues from upstream's cache; a restart resumes by itself", { skip: !python3 && "needs python3" }, async t => {
  const many = Array.from({ length: 12 }, (_, i) => doc("note", `N${i}`, `Note ${i}`, `Alpha${i} Beta${i} Gamma${i} `.repeat(60)));
  const { backend, gr, host } = await setup(t, { documents: many, env: { PKM_GRAPHRAG_FAKE_DELAY_MS: "40" } });
  await gr("configure", { python: "python3", fake: true, ...LOCAL });
  await gr("build", { action: "start" });
  const running = await until(async () => { const s = await backend("status"); return s.building?.phase === "extract" && s.building.done >= 8 ? s : null; });
  assert.match(running.message, /^Building graph: extracting entities \d+ \/ \d+ chunks/);
  assert.equal(running.operation.phase, "extract");
  await gr("build", { action: "pause" });
  const paused = await until(async () => { const s = await backend("status"); return s.state === "paused" ? s : null; });
  assert.ok(paused.paused.done >= 8);
  assert.ok(paused.checkpoint.bytes > 0, "the cache holds the answers so far");

  // A restart does not continue a paused build...
  await host.restartPlugin(ID);
  assert.equal((await backend("status")).state, "paused");
  // ...Resume does, without asking the model again for what it already answered.
  await gr("build", { action: "resume" });
  await ready(backend, "after resume");
  const o = await gr("overview");
  assert.ok(o.current.cachedCalls >= 5, `resumed from the cache (${o.current.cachedCalls} cached)`);
  assert.ok(o.current.llmCalls < o.current.counts.text_units);

  // An interrupted (not paused) build continues after a restart by itself (a fresh cache, so it takes a while).
  await gr("build", { action: "discard" });
  await gr("build", { action: "start" });
  await until(async () => (await backend("status")).building, 20_000, "second build");
  await host.restartPlugin(ID);
  await ready(backend, "after restart");
});

test("changes are batched into one update build; extraction is paid only for changed chunks; deleted notes leave the graph", { skip: !python3 && "needs python3" }, async t => {
  const { backend, gr, host, k } = await setup(t);
  await gr("configure", { python: "python3", fake: true, updateDelayMs: 60_000, ...LOCAL });
  await gr("build", { action: "start" });
  await ready(backend);
  k.corpus.set("note:Research/Retrieval", { ...k.corpus.get("note:Research/Retrieval"), body: "Generative Retrieval now uses Semantic Docids." });
  k.corpus.delete("skill:Coding/Profile");
  await host.emit("knowledge.changed", { kind: "note", path: "Research/Retrieval.md" });
  await host.emit("knowledge.changed", { kind: "skill", path: "Coding/Profile.md" });
  const s = await backend("status");
  assert.equal(s.pending.count, 2);
  assert.equal(s.generation, 1, "nothing rebuilt before the quiet period");
  await host.fireTimer(ID, "update");
  const after = await until(async () => { const x = await backend("status"); return x.generation === 2 && x.state === "ready" ? x : null; });
  assert.equal(after.documents, 2);
  assert.equal(after.pending, null);
  const o = await gr("overview");
  assert.equal(o.current.llmCalls, 1, "only the changed note's chunk is extracted again");
  const r = await backend("search", { query: "Nsight CUDA Kernel", route: "graph" });
  assert.ok(r.hits.every(h => h.skill_id !== "skill:Coding/Profile"));
  assert.ok(fs.existsSync(path.join(host.dataDir(ID), "graph/gen-000001")), "the previous generation is kept");
  // Uninstall: the graph and the cache of model answers (text about the user's notes) go when the user ticks them.
  const plan = await host.call("pkm.cleanup", "plan", {}, undefined, { provider: ID });
  assert.ok(plan.items[0].bytes > 0);
  await host.call("pkm.cleanup", "purge", { items: ["graph"] }, undefined, { provider: ID });
  assert.equal(fs.existsSync(path.join(host.dataDir(ID), "graph")), false);
  assert.equal((await backend("status")).state, "not-built");
});

test("a real model server is reached only after the user allows its address (PKM's approvals)", { skip: !python3 && "needs python3" }, async t => {
  const { backend, gr, host } = await setup(t);
  await gr("configure", { python: "python3", ...LOCAL });
  await gr("build", { action: "start" });
  const s = await until(async () => { const x = await backend("status"); return x.state === "needs-permission" ? x : null; });
  assert.equal(s.needs, "permission");
  assert.ok(s.approval?.id);
  const pending = host.approvals("pending").find(a => a.id === s.approval.id);
  assert.match(JSON.stringify(pending), /127\.0\.0\.1:18126/);
  assert.match(JSON.stringify(pending), /127\.0\.0\.1:18127/);
  assert.equal(s.privacy, "this-computer");
});

test("the Router: a GraphRAG method card (Off → shadow), answers only once turned on", { skip: (!hasRouter && "needs PKM's plugins/retrieval built: set PKM_REPO") || (!python3 && "needs python3") }, async t => {
  const router = { manifest: JSON.parse(fs.readFileSync(path.join(routerDir, "pkm-plugin.json"), "utf8")), definition: (await import(path.join(routerDir, "dist/index.js"))).default };
  const bm25 = { manifest: { schema: "pkm.plugin/v3", id: "t.bm25", name: "t", description: "t", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
    provides: { capabilities: { "pkm.retrieval.backend": { major: 1, multi: true } } }, files: {} },
  definition: { capabilities: { "pkm.retrieval.backend": {
    status: () => ({ backend: "bm25", level: "bm25", ready: true, routes: ["lexical"], generation: 7 }),
    search: p => p.route !== "lexical" ? { ok: false, code: "route-unavailable", hits: [] }
      : { ok: true, generation: 7, hits: DOCS.filter(d => d.visibility !== "hidden" && d.body.includes("Nsight")).map(d => ({ ...d, score: 2, snippets: [] })) },
  } } } };
  const settingsDir = path.join(routerDir, "../settings");
  const settings = { manifest: JSON.parse(fs.readFileSync(path.join(settingsDir, "pkm-plugin.json"), "utf8")), definition: (await import(path.join(settingsDir, "dist/index.js"))).default };
  const { host, gr, backend } = await setup(t, { plugins: [router, settings, bm25] });
  const card = async () => (await host.call("pkm.retrieval", "router", {})).methods.find(m => m.id === "graphrag");
  let c = await card();
  assert.equal(c.installed, true);
  assert.equal(c.worker.state, "off", "no model chosen");
  assert.equal(c.worker.action, "choose-model");
  await gr("configure", { python: "python3", fake: true, ...LOCAL });
  await gr("build", { action: "start" });
  await ready(backend);
  c = await card();
  assert.equal(c.worker.state, "shadow");
  assert.match(c.label, /GraphRAG \(Microsoft GraphRAG 3\.3\.0\)/);
  assert.match(c.model.name, /Microsoft GraphRAG 3\.3\.0 · qwen3-4b-instruct-2507/);
  let r = await host.call("pkm.retrieval", "search", { query: "Generative Retrieval Nsight", route: "hybrid" });
  assert.ok(!r.hits.some(h => h.skill_id === "note:Research/Retrieval"), "shadow: not in the answers");
  await gr("configure", { serving: "on" });
  await new Promise(res => setTimeout(res, 2_100));   // the Router caches backend status for 2 s
  c = await card();
  assert.equal(c.worker.state, "ready");
  r = await host.call("pkm.retrieval", "search", { query: "Generative Retrieval Nsight", route: "hybrid" });
  assert.ok(r.hits.some(h => h.skill_id === "note:Research/Retrieval"), "on: fused next to keyword search");
  assert.ok(r.hits.some(h => h.skill_id === "skill:Coding/Profile"));
  await host.call("pkm.retrieval", "routerSet", { method: { id: "graphrag", enabled: false } });
  assert.equal((await card()).worker.state, "disabled");
});
