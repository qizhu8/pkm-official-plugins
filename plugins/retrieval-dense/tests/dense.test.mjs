import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import definition from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(here, "../pkm-plugin.json"), "utf8"));
const ID = "pkm.retrieval-dense";
// The router is a PKM core plugin: from a built PKM checkout (PKM_REPO).
const routerDir = process.env.PKM_REPO ? path.join(path.resolve(process.env.PKM_REPO), "plugins/retrieval") : path.join(here, "../../retrieval");
const hasRouter = fs.existsSync(path.join(routerDir, "dist/index.js"));
const python3 = (() => { try { execFileSync("python3", ["-c", "pass"]); return true; } catch { return false; } })();

const doc = (kind, name, title, body, extra = {}) => ({
  skill_id: `${kind}:${name}`, source_id: `pkm://${kind}s/${name}.md`, source_revision: "r1", source_uri: `pkm://${kind}s/${name}.md`,
  content_type: kind, content_hash: `h-${name}`, title, description: "", body, metadata: {}, provenance: { provider: "pkm" }, read_only: false, ...extra,
});
const DOCS = [
  doc("note", "Cars", "Garage notes", "# Garage\n\nThe automobile needs fresh oil.\n\n## Tyres\n\nRotate the wheels every spring.\n\n## Engine\n\nThe motor runs hot in summer; check the coolant.\n"),
  doc("note", "Cooking", "Kitchen", "# Recipes\n\nBake bread with flour, water and yeast.\n"),
  doc("skill", "Deploy", "Deploy a service", "# Deploy\n\nShip the release to production with the pipeline.\n"),
  doc("note", "Hidden", "Hidden note", "automobile automobile", { visibility: "hidden" }),
];

/** The tiny test model (format pkm-hash): feature hashing over words, with a synonym table so it "understands" paraphrases. */
function tinyModel(dir, synonyms = { vehicle: ["car", "automobile", "auto", "vehicle"], repair: ["repair", "fix", "maintenance", "service"], engine: ["engine", "motor"] }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ format: "pkm-hash", dimensions: 256, name: "Tiny test model" }));
  fs.writeFileSync(path.join(dir, "synonyms.json"), JSON.stringify(synonyms));
  fs.writeFileSync(path.join(dir, "README.md"), "---\nlicense: mit\n---\n# Tiny\n");
  return dir;
}

function knowledge(documents) {
  const corpus = new Map(documents.map(d => [d.skill_id, d]));
  const calls = [];
  return {
    corpus, calls,
    stub: {
      documents: params => {
        calls.push(params);
        // `under`: only documents below that Root folder (what pkm.knowledge does).
        const [area, ...rest] = String(params.under ?? "").split("/");
        const kind = { notes: "note", skills: "skill", papers: "research", scripts: "script" }[area];
        const below = d => !params.under || d.skill_id.startsWith(`${kind}:`) && (!rest.length || d.skill_id.slice(kind.length + 1).startsWith(`${rest.join("/")}/`));
        const all = [...corpus.values()].filter(below), offset = params.cursor ? Number(params.cursor) : 0;
        return { corpusRevision: `rev-${corpus.size}`, documents: all.slice(offset, offset + 2), next: offset + 2 < all.length ? String(offset + 2) : null };
      },
      document: ({ kind, path: p }) => ({ document: corpus.get(`${kind}:${p.replace(/\.md$/, "")}`) ?? null }),
    },
  };
}

async function setup(t, { documents = DOCS, plugins = [], stubs = {} } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-dense-test-"));
  const k = knowledge(documents);
  const host = await createTestHost([{ manifest, definition }, ...plugins], { "pkm.knowledge": k.stub, ...stubs });
  t.after(async () => { await host.dispose(); fs.rmSync(scratch, { recursive: true, force: true }); });
  const models = (method, params = {}) => host.call("pkm.retrieval.models", method, params);
  const backend = (method, params = {}) => host.call("pkm.retrieval.backend", method, params, undefined, { provider: ID });
  return { host, k, scratch, models, backend };
}

/** Import a folder, approving the folder permission the plugin asks for (as the user would in Settings). */
async function importApproved(host, models, folder, params = {}) {
  const first = await models("import", { path: folder, ...params });
  if (first.result.state !== "needs-approval") return first;
  assert.equal(first.result.approval.state, "pending");
  await host.decideApproval(first.result.approval.id, "approve");
  return models("import", { path: folder, ...params });
}

const until = async (check, ms = 10_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise(r => setTimeout(r, 25));
  }
};
const ready = backend => until(async () => { const s = await backend("status"); return s.ready && !s.building ? s : null; });

test("model packages: import asks for the folder, checks every file, registers with pkm.gc; damage is found; remove frees it", async t => {
  const { host, scratch, models } = await setup(t);
  const folder = tinyModel(path.join(scratch, "tiny"));
  const r = await importApproved(host, models, folder, { id: "tiny" });
  assert.deepEqual(host.permissions(ID)[0].filesystem, [{ path: folder, access: "ro" }]);
  const m = r.result;
  assert.deepEqual([m.id, m.format, m.dimensions, m.licence, m.pinned, m.verified, Object.keys(m.files).sort()],
    ["tiny", "pkm-hash", 256, "mit", false, true, ["README.md", "config.json", "synonyms.json"]]);
  assert.match(m.digest, /^[0-9a-f]{64}$/);
  const overview = r.overview;
  assert.equal(overview.status.state, "no-model");
  assert.match(overview.status.message, /Dense search is off/);
  assert.equal(overview.models[0].folder, path.join(overview.storage.folder, "tiny"));
  // The catalog follows the research: the delivered engine, the control, then experimental challengers (GTE cannot run yet).
  assert.deepEqual(overview.catalog.map(c => [c.id, c.tier, c.installed, !!c.unavailable]), [["multilingual-e5-small", "recommended", false, false],
    ["multilingual-e5-base", "control", false, false], ["bge-m3", "experimental", false, false], ["gte-multilingual-base", "experimental", false, true]]);
  assert.match(overview.catalog[0].why, /^pkm:\/\/notes\/Research\/PKM\/.*Handoff%202026-10-13$/);
  assert.match(overview.catalog[3].evidence.en, /MRR 0\.817.*8 validation samples/);
  const record = host.gcRecords(ID).find(g => g.path.endsWith("/models/tiny"));
  assert.ok(record && record.kind === "cache" && record.releasedAt === null, "the installed model is a pinned pkm.gc cache");
  assert.ok(host.gcRecords(ID).filter(g => g.kind === "temp").every(g => g.releasedAt !== null), "the staging folder is released");

  assert.equal((await models("verify", { id: "tiny" })).result.verified, true);
  fs.appendFileSync(path.join(overview.storage.folder, "tiny", "synonyms.json"), " ");
  const damaged = await models("verify", { id: "tiny" });
  assert.equal(damaged.result.verified, false);
  assert.match(damaged.result.problems[0], /^synonyms\.json: /);
  await assert.rejects(models("use", { id: "tiny" }), /failed its last check/);

  const removed = await models("remove", { id: "tiny" });
  assert.equal(removed.result.removed, true);
  assert.ok(removed.result.freedBytes > 0);
  assert.equal(fs.existsSync(path.join(overview.storage.folder, "tiny")), false);
  assert.notEqual(host.gcRecords(ID).find(g => g.path.endsWith("/models/tiny")).releasedAt, null);
  await assert.rejects(importApproved(host, models, path.join(scratch, "nothing-here")), /does not exist|cannot read|has no files/);
});

test("live state: downloaded but not in use says so; the index build is an operation with its steps and counts", async t => {
  const { host, scratch, models, backend } = await setup(t);
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  const off = await backend("status");
  assert.deepEqual([off.state, off.needs, off.downloaded.map(d => [d.id, d.inUse]), off.operation], ["no-model", "model", [["tiny", false]], null]);
  await models("use", { id: "tiny" });
  const s = await ready(backend);
  assert.deepEqual([s.state, s.needs, s.downloaded.map(d => [d.id, d.inUse])], ["ready", null, [["tiny", true]]]);
  // The Router (pkm.retrieval) follows these: phases, counts, the end.
  const ops = host.published.filter(e => e.topic === "retrieval.backend.operation" && e.publisher === ID).map(e => e.payload);
  assert.ok(ops.length >= 3, "start, the embed phase and the end are published");
  assert.deepEqual([ops[0].kind, ops[0].state, ops[0].phases.map(p => p.id)], ["build", "running", ["read", "prepare", "load", "embed"]]);
  const embed = ops.find(o => o.phase === "embed" && o.total);
  assert.ok(embed && embed.total > 0, "texts to embed are counted");
  const end = ops.at(-1);
  assert.deepEqual([end.state, end.phases.map(p => p.state)], ["succeeded", ["done", "skipped", "skipped", "done"]]);
  assert.equal((await backend("status")).operation, null);
});

test("dense search: generations embed documents and L2 sections, find paraphrases, update incrementally and roll back", async t => {
  const { host, k, scratch, models, backend } = await setup(t);
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  assert.deepEqual((await backend("status")).routes, [], "no model: the backend serves no route");
  await models("use", { id: "tiny" });
  let s = await ready(backend);
  assert.equal(s.state, "ready");
  assert.equal(s.generation, 1);
  assert.equal(s.documents, DOCS.length);
  assert.equal(s.sections, 3, "Garage has three Markdown sections; one-section documents only embed their head");
  assert.deepEqual(s.routes, ["semantic"]);
  assert.deepEqual(s.model, { id: "tiny", name: "Tiny test model", dimensions: 256, digest: s.model.digest, revision: null, pinned: false });

  // "car repair" shares no word with the Garage note ("automobile", "fix" … "maintenance"); the model maps them.
  let r = await backend("search", { query: "car motor", limit: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.hits[0].skill_id, "note:Cars");
  assert.ok(!r.hits.some(h => h.skill_id === "note:Hidden"), "hidden documents are never returned");
  const [best] = r.hits[0].passages;
  assert.equal(best.level, "l2-section");
  assert.equal(best.scope, "# Garage > ## Engine");
  assert.match(best.id, /^passage:[0-9a-f]{64}$/);
  assert.ok(r.hits[0].snippets[0].text.startsWith("## Engine"));
  assert.ok(r.hits[0].dense.section >= r.hits[0].dense.head, "a document scores its best unit (max-pool)");
  assert.deepEqual((await backend("search", { query: "car", kinds: ["skill"] })).hits.map(h => h.content_type), ["skill"]);
  assert.deepEqual((await backend("search", { query: "car", route: "lexical" })).code, "route-unavailable");
  const c = await backend("candidates", { query: "automobile", limit: 2 });
  assert.equal(c.schema, "pkm.retrieval-dense.candidates/v1");
  assert.deepEqual(Object.keys(c.candidates[0]).sort(), ["best_section", "content_type", "head_score", "rank", "score", "section_score", "skill_id", "source_id"]);

  // One note changes: generation 2 embeds only that note, every other unit is reused.
  k.corpus.set("note:Cooking", { ...k.corpus.get("note:Cooking"), body: "# Recipes\n\nService the vehicle after dinner.\n", source_revision: "r2" });
  await host.emit("knowledge.changed", { kind: "note", path: "Cooking.md", skillId: "note:Cooking" });
  s = await ready(backend);
  const g2 = s.generations.find(g => g.id === 2);
  assert.deepEqual([s.generation, g2.reason, g2.embedded, g2.reused], [2, "knowledge.changed", 1, s.generations.find(g => g.id === 1).units - 1]);
  assert.ok((await backend("search", { query: "car repair" })).hits.slice(0, 2).some(h => h.skill_id === "note:Cooking"));
  // Roll back to generation 1; a rebuild makes generation 3 from the corpus (all reused).
  s = await backend("activate", { generation: 1 });
  assert.deepEqual(s.generations.map(g => [g.id, g.state]), [[2, "previous"], [1, "active"]]);
  s = await backend("rebuild");
  assert.equal(s.generation, 3);
  assert.equal(s.generations[0].embedded, 1, "only the changed note is embedded again");
  assert.ok(host.gcRecords(ID).some(g => g.path.endsWith("/generations")), "index generations are registered with pkm.gc");

  // Turning dense search off keeps the package; removing the model drops its generations.
  await models("use", { id: null });
  assert.equal((await backend("status")).state, "no-model");
  assert.equal((await backend("search", { query: "car" })).code, "no-model");
  await models("remove", { id: "tiny" });
  assert.deepEqual((await backend("status")).generations, []);
});

test("root.changed: nothing outside the content areas; a changed or vanished folder is rescanned on its own", async t => {
  const { host, k, scratch, models, backend } = await setup(t);
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  await models("use", { id: "tiny" });
  let s = await ready(backend);
  // Build output or source trees outside the content areas never build; a changed folder is rescanned on its own.
  const asked = k.calls.length;
  await host.emit("root.changed", { resync: false, paths: [{ path: "packages/app/target", exists: true, directory: true, summary: true, changes: 4000 }] }, "kernel");
  assert.equal((await ready(backend)).generation, 1);
  k.corpus.set("note:Garage/Bikes", doc("note", "Garage/Bikes", "Bikes", "# Bikes\n\nOil the chain.\n"));
  await host.emit("root.changed", { resync: false, paths: [{ path: "notes/Garage", exists: true, directory: true }] }, "kernel");
  s = await until(async () => { const v = await backend("status"); return v.generation === 2 && !v.building ? v : null; });
  assert.deepEqual(k.calls.slice(asked), [{ kinds: ["note"], under: "notes/Garage" }]);
  assert.deepEqual([s.generations[0].embedded, s.documents], [1, DOCS.length + 1]);
  k.corpus.delete("note:Garage/Bikes");
  await host.emit("root.changed", { resync: false, paths: [{ path: "notes/Garage", exists: false, directory: false }] }, "kernel");
  s = await until(async () => { const v = await backend("status"); return v.generation === 3 && !v.building ? v : null; });
  assert.equal(s.documents, DOCS.length);
});

test("the Python helper speaks the JSON-lines protocol through pkm.process and embeds like the in-process model", { skip: !python3 && "python3 is not installed" }, async t => {
  const { host, scratch, models, backend } = await setup(t);
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  await models("use", { id: "tiny" });
  const inProcess = await ready(backend);
  const expected = await backend("search", { query: "automobile maintenance", limit: 3 });
  await models("configure", { python: "python3", hashInPython: true });
  const check = await models("check");
  assert.equal(check.ok, true, check.message);
  assert.match(check.versions.python, /^3\./);
  assert.equal(host.processes().filter(p => p.running).length, 1, "one long-lived helper");
  const viaPython = await backend("search", { query: "automobile maintenance", limit: 3 });
  assert.deepEqual(viaPython.hits.map(h => h.skill_id), expected.hits.map(h => h.skill_id));
  for (const [i, h] of viaPython.hits.entries()) assert.ok(Math.abs(h.score - expected.hits[i].score) < 1e-6);
  const rebuilt = await backend("rebuild");
  assert.deepEqual([rebuilt.generations[0].embedded, rebuilt.generations[0].reused], [0, inProcess.generations[0].units], "same model bundle: every vector is reused");
  // A Python that cannot load the model: the status says so in plain language and search answers "runtime-error".
  await models("configure", { python: path.join(scratch, "no-such-python") });
  const broken = await models("check");
  assert.equal(broken.ok, false);
  assert.equal((await backend("search", { query: "car" })).ok, false);
});

test("the Python folder is one global approval: the build waits (not failed), Allow resumes it by itself, a no pauses it without asking again", { skip: !python3 && "python3 is not installed" }, async t => {
  const { host, scratch, models, backend } = await setup(t);
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  await models("use", { id: "tiny" });
  const first = await ready(backend);
  // A Python outside the system folders (like ~/pkm-envs/pkm-dense/bin/python): the sandboxed model needs its folder.
  const env = path.join(scratch, "pkm-envs", "pkm-dense");
  fs.mkdirSync(path.join(env, "bin"), { recursive: true });
  fs.symlinkSync(execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim(), path.join(env, "bin/python"));
  await models("configure", { python: path.join(env, "bin/python"), hashInPython: true });
  await assert.rejects(backend("rebuild"), /needs your permission to use the Python in .*pkm-dense \(approval [0-9a-f]+\)/);
  let s = await backend("status");
  assert.equal(s.state, "needs-permission");
  assert.equal(s.error, null, "waiting for a permission is not a failed build");
  assert.equal(s.needs, "permission");
  assert.match(s.message, /^Dense retrieval needs your permission to use the Python in .*pkm-dense\. Keyword search answers meanwhile\.$/);
  assert.doesNotMatch(s.message, /\.\./);
  const [pending] = host.approvals("pending");
  assert.equal(s.approval.id, pending.id);
  assert.equal(pending.title, `Dense retrieval (local model) wants to use the Python in ${env}`);
  assert.equal(pending.detail.reason, `Run the embedding model with the Python in ${env}`);
  // Status polls and rebuilds do not pile up approvals.
  await backend("status");
  await backend("rebuild").catch(() => undefined);
  assert.equal(host.approvals("pending").length, 1);
  // The setup page's index step shows the same approval (Allow / Deny on the step), not "approve it in Activity".
  const setupStatus = await host.call("pkm.setup", "status", {}, undefined, { provider: ID });
  const index = setupStatus.steps.find(x => x.id === "index");
  assert.deepEqual([index.state, index.error.code, index.error.approval.id, index.error.remedy], ["failed", "needs-approval", pending.id, undefined]);

  // No: paused, no new approval on the next build; the status says so.
  await host.decideApproval(pending.id, "deny");
  await host.settle();
  await backend("rebuild").catch(() => undefined);
  s = await backend("status");
  assert.deepEqual([s.state, s.approval.state], ["needs-permission", "denied"]);
  assert.match(s.message, /^You did not allow Dense retrieval to use the Python in /);
  assert.equal(host.approvals("pending").length, 0);

  // Ask again → Allow: the index build goes on by itself (nobody clicks Rebuild).
  const again = await host.renewApproval(pending.id);
  await host.decideApproval(again.id, "approve");
  s = await until(async () => { const x = await backend("status"); return x.state === "ready" && x.generation > first.generation ? x : null; });
  assert.ok(s, "resumed after the approval");
  assert.deepEqual([s.approval, s.error, s.runtime.running], [null, null, true]);
});

test("download: asks for network access, refuses files that differ from the published checksums and cleans up", async t => {
  const server = http.createServer((req, res) => { res.writeHead(200); res.end("not the real model"); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { host, models } = await setup(t);
  await models("configure", { baseUrl: base });
  const asked = await models("install", { model: "multilingual-e5-small" });
  assert.equal(asked.result.state, "needs-approval");
  assert.match(asked.result.reason, /Download Multilingual E5 Small \(\d+ MB, licence MIT\)/);
  await host.decideApproval(asked.result.approval.id, "approve");
  const started = await models("install", { model: "multilingual-e5-small" });
  assert.equal(started.result.state, "running");
  const job = await until(async () => (await models("list")).jobs.find(j => j.id === "multilingual-e5-small" && j.state !== "running"));
  assert.equal(job.state, "failed");
  assert.match(job.error, /size or checksum differs/);
  assert.deepEqual((await models("list")).models, []);
  assert.ok(host.gcRecords(ID).filter(g => g.kind === "temp").every(g => g.releasedAt !== null && !fs.existsSync(g.path)));
  await assert.rejects(models("install", { model: "unknown" }), /not in the model catalog/);
  await assert.rejects(models("configure", { baseUrl: "http://example.com" }), /https/);
});

test("router: route lexical | dense | hybrid per query, auto default, fallback to keyword search without a model, learning hooks", { skip: !hasRouter && "needs PKM's plugins/retrieval built: set PKM_REPO" }, async t => {
  const router = { manifest: JSON.parse(fs.readFileSync(path.join(routerDir, "pkm-plugin.json"), "utf8")), definition: (await import(path.join(routerDir, "dist/index.js"))).default };
  // A lexical (bm25-level) backend that knows only literal words: "car" finds nothing, "deploy" finds the skill.
  const lexicalHit = d => ({ ...d, score: 2, snippets: [] });
  const bm25 = { manifest: { schema: "pkm.plugin/v3", id: "t.bm25", name: "t", description: "t", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
    provides: { capabilities: { "pkm.retrieval.backend": { major: 1, multi: true } } }, files: {} },
  definition: { capabilities: { "pkm.retrieval.backend": {
    status: () => ({ backend: "bm25", level: "bm25", ready: true, routes: ["lexical"], generation: 7 }),
    search: p => p.route !== "lexical" ? { ok: false, code: "route-unavailable", hits: [] }
      : { ok: true, generation: 7, hits: DOCS.filter(d => d.visibility !== "hidden" && p.query.toLowerCase().split(/\s+/).some(w => d.body.toLowerCase().includes(w))).map(lexicalHit) },
  } } } };
  const { host, scratch, models, backend } = await setup(t, { plugins: [router, bm25] });
  const search = params => host.call("pkm.retrieval", "search", params);

  let r = await search({ query: "car" });
  assert.deepEqual([r.requested_route, r.route, r.semantic_status], ["auto", "lexical", "off"], "auto without a model is keyword search");
  r = await search({ query: "deploy", route: "dense" });
  assert.deepEqual([r.ok, r.route, r.semantic_status, r.fallback?.to, r.hits.map(h => h.skill_id)], [true, "dense", "fallback", "lexical", ["skill:Deploy"]]);
  r = await search({ query: "deploy", route: "hybrid" });
  assert.deepEqual([r.semantic_status, r.fallback?.from, r.hits.map(h => h.skill_id)], ["fallback", "hybrid", ["skill:Deploy"]]);
  assert.deepEqual((await search({ query: "deploy", route: "semantic" })).hits, [], "legacy semantic keeps answering no hits without a model");

  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  await models("use", { id: "tiny" });
  await ready(backend);
  await new Promise(resolve => setTimeout(resolve, 2_100)); // the router caches backend status for 2 s
  r = await search({ query: "car", route: "lexical" });
  assert.deepEqual(r.hits, [], "keyword search does not know cars are automobiles");
  r = await search({ query: "car", route: "dense", features: true });
  assert.deepEqual([r.route, r.semantic_status, r.hits[0].skill_id, r.hits[0].sources, r.fallback], ["dense", "ready", "note:Cars", ["semantic"], undefined]);
  assert.equal(r.hits[0].passages[0].level, "l2-section");
  r = await search({ query: "deploy car", features: true });
  assert.deepEqual([r.requested_route, r.route, r.semantic_status], ["auto", "hybrid", "ready"], "auto is hybrid once a dense index is ready");
  const both = r.hits.find(h => h.skill_id === "skill:Deploy");
  assert.deepEqual([both.score_semantics, both.sources], ["rrf", ["lexical", "semantic"]]);
  assert.deepEqual(Object.keys(both.features).sort(), ["dense", "fused_rank", "lexical", "priority", "rrf"]);
  assert.deepEqual([both.features.lexical.backend, both.features.lexical.level, both.features.dense.backend, both.features.dense.level], ["t.bm25", "bm25", ID, "dense"]);
  assert.ok(both.features.dense.score > 0 && both.features.rrf > 0);
  assert.equal(r.ready_generation, 7, "the keyword generation stays the reported one");
  // Hooks: one durable retrieval.searched per answered search, with candidates and features but no query text.
  const events = host.published.filter(e => e.topic === "retrieval.searched");
  const last = events.at(-1).payload;
  assert.deepEqual([last.schema, last.route, last.effective_route, last.retrieval_id], ["pkm.retrieval.searched/v1", "auto", "hybrid", r.retrieval_id]);
  assert.equal(last.query, undefined);
  assert.match(last.query_sha256, /^[0-9a-f]{64}$/);
  assert.equal(last.query_terms.length, 2);
  assert.ok(last.candidates[0].features.fused_rank === 1);
  const feedback = await host.callTool("pkm.retrieval", "retrieval_feedback", { retrieval_id: r.retrieval_id, relevant_source_ids: [both.source_id], complete: true });
  assert.equal(JSON.parse(feedback.content[0].text).recorded, true);
  const judged = host.published.filter(e => e.topic === "retrieval.feedback").at(-1).payload;
  assert.deepEqual([judged.retrieval_id, judged.relevant_source_ids, judged.complete], [r.retrieval_id, [both.source_id], true]);
});

// Setup after install (SDK 1.74, Plugins › Set up): Python, model, index — each started by the user, with progress.
test("setup: needs setup after install; a download needs its size confirmed and fails with a remedy; an installed model, then the index with progress; ready; cleanup lists sizes", async t => {
  const server = http.createServer((req, res) => { res.writeHead(200); res.end("not the real model"); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  // A Python environment whose packages are missing until "Install missing packages" ran (a fake python: the deep
  // check's import probe answers from a marker file).
  const envDir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-dense-env-"));
  t.after(() => fs.rmSync(envDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(envDir, "bin"));
  const fakePython = path.join(envDir, "bin/python");
  fs.writeFileSync(fakePython, `#!/bin/sh\nif [ -f "${envDir}/installed" ]; then echo '{"missing":[],"versions":{"torch":"2.5.0","transformers":"4.46.0","sentence-transformers":"3.3.0"},"errors":{}}'; `
    + `else echo '{"missing":["torch","sentence-transformers"],"versions":{"transformers":"4.46.0"},"errors":{}}'; fi\n`, { mode: 0o755 });
  const envs = [{ id: "env-dense", name: "pkm-dense", runtime: "python", python: fakePython, path: envDir, isDefault: true }];
  const installs = [];
  const environments = { list: () => ({ environments: envs }),
    "packages.install": p => { installs.push(p); fs.writeFileSync(path.join(envDir, "installed"), ""); return { id: "job-1", state: "running" }; },
    "jobs.list": () => ({ jobs: [{ id: "job-1", state: "done" }] }) };
  const { host, scratch, models, backend } = await setup(t, { stubs: { "pkm.environments": environments } });
  const setupCall = (method, params = {}) => host.call("pkm.setup", method, params, undefined, { provider: ID, userAction: true });
  let s = await setupCall("status");
  assert.equal(s.state, "needs-setup", JSON.stringify(s));
  assert.deepEqual(s.steps.map(x => [x.id, x.state]), [["python", "todo"], ["model", "todo"], ["index", "blocked"]]);
  assert.match(s.steps[0].detail.en, /Start lets PKM read .* and check its packages/);
  // Start: reading the folder asks the user once; then the deep check finds what is missing and offers to install it.
  // 5.1.23: the step waits for that approval (Allow / Deny right on it), named in plain words; no "approve it in Activity".
  const asked = await setupCall("run", { step: "python", choice: "env-env-dense" });
  const waiting = asked.steps[0];
  assert.deepEqual([asked.state, waiting.state, waiting.error.code, waiting.error.rerun], ["problem", "failed", "needs-approval", true]);
  assert.match(waiting.error.message, /^Dense retrieval needs your permission to use the Python in /);
  assert.equal(waiting.error.remedy, undefined);
  const pending = host.approvals("pending");
  assert.equal(pending.length, 1);
  assert.equal(waiting.error.approval.id, pending[0].id);
  assert.match(pending[0].title, /wants to use the Python in /);
  await host.decideApproval(pending[0].id, "approve");
  await setupCall("run", { step: "python", choice: "env-env-dense" });
  s = await until(async () => { const x = await setupCall("status"); return x.steps[0].state === "todo" && x.steps[0].choice === "install-missing" ? x : null; });
  assert.match(s.steps[0].detail.en, /Missing in .*: torch; sentence-transformers/);
  const install = s.steps[0].choices.find(c => c.id === "install-missing");
  assert.deepEqual([install.downloadBytes, install.recommended, install.unavailable], [2_500_000_000, true, undefined]);
  await assert.rejects(setupCall("run", { step: "python", choice: "install-missing" }), /confirm that size/);
  await setupCall("run", { step: "python", choice: "install-missing", confirmBytes: 2_500_000_000 });
  s = await until(async () => { const x = await setupCall("status"); return x.steps[0].state === "done" ? x : null; });
  assert.deepEqual(installs.map(i => [i.id, i.spec]), [["env-dense", "sentence-transformers"]]);
  assert.match(s.steps[0].detail.en, /torch 2\.5\.0, transformers 4\.46\.0, sentence-transformers 3\.3\.0/);
  assert.deepEqual(s.steps[1].choices.map(c => [c.id, c.downloadBytes, !!c.recommended]),
    [["multilingual-e5-small", 492795290, true], ["multilingual-e5-base", 1134355035, false], ["bge-m3", 2293315801, false], ["gte-multilingual-base", undefined, false]]);
  assert.deepEqual(s.steps[1].choices.map(c => [c.id, !!c.more, !!c.unavailable, !!c.why]),
    [["multilingual-e5-small", false, false, true], ["multilingual-e5-base", false, false, true], ["bge-m3", true, false, true], ["gte-multilingual-base", true, true, true]]);
  await assert.rejects(setupCall("run", { step: "model", choice: "gte-multilingual-base" }), /choose one of/);
  // Nothing downloads without the size the user was shown.
  await assert.rejects(setupCall("run", { step: "model", choice: "multilingual-e5-small" }), /confirm that size/);
  await models("configure", { baseUrl: `http://127.0.0.1:${server.address().port}` });
  let started = await setupCall("run", { step: "model", choice: "multilingual-e5-small", confirmBytes: 492795290 });
  if (started.steps[1].error?.approval) {
    // Without the kernel's user-action grant the test host files an approval: the step waits for it, Allow / Deny on it.
    assert.match(started.steps[1].error.message, /needs your permission to download from 127\.0\.0\.1/);
    await host.decideApproval(started.steps[1].error.approval.id, "approve");
    started = await setupCall("run", { step: "model", choice: "multilingual-e5-small", confirmBytes: 492795290 });
  }
  s = await until(async () => { const x = await setupCall("status"); return x.steps[1].state === "failed" ? x : null; });
  assert.equal(s.state, "problem");
  assert.match(s.steps[1].error.message, /size or checksum differs/);
  assert.match(s.steps[1].error.remedy.en, /Check the network/);
  // A model already installed (imported) is offered and used; then the index is built with progress.
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  s = await setupCall("status");
  assert.ok(s.steps[1].choices.some(c => c.id === "tiny" && !c.downloadBytes), JSON.stringify(s.steps[1].choices));
  await setupCall("run", { step: "model", choice: "tiny" });
  s = await until(async () => { const x = await setupCall("status"); return x.steps[1].state === "done" ? x : null; });
  assert.match(s.steps[1].detail.en, /Tiny test model · .* · every file checked/);
  assert.equal(s.steps[2].state, "todo");
  assert.deepEqual((await backend("status")).routes, [], "no route before the index is built");
  await setupCall("run", { step: "index" });
  await assert.rejects(setupCall("cancel", { step: "index" }), /runs to the end/);
  s = await until(async () => { const x = await setupCall("status"); return x.state === "ready" ? x : null; });
  assert.match(s.steps[2].detail.en, /4 documents and 3 sections indexed/);
  assert.deepEqual((await backend("status")).routes, ["semantic"], "the router gets the semantic route once the index is ready");
  // Uninstall: what it would delete, with sizes.
  const plan = await host.call("pkm.cleanup", "plan", {}, undefined, { provider: ID });
  assert.deepEqual(plan.items.map(i => [i.id, i.bytes > 0, i.title.en]), [["models", true, "the model packages"], ["indexes", true, "the dense index"]]);
  await host.call("pkm.cleanup", "purge", { items: ["indexes"] }, undefined, { provider: ID });
  assert.equal((await host.call("pkm.cleanup", "plan", {}, undefined, { provider: ID })).items[1].bytes, 0);
});

// A custom model: any sentence-transformers model at a pinned commit, from the hub's API (a local stand-in here); unmeasured.
test("custom model: pinned revision required, file list from the hub, size shown, downloaded and checked, unmeasured", async t => {
  const rev = "a".repeat(40);
  const files = { "modules.json": JSON.stringify([{ idx: 0, name: "0", path: "", type: "sentence_transformers.models.Transformer" }]),
    "1_Pooling/config.json": JSON.stringify({ word_embedding_dimension: 64 }), "config.json": JSON.stringify({ hidden_size: 64 }), "README.md": "# docs" };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith(`/api/models/acme/tiny-st/revision/${rev}`)) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ sha: rev, cardData: { license: "apache-2.0" }, siblings: Object.entries(files).map(([rfilename, v]) => ({ rfilename, size: Buffer.byteLength(v) })) }));
    }
    const m = /^\/acme\/tiny-st\/resolve\/[0-9a-f]{40}\/(.+)$/.exec(req.url);
    if (m && files[m[1]] !== undefined) { res.writeHead(200); return res.end(files[m[1]]); }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const { host, models } = await setup(t);
  await models("configure", { baseUrl: `http://127.0.0.1:${server.address().port}` });
  await assert.rejects(models("inspect", { repository: "acme/tiny-st", revision: "main" }), /pin the model/);
  let r = await models("inspect", { repository: "acme/tiny-st", revision: rev });
  if (r.result.state === "needs-approval") { await host.decideApproval(r.result.approval.id, "approve"); r = await models("inspect", { repository: "acme/tiny-st", revision: rev }); }
  assert.deepEqual([r.result.id, r.result.licence, r.result.measured, Object.keys(r.result.files).sort()], ["acme-tiny-st", "apache-2.0", false, ["1_Pooling/config.json", "config.json", "modules.json"]]);
  assert.equal(r.result.bytes, Buffer.byteLength(files["modules.json"]) + Buffer.byteLength(files["1_Pooling/config.json"]) + Buffer.byteLength(files["config.json"]));
  await models("install", { custom: { repository: "acme/tiny-st", revision: rev } });
  const m = await until(async () => (await models("list")).models.find(x => x.id === "acme-tiny-st"));
  assert.deepEqual([m.dimensions, m.pinned, m.measured, m.revision, m.verified], [64, false, false, rev, true]);
});

test("downloads: one at a time — a second is refused unless it replaces the first (which stops); Cancel stops one", async t => {
  // A hub that never finishes sending a file.
  const server = http.createServer((req, res) => { res.writeHead(200); res.write("x"); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const { host, models } = await setup(t);
  await models("configure", { baseUrl: `http://127.0.0.1:${server.address().port}` });
  let r = await models("install", { model: "multilingual-e5-small" });
  if (r.result.state === "needs-approval") { await host.decideApproval(r.result.approval.id, "approve"); r = await models("install", { model: "multilingual-e5-small" }); }
  assert.equal(r.result.state, "running");
  await assert.rejects(models("install", { model: "multilingual-e5-base" }), /multilingual-e5-small is downloading; confirm using multilingual-e5-base instead/);
  r = await models("install", { model: "multilingual-e5-base", replace: true });
  assert.equal(r.result.id, "multilingual-e5-base");
  const jobs = Object.fromEntries((await models("list")).jobs.filter(j => j.id.startsWith("multilingual-e5")).map(j => [j.id, j.state]));
  assert.deepEqual(jobs, { "multilingual-e5-small": "cancelled", "multilingual-e5-base": "running" });
  await models("cancel", { model: "multilingual-e5-base" });
  assert.equal((await models("list")).jobs.find(j => j.id === "multilingual-e5-base").state, "cancelled");
  await assert.rejects(models("install", { model: "gte-multilingual-base" }), /cannot run in PKM yet/);
});
