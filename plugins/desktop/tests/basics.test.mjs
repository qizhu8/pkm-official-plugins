// The basics: Calculator, Notepad and Paint as Windows 11 has them (helper core/basics.rs), from VS Code in front, with a model that only says
// what it wants. Whether it is done says the program, never the model.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const call = (name, args) => () => ({ name, arguments: args }), done = summary => call("done", { status: "done", summary });
const state = async env => env.helper().request("sim.state");
async function begin(t, script, { goal, checks, apps, scene = {}, ...options }) {
  const env = await setup(t, script, options);
  const { taskId } = await env.start(goal, { apps, ...(checks ? { checks } : {}) });
  await env.helper().request("sim.scene", { show: "basics", ...scene });
  await env.click("grant", "allow");
  return { ...env, taskId, over: () => env.until(taskId, x => x.endedAt || x.request || x.state === "confirm", 30_000) };
}
const status = async env => { const r = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId: env.taskId }); return r.content ? JSON.parse(r.content[0].text) : r; };
const offered = (env, tool) => env.model.state.sent.at(-1).tools.some(t => t.name === tool);
const LINES = "第一行：你好，世界 🙂\nSecond line: 3 cafés";

describe("basics", { concurrency: 3 }, () => {
for (const run of [1, 2, 3]) {
  test(`Calculator: 123 × 456, and the program itself finds 56,088 (${run})`, { skip }, async t => {
    const env = await begin(t, [() => act("Calculate", [{ type: "type", text: "123*456" }, { type: "keypress", keys: ["ENTER"] }]), done("56,088")], { goal: "Calculate 123 × 456", apps: ["Calculator"], checks: [{ what: "the result", shows: "56088" }] }), end = await env.over();
    assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}`);
    assert.match(env.model.state.seen[0], /Active window: CalculatorApp/i, "PKM opened it itself, although VS Code was in front");
    const s = await status(env);
    assert.deepEqual(s.checks, [{ n: 1, what: "the result", proven: "56088", by: "found on the screen by the program" }]);
    assert.deepEqual([end.usage.pictures, end.steps.some(s => s.status === "handoff" || s.review)], [1, false], "only the first look has a picture");
  });

  test(`Notepad: two lines in a tab of its own, read back, closed without saving; his own tab stays (${run})`, { skip }, async t => {
    const env = await begin(t, [
      () => act("Open a new tab", [{ type: "open", app: "notepad", target: "C:\\Windows\\System32\\notepad.exe" }]),
      () => act("Write both lines", [{ type: "type", text: LINES }]),
      () => act("Close the tab", [{ type: "keypress", keys: ["CTRL", "W"] }, { type: "click", name: "Don't save" }]),
      call("check", { n: 1, shows: LINES }),
      () => act("Close the tab", [{ type: "keypress", keys: ["CTRL", "W"] }, { type: "click", name: "Don't save" }]), done("Both lines were there.")],
    { goal: "Write two lines", apps: ["notepad.exe"], checks: ["both lines stand there"] }), end = await env.over();
    assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}`);
    const seen = env.model.state.seen.join("\n");
    assert.ok(seen.includes(`what was typed stands there exactly. The whole field is now: “${LINES.replace("\n", " ⏎ ")}”`), seen);
    assert.match(seen, /not done: before anything is closed, these checks are still open/);
    assert.deepEqual((await state(env)).tabs, [["mine.txt", "my own words"]]);
    assert.equal(end.steps.some(s => s.review), false, "he allowed Notepad: no second question");
  });

  test(`Paint: a black circle and a red filled square, measured by the program (${run})`, { skip }, async t => {
    const env = await begin(t, [
      () => act("Look at the shapes", [{ type: "click", name: "Shapes" }]),
      call("draw", { intent: "Draw both", shapes: [{ circle: [30, 50, 30] }, { square: [70, 50, 50], filled: "red" }], tools: { pen: "Pencil", fill: "Fill" }, done: "Drawn." })], { goal: "Draw a circle and a filled square", apps: ["mspaint.exe"], checks: ["a circle and a red filled square stand in Paint"], scene: { colour: "Red" } }), end = await env.over();
    assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}`);
    const s = await status(env), [{ proven, by }] = s.checks;
    assert.equal(by, "found on the screen by the program");
    // Whatever colour was chosen before, the outline is black.
    assert.match(proven, /^(circle (0\.9[5-9]|1\.00) round, outline black, not filled, closed|square 1\.00 : 1, outline black, filled red, closed); (circle|square) .*closed$/);
    assert.deepEqual([s.paper.paper.slice(2), s.paper.scale, env.model.state.seen.length], [[640, 340], 1, 2]);
  });

  test(`all three in one task, one call for each program (${run})`, { skip }, async t => {
    const env = await begin(t, [
      () => act("Calculate", [{ type: "open", app: "calc" }, { type: "type", text: "123*456" }, { type: "keypress", keys: ["ENTER"] }], { prove: [{ n: 1, shows: "56088" }], then: [{ type: "keypress", keys: ["ALT", "F4"] }] }),
      () => act("Write both lines in a new tab, then close it", [{ type: "open", app: "notepad" }, { type: "type", text: LINES }], { prove: [{ n: 2, shows: run === 1 ? LINES : `${LINES.replace("\n", " and ")} in the new tab` }], then: [{ type: "keypress", keys: ["CTRL", "W"] }, { type: "click", name: "Don't save" }] }),
      // No program is known to draw: it is opened as any other, and the tool is there as soon as its paper and colours are.
      () => { assert.ok(!offered(env, "draw")); return act("Open Paint", [{ type: "open", app: "Paint" }]); },
      call("draw", { intent: "Draw both", shapes: [{ circle: [30, 50, 30] }, { square: [70, 50, 50], filled: "red" }], tools: { pen: "Pencil", fill: "Fill" }, done: "All three are done." })],
    { goal: "Do the three basics", apps: ["Calculator", "Notepad", "Paint"], checks: [{ what: "123 × 456" }, "both lines stand in a new tab", { shape: "circle", where: "left" }, { what: "the square", drawn: [{ shape: "square", fill: "red", colour: "black", where: "right" }] }] }), end = await env.over();
    assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}\n${env.model.state.seen.join("\n---\n")}`);
    const s = await status(env);
    assert.deepEqual([s.checks.map(c => c.by), env.model.state.seen.length, end.steps.some(s => s.status === "handoff" || s.review)], [Array(4).fill("found on the screen by the program"), 4, false]);
    assert.deepEqual((await state(env)).tabs, [["mine.txt", "my own words"]]);
    if (run === 1) t.diagnostic(`${end.usage.calls} calls, ${end.usage.pictures} pictures, ${end.usage.input ?? end.usage.inputTokens ?? "?"} tokens`);
  });
}
});

test("only what was typed and read back counts as proven, never the half of it", { skip }, async t => {
  const [one, two] = LINES.split("\n"), both = `${one} and ${two} in the new tab`;
  const env = await begin(t, [
    () => act("New tab, first line", [{ type: "open", target: "notepad.exe" }, { type: "type", text: one }], { prove: [{ n: 1, shows: both }] }),
    () => act("Second line", [{ type: "keypress", keys: ["ENTER"] }, { type: "type", text: two }], { prove: [{ n: 1, shows: both }], done: "Written." })], { goal: "Write", apps: ["notepad.exe"], checks: ["both lines stand there"] }), end = await env.over();
  assert.equal(end.state, "done", JSON.stringify(end.steps));
  assert.match(env.model.state.seen[1], /check 1 is not proven/);
});

test("what an editor loses is found at once, with the place", { skip }, async t => {
  const env = await begin(t, [() => act("New tab", [{ type: "open", app: "notepad" }]), () => act("Write", [{ type: "type", text: "Hello world" }]), done("Written.")], { goal: "Write Hello world", apps: ["notepad.exe"], scene: { loses: "w" } }), end = await env.over();
  assert.match(env.model.state.seen.join("\n"), /something else stands there from character 7 on: “ello orld” instead of “ello world”/);
  assert.equal(end.steps.at(-1).status, "failed");
});

test("done is not done while a check is open; what is not there cannot be proven", { skip }, async t => {
  const env = await begin(t, [done("It is 56,089."), call("check", { n: 1, shows: "56,089" }), done("x"), done("x"), done("x")], { goal: "Calculate 123 × 456", apps: ["Calculator"], checks: ["the result"] }), end = await env.over();
  assert.deepEqual([end.state, end.reason], ["failed", "not sure whether it worked; please check"]);
  assert.match(env.model.state.seen.join("\n"), /not done yet: not proven:[\s\S]*“56,089” does not stand on the screen now/);
  assert.match(end.result.summary, /1\. the result: not proven/);
});

test("a click that changes nothing is said in words: no picture, tried once more by the program, and told apart from a small change", { skip }, async t => {
  const env = await begin(t, [() => act("Press the size", [{ type: "click", name: "640 × 340px" }]), () => act("Press Text", [{ type: "click", name: "Text" }]), done("x")], { goal: "Look", apps: ["Paint"] }), end = await env.over(), seen = env.model.state.seen;
  assert.match(seen[1], /Nothing happened \(clicked at \d+, \d+ of the screen on “640 × 340px”\)/);
  assert.match(seen[2], /Nothing happened[\s\S]*PKM pressed “Text” once more by itself: nothing either[\s\S]*second time/);
  assert.equal(end.usage.pictures, 1, "only the first look has one");
});

test("Paint whose tools have no names: it says which names are there, and what it found", { skip }, async t => {
  const env = await begin(t, [call("draw", { intent: "Fill", shapes: [{ rectangle: [10, 10, 20, 20] }, { fill: [20, 20] }], tools: { fill: "Fill" } }), call("draw", { intent: "Outside", shapes: [{ circle: [95, 50, 30] }] }), () => ({ name: "done", arguments: { status: "failed", summary: "No fill tool." } })], { goal: "Draw", apps: ["Paint"], scene: { nameless: true } });
  await env.over();
  const seen = env.model.state.seen.join("\n");
  assert.match(seen, /1\. rectangle 1\.8\d : 1, outline black, not filled, closed[\s\S]*not done: no tool called Fill was found\. The window has: [^\n]*Shapes[\s\S]*window 1000 × 640 at 1 ×, paper at 136, 190, 640 × 340/);
  assert.match(seen, /the place \d+, \d+ is not on the paper, which is at 136, 190/);
});

test("in a window without names a small change comes as a cut-out, not as the whole window", { skip }, async t => {
  const env = await setup(t, [() => act("Press the second one", [{ type: "click", x: 153, y: 634 }]), done("x")]), { taskId } = await env.start("Look at it", {});
  await env.helper().request("sim.scene", { show: "survey" });
  await env.click("grant", "allow");
  await env.until(taskId, x => x.endedAt || x.request, 20_000);
  const last = env.model.state.seen.at(-1), [, w, h] = /Picture (\d+)×(\d+): only the part that changed/.exec(last) ?? [];
  assert.match(last, /Only a part changed: \d+ × \d+ pixels at \d+, \d+ of the screen/);
  assert.ok(w * h < 200 * 200, `${w} × ${h}`);
});

test("what is not proven is not closed, and the task does not end; a drawing that is not as wanted is said with what is there", { skip }, async t => {
  const env = await begin(t, [
    () => act("Calculate", [{ type: "type", text: "123*456" }, { type: "keypress", keys: ["ENTER"] }], { prove: [{ n: 1, shows: "56089" }], then: [{ type: "keypress", keys: ["ALT", "F4"] }], done: "Done." }),
    // Not on the calculator.
    call("draw", { intent: "Draw", shapes: [{ rectangle: [10, 10, 40, 40] }], done: "Drawn." }), () => act("Open Paint", [{ type: "open", app: "Paint" }]),
    call("draw", { intent: "Draw", shapes: [{ rectangle: [10, 10, 40, 40] }], done: "Drawn." }), () => ({ name: "done", arguments: { status: "failed", summary: "no" } })],
  { goal: "Both", apps: ["Calculator", "Paint"], checks: ["the result", "a circle"] }), end = await env.over(), seen = env.model.state.seen.join("\n");
  assert.equal(end.state, "failed");
  assert.match(seen, /check 1 is not proven: “56089” does not stand on the screen now\. so then was not done/);
  assert.match(seen, /not drawn: the window in front has no paper/);
  assert.match(seen, /check 2 is not proven: no circle\. On the paper: rectangle 1\.\d\d : 1, outline black, not filled, closed, at 30 %, 30 %/);
  assert.match(seen, /not done yet: not proven:\n1\. the result\n2\. a circle/);
});

test("a drawing program nobody knows, with names that say nothing: its colours are found by looking; a text and a calculator are no paper", { skip }, async t => {
  const env = await begin(t, [() => act("Look at the note", [{ type: "open", app: "notepad" }]), () => { assert.ok(!offered(env, "draw"), "no paper: a text"); return act("Sum", [{ type: "open", app: "calc" }]); },
    async () => { assert.ok(!offered(env, "draw"), "no paper: buttons"); names = (await env.helper().request("sim.scene", { show: "atelier", seed: 5 })).names; return act("Wait", [{ type: "wait", ms: 100 }]); },
    () => { assert.ok(offered(env, "draw")); return { name: "draw", arguments: { intent: "Draw", shapes: [{ rectangle: [20, 20, 30, 40], colour: "red" }], tools: { pen: names[0] }, done: "Drawn." } }; }], { goal: "Draw a red rectangle" });
  let names;
  const end = await env.over();
  assert.equal(end.state, "done", JSON.stringify(end.steps));
  assert.match(JSON.stringify(env.model.state.seen), /rectangle|drawn/i);
});
