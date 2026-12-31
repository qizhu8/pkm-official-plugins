// Two real PKM kernels in their sandboxes, joined by the real Portal: one lends its graphics card, the other one listens and speaks with it after one
// click. The models are pretend ones (bench/far.mjs has the real ones, and the times).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog, toWav } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = needsPkm ? {} : await import("../../realbrowser/tests/support/kernel.mjs");
const until = async (what, check, ms = 30_000) => { let last; for (const end = Date.now() + ms; ;) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time ${last ?? ""}`); await new Promise(r => setTimeout(r, 60)); } };

/** Two PKM of his, joined by Portal, not yet marked Mine. null: no graphics card can be used here. */
async function two(t, pcParts) {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "f-"))), copy = path.join(scratch, "voice"), kernels = [];
  t.after(async () => { await Promise.all(kernels.map(k => k.stop().catch(() => undefined))); removeScratch(scratch); });
  for (const f of ["dist", "ui", "assets", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", ".", "dist", "ui", "assets"], { cwd: copy });
  // Nothing is downloaded there: the engine is the real one, which finds the pauses with what comes with the plugin.
  const plain = path.join(scratch, "plain");
  fs.cpSync(copy, plain, { recursive: true }); fs.copyFileSync(path.join(here, "dist/engine.js"), path.join(plain, "dist/engine.js"));
  // A sentence waits 25 s for a computer that is away: here two.
  const bundle = path.join(plain, "dist/index.js"), long = /(var LONGEST_MS\d* = )25e3;/g, text = fs.readFileSync(bundle, "utf8");
  assert.equal(text.match(long)?.length, 1);
  fs.writeFileSync(bundle, text.replace(long, "$12e3;"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", ".", "dist", "ui", "assets"], { cwd: plain });
  const start = async (name, parts) => {
    const root = path.join(scratch, name), k = await startKernel(root, ["--test-mode"]), voice = path.join(root, ".pkm/kernel/data/pkm.voice/voice");
    kernels.push(k);
    for (const p of ["settings", "portal-network"]) await k.call("plugins.install", { path: path.join(pkmRepo, "plugins", p), bundled: true });
    await k.call("plugins.install", { path: parts.length ? copy : plain, bundled: true });
    const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000, ...more }), v = (method, params, more) => cap("pkm.voice", method, params, more);
    // Its folder; nothing that looks around for other computers yet, or that answer would be kept for some seconds.
    await v("dictate.state");
    for (const p of catalog()) if (parts.includes(p.id)) {
      const dir = path.join(voice, `${p.id}-${p.version}`);
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version }));
      if (p.id === "natural") { fs.copyFileSync(path.join(here, "tests/support/fake-natural.mjs"), path.join(dir, "fake.mjs")); fs.writeFileSync(path.join(dir, "pkm-natural"), `#!/bin/sh\nPKM_FAKE_HEARS="${voice}/hears.json" exec "${process.execPath}" "${path.join(dir, "fake.mjs")}"\n`, { mode: 0o755 }); }
    }
    await cap("pkm.portal", "rename", { alias: name });
    return { k, cap, v, voice, hears: list => fs.writeFileSync(path.join(voice, "hears.json"), JSON.stringify(list)) };
  };
  const [server, pc] = await Promise.all([start("server", ["runtime", "vad", "asr", "natural", "qwen3asr", "qwen3tts"]), start("pc", pcParts)]);
  if (!(await server.v("models")).models.find(m => m.id === "qwen3-asr").card.there) return void t.diagnostic("no graphics card here");
  for (const id of ["qwen3-asr", "qwen3-tts"]) { const c = await server.v("card", { id }, { userAction: true }); if (!c.ok) return void t.diagnostic(`the card cannot be used now: ${c.problem}`); }
  const { code } = await server.cap("pkm.portal", "invite", { port: 0 }), port = new URL(JSON.parse(Buffer.from(code.slice(8), "base64url").toString("utf8")).u).port;
  await pc.k.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await pc.cap("pkm.portal", "join", { code });
  const ids = await until("both", async () => { const [a, b] = [await server.cap("pkm.portal", "nodes.list"), await pc.cap("pkm.portal", "nodes.list")]; return a.nodes[0]?.presence === "online" && b.nodes[0]?.presence === "online" && { server: a.self.hostId, pc: b.self.hostId }; });
  return { server, pc, ids, kernels };
}
const skip = needsPkm || (process.platform !== "linux" || process.arch !== "x64") && "Linux x64";

// Each has kernels of its own: they run side by side.
describe("two computers", { concurrency: true }, () => {
test("his other computer listens and speaks after one click; without it this one goes on; a computer that is not Mine is refused", { skip, timeout: 180_000 }, async t => {
  const w = await two(t, ["runtime", "vad", "asr", "tts"]);
  if (!w) return;
  const { server, pc, ids, kernels } = w;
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
  await server.v("set", { lend: true }); await server.k.stop(); kernels.splice(kernels.indexOf(server.k), 1);
  assert.equal(await hear(), "What was recorded.");
  assert.equal((await pc.cap("pkm.speech", "synthesize", { text: "The report is ready." })).rate, 16_000);
  assert.equal((await pc.v("far", { on: false })).far.chosen, null);
});

test("nothing is downloaded here: his other computer listens, words come while he speaks, and it is always said where", { skip, timeout: 180_000 }, async t => {
  const w = await two(t, []);
  if (!w) return;
  const { server, pc, ids, kernels } = w, status = () => pc.cap("pkm.speech", "status");
  assert.equal((await pc.v("dictate.state")).ready, false);
  await until("what is missing", async () => (await pc.v("state")).far.unmarked?.includes("server"));
  await server.cap("pkm.portal", "trust.set", { hostId: ids.pc, ownership: "mine" }); await pc.cap("pkm.portal", "trust.set", { hostId: ids.server, ownership: "mine" });
  await assert.rejects(pc.cap("pkm.speech", "listenAt", { at: "server", id: "somebody" }), /not one of your own/);
  const { offer } = await until("the offer", async () => { const s = await status(); return s.offer && s; }, 90_000);
  assert.deepEqual([offer.at, offer.id, offer.name, offer.lines.map(l => l.en)], ["server", ids.server, "server", ["This computer · Voice model not found", "server · ready (Qwen3-ASR)"]]);
  assert.match(offer.text.en, /goes from this computer to server, is written down there and not kept/);
  assert.equal((await pc.cap("pkm.speech", "listenAt", { at: "server", id: offer.id })).transcribe, true);
  assert.equal((await pc.v("state")).far.chosen.voice, false, "he agreed to listening only");

  // A real voice, as a microphone brings it.
  const { fromAdpcm, resample } = await import("../dist/index.js"), voice = resample({ pcm: fromAdpcm(fs.readFileSync(path.join(here, "assets/sample-qwen3-tts-zh.adpcm"))), rate: 24_000 }, 16_000), sound = Buffer.concat([Buffer.alloc(16_000), voice, Buffer.alloc(48_000)]);
  const dictate = async () => {
    const { id, on } = await pc.v("dictate.open"), all = [];
    for (let n = 0, at = 0; at < sound.length; n++, at += 6400) { all.push(...(await pc.v("dictate.push", { id, n, pcm: sound.subarray(at, at + 6400).toString("base64") })).words); await new Promise(r => setTimeout(r, 80)); }
    all.push(...(await pc.v("dictate.close", { id })).words);
    return { on, all, text: all.filter(x => x.ev === "final").map(x => x.text).join("") };
  };
  const words = "你好，我是 PKM，今天做什么？", lasting = () => server.hears(Array.from({ length: 60 }, () => ({ text: words })));
  lasting();
  const first = await dictate();
  assert.deepEqual([first.on, first.text.includes(words)], ["server", true], JSON.stringify(first.all));
  lasting();
  const second = await dictate();
  assert.ok(second.all.findIndex(x => x.ev === "partial" && x.text) < second.all.findIndex(x => x.ev === "final"), `words before the end: ${JSON.stringify(second.all)}`);
  lasting();
  assert.equal((await pc.cap("pkm.speech", "transcribe", { base64: toWav({ pcm: sound, rate: 16_000 }).toString("base64") })).text, words);
  assert.deepEqual((await pc.v("dictate.state")).where.at, "server");

  await server.k.stop(); kernels.splice(kernels.indexOf(server.k), 1);
  await assert.rejects(pc.cap("pkm.speech", "transcribe", { base64: toWav({ pcm: sound, rate: 16_000 }).toString("base64") }, { deadlineMs: 60_000 }), /server does not answer/);
  const gone = await status();
  assert.deepEqual([gone.transcribe, gone.listensOn.lines.at(-1).en], [false, "server · cannot be reached"]);
  assert.equal((await pc.v("dictate.state")).where.at, "nowhere");
});
});
