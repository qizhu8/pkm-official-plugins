// Voice as steps of a Recipe on a real PKM kernel with PKM's own Recipes and a real MCP gateway for the agent: he runs it, a schedule
// runs it, an agent asks for it. A sound file is made each time it may be, and nothing is ever played. The engine is a pretend one.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsActions } from "../../../test-support/automations.mjs";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const skip = needsPkm || needsActions || (process.platform !== "linux" && "Linux harness");
const until = async (what, check, ms = 20_000) => { let v; for (const end = Date.now() + ms; ;) { v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 50)); } };
const text = { type: "string", description: "What it says" };
const RECIPE = { schema: "pkm.automation/v1",
  card: { name: "morning_text", title: { en: "Morning text", "zh-hans": "早安" }, version: "1.0", when: "Use this to make a sound of the morning text and check it.", effects: ["write-local", "use-gpu"], again: "safe",
    inputs: { type: "object", additionalProperties: false, required: ["text"], properties: { text } },
    output: { type: "object", additionalProperties: false, required: ["sound", "heard"], properties: { sound: { type: "string", kind: "audio" }, heard: { type: "string" } } } },
  steps: [{ id: "make", use: "speak_text@1", with: { text: "$inputs.text" } }, { id: "check", use: "transcribe_audio@1", with: { sound: "$steps.make.output.sound" } }],
  result: { sound: "$steps.make.output.sound", heard: "$steps.check.output.text" } };

test("a Recipe that makes a sound file: by his click, on a schedule, for an agent; nothing is played", { skip, timeout: 180_000 }, async t => {
  const { firstParty, kernelBin, startSocketKernel } = await kernelHelpers(), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "r-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice");
  for (const f of ["dist", "ui", "assets", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: copy });
  fs.mkdirSync(path.join(root, "automations/morning_text"), { recursive: true });
  fs.writeFileSync(path.join(root, "automations/morning_text/automation.json"), JSON.stringify(RECIPE));
  const k = await startSocketKernel(root, ["--test-mode", "--dev"]);
  t.after(async () => { await k.stop().catch(() => undefined); removeScratch(scratch); });
  const put = await firstParty(k, scratch);
  for (const p of ["settings", "action-host", "workflows"]) await put(path.join(pkmRepo, "plugins", p));
  const data = path.join(root, ".pkm/kernel/data/pkm.voice");
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const dir = path.join(data, "voice", `${p.id}-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }
  await k.call("plugins.install", { path: copy, bundled: true });
  const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, ...more }), au = (method, params, more) => cap("pkm.workflows", `automations.${method}`, params, more);
  const engines = () => execFileSync("ps", ["-eo", "args"], { encoding: "utf8", maxBuffer: 1e9 }).split("\n").filter(l => l.includes(`${scratch}/`) && l.includes("engine.js")).length;
  const sounds = () => { try { return fs.readdirSync(path.join(root, "automations/.files")).filter(f => f.startsWith("voice-")).length; } catch { return 0; } };
  const silent = async () => assert.equal((await cap("pkm.voice", "now")).now, null, "nothing is being read aloud");
  const pending = async () => (await k.call("approvals.list", { state: "pending" })).approvals;
  const known = await until("the two Actions", async () => { const all = (await au("library")).automations; return ["morning_text", "speak_text", "transcribe_audio"].every(n => all.some(a => a.name === n)) && all; });
  assert.deepEqual(known.flatMap(a => a.problems ?? []), []);
  assert.equal(engines(), 0, "no model for an Action that nobody runs");

  const mine = await au("call", { name: "morning_text", inputs: { text: "Good morning." }, wait: 40 }, { userAction: true });
  assert.deepEqual([mine.status, mine.output?.heard, fs.readFileSync(mine.output?.sound).subarray(0, 4).toString(), sounds()], ["done", "What was recorded.", "RIFF", 1], JSON.stringify(mine));
  await silent();

  // By the clock he is not there: PKM asks before the file is written.
  await au("schedules.save", { name: "morning_text", every: { kind: "interval", minutes: 5 }, inputs: { text: "The schedule speaks." } }, { userAction: true });
  await k.call("kernel.test.advance", { ms: 6 * 60_000 });
  const [asked] = await until("question for the schedule", async () => { const all = await pending(); return all.length && all; });
  assert.deepEqual([asked.resource, sounds()], ["pkm.voice/speak_text", 1]);
  await k.call("approvals.decide", { id: asked.id, decision: "approve" });
  await until("the schedule's file", () => sounds() === 2);
  await silent();
  for (const s of (await au("read", { name: "morning_text" })).schedules) await au("schedules.delete", { id: s.id }, { userAction: true });

  // An agent, through its own gateway.
  const child = spawn(kernelBin, ["mcp", "--root", root], { stdio: ["pipe", "pipe", "ignore"] }), waiting = new Map();
  t.after(() => child.kill());
  let id = 0, buffer = "";
  child.stdout.on("data", d => { buffer += d; for (let i; (i = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(i + 1)) { const m = JSON.parse(buffer.slice(0, i)); if (m.id !== undefined) waiting.get(m.id)?.(m); } });
  const send = (method, params) => new Promise(resolve => { waiting.set(++id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test-agent", version: "1" } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const tool = async (name, args) => { const { result, error } = await send("tools/call", { name, arguments: args }); return error?.message ?? result.content[0].text; };
  const agents = tool("automation_run", { name: "speak_text", inputs: { text: "An agent speaks." } });
  const [again] = await until("question for the agent", async () => { const all = await pending(); return all.length && all; });
  assert.deepEqual([again.resource, sounds()], ["pkm.voice/speak_text", 2]);
  await k.call("approvals.decide", { id: again.id, decision: "approve" });
  await until("the agent's file", () => sounds() === 3);
  await agents;
  await silent();
  await until("end of the model after the last step", () => engines() === 0, 30_000);
});
