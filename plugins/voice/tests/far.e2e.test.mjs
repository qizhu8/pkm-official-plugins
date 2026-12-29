// Two real PKM kernels in their sandboxes, joined by the real Portal: one lends its graphics card, the other one listens and speaks with it after one
// click. The models are pretend ones (bench/far.mjs has the real ones, and the times).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog, toWav } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = needsPkm ? {} : await import("../../realbrowser/tests/support/kernel.mjs");
const until = async (what, check, ms = 30_000) => { let last; for (const end = Date.now() + ms; ;) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time ${last ?? ""}`); await new Promise(r => setTimeout(r, 60)); } };

test("his other computer listens and speaks after one click; without it this one goes on; a computer that is not Mine is refused", { skip: needsPkm || (process.platform !== "linux" || process.arch !== "x64") && "Linux x64", timeout: 180_000 }, async t => {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "f-"))), copy = path.join(scratch, "voice"), kernels = [];
  t.after(async () => { await Promise.all(kernels.map(k => k.stop().catch(() => undefined))); removeScratch(scratch); });
  for (const f of ["dist", "ui", "assets", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", ".", "dist", "ui", "assets"], { cwd: copy });
  const start = async (name, parts) => {
    const root = path.join(scratch, name), k = await startKernel(root, ["--test-mode"]), voice = path.join(root, ".pkm/kernel/data/pkm.voice/voice");
    kernels.push(k);
    for (const p of ["settings", "portal-network"]) await k.call("plugins.install", { path: path.join(pkmRepo, "plugins", p), bundled: true });
    await k.call("plugins.install", { path: copy, bundled: true });
    const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000, ...more }), v = (method, params, more) => cap("pkm.voice", method, params, more);
    await v("state");
    for (const p of catalog()) if (parts.includes(p.id)) {
      const dir = path.join(voice, `${p.id}-${p.version}`);
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version }));
      if (p.id === "natural") { fs.copyFileSync(path.join(here, "tests/support/fake-natural.mjs"), path.join(dir, "fake.mjs")); fs.writeFileSync(path.join(dir, "pkm-natural"), `#!/bin/sh\nPKM_FAKE_HEARS="${voice}/hears.json" exec "${process.execPath}" "${path.join(dir, "fake.mjs")}"\n`, { mode: 0o755 }); }
    }
    await cap("pkm.portal", "rename", { alias: name });
    return { k, cap, v, voice, hears: list => fs.writeFileSync(path.join(voice, "hears.json"), JSON.stringify(list)) };
  };
  const server = await start("server", ["runtime", "vad", "asr", "natural", "qwen3asr", "qwen3tts"]), pc = await start("pc", ["runtime", "vad", "asr", "tts"]);
  if (!(await server.v("models")).models.find(m => m.id === "qwen3-asr").card.there) return void t.diagnostic("no graphics card here");
  for (const id of ["qwen3-asr", "qwen3-tts"]) { const c = await server.v("card", { id }, { userAction: true }); if (!c.ok) return void t.diagnostic(`the card cannot be used now: ${c.problem}`); }
  const { code } = await server.cap("pkm.portal", "invite", { port: 0 }), port = new URL(JSON.parse(Buffer.from(code.slice(8), "base64url").toString("utf8")).u).port;
  await pc.k.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await pc.cap("pkm.portal", "join", { code });
  const ids = await until("both", async () => { const [a, b] = [await server.cap("pkm.portal", "nodes.list"), await pc.cap("pkm.portal", "nodes.list")]; return a.nodes[0]?.presence === "online" && b.nodes[0]?.presence === "online" && { server: a.self.hostId, pc: b.self.hostId }; });
  // Mine only here: nothing is offered.
  await pc.cap("pkm.portal", "trust.set", { hostId: ids.server, ownership: "mine" });
  await assert.rejects(pc.v("far", { hostId: ids.server }), /does not answer|not one of your own/);
  assert.deepEqual((await pc.v("state")).far.offers, []);
  await server.cap("pkm.portal", "trust.set", { hostId: ids.pc, ownership: "mine" });

  const on = (await pc.v("far", { hostId: ids.server })).far.chosen;
  assert.deepEqual([on.alias, on.up, on.ear, !!on.speaker], ["server", true, true, true]);
  const wav = toWav({ pcm: Buffer.alloc(48_000, 9), rate: 16_000 }).toString("base64"), hear = async () => (await pc.cap("pkm.speech", "transcribe", { base64: wav })).text;
  // It wakes up with the first sentences.
  await until("its text", async () => { server.hears([{ text: "What was re-corded, better." }]); return await hear() === "What was re-corded, better."; });
  assert.equal((await pc.v("dictate.state")).on, "server");
  const spoken = await pc.cap("pkm.speech", "synthesize", { text: "The report is ready." });
  assert.ok(spoken.rate === 24_000 && spoken.ms > 1500, JSON.stringify(spoken));
  // Switched off there, then gone: the words are those of this computer.
  await server.v("set", { lend: false });
  assert.equal(await hear(), "What was recorded.");
  assert.equal((await pc.v("dictate.state")).on, undefined);
  await server.v("set", { lend: true }); await server.k.stop(); kernels.shift();
  assert.equal(await hear(), "What was recorded.");
  assert.equal((await pc.cap("pkm.speech", "synthesize", { text: "The report is ready." })).rate, 16_000);
  assert.equal((await pc.v("far", { on: false })).far.chosen, null);
});
