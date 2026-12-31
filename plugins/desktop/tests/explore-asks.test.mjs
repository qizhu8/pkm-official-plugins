// Something is in the way that only he can clear: PKM first helps itself, then asks in one line and waits, without a credit. It never just ends.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { learn, text } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const plan = (name, type) => ({ name, area: "Text", expect: "It stands there.", steps: [{ type }], check: { text: type } });
const WRITE = () => text([plan("Write", "Good morning"), plan("Write again", "Good evening")]);
/** The question that is open, in the task itself and in the bar. */
const asked = async (env, not) => { for (const end = Date.now() + 15_000; Date.now() < end; await new Promise(r => setTimeout(r, 40))) { const a = (await env.task(env.taskId)).trail?.asks; if (a && a.id !== not) return a; } throw new Error("nothing was asked"); };
const says = (env, ask, button) => env.call("trail.answer", { taskId: env.taskId, ask: ask.id, button });
const told = async (env, more) => /.{0,100}(mine\.txt|my own words).{0,60}/.exec(more + JSON.stringify(env.s) + (await env.call("learn.copy")).text)?.[0];
const tabs = async env => (await env.helper().request("sim.state")).tabs;

describe("it asks and waits", { concurrency: 4 }, () => {
test("his text is open and there is no way to an empty one: it asks and waits, sees by itself that he opened one, and goes on", { skip, timeout: 60_000 }, async t => {
  let heard = 0, ask;
  const env = await learn(t, "Notepad", [m => { heard++; return WRITE()(m); }], { scene: { note: true, single: true }, during: async e => {
    ask = await asked(e);
    await new Promise(r => setTimeout(r, 1500));
    assert.deepEqual([heard, (await tabs(e))[0]], [0, ["mine.txt", "my own words"]], "nothing asked of the model, nothing done to his text");
    assert.match(JSON.stringify((await e.helper().request("sim.state")).overlay.panel), /I opened one.*Use this one.*Stop.*Notepad shows your text. I need an empty one./, "in the bar at the program");
    await e.helper().request("sim.scene", { show: "his-note", tabs: [["Untitled", ""]] });
  } });
  assert.deepEqual([ask.text, ask.buttons.map(b => b.label)], ["Notepad shows your text. I need an empty one.", ["I opened one", "Use this one", "Stop"]]);
  assert.deepEqual([env.s.state, env.of.Write, env.of["Write again"]], ["done", "proven", "proven"], env.s.why);
});

test("“I opened one”, but it is not empty: it says so and asks again; “Use this one”: it works there, tells nobody his words, and puts them back", { skip, timeout: 60_000 }, async t => {
  let heard = "";
  const again = [];
  const env = await learn(t, "Notepad", [m => { heard = JSON.stringify(m); return text([plan("Write", "Good morning"), { name: "Clear all", area: "Text", expect: "Nothing is left.", steps: [{ key: "Ctrl+A" }, { key: "Delete" }], check: { gone: true } }, plan("Write again", "Good evening")])(m); }], { scene: { note: true, single: true }, during: async e => {
    const a = await asked(e);
    await says(e, a, "opened");
    const b = await asked(e, a.id);
    again.push(b.text);
    await says(e, b, "use");
  } });
  assert.deepEqual(again, ["That one is not empty yet. Notepad shows your text. I need an empty one."]);
  assert.deepEqual([env.s.state, env.of.Write, env.of["Write again"], env.s.changed], ["done", "proven", "proven", undefined], JSON.stringify([env.s.why, env.s.items]));
  assert.deepEqual((await tabs(env))[0], ["mine.txt", "my own words"], "as it was");
  assert.equal(await told(env, heard), undefined);
});

test("the keys make no new tab: the button beside the last one does", { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Notepad", [WRITE()], { scene: { note: true, alone: true, restores: true, nokeys: true } });
  assert.deepEqual([env.s.state, env.of.Write], ["done", "proven"], env.s.why);
  assert.deepEqual(await tabs(env), [["mine.txt", "my own words"]], "his is there, and nothing of PKM's");
  assert.equal(await told(env, ""), undefined);
});

test("its window is closed in the middle: it asks, opens it again and goes on where it was", { skip, timeout: 60_000 }, async t => {
  let ask;
  const env = await learn(t, "Notepad", [WRITE()], { scene: { note: true, alone: true }, during: async e => {
    for (let s; !(s?.items.find(i => i.state === "proven")); await new Promise(r => setTimeout(r, 20))) s = (await e.call("learn.get")).session;
    await e.helper().request("sim.scene", { show: "he-closes", app: "Notepad.exe" });
    ask = await asked(e);
    await says(e, ask, "reopen");
  } });
  assert.deepEqual([ask.text, ask.buttons.map(b => b.label)], ["Notepad was closed.", ["Open it again", "Stop"]]);
  assert.deepEqual([env.s.state, env.of.Write, env.of["Write again"]], ["done", "proven", "proven"], env.s.why);
});

for (const [how, o, answer, why] of [["he says Stop", {}, "stop", "stopped by you"], ["he does not come", { more: { timing: { waitMs: 1200 } } }, "", "paused: nobody answered"]]) test(`${how}: only then it ends, and nothing was done to his text`, { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Notepad", [() => assert.fail("no question to the model")], { ...o, scene: { note: true, single: true }, during: async e => { const a = await asked(e); if (answer) await says(e, a, answer); } });
  assert.deepEqual([env.s.state, env.s.why, env.s.calls, (await tabs(env))[0]], ["stopped", why, 0, ["mine.txt", "my own words"]]);
});
});
