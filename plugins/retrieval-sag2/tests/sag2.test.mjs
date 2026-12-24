import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import definition, { extractTarGz, slice, verified } from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "../pkm-plugin.json"), "utf8"));
const ID = "pkm.retrieval-sag2";
// The Router (PKM core, with the multi-hop route) from a built PKM checkout.
const routerDir = process.env.PKM_REPO ? path.join(path.resolve(process.env.PKM_REPO), "plugins/retrieval") : null;
const hasRouter = !!routerDir && fs.existsSync(path.join(routerDir, "dist/index.js"))
  && JSON.parse(fs.readFileSync(path.join(routerDir, "pkm-plugin.json"), "utf8")).contributes?.settings?.some(s => s.key === "multiHop");

const doc = (kind, name, title, body) => ({ skill_id: `${kind}:${name}`, source_id: `pkm://${kind}s/${name}.md`, source_revision: "r1",
  source_uri: `pkm://${kind}s/${name}.md`, content_type: kind, content_hash: `h-${name}`, title, description: "", body, metadata: {}, provenance: { provider: "pkm" }, read_only: false });
const DOCS = [
  doc("note", "QuickBack", "QuickBack inference", "# QuickBack\n\nThe QuickBack model is served by the DLIS docker image.\n\n## Latency\n\nThe p95 latency is 40 ms.\n"),
  doc("skill", "dlis-image", "DLIS image verification", "# Verify\n\nBefore upload, verify the DLIS docker image archive and the runtime.\n"),
  doc("note", "Bread", "Kitchen", "# Bread\n\nBake bread with flour and yeast.\n"),
];

function knowledge(documents) {
  const corpus = new Map(documents.map(d => [d.skill_id, d]));
  return { corpus, stub: { documents: params => {
    const all = [...corpus.values()], offset = params.cursor ? Number(params.cursor) : 0;
    return { corpusRevision: `rev-${corpus.size}`, documents: all.slice(offset, offset + 2), next: offset + 2 < all.length ? String(offset + 2) : null };
  } } };
}

async function setup(t, { plugins = [], stubs = {} } = {}) {
  const k = knowledge(DOCS);
  const host = await createTestHost([{ manifest, definition }, ...plugins], { "pkm.knowledge": k.stub, ...stubs });
  t.after(() => host.dispose());
  const backend = (method, params = {}) => host.call("pkm.retrieval.backend", method, params, undefined, { provider: ID });
  const useTestModel = () => fs.writeFileSync(path.join(host.dataDir(ID), "config.json"), JSON.stringify({ model: "pkm-test-lexical" }));
  return { host, k, backend, useTestModel };
}

test("status: off without a model, then a test model builds generations that answer the multi-hop route with PKM L1 / L2 ids", async t => {
  const { backend, useTestModel, k, host } = await setup(t);
  let s = await backend("status");
  assert.deepEqual([s.level, s.state, s.ready, s.routes, s.needs], ["sag2", "no-model", false, [], "model"]);
  assert.deepEqual([s.upstream.project, s.upstream.commit.slice(0, 7), s.upstream.license], ["SAG2 (Zleap-AI/SAG-Benchmark)", "bb7f827", "MIT"]);
  useTestModel();
  s = await backend("status");
  assert.equal(s.state, "not-built");
  s = await backend("rebuild");
  assert.deepEqual([s.state, s.ready, s.routes, s.documents, s.generation], ["ready", true, ["multi-hop"], 3, 1]);
  assert.equal(s.performance.shadow.searches, 0);
  // Only the multi-hop route.
  const other = await backend("search", { query: "docker", route: "lexical" });
  assert.deepEqual([other.ok, other.code], [false, "route-unavailable"]);
  const r = await backend("search", { query: "verify the DLIS docker image", route: "multi-hop", mode: "parallel", limit: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.hits[0].skill_id, "skill:dlis-image");
  const p = r.hits[0].passages[0];
  assert.equal(p.id, `skill:dlis-image#${p.start}-${p.end}`);
  assert.deepEqual(slice(DOCS[1].body).map(x => [x.start, x.end]).find(([a, b]) => a === p.start && b === p.end), [p.start, p.end]);
  assert.deepEqual([r.hits[0].evidence.match, r.hits[0].snippets[0].passage], ["multi-hop", p.id]);
  // Stage: the Router's seeds come first even without shared words.
  const staged = await backend("search", { query: "verify docker", route: "multi-hop", mode: "stage", seeds: ["note:Bread"] });
  assert.ok(staged.hits.some(h => h.skill_id === "note:Bread"));
  // Shadow: nothing returned, one record (query hashed, no text by default).
  const shadow = await backend("search", { query: "docker image", route: "multi-hop", mode: "shadow", served: ["note:QuickBack"], retrievalId: "r-1" });
  assert.deepEqual([shadow.ok, shadow.shadow, shadow.hits], [true, true, []]);
  const log = fs.readFileSync(path.join(host.dataDir(ID), "shadow.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
  assert.equal(log.length, 1);
  assert.equal(log[0].querySha256, createHash("sha256").update("docker image").digest("hex"));
  assert.equal(log[0].query, undefined);
  assert.deepEqual([log[0].retrievalId, log[0].served, log[0].overlap10 + log[0].new10], ["r-1", ["note:QuickBack"], log[0].sag2.length]);
  assert.equal((await backend("status")).performance.shadow.searches, 1);
  // The next generation sees a change; two are kept and the previous one can be activated again.
  k.corpus.set("note:New", doc("note", "New", "New note", "# Docker\n\nA new docker note.\n"));
  s = await backend("rebuild");
  assert.deepEqual([s.generation, s.documents, s.generations.map(g => [g.id, g.state])], [2, 4, [[1, "previous"], [2, "active"]]]);
  s = await backend("activate", { generation: 1 });
  assert.deepEqual([s.generation, s.documents], [1, 3]);
  // Cleanup lists what it keeps, with sizes.
  const plan = await host.call("pkm.cleanup", "plan", {}, undefined, { provider: ID });
  assert.deepEqual(plan.items.map(i => i.id), ["models", "index", "upstream"]);
  assert.ok(plan.items.find(i => i.id === "index").bytes > 0);
});

test("setup: steps are declared and report what is missing before anything is downloaded", async t => {
  const { host } = await setup(t, { stubs: { "pkm.environments": { list: () => ({ environments: [] }) }, "pkm.permissions": { list: () => ({ devices: { gpu: { available: true, granted: false } } }) } } });
  const s = await host.call("pkm.setup", "status", {}, undefined, { provider: ID });
  const steps = Object.fromEntries((s.steps ?? s).map(x => [x.id, x]));
  assert.deepEqual(Object.keys(steps), ["python", "source", "gpu", "index"]);
  assert.deepEqual([steps.python.state, steps.source.state, steps.index.state], ["todo", "todo", "blocked"]);
  assert.deepEqual(steps.source.choices.map(c => c.id), ["qwen3-reranker-06b", "qwen3-reranker-4b"]);
  assert.equal(fs.existsSync(path.join(host.dataDir(ID), "models")), false);
});

test("downloads: published checksums are enforced and the upstream archive keeps only the SAG2 scripts and licence", async t => {
  const dir = fs.mkdtempSync(path.join(here, ".scratch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = (name, body) => {
    const h = Buffer.alloc(512);
    h.write(name, 0); h.write("0000644\0", 100); h.write(body.length.toString(8).padStart(11, "0") + "\0", 124); h.write("0", 156);
    return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - body.length % 512) % 512)]);
  };
  const tar = Buffer.concat([entry("top/LICENSE", "MIT"), entry("top/sag2/scripts/sag2.py", "print(1)"), entry("top/sag2/results/big.json", "{}"), entry("top/../evil", "x"), Buffer.alloc(1024)]);
  fs.writeFileSync(path.join(dir, "a.tar.gz"), zlib.gzipSync(tar));
  assert.equal(extractTarGz(path.join(dir, "a.tar.gz"), path.join(dir, "out"), ["LICENSE", "sag2/scripts/"]), 2);
  assert.deepEqual(fs.readdirSync(path.join(dir, "out")).sort(), ["LICENSE", "sag2"]);
  assert.equal(fs.existsSync(path.join(dir, "out/sag2/results")), false);
  fs.writeFileSync(path.join(dir, "f"), "hello");
  const sha = createHash("sha256").update("hello").digest("hex");
  assert.equal(verified(path.join(dir, "f"), { bytes: 5, sha256: sha }), true);
  assert.equal(verified(path.join(dir, "f"), { bytes: 5, sha256: "0".repeat(64) }), false);
});

test("Router: shadow (default) only records after the answer; stage fuses SAG2's expansion and badges it multi-hop", { skip: !hasRouter && "needs PKM_REPO with the multi-hop Router" }, async t => {
  const settings = new Map();
  const router = { manifest: JSON.parse(fs.readFileSync(path.join(routerDir, "pkm-plugin.json"), "utf8")), definition: (await import(path.join(routerDir, "dist/index.js"))).default };
  const lexical = { manifest: { schema: "pkm.plugin/v3", id: "t.bm25", name: "t", description: "t", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
    provides: { capabilities: { "pkm.retrieval.backend": { major: 1, multi: true } } }, files: {} },
  definition: { capabilities: { "pkm.retrieval.backend": {
    status: () => ({ backend: "bm25", level: "bm25", ready: true, routes: ["lexical"], documents: 3 }),
    search: () => ({ ok: true, hits: [{ ...DOCS[0], score: 2 }] }) } } } };
  const { backend, useTestModel, host } = await setup(t, { plugins: [router, lexical], stubs: { "pkm.settings": {
    get: ({ key, default: fallback }) => ({ key, value: settings.has(key) ? settings.get(key) : fallback }),
    set: ({ key, value }) => { settings.set(key, value); return { key, value, changed: true }; } } } });
  useTestModel();
  await backend("rebuild");
  let r = await host.call("pkm.retrieval", "search", { query: "verify the DLIS docker image", route: "lexical" });
  assert.deepEqual(r.hits.map(h => h.skill_id), ["note:QuickBack"]);
  assert.deepEqual([r.multi_hop.mode, r.multi_hop.providers], ["shadow", [ID]]);
  const log = path.join(host.dataDir(ID), "shadow.jsonl");
  for (let i = 0; i < 100 && !fs.existsSync(log); i++) await new Promise(x => setTimeout(x, 20));
  assert.deepEqual(JSON.parse(fs.readFileSync(log, "utf8").trim()).served, ["note:QuickBack"]);
  settings.set("pkm.retrieval/multiHop", "stage");
  r = await host.call("pkm.retrieval", "search", { query: "verify the DLIS docker image", route: "lexical" });
  const sag = r.hits.find(h => h.skill_id === "skill:dlis-image");
  assert.deepEqual([sag?.sources, r.multi_hop.used], [["multi-hop"], [ID]]);
  const card = (await host.call("pkm.retrieval", "router", {})).methods.find(m => m.id === "sag2");
  assert.deepEqual([card.kind, card.multiHopMode, card.serving, card.upstream.commit.slice(0, 7)], ["multi-hop", "stage", true, "bb7f827"]);
});

// Opt-in: the real Python helper with upstream SAG2 and a local model (SAG2_E2E_PYTHON, SAG2_E2E_UPSTREAM = a checkout,
// SAG2_E2E_MODEL = a Qwen3-Reranker folder or "lexical"), started through pkm.process like in PKM.
const e2e = process.env.SAG2_E2E_PYTHON && process.env.SAG2_E2E_UPSTREAM && process.env.SAG2_E2E_MODEL;
test("e2e: upstream SAG2 in the Python helper builds and answers with PKM ids", { skip: !e2e && "set SAG2_E2E_PYTHON / _UPSTREAM / _MODEL", timeout: 600_000 }, async t => {
  const { backend, host } = await setup(t, { stubs: { "pkm.permissions": { list: () => ({ devices: { gpu: { available: true, granted: true } } }) } } });
  const data = host.dataDir(ID), commit = manifest.description && "bb7f82751ba1576219f9d9ebd021128603d130c3";
  fs.mkdirSync(path.join(data, "upstream"), { recursive: true });
  fs.symlinkSync(path.resolve(process.env.SAG2_E2E_UPSTREAM), path.join(data, "upstream", commit));
  const model = process.env.SAG2_E2E_MODEL === "lexical" ? "lexical" : "qwen3-reranker-06b";
  if (model !== "lexical") {
    fs.mkdirSync(path.join(data, "models"), { recursive: true });
    fs.symlinkSync(path.resolve(process.env.SAG2_E2E_MODEL), path.join(data, "models", model));
  }
  fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ model, python: process.env.SAG2_E2E_PYTHON, device: "gpu" }));
  if (model !== "lexical") fs.writeFileSync(path.join(data, "models", model, ".verified"), "{}");
  const s = await backend("rebuild");
  assert.deepEqual([s.state, s.ready, s.documents], ["ready", true, 3], s.error ?? s.message);
  const r = await backend("search", { query: "verify the DLIS docker image before upload", route: "multi-hop", mode: "parallel" });
  assert.equal(r.ok, true);
  assert.ok(r.hits.some(h => h.skill_id === "skill:dlis-image"), JSON.stringify(r.hits.map(h => h.skill_id)));
  assert.match(r.hits[0].passages[0].id, /^(skill|note):.+#\d+-\d+$/);
  const after = await backend("status");
  assert.equal(after.runtime.running, true);
});
