// VS Code's own Voice Mode and dictation with PKM behind it: who gets in, and that nothing is passed on without a clear yes to a
// question that was heard to its end. A pretended VS Code speaks its messages (1.151.1); in a real one: bench/vscode-voice.mjs.
import assert from "node:assert/strict";
import http from "node:http";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { newSecret, settingsFor, spokenAnswer, VsCodeDoor, VsCodeVoice, wish } from "../dist/index.js";

const until = async (what, f, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 5))) { const v = f(); if (v) return v; } assert.fail(`no ${what} in time`); };
const SESSIONS = [{ id: "a:/paper", label: "Paper draft", is_active: true, agent_state: "thinking" }, { id: "a:/upload", label: "Upload job", is_active: false, agent_state: "idle", last_response_summary: "All rows are in. Nothing else." }, { id: "a:/web", label: "网站部署", is_active: false, agent_state: "idle" }];

async function start(t, { focus = true, taken = "ok", pkm: mind } = {}) {
  const w = { got: [], tools: [], logs: [], urls: [], secret: newSecret() };
  const ear = { start: async () => undefined, listen: (on, _mode, _options, wait) => { w.hears = on; w.wait = wait; return { push() {}, drop() {}, hold() {}, mode() {}, speaking() {}, language() {}, flush: () => on({ ev: "flushed" }), close() {} }; } };
  const voice = { speak: async (text, _lang, _group, on) => { w.said = [...w.said ?? [], text]; on(Buffer.alloc(320), 16_000); }, hush() {}, ready: async () => true };
  const pkm = new VsCodeVoice(() => ({ ear: () => ear, voice }), () => w.secret, { log: l => w.logs.push(l), pkm: mind && (async () => mind) }), server = pkm.server();
  server.on("upgrade", q => w.urls.push(q.url));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  atEnd(t, async () => { pkm.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  w.port = server.address().port;
  w.connect = (path = `/${w.secret}/realtime/voice`) => new Promise(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${w.port}${path}`, { headers: { origin: "vscode-file://vscode-app" } });
    ws.onopen = () => resolve(ws); ws.onerror = () => resolve(null);
  });
  w.voice = async () => {
    const ws = w.ws = await w.connect(), send = m => ws.send(JSON.stringify(m));
    w.send = send;
    ws.onmessage = e => {
      const m = JSON.parse(e.data); w.got.push(m);
      if (m.type === "tool_call") { w.tools.push([m.name, m.args]); send({ type: "tool_result", call_id: m.call_id, result: m.name === "get_session_info" ? JSON.stringify({ sessions: SESSIONS.map(({ agent_state, ...s }) => ({ ...s, state: agent_state })) }) : m.name === "focus_session" ? JSON.stringify({ ok: focus }) : taken }); }
      // VS Code reports that the question was played to its end, unless the test is about that.
      if (m.type === "audio_response" && m.is_final && m.playback_id && !w.deaf) send({ type: "narration_playback_complete", playback_id: m.playback_id });
    };
    send({ type: "start_session", session_context: { sessions: SESSIONS }, turn_config: { auto_end_mode: "vad", silence_ms: 200, stop_phrases: ["send it"] } });
    await until("session", () => w.got.some(m => m.type === "session_init") && w.hears);
  };
  let n = 0;
  /** One turn of the user, hands-free. */
  w.user = async (text, { sure = 1 } = {}) => {
    const id = `t${++n}`; w.send({ type: "ptt_start", turn_id: id, passive: true }); w.send({ type: "ptt_audio_chunk", audio: Buffer.alloc(64).toString("base64") });
    await new Promise(r => setTimeout(r, 30));
    w.hears({ ev: "start" }); w.hears({ ev: "final", text, sure, pauseMs: 700, asrMs: 1, audioMs: 900 });
    // While an answer is open PKM waits a second for a "but …": the sound goes on.
    const sound = setInterval(() => w.send({ type: "ptt_audio_chunk", audio: Buffer.alloc(64).toString("base64") }), 200);
    try { await until("the end of the turn", () => w.got.some(m => m.type === "turn_auto_ended" && m.turn_id === id)); } finally { clearInterval(sound); }
  };
  w.sent = () => w.tools.filter(([name]) => name === "send_to_chat").map(([, a]) => [a.coding_session_id, a.text]);
  w.shown = () => w.got.filter(m => m.type === "audio_response" && m.is_first_chunk && m.transcript).map(m => m.transcript);
  w.asked = async (n = 1) => { await until("the question", () => w.shown().filter(x => /Send it\?|发送吗/.test(x)).length >= n); await new Promise(r => setTimeout(r, 40)); };
  return w;
}

describe("VS Code's voice", { concurrency: true }, () => {
  test("only VS Code on this computer with the secret gets in, and the GitHub token behind the address is seen by nobody", async t => {
    const w = await start(t), path = `/${w.secret}/realtime/voice`;
    const knock = (path, more = {}) => new Promise((resolve, reject) => { const q = http.request({ port: w.port, path, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", Origin: "vscode-file://vscode-app", ...more } }, r => { r.resume(); resolve(r.statusCode); }); q.on("upgrade", (_r, s) => { s.destroy(); resolve(101); }); q.on("error", reject); q.end(); });
    assert.equal(await knock(path), 101);
    assert.equal(await knock(path, { Origin: "https://evil.example" }), 403, "a web page");
    assert.equal(await knock(path, { Host: "evil.example" }), 403, "another name for this address");
    assert.equal(await knock(`/${newSecret()}/realtime/voice`), 403, "a wrong secret");
    assert.equal(await knock(`/${w.secret}/other`), 403, "another path");
    const ws = await w.connect(`${path}?token=gho_verysecret`);
    assert.ok(ws, "VS Code itself");
    assert.equal(w.urls.at(-1), path);
    assert.ok(!JSON.stringify([w.urls, w.logs]).includes("gho_verysecret"));
    const moved = new Promise(r => { ws.onclose = e => r(e.code); });
    await w.connect();
    assert.equal(await moved, 4008, "the window he clicked last has the voice");
  });

  test("read back, and sent only on a clear yes: first the chat is shown, then it gets his words", async t => {
    const w = await start(t); await w.voice();
    await w.user("Tell Upload job to skip row 12."); await w.asked();
    assert.match(w.shown().at(-1), /To “Upload job”: “skip row 12”\. Send it\?/);
    assert.deepEqual(w.sent(), []);
    await w.user("Yes, send it.");
    await until("sent", () => w.shown().some(x => /^Sent to “Upload job”/.test(x)));
    assert.deepEqual(w.tools.map(([n]) => n).filter(n => n !== "get_session_info"), ["focus_session", "send_to_chat"]);
    assert.deepEqual(w.sent(), [["a:/upload", "skip row 12."]]);
    await w.user("Yes."); await until("nothing waits", () => w.shown().some(x => /Nothing waits/.test(x)));
    assert.equal(w.sent().length, 1, "a yes is used once");
  });

  for (const [name, answer, options] of [["yes, but …", "Yes, but only row 13.", {}], ["no", "No.", {}], ["not heard clearly", "Yes.", { sure: 0.3 }]]) test(`nothing is sent: ${name}`, async t => {
    const w = await start(t); await w.voice();
    await w.user("Tell Upload job to skip row 12."); await w.asked();
    await w.user(answer, options);
    await until("not sent", () => w.shown().some(x => /^Not sent|nothing was sent/.test(x)));
    await w.user("Yes."); await until("nothing waits", () => w.shown().some(x => /Nothing waits/.test(x)));
    assert.deepEqual(w.sent(), []);
  });

  test("a yes before VS Code says that the question was heard to its end does not count, and it is asked again", async t => {
    const w = await start(t); await w.voice(); w.deaf = true;
    await w.user("Tell Upload job to skip row 12."); await w.asked();
    w.deaf = false;
    await w.user("Yes."); await w.asked(2);
    assert.deepEqual(w.sent(), []);
    await w.user("Yes."); await until("sent", () => w.sent().length === 1);
  });

  test("when the chat cannot be shown nothing is sent (VS Code would give the words to another agent), and a refusal is told", async t => {
    const w = await start(t, { focus: false }), v = await start(t, { taken: "error" });
    for (const x of [w, v]) { await x.voice(); await x.user("告诉网站部署，先不要上线。"); await x.asked(); await x.user("是的。"); await until("told", () => x.shown().some(s => /没有发出去/.test(s))); }
    assert.deepEqual(w.sent(), []); assert.deepEqual(v.sent(), [["a:/web", "先不要上线。"]]);
  });

  test("an approval is read with where to click, never answered; an agent's answer is not read into a question", async t => {
    const w = await start(t); await w.voice();
    const ask = (id, kind, text) => w.send({ type: "request_narration", narration_id: id, coding_session_id: "a:/paper", kind, text }), ack = id => until("ack", () => w.got.find(m => m.type === "narration_ack" && m.narration_id === id)?.disposition);
    ask("n1", "confirmation", "Allow deleting the folder build?");
    assert.equal(await ack("n1"), "accepted");
    await until("read", () => w.said?.some(s => /needs your click/.test(s)));
    await w.user("Yes."); await until("answer", () => w.shown().some(x => /Nothing waits/.test(x)));
    assert.ok(!w.tools.some(([n]) => /respond|approve/.test(n)));
    await w.user("Tell Upload job to skip row 12."); await w.asked();
    ask("n2", "response", "Done."); assert.equal(await ack("n2"), "busy");
    await w.user("No."); await until("another try", () => w.got.some(m => m.type === "narration_unblocked" && m.narration_id === "n2"));
  });

  test("no word is given to VS Code in the form that it writes into its own file", async t => {
    const w = await start(t); await w.voice();
    await w.user("Tell Upload job to skip row 12."); await w.asked(); await w.user("No."); await until("told", () => w.shown().some(x => /^Not sent/.test(x)));
    await until("the last piece", () => w.got.filter(m => m.type === "audio_response" && m.is_final).length === 2);
    assert.ok(w.got.filter(m => m.type === "transcription").length >= 2);
    assert.deepEqual(w.got.filter(m => m.type === "transcription" && m.status !== "partial" || m.type === "audio_response" && m.is_final && m.transcript), []);
  });

  test("with PKM itself: it gets what names nobody of VS Code's, its question goes through the same yes, and named agents stay with the rules", async t => {
    const heard = [], asked = { hash: "h", say: "To “Diary”: “buy milk”. Send it?", zh: false, items: [{ to: "Diary", words: "buy milk" }] };
    let waits = null;
    const pkm = { kind: "chat", name: "PKM", close() {}, usage: async () => null, onTell: on => { pkm.tell = on; }, takeAsked: () => { const a = waits; waits = null; return a; }, read: async () => ({ listening: true }), answer: async (hash, x) => { heard.push([hash, x.text, x.sure]); return { sent: true, say: "Sent." }; },
      async *ask(text) { heard.push(text); yield { type: "text", text: "Two things are open. " }; waits = /milk/.test(text) ? asked : null; yield { type: "end", outcome: "ok" }; } };
    const w = await start(t, { pkm }); await w.voice();
    await w.user("How is my day?"); await until("an answer", () => w.said?.includes("Two things are open."));
    await w.user("Tell Diary to buy milk"); await w.asked(); await w.user("Yes."); await until("sent", () => w.said.includes("Sent."));
    assert.deepEqual(heard, ["How is my day?", "Tell Diary to buy milk", ["h", "Yes.", true]]);
    assert.deepEqual(w.sent(), []);
    pkm.tell("The table is ready.", true); await until("a result", () => w.said.includes("The table is ready."));
    await w.user("Tell this chat to fix the title."); await w.asked(2); await w.user("Yes."); await until("sent", () => w.sent().length === 1);
    assert.deepEqual([w.sent(), heard.length], [[["a:/paper", "fix the title."]], 3]);
  });

  test("the switch: which lines, whose address, and when PKM's extension takes them out again", async () => {
    let kept; const events = [], ctx = { log: { warn() {} }, publish: async topic => { events.push(topic); }, network: { listen: async () => { throw new Error("in use"); } }, executions: { create: async () => ({}) } };
    const door = new VsCodeDoor(ctx, () => ({}), { get: () => kept, set: async v => { kept = v; } }), see = more => door.seen({ url: null, model: "x", enabled: false, cleanup: true, remote: false, version: "9.9.9", ...more });
    assert.deepEqual([door.state().on, door.state().place, door.state().line], [false, "unknown", undefined]);
    let s = await door.set({ on: true });
    assert.equal(s.problem, "port");
    assert.equal(s.line, undefined, "no line while PKM's extension does not look: nothing would protect him");
    see(); assert.equal(door.state().place, "missing");
    const pasted = JSON.parse(`{${door.state().line.slice(0, -1)}}`), url = pasted["agents.voice.backendUrl"];
    const rest = () => see({ url }).want.settings;
    assert.deepEqual(Object.keys(pasted), ["agents.voice.backendUrl"]); assert.deepEqual(door.state().version, { is: "9.9.9", checked: false });
    see({ url: "ws://127.0.0.1:9/x" }); assert.equal(door.state().place, "other");
    assert.deepEqual(rest(), { "agents.voice.enabled": false, "dictation.model": "mai", "dictation.experimental.llmCleanup": false }, "dictation alone needs no Voice Mode");
    assert.equal(door.state().place, "filling"); see(); { const now = Date.now; see({ url }); try { Date.now = () => now() + 5000; assert.equal(door.state().place, "partly", "he switched it off there himself"); } finally { Date.now = now; } }
    assert.equal(see({ url, model: "mai" }).back, false); assert.deepEqual([door.state().place, door.state().cleanup], ["ready", true]);
    s = await door.set({ talk: true }); assert.notEqual(s.place, "ready"); assert.equal(rest()["agents.voice.enabled"], true);
    see({ url, model: "mai", enabled: true, remote: true }); assert.equal(door.state().place, "away");
    const old = url.replace(/[\w-]{32}/, "a".repeat(32));
    assert.deepEqual(see({ url: old, remote: true }), { mine: false, back: false }, "the address of another PKM stays");
    assert.deepEqual(see({ url: old }), { mine: false, back: true }, "an old one of this computer goes, or it would win over the new one");
    await door.set({ on: false }); assert.deepEqual(see({ url }), { mine: true, back: true });
    assert.ok(events.length >= 5 && events.every(e => e === "voice.vscode"));
  });

  test("dictation: growing words, all of them at the end, each with a higher number", async t => {
    const w = await start(t), ws = await w.connect(`/${w.secret}/realtime/transcription?token=x`), got = [], send = m => ws.send(JSON.stringify(m));
    ws.onmessage = e => got.push(JSON.parse(e.data));
    send({ type: "start_session" }); await until("session", () => got[0]?.type === "session_init" && w.hears);
    send({ type: "ptt_start", turn_id: "d" }); send({ type: "ptt_audio_chunk", turn_id: "d", audio: Buffer.alloc(64).toString("base64") }); send({ type: "ping" });
    await until("pong", () => got.some(m => m.type === "pong"));
    assert.equal(w.wait, 3000, "a better text may take longer than in a call");
    w.hears({ ev: "start" }); w.hears({ ev: "partial", text: "One" }); w.hears({ ev: "final", text: "One." }); w.hears({ ev: "partial", text: "Two" }); w.hears({ ev: "final", text: "Two." });
    send({ type: "ptt_end", turn_id: "d" });
    await until("the end", () => got.at(-1).status === "final");
    const words = got.filter(m => m.type === "transcription");
    assert.deepEqual(words.map(m => m.text), ["One", "One.", "One. Two", "One. Two.", "One. Two."]);
    assert.ok(words.every((m, i) => m.turn_id === "d" && m.revision === i + 1 && m.text.startsWith(m.committed)));
  });

  test("who is meant, and what of it is for whom", () => {
    const at = text => { const w = wish(text, SESSIONS); return [w.do, w.who?.map(s => s.label).join("+"), w.words ?? w.called]; };
    assert.deepEqual(at("Tell the upload job not to touch row 12"), ["tell", "Upload job", "not to touch row 12"]);
    assert.deepEqual(at("Upload job, stop after this file."), ["tell", "Upload job", "stop after this file."]);
    assert.deepEqual(at("让网站部署先跑测试"), ["tell", "网站部署", "先跑测试"]);
    assert.deepEqual(at("Tell Berlin to stop."), ["tell", "", "stop."]);
    assert.deepEqual(at("Fix the title."), ["tell", "Paper draft", "Fix the title."], "no name: the one in front of him");
    assert.deepEqual(at("What did Upload job say?").slice(0, 2), ["said", "Upload job"]);
    assert.equal(at("Open the paper draft")[0], "open"); assert.equal(at("What is running?")[0], "standing"); assert.equal(at("谁在等我？")[0], "waiting");
    assert.equal(wish("Tell the job to stop", [{ id: "1", label: "Upload job" }, { id: "2", label: "Export job" }]).who.length, 2, "two fit: he has to say which");
    assert.deepEqual(["Yes.", "好的", "Yes, but later", "Don't."].map(spokenAnswer), ["yes", "yes", "other", "no"]);
  });

  test("the lines for VS Code: the address on this computer, no OpenAI, no clean-up by a cloud model", () => {
    const s = settingsFor("x".repeat(32), true);
    assert.match(s["agents.voice.backendUrl"], /^ws:\/\/127\.0\.0\.1:\d+\/x{32}\/realtime\/voice$/);
    assert.equal(s["agents.voice.useBYOKVoiceModel"], ""); assert.equal(s["dictation.experimental.llmCleanup"], false);
  });
});
