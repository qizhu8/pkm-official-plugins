// What a task may use and see: pictures and credits, the whole screen, and that it does not go round in circles.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));

const call = (name, args) => () => ({ name, arguments: args }), finish = call("done", { status: "done", summary: "Finished." });
const look = call("look", { what: "window" });
async function begin(t, script, { start = {}, goal = "Look at it", ...options } = {}) {
  const env = await setup(t, script, options), { taskId } = await env.start(goal, start);
  await env.click("grant", "allow");
  return { ...env, taskId, over: () => env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state)) };
}
const panel = async env => (await env.helper().request("sim.state")).overlay.panel;

describe("limits of a program", { concurrency: 4 }, () => {
test("the caller's limit of pictures is never passed: it ends there and says so", { skip }, async t => {
  const env = await begin(t, [look, () => act("Wait", [{ type: "wait", ms: 1 }]), look, look, look, finish], { start: { limits: { pictures: 2 } } }), end = await env.over();
  assert.deepEqual([end.state, end.usage.pictures, end.record?.limits?.pictures ?? end.limits.pictures], ["stopped", 2, 2]);
  assert.match(end.result.summary, /sent 2 pictures to the model\. It stops here: the limit was given with the task/);
});

test("at the limit it says what it found: from what was written down at each look, in one last call without a picture", { skip }, async t => {
  const saw = (seen, i) => call("act", { seen, intent: `Wait ${i}`, look: "window", actions: [{ type: "wait", ms: 1 }] });
  const env = await begin(t, [look, saw("The part is 40 mm wide", 1), saw("It has 12 parts", 2), look, () => ({ text: "It is 40 mm wide and has 12 parts. Its weight was not looked at." })], { start: { limits: { pictures: 3 } } }), end = await env.over();
  assert.deepEqual([end.state, end.usage.pictures], ["stopped", 3], JSON.stringify(end.steps));
  assert.match(end.result.summary, /It is 40 mm wide and has 12 parts/);
  const { seen, sent } = env.model.state, last = sent.at(-1);
  assert.equal(seen.filter(s => /This is the last picture you get/.test(s)).length, 1);
  assert.deepEqual([last.tools, /The part is 40 mm wide[\s\S]*It has 12 parts/.test(JSON.stringify(last.messages))], [[], true]);
  assert.ok(!JSON.stringify(last.messages).includes('"image"'));
});

test("in a program without names a round of three steps is not begun a second time", { skip }, async t => {
  const click = (name, x) => () => act(`Press ${name}`, [{ type: "click", x, y: 634 }]), round = [click("Measure", 291), click("Explode", 222), click("Parts", 774)];
  const env = await setup(t, [...round, ...round, ...round, finish]), { taskId } = await env.start("What is it", {});
  await env.helper().request("sim.scene", { show: "survey" });
  await env.click("grant", "allow");
  const end = await env.until(taskId, x => x.endedAt, 60_000), { viewer } = await env.helper().request("sim.state");
  assert.ok(viewer.pressed.length <= 5, viewer.pressed.join());
  assert.equal(end.state, "failed", end.reason);
});

test("the caller's limit of credits: no call that would probably pass it", { skip }, async t => {
  const env = await begin(t, Array.from({ length: 12 }, (_, i) => call("act", { intent: `Wait ${i}`, actions: [{ type: "wait", ms: 1 }] })), { start: { limits: { credits: 1 } }, usage: () => ({ inputTokens: 100, outputTokens: 5, copilotNanoAiu: 3e8 }) });
  const end = await env.over();
  assert.deepEqual([end.state, end.usage.copilotNanoAiu], ["stopped", 9e8]);
});

test("the user's own limit asks before it goes on", { skip }, async t => {
  const env = await begin(t, [look, look, look, finish], { maxPictures: 2 });
  const asks = await env.until(env.taskId, x => x.request);
  assert.deepEqual([asks.request.why, asks.usage.pictures], ["pictures", 2]);
  await env.click(asks.request.id, "keep");
  assert.equal((await env.over()).usage.pictures, 4);
});

test("the whole screen is shown only for a reason and with the user's yes; the head says what it sees", { skip }, async t => {
  const all = call("look", { what: "screen", why: "two programs side by side" });
  for (const [button, whole] of [["choice-0", false], ["choice-1", true]]) {
    const env = await begin(t, [all, all, all, finish], { timing: { wholeScreen: undefined } });
    const asks = await env.until(env.taskId, x => x.request);
    assert.match(asks.request.question, /whole screen/);
    assert.match(asks.request.lines.join(" "), /two programs side by side/);
    assert.ok(!env.model.state.seen.some(s => /: the screen$/m.test(s)), "not before the yes");
    await new Promise(r => setTimeout(r, 400));
    assert.match((await panel(env)).sees, /^Sees only: OUTLOOK$/);
    await env.click(asks.request.id, button);
    assert.equal((await env.over()).state, "done");
    assert.equal(env.model.state.seen.some(s => /: the screen$/m.test(s)), whole);
    assert.equal(env.model.state.seen.some(s => /the user said no to the whole screen/.test(s)), !whole);
  }
});

test("the same step from the same screen is not done a second time, and three times ends it", { skip }, async t => {
  const again = intent => call("act", { intent, actions: [{ type: "move", x: 300, y: 300 }] });
  const env = await begin(t, [again("Open the menu"), again("Open the menu!"), again("Try the menu once more"), again("Open the menu"), finish]), end = await env.over();
  assert.deepEqual([end.state, end.steps.length], ["failed", 1], JSON.stringify(end.steps.map(s => s.intent)));
  assert.match(env.model.state.seen.join(" "), /you did this before, and it led to nothing new/);
  // Typing goes on, although a letter is hardly seen.
  const typed = await begin(t, [() => act("Write", [{ type: "focus_app", app: "notepad" }, { type: "type", text: "a" }]), () => act("Write more", [{ type: "type", text: "b" }]), () => act("Write more", [{ type: "type", text: "b" }]), finish], { goal: "Write in the note that is open" });
  const wrote = await typed.over();
  assert.deepEqual(wrote.steps.map(s => s.status), ["completed", "completed", "completed"]);
});

test("the head stays while the steps go by: credits, model, pictures; old steps take one line", { skip }, async t => {
  const env = await begin(t, [...Array.from({ length: 20 }, (_, i) => call("act", { intent: `Read page ${i + 1}`, actions: [{ type: "wait", ms: 1 }] })), () => new Promise(r => setTimeout(() => r(finish()), 700))], { usage: () => ({ inputTokens: 100, outputTokens: 5, copilotNanoAiu: 1e8 }) });
  await env.until(env.taskId, x => x.steps.length === 20 && x.steps[19].status === "completed");
  await new Promise(r => setTimeout(r, 400));
  const p = await panel(env);
  assert.match(p.usage, /^2 of 20 credits · Fake vision · 1 of 40 pictures · 0:\d\d$/);
  assert.deepEqual([p.title, p.steps[0].text, p.steps.length], ["Look at it", "15 earlier steps", 6]);
  await env.over();
});

test("a picture of the window has nothing of other windows in it, and without a window there is no picture", { skip }, async t => {
  const env = await setup(t, [finish]), chrome = await chromium.launch(), page = await chrome.newPage();
  t.after(() => chrome.close());
  await env.start("x");
  const h = env.helper();
  await h.request("sim.scene", { show: "over" });
  const r = await h.request("observe", { image: { what: "window", maxEdge: 4000 } });
  const at = points => page.evaluate(async ([data, points]) => { const i = new Image(); i.src = `data:image/jpeg;base64,${data}`; await i.decode(); const c = document.createElement("canvas"); [c.width, c.height] = [i.width, i.height]; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return points.map(([x, y]) => g.getImageData(x, y, 1, 1).data[0]); }, [r.image, points]);
  const [covered, own] = await at([[10, 10], [r.width - 10, r.height - 10]]);
  assert.ok(covered < 20 && own > 40, JSON.stringify([covered, own, r.width, r.height]));
  await h.request("sim.scene", { show: "nothing" });
  assert.equal((await h.request("observe", { image: { what: "window" } })).image, undefined);
});
});
