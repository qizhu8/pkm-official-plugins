// A conversation without sound: when a sentence is over, what is said and what is only shown, talking over PKM, and what
// never happens by voice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Brain, Call, ChatCallee, Conversation, dearer, delays, echo, Listener, lookOf, NoVoice, onThisComputer, pauseFor, tidy, TurnTaker, WINDOW } from "../dist/index.js";

const settle = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
/** A conversation with a scripted partner: `answers` are lists of events, or functions. */
function talk(answers, options = {}) {
  const w = { asked: [], said: [], quiet: 0, events: [], timers: [], interrupted: 0 };
  const mind = { async *ask(text, signal) { w.asked.push(text); const a = answers.shift(); if (typeof a === "function") yield* a(signal); else for (const e of a ?? []) yield e; }, interrupted() { w.interrupted++; } };
  w.c = new Conversation(mind, { say: (id, text) => w.said.push({ id, text }), quiet: () => w.quiet++ }, e => w.events.push(e), { setTimer: work => { const t = { work, on: true, cancel() { t.on = false; } }; w.timers.push(t); return t; }, ...options });
  w.words = () => w.said.map(s => s.text);
  return w;
}
const text = t => ({ type: "text", text: t }), end = (outcome = "ok", note) => ({ type: "end", outcome, note });

test("the end of a sentence: sooner after a whole one, later after \"and\" or a comma; PKM's own voice needs longer", () => {
  assert.ok(pauseFor("When is the meeting tomorrow?") < pauseFor("The meeting") && pauseFor("I need the report and") > pauseFor("The meeting"));
  assert.ok(pauseFor("明天下午三点的会改到几点？") < pauseFor("我想要那份报告，"));
  const run = (frames, speaking) => { const t = new TurnTaker(), out = []; frames.forEach(([speech, n]) => { for (let i = 0; i < n; i++) { const e = t.frame(speech, 32, speaking); if (e) out.push(e); } }); return out; };
  assert.deepEqual(run([[true, 1], [false, 10]]), [], "a click is no speech");
  assert.deepEqual(run([[true, 20], [false, 10], [true, 5], [false, 40]]), ["start", "peek", "peek", "end"]);
  assert.deepEqual(run([[true, 5]], true), [], "a short noise does not stop PKM");
  assert.deepEqual(run([[true, 9]], true), ["start"]);
});

test("the ear: the words are read during the pause, a long talk in parts, the button needs no pause", async () => {
  const out = [], sizes = [], ear = mode => new Listener({ voice: w => w[0] > 0, recognize: async s => { sizes.push(s.length); return { text: "one two three four five.", lang: "en" }; }, on: e => out.push(e), now: () => 0 }, mode);
  const sound = (l, v, n) => { for (let i = 0; i < n; i++) l.push(new Float32Array(WINDOW).fill(v)); };
  const free = ear("free");
  sound(free, 1, 30); await settle(); sound(free, 0, 9); await settle(); sound(free, 0, 14); await settle();
  assert.deepEqual(out.filter(e => e.ev !== "partial").map(e => [e.ev, e.text]), [["start", undefined], ["final", "one two three four five."]]);
  assert.ok(out.at(-1).pauseMs < 800);
  out.length = 0;
  const hold = ear("hold");
  sound(hold, 1, 10); assert.deepEqual(out, [], "nothing is heard while the button is up");
  hold.hold(true); sound(hold, 1, 10); hold.hold(false); await settle();
  assert.deepEqual(out.map(e => e.ev), ["start", "final"]);
  hold.hold(true); sound(hold, 0, 10); hold.hold(false); await settle();
  assert.equal(out.at(-1).text, "", "silence is not given to the recognizer");
  assert.ok(Math.max(...sizes) < 60 * WINDOW);
  assert.deepEqual(["検索する と、おそらく", "你好 。 这个 plugin 很好", "这是告别, 也是开始, right, ok", "두 개 이상"].map(tidy), ["検索すると、おそらく", "你好。这个 plugin 很好", "这是告别，也是开始，right, ok", "두 개 이상"]);
});

test("the ear with a model that streams: each sound once, words while one speaks, the sentence is settled in the pause", async () => {
  const out = [], streams = [], whole = [];
  const ear = new Listener({ voice: w => w[0] > 0, recognize: async () => { whole.push(1); return { text: "never" }; }, on: e => out.push(e), now: () => 0,
    along: on => { const s = { windows: 0, settled: 0, closed: false, feed() { if (++s.windows % 10 === 0 && s.windows < 40) on(`${s.windows / 10} words`); }, settle: async () => { s.settled++; return { text: "one two three four five." }; }, close() { s.closed = true; } }; streams.push(s); return s; } }, "free");
  const sound = (v, n) => { for (let i = 0; i < n; i++) ear.push(new Float32Array(WINDOW).fill(v)); };
  sound(1, 33); await settle();
  assert.deepEqual(out.map(e => e.text), [undefined, "1 words", "2 words", "3 words"]);
  sound(0, 9); await settle(); sound(0, 14); await settle();
  assert.deepEqual([out.at(-1).ev, out.at(-1).text, streams.length, streams[0].settled, streams[0].closed, whole.length], ["final", "one two three four five.", 1, 1, true, 0]);
  // A second and a half before the first word goes in too, but only the usual bit while PKM itself speaks.
  sound(0, 100); sound(1, 3); const quiet = streams[1].windows; ear.drop();
  ear.speaking = true; sound(0, 100); sound(1, 7); ear.speaking = false;
  assert.ok(quiet > 45 && quiet < 52 && streams[2].windows < 22, `${quiet}, ${streams[2].windows}`); ear.drop();
  // The button: settled when it goes up; nothing of the sentence before comes into the next one. A long talk is not cut in a word.
  ear.setMode("hold"); ear.hold(true); sound(1, 1400); out.length = 0; ear.hold(false); await settle();
  assert.deepEqual([out.map(e => e.ev), streams.length, streams[3].windows, streams[3].settled], [["final"], 4, 1400, 1]);
  ear.hold(true); sound(1, 5); ear.drop(); assert.equal(streams[4].closed, true);
});

test("PKM's own voice from the loudspeaker, much quieter than he is, is not heard as him; he can still talk over it", async () => {
  const out = [], l = new Listener({ voice: w => w[0] > 0, recognize: async () => ({ text: "one two three four five." }), on: e => { if (e.ev !== "partial") out.push(e.ev); } });
  const sound = async (v, n) => { for (let i = 0; i < n; i++) l.push(new Float32Array(WINDOW).fill(v)); await settle(); }, heard = () => out.splice(0);
  l.speaking = true; await sound(0.05, 20); assert.deepEqual(heard(), ["start"], "nothing is known yet: everything counts"); l.drop();
  l.speaking = false; await sound(0, 30); await sound(0.5, 30); await sound(0, 50); assert.deepEqual(heard(), ["start", "final"]);
  l.speaking = true; await sound(0.05, 40); l.speaking = false; await sound(0.05, 10); assert.deepEqual(heard(), [], "the echo, and what is late of it");
  await sound(0, 20); await sound(0.1, 20); await sound(0, 50); assert.deepEqual(heard(), ["start", "final"], "quietly said, when PKM is silent");
  l.speaking = true; await sound(0.4, 12); assert.deepEqual(heard(), ["start"]);
});

test("two or three sentences are said, the rest is on the screen; no code, lists or links; what came before the tools is not the answer", async () => {
  const w = talk([[text("Let me check the files. "), { type: "round", tools: ["search"] }, text("It is at **three**. "), text("Room 7.\n\n```\ncode\n```\n"), end()],
    [text(Array.from({ length: 12 }, (_, i) => `Part ${i} is one more quite long sentence about the plan that nobody wants to hear.`).join(" ")), end()]]);
  w.c.heard("When is the meeting?"); await settle();
  assert.deepEqual(w.words(), ["Let me check the files.", "It is at three.", "Room 7.", "The rest is on the screen."]);
  assert.ok(w.c.lines.at(-1).text.includes("```"), "the text is complete");
  assert.deepEqual(w.c.lines[0], { id: "you-1", who: "you", text: "When is the meeting?", final: true, spoken: true });
  w.said.length = 0;
  w.c.heard("Tell me the plan"); await settle();
  assert.ok(w.said.length < 9 && w.words().at(-1) === "The rest is on the screen.", w.words().join("|"));
});

test("talking over PKM: silence at once; a cough and PKM's own echo change nothing; \"stop\" is not a question", async () => {
  const long = [text("The first sentence is here. The second sentence is there. "), end()];
  const w = talk([[...long], [...long], [text("Yes."), end()]]);
  w.c.heard("Read it"); await settle();
  assert.equal(w.said.length, 2);
  w.c.listenUp(); assert.equal(w.quiet > 0, true);
  w.c.heard("um"); // a noise: the rest is said again
  assert.deepEqual(w.words().slice(2), ["The first sentence is here.", "The second sentence is there."]);
  w.c.listenUp(); w.c.heard("the first sentence is here");
  assert.deepEqual([w.asked.length, w.said.length], [1, 6], "its own voice is no question");
  w.c.listenUp(); w.c.heard("stop"); await settle();
  assert.deepEqual([w.asked.length, w.said.length, w.interrupted], [1, 6, 1]);
  w.c.heard("Read it again"); await settle();
  w.c.listenUp(); w.c.heard("Is it finished?"); await settle();
  assert.deepEqual([w.asked.at(-1), w.words().at(-1), w.interrupted], ["Is it finished?", "Yes.", 2]);
  assert.ok(echo("第二句话在那里", "第一句话。第二句话在那里。") && !echo("第二句", "第二句话在那里。") && !echo("what about the second one", "The second sentence is there."));
});

test("long work: one holding sentence, no promise; what needs a click is said once and decided there; a failure is told", async () => {
  let go; const wait = new Promise(r => { go = r; });
  const w = talk([async function* () { await wait; yield { type: "waits" }; yield { type: "waits" }; yield text("It is deleted."); yield end(); }, [end("failed", "no model")]]);
  w.c.heard("删除旧笔记"); await settle();
  w.timers[0].work();
  assert.deepEqual(w.words(), ["我看一下。"]);
  go(); await settle();
  assert.deepEqual(w.words().slice(1), ["这一步需要你点一下。它在“需要你”里等着。", "It is deleted."]);
  assert.equal(w.events.filter(e => e.type === "needs-you").length, 1);
  w.c.heard("Again please"); await settle();
  assert.equal(w.words().at(-1), "That did not work. The reason is on the screen.");
  assert.ok(w.events.some(e => e.type === "problem" && e.text === "no model"));
});

const used = (input, output, credits) => ({ input, output, cached: 0, credits, about: false }), USED = { call: used(7, 3, 0.5), chat: used(70, 30, 5) };
/** A call with a pretend ear and voice; the page is a list. */
function call(kind, options = {}) {
  const w = { sent: [], asked: [], pushed: 0, ear: {} };
  const callee = { kind, name: "X", link: null, async *ask(t) { w.asked.push(t); if (kind === "chat") { yield text("Fine. "); yield end(); } }, heard: on => { w.others = on; }, usage: async () => USED, close() {} };
  w.call = new Call(callee, { ear: () => options.deaf ? null : ({ start: async () => {}, listen: on => { w.hear = on; w.ears = (w.ears ?? 0) + 1; return { push: () => w.pushed++, mode() {}, hold() {}, speaking: s => { w.loud = s; }, drop() {}, close() { w.closed = true; } }; } }), voice: { speak: async (t, lang, _g, on) => { (w.langs ??= []).push(lang); if (options.mute?.includes(lang)) throw new NoVoice(lang); on(Buffer.alloc(4), 16_000); }, hush() {}, ready: async () => true } }, options);
  w.page = { send: (m, bytes) => w.sent.push(bytes ? { ...m, bytes: bytes.length } : m) };
  w.types = t => w.sent.filter(m => m.t === t);
  return w;
}
const final = t => ({ ev: "final", text: t, audioMs: 900, pauseMs: 600, asrMs: 100 });

test("a call: every part of the delay is measured, the page gets sound and text, the end tells length and what was used", async () => {
  const w = call("chat");
  await w.call.start("free"); w.call.attach(w.page);
  w.hear({ ev: "start" }); assert.equal(w.types("state").at(-1).state, "hearing");
  w.hear(final("How are you?")); await settle(10);
  const say = w.types("say")[0];
  assert.deepEqual([say.text, w.types("sound")[0].bytes, w.loud], ["Fine.", 4, true]);
  w.call.playing(say.id, 20);
  const t = w.call.timings[0];
  assert.deepEqual([t.pause, t.read], [600, 100]);
  assert.equal(t.pause + t.read + t.model + t.sentence + t.voice + t.play, t.total);
  assert.equal(delays(w.call.timings).total.p50, t.total);
  w.call.played(say.id);
  assert.deepEqual([w.types("state").at(-1).state, w.loud], ["listening", false]);
  w.call.setMuted(true); w.call.sound(new Uint8Array(4)); assert.equal(w.pushed, 0);
  await w.call.end();
  assert.deepEqual([w.closed, w.types("ended")[0].usage], [true, USED]);
});

test("a room without the button: what was understood is shown first and can be taken back; the one asked is read aloud with the name", async () => {
  const w = call("room", { takeBackMs: 40 });
  await w.call.start("free"); w.call.attach(w.page);
  w.hear({ ev: "start" }); w.hear(final("Not for you"));
  assert.deepEqual([w.types("pending")[0].text, w.asked], ["Not for you", []]);
  w.call.takeBack(); await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(w.asked, []);
  w.hear({ ev: "start" }); w.hear(final("Hello")); w.hear({ ev: "start" }); w.hear(final("everybody")); await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(w.asked, ["Hello everybody"]);
  w.others("Ada", "Good morning.", true); w.others("Bob", "Not read.", false); await settle();
  assert.deepEqual(w.types("say").map(s => s.text), ["Ada says:", "Good morning."]);
  assert.equal(w.types("line").at(-1).line.who, "Bob");
  await w.call.end();
});

test("the colors for the page are only colors", () => {
  assert.deepEqual(lookOf({ kind: "vscode-light", vars: { "--vscode-foreground": "#333", "--vscode-x": "url(http://a)", "--pkm-accent": "rgb(1, 2, 3)", "color": "red", "--vscode-y": "red;}" } }), { kind: "vscode-light", vars: { "--vscode-foreground": "#333", "--pkm-accent": "rgb(1, 2, 3)" } });
});

test("another recognizer in a running call: the call goes on with it; without one the page is told; a language without a voice too", async () => {
  const w = call("chat", { mute: ["ko"] });
  await w.call.start("free"); w.call.attach(w.page);
  const first = w.hear;
  first({ ev: "start" });
  await w.call.renew();
  assert.deepEqual([w.ears, w.closed, w.types("ear").at(-1).on, w.types("state").at(-1).state], [2, true, true, "listening"]);
  first(final("From the old one")); await settle();
  assert.deepEqual(w.asked, [], "the old one is not heard any more");
  // The recognizer tells the language: a short word is taken for what it is.
  w.hear({ ...final("東京"), lang: "ja" }); await settle(10);
  assert.equal(w.asked.at(-1), "東京");
  w.hear({ ...final("회의가 언제입니까"), lang: "ko" }); await settle(10);
  w.others("Ada", "회의는 오후 세 시입니다.", true); await settle(10);
  assert.deepEqual([w.types("problem").at(-1).reason, w.types("problem").at(-1).lang], ["no-voice", "ko"]);
  await w.call.end();
  const deaf = call("chat", { deaf: true });
  await deaf.call.start("hold"); deaf.call.attach(deaf.page); await deaf.call.renew();
  assert.equal(deaf.types("ear").at(-1).on, false);
  await deaf.call.end();
});

/** PKM Chat as far as the model of a call needs it. */
function chatPlugin(chat, usage = []) {
  const model = (id, contextWindow, pricing, reasoning = null) => ({ id, label: id.toUpperCase(), contextWindow, status: "active", capabilities: { tools: true, reasoning }, pricing });
  const w = { chat, configured: [], created: [], saved: undefined, replies: [], auto: { provider: "p", id: "small" }, models: [model("small", 128_000, { tier: "included" }), model("big", 1_000_000, { tier: "premium", multiplier: 10 }, { efforts: ["low", "high"], default: "high" }), { ...model("embed", 8000, {}), capabilities: { tools: true, embeddings: true } }] };
  w.ctx = { call: async (_c, method, p) => {
    if (method === "models") return { providers: [{ provider: "p", description: { label: "Source" }, models: w.models }, { provider: "off", description: { label: "Off", setup: { state: "sign-in" } }, models: [model("x", 1000, {})] }], auto: w.auto, preferred: w.preferred ?? null };
    if (method === "get") return { chat: w.chat, messages: [] };
    if (method === "performance") return { replies: w.replies };
    if (method === "configure") { const { chatId: _id, ...change } = p; w.configured.push(change); Object.assign(w.chat, change); return {}; }
    if (method === "create") { w.created.push(p); return { chat: w.chat = { id: "new", title: p.title, model: p.model } }; }
    if (method === "usage") return usage.shift();
    return {};
  } };
  w.brain = new Brain(w.ctx, () => w.chat?.id, { get: () => w.saved, set: async s => { w.saved = s; } });
  return w;
}

test("where the text of a call goes: a model on his own computer can be chosen and says so, any other address does not", async () => {
  assert.deepEqual(["http://127.0.0.1:8080/v1", "http://localhost:11434", "http://[::1]:1/v1", "https://api.example.com/v1", "https://127.0.0.1.example.com", "http://192.168.0.7/v1", null].map(onThisComputer), [true, true, true, false, false, false, false]);
  const w = chatPlugin({ id: "c" }), call = w.ctx.call;
  w.ctx.call = async (c, method, p) => { const r = await call(c, method, p); if (method === "models") r.providers.push({ provider: "own", description: { label: "My model", auth: "ok", endpoint: "http://127.0.0.1:8080/v1", setup: { state: "ready" } }, models: [{ id: "tiny", contextWindow: 32_000, status: "unknown", capabilities: { tools: null }, pricing: { tier: "unknown" } }] }); return r; };
  assert.equal((await w.brain.setup()).here, undefined);
  assert.deepEqual((await w.brain.choices()).models.filter(m => m.here).map(m => m.key), [{ provider: "own", id: "tiny" }]);
  await w.brain.choose({ model: { provider: "own", id: "tiny" } });
  const { here, source, label } = await w.brain.setup();
  assert.deepEqual([here, source, label, w.chat.model], [true, "My model", "tiny", { provider: "own", id: "tiny" }]);
});

test("PKM itself has an Auto of its own: the call names that one, in the menu too, and it is not taken for his choice", async () => {
  const w = chatPlugin({ id: "c", model: { provider: "p", id: "big" }, autoModel: { provider: "p", id: "big" } });
  const { model, label, context } = await w.brain.setup(), { models } = await w.brain.choices();
  assert.deepEqual([model, label, context, models[0].key, models[0].label, models[0].inUse, models.filter(m => m.inUse).length], [null, "BIG", 1_000_000, null, "BIG", true, 1]);
});

test("the model behind a call: the Chat's own setting, never more context than the model has, remembered for new Chats", async () => {
  const w = chatPlugin({ id: "c" });
  w.replies = [{ rounds: [{ inputTokens: 1 }, { inputTokens: 32_000 }] }, { rounds: [] }];
  assert.deepEqual(await w.brain.setup(), { model: null, label: "SMALL", source: "Source", context: 128_000, most: 128_000, used: 32_000 });
  const { models, sizes } = await w.brain.choices();
  assert.deepEqual(models.map(m => [m.key?.id ?? null, m.cost?.kind, m.more === true, m.inUse]), [[null, "included", false, true], ["small", "included", false, false], ["big", "times", true, false]]);
  assert.deepEqual(sizes, [32_000, 64_000, 128_000]);
  await w.brain.choose({ model: { provider: "p", id: "big" } });
  assert.deepEqual([w.configured.at(-1), (await w.brain.setup()).effort, (await w.brain.setup()).context], [{ model: { provider: "p", id: "big" } }, "high", 1_000_000]);
  await w.brain.choose({ context: 200_000 });
  assert.deepEqual(w.saved, { model: { provider: "p", id: "big" }, context: 200_000 });
  await assert.rejects(w.brain.choose({ context: 2_000_000 }), /cannot see/);
  await assert.rejects(w.brain.choose({ context: 5 }), /cannot see/);
  await assert.rejects(w.brain.choose({ model: { provider: "off", id: "x" } }), /not there/);
  const callee = await ChatCallee.open(w.ctx, undefined, "Call", () => w.brain.forNew());
  assert.deepEqual([w.created.at(-1).model, w.configured.at(-1), callee.id], [{ provider: "p", id: "big" }, { contextWindow: 200_000 }, "new"]);
  // Back to the small one: what it cannot see is not asked for. All of one model stays all of the next.
  await w.brain.choose({ model: { provider: "p", id: "small" } });
  assert.deepEqual([w.chat.contextWindow, w.saved], [128_000, { model: { provider: "p", id: "small" } }]);
  await w.brain.choose({ model: { provider: "p", id: "big" } });
  assert.equal(w.chat.contextWindow, 1_000_000);
  // Effort: only where Chat offers levels. It belongs to one model; the model's own needs no setting.
  assert.equal((await w.brain.setup()).efforts, undefined, "an older PKM Chat: shown, not chosen");
  await assert.rejects(w.brain.choose({ effort: "low" }), /does not offer/);
  const smart = chatPlugin({ id: "c", model: { provider: "p", id: "big" } }), bigger = smart.models.find(m => m.id === "big");
  bigger.effort = { default: "medium", levels: [{ id: "low" }, { id: "medium" }, { id: "high", moreCredits: true }] };
  assert.deepEqual([(await smart.brain.setup()).effort, (await smart.brain.setup()).efforts], ["medium", [{ id: "low", more: false }, { id: "medium", more: false }, { id: "high", more: true }]]);
  await smart.brain.choose({ effort: "high" });
  assert.deepEqual([smart.configured.at(-1), smart.saved.model, (await smart.brain.setup()).effort], [{ model: { provider: "p", id: "big", effort: "high" } }, { provider: "p", id: "big", effort: "high" }, "high"]);
  assert.deepEqual((await smart.brain.forNew()).model, { provider: "p", id: "big", effort: "high" });
  await smart.brain.choose({ context: 200_000 }); await smart.brain.choose({ model: { provider: "p", id: "big" } });
  assert.equal(smart.chat.model.effort, "high", "the same model again keeps it");
  await smart.brain.choose({ effort: "medium" });
  assert.deepEqual(smart.chat.model, { provider: "p", id: "big" });
  await assert.rejects(smart.brain.choose({ effort: "xhigh" }), /does not offer/);
  await smart.brain.choose({ effort: "high" }); await smart.brain.choose({ model: { provider: "p", id: "small" } });
  assert.deepEqual([smart.chat.model, (await smart.brain.setup()).effort], [{ provider: "p", id: "small" }, undefined]);
  // A model that is gone: the last one of PKM Chat, else Auto.
  w.saved = { model: { provider: "p", id: "gone" } };
  assert.deepEqual(await w.brain.forNew(), { model: null });
  const metered = (input, currency = "USD") => ({ kind: "metered", input, output: 1, currency });
  assert.deepEqual([dearer(metered(3), metered(2)), dearer(metered(3), metered(2, "EUR")), dearer({ kind: "times", n: 1 }, metered(2)), dearer(undefined, metered(2))], [true, false, false, false], "only what can be compared");
});

test("what a call used: the difference to before; credits only when somebody reported them", async () => {
  const own = (inputTokens, outputTokens, credits, more) => ({ own: { inputTokens, outputTokens, cachedInputTokens: 0, credits, ...more }, latest: { creditsReported: false } });
  const w = chatPlugin({ id: "c", title: "C" }, [own(100, 10, 2), own(1100, 30, 2.5), own(1200, 40, 2.5, { estimatedInputTokens: 5 }), { ...own(1100, 30, 2), latest: { creditsReported: true } }]);
  const callee = await ChatCallee.open(w.ctx, "c", "C");
  const { call, chat } = await callee.usage();
  assert.deepEqual([call, chat.input, chat.credits], [{ input: 1000, output: 20, cached: 0, credits: 0.5, about: false }, 1100, 2.5]);
  assert.equal((await callee.usage()).call.about, true);
  assert.equal((await callee.usage()).call.credits, 0, "a reported zero is a number");
  const silent = chatPlugin({ id: "c", title: "C" }, [own(0, 0, 0), own(10, 5, 0)]);
  assert.equal((await (await ChatCallee.open(silent.ctx, "c", "C")).usage()).call.credits, null, "nothing is invented");
});
