// "Learn a program" on the fake desktop: the real helper, a scripted model. A function is proven only when the program really did it; what lies, is missing or is
// forbidden never is; his document stays as it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { attempts, fromTask, mask, maskAll, mayKey, mayPress, readPlans, wanted } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, text = functions => () => ({ text: `Here:\n${JSON.stringify({ about: "A program to draw.", functions })}` });
const key = (messages, name) => { const all = messages.map(m => typeof m.content === "string" ? m.content : "").join("\n"), l = all.split("\n").find(x => x.includes(` "${name}"`) && /^k\d+ /.test(x)); assert.ok(l, `${name} is in the list`); return l.split(" ")[0]; };
async function learn(t, app, script, { limit = 10, usage, scene = {}, during } = {}) {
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
  assert.deepEqual(env.of, { "Draw a free line": "proven", "Choose red": "proven", "Choose blue": "partly", "Pick a colour": "partly", Fill: "proven", Undo: "proven", Magnify: "partly", "Save it": "not-tried", "Draw text": "expected" });
  assert.deepEqual([env.s.calls, env.s.spent, env.s.limit], [2, .4, 10]);
  assert.match(env.s.items[0].saw, /13 of 13 places on the way have ink, 0 of 6 beside it/);
  const { manuals } = await env.call("learn.get"), [m] = manuals, line = m.functions.find(f => f.name === "Draw a free line");
  assert.deepEqual([m.name, m.functions.length, line.proof.saw.includes("13 of 13"), line.labels], ["Paint", 9, true, ["画线"]]);
  const dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), md = f => fs.readFileSync(path.join(dir, "mspaint", f), "utf8");
  assert.match(md("manual.md"), /- \[x\] \[Undo\]\(edit\/undo\.md\).*\n[\s\S]*- \[\/\] \[Magnify\]/);
  assert.match(md("draw/draw-a-free-line.md"), /1\. Press \*\*Pencil\*\* \(button\)\n2\. Drag on the paper .*\n\nCheck: a straight line between both ends/);
  // Private, and with all that is needed to repair it, but no picture.
  assert.equal(fs.statSync(path.join(dir, "mspaint/_data/desktop.json")).mode & 0o77, 0);
  const { text: copied } = await env.call("learn.copy");
  for (const want of ["Pencil", "Choose blue", '"steps"', '"ms"', "2 calls", "not blue"]) assert.ok(copied.includes(want), want);
  assert.ok(!/data:image|mine\.txt|my own words/.test(copied), "nothing of his other windows");
  assert.equal(env.model.state.images.length, 0);
  // Nobody but he starts it or sees it.
  await assert.rejects(env.host.call("pkm.desktop", "learn.start", { app: "Paint", limit: 100 }, undefined, { actor: "mcp:external/copilot:1" }), /only you/);
  await assert.rejects(env.host.call("pkm.desktop", "learn.get", {}, undefined, { actor: "mcp:external/copilot:1" }), /only the user/);

  // It stands under "Attempts" with what it cost, once and not a second time as its task; and as the tree of its program with what it did.
  const listed = async () => (await env.call("known.list")).attempts, [run, ...none] = await listed();
  assert.deepEqual([none.length, run.kind, run.app, run.program, run.state, run.tried, run.proven, run.of, run.nano], [0, "own", "mspaint", "Paint", "done", 8, 4, 9, 4e8]);
  const { tree, session } = await env.call("tried.get", { id: run.id }), fn = id => tree.children.flatMap(a => a.children).find(f => f.id === `mspaint/${id}`), stage = (f, n) => f.stages.find(s => s.stage === n)?.state;
  assert.equal(session.log, undefined);
  assert.deepEqual(fn("draw/draw-a-free-line").stages.map(s => [s.stage, s.state]), [["where", "proven"], ["use", "proven"], ["result", "proven"], ["undo", "proven"]], "it was taken back when it was tried, and that was seen");
  assert.deepEqual([fn("draw/draw-a-free-line").run.is, fn("file/save-it").run.say.is, fn("draw/draw-text").run.is], ["added", "mayHarm", "next"]);
  assert.deepEqual([stage(fn("colour/choose-blue"), "where"), stage(fn("colour/choose-blue"), "use")], ["proven", "said"]);
  const buttons = tree.children.at(-1);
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

// What a recording of his Paint (11.2611, 2026-12-30) told: pictures without a name on the buttons, a button that is half a list, a cover over the window, sliders.
test("the control tree of the real Paint: tools are pressed through their pictures, the brushes' list is found at its edge, a slider makes the line wider and goes back, and nothing is saved", { skip, timeout: 120_000 }, async t => {
  let asked = "";
  const env = await learn(t, "Paint", [m => { asked = JSON.stringify(m); const k = n => key(m, n); return text([
    { name: "Draw a free line", area: "Draw", role: "draw", expect: "Draws.", steps: [{ press: k("Pencil") }, DRAG], check: { ink: "line" } },
    { name: "Make the line wider", area: "Size", role: "size", expect: "A wider line.", steps: [{ press: k("Pencil") }, { set: k("Size"), to: .7 }, DRAG], check: { width: "more" } },
    { name: "Erase", area: "Draw", role: "erase", expect: "Takes ink away.", steps: [{ press: k("Pencil") }, DRAG, { press: k("Eraser") }, DRAG], check: { gone: true } },
    { name: "Draw with a marker", area: "Draw", expect: "Draws broad.", steps: [{ press: k("Marker") }, DRAG], check: { ink: "line" } },
    { name: "Choose red", area: "Colour", role: "colour", expect: "Red.", steps: [{ press: k("Pencil") }, { press: k("Red") }, DRAG], check: { ink: "line", colour: "red" } },
    { name: "The size does the colour", area: "Size", expect: "A lie.", steps: [{ press: k("Pencil") }, { press: k("Black") }, { set: k("Size"), to: .7 }, DRAG], check: { ink: "line", colour: "red" } },
    { name: "Draw a rectangle", area: "Draw", expect: "A box.", steps: [{ press: k("Rectangle") }, DRAG], check: { ink: "rectangle" } },
    { name: "Fill", area: "Draw", role: "fill", expect: "Fills.", steps: [{ press: k("Rectangle") }, DRAG, { press: k("Fill") }, { point: [.35, .45] }], check: { ink: "area" } },
    { name: "Zoom in", area: "View", role: "zoom", expect: "Shows it larger.", steps: [{ press: k("Zoom in") }], check: { value: k("Zoom"), is: "more" } },
    { name: "Draw after the zoom", area: "Draw", expect: "Draws.", steps: [{ press: k("Pencil") }, { drag: [[.2, .6], [.5, .3]] }], check: { ink: "line" } },
    // Both came from a real model: the slider made it wide, not the crayon; and what was typed stood behind the old text.
    { name: "Draw with a crayon", area: "Draw", expect: "Broad.", steps: [{ press: k("Crayon") }, { set: k("Size"), to: .9 }, DRAG], check: { width: "more" } },
    { name: "Type a zoom", area: "View", expect: "Sets it.", steps: [{ press: k("Zoom") }, { type: "200" }], check: { text: "200", in: k("Zoom") } },
    { name: "Make stickers", area: "Draw", expect: "Asks a service.", steps: [{ press: k("Generate stickers") }], check: { opens: "x" } },
  ])(); }, m => text([])()], { scene: { real: true } });
  assert.equal(env.s.state, "done", env.s.why);
  const { text: all } = await env.call("learn.copy"), tried = JSON.parse(all.slice(all.indexOf("\n{"))).log.filter(x => x.what === "tried");
  if (process.env.SHOW) console.log(tried.map(x => `${x.name}: ${x.verdict} | ${x.before} | ${x.saw} | ${x.why ?? ""} | ${x.back} | ${x.ms}`).join("\n"));
  assert.deepEqual(env.of, { "Draw a free line": "proven", "Make the line wider": "proven", Erase: "proven", "Draw with a marker": "proven", "Choose red": "proven", "The size does the colour": "partly", "Draw a rectangle": "proven", Fill: "proven", "Zoom in": "proven", "Draw after the zoom": "proven", "Draw with a crayon": "partly", "Type a zoom": "partly", "Make stickers": "not-tried" }, JSON.stringify(env.s.items, null, 1));
  assert.match(env.s.items[1].saw, /the line is \d\d px wide, \d px without this/);
  assert.match(asked, /slider \\"Size\\" #|slider \\"Size\\" =\\"5 pixels\\"/);
  const { windows, log = [] } = await env.helper().request("sim.state"), did = JSON.stringify([windows, log]);
  assert.ok(!/NEVER/.test(did), did.match(/NEVER.{30}/)?.[0]);
  // The first line is no proof of the pencil, as the brush draws it too: another tool makes the difference.
  assert.match(tried[0].before, /with “\w[\w ]*” instead it does not come out/);
  // His mail stands on a button: neither a model nor Copy result gets it.
  for (const x of [asked, all]) { assert.ok(!/sam\.example/.test(x)); assert.match(x, /‹name›/); }
  assert.ok(tried.every(x => !/ not$|^not$/.test(x.back)), JSON.stringify(tried.map(x => x.back)));
});

test("a point says nothing of what is there: the buttons are pressed by the program's own interface, and that is said; every refusal says what was at the point", { skip, timeout: 90_000 }, async t => {
  const env = await learn(t, "Paint", [m => { const k = n => key(m, n); return text([
    { name: "Draw a line", area: "Draw", expect: "Draws.", steps: [{ press: k("Pencil") }, DRAG], check: { ink: "line" } },
    { name: "Choose red", area: "Colour", expect: "Red.", steps: [{ press: k("Pencil") }, { press: k("Red") }, DRAG], check: { ink: "line", colour: "red" } }])(); }, () => text([])()], { scene: { real: true, dumb: true } });
  assert.deepEqual(env.of, { "Draw a line": "proven", "Choose red": "proven" }, JSON.stringify(env.s.items));
  const { text: all } = await env.call("learn.copy"), log = JSON.parse(all.slice(all.indexOf("\n{"))).log, no = log.find(x => x.what === "refused" && x.of === "Pencil");
  assert.deepEqual([no.of, no.id, no.there.app, no.windows.length], ["Pencil", "PencilTool", "mspaint.exe", 1]);
  assert.match(log.find(x => x.what === "tried").note, /own interface, not by the mouse: .*Pencil/);
});

test("the text tool leaves a box and a sheet over the window: it is taken away before the next trial, and a refused try is no result", { skip, timeout: 90_000 }, async t => {
  const env = await learn(t, "Paint", [m => { const k = n => key(m, n); return text([
    { name: "Write", area: "Text", expect: "Writes.", steps: [{ press: k("Text") }, DRAG], check: { opens: "Bold" } },
    { name: "Draw a line", area: "Draw", expect: "Draws.", steps: [{ press: k("Pencil") }, DRAG], check: { ink: "line" } },
    { name: "Fill", area: "Draw", expect: "Fills.", steps: [{ press: k("Rectangle") }, DRAG, { press: k("Fill") }, { point: [.35, .45] }], check: { ink: "area" } }])(); }, () => text([])()], { scene: { real: true, boxes: true } });
  assert.deepEqual(env.of, { Write: "proven", "Draw a line": "proven", Fill: "proven" }, JSON.stringify(env.s.items));
});

test("nothing can be pressed: it stops at the second time, asks no model again, and leaves in the manual where things are and no claim", { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Calculator", [m => text(["Seven", "Eight", "Nine", "Zero"].map(n => ({ name: `Use ${n}`, area: "Draw", expect: "x", steps: [{ press: key(m, n) }, DRAG], check: { ink: "line" } })))(), () => assert.fail("no second call")]);
  assert.equal(env.s.state, "failed");
  assert.match(env.s.why, /twice for the same reason/);
  assert.deepEqual(Object.values(env.of), ["blocked", "blocked", "expected", "expected"]);
  // What the look found stays: it says where things are, and no trial is needed for that.
  const [m] = (await env.call("learn.get")).manuals;
  assert.equal(m.places.find(g => g.names.includes("Seven")).menu, false);
  // And the plans, for the next run; nothing is claimed of them.
  assert.ok(m.functions.length === 4 && m.functions.every(f => f.state === "new" && !f.why && !f.steps.length && !f.proof));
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

test("an open document of his is never used: Notepad that gives a tab in his window is left alone", { skip, timeout: 60_000 }, async t => {
  const env = await learn(t, "Notepad", []);
  assert.deepEqual([env.s.state, env.s.calls], ["failed", 0]);
  assert.match(env.s.why, /open already/);
});

test("a calculator: the sum counts, not the buttons; the limit ends it before it is passed", { skip, timeout: 60_000 }, async t => {
  const sum = m => { const k = n => key(m, n); return text([{ name: "Multiply", area: "Calculate", role: "calculate", expect: "Multiplies.", steps: [{ press: k("Seven") }, { press: k("Multiply by") }, { press: k("Eight") }, { press: k("Equals") }], check: { text: "56" } },
    { name: "Wrong sum", area: "Calculate", expect: "Says 99.", steps: [{ press: k("Seven") }, { press: k("Equals") }], check: { text: "99" } }])(); };
  const env = await learn(t, "Calculator", [sum, () => assert.fail("no second call")], { limit: 100, usage: () => ({ inputTokens: 1, outputTokens: 1, copilotNanoAiu: 60e9 }) });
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

test("what tells who he is or what his files are called does not go out", () => {
  for (const [is, want] of [["Signed in as sam@mail.example", "Signed in as ‹name›"], ["Account manager for Sam Example", "Account manager for ‹name›"], ["帐户：山姆", "帐户： ‹name›"], ["My tax 2026.png", "‹file›.png"], ["Recent: C:\\Users\\sam\\a.txt", "Recent: ‹path›"], ["Pencil", "Pencil"], ["2304 × 1296px", "2304 × 1296px"], ["Draw a line, 0.5 wide", "Draw a line, 0.5 wide"], ["Color 1: Black", "Color 1: Black"]]) assert.equal(mask(is), want);
  assert.deepEqual(maskAll({ role: "window", name: "Letter to Ann - Paint" }), { role: "window", name: "‹title› - Paint" });
});
