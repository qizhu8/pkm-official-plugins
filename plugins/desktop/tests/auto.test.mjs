// What he types in the one box, for a program whose manual has proven functions: they are taken by themselves. The functions are those of his own Paint of
// 2026-12-30 as they were stored (fixtures/paint-2026-12-30.json: the numbers of the controls are of three different looks), on a fake Paint of Windows 11.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { landscape } from "./support/hills.mjs";
import { NO_OTHER, ordinaryTask } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";
import { wiki } from "./support/wiki.mjs";

const STORED = fs.readFileSync(new URL("./fixtures/paint-2026-12-30.json", import.meta.url), "utf8"), USER = { actor: "user:local", userAction: true }, parts = l => ({ text: JSON.stringify({ parts: l }) });
/** As the real model answered on 2026-12-31: red and blue are said, but nothing chooses them. */
const TWO = () => parts([{ name: "Red rectangle", do: "shapes/draw-a-rectangle-shape", at: [[[.25, .2], [.75, .5]]], colour: "red", shape: "rectangle" }, { name: "Blue line below the rectangle", do: "shapes/draw-a-straight-line", at: [[[.25, .7], [.75, .7]]], colour: "blue", shape: "line" }]);
const RED = "237,28,36", BLUE = "63,72,204", PLACES = [[.5, .2], [.25, .35], [.75, .35], [.5, .5], [.4, .7], [.6, .7]];
async function go(t, script, goal, { start = "page", scene = {}, answer = "allow", names, pick, during, ...more } = {}) {
  const env = await setup(t, script, { timing: { drawS: Number(process.env.DRAW ?? 12), showMs: 50 } }), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data");
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "desktop.json"), names ? JSON.stringify({ ...JSON.parse(STORED), data: { ...JSON.parse(STORED).data, names } }) : STORED);
  const call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER), taskId = start === "page" ? (await call("user.start", { goal, ...more })).taskId : (await env.start(goal, more)).taskId;
  await env.helper().request("sim.scene", { show: "basics", real: true, ...scene });
  if (pick) await env.helper().request("sim.scene", { show: "pick", path: pick });
  for (const end = Date.now() + 5000; Date.now() < end && (await env.helper().request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
  const { card } = (await env.helper().request("sim.state")).overlay;
  await env.click("grant", answer);
  const acted = during?.({ ...env, call, taskId }), r = await env.until(taskId, x => x.endedAt || x.request, 50_000);
  await acted;
  const ink = async () => (await env.helper().request("sim.paper", { at: PLACES })).map(c => c.join()), log = async () => JSON.parse((await call("loop.copy")).text);
  if (process.env.LOG) console.error(JSON.stringify((await log().catch(() => [])).map(l => ({ ...l, seen: undefined, said: undefined })), null, 0).slice(0, 2500));
  return { ...env, call, r, card, ink, log, calls: () => env.model.state.calls };
}
const LIBERTY = "In Paint: Draw a small picture of 'Liberty leads people'";
const photo = (t, seed) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "liberty.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(seed).png); return f; };
const RIGHT = [RED, RED, RED, RED, BLUE, BLUE];

test("what is open already, and what he does not want opened, is told from work that begins on a new sheet", () => {
  const r = goal => ordinaryTask({ kind: "task", goal });
  for (const g of ["Look at a picture of the window that I have open in the text editor now, do not open another one, and tell me which buttons are at its top.", "Which tabs are open in Notepad?", "看看开着的记事本里写了什么", "别再打开新的，告诉我画图里有什么", "Read it in Notepad without opening a new window"]) assert.equal(r(g), false, g);
  for (const g of ["Open Paint and draw a red circle", "In Notepad write a letter to open the season", "打开画图，画一个红色的圆", "Draw a flange in FreeCAD. Save it.", "Don't open with a greeting: write a short note in Notepad"]) assert.equal(r(g), true, g);
  for (const g of ["do not open another one", "Don't open a new window", "不要打开新的窗口", "别再开了"]) assert.match(g, NO_OTHER);
});

/** The card with this button: one question after the other, before anything begins. */
const nextCard = async (e, id) => { for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(r => setTimeout(r, 20))) { const c = (await e.helper().request("sim.state")).overlay?.card; if (c?.card === "grant" && c.buttons.some(b => b.id === id)) return c; } throw new Error(`no card with ${id}`); };
describe("a program with proven functions", { concurrency: 14 }, () => {
  test("his sentence, his box: one question to the model, every press is a proven one or the colour he said, none is wrong", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [TWO, () => assert.fail("a second question")], "In Paint: draw a red rectangle and below it a blue line");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual([await e.ink(), e.calls()], [RIGHT, 1]);
    const tried = (await e.log()).filter(l => l.what === "tried"), of = JSON.parse(STORED).data.elements, name = s => "press" in s ? of.find(x => x.k === s.press)?.name : "drag" in s ? "drag" : "?";
    assert.deepEqual(tried.map(l => [l.yes, l.steps.map(name)]), [[true, ["Red", "Rectangle", "drag"]], [true, ["Indigo", "Line", "drag"]]]);
    assert.deepEqual(e.r.trail.steps.map(s => [s.how, s.name, s.state, s.turns]), [["action", "Draw a rectangle shape", "done", []], ["action", "Draw a straight line", "done", []]]);
  });
  test("how thick, in px: measured once for each tool, a stroke each and taken back, set, and seen; the next time it is known", { skip, timeout: 60_000 }, async t => {
    const line = (name, y, width, colour, how = "shapes/draw-a-straight-line") => ({ name, do: how, at: [[[.2, y], [.8, y]]], colour, shape: "line", width });
    const e = await go(t, [() => parts([line("A thick red line", .2, 14, "red"), line("A thinner red line", .5, 4, "red"), line("A thin black stroke", .8, 2, "black", "tools/draw-a-freehand-stroke-with-the-pencil")]), () => assert.fail("a second question")], "In Paint: draw a thick red line, below it a thinner one, and a thin black stroke with the pencil");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    const log = await e.log(), wide = log.filter(l => l.what === "tried").map(l => [l.yes, Number(/(\d+) px broad/.exec(l.saw)?.[1])]);
    assert.ok(wide.every(([yes, px], i) => yes && Math.abs(px - [14, 4, 2][i]) <= [4, 2, 2][i]), JSON.stringify(wide));
    assert.deepEqual(log.filter(l => l.what === "widths").map(l => [l.tool, l.known.length]), [["line", 11], ["pencil", 11]]);
    const { data } = JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data/desktop.json"), "utf8"));
    assert.deepEqual([Object.keys(data.widths), data.widths.line[0].to < data.widths.line[7].to], [["line", "pencil"], true]);
    assert.deepEqual(await e.helper().request("sim.paper", { near: 0, at: [[.1, .4], [.3, .4], [.5, .4], [.9, .4]] }), Array(4).fill([255, 255, 255]), "what was tried is gone");
  });
  // A run on a real editor typed its answer into a new document and said "Done."
  for (const said of [{ needs: "looking" }, { parts: [], answer: "Save, Undo" }]) test(`a question about what is there is looked at and told, nothing is opened or typed (${Object.keys(said).join(", ")})`, { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => ({ text: JSON.stringify(said) }), () => ({ name: "done", arguments: { status: "done", summary: "Save, Undo and Redo are at its top." } })], "Which buttons does Paint have at its top?");
    assert.deepEqual([e.r.state, e.r.result?.summary, e.calls()], ["done", "Save, Undo and Redo are at its top.", 2], e.r.reason);
    assert.deepEqual((await e.helper().request("sim.state")).log.filter(l => /type|open/i.test(JSON.stringify(l))), []);
  });
  test("“do not open another one” binds: a model that opens one all the same is told no, and nothing opens", { skip, timeout: 60_000 }, async t => {
    let told = "";
    const e = await go(t, [() => act("Open a new one", [{ type: "open", app: "mspaint.exe" }]), m => { told = JSON.stringify(m.slice(-3)); return { name: "done", arguments: { status: "done", summary: "Save and Undo." } }; }], "Look at the window in Paint, do not open another one, and tell me its buttons");
    assert.match(told, /nothing else is to be opened/);
    assert.deepEqual([e.r.state, (await e.helper().request("sim.state")).log.filter(l => /open/i.test(JSON.stringify(l)))], ["done", []]);
  });
  test("an exam: with the manual only, nobody is asked, nothing is written down, and what the program shows at the end comes back", { skip, timeout: 60_000 }, async t => {
    const env = await setup(t, [TWO, () => assert.fail("a second question")]), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data"), file = path.join(dir, "desktop.json"), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, STORED);
    const { taskId } = await call("loop.start", { app: "Paint", goal: "Draw a red rectangle and below it a blue line", credits: 1, exam: true });
    await env.helper().request("sim.scene", { show: "basics", real: true }); await env.click("grant", "allow");
    const r = await env.until(taskId, x => x.endedAt, 50_000), said = JSON.parse((await call("loop.copy")).text).find(l => l.what === "examined");
    assert.deepEqual([r.state, said?.status, said?.parts.map(p => [p.state, p.use[0]])], ["done", "done", [["done", "shapes/draw-a-rectangle-shape"], ["done", "shapes/draw-a-straight-line"]]], r.reason);
    assert.ok(said.now.some(t => t.name === "Rectangle") && said.ms > 0);
    const { data } = JSON.parse(fs.readFileSync(file, "utf8")); assert.equal(data.tasks, JSON.parse(STORED).data.tasks, "not written down");
  });
  test("he calls the program by a name of his own", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [TWO, () => assert.fail("a second question")], "In Bilder: draw a red rectangle and below it a blue line", { names: ["Bilder"] });
    assert.deepEqual([e.r.state, await e.ink(), e.calls()], ["done", RIGHT, 1], e.r.result?.summary ?? e.r.reason);
  });
  test("an agent's desktop_task and PKM Chat take the same way; no program is named, but the model opens it", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => act("Open Paint", [{ type: "open", app: "mspaint" }]), TWO, () => assert.fail("a third question")], "Draw a red rectangle and below it a blue line", { start: "agent" });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual([await e.ink(), e.calls()], [RIGHT, 2]);
  });
  test("what the manual cannot do goes on as in any task, with what is done said, in the same window and with the same permission", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => parts([TWO().text && JSON.parse(TWO().text).parts[0], { name: "Write a greeting", steps: [], look: [] }]), m => { assert.match(JSON.stringify(m), /Goal: In Paint/); return { name: "done", arguments: { status: "failed", summary: "It cannot write." } }; }], "In Paint: draw a red rectangle and write a greeting");
    assert.deepEqual([e.r.state, e.calls()], ["failed", 2], e.r.result?.summary);
    assert.ok(!e.r.trail.asks, "nobody was asked by the first way");
  });
  test("a picture that is open already is looked at, not drawn over by plan; a table, a page or another program are no task for it", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [m => { assert.match(JSON.stringify(m), /Goal: In Paint: make this picture smaller/); return { name: "done", arguments: { status: "failed", summary: "no" } }; }], "In Paint: make this picture smaller");
    assert.equal(e.calls(), 1);
    const other = await go(t, [m => { assert.match(JSON.stringify(m), /Goal: Open the painting folder/); return { name: "done", arguments: { status: "failed", summary: "no" } }; }], "Open the painting folder");
    assert.equal(other.calls(), 1);
  });
  test("a painting: said on the card before anything is done, with one question to the model; Cancel costs nothing more", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => ({ text: '{"needs": "picture", "subject": "Liberty Leading the People"}' }), () => assert.fail("a second question")], LIBERTY, { answer: "deny" });
    assert.match(JSON.stringify(e.card.rows), /“Liberty Leading the People” needs a picture to go by/);
    assert.deepEqual(e.card.buttons.map(b => b.id), ["allow:give:find", "allow:own", "allow:sketch", "deny"]);
    assert.deepEqual([e.r.state, e.calls(), e.r.trail?.steps.length ?? 0], ["denied", 1, 0]);
    assert.equal(e.r.steps.length, 0);
  });
  test("he gives a picture: it is drawn from it, and what came of it is read from the paper", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => ({ text: '{"needs": "picture", "subject": "Liberty", "style": "dots"}' }), () => assert.fail("a second question")], LIBERTY, { answer: "allow:own", pick: process.env.PICK ?? photo(t, 7), during: async e => { await nextCard(e, "allow:give:file"); await e.click("grant", "allow:give:file"); } });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.match(e.r.result.summary, /^The picture is drawn: \d+ of \d+ % possible with the colours of Paint\.$/);
    assert.equal(e.calls(), 1);
  });
  test("his sentence, and Find: looked up after his click only, the picture is shown with its maker, drawn after his Yes; the list names the Action with its run", { skip, timeout: 60_000 }, async t => {
    const w = wiki(), was = globalThis.fetch; globalThis.fetch = w.get; t.after(() => { globalThis.fetch = was; });
    const e = await go(t, [() => { assert.equal(w.asked.length, 0); return { text: '{"needs": "picture", "subject": "Liberty Leading the People", "style": "dots"}' }; }, () => ({ text: '{"best": [1]}' }), () => assert.fail("a third question")], LIBERTY, { answer: "allow:give:find", during: async e => {
      const r = await e.until(e.taskId, x => x.trail?.asks || x.endedAt, 20_000);
      assert.equal(r.trail?.asks?.text, "“Liberty Leading the People”, Eugène Delacroix. Draw this one?", r.result?.summary);
      assert.deepEqual([r.trail.asks.buttons.map(b => b.id), r.steps.length], [["yes", "next", "sketch"], 0]);
      assert.ok((await e.helper().request("sim.state")).overlay.picture, "the picture itself is shown");
      await e.call("trail.answer", { taskId: e.taskId, ask: r.trail.asks.id, button: "yes" });
    } });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.match(e.r.result.summary, /^The picture is drawn: \d+ of \d+ % possible/);
    assert.deepEqual(e.r.trail.steps.map(s => [s.how, s.name, s.state, s.run?.length]), [["action", "Draw in colour", "done", 36]]);
  });
  test("only a simple sketch: its parts are named; looked at once after two of them, and what goes wrong is asked", { skip, timeout: 60_000 }, async t => {
    const part = (name, y, colour) => ({ name, do: "shapes/draw-a-rectangle-shape", at: [[[.3, y], [.7, y + .12]]], colour, shape: "rectangle" });
    const e = await go(t, [() => ({ text: '{"needs": "picture", "subject": "Liberty"}' }), m => { assert.match(JSON.stringify(m), /SIMPLE SKETCH/); return parts([part("The brown ground", .8, "brown"), part("The red flag", .1, "red"), part("A blue coat", .4, "blue"), part("A yellow dress", .6, "yellow")]); },
      m => { const said = JSON.stringify(m); assert.match(said, /Done: The brown ground; The red flag\. To come: A blue coat; A yellow dress/); assert.match(said, /"type":"image"/); return { text: '{"wrong": "the flag is upside down"}' }; }], LIBERTY, { answer: "allow:sketch", during: async e => {
      const r = await e.until(e.taskId, x => x.trail?.asks || x.endedAt, 40_000);
      assert.equal(r.trail.asks?.text, "It is not becoming “Liberty”: the flag is upside down", r.result?.summary);
      assert.equal(r.trail.steps.filter(s => s.state === "done").length, 2);
      await e.call("trail.answer", { taskId: e.taskId, ask: r.trail.asks.id, button: "go" });
    } });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.equal(e.r.result.summary, "All 4 parts are done. It is a simple sketch.");
    assert.deepEqual([e.calls(), e.r.trail.steps.map(s => s.words)], [3, ["The brown ground", "The red flag", "A blue coat", "A yellow dress"]]);
  });
  test("his proven Fill in another colour at another place, though the program calls it by an id that his manual does not know", { skip, timeout: 60_000 }, async t => {
    const fill = (name, a, b, colour) => ({ name, do: "tools/fill-a-closed-shape", at: [[a, b], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]], colour, shape: "rectangle" });
    const e = await go(t, [() => parts([fill("A red box", [.25, .2], [.75, .5], "red"), fill("A blue box", [.3, .6], [.7, .8], "blue")]), () => assert.fail("a second question")], "In Paint: a red box and below it a blue one, both filled");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual(e.r.trail.steps.map(s => [s.state, s.turns]), [["done", []], ["done", []]]);
    assert.deepEqual((await e.helper().request("sim.paper", { at: [[.6, .3], [.4, .65]] })).map(c => c.join()), [RED, BLUE]);
  });
  test("a slanted line: the handles of the line that is still chosen are no ink beside it", { skip, timeout: 60_000 }, async t => {
    const line = (name, a, b) => ({ name, do: "shapes/draw-a-straight-line", at: [[a, b]], colour: "red", shape: "line" });
    const e = await go(t, [() => parts([line("The left side of the roof", [.2, .5], [.375, .3]), line("The right side of the roof", [.375, .3], [.55, .5])])], "In Paint: a red roof");
    assert.deepEqual([e.r.state, e.r.trail.steps.map(s => [s.state, s.turns])], ["done", [["done", []], ["done", []]]], e.r.result?.summary);
  });
  test("white over a colour is seen; white on white paper is not claimed", { skip, timeout: 60_000 }, async t => {
    const fill = (name, a, b, colour) => ({ name, do: "tools/fill-a-closed-shape", at: [[a, b], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]], colour });
    const e = await go(t, [() => parts([fill("A blue sky", [.1, .1], [.9, .5], "blue"), fill("A white cloud", [.4, .2], [.6, .4], "white")])], "In Paint: a blue sky with a white cloud");
    assert.deepEqual([e.r.state, e.r.trail.steps.map(s => [s.state, s.turns])], ["done", [["done", []], ["done", []]]], e.r.result?.summary);
    const none = await go(t, [() => parts([fill("A white cloud", [.4, .2], [.6, .4], "white")]), () => ({ text: "{}" }), () => ({ name: "done", arguments: { status: "failed", summary: "no" } })], "In Paint: a white cloud");
    assert.equal(none.r.state, "failed");
  });
  test("the parts stand on the card, and that most of them are not known; what comes before a part that cannot be done is done", { skip, timeout: 60_000 }, async t => {
    const [red] = JSON.parse(TWO().text).parts, no = name => ({ name, steps: [], look: [] });
    const e = await go(t, [() => parts([red, no("Write a greeting"), no("Turn it")]), m => { assert.match(JSON.stringify(m), /Already done in Paint with[^"]*Red rectangle\. Still to do: Write a greeting; Turn it/); return { name: "done", arguments: { status: "failed", summary: "It cannot write." } }; }], "In Paint: draw a red rectangle, write a greeting and turn it", { answer: "allow:go" });
    assert.match(JSON.stringify(e.card.rows), /1\. Red rectangle.*2\. Write a greeting.*3\. Turn it.*covers 1 of 3 parts/s);
    assert.equal(e.calls(), 2, JSON.stringify([e.r.state, e.r.reason, e.r.result, e.r.request]));
    assert.equal((await e.ink())[0], RED);
  });
});
