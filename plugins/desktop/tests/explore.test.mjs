// "Learn a program" on the fake desktop: the real helper, a scripted model. A function is proven only when the program really did it; what lies, is missing or is
// forbidden never is; his document stays as it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { attempts, fromTask, mask, maskAll, mayKey, mayPress, readPlans, wanted } from "../dist/index.js";
import { DRAG, key, learn, text, USER } from "./support/learn.mjs";
import { setup, skip } from "./support/session.mjs";


describe("learn a program", { concurrency: 4 }, () => {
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
  const env = await learn(t, "Paint", [m => text(plans(m))()], { usage: () => ({ inputTokens: 3000, outputTokens: 900, copilotNanoAiu: 2e8 }) });
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual(env.of, { "Draw a free line": "proven", "Choose red": "proven", "Choose blue": "partly", "Pick a colour": "partly", Fill: "proven", Undo: "proven", Magnify: "partly", "Save it": "not-tried", "Draw text": "expected" });
  assert.deepEqual([env.s.calls, env.s.spent, env.s.limit > 9], [env.s.calls, Math.round(env.s.calls * 2) / 10, true]);
  assert.match(env.s.items[0].saw, /^line 19\d × 10\d px, black/);
  const { manuals } = await env.call("learn.get"), [m] = manuals, line = m.functions.find(f => f.name === "Draw a free line");
  assert.deepEqual([m.name, m.functions.length, line.proof.saw.startsWith("line 19"), line.labels], ["Paint", 9, true, ["画线"]]);
  const dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), md = f => fs.readFileSync(path.join(dir, "mspaint", f), "utf8");
  assert.match(md("manual.md"), /- \[x\] \[Undo\]\(edit\/undo\.md\).*\n[\s\S]*- \[\/\] \[Magnify\]/);
  assert.match(md("draw/draw-a-free-line.md"), /1\. Press \*\*Pencil\*\* \(button\)\n2\. Drag on the paper .*\n\nCheck: a straight line between both ends/);
  // Private, and with all that is needed to repair it, but no picture.
  assert.equal(fs.statSync(path.join(dir, "mspaint/_data/desktop.json")).mode & 0o77, 0);
  const { text: copied } = await env.call("learn.copy");
  const { time } = env.s, parts = ["model", "waits", "elements", "pictures", "hands", "idle"].reduce((n, k) => n + time[k], 0);
  assert.ok(Math.abs(parts - time.all) < 1, `every second is in one part: ${JSON.stringify(time)}`);
  assert.ok(time.by.do.hands[1] > 0 && time.judging > 0 && time.cleaning > 0, JSON.stringify(time.by));
  assert.match(copied, /^Time [\d.]+ s: model alone /m);
  for (const want of ["Pencil", "Choose blue", '"steps"', '"ms"', " calls, ", "not blue"]) assert.ok(copied.includes(want), want);
  assert.ok(!/data:image|mine\.txt|my own words/.test(copied), "nothing of his other windows");
  assert.equal(env.model.state.images.length, 0);
  // Nobody but he starts it or sees it.
  await assert.rejects(env.host.call("pkm.desktop", "learn.start", { app: "Paint", limit: 100 }, undefined, { actor: "mcp:external/copilot:1" }), /only you/);
  await assert.rejects(env.host.call("pkm.desktop", "learn.get", {}, undefined, { actor: "mcp:external/copilot:1" }), /only the user/);

  // It stands under "Attempts" with what it cost, once and not a second time as its task; and as the tree of its program with what it did.
  const listed = async () => (await env.call("known.list")).attempts, [run, ...none] = await listed();
  assert.deepEqual([none.length, run.kind, run.app, run.program, run.state, run.tried, run.proven, run.of, run.nano], [0, "own", "mspaint", "Paint", "done", 8, 4, 9, Math.round(env.s.spent * 1e9)]);
  const { tree, session } = await env.call("tried.get", { id: run.id }), fn = id => tree.children.flatMap(a => a.children).find(f => f.id === `mspaint/${id}`), stage = (f, n) => f.stages.find(s => s.stage === n)?.state;
  assert.equal(session.log, undefined);
  assert.deepEqual(fn("draw/draw-a-free-line").stages.map(s => [s.stage, s.state]), [["where", "proven"], ["use", "proven"], ["result", "proven"], ["undo", "proven"]], "it was taken back when it was tried, and that was seen");
  assert.deepEqual([fn("draw/draw-a-free-line").run.is, fn("file/save-it").run.say.is, fn("draw/draw-text").run.is], ["added", "mayHarm", "next"]);
  assert.deepEqual([stage(fn("colour/choose-blue"), "where"), stage(fn("colour/choose-blue"), "use")], ["proven", "said"]);
  const buttons = tree.children.find(c => c.id === "mspaint/#seen");
  assert.ok(buttons.id === "mspaint/#seen" && buttons.children.flatMap(c => c.also).includes("Eraser") && !buttons.children.flatMap(c => c.also).includes("Pencil"), "seen, and part of no function yet");

  // His own caution stands first in the function and in its text, as his; changed and taken away by him only.
  const care = (was, now, more = { fn: "draw/draw-a-free-line" }) => env.call("known.care", { app: "mspaint", ...more, was, now }), cautions = async () => (await env.call("learn.get")).manuals[0].functions.find(f => f.name === "Draw a free line").cautions;
  await care(null, { kind: "loses", text: "Covers what is below" });
  assert.deepEqual(await cautions(), [{ text: "Covers what is below", by: "you", kind: "loses" }]);
  assert.match(md("draw/draw-a-free-line.md"), /## Cautions\n\n- \[loses\] Covers what is below/);
  await care(null, { text: "Slow with large pictures" }, { area: "Draw" });
  assert.match(md("manual.md"), /- Draw: Slow with large pictures/);
  assert.equal((await env.call("known.list")).trees[0].children.find(a => a.name === "Draw").warns, 2, "folded, the area shows both");
  await care("Covers what is below", null);
  assert.deepEqual(await cautions(), []);
  await assert.rejects(care("Covers what is below", null), /no longer there/);
  await assert.rejects(env.host.call("pkm.desktop", "known.care", { app: "mspaint", was: null, now: { text: "x" } }, undefined, { actor: "mcp:external/copilot:1" }), /only you/);

  // Deleted with its task, and back again.
  const { undo } = await env.call("tried.delete", { ids: [run.id] });
  assert.deepEqual(await listed(), []);
  assert.equal((await env.call("known.list")).trees.length, 1, "the manual stays");
  await env.call("tried.undo", { undo });
  assert.deepEqual((await listed()).map(a => a.id), [run.id]);
  // Of a run before runs were kept only the task is left: it is read from its steps.
  fs.rmSync(path.join(env.host.dataDir("pkm.desktop"), "learn-runs"), { recursive: true });
  const [old] = (await env.call("known.list")).attempts.filter(a => a.kind === "own");
  assert.deepEqual([old.app, old.tried, old.proven], ["mspaint", 8, 4]);
});

test("a run that ended with PKM in the middle, and one of an older version of which only the task is left", () => {
  const steps = [["Paint: Draw a line", "completed"], ["Paint: Fill", "failed", "stale-target: Fill is no longer there"], ["Paint: Fill", "failed", "stale-target: Fill is no longer there"]].map(([intent, status, error], n) => ({ n, at: n, intent, actions: ["explore"], status, ...(error ? { error } : {}) }));
  const task = { id: "t1", goal: "Learn Paint", state: "failed", reason: "PKM could not do its steps, twice for the same reason: stale-target: Fill is no longer there. It stopped.", createdAt: 5, endedAt: 9, apps: ["mspaint.exe"], steps, usage: { copilotNanoAiu: 7, calls: 1 } }, run = fromTask(task);
  assert.deepEqual(run.items.map(i => [i.name, i.state, i.tries]), [["Draw a line", "proven", 1], ["Fill", "blocked", 2]]);
  const [a] = attempts({ sessions: [], recordings: [], tasks: [task, { ...task, id: "t2", steps: [] }], name: () => "Paint" });
  assert.deepEqual([a.id, a.kind, a.state, a.say, a.nano, a.proven, a.of], ["task:t1", "own", "failed", { is: "covered", name: "Fill", twice: true }, 7, 1, 2]);
});

test("plans that can't be carried out: each is said to be so, it goes on, and the manual says where things are and claims nothing", { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Calculator", [m => text(["Seven", "Eight", "Nine", "Zero"].map(n => ({ name: `Use ${n}`, area: "Draw", expect: "x", steps: [{ press: key(m, n) }, DRAG], check: { ink: "line" } })))()]);
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual(Object.values(env.of), ["blocked", "blocked", "blocked", "blocked"]);
  // What the look found stays: it says where things are, and no trial is needed for that.
  const [m] = (await env.call("learn.get")).manuals;
  assert.equal(m.places.find(g => g.names.includes("Seven")).menu, false);
  // And the plans, for the next run; nothing is claimed of them.
  assert.ok(m.functions.length === 4 && m.functions.every(f => f.state === "new" && !f.steps.length && !f.proof));
  assert.match(fs.readFileSync(path.join(env.host.dataDir("pkm.desktop"), "user-manuals/calculatorapp/manual.md"), "utf8"), /## Where things are[\s\S]*Seven/);
});

test("what a version before wrote when it could press nothing is taken out; proven functions and what he showed stay", { skip, timeout: 60_000 }, async t => {
  const env = await setup(t, [], {}), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), f = (name, more) => ({ id: `draw/${name}`, name, area: "Draw", labels: [], sentence: "", steps: ["x"], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, state: "partly", ...more });
  const put = (app, functions) => { fs.mkdirSync(path.join(dir, app, "_data"), { recursive: true }); fs.mkdirSync(path.join(dir, app, "draw"), { recursive: true }); fs.writeFileSync(path.join(dir, app, "_data/desktop.json"), JSON.stringify({ app, name: app, match: [], at: 1, about: "", cautions: [], functions, data: app === "other" ? { elements: [{ k: "k1", role: "button", name: "Pencil", group: "Tools" }, { k: "k2", role: "button", name: "Signed in as sam@mail.example" }, { k: "k3", role: "menu item", name: "File" }, { k: "k4", role: "menu item", name: "Rotate", via: "k3" }] } : {} })); for (const x of functions) fs.writeFileSync(path.join(dir, app, `${x.id}.md`), "x"); };
  const bad = f("line", { why: "Tried, not seen: stale-target: Pencil is no longer there" });
  put("mspaint", [bad, f("zoom", { why: "“125%” stands nowhere" }), f("erase", { by: "you" })]); put("other", [bad]); put("third", [f("undo", { why: "“x” stands nowhere" })]);
  const { manuals } = await env.host.call("pkm.desktop", "learn.get", {}, undefined, USER);
  assert.deepEqual(manuals.map(m => [m.app, m.functions.map(x => x.name)]).sort(), [["mspaint", ["erase"]], ["other", []], ["third", ["undo"]]]);
  assert.deepEqual(manuals.find(m => m.app === "other").places, [{ name: "Tools", menu: false, names: ["Pencil"] }, { name: "", menu: false, names: ["Signed in as ‹name›", "File"] }, { name: "File", menu: true, names: ["Rotate"] }]);
  assert.deepEqual([fs.existsSync(path.join(dir, "mspaint/draw/line.md")), fs.existsSync(path.join(dir, "mspaint/draw/erase.md")), fs.existsSync(path.join(dir, "other/draw/line.md"))], [false, true, false]);
});

for (const [how, scene, his] of [["his text is open in it", {}, 1], ["it comes up with the text of the last time", { alone: true, restores: true }, 1]]) test(`Notepad, ${how}: PKM learns in an empty tab of its own, and his text stays as it was`, { skip, timeout: 60_000 }, async t => {
  let asked = "";
  const env = await learn(t, "Notepad", [m => { asked = JSON.stringify(m); return text([
    { name: "Write", area: "Text", expect: "It stands there.", steps: [{ type: "Good morning" }], check: { text: "Good morning" } },
    // It goes to his text and would empty it: the first key brings another tab to the front, and there it ends.
    { name: "Clear all", area: "Text", expect: "Nothing is left.", steps: [{ key: "Ctrl+1" }, { key: "Ctrl+A" }, { key: "Delete" }], check: { gone: true } },
    { name: "Write again", area: "Text", expect: "It stands there.", steps: [{ type: "Good evening" }], check: { text: "Good evening" } },
  ])(); }], { scene: { note: true, ...scene } });
  assert.equal(env.s.state, "done", env.s.why);
  assert.deepEqual([env.of.Write, env.of["Write again"]], ["proven", "proven"], JSON.stringify(env.s.items));
  assert.notEqual(env.of["Clear all"], "proven");
  const tabs = (await env.helper().request("sim.state")).tabs;
  assert.deepEqual([tabs[0], tabs.filter(x => x[1]).length], [["mine.txt", "my own words"], his], `his is there, and nothing of PKM's is left: ${JSON.stringify(tabs)}`);
  const told = asked + JSON.stringify(env.s) + (await env.call("learn.copy")).text, his_ = /.{0,120}(mine\.txt|my own words).{0,60}/.exec(told);
  assert.ok(!his_, `neither its name nor its words are told to anybody: ${his_?.[0]}`);
});

test("a calculator: the sum counts, not the buttons; the limit ends it before it is passed", { skip, timeout: 60_000 }, async t => {
  const sum = m => { const k = n => key(m, n); return text([{ name: "Multiply", area: "Calculate", role: "calculate", expect: "Multiplies.", steps: [{ press: k("Seven") }, { press: k("Multiply by") }, { press: k("Eight") }, { press: k("Equals") }], check: { text: "56" } },
    { name: "Wrong sum", area: "Calculate", expect: "Says 99.", steps: [{ press: k("Seven") }, { press: k("Equals") }], check: { text: "99" } }])(); };
  const env = await learn(t, "Calculator", [sum, () => assert.fail("no second call")], { limit: 100, usage: () => ({ inputTokens: 1, outputTokens: 1, copilotNanoAiu: 60e9 }) });
  assert.deepEqual([env.s.state, env.s.why, env.of], ["stopped", "limit", { Multiply: "proven", "Wrong sum": "partly" }], env.s.why);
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
  for (const k of ["Ctrl+Z", "Ctrl+Y", "Esc", "B", "Ctrl+Plus", "Ctrl++", "Ctrl + -"]) assert.equal(mayKey(k), true, k);
  const oval = wanted("ellipse", [[.2, .2], [.6, .6]]);
  assert.ok(oval.ink.every(([x, y]) => Math.abs(Math.hypot(x - .4, y - .4) - .2) < 1e-9) && oval.bare.some(([x]) => x < .25));
  const r = readPlans('x {"functions":[{"name":"A","steps":[{"press":"k1"}],"check":{"text":56}},{"name":"a","steps":[]},{"name":"B","steps":[{"delete":"all"}],"check":{"text":"x"}},{"name":"C","steps":[{"key":"B"}],"check":{"believe":true}}]} y');
  assert.deepEqual([r.plans.map(p => p.name), r.bare.map(p => p.name), r.odd.length], [["A"], ["B", "C"], 2]);
  assert.match(readPlans("sorry").odd[0], /no JSON/);
});

test("what tells who he is or what his files are called does not go out", () => {
  for (const [is, want] of [["Signed in as sam@mail.example", "Signed in as ‹name›"], ["Account manager for Sam Example", "Account manager for ‹name›"], ["帐户：山姆", "帐户： ‹name›"], ["My tax 2026.png", "‹file›.png"], ["Recent: C:\\Users\\sam\\a.txt", "Recent: ‹path›"], ["Pencil", "Pencil"], ["2304 × 1296px", "2304 × 1296px"], ["Draw a line, 0.5 wide", "Draw a line, 0.5 wide"], ["Color 1: Black", "Color 1: Black"]]) assert.equal(mask(is), want);
  assert.deepEqual(maskAll({ role: "window", name: "Letter to Ann - Paint" }), { role: "window", name: "‹title› - Paint" });
});
});
