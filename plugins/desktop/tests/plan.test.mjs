// Several actions in one answer: what only appears on the way is found by its name and waited for; what is unsure, or the
// user's to review, is never done on the way (src/plan.ts, src/safety.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlugin } from "../dist/index.js";
import { replay } from "./support/replay.mjs";

const el = (role, name, x, y, more = {}) => ({ role, name, rect: { x, y, width: 100, height: 30 }, enabled: true, focused: false, password: false, ...more });
const page = (nodes, more = {}) => ({ app: "tool.exe", title: "Tool", rect: { x: 0, y: 0, width: 1200, height: 800 }, nodes: [el("button", "Start", 10, 10), el("button", "Help", 10, 60), ...nodes], ...more });
const act = (intent, ...actions) => () => ({ name: "act", arguments: { intent, actions } });
const click = (name, more = {}) => ({ type: "click", name, ...more });
const run = (windows, ...script) => replay(createPlugin, { goal: "Do it", windows, script });
const clicks = r => r.task.steps.flatMap(s => s.actions);

test("a menu, its submenu and a dialog in one answer: each is waited for, and it is one step", async () => {
  const r = await run([page([]), page([el("menu item", "More", 200, 10)], { stays: 0 }), page([], { stays: 2 }), page([el("edit", "Name", 300, 100), el("button", "Apply", 300, 200)]), page([])],
    act("Set the name", click("Start"), click("More"), click("Name"), { type: "type", text: "Yu" }));
  assert.equal(r.state, "done", r.reason);
  assert.deepEqual([r.calls, r.acts, r.task.steps.length], [2, 3, 1]);
  assert.deepEqual(clicks(r), ["click “Start”", "click “More”", "click “Name”", "type 2 characters"], "in the words of the screen");
});

test("two with the same name: it asks which one instead of guessing; the one that is new wins", async () => {
  const twice = [el("button", "Open", 200, 10), el("button", "Open", 200, 60)];
  const unsure = await run([page(twice)], act("Open it", click("Open", { seconds: 1 })));
  assert.equal(unsure.acts, 0);
  assert.match(unsure.heard[0], /2 elements are named “Open”: use the id/);
  const fresh = await run([page([el("button", "Open", 200, 10)]), page(twice), page([])], act("Open the menu's one", click("Start"), click("Open", { seconds: 1 })));
  assert.equal(fresh.acts, 2, fresh.heard.join());
  const role = await run([page([el("text", "Open", 200, 10), el("menu item", "Open", 200, 60)]), page([])], act("Open it", click("Open", { role: "menu item" })));
  assert.equal(role.acts, 1);
});

test("what does not come, or cannot be used, ends the step there, and the model hears what is done and what is not", async () => {
  const r = await run([page([]), page([el("button", "Next page", 200, 10, { enabled: false })])], act("Go through", click("Start"), click("Next page", { seconds: 1 }), { type: "type", text: "secret words" }));
  assert.equal(r.acts, 1);
  assert.match(r.heard[0], /“Next page” did not appear within 1 s as something that can be used: it is disabled/);
  assert.match(r.heard[0], /Of this step is done: click “Start”\. Not done: click “Next page”; type 12 characters\. Go on from there/);
  assert.doesNotMatch(r.heard[0], /secret/);
});

test("wait_for: until a text is there, until it is gone, and not for ever", async () => {
  const loads = page([el("text", "Loading…", 200, 10)], { stays: 3 }), ready = page([el("text", "1,200 rows", 200, 10), el("button", "Next", 200, 60)]);
  for (const wait of [{ type: "wait_for", name: "1,200 rows" }, { type: "wait_for", name: "Loading", gone: true }]) {
    const r = await run([page([]), loads, ready, page([])], act("Read the file", click("Start"), wait, click("Next")));
    assert.deepEqual([r.calls, r.acts], [2, 2], r.heard.join());
  }
  const never = await run([page([]), page([])], act("Read the file", click("Start"), { type: "wait_for", name: "rows", seconds: 1 }, click("Help")));
  assert.equal(never.acts, 1, "and what comes after it is not done");
  assert.match(never.heard[0], /waited 1 s: not true: “rows” is there/);
});

test("what the user reviews is never done on the way: the step ends before it, and comes again alone with a picture", async () => {
  const r = await run([page([]), page([el("button", "Submit", 200, 10)]), page([])], act("Fill in and submit", click("Start"), click("Submit"), { type: "type", text: "x" }), act("Submit it", click("Submit")));
  assert.equal(r.state, "done", r.reason);
  assert.deepEqual([r.reviews, r.acts], [1, 2]);
  assert.match(r.heard[0], /this step is one the user reviews[\s\S]*Of this step is done: click “Start”/);
  assert.equal(r.task.steps.find(s => s.review)?.actions.length, 1);
});

test("the intent of a longer step: it counts at the end and at buttons that do not say what they do, not at every part", async () => {
  const windows = [page([]), page([el("edit", "Message", 200, 10)]), page([el("button", "OK", 200, 60)]), page([])];
  const at = await run(windows, act("Send Anna a message", click("Start"), click("Message"), { type: "type", text: "Hi" }, click("OK"), { type: "wait_for", name: "Start" }), act("Send Anna a message", click("OK")));
  assert.deepEqual([at.reviews, at.acts], [1, 3], "two parts without a question, then OK, which sends");
  const enter = await run(windows, act("Send Anna a message", click("Start"), click("Message"), { type: "type", text: "Hi" }, { type: "keypress", keys: ["ENTER"] }, { type: "wait_for", name: "Start" }));
  assert.equal(enter.acts, 1, "Enter sends as well: not without the review");
});

test("“Upload file” in a menu opens a dialog: no question for it; the button in the dialog is reviewed", async () => {
  const menu = await run([page([el("menu item", "Upload file", 200, 10)]), page([])], act("Choose Upload file", click("Upload file")));
  assert.deepEqual([menu.reviews, menu.acts], [0, 1]);
  const button = await run([page([el("button", "Upload", 200, 10)]), page([])], act("Upload the file", click("Upload")), act("Upload the file", click("Upload")));
  assert.deepEqual([button.reviews, button.acts], [1, 1]);
});
