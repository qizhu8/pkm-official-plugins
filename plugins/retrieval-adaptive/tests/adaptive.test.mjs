import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import { fileURLToPath, pathToFileURL } from "node:url";
import { needsPkm, needsScheduler, pkmRepo } from "../../../test-support/pkm.mjs";
import { needsBrowser, openView, overflow } from "../../../test-support/view.mjs";
import definition, { testing } from "../dist/index.js";

const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8"));
const ID = "pkm.retrieval-adaptive";

/** Deterministic PRNG for the synthetic logs. */
function prng(seed) {
  return () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * A synthetic search log: 20 recurring information needs, each searched 5 times. The document the user ends up
 * using sits at L1 rank 2–6; half of them are matched in the title (a signal the model can generalize), all of them
 * recur (a signal it can memorize). Candidates: 10 per search with lexical (and for some, dense) ranks and scores.
 */
function syntheticSearches(rounds = 5, offset = 0) {
  const random = prng(42 + offset);
  const searches = [];
  for (let round = 0; round < rounds; round++) for (let k = 0; k < 20; k++) {
    const target = `skill:Topic${k}/answer`;
    const others = Array.from({ length: 30 }, (_, i) => `note:Area${i % 6}/doc${(i * 7 + k) % 30}`).filter((v, i, a) => a.indexOf(v) === i);
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
    const targetRank = 2 + ((k + round) % 5);
    const ids = others.slice(0, 9);
    ids.splice(targetRank - 1, 0, target);
    const withDense = k % 4 === 0;
    const candidates = ids.map((id, i) => ({
      skill_id: id, source_id: `pkm://x/${id}`, content_type: id.split(":")[0], rank: i + 1, score: 10 - i,
      levels: { lexical: { rank: i + 1, score: 10 - i }, ...(withDense ? { dense: { rank: id === target ? 1 : i + 2, score: id === target ? 0.9 : 0.5 - i / 100 } } : {}) },
      evidence: { matched_field: id === target && k % 2 === 0 ? "title" : "body", match: "keyword" },
    }));
    searches.push({ retrievalId: `r${offset}-${round}-${k}`, query: `topic${k} howto word${k % 5}`, route: "lexical", candidates, target });
  }
  return searches;
}

async function setup(t, { mode = "shadow", privateFolders = {} } = {}) {
  const settings = {};
  const contexts = [];
  const def = { ...definition, activate: async c => { contexts.push(c); return definition.activate(c); } };
  const host = await createTestHost([{ manifest, definition: def }], {
    "pkm.settings": { get: p => ({ value: p.key in settings ? settings[p.key] : p.default }), set: p => { settings[p.key] = p.value; return { ok: true }; } },
    "pkm.knowledge": { "privacy.get": () => ({ schema: 1, private: privateFolders }) },
  });
  t.after(() => host.dispose());
  const call = (method, params = {}) => host.call(ID, method, params);
  const rerank = params => host.call("pkm.retrieval.reranker", "rerank", params);
  await call("setMode", { mode });
  return { host, call, rerank, settings, context: () => contexts[0] };
}

/** Serve every search, then report which result was used (bus event `content.used`). */
async function play(h, searches) {
  const served = [];
  for (const s of searches) {
    const reply = await h.rerank(s);
    served.push(reply);
    await h.host.emit("content.used", { action: "open", source_id: `pkm://x/${s.target}`, retrieval_id: s.retrievalId });
  }
  return served;
}

const l1 = s => s.candidates.map(c => c.skill_id);

test("training on synthetic logs improves MRR over the L1 order; the new version starts in shadow", async t => {
  const h = await setup(t);
  await play(h, syntheticSearches());
  const { run, status } = await h.call("train");
  assert.equal(run.outcome, "trained");
  const v = status.versions.find(x => x.version === run.version);
  assert.equal(v.state, "shadow");
  assert.equal(status.shadow, run.version);
  assert.equal(status.serving, null);
  assert.ok(v.offline.sufficient && v.offline.holdout >= 5, `holdout ${v.offline.holdout}`);
  assert.ok(v.offline.model.mrr > v.offline.baseline.mrr + 0.3, `model ${v.offline.model.mrr} vs L1 ${v.offline.baseline.mrr}`);
  assert.ok(run.cpuMs <= status.budgetMs + 50);
  assert.equal(status.summary, "shadow");
});

test("a shadow model never changes what is served; it is scored after the reply and compared on the same searches", async t => {
  const h = await setup(t);
  await play(h, syntheticSearches());
  await h.call("train");
  const later = syntheticSearches(2, 1);
  const served = await play(h, later);
  served.forEach((reply, i) => {
    assert.equal(reply.apply, false);
    assert.deepEqual(reply.order, l1(later[i]), "served order is the L1 order");
    assert.equal(reply.reason, "shadow-only");
  });
  const status = await h.call("status");
  const shadow = status.versions.find(v => v.state === "shadow");
  assert.equal(shadow.online.searches, 40);
  assert.ok(shadow.online.candidate > shadow.online.served + 0.3, JSON.stringify(shadow.online));
  assert.equal(shadow.online.served, shadow.online.baseline);
});

test("promotion serves the model; rollback returns to the previous version, then to the L1 order", async t => {
  const h = await setup(t);
  await play(h, syntheticSearches());
  const first = (await h.call("train")).run.version;
  await h.call("promote", { version: first });
  const probe = syntheticSearches(1, 9)[3];
  const withFirst = await h.rerank({ ...probe, retrievalId: "probe-1" });
  assert.equal(withFirst.apply, true);
  assert.equal(withFirst.model.version, first);
  assert.equal(withFirst.order[0], probe.target, "the used document moved to the top");

  await play(h, syntheticSearches(2, 2));
  const second = (await h.call("train")).run.version;
  let status = await h.call("promote", { version: second });
  assert.deepEqual([status.serving, status.rollbackTo], [second, first]);
  assert.equal(status.versions.find(v => v.version === first).state, "retired");

  status = await h.call("rollback");
  assert.equal(status.serving, first);
  const back = await h.rerank({ ...probe, retrievalId: "probe-2" });
  assert.deepEqual([back.apply, back.model.version, back.order], [true, first, withFirst.order]);

  status = await h.call("rollback");
  assert.equal(status.serving, null);
  const plain = await h.rerank({ ...probe, retrievalId: "probe-3" });
  assert.deepEqual([plain.apply, plain.order], [false, l1(probe)]);
  await assert.rejects(h.call("rollback"), /nothing to roll back/);
});

test("mode auto promotes a shadow model once it beats what is served on enough real searches", async t => {
  const h = await setup(t, { mode: "auto" });
  await play(h, syntheticSearches());
  const { run } = await h.call("train");
  assert.equal((await h.call("status")).serving, null, "no promotion without shadow evidence");
  await play(h, syntheticSearches(1, 3));
  const status = await h.call("status");
  assert.equal(status.serving, run.version);
  assert.equal(status.summary, "serving");
});

test("attribution: implicit signals without a retrieval_id, thumbs and complete judgments; nothing is recorded when off", async t => {
  const h = await setup(t);
  const [a, b] = syntheticSearches(1);
  await h.rerank(a); await h.rerank(b);
  // An open without retrieval_id counts for the newest search that offered the document.
  await h.host.emit("content.used", { action: "open", source_id: `pkm://x/${b.target}` });
  // Thumbs and a complete user judgment on the first search.
  assert.equal((await h.host.call("pkm.retrieval.reranker", "vote", { retrievalId: a.retrievalId, sourceId: `pkm://x/${a.candidates[0].skill_id}`, vote: "down" })).applied, true);
  await h.host.emit("retrieval.feedback", { retrieval_id: a.retrievalId, relevant_source_ids: [`pkm://x/${a.target}`], complete: false, provenance: "user" });
  assert.equal((await h.call("status")).collected.withFeedback, 2);
  const s = await testing.state(h.context());
  const la = s.log.labels(s.log.interactions.get(a.retrievalId));
  const at = a.candidates.findIndex(c => c.skill_id === a.target);
  assert.deepEqual([la.gains[at], la.negative[0], la.gains.filter(g => g > 0).length], [1, true, 1]);
  const lb = s.log.labels(s.log.interactions.get(b.retrievalId));
  assert.equal(lb.gains[b.candidates.findIndex(c => c.skill_id === b.target)], 0.7);
  // Unknown document: not attributed.
  assert.equal((await h.host.call("pkm.retrieval.reranker", "used", { action: "cite", source_id: "pkm://x/elsewhere" })).applied, false);

  await h.call("setMode", { mode: "off" });
  const c = syntheticSearches(1, 5)[0];
  assert.equal((await h.rerank(c)).reason, "off");
  assert.equal((await h.call("status")).collected.searches, 2);
});

test("privacy: private folders and private hits are never recorded nor moved; no query text is stored", async t => {
  const h = await setup(t, { privateFolders: { notes: ["Area1"] } });
  await play(h, syntheticSearches());
  const { run } = await h.call("train");
  await h.call("promote", { version: run.version });
  const probe = syntheticSearches(1, 9)[5];
  probe.candidates[0].private = true;
  const reply = await h.rerank({ ...probe, retrievalId: "probe" });
  assert.equal(reply.apply, true);
  probe.candidates.forEach((c, i) => {
    if (c.private || c.skill_id.startsWith("note:Area1/")) assert.equal(reply.order[i], c.skill_id, `${c.skill_id} keeps its L1 position`);
  });
  assert.ok(reply.private >= 1);
  const s = await testing.state(h.context());
  const stored = s.log.interactions.get("probe").c.length;
  assert.equal(stored, probe.candidates.length - reply.private);
  const log = fs.readFileSync(s.log.file, "utf8");
  assert.ok(!log.includes("topic") && !log.includes("pkm://x/") && !log.includes("Area1"), "only salted hashes are stored");
});

test("kill-safety: an interrupted run changes nothing; an unregistered model file is removed; a torn log line is cut off", async t => {
  const h = await setup(t);
  await play(h, syntheticSearches());
  const before = await h.call("status");
  await assert.rejects(testing.runTraining(h.context(), "test", { abortAfter: 10 }), /interrupted/);
  const after = await h.call("status");
  assert.deepEqual([after.versions, after.shadow, after.serving], [before.versions, before.shadow, before.serving]);
  const modelsDir = path.join(h.host.dataDir(ID), "models");
  assert.deepEqual(fs.existsSync(modelsDir) ? fs.readdirSync(modelsDir) : [], []);
  // The run after the interruption works.
  const { run } = await h.call("train");
  assert.equal(run.outcome, "trained");

  // Killed between writing the model file and committing the registry: the next start removes the file.
  fs.writeFileSync(path.join(modelsDir, "m99.json"), "{}");
  fs.writeFileSync(path.join(modelsDir, "m98.json.123.tmp"), "{");
  await testing.open(h.context());
  assert.deepEqual(fs.readdirSync(modelsDir), [`${run.version}.json`]);

  // Killed mid-append: the torn line is cut off and the next record starts on a clean line.
  const s = await testing.state(h.context());
  const count = s.log.interactions.size;
  fs.appendFileSync(s.log.file, '{"t":"i","id":"torn","c":[{"d":"');
  const reopened = new (s.log.constructor)(path.dirname(s.log.file));
  assert.equal(reopened.interactions.size, count);
  reopened.append({ ...s.log.interactions.values().next().value, id: "fresh" });
  assert.equal(new (s.log.constructor)(path.dirname(s.log.file)).interactions.size, count + 1);
});

test("training runs as a pkm.scheduler job: hourly, and queued after new feedback", { skip: needsScheduler }, async t => {
  const h = await setup(t);
  const schedules = await h.host.call("pkm.scheduler", "schedules", { owner: ID, instance: "train" });
  assert.ok(JSON.stringify(schedules).includes("\"train\""));
  await play(h, syntheticSearches());
  await h.host.settle();
  await h.host.advance(1_000);
  const done = (await h.host.call("pkm.scheduler", "list", { owner: ID, instance: "train", states: ["succeeded"] })).tasks;
  assert.ok(done.length >= 1, "feedback queued a training job");
  const status = await h.call("status");
  assert.equal(status.lastRun.outcome, "trained");
  assert.ok(status.shadow);
});

test("too little feedback: the run waits and says how much is needed", async t => {
  const h = await setup(t);
  await play(h, syntheticSearches(1).slice(0, 3));
  const { run, status } = await h.call("train");
  assert.deepEqual([run.outcome, run.reason, run.need], ["waiting", "not-enough-feedback", 8]);
  assert.equal(status.summary, "collecting");
});

// The router (pkm.retrieval) is a core plugin of PKM: from a built PKM checkout (PKM_REPO).
const routerDir = pkmRepo ? path.join(pkmRepo, "plugins/retrieval") : null;
test("through pkm.retrieval: a shadow model leaves search results untouched, a promoted one reorders them, rollback restores them",
  { skip: needsPkm || (!fs.existsSync(path.join(routerDir, "dist/index.js")) && "build plugins/retrieval in PKM_REPO first") }, async t => {
  const router = (await import(pathToFileURL(path.join(routerDir, "dist/index.js")).href)).default;
  const routerManifest = JSON.parse(fs.readFileSync(path.join(routerDir, "pkm-plugin.json"), "utf8"));
  const docs = ["note:A/one", "note:A/two", "skill:B/three", "note:A/four", "note:A/five"];
  const backend = {
    manifest: { schema: "pkm.plugin/v3", id: "test.backend", name: "b", description: "b", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
      provides: { capabilities: { "pkm.retrieval.backend": { major: 1, multi: true } } }, files: {} },
    definition: { capabilities: { "pkm.retrieval.backend": { search: () => ({ ok: true, hits: docs.map((id, i) => ({ skill_id: id, source_id: `pkm://x/${id}`,
      source_revision: "1", source_uri: `pkm://x/${id}`, content_type: id.split(":")[0], title: id, description: "", score: 10 - i, snippets: [] })) }) } } },
  };
  const settings = {};
  const host = await createTestHost([{ manifest, definition }, { manifest: routerManifest, definition: router }, backend], {
    "pkm.settings": { get: p => ({ value: p.key in settings ? settings[p.key] : p.default }), set: p => { settings[p.key] = p.value; return { ok: true }; } },
    "pkm.knowledge": { "privacy.get": () => ({ schema: 1, private: {} }) },
  });
  t.after(() => host.dispose());
  await host.call(ID, "setMode", { mode: "shadow" });
  const search = () => host.call("pkm.retrieval", "search", { query: "where is three", limit: 5 });
  const L1 = (await search()).hits.map(h => h.skill_id);
  // The user keeps opening "three" (L1 rank 3) from the results.
  for (let i = 0; i < 30; i++) {
    const r = await search();
    await host.call("pkm.retrieval", "used", { retrieval_id: r.retrieval_id, source_id: "pkm://x/skill:B/three", action: "open" });
  }
  const { run } = await host.call(ID, "train");
  assert.equal(run.outcome, "trained");
  const shadowed = await search();
  assert.deepEqual(shadowed.hits.map(h => h.skill_id), L1);
  assert.equal(shadowed.online_learning.applied, false);
  await host.call(ID, "promote", { version: run.version });
  const promoted = await search();
  assert.equal(promoted.hits[0].skill_id, "skill:B/three");
  assert.deepEqual(promoted.online_learning, { applied: true, provider: ID, model_version: run.version });
  await host.call(ID, "rollback");
  assert.deepEqual((await search()).hits.map(h => h.skill_id), L1);
});

test("Retrieval learning in a side bar (340 px): the versions table scrolls in its own box, not the page", { skip: needsBrowser }, async t => {
  const h = await setup(t);
  await play(h, syntheticSearches());
  await h.call("train");
  for (const locale of ["en-US", "zh-CN"]) {
    const page = await openView(t, fileURLToPath(new URL("../ui", import.meta.url)), { width: 340, locale, capability: (_name, method, args) => h.call(method, args) });
    await page.locator("#versions tr").first().waitFor();
    if (process.env.PKM_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.PKM_SCREENSHOTS, `adaptive-340-${locale}.png`), fullPage: true });
    assert.equal(await overflow(page), 0, locale);
    const box = await page.locator("#versions").evaluate(e => { const b = e.closest("table").parentElement; return { wide: b.scrollWidth > b.clientWidth, tall: b.clientHeight >= e.closest("table").offsetHeight }; });
    assert.deepEqual(box, { wide: true, tall: true }, "all of the table can be reached");
  }
});
