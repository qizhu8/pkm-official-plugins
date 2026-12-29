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
    stub("pkm.portal-network", { "pkm.portal": { "plugin.call": p => w.portal(p) } })]);
  t.after(() => host.dispose());
  const call = (method, params = {}, caller, more) => host.call("pkm.voice", method, params, caller, more);
  return Object.assign(w, { host, call, said: voice?.said, quiet: async () => { await new Promise(r => setTimeout(r, 150)); return voice.said; } });
}
const on = { on: true, quiet: null };

test("Needs You: what was there before is not told, what comes is, once; approvals only by their title", async t => {
  const w = await world(t, { attention: [{ key: "pkm.chat/old", ref: "r0", requiresAction: true, visible: true, reason: "Old thing" }] });
  await w.host.emit("attention.changed", {}, "pkm.settings");
  assert.deepEqual(await w.quiet(), [], "off until the user switches it on");
  await w.call("set", on);
  const ask = { key: "pkm.chat/goal:1", ref: "r1", requiresAction: true, visible: true, reason: "x", ask: { title: { en: "Is this the goal?", "zh-hans": "目标对吗？" }, from: { name: "Tone study" }, essence: "SECRET DETAIL" } };
  w.attention.push(ask, { key: "pkm.x/muted", ref: "r2", requiresAction: true, visible: true, muted: true, reason: "Muted" });
  for (let i = 0; i < 2; i++) await w.host.emit("attention.changed", {}, "pkm.settings");
  await until("sentence", () => w.said.length);
  await w.host.emit("attention.changed", {}, "pkm.settings");
  assert.deepEqual(await w.quiet(), ["Tone study asks: Is this the goal?"]);
  // Put aside and taken back: it is no news. An approval: its title, unless the user muted it or decided at once.
  const all = w.attention.splice(0);
  await w.host.emit("attention.changed", {}, "pkm.settings");
  w.attention.push(...all);
  await w.host.emit("attention.changed", {}, "pkm.settings");
  w.mutes = [{ approvals: ["m"] }];
  for (const id of ["m", "fast", "slow"]) await w.host.emit("pkm.approval.changed", { id, state: "pending", owner: "pkm.x", title: `Write the ${id} file`, detail: "SECRET" }, "kernel");
  await w.host.emit("pkm.approval.changed", { id: "fast", state: "approved", owner: "pkm.x" }, "kernel");
  await until("approval", () => w.said.length > 1);
  assert.deepEqual((await w.quiet()).slice(1), ["This needs you: Write the slow file."]);
  assert.ok(!JSON.stringify(w.host.storeOf("pkm.voice")).includes("goal?"), "nothing that was said is stored");
});

test("Chats: long ones and failures, with the first sentence; a worker's and a quick answer are not told; a chosen Chat is read", async t => {
  const reply = (id, more) => ({ chat: { title: id, ...more.chat }, messages: [{ role: "assistant", id: `m-${id}`, status: "complete", elapsedMs: 90_000, content: "Done. All **12** sections are written. More.", ...more.reply }] });
  const w = await world(t, { chats: { long: reply("Weekly report", {}), quick: reply("Quick", { reply: { elapsedMs: 4000 } }), bad: reply("Import", { reply: { status: "failed", elapsedMs: 10 } }), worker: reply("Worker", { chat: { worker: { parentChatId: "long" } } }), mine: reply("Diary", { reply: { elapsedMs: 100, content: "First.\n\n```\nx\n```\nLast." } }) } });
  await w.call("set", { ...on, chat: { id: "mine", title: "Diary", on: true } });
  for (const id of ["quick", "worker", "long"]) await w.host.emit("chat.session.idle", { sessionId: id }, "pkm.chat");
  await until("sentence", () => w.said.length);
  assert.deepEqual(await w.quiet(), ["Weekly report is finished. Done. All 12 sections are written."]);
  await w.host.emit("chat.session.idle", { sessionId: "bad" }, "pkm.chat");
  await w.host.emit("workflows.actions.run", { runId: "1", actionId: "ops/nightly-backup", state: "failed" }, "pkm.workflows");
  await until("sentence", () => w.said.length === 2);
  assert.equal(w.said[1], "Two tasks failed.");
  w.voice.next = ["First.", "There is code here.", "Last."];
  await w.host.emit("chat.session.idle", { sessionId: "mine" }, "pkm.chat");
  await until("reading", () => w.said.length === 5);
  assert.equal(w.voice.last, "Last.");
});

test("other plugins and agents: the user's yes once, a limit a minute, no secrets; only the user reads, tests and switches", async t => {
  const w = await world(t);
  assert.equal((await w.call("announce", { text: "Hi" })).state, "off");
  await w.call("set", on);
  await assert.rejects(w.call("announce", { text: "the password is hunter2hunter2" }), /key or a password/);
  assert.equal((await w.call("announce", { text: "I may." })).state, "queued", "the user needs no permission");
  for (const actor of ["mcp:external", "agent:chat-1"]) for (const method of ["read", "test", "set", "stop", "silence", "take", "piece", "state", "call.partners", "call.open", "call.state", "call.end", "models", "models.use", "models.remove"])
    await assert.rejects(w.call(method, { text: "x" }, undefined, { actor }), /Only you/, `${method} by ${actor}`);
  const agent = (text, key) => w.call("announce", { text, key }, undefined, { actor: "mcp:external/session-1" });
  const asked = await agent("The build is green.");
  assert.equal(asked.state, "waiting-for-you");
  assert.deepEqual(await agent("Again."), asked, "it asks once");
  assert.match(w.host.approvals("pending")[0].title, /agent or program “external” wants to speak/);
  await w.host.decideApproval(asked.approval, "approve");
  await until("yes", async () => (await w.call("state")).sources[0].state === "allowed");
  const states = [];
  for (let i = 0; i < 7; i++) states.push((await agent(`Step ${i}.`, `s${i}`)).state);
  assert.deepEqual(states, [...Array(6).fill("queued"), "limited"]);
  await w.call("source", { id: "mcp:external", state: "blocked" });
  assert.equal((await agent("Hello?", "z")).state, "blocked");
});

test("another machine of mine speaks here; nobody else does, and the switches here count", async t => {
  const w = await world(t), tool = async (args, actor = "plugin:pkm.portal-network") => JSON.parse((await plugin.tools.voice_say(args, w.ctx, { actor, caller: actor.startsWith("plugin:") ? actor.slice(7) : null })).content[0].text).state;
  const peer = { hostId: "h1", alias: "devbox", ownership: "mine" }, say = (more = {}) => ({ op: "say", id: "v1", sentences: ["Backup failed."], lang: "en", kind: "announcement", keys: ["job:9"], portalPeer: peer, ...more });
  assert.equal(await tool(say(), "mcp:external"), "refused");
  assert.equal(await tool(say({ portalPeer: { ...peer, ownership: "guest" } })), "refused");
  assert.equal(await tool(say()), "off");
  await w.call("set", on);
  assert.equal(await tool(say()), "taken");
  assert.equal(await tool(say({ id: "v2" })), "known", "the same event told by two machines");
  await until("sentence", () => w.said.length);
  assert.deepEqual(await w.quiet(), ["Backup failed."]);
  await w.call("silence", { on: true });
  assert.equal(await tool(say({ keys: ["job:10"] })), "silent");
});

test("a server hands the words to the user's computer; without an answer nobody repeats them", async t => {
  const machines = async () => [{ hostId: "nas", alias: "nas", os: "linux", online: true }, { hostId: "pc", alias: "DESKTOP", os: "win32", online: true }];
  const w = await world(t, { voice: null, options: { host: null, windowTimes: { take: 40, start: 50, silent: 50 }, machines } }), sent = [], offers = () => w.host.published.filter(e => e.topic === "voice.window" && e.payload.op === "offer").length;
  let answer = "taken";
  w.portal = async p => { if (p.tool !== "voice_say") return { result: { content: [{ type: "text", text: "{}" }] } }; sent.push(p); if (answer instanceof Error) throw answer; return { result: { content: [{ type: "text", text: JSON.stringify({ state: answer }) }] } }; };
  await w.call("set", on);
  await w.call("announce", { text: "The backup is finished.", key: "a" });
  await until("call", () => sent.length);
  assert.deepEqual([sent[0].node, sent[0].tool, sent[0].arguments.sentences, offers()], ["pc", "voice_say", ["The backup is finished."], 0]);
  assert.equal((await w.call("state")).now.where, "machine:DESKTOP");
  await w.call("stop");
  await until("stop there", () => sent.at(-1).arguments.op === "stop");
  // It does not speak there (switched off): a PKM window may. No answer in time: it may be speaking, so nobody else does.
  for (const [a, windows] of [["off", 1], ["quiet", 1], [new PkmCallError("dispatched-unresolved", "no answer"), 1], [new PkmCallError("failed", "NOT_A_MEMBER"), 2]]) {
    answer = a;
    const n = sent.length;
    await w.call("announce", { text: "Next.", key: String(a) + windows });
    await until("call", () => sent.length > n);
    await until("end", async () => !(await w.call("now")).now);
    assert.equal(offers(), windows, String(a));
  }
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
  // "Say something" speaks the language of the page.
  await w.call("test", { locale: "fr" });
  assert.match(supertonic.said.at(-1)[0] + w.voice.last, /quand quelque chose vous attend/);
  await w.call("test", { locale: "zh-Hans" });
  assert.match(w.voice.last, /我会这样告诉你/);
  // Reading aloud: the sentence without a voice is left out, and the page says which language is missing.
  const poor = await world(t, { options: { engines: {} } });
  await poor.call("set", on);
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

test("a download that breaks off goes on where it stopped; a server that cannot do that is not trusted", async t => {
  const dir = fs.mkdtempSync(path.join(here, "tests/.scratch-")), all = Buffer.from("0123456789".repeat(50)), asked = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const broken = (from, n) => new ReadableStream({ start(c) { c.enqueue(all.subarray(from, from + n)); }, pull(c) { c.error(new TypeError("terminated")); } });
  const get = range => async (_url, how) => { const from = Number(/bytes=(\d+)-/.exec(how.headers?.Range ?? "bytes=0-")[1]); asked.push(from); return asked.length < 3 ? new Response(broken(from, 100), { status: from && range ? 206 : 200 }) : new Response(all.subarray(range ? from : 0), { status: from && range ? 206 : 200 }); };
  const parts = [{ id: "tts", version: "1", name: "v", licence: "x", source: "y", files: [{ name: "model", url: "https://a/m", bytes: all.length, sha256: createHash("sha256").update(all).digest("hex") }] }], ctx = { dataDir: dir, call: async () => ({}) };
  await install(ctx, parts, { signal: new AbortController().signal, report() {}, fetch: get(true) });
  assert.deepEqual([asked, fs.readFileSync(path.join(dir, "voice/tts-1/model")).equals(all)], [[0, 100, 200], true]);
  fs.rmSync(path.join(dir, "voice"), { recursive: true }); asked.length = 0;
  await assert.rejects(install(ctx, parts, { signal: new AbortController().signal, report() {}, fetch: get(false) }), /Download failed/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "voice")), []);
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
    assert.match(failed.error.message.en, /does not let PKM fetch.*administrator/);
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

test("a sample after a change: with the new volume, in the voice in use; the newest replaces the one before; not in Silence, quiet hours or a call", async t => {
  const voice = computer({ langs: ["fr-FR"] }), tops = [];
  voice.speak = async text => { voice.last = text; return tone(0.5, 0.3); };
  voice.play = async (sound, signal) => { tops.push(top(sound)); await new Promise((yes, no) => { const e = setTimeout(yes, 80); signal.addEventListener("abort", () => { clearTimeout(e); no(new Error("stopped")); }); }); voice.said.push(voice.last); };
  const w = await world(t, { voice });
  await w.call("set", { quiet: null, volume: 1 });
  assert.equal((await w.call("sample", { locale: "zh-hans" })).ended, "done", "also while announcements are off");
  assert.deepEqual(voice.said, ["Voilà le volume de ma voix."], "this voice speaks no Chinese");
  await w.call("set", { volume: 0.5 });
  const all = await Promise.all([w.call("sample"), w.call("sample"), w.call("sample")]);
  assert.deepEqual([all.map(r => r.ended), voice.said.length], [["stopped", "stopped", "done"], 2]);
  assert.ok(Math.abs(tops.at(-1) / tops[0] - 0.5) < 0.02, String(tops));
  await w.call("set", { silent: true });
  assert.deepEqual(await w.call("sample"), { hint: "silent" });
  await w.call("set", { silent: false, quiet: { from: "00:00", to: "23:59" } });
  if (new Date().getHours() * 60 + new Date().getMinutes() < 1439) assert.deepEqual(await w.call("sample"), { hint: "quiet" });
  await w.call("set", { quiet: null });
  voice.mic = true;
  assert.deepEqual(await w.call("sample"), { hint: "call" });
  assert.equal(voice.said.length, 2);
});

test("announcements are offered once there is a voice, until the user answers", async t => {
  const w = await world(t), offer = async () => (await w.call("models")).offer;
  assert.equal(await offer(), true);
  await w.call("set", { offer: false });
  assert.deepEqual([await offer(), (await w.call("state")).settings.on], [false, false]);
  const second = await world(t);
  await second.call("set", { on: true }); await second.call("set", { on: false });
  assert.equal((await second.call("models")).offer, false, "who found the switch is not asked");
  const mute = await world(t, { voice: null, options: { host: null } });
  assert.equal((await mute.call("models")).offer, false, "nothing can speak yet");
});
