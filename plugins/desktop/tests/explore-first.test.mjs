// Before the first key or click that changes something, the program itself (never the model) has proven that its page is empty, or he said so. Not known is not empty.
import assert from "node:assert/strict";
import { test } from "node:test";
import { learn, text } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

/** All that was sent to the program, each with what was known when it was sent. */
const watched = sent => l => { const ask = l.request.bind(l); return Object.assign(l, { request: (op, p, ms) => { if (op === "texts") sent.push("PROOF"); if (op === "act") for (const a of p.actions) sent.push(a.type === "keypress" ? a.keys.join("+") : a.type); return ask(op, p, ms); } }); };
const free = ["open", "move", "wait"], TAB = ["CTRL+N", "CTRL+SHIFT+N"];
const answered = async (e, button) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(r => setTimeout(r, 30))) { const a = (await e.task(e.taskId)).trail?.asks; if (a) { if (button) await e.call("trail.answer", { taskId: e.taskId, ask: a.id, button }); return a; } } throw new Error("nothing was asked"); };
const log = async e => JSON.parse(/\{"id":[\s\S]*\}\s*$/.exec((await e.call("learn.copy")).text)[0]).log;

const EMPTY = [["Paint", { real: true }], ["Calculator", { calc: true }], ["Calculator", { calc: true, sci: true }], ["Notepad", { note: true, alone: true }], ["Notepad", { note: true }], ["Deep", { deep: true }]];
for (const [app, scene] of EMPTY) test(`${app} ${JSON.stringify(scene)}: proven to be empty before anything is done, and no question`, { skip, timeout: 60_000 }, async t => {
  const sent = [];
  const env = await learn(t, app, [text([])], { limit: 1, quick: true, scene, more: { wrap: watched(sent) } });
  const l = await log(env), proof = l.findIndex(x => x.what === "empty");
  assert.ok(proof >= 0 && !l.some(x => x.what === "asks him"), JSON.stringify(l.slice(0, 8)));
  assert.ok(l.findIndex(x => x.what === "looked") > proof && l.findIndex(x => x.what === "model") > proof, "proven before the look and before any model");
  assert.deepEqual(sent.slice(0, sent.indexOf("PROOF")).filter(s => !free.includes(s) && !TAB.includes(s)), []);
});

const FULL = [["his drawing", "Paint", { real: true, inked: true }, /something in Paint already/], ["his long text behind two hundred blanks", "Notepad", { note: true, single: true, words: `${" ".repeat(230)}my own words` }, /shows your text/],
  ["a text that does not say what is in it", "Notepad", { note: true, alone: true, mute: true }, /can't tell/], ["an area that says nothing of itself", "Calculator", { calc: true, blank: true }, /can't tell/]];
for (const [what, app, scene, question] of FULL) test(`${what}: nothing is pressed or typed, he is asked`, { skip, timeout: 60_000 }, async t => {
  const sent = [];
  let ask;
  const env = await learn(t, app, [() => assert.fail("no model yet")], { scene, more: { wrap: watched(sent) }, during: async e => { ask = await answered(e, "stop"); } });
  assert.match(ask.text, question);
  assert.deepEqual([env.s.state, env.s.calls, sent.filter(s => s !== "PROOF" && !free.includes(s) && !TAB.includes(s))], ["stopped", 0, []]);
});

test("“Use this one” with a long text: what PKM typed far behind its beginning is taken back, too; how it looks counts", { skip, timeout: 60_000 }, async t => {
  const words = "my own words, line after line. ".repeat(40);
  let heard = "";
  const env = await learn(t, "Notepad", [m => { heard = JSON.stringify(m); return text([{ name: "Write", area: "Text", expect: "It stands there.", steps: [{ type: "Good morning" }], check: { text: "Good morning" } }])(m); }], { scene: { note: true, single: true, words }, during: e => answered(e, "use") });
  assert.deepEqual([env.s.state, env.of.Write, env.s.changed], ["done", "proven", undefined], JSON.stringify(env.s.items));
  assert.equal((await env.helper().request("sim.state")).tabs[0][1], words);
  assert.doesNotMatch(heard + JSON.stringify(env.s) + (await env.call("learn.copy")).text, /my own words|line after line/);
});

const HELLO = [{ name: "Write", area: "Text", expect: "It stands there.", steps: [{ type: "Good" }], check: { text: "Good" } }], ZS = a => a.type === "keypress" && a.keys.join("+") === "CTRL+Z", mine = async env => (await env.helper().request("sim.state")).tabs[0][1];
/** `undo`: what one Ctrl+Z does in this program; `typed`: right after PKM typed. */
const inHis = async (t, { undo, typed } = {}) => {
  let n = 0;
  const wrap = l => { const ask = l.request.bind(l); return Object.assign(l, { request: async (op, p, ms) => {
    if (op !== "act") return ask(op, p, ms);
    if (p.actions.some(ZS)) { n++; if (undo) return undo(ask, p, ms); }
    const r = await ask(op, p, ms);
    if (typed && p.actions.some(a => a.type === "type" && a.text === "Good")) setTimeout(async () => { /* His keys go through the same door here, which is shut while PKM presses something. */ for (let i = 0; i < 200; i++) try { return void await typed(ask); } catch (e) { if (!/busy/.test(e.message)) throw e; await new Promise(r => setTimeout(r, 5)); } }, 60);
    return r;
  } }); };
  const asked = [], env = await learn(t, "Notepad", [text(HELLO)], { scene: { note: true, single: true, words: "my own words" }, quick: true, more: { wrap }, during: async e => { await answered(e, "use"); if (typed) asked.push(await answered(e, "stop")); } });
  const copy = () => env.call("learn.his", { id: env.s.id }).then(r => r.text, e => e.message);
  return { env, n: () => n, copy, asked };
};
test("in a text he handed over: no sample over his words, and taking back stops when it is his again", { skip, timeout: 60_000 }, async t => {
  const { env, copy } = await inHis(t);
  assert.deepEqual([env.of.Write, env.s.changed, await mine(env)], ["proven", undefined, "my own words"]);
  assert.match(await copy(), /gone/, "nothing is kept when nothing is wrong");
});
test("a program that takes back two changes with one Ctrl+Z: it stops at once", { skip, timeout: 60_000 }, async t => {
  const { env, n } = await inHis(t, { undo: async (ask, p, ms) => { await ask("act", p, ms); return ask("act", p, ms); } });
  assert.deepEqual([env.s.changed, await mine(env)], [undefined, "my own words"]);
  assert.ok(n() <= 4, `${n()} for four letters`);
});
test("a program that takes back nothing: never more Ctrl+Z than changes, then he is told and has his copy", { skip, timeout: 60_000 }, async t => {
  const { env, n, copy } = await inHis(t, { undo: async (ask, p, ms) => ask("act", { ...p, actions: [{ type: "wait", ms: 1 }] }, ms) });
  assert.deepEqual([env.s.changed, await copy()], [true, "my own words"]);
  assert.ok(n() > 0 && n() <= 6, `${n()} Ctrl+Z`);
  assert.doesNotMatch(JSON.stringify(env.s) + (await env.call("learn.copy")).text, /my own words/);
});
test("he types in it himself meanwhile: his new words are not taken back, and he is told", { skip, timeout: 60_000 }, async t => {
  const { env, n, copy, asked } = await inHis(t, { typed: ask => ask("act", { actions: [{ type: "type", text: " and mine" }], speed: "fast" }, 9000) });
  assert.match(asked[0]?.text ?? "", /shows your text/);
  assert.match(await mine(env), /and mine/);
  assert.deepEqual([n(), env.s.changed, await copy()], [0, true, "my own words"]);
});
