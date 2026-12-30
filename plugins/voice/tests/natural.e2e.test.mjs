// The natural voice on a real PKM kernel, in its sandbox: only the user's click lets the program see the graphics card, and
// the sound comes through the kernel. The program is a pretend one; with PKM_VOICE_REAL=<folder with pkm-natural and
// <model>.gguf> it is the real one on this computer's card, and the times are printed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), real = process.env.PKM_VOICE_REAL, model = process.env.PKM_VOICE_MODEL ?? "qwen3-tts";
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = needsPkm ? {} : await import("../../realbrowser/tests/support/kernel.mjs");

test("in the sandbox: no card without the click; then it speaks, one process, gone when it is stopped", { skip: needsPkm || (process.platform !== "linux" || process.arch !== "x64") && "Linux x64", timeout: 180_000 }, async t => {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "n-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice");
  for (const f of ["dist", "ui", "assets", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", ".", "dist", "ui", "assets"], { cwd: copy });
  const k = await startKernel(root, []);
  t.after(async () => { await k.stop().catch(() => undefined); removeScratch(scratch); });
  await k.call("plugins.install", { path: path.join(pkmRepo, "plugins/settings"), bundled: true });
  await k.call("plugins.install", { path: copy, bundled: true });
  const cap = (method, params = {}, more = {}) => k.call("capabilities.call", { capability: "pkm.voice", method, params, deadlineMs: 120_000, ...more });
  await cap("state");
  const voice = path.join(root, ".pkm/kernel/data/pkm.voice/voice"), id = { "qwen3-tts": "qwen3tts", voxcpm2: "voxcpm2" }[model];
  for (const p of catalog()) if (["natural", id].includes(p.id)) {
    const dir = path.join(voice, `${p.id}-${p.version}`);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version }));
    if (p.id === "natural") { if (real) fs.copyFileSync(path.join(real, "pkm-natural"), path.join(dir, "pkm-natural")); else { fs.copyFileSync(path.join(here, "tests/support/fake-natural.mjs"), path.join(dir, "fake.mjs")); fs.writeFileSync(path.join(dir, "pkm-natural"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, "fake.mjs")}"\n`); } fs.chmodSync(path.join(dir, "pkm-natural"), 0o755); }
    else if (real) fs.linkSync(fs.realpathSync(path.join(real, `${model}.gguf`)), path.join(dir, "model.gguf"));
  }
  const there = (await cap("models")).models.find(m => m.id === model);
  assert.equal(there.installed, true);
  if (!there.card.there) return void t.diagnostic("no graphics card here: only that nothing is offered was tested");
  const speak = async text => { const at = performance.now(), r = await k.call("capabilities.call", { capability: "pkm.speech", method: "synthesize", params: { text }, deadlineMs: 120_000 }); return { ...r, took: Math.round(performance.now() - at) }; };
  // No click yet: the kernel does not show the card, whatever is said or shown.
  const granted = async () => JSON.stringify(await k.call("permissions.list", { plugin: "pkm.voice" })).includes("device:gpu");
  await cap("models.use", { id: model }); await speak("Not yet.").catch(() => undefined);
  assert.equal(await granted(), false);
  const click = await cap("card", { id: model }, { userAction: true });
  if (!click.ok) { assert.ok(["busy", "full", "small", "none"].includes(click.problem)); return void t.diagnostic(`the card cannot be used now (${click.problem}): ${click.text.en}`); }
  assert.equal(await granted(), true);
  await cap("models.use", { id: model });
  const first = await speak("你好，今天下午三点开会。"), later = await speak("The report is ready, and three questions are still open.");
  for (const r of [first, later]) assert.ok(r.ms > 900 && r.ms < 12_000 && r.rate === (model === "voxcpm2" && real ? 48_000 : 24_000), JSON.stringify(r));
  t.diagnostic(`${real ? model : "pretend"}: first ${first.took} ms (${first.ms} ms of sound), then ${later.took} ms (${later.ms} ms of sound)`);
  const mine = async () => (await k.call("kernel.processes")).processes.find(p => p.id === "pkm.voice" || p.plugin === "pkm.voice")?.children ?? [];
  assert.equal((await mine()).filter(c => /natural|node|sh|bwrap/.test(c.name)).length > 0, true, JSON.stringify(await mine()));
  if (real) t.diagnostic(execFileSync("nvidia-smi", ["--query-compute-apps=pid,name,used_memory", "--format=csv,noheader"]).toString().trim());
  await cap("models.remove", { id: model });
  for (const end = Date.now() + 8000; (await mine()).length; await new Promise(r => setTimeout(r, 100))) assert.ok(Date.now() < end, "a process stayed");
  assert.ok(!fs.existsSync(voice) || !fs.readdirSync(voice).some(f => /^(natural|compiled)/.test(f)));
});
