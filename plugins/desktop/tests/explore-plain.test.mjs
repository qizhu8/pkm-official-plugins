// "Learn a program" without a paper, on Calculator and Notepad as Windows 11 has them (core/calc11.rs, core/note11.rs): what the program says is the proof.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayPress, readPlans } from "../dist/index.js";
import { key, learn, text } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const never = async env => { const all = JSON.stringify(await env.helper().request("sim.state")); assert.ok(!/NEVER/.test(all), all.match(/NEVER.{30}/)?.[0]); };
const states = env => JSON.stringify(env.s.items.map(i => [i.name, i.state, i.saw, i.why]), null, 1);

test("Calculator: the window it is started with is not the one that stays, and it has no paper; sums, clear, memory and the scientific mode are proven by what it shows", { skip, timeout: 90_000 }, async t => {
  const env = await learn(t, "Calculator", [m => { const k = n => key(m, n), press = (...names) => names.map(n => ({ press: k(n) })), sum = (name, names, text) => ({ name, area: "Sums", expect: "It calculates.", steps: press(...names), check: { text } }); return text([
    sum("Add", ["Seven", "Plus", "Five", "Equals"], "12"), sum("Subtract", ["Nine", "Minus", "Four", "Equals"], "5"), sum("Multiply", ["Seven", "Multiply by", "Eight", "Equals"], "56"), sum("Divide", ["Eight", "Divide by", "Two", "Equals"], "4"),
    { name: "Clear", area: "Sums", expect: "0 again.", before: press("Seven", "Eight"), steps: press("Clear"), check: { text: "0" } },
    { name: "Remember a number", area: "Memory", expect: "It comes back.", steps: press("Six", "Memory store", "Clear", "Memory recall"), check: { text: "6" } },
    { name: "Scientific mode", area: "Modes", expect: "More keys.", steps: press("Scientific Calculator"), check: { opens: "Factorial" }, undo: press("Standard Calculator") },
    // A lie, and what is never pressed.
    sum("Wrong sum", ["Two", "Plus", "Two", "Equals"], "5"),
    { name: "Keep it small", area: "Modes", expect: "x", steps: [{ press: "Keep on top" }], check: { opens: "x" } },
  ])(); }], { scene: { calc: true } });
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual(env.of, { Add: "proven", Subtract: "proven", Multiply: "proven", Divide: "proven", Clear: "proven", "Remember a number": "proven", "Scientific mode": "proven", "Wrong sum": "partly", "Keep it small": "not-tried" }, states(env));
  await never(env);
});

test("Notepad: writing, taking back, find, zoom and word wrap, each trial on an empty page", { skip, timeout: 90_000 }, async t => {
  const env = await learn(t, "Notepad", [m => { const k = n => key(m, n); return text([
    { name: "Write", area: "Text", expect: "It stands there.", steps: [{ type: "Good morning" }], check: { text: "Good morning" } },
    { name: "Take back", area: "Text", role: "undo", expect: "Gone.", steps: [{ type: "Good morning" }, { key: "Ctrl+Z" }], check: { gone: true } },
    { name: "Write the time", area: "Text", expect: "Time and date.", steps: [{ press: k("Time/Date") }], check: { text: "PM" } },
    { name: "Find", area: "Search", expect: "A box.", steps: [{ press: k("Find") }], check: { opens: "Close Find" } },
    { name: "Zoom in", area: "View", expect: "Larger.", steps: [{ press: k("Zoom in") }], check: { value: k("100%"), is: "more" }, undo: [{ press: k("Zoom out") }] },
    { name: "Zoom out with keys", area: "View", expect: "Smaller.", steps: [{ key: "Ctrl+-" }], check: { value: k("100%"), is: "less" }, undo: [{ key: "Ctrl++" }] },
    { name: "Open another", area: "File", expect: "x", steps: [{ press: "New tab" }], check: { opens: "x" } },
  ])(); }], { scene: { note: true, alone: true } });
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual(env.of, { Write: "proven", "Take back": "proven", "Write the time": "proven", Find: "proven", "Zoom in": "proven", "Zoom out with keys": "proven", "Open another": "not-tried" }, states(env));
  await never(env);
});

test("“absent” said where the check would stand is read as absent, not thrown away", () => {
  const { plans, bare, odd } = readPlans(JSON.stringify({ functions: [{ name: "Convert", steps: [{ press: "k4" }], check: { absent: "no result can be read" } }, { name: "Add", steps: [{ press: "k5" }], check: { text: "10" } }] }));
  assert.deepEqual([plans.map(p => p.name), bare.map(b => [b.name, b.absent]), odd], [["Add"], [["Convert", "no result can be read"]], []]);
});
test("names that open a part of the window are pressed, those that open, save or hide it are not", () => {
  for (const n of ["Open Navigation", "Open history flyout", "Open memory flyout", "Memory store", "Memory recall", "打开导航", "Close Find", "Plus"]) assert.equal(mayPress(n), n !== "Close Find", n);
  for (const n of ["Open", "Open recent", "Open settings", "Microsoft Store", "Keep on top", "Minimize Calculator", "Close Calculator", "打开", "打开文件", "New tab"]) assert.equal(mayPress(n), false, n);
});
