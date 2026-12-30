// "Learn a program" on the fake desktop: the real helper, a scripted model. A function is proven only when the program really did it; what lies, is missing or is
// forbidden never is; his document stays as it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { mayKey, mayPress, readPlans, wanted } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, text = functions => () => ({ text: `Here:\n${JSON.stringify({ about: "A program to draw.", functions })}` });
const key = (messages, name) => { const all = messages.map(m => typeof m.content === "string" ? m.content : "").join("\n"), l = all.split("\n").find(x => x.includes(` "${name}"`) && /^k\d+ /.test(x)); assert.ok(l, `${name} is in the list`); return l.split(" ")[0]; };
async function learn(t, app, script, { limit = 100, usage, scene = {}, during } = {}) {
  const env = await setup(t, script, { usage }), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  const { taskId } = await call("learn.start", { app, limit });
  await env.helper().request("sim.scene", { show: "basics", ...scene });
  await env.click("grant", "allow");
  await during?.({ ...env, call, taskId });
  const end = Date.now() + 60_000;
  for (;;) { const s = (await call("learn.get")).session; if (["done", "failed", "stopped"].includes(s.state)) return { ...env, call, taskId, s, of: Object.fromEntries(s.items.map(i => [i.name, i.state])), basics: (await env.helper().request("sim.state")).basics }; if (Date.now() > end) throw new Error(JSON.stringify(s)); await new Promise(r => setTimeout(r, 50)); }
}
const DRAG = { drag: [[.2, .3], [.5, .6]] };

test("a drawing program: what works is proven by its ink, what does nothing or something else is not, what is missing is said, and the manual has it all", { skip, timeout: 90_000 }, async t => {
  const plans = m => { const k = n => key(m, n); return [
    { name: "Draw a free line", zh: "画线", area: "Draw", role: "draw", expect: "Draws where the pointer goes.", steps: [{ press: k("Pencil") }, DRAG], check: { ink: "line" } },
    { name: "Choose red", area: "Colour", role: "colour", expect: "Draws in red.", steps: [{ press: k("Pencil") }, { press: k("Red") }, DRAG], check: { ink: "line", colour: "red" } },
    // It says blue, the ink is red: a lie of the plan.
    { name: "Choose blue", area: "Colour", expect: "Draws in blue.", steps: [{ press: k("Red") }, DRAG], check: { ink: "line", colour: "blue" } },
    { name: "Undo", area: "Edit", role: "undo", expect: "Takes back what was drawn last.", steps: [{ press: k("Pencil") }, DRAG, { key: "Ctrl+Z" }], check: { gone: true } },
    // Red is chosen already: the picker, which does nothing here, has no part in it.
    { name: "Pick a colour", area: "Colour", expect: "Takes the colour from the paper.", steps: [{ press: k("Red") }, { press: k("Pencil") }, DRAG, { press: k("Color picker") }, { point: [.35, .45] }, { press: k("Pencil") }, DRAG], check: { ink: "line", colour: "red" } },
    { name: "Fill", area: "Draw", role: "fill", expect: "Fills a closed shape.", steps: [{ press: k("Pencil") }, { drag: [[.2, .2], [.6, .2], [.6, .6], [.2, .6], [.2, .2]] }, { press: k("Fill") }, { point: [.4, .4] }], check: { ink: "area" } },
    { name: "Magnify", area: "View", expect: "Shows it larger.", steps: [{ press: k("Magnifier") }, { point: [.5, .5] }], check: { size: true } },
    { name: "Save it", area: "File", expect: "Saves.", steps: [{ key: "Ctrl+S" }], check: { opens: "Save as" } },
    { name: "Draw text", area: "Draw", expect: "Writes.", steps: [] },
  ]; };
  const env = await learn(t, "Paint", [m => text(plans(m))(), m => { assert.match(JSON.stringify(m), /Choose blue.*not blue/); return text([{ name: "Magnify", absent: "it only has fixed sizes" }])(); }], { usage: () => ({ inputTokens: 3000, outputTokens: 900, copilotNanoAiu: 2e8 }) });
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual(env.of, { "Draw a free line": "proven", "Choose red": "proven", "Choose blue": "partly", "Pick a colour": "partly", Fill: "proven", Undo: "proven", Magnify: "absent", "Save it": "not-tried", "Draw text": "expected" });
  assert.deepEqual([env.s.calls, env.s.spent, env.s.limit], [2, .4, 100]);
  assert.match(env.s.items[0].saw, /13 of 13 places on the way have ink, 0 of 6 beside it/);
  const { manuals } = await env.call("learn.get"), [m] = manuals, line = m.functions.find(f => f.name === "Draw a free line");
  assert.deepEqual([m.name, m.functions.length, line.proof.saw.includes("13 of 13"), line.labels], ["Paint", 9, true, ["画线"]]);
  const dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), md = f => fs.readFileSync(path.join(dir, "mspaint", f), "utf8");
  assert.match(md("manual.md"), /- \[x\] \[Undo\]\(edit\/undo\.md\).*\n[\s\S]*- \[-\] Magnify: not there/);
  assert.match(md("draw/draw-a-free-line.md"), /1\. Press \*\*Pencil\*\* \(button\)\n2\. Drag on the paper .*\n\nCheck: a straight line between both ends/);
  // Private, and with all that is needed to repair it, but no picture.
  assert.equal(fs.statSync(path.join(dir, "mspaint/_data/desktop.json")).mode & 0o77, 0);
  const { text: copied } = await env.call("learn.copy");
  for (const want of ["Pencil", "Choose blue", '"steps"', '"ms"', "2 calls", "not blue"]) assert.ok(copied.includes(want), want);
  assert.ok(!/image|mine\.txt|my own words/.test(copied), "nothing of his other windows");
  assert.equal(env.model.state.images.length, 0);
  // Nobody but he starts it or sees it.
  await assert.rejects(env.host.call("pkm.desktop", "learn.start", { app: "Paint", limit: 100 }, undefined, { actor: "mcp:external/copilot:1" }), /only you/);
  await assert.rejects(env.host.call("pkm.desktop", "learn.get", {}, undefined, { actor: "mcp:external/copilot:1" }), /only the user/);
});

test("an open document of his is never used: Notepad that gives a tab in his window is left alone", { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Notepad", []);
  assert.deepEqual([env.s.state, env.s.calls], ["failed", 0]);
  assert.match(env.s.why, /open already/);
});

test("a calculator: the sum counts, not the buttons; the limit ends it before it is passed", { skip, timeout: 60_000 }, async t => {
  const sum = m => { const k = n => key(m, n); return text([{ name: "Multiply", area: "Calculate", role: "calculate", expect: "Multiplies.", steps: [{ press: k("Seven") }, { press: k("Multiply by") }, { press: k("Eight") }, { press: k("Equals") }], check: { text: "56" } },
    { name: "Wrong sum", area: "Calculate", expect: "Says 99.", steps: [{ press: k("Seven") }, { press: k("Equals") }], check: { text: "99" } }])(); };
  const env = await learn(t, "Calculator", [sum, () => assert.fail("no second call")], { usage: () => ({ inputTokens: 1, outputTokens: 1, copilotNanoAiu: 60e9 }) });
  assert.deepEqual([env.s.state, env.of], ["done", { Multiply: "proven", "Wrong sum": "partly" }], env.s.why);
  assert.equal(env.s.spent, 60);
});

test("his hand stops it, and it goes on with the same function when he lets go; Stop ends it at once and keeps what was learned", { skip, timeout: 60_000 }, async t => {
  let stopped = 0;
  const env = await learn(t, "Paint", [m => text(Array.from({ length: 40 }, (_, i) => i).map(n => ({ name: `Line ${n}`, area: "Draw", expect: "A line.", steps: [{ press: key(m, "Pencil") }, DRAG], check: { ink: "line" } })))()], { during: async ({ call, helper, until, taskId }) => {
    const proven = async n => { for (const end = Date.now() + 20_000; Date.now() < end;) { const s = (await call("learn.get")).session; if (s.items.filter(i => i.state === "proven").length >= n) return; await new Promise(r => setTimeout(r, 20)); } };
    await proven(1);
    await helper().request("sim.physical", { kind: "mouse" });
    await until(taskId, x => x.state === "paused");
    await until(taskId, x => x.state === "running", 20_000);
    await proven(3);
    stopped = Date.now(); await call("learn.stop");
  } });
  assert.equal(env.s.state, "stopped");
  assert.ok(Date.now() - stopped < 5000);
  const n = Object.values(env.of).filter(s => s === "proven").length;
  assert.ok(n >= 3 && n < 40, JSON.stringify(env.of));
  assert.equal((await env.call("learn.get")).manuals[0].functions.filter(f => f.state === "proven").length, n);
});

test("what is never pressed, whatever a plan says; and where ink has to be", () => {
  for (const n of ["Save", "Save as…", "Print", "Share", "Delete", "Sign in", "Buy now", "Settings", "Image Creator", "Set as desktop background", "发送", "另存为", "删除", "登录", "设置", "", "Open recent"]) assert.equal(mayPress(n), false, n);
  for (const n of ["Pencil", "Red", "Undo", "Eraser", "Shapes", "File", "Fill", "View", "铅笔", "橡皮擦", "Rotate"]) assert.equal(mayPress(n), true, n);
  for (const k of ["Ctrl+S", "Ctrl+Shift+S", "Alt+F4", "Win+R", "Ctrl+P", "Ctrl+W", "F12", "Shift+Delete", "Ctrl+Enter", "Control + O", "nonsense", ""]) assert.equal(mayKey(k), false, k);
  for (const k of ["Ctrl+Z", "Ctrl+Y", "Esc", "B", "Ctrl+Plus"]) assert.equal(mayKey(k), true, k);
  const oval = wanted("ellipse", [[.2, .2], [.6, .6]]);
  assert.ok(oval.ink.every(([x, y]) => Math.abs(Math.hypot(x - .4, y - .4) - .2) < 1e-9) && oval.bare.some(([x]) => x < .25));
  const r = readPlans('x {"functions":[{"name":"A","steps":[{"press":"k1"}],"check":{"text":56}},{"name":"a","steps":[]},{"name":"B","steps":[{"delete":"all"}],"check":{"text":"x"}},{"name":"C","steps":[{"key":"B"}],"check":{"believe":true}}]} y');
  assert.deepEqual([r.plans.map(p => p.name), r.bare.map(p => p.name), r.odd.length], [["A"], ["B", "C"], 2]);
  assert.match(readPlans("sorry").odd[0], /no JSON/);
});
