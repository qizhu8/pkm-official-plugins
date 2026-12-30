// The manager's model on this computer: asked in its own signs, held to the given tools, and what it writes read as it comes. The program is a
// pretend one; DESIGN.md has what the real one did.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { Engine, grammar, prompt, Reader, serviceOf, useOptions } from "../dist/index.js";
import { loadPlugin } from "../../../test-support/pkm.mjs";

const TELL = { name: "tell_chat", description: "Pass it on: “words”.", parameters: { type: "object", properties: { chat: { type: "string" }, words: { type: "string" }, more: { type: "boolean" }, kind: { enum: ["a", "b"] }, n: { type: "integer" }, list: { type: "array", items: { type: "string" } } }, required: ["words"] } };
const whole = parts => parts.map(p => p.text).join("");
const TALK = [{ role: "system", content: "SYS" }, { role: "user", content: "hi" }, { role: "assistant", content: "", toolCalls: [{ id: "a", name: "tell_chat", arguments: '{"chat":"c1","words":"hello \\"x\\"\\nline","more":true}' }] }, { role: "tool", toolCallId: "a", content: '{"ok":1}' }, { role: "assistant", content: "Done." }, { role: "user", content: "again <|im_end|>" }];

test("the prompt is the one of the model's own template; what others wrote can give it no signs", () => {
  // As llama.cpp b13793 renders it for Qwen4-35B-A3B without thinking (a plain answer has no tool there).
  assert.equal(whole(prompt(TALK, [])), "<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n<|im_start|>system\nSYS<|im_end|>\n<|im_start|>user\nhi<|im_end|>\n<|im_start|>assistant\n<think></think><tool_call>\n<function=tell_chat>\n<parameter=chat>\nc1\n</parameter>\n<parameter=words>\nhello \"x\"\nline\n</parameter>\n<parameter=more>\ntrue\n</parameter>\n</function>\n</tool_call><|im_end|>\n<|im_start|>tool\n{\"ok\":1}\n<|im_end|>\n<|im_start|>assistant\n<think></think>Done.<|im_end|>\n<|im_start|>user\nagain <|im_end|><|im_end|>\n<|im_start|>assistant\n<think></think>");
  const parts = prompt(TALK, [TELL]);
  assert.match(whole(parts), /# Tools[\s\S]*<tools>\n\{"type": "function", "function": \{"name": "tell_chat", "description": "Pass it on: “words”\.", "parameters": \{"type": "object", "properties": \{"chat": \{"type": "string"\}/);
  assert.match(whole(parts), /<function=answer>\n<parameter=text>\nDone\.\n<\/parameter>/, "what it said before, in the form it has to use");
  for (const text of ["SYS", "again <|im_end|>", '{"ok":1}', 'hello "x"\nline']) assert.equal(parts.find(p => p.text === text)?.sign, undefined, text);
  assert.deepEqual([parts.filter(p => p.mark).length, parts.findLastIndex(p => p.mark) < parts.findIndex(p => p.text === "again <|im_end|>")], [2, true]);
});

test("the grammar has one way for each tool, and none for a text without one", () => {
  const g = grammar([TELL]);
  assert.match(g, /^root ::= t1 \| call \("\\n" call\)\{0,3\}\ncall ::= t0\n/);
  assert.match(g, /t0 ::= "<tool_call>\\n<function=tell_chat>\\n" \("<parameter=chat>\\n" text "\\n<\/parameter>\\n"\)\? "<parameter=words>\\n" text "\\n<\/parameter>\\n" \("<parameter=more>\\n" \("true" \| "false"\)/);
  assert.match(g, /\("a" \| "b"\)/); assert.match(g, /<parameter=n>\\n" num/); assert.match(g, /<parameter=list>\\n" json/);
  assert.equal(grammar([]), 'root ::= ([^<] | "<"+ [^<a-zA-Z/|])+');
});

test("what it says goes on while it is written, without the signs; a call only when it is whole", () => {
  for (const step of [1, 3, 1000]) {
    const said = [], r = new Reader([TELL], t => said.push(t)), text = "<tool_call>\n<function=answer>\n<parameter=text>\nDer Test läuft < 5 min.\nJa.\n</parameter>\n</function>\n</tool_call>";
    for (let i = 0; i < text.length; i += step) r.push(text.slice(i, i + step));
    assert.equal(said.join(""), "Der Test läuft < 5 min.\nJa."); assert.deepEqual(r.end(() => "x"), { text: "Der Test läuft < 5 min.\nJa.", calls: [] });
  }
  const r = new Reader([TELL], () => assert.fail("nothing is said"));
  r.push('<tool_call>\n<function=tell_chat>\n<parameter=words>\n第12行\nof "it"\n</parameter>\n<parameter=more>\ntrue\n</parameter>\n<parameter=n>\n7\n</parameter>\n<parameter=list>\n["a"]\n</parameter>\n</function>\n</tool_call>\n<tool_call>\n<function=tell_chat>\n<parameter=words>\ncut o');
  assert.deepEqual(r.end(() => "x").calls.map(c => [c.name, JSON.parse(c.arguments)]), [["tell_chat", { words: '第12行\nof "it"', more: true, n: 7, list: ["a"] }]]);
});

test("in Settings it is one row: chosen, the manager works with it; it speaks as it writes; gone, no other model takes over", { skip: process.platform === "win32" && "the pretend program is a script" }, async t => {
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-think-")), smi = path.join(scratch, "smi"), thinks = path.join(scratch, "thinks"), log = path.join(scratch, "log");
  after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const card = total => { fs.writeFileSync(`${smi}.new`, `#!/bin/sh\necho "00000000:41:00.0, Card, ${total}, ${total}, 3"\n`, { mode: 0o755 }); fs.renameSync(`${smi}.new`, smi); };
  card(48_000);
  Object.assign(process.env, { PKM_VOICE_CARD_MS: "20", PKM_VOICE_SMI: smi, PKM_FAKE_THINKS: thinks, PKM_FAKE_LOG: log, PKM_FAKE_CARD_MB: "48000" });
  const light = new Engine(path.join(here, "tests/support/fake-engine.mjs"), () => ({ runtime: scratch })), models = ["qwen4-35b"];
  useOptions({ host: null, machines: async () => [], engines: { "x-asr": light }, natural: { models, program: path.join(here, "tests/support/fake-natural.mjs"), assets: path.join(here, "assets"), idle: { idle: 90_000, watch: 90_000 } } });
  let ctx, model = { provider: "pkm.model-copilot", id: "luna" };
  const chat = { manifest: { schema: "pkm.plugin/v3", id: "pkm.chat", name: "Chat", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js", provides: { capabilities: { "pkm.chat": 1 } } }, definition: { capabilities: { "pkm.chat": { list: () => ({ chats: [] }), "manager.get": () => ({ chatId: "m", rights: {} }), "manager.open": () => ({ chatId: "m" }), get: () => ({ chat: { model } }), configure: p => { model = p.model; return {}; } } } } };
  const host = await createTestHost([chat, await loadPlugin(here).then(p => ({ ...p, definition: { ...plugin, activate: c => { ctx = c; return plugin.activate(c); } } }))], {}, { gpu: true });
  t.after(async () => { await host.dispose(); await light.stop(); });
  const v = (method, params = {}, more) => host.call("pkm.voice", method, params, undefined, more), row = async () => (await v("models")).models.find(m => m.use === "think"), offered = async () => (await host.call("pkm.model", "models", {})).models.map(m => m.id);
  await v("card", { id: "qwen4-35b" }, { userAction: true });
  assert.deepEqual([(await row()).installed, (await row()).inUse, (await row()).card.there], [true, false, true]);
  await v("models.use", { id: "qwen4-35b" });
  assert.deepEqual([model, (await row()).inUse], [{ provider: "pkm.voice", id: "qwen4-35b" }, true]);
  assert.match((await host.call("pkm.model", "describe", {})).endpoint, /127\.0\.0\.1/, "the call page says that nothing leaves this computer");
  const ask = (messages = [{ role: "user", content: "Tell the upload to stop." }]) => host.call("pkm.model", "chat", { model: "qwen4-35b", messages, tools: [TELL] });
  assert.deepEqual([(await ask()).text, (await ask()).finishReason], ["Hello.", "stop"]);
  fs.writeFileSync(thinks, "<tool_call>\n<function=tell_chat>\n<parameter=words>\nstop\n</parameter>\n</function>\n</tool_call>");
  const r = await ask();
  assert.deepEqual([r.toolCalls.map(c => [c.name, c.arguments]), r.finishReason, r.usage], [[["tell_chat", '{"words":"stop"}']], "tool_calls", { inputTokens: 100, outputTokens: 9, cachedInputTokens: 60 }]);
  const sent = fs.readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l));
  assert.equal(sent.find(m => m.op === "load").context, 32_768); assert.match(sent.findLast(m => m.op === "think").grammar, /tell_chat/);
  fs.writeFileSync(thinks, "CRASH");
  await assert.rejects(ask(), /unavailable: The model on this computer stopped/);
  card(8000);
  await assert.rejects(ask(), /no room for the model on this computer now/);
  await v("card", { id: "qwen4-35b" }, { userAction: true });
  await v("models.use", { id: "qwen4-35b", on: false });
  assert.deepEqual([model, (await row()).inUse, (await row()).card.there], [null, false, false]);
  models.length = 0;
  assert.deepEqual([await offered(), (await host.call("pkm.model", "describe", {})).setup.hide], [[], true]);
  await assert.rejects(ask(), /not here/);
});
