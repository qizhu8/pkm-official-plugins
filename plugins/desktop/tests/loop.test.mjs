// A task from the User manual on the fake desktop: the real helper, a scripted model, a manual made by "Learn a program". What was done is judged from the
// program itself (its paper, its text), never from what the task says.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { clauses, forgotten, promised } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, say = functions => ({ text: JSON.stringify({ about: "A program to draw.", functions }) });
const key = (messages, name) => { const l = messages.map(m => typeof m.content === "string" ? m.content : "").join("\n").split("\n").find(x => /^k\d+ /.test(x) && x.includes(` "${name}"`)); assert.ok(l, `${name} is in the list`); return l.split(" ")[0]; };
const drag = (a, b) => ({ drag: [a, b] }), WAY = drag([.2, .3], [.5, .6]), RED = [237, 28, 36];
const MANUAL = m => { const k = n => key(m, n); return say([
  { name: "Draw a free line", zh: "画线", area: "Draw", role: "draw", expect: "Draws where the pointer goes.", steps: [{ press: k("Pencil") }, WAY], check: { ink: "line" } },
  { name: "Draw in red", area: "Colour", role: "colour", expect: "Draws in red.", before: [{ press: k("Black") }], steps: [{ press: k("Pencil") }, { press: k("Red") }, WAY], check: { ink: "line", colour: "red" } }]); };
const red = (k, name, a, b) => ({ name, use: ["colour/draw-in-red"], area: "Colour", steps: [{ press: k("Pencil") }, { press: k("Red") }, drag(a, b)], check: { ink: "line", colour: "red" } });
const TWO = m => { const k = n => key(m, n); return say([red(k, "Draw the upper line", [.1, .2], [.7, .2]), red(k, "Draw the lower line", [.1, .7], [.7, .7])]); };

async function learned(t, script, { credits = 20, lang, usage, stubs, scene = {}, first: plans = MANUAL, goal = "two red lines", change, during } = {}) {
  let first = true;
  // The learning run asks as long as there are controls nobody used; here it learns only these.
  const more = m => /pressed or set in at least one of them|take ANOTHER way/.test(m.map(x => x.content).join("")), rest = [m => first ? (first = false, plans(m)) : assert.fail(), ...script]; let at = 0;
  const env = await setup(t, Array.from({ length: 80 }, () => m => more(m) ? say([]) : (rest[at++] ?? (() => assert.fail("no other question")))(m)), { usage, lang, ...(stubs ? { stubs } : {}) }), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  await call("learn.start", { app: "Paint", limit: 1 });
  await env.helper().request("sim.scene", { show: "basics", ...scene });
  await env.click("grant", "allow");
  for (let s; !["done", "failed", "stopped"].includes(s); await new Promise(r => setTimeout(r, 30))) s = (await call("learn.get")).session.state;
  const again = async (what = goal, how = change, act = during) => {
    const { taskId } = await call("loop.start", { app: "Paint", goal: what, credits });
    await env.helper().request("sim.scene", { show: "basics", ...scene });
    if (how) await env.helper().request("sim.scene", { show: "paint-changes", ...how });
    await env.click("grant", "allow");
    const acted = act?.({ ...env, call, taskId });
    const r = await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 60_000);
    await acted;
    const ink = async at => (await env.helper().request("sim.paper", { at })).map(c => c.join());
    if (process.env.LOG) console.error(JSON.stringify(JSON.parse((await call("loop.copy")).text).filter(x => x.what !== "model"), null, 0).replaceAll('},{"t"', '},\n{"t"'));
    return { r, ink, steps: r.trail.steps, manual: r.trail.manual };
  };
  return { ...env, call, again, ...(await again()) };
}
const BOTH = [[.2, .2], [.4, .2], [.6, .2], [.2, .7], [.4, .7], [.6, .7]], isRed = c => c === RED.join();

// Each has a desktop of its own: side by side.
describe("a task from the User manual", { concurrency: 14 }, () => {
test("each part follows the manual and is checked; the same words again need no model", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [TWO, () => assert.fail("no other question")]);
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  assert.deepEqual(e.steps.map(s => [s.words, s.state, s.how, s.name, s.ref.function]), [["Draw the upper line", "done", "manual", "Paint › Draw in red", "colour/draw-in-red"], ["Draw the lower line", "done", "manual", "Paint › Draw in red", "colour/draw-in-red"]]);
  assert.match(e.r.how, /^2 steps: 2 from the manual · 0:\d\d/);
  const calls = e.model.state.calls, two = await e.again();
  assert.deepEqual([two.r.state, e.model.state.calls, (await two.ink(BOTH)).every(isRed)], ["done", calls, true]);
});

test("a button with another name: only that is looked at again, every function that uses it is corrected, and he sees what changed", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [TWO, m => say([red(n => key(m, n === "Pencil" ? "Pen" : n), "Draw the upper line", [.1, .2], [.7, .2])]), () => assert.fail("asked once")], { change: { was: "Pencil", is: "Pen" } });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  assert.deepEqual(e.manual.filter(c => c.what === "changed").map(c => [c.function.id, c.differences.map(d => [d.was, d.now])]), [
    ["draw/draw-a-free-line", [["Press **Pencil** (button)", "Press **Pen** (button)"]]], ["colour/draw-in-red", [["Press **Pencil** (button)", "Press **Pen** (button)"]]]]);
  assert.deepEqual([e.steps[0].turns.length > 0, e.steps[1].turns, e.steps[1].how], [true, [], "manual"], "the second part knows it");
  const fn = (await e.call("learn.get")).manuals[0].functions.find(f => f.id === "colour/draw-in-red");
  assert.deepEqual([fn.state, fn.steps.includes("Press **Pen** (button)")], ["proven", true]);
});

test("a tip in between is closed and costs no try and no model", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [TWO, () => assert.fail("no other question")], { change: { tip: 3 } });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  assert.match(e.steps.flatMap(s => s.turns).join(), /closed what came in between: Tip of the day/);
});

test("a wrong line in the manual: once more, another way, corrected; what was wrong is taken back and the part before it stays", { skip, timeout: 90_000 }, async t => {
  // The eraser leaves no ink. (A wrong colour would be put right without a try.)
  const wrong = m => { const k = n => key(m, n), p = red(k, "Draw the lower line", [.1, .7], [.7, .7]); p.steps[0] = { press: k("Eraser") }; return say([red(k, "Draw the upper line", [.1, .2], [.7, .2]), p]); };
  const e = await learned(t, [wrong, m => { assert.match(JSON.stringify(m), /0 of 13 places/); return say([red(n => key(m, n), "Draw the lower line", [.1, .7], [.7, .7])]); }]);
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  assert.deepEqual([e.steps[1].turns, e.steps[1].how], [["it did not come out, once more", "another way"], "manual"]);
});

test("never without end: two more tries, then one line to him; left out is said and is no success", { skip, timeout: 90_000 }, async t => {
  const bad = m => { const k = n => key(m, n); return say([{ ...red(k, "Draw the upper line", [.1, .2], [.7, .2]), steps: [{ press: k("Eraser") }, { press: k("Red") }, drag([.1, .2], [.7, .2])] }]); };
  const e = await learned(t, [bad, bad, () => assert.fail("no third way")], { goal: "one red line", during: async ({ call, taskId, task }) => {
    let asks; while (!(asks = (await task(taskId)).trail?.asks)) await new Promise(r => setTimeout(r, 30));
    assert.match(asks.text, /I can't get this done: Draw the upper line/);
    assert.equal((await call("trail.answer", { taskId, ask: asks.id, button: "skip" })).answered, true);
  } });
  assert.deepEqual([e.r.state, e.steps[0].state], ["failed", "failed"]);
  assert.match(e.r.result.summary, /0 of 1 parts are done. Left out: Draw the upper line/);
  assert.deepEqual((await e.ink(BOTH)).filter(c => c !== "255,255,255"), [], "nothing wrong stays on the paper");
});

test("the credits end it before they are passed, in the middle of a part, too", { skip, timeout: 90_000 }, async t => {
  const bad = m => { const k = n => key(m, n); return say([{ ...red(k, "Draw the upper line", [.1, .2], [.7, .2]), steps: [{ press: k("Eraser") }, { press: k("Red") }, drag([.1, .2], [.7, .2])] }]); };
  const e = await learned(t, [bad, () => assert.fail("no money for a second call")], { credits: 5, usage: () => ({ inputTokens: 1, outputTokens: 1, copilotNanoAiu: 3e9 }), during: async ({ call, taskId, task }) => {
    let asks; while (!(asks = (await task(taskId)).trail?.asks)) await new Promise(r => setTimeout(r, 30));
    await call("trail.answer", { taskId, ask: asks.id, button: "stop" });
  } });
  assert.deepEqual([e.r.state, e.r.usage.copilotNanoAiu], ["failed", 3e9]);
});

test("his hand in the middle: it waits, takes back the half part and goes on; Stop ends it", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [TWO, () => assert.fail("no other question")], { during: async ({ helper, until, taskId }) => {
    await until(taskId, x => x.trail?.steps[1]?.state === "now", 20_000);
    await helper().request("sim.physical", { kind: "mouse" });
  } });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  const stopped = await e.again("two red lines", undefined, async ({ call, until, taskId }) => { await until(taskId, x => x.trail?.steps[0]?.state === "now", 20_000); await call("tasks.stop", { taskId }); });
  assert.equal(stopped.r.state, "stopped");
});

const ACTION = (at, more = {}) => ({ name: more.name ?? "Draw the upper line", do: "colour/draw-in-red", at: [at], ...more }), parts = l => ({ text: JSON.stringify({ parts: l }) });
test("what is proven is an Action by itself: the model only names it with its values; its runs are counted, and the step list names it", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [m => { assert.match(JSON.stringify(m), /colour\/draw-in-red: Draws in red\./); return parts([ACTION([[.1, .2], [.7, .2]]), ACTION([[.1, .7], [.7, .7]], { name: "Draw the lower line" })]); }, () => assert.fail("no other question")]);
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual((await e.ink(BOTH)).filter(c => !isRed(c)), []);
  assert.deepEqual(e.steps.map(s => [s.how, s.name, s.ref.automation, typeof s.run]), [["action", "Draw in red", "mspaint.colour.draw-in-red", "string"], ["action", "Draw in red", "mspaint.colour.draw-in-red", "string"]]);
  assert.match(e.r.how, /^2 steps: 2 Actions · /);
  const fn = async () => (await e.call("learn.get")).manuals[0].functions.find(f => f.id === "colour/draw-in-red");
  const [w] = (await fn()).does;
  assert.deepEqual([w.name, w.kind, w.role, w.runs, w.ok, w.last, w.ms > 0], ["mspaint.colour.draw-in-red", "action", "main", 2, 2, "ok", true]);
});
test("an Action with another colour: the control is changed, and what comes out is checked for it", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [m => parts([ACTION([[.1, .2], [.7, .2]], { swap: { [key(m, "Red")]: key(m, "Indigo") }, colour: "blue" })]), () => assert.fail("no other question")], { goal: "one blue line" });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual([...new Set(await e.ink(BOTH.slice(0, 3)))], ["63,72,204"]);
});
test("values that do not fit an Action are asked for once more, and never carried out", { skip, timeout: 90_000 }, async t => {
  const e = await learned(t, [() => parts([{ name: "A line", do: "colour/draw-in-red", at: [[[.1, .2], [7, .2]]] }]), () => parts([{ name: "A line", do: "nobody/knows", at: [] }]), () => assert.fail("not a third time")], { goal: "one line" });
  assert.deepEqual([e.r.state, e.r.result.summary], ["failed", "The model gave no parts that could be carried out."]);
  assert.deepEqual((await e.ink(BOTH)).filter(c => c !== "255,255,255"), []);
});

test("what a part says it does is what is checked, and what the task names must be in a part", () => {
  const ink = (ink, colour) => ({ ink, ...(colour ? { colour } : {}) });
  assert.deepEqual([promised("Black oval", ink("ellipse")), promised("画一个黑色椭圆", ink("drag")), promised("Draw a straight line", ink("drag")), promised("A red square with a black edge", ink("rectangle")), promised("Blue line", ink("line", "blue")), promised("Black text", { text: "x" }), promised("Indigo oval", ink("ellipse", "purple"))],
    [ink("ellipse", "black"), ink("ellipse", "black"), ink("line"), ink("rectangle"), ink("line", "blue"), { text: "x" }, ink("ellipse", "blue")]);
  const part = (steps, name = "x") => ({ plan: { name, steps }, aim: [], use: [] }), g = "a line from 20 % across and 92 % down to 4.5 % and 7 %";
  assert.deepEqual(forgotten(g, [part([{ drag: [[.2, .92], [.045, .07]] }])]), []);
  assert.deepEqual(forgotten(g, [part([{ drag: [[.2, .85], [.045, .07]] }])]), ["92"]);
  assert.deepEqual(forgotten("Write “Room 214, second floor” and then “8:42”", [part([{ type: "Room 214, second floor\n8:42" }])]), []);
  assert.deepEqual([clauses("back up this folder, then draw a line"), clauses("先备份文件夹，然后画一条线")], [["back up this folder, then draw a line", "back up this folder", "draw a line"], ["先备份文件夹，然后画一条线", "先备份文件夹", "画一条线"]]);
  assert.deepEqual(forgotten("写“你好，世界”", [part([{ type: "你好世界" }])]), ["你好，世界"]);
});
test("a colour that was left from before is no success; a number that was changed is asked for again", { skip, timeout: 90_000 }, async t => {
  const goal = "a black line from 10 % across and 20 % down to 70 % across and 20 % down";
  const e = await learned(t, [m => parts([{ name: "Black line", do: "draw/draw-a-free-line", at: [[[.1, .3], [.7, .3]]] }]), m => { assert.match(JSON.stringify(m), /left out or changed: 20/); return parts([{ name: "Black line", do: "draw/draw-a-free-line", at: [[[.1, .2], [.7, .2]]] }]); },
    m => { assert.match(JSON.stringify(m), /not black/); return say([{ name: "Black line", area: "Draw", steps: [{ press: key(m, "Black") }, { press: key(m, "Pencil") }, drag([.1, .2], [.7, .2])], check: { ink: "line", colour: "black" } }]); }], { goal, scene: { colour: "Red" } });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual([...new Set(await e.ink(BOTH.slice(0, 3)))], ["0,0,0"]);
});

test("Paint of Windows 11: a shape in the wrong colour is taken back wholly before another way is tried", { skip, timeout: 90_000 }, async t => {
  const oval = (m, colour) => ({ name: "Blue oval", area: "Shapes", steps: [{ press: key(m, colour) }, { press: key(m, "Oval") }, drag([.2, .2], [.6, .7])], check: { ink: "ellipse", colour: "blue" } });
  const e = await learned(t, [m => parts([oval(m, "Red")]), m => { assert.match(JSON.stringify(m), /not blue/); return say([oval(m, "Indigo")]); }, () => assert.fail("not a third time")], { goal: "one blue oval", scene: { real: true }, first: m => say([{ name: "Draw a line", area: "Draw", expect: "A line.", steps: [{ press: key(m, "Pencil") }, WAY], check: { ink: "line" } }]) });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual([...new Set(await e.ink([[.4, .2], [.4, .7], [.2, .45], [.6, .45]]))], ["63,72,204"]);
  assert.ok(!JSON.parse((await e.call("loop.copy")).text).some(l => l.what === "could not be taken back"));
});

const automation = (end, calls = []) => ({ "pkm.workflows": {
  "automations.find": ({ task }) => { calls.push(["find", task]); return { found: [{ name: "save_backup", when: "Copies the folder first.", inputs: { folder: "text" }, state: "ready" }, { name: "draw_it", when: "Draws.", inputs: {}, state: "ready" }, { name: "send_all", when: "Sends.", inputs: {}, state: "waits until the user allows it once" }] }; },
  "automations.cards": ({ names }) => ({ cards: names.map(name => ({ name, kind: name === "save_backup" ? "recipe" : "action", card: { title: { en: name === "save_backup" ? "Back up a folder" : name }, ...(name === "draw_it" ? { use: "pkm.desktop/run_stretch" } : {}) } })) }),
  "automations.call": p => { calls.push(["call", p]); return { status: "waiting", run: "run_7", waiting: { for: "user", what: "Allow it?" } }; },
  "automations.wait": () => end } });
const OWN = m => parts([{ name: "Back up first", run: "save_backup", with: { folder: "Pictures" } }, ACTION([[.1, .2], [.7, .2]])]);
test("his own Recipe comes first: Automation runs it, once, and the list names it with its run; what is not ready or needs the desktop is not offered", { skip, timeout: 90_000 }, async t => {
  const calls = [], e = await learned(t, [m => { const q = JSON.stringify(m); assert.match(q, /save_backup \(recipe\): Copies the folder first/); assert.ok(!/draw_it|send_all/.test(q)); return OWN(m); }, () => assert.fail("no other question")], { goal: "back up Pictures, then one red line", stubs: automation({ status: "done", run: "run_7", summary: "12 files copied" }, calls) });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  assert.deepEqual(e.steps.map(s => [s.how, s.name, s.state]), [["recipe", "Back up a folder", "done"], ["action", "Draw in red", "done"]]);
  assert.deepEqual([e.steps[0].run, e.steps[0].saw, e.steps[0].turns], ["run_7", "12 files copied", ["", "waits for your answer in PKM: Allow it?"].filter(Boolean)]);
  const [call, ...more] = calls.filter(c => c[0] === "call");
  assert.deepEqual([more.length, call[1].name, call[1].inputs, call[1].key.startsWith("desktop:")], [0, "save_backup", { folder: "Pictures" }, true]);
  assert.match(e.r.how, /^2 steps: 1 Action, 1 Recipe/);
});
test("his own Recipe that fails is not tried again: he is asked", { skip, timeout: 90_000 }, async t => {
  const calls = [], e = await learned(t, [OWN, () => assert.fail("no other question")], { goal: "back up Pictures, then one red line", stubs: automation({ status: "failed", run: "run_7", failed: { message: "the disk is full" } }, calls), during: async ({ call, taskId, task }) => {
    let asks; while (!(asks = (await task(taskId)).trail?.asks)) await new Promise(r => setTimeout(r, 30));
    assert.match(asks.text, /the disk is full/);
    await call("trail.answer", { taskId, ask: asks.id, button: "skip" });
  } });
  assert.deepEqual([e.r.state, e.steps.map(s => s.state), calls.filter(c => c[0] === "call").length], ["failed", ["failed", "done"], 1]);
});

test("the controls have other numbers after the program was looked at again: a proven step still presses what it means, also in a task done before", { skip, timeout: 90_000 }, async t => {
  // As on his PC on 2026-12-30: Pencil was k23 when it was proven, and k22 one run later, where k23 was Fill.
  const line = m => parts([ACTION([[.1, .2], [.7, .2]])]), e = await learned(t, [line, () => assert.fail("the same words again")], { goal: "one red line" });
  assert.equal(e.r.state, "done", e.r.result?.summary);
  const file = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data/desktop.json"), m = JSON.parse(fs.readFileSync(file, "utf8")), n = m.data.elements.length, next = k => `k${Number(k.slice(1)) % n + 1}`;
  m.data.elements = m.data.elements.map(x => ({ ...x, k: next(x.k), ...(x.via ? { via: next(x.via) } : {}) }));
  fs.writeFileSync(file, JSON.stringify(m));
  const two = await e.again();
  assert.equal(two.r.state, "done", two.r.result?.summary);
  assert.deepEqual((await two.ink(BOTH.slice(0, 3))).filter(c => !isRed(c)), []);
  assert.deepEqual(two.steps.map(s => [s.how, s.turns]), [["action", []]]);
});
});
