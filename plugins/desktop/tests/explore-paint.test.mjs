// "Learn a program" on the control tree of his real Paint (fixtures of 2026-12-30): pictures on buttons, half buttons half lists, sheets, sliders.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DRAG, key, learn, text } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

// What a recording of his Paint (11.2611, 2026-12-30) told: pictures without a name on the buttons, a button that is half a list, a cover over the window, sliders.
describe("the real Paint", { concurrency: 3 }, () => {
test("the control tree of the real Paint: tools are pressed through their pictures, the brushes' list is found at its edge, a slider makes the line wider and goes back, and nothing is saved", { skip, timeout: 120_000 }, async t => {
  let asked = "";
  const env = await learn(t, "Paint", [m => { asked ||= JSON.stringify(m); const k = n => key(m, n); return text([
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
    { name: "Make stickers", area: "Draw", expect: "Asks a service.", steps: [{ press: "Generate stickers" }], check: { opens: "x" } },
  ])(); }, m => text([])()], { scene: { real: true } });
  assert.equal(env.s.state, "done", env.s.why);
  const { text: all } = await env.call("learn.copy"), tried = JSON.parse(all.slice(all.indexOf("\n{"))).log.filter(x => x.what === "tried");
  if (process.env.SHOW) console.log(tried.map(x => `${x.name}: ${x.verdict} | ${x.before} | ${x.saw} | ${x.why ?? ""} | ${x.back} | ${x.ms}`).join("\n"));
  assert.deepEqual(env.of, { "Draw a free line": "proven", "Make the line wider": "proven", Erase: "proven", "Draw with a marker": "proven", "Choose red": "proven", "The size does the colour": "partly", "Draw a rectangle": "proven", Fill: "proven", "Zoom in": "proven", "Draw after the zoom": "proven", "Draw with a crayon": "partly", "Type a zoom": "partly", "Make stickers": "not-tried" }, JSON.stringify(env.s.items, null, 1));
  assert.match(env.s.items[1].saw, /the line is \d\d px wide, \d px without this/);
  assert.match(asked, /slider \\"Size\\" #|slider \\"Size\\" =\\"5 pixels\\"/);
  const { windows, log = [] } = await env.helper().request("sim.state"), did = JSON.stringify([windows, log]);
  assert.ok(!/NEVER/.test(did), did.match(/NEVER.{30}/)?.[0]);
  // One try for each, and the program itself says which tool was chosen: no other try is needed for it.
  assert.deepEqual([tried[0].before, tried.length, new Set(tried.map(x => x.name)).size], ["", 13, 13]);
  assert.match(env.s.items.find(i => i.name === "Draw a rectangle").saw, /^rectangle 19\d × 10\d px/);
  // His mail stands on a button: neither a model nor Copy result gets it.
  for (const x of [asked, all]) { assert.ok(!/sam\.example/.test(x)); assert.match(x, /‹name›/); }
  assert.ok(tried.every(x => !/ not$|^not$/.test(x.back)), JSON.stringify(tried.map(x => x.back)));
  // Its Zoom does not follow the hand: that is tried twice, not again before every trial that comes after.
  assert.ok(env.s.time.by.ready.waits[1] < 14, JSON.stringify(env.s.time.by.ready));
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
});
