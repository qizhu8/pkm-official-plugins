// The call with PKM's manager, without sound: phrases are one message, what would be sent is read back and goes only after his
// own clear yes, results come in between, and a failure is said at once. PKM Chat's side is scripted here (its own rules are
// tested there); tests/manager.e2e.test.mjs has the real one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Call, goesAfter, lastSentence, leastSure, ManagerCallee, saysDone } from "../dist/index.js";

const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, f, ms = 3000) => { for (const end = Date.now() + ms; ;) { const v = f(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what}`); await wait(3); } };
const YES = /^(?:yes|好的)\W*$/i;
/** PKM Chat with a manager: `answers` are its replies, [tools, text, what it asks]. */
async function call(answers, options = {}) {
  const w = { sent: [], messages: [], answered: [], read: 0, ask: null, verdict: null };
  let feed = null, n = 0;
  const line = r => feed?.(new TextEncoder().encode(`${JSON.stringify(r)}\n`));
  const chat = {
    "config.get": () => ({ spoken: true, spokenAsks: true, ...(options.joins ? { spokenJoins: true } : {}) }), "manager.open": () => ({ chatId: "m" }), get: () => ({ chat: { id: "m", title: "Manager", url: "pkm://chats/x/m" }, messages: w.page ?? [] }), usage: () => ({ own: {} }), live: () => ({}),
    state: () => ({ session: { running: w.running ?? null } }), cancel: () => ({}),
    send: p => {
      w.messages.push(p.text);
      const [tools, text, ask] = answers.shift() ?? [[], "Fine."], replyId = `r${++n}`;
      w.running = { replyId };
      setImmediate(() => {
        if (tools.length) line({ type: "round", replyId, seq: 0, toolCalls: tools });
        w.readAt = Infinity;
        w.ask = ask ? { hash: `h${n}`, say: ask, zh: false, items: [{ to: "Upload", words: "skip row 12" }] } : null;
        line({ type: "delta", replyId, seq: 1, text: ask ? `${text}\n\n${ask}` : text }); line({ type: "round", replyId, toolCalls: [] });
        w.running = null; line({ type: "end", replyId, outcome: "succeeded" });
      });
      return { queued: false };
    },
    "manager.asking": () => ({ ask: w.ask }), "manager.read": p => { w.read++; w.readAt = Date.now(); return { listening: p.hash === w.ask?.hash }; },
    "manager.answer": p => { w.answered.push(p); if (w.verdict) return w.verdict(p); if (p.text && YES.test(p.text) && !(p.startedAt > w.readAt)) return { sent: false, ignored: true }; return p.click === "send" || p.sure && YES.test(p.text ?? "") ? { sent: true, say: "Sent to “Upload”." } : { sent: false, say: "Nothing was sent.", ...(p.text && !YES.test(p.text) && p.text !== "no" ? { passOn: true } : {}) }; },
  };
  const ctx = { call: async (c, method, params) => { (w.calls ??= []).push([c, method, params]); return chat[method](params); }, callStream: () => { const out = []; let wake = () => {}; feed = b => { out.push(b); wake(); }; return { result: Promise.resolve(), async *[Symbol.asyncIterator]() { for (;;) { while (out.length) yield out.shift(); await new Promise(r => { wake = r; }); } } }; } };
  w.callee = await ManagerCallee.open(ctx, "Manager");
  w.call = new Call(w.callee, { ear: () => ({ start: async () => {}, listen: on => { w.hear = on; return { push() {}, mode() {}, hold() {}, speaking() {}, drop() {}, close() {} }; } }), voice: { speak: async (_t, _l, _g, on) => on(Buffer.alloc(4), 16_000), hush() {}, ready: async () => true } }, { joinMs: 60, answerMs: 20, answerWithinMs: 300, ...options });
  w.page_ = { send: (m, bytes) => { if (!bytes) w.sent.push(m); if (m.t === "said" && !w.deaf) setImmediate(() => w.call.played(m.id)); } };
  await w.call.start("free"); w.call.attach(w.page_);
  w.said = () => w.sent.filter(m => m.t === "say").map(m => m.text);
  w.last = t => w.sent.filter(m => m.t === t).at(-1);
  w.says = (text, extra = {}) => { w.hear({ ev: "start" }); w.hear({ ev: "final", text, audioMs: 900, pauseMs: 0, asrMs: 1, sure: 1, ...extra }); };
  return w;
}
const held = [["tell_chat"], "One moment.", "To “Upload”: “skip row 12”. Send it?"];

test("what he says in one go is one message; a countdown shows; \"that is all\" or a click ends it at once", async () => {
  const w = await call([], { joinMs: 400 });
  w.says("Tell the upload to skip row 12"); await wait(20); w.says("and good morning.");
  assert.deepEqual([w.messages, w.last("pending").text, w.last("pending").ms], [[], "Tell the upload to skip row 12 and good morning.", 400]);
  await until("the message", () => w.messages.length);
  w.says("What is running"); w.says("That's all.");
  await until("at once", () => w.messages.length === 2, 200);
  w.says("And tomorrow?"); w.call.done();
  await until("by a click", () => w.messages.length === 3, 200);
  w.says("Not this"); w.call.takeBack(); await wait(450);
  assert.deepEqual(w.messages, ["Tell the upload to skip row 12 and good morning.", "What is running", "And tomorrow?"]);
  assert.deepEqual(["告诉上传跳过第12行，就这些。", "说完了", "that is all my money", "I think that's it."].map(saysDone), ["告诉上传跳过第12行", "", null, "I think"]);
  await w.call.end();
});

test("a PKM Chat that puts halves together: a plain sentence goes at once, only an unfinished one waits; no sound goes to PKM Chat", async () => {
  const w = await call([], { joinMs: 1000, joins: true }), at = async (text, n) => { const from = Date.now(); w.says(text); await until(text, () => w.messages.length === n, 2500); return Date.now() - from; };
  w.call.sound(new Uint8Array(3200));
  assert.ok(await at("Tell the upload to skip row twelve.", 1) < 200);
  assert.ok(await at("让上传的那个智能体先检查一下日志", 2) < 200, "without a full stop too");
  assert.ok(await at("What is running?", 3) < 200);
  assert.ok(await at("Tell the upload to skip row twelve and", 4) > 900);
  assert.ok(await at("Well.", 5) > 900);
  assert.deepEqual(["Well.", "And the", "Ist das alles?"].map(t => goesAfter(t, 3000)), [1800, 3000, 0]);
  assert.ok(w.calls.length > 5 && w.calls.every(([c, , p]) => c === "pkm.chat" && !/"type":"Buffer"|"0":\d/.test(JSON.stringify(p))), "only text, only to PKM Chat");
  await w.call.end();
});

test("the page is loaded again in the middle of an answer: what nobody heard counts as said, and the call goes on", async () => {
  const gone = await call([[[], "At four. In room seven."]]);
  gone.call.typed("When?"); gone.call.detach(gone.page_);
  await until("the answer", () => gone.call.talk?.lines.length === 2 || gone.messages.length); await wait(40);
  assert.equal(gone.call.now, "listening");
  await gone.call.end();
  // The new page is there before the old connection is known to be closed.
  const moved = await call([[[], "At four. In room seven."]]), old = [];
  moved.deaf = true; moved.call.typed("When?"); await until("speaking", () => moved.last("said"));
  assert.equal(moved.call.now, "speaking");
  moved.call.attach({ send: m => old.push(m.t) }); await wait(20);
  assert.equal(moved.call.now, "listening");
  assert.ok(old.includes("call"));
  await moved.call.end();
});

test("read back whole and as a sentence of its own; his answer counts from its end; a clear yes sends it", async () => {
  const w = await call([held]);
  w.says("Tell the upload to skip row 12"); await until("the question", () => w.read);
  assert.deepEqual(w.said(), ["One moment.", "To “Upload”: “skip row 12”.", "Send it?"]);
  assert.deepEqual([w.last("ask").ask.items[0].words, w.last("ask").ask.forMs], ["skip row 12", 300]);
  await wait(3); w.says("Yes.", { sure: 0.9 });
  await until("sent", () => w.said().at(-1) === "Sent to “Upload”.");
  assert.ok(w.answered[0].quietMs >= 0 && w.answered[0].quietMs < 200, "PKM Chat hears how long PKM had been silent");
  assert.deepEqual([w.answered.length, w.answered[0].sure, w.answered[0].hash, w.messages.length, w.last("ask").ask], [1, true, "h1", 1, null]);
  await w.call.end();
});

test("not a yes: \"yes, but …\" in two breaths, an unsure one, silence, a yes before the question ended", async () => {
  const w = await call([held, [[], "Row 13 then."], held, held, held]);
  w.says("one"); await until("asked", () => w.read === 1); await wait(3);
  w.says("Yes"); await wait(5); w.says("but tell it row 13");
  await until("passed on", () => w.messages.length === 2);
  assert.deepEqual([w.answered.map(a => a.text), w.messages[1]], [["Yes but tell it row 13"], "Yes but tell it row 13"]);
  w.says("two"); await until("asked", () => w.read === 2); await wait(3);
  w.says("Yes.", { sure: 0.2 }); await until("refused", () => w.answered.length === 2);
  assert.equal(w.answered[1].sure, false);
  w.says("three"); await until("asked", () => w.read === 3);
  await until("silence", () => w.answered.length === 3);
  assert.equal(w.answered[2].silence, true);
  // Too early: PKM still reads. The rest is read, and his yes has to come again.
  w.deaf = true; w.says("four"); await until("reading", () => w.last("ask")?.ask);
  w.says("Yes."); await until("not counted", () => w.answered.length === 4); await wait(10);
  w.deaf = false; const n = w.said().length; for (const m of w.sent.filter(m => m.t === "say")) w.call.played(m.id);
  await until("the question again", () => w.read === 4);
  assert.ok(n >= 1 && w.last("ask").ask, "it still waits");
  await wait(3); w.says("Yes."); await until("sent", () => w.said().at(-1) === "Sent to “Upload”.");
  assert.equal(lastSentence("发给“上传”：“跳过第12行”。要发送吗？"), "要发送吗？");
  await w.call.end();
});

test("the page's Send and Do not send do the same; writing something closes the question", async () => {
  const w = await call([held, held, [[], "Hello."]]);
  w.says("one"); await until("asked", () => w.read === 1); w.call.decide(true);
  await until("sent", () => w.said().at(-1) === "Sent to “Upload”.");
  assert.equal(w.answered[0].click, "send");
  w.says("two"); await until("asked", () => w.read === 2); w.call.typed("hello");
  await until("written", () => w.messages.length === 3);
  assert.deepEqual([w.answered.length, w.last("ask").ask], [1, null]);
  await w.call.end();
});

test("results and failures come between two sentences, never into a question or his words; it is not known: he is told, nothing is tried again", async () => {
  const w = await call([held]);
  w.page = [{ id: "i", role: "user", taskReport: true, content: "[Background" }, { id: "rep", role: "assistant", inputId: "i", content: "The knife costs $24." }, { id: "own", role: "assistant", inputId: "j", content: "Mine." }];
  w.says("one"); await until("asked", () => w.read === 1);
  ManagerCallee.event({ topic: "pkm.chat.reply.end", payload: { chatId: "m", replyId: "rep" } });
  ManagerCallee.event({ topic: "pkm.chat.reply.end", payload: { chatId: "m", replyId: "own" } });
  ManagerCallee.event({ topic: "chat.manager.say", payload: { say: "“Kite” is done: Published.", report: true } });
  ManagerCallee.event({ topic: "chat.manager.say", payload: { say: "Not sent to “Dev”: it is archived." } });
  await wait(30);
  assert.ok(!w.said().includes("The knife costs $24."), "not while a question is open");
  w.verdict = () => { throw new Error("the connection broke"); };
  await wait(3); w.says("Yes.");
  await until("all", () => w.said().includes("The knife costs $24.") && w.said().includes("“Kite” is done: Published."));
  assert.deepEqual([w.last("problem").reason, w.answered.length, w.said().slice(-3).sort()], ["not-known", 1, ["Not sent to “Dev”: it is archived.", "The knife costs $24.", "“Kite” is done: Published."]]);
  assert.equal(w.said().at(-3), "Not sent to “Dev”: it is archived.", "what failed comes first");
  assert.ok(!w.said().includes("Mine.") && w.said().some(t => /do not know whether that was sent/.test(t)));
  await w.call.end();
});

test("how sure: the least certain word counts, not the full stop; a model that does not tell reads twice", async () => {
  const r = { text: "是的。", tokens: [" 是", " 的", " 。"], ys_log_probs: [Math.log(0.9), Math.log(0.7), Math.log(0.01)] };
  assert.equal(await leastSure(r, 1, async () => assert.fail("sure enough")), 0.7);
  assert.equal(await leastSure({ text: "Yes." }, 1, async () => ({ text: "yes" })), 1);
  assert.equal(await leastSure({ text: "Yes." }, 1, async () => ({ text: "Yeah, so" })), 0);
  const doubtful = { text: "Yes.", tokens: ["Yes"], ys_log_probs: [Math.log(0.4)] };
  assert.equal(await leastSure(doubtful, 1, async () => ({ ...doubtful, ys_log_probs: [Math.log(0.8)] })), 0.8, "read twice, the same both times");
  assert.equal(await leastSure(doubtful, 1, async () => ({ text: "Yet.", tokens: ["Yet"], ys_log_probs: [0] })), 0.4);
  assert.equal(await leastSure({ text: "A long story" }, 9, async () => assert.fail("not twice")), undefined);
});
