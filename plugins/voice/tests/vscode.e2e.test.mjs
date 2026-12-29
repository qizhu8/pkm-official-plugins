// On a real PKM kernel in its sandbox: the switch for VS Code's voice opens the port, VS Code gets in with the address PKM gives,
// another address after "renew", nothing listens when it is off. The recognizer and the voice are pretended.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog, VSCODE_PORT } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const skip = needsPkm || (process.platform !== "linux" && "Linux harness");
/** A model that passes words on when it is told to, and else says one sentence. */
const BRAIN = `const text = c => typeof c === "string" ? c : c.map(p => p.text ?? "").join("");
export default { capabilities: { "pkm.model": { describe: () => ({ kind: "other", label: "Brain", configured: true, auth: "ok", embeddings: false, defaultModel: "brain" }),
  models: () => ({ models: [{ id: "brain", label: "Brain", contextWindow: 32000, maxOutputTokens: 1024, status: "active", capabilities: { tools: true, vision: false, reasoning: null } }] }),
  async chat(p, ctx, c) {
    const last = p.messages.at(-1), said = text(last.content), m = /[Tt]ell the (\\w+) to (.*)$/.exec(said);
    if (/^work on/.test(said)) await new Promise((_, no) => c.signal.addEventListener("abort", () => no(new Error("cancelled"))));
    const calls = last.role !== "tool" && m ? [{ id: "t" + Date.now(), name: "tell_chat", arguments: JSON.stringify({ called: m[1], words: m[2] }) }] : [], answer = calls.length || last.role === "tool" ? "" : "Two letters came today.";
    if (answer) await c.stream?.write(JSON.stringify({ type: "text", text: answer }) + "\\n");
    for (const call of calls) await c.stream?.write(JSON.stringify({ type: "tool_call", call }) + "\\n");
    return { model: p.model, text: answer, toolCalls: calls, finishReason: calls.length ? "tool_calls" : "stop", usage: { inputTokens: 1, outputTokens: 1 } };
  } } } };`;
const until = async (what, f, ms = 30_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 25))) { const v = await f(); if (v) return v; } assert.fail(`no ${what} in time`); };
const session = url => new Promise(resolve => {
  const ws = new WebSocket(`${url}?token=gho_pretended`, { headers: { origin: "vscode-file://vscode-app" } });
  ws.onopen = () => ws.send(JSON.stringify({ type: "start_session", session_context: { sessions: [] } }));
  ws.onmessage = e => { if (JSON.parse(e.data).type === "session_init") resolve(ws); };
  ws.onerror = () => resolve(null);
});

async function world(t) {
  const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs"), base = path.join(here, "tests/.scratch"), pin = dir => execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: dir });
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "v-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice"), voice = path.join(root, ".pkm/kernel/data/pkm.voice/voice");
  atEnd(t, () => removeScratch(scratch));
  for (const f of ["dist", "ui", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  pin(copy);
  const k = await startKernel(root, ["--dev"]);
  atEnd(t, () => k.stop());
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const dir = path.join(voice, `${p.id}-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }
  return { k, scratch, copy, voice, pin, cap: (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000 }) };
}
const address = s => JSON.parse(`{${s.line.slice(0, -1)}}`)["agents.voice.backendUrl"];

// One after the other: both need the one port that stands in VS Code's settings.
test("switched on, VS Code gets in with the address PKM gives; renewed or off, the old one is worth nothing", { skip, timeout: 120_000 }, async t => {
  const w = await world(t), cap = (method, params) => w.cap("pkm.voice", method, params);
  await w.k.call("plugins.install", { path: w.copy, bundled: true });
  assert.deepEqual([(await cap("vscode.state")).on, (await cap("vscode.state")).open], [false, false], "off until he switches it on");
  await cap("vscode.seen", { url: null });
  let s = await cap("vscode.set", { on: true });
  // The port is always the same one; on this server somebody else may have it.
  if (s.problem === "port") return t.skip(`port ${VSCODE_PORT} is in use`);
  const url = address(s), ws = await session(url);
  assert.ok(ws, "VS Code gets in"); assert.equal((await cap("vscode.state")).connected, true);
  assert.ok(!JSON.stringify(await cap("state")).includes(url.split("/")[3]), "the secret is only in the answer to its own page");
  const closed = new Promise(r => { ws.onclose = e => r(e.code); });
  s = await cap("vscode.set", { renew: true });
  assert.equal(await closed, 1001);
  assert.equal(await session(url), null, "the old address");
  (await session(address(s))).close();
  const last = address(s);
  const answer = await cap("vscode.seen", { url: last, version: "1.151.1" });
  assert.deepEqual([answer.mine, answer.back, answer.want.settings["dictation.model"]], [true, false, "mai"], "PKM's extension sets the rest");
  assert.equal((await cap("vscode.set", { on: false })).open, false);
  assert.equal((await cap("vscode.seen", { url: last })).back, true, "PKM's extension takes the lines out");
  assert.equal(await session(last), null, "off");
});

test("PKM itself behind VS Code's voice: it answers, and passes his words to one of its own Chats only after his yes", { skip, timeout: 120_000 }, async t => {
  const w = await world(t), { cap, k } = w, chat = (method, params) => cap("pkm.chat", method, params), brain = path.join(w.scratch, "brain");
  for (const p of ["settings", "work", "chat"]) { const dir = path.join(pkmRepo, "plugins", p); if (fs.existsSync(dir)) await k.call("plugins.install", { path: dir, bundled: true }); }
  await k.call("plugins.install", { path: w.copy, bundled: true });
  if (!(await cap("pkm.voice", "call.manager")).there) return t.skip("this PKM has no manager yet (5.1.46)");
  fs.mkdirSync(brain); fs.writeFileSync(path.join(brain, "index.mjs"), BRAIN);
  fs.writeFileSync(path.join(brain, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "example.brain", name: "Brain", description: "Scripted", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, files: {} }));
  w.pin(brain); await k.call("plugins.install", { path: brain, allowUnsigned: true });
  const model = { provider: "example.brain", id: "brain" }, { chat: upload } = await chat("create", { title: "Upload April", model, taskProfile: null });
  await chat("send", { chatId: upload.id, text: "work on it" });
  await chat("configure", { chatId: (await chat("manager.open")).chatId, model });
  await cap("pkm.voice", "vscode.seen", { url: null });
  const s = await cap("pkm.voice", "vscode.set", { on: true, talk: true });
  if (s.problem === "port") return t.skip(`port ${VSCODE_PORT} is in use`);

  const said = path.join(w.voice, "said.json"); fs.writeFileSync(said, "[]");
  const ws = await session(address(s)), got = [], send = m => ws.send(JSON.stringify(m)), sound = Buffer.alloc(1024).toString("base64");
  let n = 0, talking = null; atEnd(t, () => clearInterval(talking));
  ws.onmessage = e => { const m = JSON.parse(e.data); got.push(m); if (m.type === "tool_call") send({ type: "tool_result", call_id: m.call_id, result: m.name === "get_session_info" ? JSON.stringify({ sessions: [{ id: "a:/1", label: "Website", state: "idle", is_active: true }] }) : "error" }); if (m.playback_id && m.is_final) send({ type: "narration_playback_complete", playback_id: m.playback_id }); };
  send({ type: "set_turn_config", turn_config: { auto_end_mode: "vad", silence_ms: 200, stop_phrases: [] } });
  const user = async text => { const id = `t${++n}`; fs.writeFileSync(said, JSON.stringify([text])); send({ type: "ptt_start", turn_id: id, passive: true }); talking = setInterval(() => send({ type: "ptt_audio_chunk", audio: sound }), 15); await until(`the end of "${text}"`, () => got.some(m => m.type === "turn_auto_ended" && m.turn_id === id)); clearInterval(talking); };
  const shown = () => got.filter(m => m.type === "audio_response" && m.is_first_chunk && m.transcript).map(m => m.transcript);
  await user("What came by mail?"); await until("PKM's answer", () => shown().some(x => /Two letters came today/.test(x)));
  await user("Tell the upload to skip row 12");
  await until("the question", () => shown().some(x => /To “Upload April”: “skip row 12”/.test(x)));
  assert.equal((await chat("manager.get")).forwards[0].state, "held");
  await new Promise(r => setTimeout(r, 1500)); // the question is heard to its end
  await user("Yes, send it.");
  await until("sent", async () => ["waiting", "read"].includes((await chat("manager.get")).forwards[0].state));
  assert.ok(!got.some(m => m.type === "tool_call" && m.name === "send_to_chat"), "it is not for an agent of VS Code");
});
