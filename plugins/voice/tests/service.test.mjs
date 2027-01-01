// The plugin on the SDK's test host with a pretend computer voice: what it says about PKM's events, who may let it
// speak, another machine, sound for other plugins, the download. Nothing makes a sound.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { PkmCallError } from "@pkm/sdk";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { catalog, change, fromWav, Leveler, loudness, Here, install, modelOf, MODELS, partsOf, pick, remove, toWav, untar, useOptions, WindowsHost } from "../dist/index.js";
import { loadPlugin } from "../../../test-support/pkm.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const until = async (what, check, ms = 5000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 10)); } };
const stub = (id, capabilities) => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js", provides: { capabilities: Object.fromEntries(Object.keys(capabilities).map(c => [c, 1])) } }, definition: { capabilities } });
function computer({ langs = ["zh-CN", "en-US"], mic = false } = {}) {
  const c = { kind: "system", said: [], mic, fail: null, voices: async () => { if (c.fail) throw new Error(c.fail); return langs.map(l => ({ id: l, name: `Voice ${l}`, langs: [l], kind: "system" })); },
    speak: async text => { c.last = text; const pcm = Buffer.alloc(320, 1); pcm.text = text; c.made = (c.made ?? 0) + 1; return { pcm, rate: 16_000 }; },
    play: async sound => { c.said.push(c.next?.shift() ?? c.last); void sound; await new Promise(r => setTimeout(r, 5)); }, micInUse: async () => c.mic, stop() {} };
  return c;
}
async function world(t, { voice = computer(), options = {}, attention = [], chats = {} } = {}) {
  useOptions({ host: voice, joinMs: 30, machines: async () => [], ...options });
  const w = { voice, attention, chats, portal: async () => ({}) };
  const definition = { ...plugin, activate: ctx => { w.ctx = ctx; return plugin.activate(ctx); } };
  const host = await createTestHost([await loadPlugin(here).then(p => ({ ...p, definition })),
    stub("pkm.settings", { "pkm.attention": { list: () => ({ items: w.attention, mutes: w.mutes ?? [] }) }, "pkm.settings": { get: () => ({ value: "auto" }) } }),
    stub("pkm.chat", { "pkm.chat": { get: ({ chatId }) => w.chats[chatId], list: () => ({ chats: Object.entries(w.chats).map(([id, c]) => ({ id, title: c.chat.title })) }) } }),
    (r => ({ ...r, manifest: { ...r.manifest, requires: { capabilities: { "pkm.speech": 1 } } } }))(stub("example.recipes", { "example.recipe": { run: (_p, ctx) => ctx.call("pkm.speech", "synthesize", { text: "Hello." }) } })),
    ...["pkm.realbrowser", "pkm.desktop", "pkm.teams"].map(id => { const r = stub(id, { [`${id}.record`]: { listening: () => ({ on: w.mic === true, ...(w.names ? { names: w.names } : {}) }),
      hear: async (_p, ctx) => { const d = ctx.callDuplex("pkm.speech", "transcribe", {}); await d.write(new Uint8Array(1000)).catch(() => {}); await d.end(); for await (const _ of d.output); return { text: (await d.output.result).text }; } } }); return { ...r, manifest: { ...r.manifest, requires: { capabilities: { "pkm.speech": 1 } } } }; }),
    stub("pkm.portal-network", { "pkm.portal": { "plugin.call": p => w.portal(p) } })]);
  t.after(() => host.dispose());
  const call = (method, params = {}, caller, more) => host.call("pkm.voice", method, params, caller, more);
  return Object.assign(w, { host, call, said: voice?.said, quiet: async () => { await new Promise(r => setTimeout(r, 150)); return voice.said; } });
}

test("outside of a call PKM says nothing by itself: whatever happens, whatever was switched on before, not one sound is made", async t => {
  const reply = (id, more) => ({ chat: { title: id, ...more }, messages: [{ role: "assistant", id: `m-${id}`, status: "complete", elapsedMs: 90_000, content: "Done. All 12 sections are written." }] });
  const w = await world(t, { attention: [{ key: "pkm.chat/goal:1", ref: "r1", requiresAction: true, visible: true, reason: "x", ask: { title: "Is this the goal?" } }], chats: { long: reply("Weekly report", {}), mine: reply("Diary", {}) }, options: { engines: { matcha: engine("matcha", []) } } });
  // As beta.7 kept it, with everything on.
  await w.ctx.store.commit({ changes: [{ key: "settings", value: { on: true, silent: false, needs: true, done: true, others: true, machines: true, quiet: null, where: "auto", chats: [{ id: "mine", title: "Diary" }], offered: true, speed: 1.2 } }, { key: "sources", value: [{ id: "mcp:external", label: "external", state: "allowed" }] }] });
  await w.host.restartPlugin("pkm.voice");
  const kept = (await w.call("state")).settings;
  assert.deepEqual([kept.speed, ...["on", "silent", "needs", "done", "others", "machines", "quiet", "where", "chats", "offered"].map(k => k in kept)], [1.2, ...Array(10).fill(false)]);
  assert.ok(!/"on"|"chats"|external/.test(JSON.stringify(w.host.storeOf("pkm.voice"))), "gone from the store too");
  const manifest = JSON.parse(fs.readFileSync(path.join(here, "pkm-plugin.json"), "utf8"));
  assert.deepEqual(manifest.events.subscribe, [{ topic: "pkm.approval.changed" }, { topic: "pkm.chatroom.message" }, { topic: "pkm.chat.reply.end" }, { topic: "chat.manager.say" }], "only what a call needs, and nothing wakes it");
  assert.deepEqual(manifest.contributes.tools.map(x => x.name), ["voice_far"], "no other computer can let it speak");
  for (const [topic, payload, from] of [["attention.changed", {}, "pkm.settings"], ["pkm.approval.changed", { id: "a", state: "pending", owner: "pkm.x", title: "Write a file" }, "kernel"], ["pkm.approval.changed", { id: "b", state: "pending", owner: "pkm.outbound", title: "Send" }, "kernel"], ["chat.session.idle", { sessionId: "long" }, "pkm.chat"], ["chat.session.idle", { sessionId: "mine" }, "pkm.chat"],
    ["workflows.actions.run", { runId: "1", actionId: "ops/backup", state: "failed" }, "pkm.workflows"], ["agent.session.message", { state: "complete", title: "x" }, "pkm.agent-bridge"], ["pkm.chatroom.message", { text: "Hello all" }, "pkm.chatroom"], ["pkm.chat.reply.end", { chatId: "long", replyId: "m-long" }, "pkm.chat"], ["chat.manager.say", { say: "The upload is finished.", report: true }, "pkm.chat"]]) await w.host.emit(topic, payload, from);
  for (const actor of [undefined, "mcp:external/session-1", "agent:chat-1"]) assert.deepEqual(await w.call("announce", { text: "Hi", kind: "done" }, undefined, actor && { actor }), { state: "off" });
  assert.deepEqual([await w.quiet(), w.voice.made ?? 0, w.host.published.filter(e => e.topic === "voice.window").length, (await w.call("now")).now], [[], 0, 0, null]);
});

test("sound and text for other plugins only for what the user started; an agent, a clock or a plugin by itself gets none", async t => {
  const w = await world(t), speak = more => w.host.call("pkm.speech", "synthesize", { text: "Hello." }, undefined, more);
  for (const more of [{ actor: "mcp:external" }, { actor: "agent:chat-1" }, { actor: "plugin:pkm.teams" }, { actor: "plugin:pkm.workflows", origin: "kernel" }]) {
    await assert.rejects(speak(more), /only when the user asked for it/, JSON.stringify(more));
    await assert.rejects(w.host.call("pkm.speech", "transcribe", { base64: "AA==" }, undefined, more), /only when the user asked for it/);
  }
  assert.ok((await w.host.call("example.recipe", "run", {})).ms > 0, "a recipe he started");
  await assert.rejects(w.host.call("example.recipe", "run", {}, undefined, { actor: "mcp:external" }), /only when the user asked for it/, "the same, by an agent");
  for (const actor of ["mcp:external", "agent:chat-1"]) for (const method of ["read", "set", "stop", "silence", "take", "piece", "state", "call.partners", "call.open", "call.state", "call.end", "models", "models.use", "models.remove", "dictate.open", "far"])
    await assert.rejects(w.call(method, { text: "x" }, undefined, { actor }), /Only you/, `${method} by ${actor}`);
});

test("beside a recording in Real Browser: live sound becomes text while his microphone is on there; for nobody else, and nothing is spoken for it", async t => {
  const told = [], ears = { start: async () => {}, stop() {}, memory: async () => 1, readWith: async (_pcm, names) => { if (names.length || !told.length) told.push([...names]); return names.length ? "Open the Jobs." : ""; },
    listen: (on, _mode, _options, second) => ({ push: pcm => { if (pcm.length === 64_000) void second(Buffer.alloc(2), { text: w.names ? "Open the jokes." : "Open the log." }).then(r => on({ ev: "final", text: "Open the log.", ...r, audioMs: 1, pauseMs: 1, asrMs: 1 })); }, close() {} }) };
  const w = await world(t, { options: { engines: { "x-asr": ears } } });
  const hear = async (caller, more) => (await w.host.call(`${caller}.record`, "hear", {}, undefined, more)).text;
  // In the kernel a click in the page has nobody behind it: the plugin is by itself.
  const alone = { actor: "kernel" };
  await assert.rejects(hear("pkm.realbrowser", alone), /only when the user asked for it/, "the microphone is off");
  w.mic = true;
  assert.equal(await hear("pkm.realbrowser", alone), "Open the log.");
  assert.equal(await hear("pkm.desktop", alone), "Open the log.", "Desktop Control records in the same way");
  // The names of his page go with each sentence, to the model on this computer and nowhere else.
  w.names = ["Jobs", "Refresh"];
  assert.equal(await hear("pkm.realbrowser", alone), "Open the Jobs.");
  assert.deepEqual(told, [[], ["Jobs", "Refresh"]]);
  await assert.rejects(hear("pkm.teams", alone), /only when the user asked for it/, "another plugin");
  await assert.rejects(hear("pkm.realbrowser", { actor: "mcp:external/copilot:1" }), /only when the user asked for it/, "for an agent");
  for (const [method, params] of [["synthesize", { text: "Hello." }], ["transcribe", { base64: "AA==" }]]) await assert.rejects(w.host.call("pkm.speech", method, params, "pkm.realbrowser", { actor: "plugin:pkm.realbrowser" }), /only when the user asked for it/, method);
});

test("reading aloud is his click: this computer says it when no window does", async t => {
  const w = await world(t);
  await w.call("read", { text: "Hello there. Good bye.", title: "Report" });
  await until("the end", async () => w.said.length === 2 && !(await w.call("now")).now);
});

test("sound for other plugins: WAV, the sentences in order; the voice fits the language", async t => {
  const w = await world(t);
  const r = await w.host.call("pkm.speech", "synthesize", { text: "你好。Hello there.", format: "wav" }), wav = fromWav(await w.host.readBlob(r.blob));
  assert.deepEqual([r.mime, wav.rate, wav.pcm.length, w.voice.made], ["audio/wav", 16_000, 640, 2]);
  assert.deepEqual(await w.host.call("pkm.speech", "status"), { ready: true, languages: ["zh", "en"], local: false, transcribe: false, listens: [] });
  assert.equal(pick([{ id: "a", langs: ["en-GB"] }, { id: "b", langs: ["en-US"] }, { id: "c", langs: ["zh-HK"] }], "zh").id, "c");
  assert.equal(pick([{ id: "a", langs: ["en-US"] }], "zh"), null);
  assert.equal(pick([{ id: "a", langs: ["en-US"] }, { id: "f", langs: ["fr-CA"] }, { id: "j", langs: ["ja-JP"] }], "fr").id, "f");
  const poor = await world(t, { voice: computer({ langs: ["en-US"] }) });
  await assert.rejects(poor.host.call("pkm.speech", "synthesize", { text: "你好" }), /no voice for Chinese/);
});

test("the test of a microphone says which link is broken, with the way that is used afterwards", async t => {
  let answer = "I click Pencil.";
  const ears = { start: async () => {}, stop() {}, listen: on => ({ push: pcm => { if (answer && pcm.some(b => b)) { const text = answer; setTimeout(() => { on({ ev: "partial", text: "I click" }); on({ ev: "final", text, audioMs: 900, pauseMs: 300, asrMs: 420 }); }, 5); } }, flush: () => setTimeout(() => on({ ev: "flushed" }), 40), close() {} }) };
  const w = await world(t, { options: { engines: { "x-asr": ears } } }), none = await world(t), loud = level => { const b = Buffer.alloc(32_000); for (let i = 0; i < 16_000; i++) b.writeInt16LE(Math.round(level * Math.sin(i / 5)), i * 2); return b; };
  const say = async (sound, host = w.host) => { const d = host.callDuplex("pkm.speech", "try", {}), lines = []; if (sound) await d.write(new Uint8Array(sound)); await d.end(); for await (const b of d.output) lines.push(...Buffer.from(b).toString().trim().split("\n").map(l => JSON.parse(l))); return { lines, last: lines.at(-1) }; };
  useOptions({ joinMs: 30, machines: async () => [], engines: { "x-asr": ears } });
  const good = await say(loud(8000));
  assert.deepEqual([good.lines[0].text["zh-hans"], good.last.ok, good.last.text.en, good.last.heard, good.lines.some(l => l.ev === "level" && l.level > .5), good.lines.some(l => l.ev === "partial")], ["我点铅笔，然后画一条线", true, "Heard you well · this computer · 0.4 s", "I click Pencil.", true, true]);
  answer = "";
  for (const [sound, trouble, broken] of [[null, "no-sound", "microphone"], [Buffer.alloc(32_000), "silent", "microphone"], [loud(300), "quiet", "microphone"], [loud(8000), "no-words", "text"]]) assert.deepEqual((({ ok, trouble, broken }) => [ok, trouble, broken])((await say(sound)).last), [false, trouble, broken]);
  useOptions({ joinMs: 30, machines: async () => [], host: null });
  assert.equal((await say(loud(8000), none.host)).last.trouble, "no-model");
});

test("text from sound for other plugins, once or while it comes; nothing without the download", async t => {
  const heard = [], ears = { start: async () => {}, stop() {}, memory: async () => 1, read: async pcm => { heard.push(pcm.length); return { text: "Hello.", ms: 5 }; },
    listen: on => ({ push: pcm => { heard.push(pcm.length); if (pcm.length === 64_000) { on({ ev: "partial", text: "He" }); on({ ev: "final", text: "Hello there.", audioMs: 1, pauseMs: 1, asrMs: 1 }); } }, close() { heard.push("closed"); } }) };
  const w = await world(t, { options: { engines: { "x-asr": ears } } });
  assert.equal((await w.host.call("pkm.speech", "status")).transcribe, true);
  const wav = toWav({ pcm: Buffer.alloc(96_000), rate: 48_000 });
  const once = await w.host.call("pkm.speech", "transcribe", { base64: wav.toString("base64") });
  assert.deepEqual([once.text, once.ms, heard], ["Hello.", 1000, [32_000]], "any rate becomes 16 kHz");
  await assert.rejects(w.host.call("pkm.speech", "transcribe", { base64: "bm8=" }), /WAV/);
  // While it comes: an odd byte in the middle does no harm, a second of silence ends the last sentence.
  heard.length = 0;
  const d = w.host.callDuplex("pkm.speech", "transcribe", {}), lines = [];
  await d.write(new Uint8Array(1001)); await d.write(new Uint8Array(999)); await d.end();
  for await (const bytes of d.output) lines.push(...Buffer.from(bytes).toString().trim().split("\n").map(l => JSON.parse(l)));
  assert.deepEqual([await d.output.result, lines.map(l => [l.ev, l.text]), heard], [{ text: "Hello there." }, [["partial", "He"], ["final", "Hello there."]], [1000, 1000, 64_000, "closed"]]);
  const without = await world(t);
  await assert.rejects(without.host.call("pkm.speech", "transcribe", { base64: wav.toString("base64") }), /not set up/);
});

test("whom to call: Chats and rooms with their members; only what is there can be called", async t => {
  const w = await world(t, { chats: { c1: { chat: { title: "Diary" } } } });
  assert.deepEqual(await w.call("call.partners"), { chats: [{ id: "c1", title: "Diary" }], rooms: [], manager: false });
  await assert.rejects(w.call("call.open", { target: { kind: "room", id: "gone" } }), /not there any more/);
  await assert.rejects(w.call("call.open", { target: { kind: "phone" } }), /a Chat or a room/);
  const { url } = await w.call("call.open", { target: { kind: "chat" }, locale: "en" });
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#c=[\w-]{32}$/);
  const state = await w.call("call.state");
  assert.deepEqual([state.active, state.listens], [null, []]);
});

test("a page that never came: the next one is opened on another port; one that came keeps its port", async t => {
  const w = await world(t);
  const open = async () => new URL((await w.call("call.open", { target: { kind: "chat" }, locale: "en" })).url).port;
  const now = Date.now(); let later = 0;
  t.mock.method(Date, "now", () => now + later);
  const first = await open();
  assert.equal((await w.call("call.state")).unreached, true);
  assert.equal(await open(), first, "two clicks in a row are not a dead address");
  later += 5000;
  const second = await open();
  assert.notEqual(second, first);
  await fetch(`http://127.0.0.1:${second}/`);
  assert.equal((await w.call("call.state")).unreached, false);
  later += 5000;
  assert.equal(await open(), second);
});

test("Pause stops in the sentence and starts it again; Stop is at once", async () => {
  const played = [];
  const player = { play: (s, signal) => new Promise((resolve, reject) => { played.push(s.n); const t = setTimeout(resolve, 150); signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("stopped")); }); }) };
  let n = 0, gate = null, open;
  const output = new Here(player, { speak: async () => ({ pcm: Buffer.alloc(2), rate: 16_000, n: ++n }), volume: () => 1 }), abort = new AbortController(), at = [];
  player.play = (orig => (s, signal) => orig({ n: at.at(-1) }, signal))(player.play);
  const ended = output.play({ id: "x", sentences: ["a", "b", "c"], lang: "en", kind: "reading", keys: [] }, { signal: abort.signal, at: i => at.push(i), paused: () => gate });
  await new Promise(r => setTimeout(r, 200));
  gate = new Promise(r => { open = r; });
  await new Promise(r => setTimeout(r, 250));
  assert.deepEqual(played, [0, 1]);
  gate = null; open();
  await until("the sentence again", () => played.length === 3);
  abort.abort();
  const began = Date.now();
  assert.equal(await ended, "stopped");
  assert.ok(Date.now() - began < 60);
  assert.deepEqual(played, [0, 1, 1]);
});

test("the Windows process: its lines, a voice for the language, plain ASCII, an answer that never comes, its end", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")), file = path.join(dir, "fake.mjs");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const wav = toWav({ pcm: Buffer.alloc(3200), rate: 16_000 }).toString("base64");
  fs.writeFileSync(file, `import readline from "node:readline"; const log = [];
readline.createInterface({ input: process.stdin }).on("line", l => { log.push(l); const m = JSON.parse(l), say = o => console.log(JSON.stringify({ n: m.n, ...o }));
  if (/[^\\x20-\\x7e]/.test(l)) return say({ error: "not ascii" });
  if (m.op === "voices") say({ voices: [{ id: "H", name: "Huihui", lang: "zh-CN" }, { id: "Z", name: "Zira", lang: "en-US" }] });
  else if (m.op === "speak") say(m.text === "die" ? process.exit(3) : { wav: "${wav}", voice: m.voice, rate: m.rate }); else if (m.op === "mic") say({ used: true }); else if (m.op !== "play" || true) say({}); }).on("close", () => process.exit(0));`);
  const w = new WindowsHost("", [process.execPath, [file]]);
  t.after(() => w.stop());
  assert.deepEqual((await w.voices()).map(v => v.langs[0]), ["zh-CN", "en-US"]);
  const sound = await w.speak("看一下 “README”。", { speed: 1.2, lang: "zh" });
  assert.deepEqual([sound.rate, sound.pcm.length], [16_000, 3200]);
  assert.equal(await w.micInUse(), true);
  const began = Date.now();
  await w.play(sound, new AbortController().signal);
  assert.ok(Date.now() - began >= 100, "it is busy as long as the sound lasts");
  await assert.rejects(w.speak("die", { speed: 1, lang: "en" }), /stopped/);
  assert.equal((await w.speak("again", { speed: 1, lang: "en" })).rate, 16_000, "a new one is started");
});

test("the download: exact files only, all or nothing, out of the package, removable", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entry = (name, data) => { const h = Buffer.alloc(512); h.write(name, 0); h.write(data.length.toString(8).padStart(11, "0"), 124); h.write("0", 156); h.write("ustar", 257); return Buffer.concat([h, data, Buffer.alloc((512 - data.length % 512) % 512)]); };
  const tgz = gzipSync(Buffer.concat([entry("package/README.md", Buffer.from("x")), entry("package/sherpa-onnx.node", Buffer.from("addon")), Buffer.alloc(1024)])), model = Buffer.from("model"), sha = b => createHash("sha256").update(b).digest("hex");
  assert.deepEqual([...untar(Buffer.concat([entry("a/b", Buffer.from("hello"))]))].map(e => [e.name, e.data.toString()]), [["a/b", "hello"]]);
  const parts = [{ id: "runtime", version: "1", name: "r", licence: "x", source: "y", files: [{ name: "runtime.tgz", url: "https://a/r", bytes: tgz.length, sha256: sha(tgz), unpack: /\.node$/ }] }, { id: "tts", version: "1", name: "v", licence: "x", source: "y", files: [{ name: "model.onnx", url: "https://a/m", bytes: model.length, sha256: sha(model) }] }];
  const ctx = { dataDir: dir, call: async () => ({}) }, seen = [], served = { "https://a/r": tgz, "https://a/m": Buffer.from("m0del") }, get = async url => new Response(served[url]);
  await assert.rejects(install(ctx, parts, { signal: new AbortController().signal, report: () => {}, fetch: get }), /not the published file/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "voice")), ["runtime-1"], "the damaged part left nothing");
  served["https://a/m"] = model;
  await install(ctx, parts, { signal: new AbortController().signal, report: (d, n) => seen.push([d, n]), fetch: get });
  assert.deepEqual([seen, fs.readdirSync(path.join(dir, "voice/runtime-1")).sort(), fs.readdirSync(path.join(dir, "voice")).sort()], [[[5, 5]], ["part.json", "sherpa-onnx.node"], ["runtime-1", "tts-1"]]);
  for (const p of ["win32-x64", "win-x64", "linux-x64", "darwin-arm64"]) assert.deepEqual(MODELS.map(m => partsOf(m, p).length), p === "win32-x64" ? [2, 2, 2, 2, 0, 1, 1, 0, 0, 0, 0] : [3, 3, 3, 3, p === "darwin-arm64" ? 0 : 2, 2, 2, ...(p === "darwin-arm64" ? [0, 0, 0, 0] : [2, 2, 2, 2])], p);
  // Removing listening leaves the voice, and what both need.
  const put = () => { for (const p of catalog()) { const f = path.join(dir, "voice", `${p.id}-${p.version}`); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(path.join(f, "part.json"), JSON.stringify({ version: p.version })); } }, left = () => fs.readdirSync(path.join(dir, "voice")).filter(n => !n.endsWith("-1")).map(n => n.split("-")[0]).sort();
  // What needs a graphics card has its own program and shares nothing with the rest.
  const own = catalog().some(p => p.id === "natural") ? ["gemma4", "natural", "qwen3asr", "qwen3tts", "qwen4", "voxcpm2", "writer"] : [];
  put(); await remove(ctx, modelOf("x-asr"));
  assert.deepEqual(left(), [...own, "nemotron", "parakeet", "runtime", "sensevoice", "supertonic", "tts", "vad"].sort(), "the others need the runtime and the detector");
  for (const id of ["sense-voice", "parakeet", "nemotron"]) await remove(ctx, modelOf(id));
  assert.deepEqual(left(), [...own, "runtime", "supertonic", "tts"].sort());
  for (const id of ["matcha", "supertonic"]) await remove(ctx, modelOf(id));
  assert.deepEqual(left(), own);
  await remove(ctx, modelOf("gemma-4"));
  own.splice(own.indexOf("gemma4"), 1);
  assert.deepEqual(left(), own, "the program both need stays");
  await remove(ctx, modelOf("qwen4-35b"));
  own.splice(own.indexOf("qwen4"), 1); own.splice(own.indexOf("writer"), 1);
  assert.deepEqual(left(), own);
  await remove(ctx, modelOf("qwen3-asr"));
  assert.deepEqual(left(), own.filter(x => x !== "qwen3asr"));
  await remove(ctx, modelOf("qwen3-tts"));
  assert.deepEqual(left(), own.filter(x => !/^qwen3/.test(x)));
  await remove(ctx, modelOf("voxcpm2"));
  assert.deepEqual(left(), []);
});

test("our own programs for the graphics card: what lies in this repository is what is fetched", () => {
  for (const [platform, id, program] of [["linux-x64", "natural", "pkm-natural"], ["win-x64", "natural", "pkm-natural.exe"], ["linux-x64", "writer", "pkm-writer"], ["win-x64", "writer", "pkm-writer.exe"]]) {
    const [file] = catalog(platform).find(p => p.id === id).files, name = decodeURIComponent(new URL(file.url).pathname).split("/main/")[1], data = fs.readFileSync(path.join(here, "../..", name));
    assert.deepEqual([data.length, createHash("sha256").update(data).digest("hex")], [file.bytes, file.sha256], name);
    assert.deepEqual([...untar(gunzipSync(data))].filter(e => file.unpack.test(e.name)).map(e => path.basename(e.name)).sort(), ["LICENSES.txt", program]);
  }
});

/** A pretend engine: what it was asked to say, and ears that the test speaks into. */
function engine(name, log) {
  const e = { said: [], state: "off", start: async () => { log.push(`${name} starts`); }, stop: async () => { log.push(`${name} ends`); }, hush() {}, memory: async () => 1, pid: 1,
    say: async (text, o) => { e.said.push([text, o.lang]); e.who = o.who; o.on({ pcm: Buffer.alloc(320), rate: 16_000 }); return {}; }, listen: on => { e.on = on; return { push() {}, mode() {}, hold() {}, speaking() {}, drop() {}, close() { log.push(`${name} closes`); } }; } };
  return e;
}

test("each sentence gets a voice that speaks its language: the chosen one, else another one here; without any the page is told", async t => {
  const log = [], matcha = engine("matcha", log), supertonic = engine("supertonic", log), engines = { matcha, supertonic };
  const w = await world(t, { voice: computer({ langs: ["zh-CN", "en-US", "fr-FR"] }), options: { engines } }), speak = (text, more) => w.host.call("pkm.speech", "synthesize", { text, ...more });
  // Windows' own first: it has French. Japanese only the model has. The words reach it as they are, numbers too.
  await speak("La réunion est à trois heures.");
  assert.deepEqual([w.voice.last, supertonic.said], ["La réunion est à trois heures.", []]);
  await speak("会議は15時からです。");
  assert.deepEqual(supertonic.said, [["会議は15時からです。", "ja"]]);
  assert.deepEqual((await w.host.call("pkm.speech", "status")).languages.filter(l => ["zh", "en", "fr", "ja", "ko"].includes(l)).sort(), ["en", "fr", "ja", "ko", "zh"]);
  // Another one is chosen: it speaks what it can, and Chinese stays with a Chinese voice.
  await w.call("models.use", { id: "supertonic" });
  await speak("La réunion est à trois heures. 这个 plugin 的 test 已经跑完了。");
  assert.deepEqual([supertonic.said.at(-1), w.voice.last], [["La réunion est à trois heures.", "fr"], "这个 plugin 的 test 已经跑完了。"]);
  // A caller that knows the language says it.
  await speak("東京都", { lang: "ja-JP" });
  assert.deepEqual(supertonic.said.at(-1), ["東京都。", "ja"]);
  // Reading aloud: the sentence without a voice is left out, and the page says which language is missing.
  const poor = await world(t, { options: { engines: {} } });
  await poor.call("read", { text: "Hello there. 회의는 오후 세 시입니다. Good bye." });
  await until("the end", async () => poor.said.length === 2 && !(await poor.call("now")).now);
  assert.deepEqual([poor.said.length, (await poor.call("state")).noVoice], [2, ["ko"]]);
  await assert.rejects(poor.host.call("pkm.speech", "synthesize", { text: "회의는 오후 세 시입니다." }), /no voice for Korean/);
});

test("everybody who can speak: fixed ids with a few words, the named one speaks, the answer says who it was", async t => {
  const log = [], matcha = engine("matcha", log), supertonic = engine("supertonic", log), w = await world(t, { voice: null, options: { host: null, engines: { matcha, supertonic } } }), say = async (text, more) => (await w.host.call("pkm.speech", "synthesize", { text, ...more })).voice;
  const { voices } = await w.host.call("pkm.speech", "voices");
  assert.deepEqual(voices.map(v => v.id), ["matcha/mei", "matcha/lan", "matcha/bo", "matcha/xi", "supertonic/ada", "supertonic/eva", "supertonic/leo", "supertonic/max"], "an id is for ever: never change this list, only add to it");
  assert.ok(voices.every(v => v.name && v.languages.length && v.sounds.en && v.sounds["zh-hans"]));
  assert.ok(new Set(voices.filter(v => v.languages.includes("zh") && v.languages.includes("en")).map(v => v.sounds.en)).size >= 4);
  // From sentence to sentence somebody else, by the same process.
  for (const id of ["matcha/bo", "matcha/lan", "matcha/bo"]) { assert.equal(await say("会议改到三点。", { voice: id }), id); assert.equal(`matcha/${matcha.who.id}`, id); }
  assert.deepEqual(matcha.who.timbre, { pitch: 0.48, formants: 0.84, warm: 2 }, "always the same numbers");
  assert.deepEqual([await say("Bonjour à tous.", { voice: "supertonic/max" }), supertonic.who.sid], ["supertonic/max", 9]);
  // Who does not speak the language, or is not there, is replaced, and the answer says so. The ids from before still work.
  assert.equal(await say("会議は15時からです。", { voice: "matcha/bo" }), "supertonic/ada");
  assert.deepEqual([await say("你好。", { voice: "qwen3-tts/ryan" }), await say("你好。", { voice: "matcha" }), await say("你好。", { voice: "local" }), await say("你好。")], Array(4).fill("matcha/mei"));
  // The user's choice is who speaks when nobody is named.
  await w.call("speaker", { id: "matcha", speaker: "lan" });
  assert.deepEqual([await say("你好。"), await say("你好。", { voice: "matcha/mei" })], ["matcha/lan", "matcha/mei"]);
  assert.deepEqual(log.filter(l => /ends/.test(l)), []);
});

test("another person out of the same voice: pitch and the size of the speaker change apart from each other, always alike", () => {
  // A voice in miniature: 200 pulses a second through one resonance at 1000 Hz.
  const rate = 16_000, x = new Float32Array(rate), w = 2 * Math.PI * 1000 / rate, r = 0.97;
  for (let i = 0, a = 0, b = 0; i < x.length; i++) { const y = (i % 80 === 0 ? 1 : 0) + 2 * r * Math.cos(w) * a - r * r * b; b = a; a = y; x[i] = y; }
  const pcm = Buffer.alloc(x.length * 2); x.forEach((v, i) => pcm.writeInt16LE(Math.round(v * 4000), i * 2));
  const at = (s, hz) => { let c = 0, d = 0; const n = s.pcm.length / 2; for (let i = 0; i < n; i++) { const v = s.pcm.readInt16LE(i * 2), p = 2 * Math.PI * hz * i / s.rate, h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); c += v * h * Math.cos(p); d += v * h * Math.sin(p); } return Math.hypot(c, d); };
  const top = s => { let best = 0, hz = 0; for (let h = 300; h < 1500; h += 2) { const v = at(s, h); if (v > best) { best = v; hz = h; } } return hz; };
  const pitch = s => { let best = 0, lag = 0; const n = 4000; for (let l = 30; l < 260; l++) { let d = 0; for (let i = 4000; i < 4000 + n; i++) d += s.pcm.readInt16LE(i * 2) * s.pcm.readInt16LE((i + l) * 2); if (d > best * 1.05) { best = d; lag = l; } } return s.rate / lag; };
  const same = { pcm, rate };
  assert.equal(change(same, { pitch: 1, formants: 1 }).pcm, pcm);
  for (const [t, f0, peak] of [[{ pitch: 0.5, formants: 1 }, 100, 1000], [{ pitch: 0.5, formants: 0.84 }, 100, 840], [{ pitch: 1, formants: 1.16 }, 200, 1160]]) {
    const y = change(same, t);
    assert.ok(Math.abs(pitch(y) - f0) < f0 * 0.04 && Math.abs(top(y) - peak) <= 105, `${JSON.stringify(t)}: ${pitch(y)} Hz, resonance ${top(y)} Hz`);
    assert.ok(Math.abs(y.pcm.length / pcm.length - 1 / t.formants) < 0.01);
    assert.ok(y.pcm.equals(change(same, t).pcm));
  }
});

test("after an update from 0.2 what is installed and chosen stays; the list tells what is in use; a removed one is replaced", async t => {
  const w = await world(t, { voice: null, options: { host: null } }), dir = w.ctx.dataDir;
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const f = path.join(dir, "voice", `${p.id}-${p.version}`); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(path.join(f, "part.json"), JSON.stringify({ version: p.version })); }
  await w.ctx.store.commit({ changes: [{ key: "settings", value: { on: true, voice: "local", speed: 1.2 } }] });
  await w.host.restartPlugin("pkm.voice");
  assert.deepEqual([(await w.call("state")).settings.voice, (await w.call("state")).settings.speed], ["matcha", 1.2]);
  const list = async () => (await w.call("models")).models.filter(m => !m.card).map(m => `${m.id}${m.installed ? " here" : ""}${m.inUse ? " in use" : ""}`);
  assert.deepEqual(await list(), ["x-asr here in use", "sense-voice", "parakeet", "nemotron", "matcha here in use", "supertonic"]);
  const rows = (await w.call("models")).models.filter(m => !m.card);
  assert.deepEqual(rows.map(m => m.megabytes), [176, 240, 672, 682, 137, 145], "what is there already is not fetched again");
  assert.ok(rows.every(m => /^https:/.test(m.licenceUrl) && /^https:/.test(m.source) && m.licence && m.by), "licence and source");
  await assert.rejects(w.call("models.use", { id: "parakeet" }), /not here/);
  await w.call("models.remove", { id: "x-asr" });
  assert.deepEqual(await list(), ["x-asr", "sense-voice", "parakeet", "nemotron", "matcha here in use", "supertonic"]);
  assert.ok(!fs.existsSync(path.join(dir, "voice", "vad-silero-5")) && fs.existsSync(path.join(dir, "voice", "tts-matcha-zh-en-20251010")));
});

test("a download from the list: the size is confirmed, a broken one leaves nothing and says why", async t => {
  const files = {}, w = await world(t, { voice: null, options: { host: null, fetch: async url => new Response(files[url] ?? "broken") } }), setup = (method, p) => w.host.call("pkm.setup", method, p, undefined, { provider: "pkm.voice" });
  const step = async () => (await setup("status")).steps.find(s => s.id === "listen");
  const m = (await w.call("models")).models.find(x => x.id === "sense-voice");
  assert.equal((await step()).choices.find(c => c.id === "sense-voice").downloadBytes, m.bytes);
  await assert.rejects(setup("run", { step: "listen", choice: "sense-voice", confirmBytes: Math.round(m.bytes * 0.9) }), /confirm that size/);
  await assert.rejects(setup("run", { step: "listen", choice: "sense-voice" }), /confirm that size/);
  await assert.rejects(setup("run", { step: "listen", choice: "supertonic", confirmBytes: m.bytes }), /choose one of/);
  // What PKM's Set up shows before it has an answer is the size for another kind of computer: a little more or less.
  await setup("run", { step: "listen", choice: "sense-voice", confirmBytes: m.bytes + 2_636_421 });
  const failed = await until("the failure", async () => { const s = await step(); return s.state === "failed" && s; });
  assert.deepEqual([failed.choice, failed.error.code, /not the published file/.test(failed.error.message.en), !!failed.error.message["zh-hans"]], ["sense-voice", "download", true, true]);
  assert.deepEqual(fs.readdirSync(path.join(w.ctx.dataDir, "voice")), []);
  assert.equal((await w.call("models")).models.some(x => x.installed), false);
});

test("a second model: progress and failure belong to the one being fetched, not to the one in use", async t => {
  let answer;
  const w = await world(t, { voice: null, options: { host: null, fetch: (_url, { signal }) => new Promise((r, stop) => { answer = r; signal.addEventListener("abort", () => stop(signal.reason)); }) } }), setup = (method, p) => w.host.call("pkm.setup", method, p, undefined, { provider: "pkm.voice" });
  for (const p of catalog()) if (["runtime", "vad", "asr"].includes(p.id)) { const f = path.join(w.ctx.dataDir, "voice", `${p.id}-${p.version}`); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(path.join(f, "part.json"), JSON.stringify({ version: p.version })); }
  const step = async () => (await setup("status")).steps.find(s => s.id === "listen"), m = (await w.call("models")).models.find(x => x.id === "sense-voice");
  assert.equal((await step()).choice, "x-asr");
  const started = (await setup("run", { step: "listen", choice: "sense-voice", confirmBytes: m.bytes })).steps.find(s => s.id === "listen");
  assert.deepEqual([started.state, started.choice], ["running", "sense-voice"]);
  await until("the request", () => answer);
  assert.deepEqual([(await step()).state, (await step()).choice], ["running", "sense-voice"]);
  answer(new Response("gone", { status: 404 }));
  const failed = await until("the failure", async () => { const s = await step(); return s.state === "failed" && s; });
  assert.deepEqual([failed.choice, /server does not give/.test(failed.error.message.en)], ["sense-voice", true]);
  assert.equal((await w.call("models")).models.find(x => x.inUse).id, "x-asr", "still in use");
  answer = null;
  await setup("run", { step: "listen", choice: "sense-voice", confirmBytes: m.bytes });
  await until("the request", () => answer);
  await setup("cancel", { step: "listen" });
  assert.deepEqual([(await step()).state, (await step()).choice], ["done", "x-asr"]);
});

test("a download that breaks off goes on where it stopped; a server that cannot do that sends it all again", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")), all = Buffer.from("0123456789".repeat(50)), asked = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const broken = (from, n) => new ReadableStream({ start(c) { c.enqueue(all.subarray(from, from + n)); }, pull(c) { c.error(new TypeError("terminated")); } });
  const get = range => async (_url, how) => { const from = Number(/bytes=(\d+)-/.exec(how.headers?.Range ?? "bytes=0-")[1]); asked.push(from); return asked.length < 3 ? new Response(broken(from, 100), { status: from && range ? 206 : 200 }) : new Response(all.subarray(range ? from : 0), { status: from && range ? 206 : 200 }); };
  const parts = [{ id: "tts", version: "1", name: "v", licence: "x", source: "y", files: [{ name: "model", url: "https://a/m", bytes: all.length, sha256: createHash("sha256").update(all).digest("hex") }] }], ctx = { dataDir: dir, call: async () => ({}) };
  await install(ctx, parts, { signal: new AbortController().signal, report() {}, fetch: get(true) });
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/tts-1/model")).equals(all)], [[0, 100, 200], true]);
  fs.rmSync(path.join(dir, "voice"), { recursive: true }); asked.length = 0;
  // One that cannot go on in the middle sends it all again.
  await install(ctx, parts, { signal: new AbortController().signal, report() {}, fetch: get(false) });
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/tts-1/model")).equals(all)], [[0, 100, 100], true]);
});

test("a virus scanner that holds the new folder: tried again, and what came is never fetched twice", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")), one = Buffer.from("0123456789".repeat(50)), dll = Buffer.alloc(300, 7), asked = [], seen = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const head = Buffer.alloc(512); head.write("package/x.dll"); head.write(dll.length.toString(8).padStart(11, "0"), 124); head.write("0", 156);
  const tgz = gzipSync(Buffer.concat([head, dll, Buffer.alloc(512 - dll.length), Buffer.alloc(1024)])), sum = b => createHash("sha256").update(b).digest("hex"), all = { m: one, r: tgz };
  let answer = (key, from) => new Response(all[key].subarray(from), { status: from ? 206 : 200 });
  const parts = [{ id: "runtime", version: "1", files: [{ name: "r.tgz", url: "https://a/r", bytes: tgz.length, sha256: sum(tgz), unpack: /\.dll$/ }] }, { id: "tts", version: "1", files: [{ name: "model", url: "https://a/m", bytes: one.length, sha256: sum(one) }] }], ctx = { dataDir: dir, call: async () => ({}) };
  let held = 3;
  const how = () => ({ signal: new AbortController().signal, report: (done, total) => seen.push([done, total]), renameMs: 1, rename: (a, b) => { if (held-- > 0) throw Object.assign(new Error("EPERM"), { code: "EPERM" }); fs.renameSync(a, b); },
    fetch: async (url, { headers }) => { const from = Number(/bytes=(\d+)-/.exec(headers?.Range ?? "bytes=0-")[1]), key = url.at(-1); asked.push(`${key}${from}`); return answer(key, from); } });
  await install(ctx, parts, how());
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/runtime-1/x.dll")).equals(dll), fs.readdirSync(path.join(dir, "voice/runtime-1")).sort()], [["r0", "m0"], true, ["part.json", "x.dll"]]);
  // Held for long: an error, and the next try needs no download.
  fs.rmSync(path.join(dir, "voice"), { recursive: true }); asked.length = 0; held = Infinity;
  await assert.rejects(install(ctx, parts, how()), { code: "EPERM", held: true });
  held = 0; await install(ctx, parts, how());
  assert.deepEqual(asked, ["r0", "m0"]);
  // PKM ended, or the network was gone, in the middle of the big file: only the rest is fetched, also after a new start.
  fs.rmSync(path.join(dir, "voice"), { recursive: true }); asked.length = seen.length = 0;
  answer = (key, from) => key === "r" ? new Response(tgz) : asked.filter(a => a[0] === "m").length === 1 ? new Response(new ReadableStream({ start(c) { c.enqueue(one.subarray(0, 200)); }, pull(c) { c.error(Object.assign(new Error("no"), { code: "HTTP" })); } })) : new Response(one.subarray(from), { status: 206 });
  await assert.rejects(install(ctx, parts, how())); await install(ctx, parts, how());
  assert.deepEqual([asked, seen.at(-1)], [["r0", "m0", "m200"], [one.length, one.length]]);
  // What was kept is not the published file: from the beginning.
  fs.rmSync(path.join(dir, "voice/tts-1"), { recursive: true }); fs.mkdirSync(path.join(dir, "voice/tts-1.new")); fs.writeFileSync(path.join(dir, "voice/tts-1.new/model"), Buffer.alloc(one.length)); asked.length = 0;
  answer = (key, from) => new Response(all[key].subarray(from), { status: from ? 206 : 200 });
  await install(ctx, parts, how());
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/tts-1/model")).equals(one)], [["m0"], true]);
});

test("a download that gets no answer, or stops in the middle, is asked for again; not for ever", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")), all = Buffer.from("0123456789".repeat(50)), asked = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const never = signal => new Promise((_ok, no) => signal.addEventListener("abort", () => no(signal.reason)));
  const get = good => (_url, { signal, headers }) => {
    asked.push(headers?.Range ?? "all");
    if (!good || asked.length === 1) return never(signal);
    if (asked.length === 2) return Promise.resolve(new Response(new ReadableStream({ start(c) { c.enqueue(all.subarray(0, 100)); signal.addEventListener("abort", () => c.error(signal.reason)); } })));
    return Promise.resolve(new Response(all.subarray(100), { status: 206 }));
  };
  const parts = [{ id: "tts", version: "1", name: "v", licence: "x", source: "y", files: [{ name: "model", url: "https://a/m", bytes: all.length, sha256: createHash("sha256").update(all).digest("hex") }] }], ctx = { dataDir: dir, call: async () => ({}) }, how = good => ({ signal: new AbortController().signal, report() {}, stallMs: 50, fetch: get(good) });
  await install(ctx, parts, how(true));
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/tts-1/model")).equals(all)], [["all", "all", "bytes=100-"], true]);
  fs.rmSync(path.join(dir, "voice"), { recursive: true }); asked.length = 0;
  await assert.rejects(install(ctx, parts, how(false)), { code: "ETIMEDOUT" });
  assert.equal(asked.length, 3);
});

test("a company's network that does not let the file through is named as such", async t => {
  for (const answer of [() => new Response("blocked", { status: 403 }), () => new Response("<h1>Blocked</h1>", { headers: { "content-type": "text/html; charset=utf-8" } }), () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "SELF_SIGNED_CERT_IN_CHAIN" } }); }]) {
    const w = await world(t, { voice: null, options: { host: null, fetch: async () => answer() } }), setup = (method, p) => w.host.call("pkm.setup", method, p, undefined, { provider: "pkm.voice" });
    await setup("run", { step: "voice", choice: "matcha", confirmBytes: (await w.call("models")).models.find(x => x.id === "matcha").bytes });
    const failed = await until("the failure", async () => { const s = (await setup("status")).steps.find(x => x.id === "voice"); return s.state === "failed" && s; });
    assert.match(failed.error.message.en, /^Your administrator blocks registry\.npmjs\.org/);
  }
});

/** A voice-like sound: a buzz that swells and pauses, as loud as `level` (0 to 1). */
const tone = (level, seconds = 2, rate = 22_050) => { const pcm = Buffer.alloc(seconds * rate * 2); for (let i = 0; i < seconds * rate; i++) { const t = i / rate, on = t % 0.7 < 0.5; pcm.writeInt16LE(Math.round(32_767 * level * (on ? Math.sin(Math.PI * (t % 0.7) / 0.5) : 0) * (Math.sin(t * 1200) + Math.sin(t * 5000) / 2) / 1.5), i * 2); } return { pcm, rate }; };
const top = ({ pcm }) => { let m = 0; for (let i = 0; i < pcm.length; i += 2) m = Math.max(m, Math.abs(pcm.readInt16LE(i))); return m / 32_768; };
test("all voices are equally loud, nothing is cut off, and one voice does not jump between its sentences", () => {
  const l = new Leveler(), quiet = l.level("a", tone(0.08)), loud = l.level("b", tone(0.95));
  assert.ok(loudness(tone(0.95)) - loudness(tone(0.08)) > 20);
  assert.ok(Math.abs(loudness(quiet) - loudness(loud)) < 1, `${loudness(quiet)} and ${loudness(loud)}`);
  // One sudden bang in a quiet voice: turned down, not cut.
  const bang = tone(0.05); for (let i = 20_000; i < 20_200; i++) bang.pcm.writeInt16LE(Math.round(32_000 * Math.sin(i)), i * 2);
  assert.ok(top(l.level("c", bang)) < 0.86);
  // The same voice, one word said more softly: it stays softer instead of being pulled up to the same loudness.
  const before = loudness(l.level("a", tone(0.08))), soft = loudness(l.level("a", tone(0.05, 0.5)));
  assert.ok(before - soft > 2 && before - soft < 7, `${before} and ${soft}`);
  assert.equal(top(l.level("d", { pcm: Buffer.alloc(4000), rate: 16_000 })), 0);
});

test("the volume: 60 % for who never moved it, also after an update; a chosen 100 % stays", async t => {
  const w = await world(t), volume = async () => (await w.call("state")).settings.volume, put = async value => { await w.ctx.store.commit({ changes: [{ key: "settings", value }] }); await w.host.restartPlugin("pkm.voice"); };
  assert.equal(await volume(), 0.6);
  await put({ on: true, volume: 1 });
  assert.equal(await volume(), 0.6);
  await put({ on: true, volume: 0.8 });
  assert.equal(await volume(), 0.8);
  await w.call("set", { volume: 1 });
  await w.host.restartPlugin("pkm.voice");
  assert.equal(await volume(), 1);
});

test("a download that is not let through: he brings the file himself, whatever it is called, and only the published one is taken", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ctx = { dataDir: dir, call: async () => ({}) }, data = Buffer.from("the published model"), other = Buffer.from("something else here"), sha256 = createHash("sha256").update(data).digest("hex");
  const parts = [{ id: "vad", version: "bring-1", name: "A part", licence: "x", source: "x", files: [{ name: "a.onnx", url: "https://blocked.example/a.onnx", bytes: data.length, sha256 }] }];
  let asked = 0; const how = { signal: new AbortController().signal, report() {}, fetch: async () => { asked++; return new Response("<html>", { status: 403 }); } };
  const error = await install(ctx, parts, how).then(() => null, e => e);
  const folder = path.join(dir, "voice/import"); assert.equal(error.code, "BLOCKED"); assert.ok(error.bring.every(words => words.endsWith(folder)), String(error.bring));
  const list = fs.readdirSync(folder); assert.equal(list.length, 1);
  assert.match(fs.readFileSync(path.join(folder, list[0]), "utf8"), new RegExp(`https://blocked\\.example/a\\.onnx[^]*${sha256}`));
  assert.equal(other.length, data.length); fs.writeFileSync(path.join(folder, "wrong.bin"), other);
  await assert.rejects(install(ctx, parts, how), { code: "BLOCKED" });
  asked = 0; fs.writeFileSync(path.join(folder, "a (1).download"), data);
  await install(ctx, parts, how);
  assert.equal(asked, 0, "nothing was fetched"); assert.equal(fs.readFileSync(path.join(dir, "voice/vad-bring-1/a.onnx"), "utf8"), "the published model");
  assert.deepEqual(fs.readdirSync(folder), ["wrong.bin"], "what was used is gone, the rest is his");
});
