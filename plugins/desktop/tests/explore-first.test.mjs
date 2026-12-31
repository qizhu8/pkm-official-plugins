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
