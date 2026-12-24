// End-to-end: pkm.retrieval-graphrag in the real kernel with the default OS sandbox, beside pkm.knowledge,
// pkm.retrieval, pkm.retrieval-bm25 and pkm.settings (installed as shipped). Checks what the test host cannot: the
// adapter runs as a sandboxed pkm.process child, the Router shows the method in shadow and fuses it once turned on.
// PKM_GRAPHRAG_REAL=1 also runs upstream graphrag 3.3.0 (PKM_GRAPHRAG_PYTHON: a Python with it) against a local
// OpenAI-compatible server (PKM_GRAPHRAG_LLM / PKM_GRAPHRAG_EMBEDDING = "<baseUrl>|<model>"): the Python folders,
// the tokenizer download and the model server are each reached only after the approval is decided.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo } from "../../../test-support/pkm.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = pkmRepo ?? "";
const kernelBin = process.env.PKM_KERNEL ?? path.join(repo, "framework/kernel/target/debug/pkm-kernel");
const pluginHost = process.env.PKM_PLUGIN_HOST ?? path.join(repo, "framework/plugin-host/dist/main.js");
const plugins = [...["settings", "knowledge", "retrieval", "retrieval-bm25"].map(name => path.join(repo, "plugins", name)), path.resolve(here, "..")];
const fixture = path.join(repo, "plugins/knowledge/tests/fixtures/root");
const missing = needsPkm ? [needsPkm] : [kernelBin, pluginHost, fixture, ...plugins.map(p => path.join(p, "dist/index.js"))].filter(p => !fs.existsSync(p));
const scratchDir = needsPkm ? null : (await kernelHelpers()).scratch;
const endpoint = v => { const [baseUrl, model] = String(v ?? "").split("|"); return baseUrl && model ? { baseUrl, model } : null; };
const REAL = process.env.PKM_GRAPHRAG_REAL === "1" && process.env.PKM_GRAPHRAG_PYTHON && endpoint(process.env.PKM_GRAPHRAG_LLM) && endpoint(process.env.PKM_GRAPHRAG_EMBEDDING);

function rpc(readable, writable) {
  const waiting = new Map();
  let next = 1;
  readline.createInterface({ input: readable }).on("line", line => {
    const message = JSON.parse(line);
    const w = waiting.get(message.id);
    if (!w) return;
    waiting.delete(message.id);
    message.error ? w.reject(new Error(message.error.message)) : w.resolve(message.result);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    writable.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
const until = async (check, ms = 60_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise(r => setTimeout(r, 200));
  }
};
function shipped(dir, scratch) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
  const copy = path.join(scratch, "shipped", manifest.id);
  for (const rel of ["pkm-plugin.json", ...Object.keys(manifest.files)]) {
    fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
    fs.copyFileSync(path.join(dir, rel), path.join(copy, rel));
  }
  return copy;
}

test("GraphRAG in the real kernel and sandbox: sandboxed adapter, Router card in shadow, fused once on",
  { skip: missing.length ? `not built: ${missing.join(", ")}` : false, timeout: REAL ? 3_600_000 : 180_000 }, async t => {
  const { dir: scratch, using } = scratchDir(t, "pkm-graphrag-e2e-");
  const root = path.join(scratch, "root");
  fs.cpSync(fixture, root, { recursive: true });
  const kernel = spawn(kernelBin, ["--root", root, "--plugin-host", pluginHost, "--node", process.execPath, "--watch-debounce-ms", "50"],
    { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PKM_SECRETS_BACKEND: "file" } });
  let stderr = "";
  kernel.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-20_000); });
  using(kernel);
  const recorded = () => { try { return fs.readFileSync(path.join(fs.realpathSync(root), ".pkm/kernel/kernel.address"), "utf8").trim(); } catch { return ""; } };
  let socket = "";
  assert.ok(await until(() => kernel.exitCode !== null || kernel.signalCode !== null || (socket = recorded()) !== "" && fs.existsSync(socket))
    && socket !== "", `kernel did not start (exit ${kernel.exitCode ?? kernel.signalCode}): ${stderr}`);
  const stream = net.connect(socket);
  await new Promise(resolve => stream.once("connect", resolve));
  using(() => stream.end());
  const call = rpc(stream, stream);
  for (const dir of plugins) await call("plugins.install", { path: shipped(dir, scratch), bundled: true });
  const gr = (method, params = {}) => call("capabilities.call", { capability: "pkm.retrieval-graphrag", method, params, deadlineMs: 600_000 });
  const backend = (method, params = {}) => call("capabilities.call", { capability: "pkm.retrieval.backend", provider: "pkm.retrieval-graphrag", method, params, deadlineMs: 600_000 });
  const search = params => call("capabilities.call", { capability: "pkm.retrieval", method: "search", params });
  const card = async () => (await call("capabilities.call", { capability: "pkm.retrieval", method: "router", params: {} })).methods.find(m => m.id === "graphrag");
  const approvePending = async generation => {
    const s = await until(async () => { const x = await backend("status"); return x.approval?.id ? x : x.building || x.state === "ready" && x.generation === generation ? x : null; }, 120_000);
    if (s?.approval?.id) await call("approvals.decide", { id: s.approval.id, decision: "approve" });
    return s;
  };

  assert.equal((await card()).worker.state, "off");
  // The deterministic stand-in through the sandboxed adapter (system python3: no folder grant needed).
  await gr("configure", { python: "/usr/bin/python3", fake: true, llm: { baseUrl: "http://127.0.0.1:9/v1", model: "x" }, embedding: { baseUrl: "http://127.0.0.1:9/v1", model: "y" } });
  await gr("build", { action: "start" });
  const ready = await until(async () => { const s = await backend("status"); return s.state === "ready" ? s : s.state === "error" ? s : null; });
  assert.equal(ready?.state, "ready", JSON.stringify(ready));
  assert.ok(ready.documents > 0);
  assert.equal((await card()).worker.state, "shadow");
  const own = await backend("search", { query: "Retrieval Design", route: "graph" });
  assert.ok(own.ok && own.hits.length, JSON.stringify(own));
  await gr("configure", { serving: "on" });
  const fused = await until(async () => { const r = await search({ query: "retrieval design", route: "hybrid" }); return r.backends?.some(b => b.id === "pkm.retrieval-graphrag" && b.ok) ? r : null; }, 30_000);
  assert.ok(fused, "the Router asks GraphRAG once it is on");

  if (REAL) {
    // Upstream graphrag with a local model server: every boundary is an approval the user decides.
    await gr("configure", { fake: false, serving: "shadow", python: process.env.PKM_GRAPHRAG_PYTHON, llm: endpoint(process.env.PKM_GRAPHRAG_LLM),
      embedding: endpoint(process.env.PKM_GRAPHRAG_EMBEDDING), concurrency: 8 });
    for (let i = 0; i < 4; i++) {
      const r = await gr("provision");
      if (r.state === "done") break;
      assert.equal(r.state, "needs-approval", JSON.stringify(r));
      await call("approvals.decide", { id: r.approval.id, decision: "approve" });
    }
    await gr("build", { action: "start" });
    for (let i = 0; i < 4; i++) { const s = await approvePending(2); if (!s?.approval?.id) break; }
    const phases = new Set();
    const s = await until(async () => {
      const x = await backend("status");
      if (x.building?.phase) phases.add(x.building.phase);
      return x.state === "ready" && x.generation === 2 ? x : x.state === "error" ? x : null;
    }, 3_500_000);
    assert.equal(s?.state, "ready", JSON.stringify(s));
    t.diagnostic(`real build: ${JSON.stringify(s.graph)} phases ${[...phases].join(",")}; ${s.message}`);
    assert.ok(s.graph.nodes > 0 && s.graph.communities > 0);
    const r = await backend("search", { query: "how are search requests routed to retrieval engines", route: "graph" });
    assert.ok(r.ok && r.hits.length, JSON.stringify(r));
    t.diagnostic(`local: ${r.hits.slice(0, 3).map(h => h.skill_id).join(", ")} (${r.ms} ms)`);
    const g = await gr("search", { query: "What themes run through these notes?", mode: "global" });
    assert.ok(g.ok && g.answer, JSON.stringify(g).slice(0, 500));
    t.diagnostic(`global (${Math.round(g.ms)} ms): ${String(g.answer).slice(0, 300)}`);
  }
});
