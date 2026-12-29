// A conversation without sound: when a sentence is over, what is said and what is only shown, talking over PKM, and what
// never happens by voice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Call, Conversation, delays, echo, Listener, lookOf, NoVoice, pauseFor, tidy, TurnTaker, WINDOW } from "../dist/index.js";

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
  assert.deepEqual(["検索する と、おそらく", "你好 。 这个 plugin 很好", "두 개 이상"].map(tidy), ["検索すると、おそらく", "你好。这个 plugin 很好", "두 개 이상"]);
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

/** A call with a pretend ear and voice; the page is a list. */
function call(kind, options = {}) {
  const w = { sent: [], asked: [], pushed: 0, ear: {} };
  const callee = { kind, name: "X", link: null, async *ask(t) { w.asked.push(t); if (kind === "chat") { yield text("Fine. "); yield end(); } }, heard: on => { w.others = on; }, usage: async () => ({ input: 7, output: 3 }), close() {} };
  w.call = new Call(callee, { ear: () => options.deaf ? null : ({ start: async () => {}, listen: on => { w.hear = on; w.ears = (w.ears ?? 0) + 1; return { push: () => w.pushed++, mode() {}, hold() {}, speaking: s => { w.loud = s; }, drop() {}, close() { w.closed = true; } }; } }), voice: { speak: async (t, lang, _g, on) => { (w.langs ??= []).push(lang); if (options.mute?.includes(lang)) throw new NoVoice(lang); on(Buffer.alloc(4), 16_000); }, hush() {}, ready: async () => true } }, options);
  w.page = { send: (m, bytes) => w.sent.push(bytes ? { ...m, bytes: bytes.length } : m) };
  w.types = t => w.sent.filter(m => m.t === t);
  return w;
}
const final = t => ({ ev: "final", text: t, audioMs: 900, pauseMs: 600, asrMs: 100 });

test("a call: every part of the delay is measured, the page gets sound and text, the end tells length and tokens", async () => {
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
  assert.deepEqual([w.closed, w.types("ended")[0].usage], [true, { input: 7, output: 3 }]);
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
