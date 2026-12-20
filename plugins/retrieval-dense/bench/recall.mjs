#!/usr/bin/env node
/**
 * Recall@k of keyword (Exact + BM25), dense and hybrid search on the synthetic set in data.mjs, through the real
 * plugins (pkm.retrieval router + pkm.retrieval-bm25 + pkm.retrieval-dense) in the SDK test host.
 *
 *   node bench/recall.mjs [--model <folder>] [--python <python>] [--hybrid-lexical auto|exact|all] [--json <out.json>]
 *
 * Default model: the Hugging Face cache snapshot of intfloat/multilingual-e5-small; default Python:
 * ~/pkm-envs/pkm-retrieval/bin/python. Without them it uses the tiny pkm-hash test model (and says so).
 * Plugins must be built (npm run build in plugins/retrieval, retrieval-bm25, retrieval-dense).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import { code, corpus, TARGETS } from "./data.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// pkm.retrieval and pkm.retrieval-bm25 are PKM core plugins: from a built PKM checkout (PKM_REPO).
const plugins = path.resolve(here, "../..");
const pkmPlugins = process.env.PKM_REPO ? path.join(path.resolve(process.env.PKM_REPO), "plugins") : null;
if (!pkmPlugins) { console.error("set PKM_REPO to a built PKM checkout (pkm.retrieval and pkm.retrieval-bm25 come from there)"); process.exit(2); }
const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const home = os.homedir();
const E5 = path.join(home, ".cache/huggingface/hub/models--intfloat--multilingual-e5-small/snapshots/614241f622f53c4eeff9890bdc4f31cfecc418b3");
const modelDir = arg("model") ?? (fs.existsSync(E5) ? E5 : null);
const python = arg("python") ?? path.join(home, "pkm-envs/pkm-retrieval/bin/python");
const real = !!modelDir && fs.existsSync(python);

const load = async name => { const dir = path.join(name === "retrieval-dense" ? plugins : pkmPlugins, name);
  return { manifest: JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")), definition: (await import(path.join(dir, "dist/index.js"))).default }; };
const docs = corpus();
const byId = new Map(docs.map(d => [d.skill_id, d]));
const knowledge = {
  documents: p => { const o = p.cursor ? Number(p.cursor) : 0; return { corpusRevision: "bench", documents: docs.slice(o, o + 100), next: o + 100 < docs.length ? String(o + 100) : null }; },
  document: ({ kind, path: p }) => ({ document: byId.get(`${kind}:${p.replace(/\.md$/, "")}`) ?? null }),
};

// Router settings for the run (pkm.settings stand-in): --hybrid-lexical auto|exact|all.
const settings = { get: p => ({ value: p.key === "pkm.retrieval/hybridLexical" && arg("hybrid-lexical") ? arg("hybrid-lexical") : p.default }) };
const host = await createTestHost([await load("retrieval"), await load("retrieval-bm25"), await load("retrieval-dense")], { "pkm.knowledge": knowledge, "pkm.settings": settings });
const models = (m, p = {}) => host.call("pkm.retrieval.models", m, p, undefined, { deadlineMs: 900_000 });
const dense = (m, p = {}) => host.call("pkm.retrieval.backend", m, p, undefined, { provider: "pkm.retrieval-dense", deadlineMs: 900_000 });
const approveAll = async () => { for (const a of host.approvals("pending")) await host.decideApproval(a.id, "approve"); };
let scratch = null;
try {
  let folder = modelDir;
  if (!real) {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-dense-bench-"));
    folder = path.join(scratch, "tiny");
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "config.json"), JSON.stringify({ format: "pkm-hash", dimensions: 512, name: "Tiny hash model (no semantics)" }));
  }
  let r = await models("import", { path: folder, id: real ? undefined : "tiny" });
  if (r.result.state === "needs-approval") { await approveAll(); r = await models("import", { path: folder, id: real ? undefined : "tiny" }); }
  const model = r.result;
  if (real) await models("configure", { python, threads: Number(arg("threads") ?? 4) });
  await models("use", { id: model.id });
  const started = Date.now();
  for (;;) {
    await approveAll();
    const s = await dense("status");
    if (s.ready && !s.building) break;
    if (s.state === "runtime-error" || s.state === "error") throw new Error(s.message);
    if (s.runtime?.problem?.approval) { await approveAll(); await models("configure", {}); }
    await new Promise(res => setTimeout(res, 200));
  }
  const status = await dense("status");
  const buildMs = Date.now() - started;
  await new Promise(res => setTimeout(res, 2_100)); // router status cache

  const K = [1, 5, 10];
  const results = {};
  for (const [set, column] of [["keyword", 2], ["paraphrase", 3], ["zh", 4], ["identifier", -1]]) {
    for (const route of ["lexical", "dense", "hybrid"]) {
      const hitsAt = Object.fromEntries(K.map(k => [k, 0]));
      let rr = 0;
      const ms = [];
      for (const [i, target] of TARGETS.entries()) {
        const t0 = Date.now();
        const res = await host.call("pkm.retrieval", "search", { query: column < 0 ? code(i) : target[column], route, limit: 10, snippets: 0 }, undefined, { deadlineMs: 60_000 });
        ms.push(Date.now() - t0);
        const rank = res.hits.findIndex(h => h.skill_id === `note:bench/${i}`) + 1;
        for (const k of K) if (rank && rank <= k) hitsAt[k]++;
        if (rank) rr += 1 / rank;
      }
      ms.sort((a, b) => a - b);
      results[`${set}/${route}`] = { ...Object.fromEntries(K.map(k => [`recall@${k}`, +(hitsAt[k] / TARGETS.length).toFixed(3)])),
        mrr: +(rr / TARGETS.length).toFixed(3), p50ms: ms[Math.floor(ms.length / 2)], p95ms: ms[Math.floor(ms.length * 0.95)] };
    }
  }
  const report = { model: { id: model.id, name: model.name, dimensions: model.dimensions, pinned: model.pinned, real }, corpus: { documents: docs.length, targets: TARGETS.length,
    sections: status.sections, units: status.generations[0].units }, buildMs, results };
  console.log(`model: ${model.name} (${model.dimensions} d, ${real ? "real" : "TEST HASH MODEL, no semantics"}); ${docs.length} documents, ${TARGETS.length} targets x 4 query sets; index built in ${buildMs} ms`);
  console.log("set/route".padEnd(20) + ["recall@1", "recall@5", "recall@10", "mrr", "p50ms", "p95ms"].map(h => h.padStart(10)).join(""));
  for (const [key, v] of Object.entries(results)) console.log(key.padEnd(20) + [v["recall@1"], v["recall@5"], v["recall@10"], v.mrr, v.p50ms, v.p95ms].map(x => String(x).padStart(10)).join(""));
  if (arg("json")) fs.writeFileSync(arg("json"), JSON.stringify(report, null, 2));
} finally {
  await host.dispose();
  if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
}
