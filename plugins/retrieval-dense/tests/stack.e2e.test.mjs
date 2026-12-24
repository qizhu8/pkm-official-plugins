// End-to-end: pkm.retrieval-dense in the real kernel with the default OS sandbox, beside pkm.knowledge, pkm.retrieval and
// pkm.retrieval-bm25 (installed as shipped). Checks what the test host cannot: the folder grant lets the sandboxed
// copy (`find`, `cp` children) read a model folder outside the Root, the index is built and served through the
// router's dense / hybrid routes, and the Python helper runs as a pkm.process child inside the sandbox.
// PKM_DENSE_REAL=1 also imports the real multilingual-e5-small from the Hugging Face cache and runs it with
// ~/pkm-envs/pkm-retrieval (skipped when either is missing).
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo } from "../../../test-support/pkm.mjs";

// PKM's kernel, plugin host and core plugins (knowledge, retrieval, retrieval-bm25) come from a built PKM checkout
// (PKM_REPO); this plugin from this repository.
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = pkmRepo ?? "";
const kernelBin = process.env.PKM_KERNEL ?? path.join(repo, "framework/kernel/target/debug/pkm-kernel");
const pluginHost = process.env.PKM_PLUGIN_HOST ?? path.join(repo, "framework/plugin-host/dist/main.js");
const plugins = [...["knowledge", "retrieval", "retrieval-bm25"].map(name => path.join(repo, "plugins", name)), path.resolve(here, "..")];
const fixture = path.join(repo, "plugins/knowledge/tests/fixtures/root");
const missing = needsPkm ? [needsPkm] : [kernelBin, pluginHost, fixture, ...plugins.map(p => path.join(p, "dist/index.js"))].filter(p => !fs.existsSync(p));
const scratchDir = needsPkm ? null : (await kernelHelpers()).scratch;
const python3 = (() => { try { return execFileSync("sh", ["-c", "command -v python3"]).toString().trim(); } catch { return ""; } })();
const E5 = path.join(os.homedir(), ".cache/huggingface/hub/models--intfloat--multilingual-e5-small/snapshots/614241f622f53c4eeff9890bdc4f31cfecc418b3");
// PKM_DENSE_PYTHON: another environment (e.g. one whose torch has CUDA, for PKM_DENSE_GPU).
const E5_PYTHON = process.env.PKM_DENSE_PYTHON ?? path.join(os.homedir(), "pkm-envs/pkm-retrieval/bin/python");
const real = process.env.PKM_DENSE_REAL === "1" && fs.existsSync(E5) && fs.existsSync(E5_PYTHON);
// PKM_DENSE_DOWNLOAD=1: download multilingual-e5-small from huggingface.co through the kernel's egress proxy (~470 MB).
const download = process.env.PKM_DENSE_DOWNLOAD === "1";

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

const until = async (check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await new Promise(r => setTimeout(r, 100));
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

test("dense retrieval in the real kernel and sandbox: folder grant, sandboxed import, dense / hybrid routes, Python helper",
  { skip: missing.length ? `not built: ${missing.join(", ")}` : false, timeout: real || download ? 900_000 : 120_000 }, async t => {
  const { dir: scratch, using } = scratchDir(t, "pkm-dense-e2e-");
  const root = path.join(scratch, "root");
  fs.cpSync(fixture, root, { recursive: true });
  const kernel = spawn(kernelBin, ["--root", root, "--plugin-host", pluginHost, "--node", process.execPath, "--watch-debounce-ms", "50"],
    { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PKM_SECRETS_BACKEND: "file" } });
  let stderr = "";
  kernel.stderr.on("data", chunk => { stderr += chunk; });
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
  const models = (method, params = {}) => call("capabilities.call", { capability: "pkm.retrieval.models", method, params, deadlineMs: 600_000 });
  const dense = (method, params = {}) => call("capabilities.call", { capability: "pkm.retrieval.backend", provider: "pkm.retrieval-dense", method, params, deadlineMs: 600_000 });
  const search = params => call("capabilities.call", { capability: "pkm.retrieval", method: "search", params });
  const approve = async result => { assert.equal(result.state, "needs-approval", JSON.stringify(result)); await call("approvals.decide", { id: result.approval.id, decision: "approve" }); };

  // Without a model, every route answers with keyword results.
  const before = await until(async () => { const r = await search({ query: "retrieval", route: "dense" }); return r.ok && r.hits.length ? r : null; });
  assert.deepEqual([before.semantic_status, before.fallback?.to], ["fallback", "lexical"]);

  // The tiny model lives outside the Root: the sandboxed copy sees it only after the user granted the folder.
  const tiny = path.join(scratch, "models/tiny");
  fs.mkdirSync(tiny, { recursive: true });
  fs.writeFileSync(path.join(tiny, "config.json"), JSON.stringify({ format: "pkm-hash", dimensions: 256, name: "Tiny" }));
  fs.writeFileSync(path.join(tiny, "synonyms.json"), JSON.stringify({ design: ["design", "architecture", "layering"] }));
  await approve((await models("import", { path: tiny, id: "tiny" })).result);
  const imported = await models("import", { path: tiny, id: "tiny" });
  assert.deepEqual([imported.result.id, imported.result.verified, Object.keys(imported.result.files).sort()], ["tiny", true, ["config.json", "synonyms.json"]]);
  await models("use", { id: "tiny" });
  const ready = await until(async () => { const s = await dense("status"); return s.ready && !s.building ? s : null; });
  assert.ok(ready, "the dense index was built");
  assert.ok(ready.documents > 0);
  // "architecture" is not in the fixture's Retrieval Design note; the model maps it to "layering".
  const r = await until(async () => { const x = await search({ query: "retrieval architecture", route: "dense" }); return x.semantic_status === "ready" ? x : null; });
  assert.ok(r.hits.some(h => h.skill_id === "note:Projects/Retrieval Design"), JSON.stringify(r.hits.map(h => h.skill_id)));
  const hybrid = await search({ query: "retrieval architecture", features: true });
  assert.deepEqual([hybrid.requested_route, hybrid.route, hybrid.semantic_status], ["auto", "hybrid", "ready"]);
  assert.ok(hybrid.hits.every(h => h.features && "dense" in h.features));

  if (python3) {
    // The same model through the Python helper, a pkm.process child inside the sandbox; a Python outside /usr needs
    // the user's grant of its folder first.
    await models("configure", { python: python3, hashInPython: true });
    let check = await models("check");
    if (check.problem?.approval) {
      assert.match(check.message, /needs your permission to use the Python in/);
      await call("approvals.decide", { id: check.problem.approval.id, decision: "approve" });
      check = await models("check");
    }
    assert.equal(check.ok, true, check.message);
    assert.equal((await search({ query: "retrieval architecture", route: "dense" })).semantic_status, "ready");
  }

  if (real) {
    // The real model: import from the Hugging Face cache (grant: the cache's repository folder, the snapshot links into
    // its blobs), verify against the published checksums, run with the PKM retrieval environment (grant: that folder).
    await approve((await models("import", { path: E5 })).result);
    const e5 = (await models("import", { path: E5 })).result;
    assert.deepEqual([e5.id, e5.pinned, e5.dimensions], ["multilingual-e5-small", true, 384]);
    await models("configure", { python: E5_PYTHON, hashInPython: false });
    await models("use", { id: "multilingual-e5-small" });
    const pending = await until(async () => (await dense("status")).runtime.problem?.approval ?? null);
    await call("approvals.decide", { id: pending.id, decision: "approve" });
    await models("configure", {});
    const s = await until(async () => { const x = await dense("status"); return x.ready && !x.building && x.model.id === "multilingual-e5-small" ? x : null; }, 300_000);
    assert.ok(s, "the e5 index was built");
    const en = await until(async () => { const x = await search({ query: "how are search requests sent to engines and combined", route: "dense" }); return x.semantic_status === "ready" ? x : null; }, 60_000);
    assert.ok(en.hits.slice(0, 3).some(h => h.skill_id === "note:Projects/Retrieval Design"), JSON.stringify(en.hits.map(h => h.skill_id)));
    // PKM_DENSE_GPU=1 on a computer with a GPU: the user's click (a userAction call) lets the sandboxed helper use it
    // (kernel grant device:gpu binds its device nodes into the child); the model then runs on the GPU in fp16.
    if (process.env.PKM_DENSE_GPU === "1") {
      const asked = await call("capabilities.call", { capability: "pkm.retrieval.models", method: "configure", params: { device: "gpu" }, userAction: true, deadlineMs: 600_000 });
      assert.equal(asked.config.device, "gpu", JSON.stringify(asked.result));
      const check = await models("check");
      assert.equal(check.ok, true, check.message);
      const st = await dense("status");
      assert.ok(["cuda", "rocm"].includes(st.speed.device?.kind) && st.speed.device.fp16, JSON.stringify(st.speed));
      t.diagnostic(`model on ${st.speed.device.kind} ${st.speed.device.index} (${st.speed.device.name})`);
    }
  }

  if (download) {
    const asked = (await models("install", { model: "multilingual-e5-small" })).result;
    await approve(asked);
    assert.equal((await models("install", { model: "multilingual-e5-small" })).result.state, "running");
    const job = await until(async () => (await models("list")).jobs.find(j => j.id === "multilingual-e5-small" && j.state !== "running"), 840_000);
    assert.equal(job?.state, "done", job?.error);
    const m = (await models("list")).models.find(x => x.id === "multilingual-e5-small");
    assert.deepEqual([m.source.kind, m.pinned, m.verified], ["download", true, true]);
  }
});
