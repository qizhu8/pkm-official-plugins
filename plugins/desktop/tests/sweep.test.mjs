// The quick round: what shows at once is pressed straight on and measured by program, never on a neutral value; faults that were built in are all found.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agrees, formula, numberShown, readNames } from "../dist/index.js";
import { key, learn, names } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

test("a formula is worked out by the program; an input that an operation leaves as it is says nothing", () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  near(formula("sqrt(x)", 9), 3); near(formula("2^x^2", 2), 16); near(formula("x mod y", 7, 3), 1); near(formula("-(x+1)*2", 4), -10); near(formula("x*y", 7, 3), 21); near(formula("sin(x)", 30, NaN, Math.PI / 180), .5);
  for (const bad of ["alert(1)", "x..y", "sqrt x", "", "x)"]) assert.ok(Number.isNaN(formula(bad, 5)), bad);
  assert.deepEqual([numberShown("Display is 1,234.5"), numberShown("0,6", true), numberShown("6.e-1"), numberShown("−5")], [1234.5, .6, .6, -5]);
  const o = { start: "0", comma: false }, zero = [{ in: "0", out: "0" }];
  assert.equal(agrees("sqrt(x)", zero, null, null, o).yes, null, "the root of 0 is 0: it can't tell");
  assert.deepEqual(agrees("sqrt(x)", [{ in: "0.6", out: "0.6" }, { in: "5", out: "5" }], null, null, o), { yes: false, saw: "0.6 → 0.6, 5 → 5", wrong: "0.774597" });
  assert.equal(agrees("fact(x)", [{ in: "0.6", out: "Invalid input" }, { in: "5", out: "120" }], null, null, o).yes, true, "not defined for one of them");
  assert.equal(agrees("append 7", [{ in: "0.6", out: "0.67" }, { in: "5", out: "57" }], null, null, o).yes, true);
  assert.equal(readNames('{"functions":[{"name":"Root","area":"A","of":{"k1":"sqrt(x)"}},{"name":"Cut o').functions.length, 1, "an answer that was cut off");
});

const DIGITS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const SAYS = { ...Object.fromEntries(DIGITS.map((n, i) => [n, `append ${i}`])), "Decimal separator": "append .", "Square root": "sqrt(x)", Square: "x^2", Reciprocal: "1/x", Log: "log(x)", "Natural log": "ln(x)", Factorial: "fact(x)", "Positive negative": "-x", "Absolute value": "abs(x)", Pi: "pi",
  Clear: "clear", Backspace: "back", Plus: "x+y", Minus: "x-y", "Multiply by": "x*y", "Divide by": "x/y", Modulo: "x mod y", Equals: "total", "Memory store": "keeps", "Memory recall": "recalls", "Memory add": "keeps +", "Clear all memory": "forgets",
  "Left parenthesis": "bracket (", "Right parenthesis": "bracket )", "Degrees toggle": "switch", "Inverse function": "switch", Trigonometry: "opens", Sine: "sin(x)", Cosine: "cos(x)", "Programmer Calculator": "switch" };

test("a scientific calculator: digits, functions, two numbers, memory, brackets, modes, in one round without a question for each", { skip, timeout: 150_000 }, async t => {
  const env = await learn(t, "Calculator", names(SAYS, { "Enter numbers": DIGITS }), { scene: { calc: true, sci: true }, limit: 1, quick: true, ms: 140_000 });
  const want = [...Object.keys(SAYS).filter(n => !DIGITS.includes(n)), "Enter numbers"];
  assert.deepEqual(want.filter(n => env.of[n] !== "proven"), [], JSON.stringify(env.s.items.filter(i => i.state !== "proven")));
  const saw = n => env.s.items.find(i => i.name === n).saw;
  assert.deepEqual([saw("Square root"), saw("Modulo"), saw("Memory add"), saw("Absolute value")], ["0.6 → 0.7745966692, 5 → 2.2360679775", "7 and 3 → 1", "5, then + 3 → 8", "−5 → 5"]);
  const round = JSON.parse(/\{"id":[\s\S]*\}\s*$/.exec((await env.call("learn.copy")).text)[0]).log.find(x => x.what === "quick round");
  assert.ok(round.seconds < 40, `${round.seconds} s`);
  assert.equal(round["not as it was"], undefined, "its mode and its switches are as they were");
});

test("a dead key, two wrong ones and a late one: none is called proven that is not", { skip, timeout: 150_000 }, async t => {
  const env = await learn(t, "Calculator", names(SAYS), { scene: { calc: true, sci: true, faulty: true }, limit: 1, quick: true, ms: 140_000 });
  for (const n of ["Log", "Square root", "Reciprocal"]) assert.notEqual(env.of[n], "proven", n);
  assert.deepEqual([env.of["Natural log"], env.of.Square, env.of.Factorial], ["proven", "proven", "proven"], "the late one is waited for");
  assert.match(env.s.items.find(i => i.name === "Reciprocal").why, /should be 1\.66/);
});

const COLOURS = ["Black", "Gray", "Dark red", "Red", "Orange", "Yellow", "Green", "Turquoise", "Indigo", "Purple", "White", "Light gray", "Brown", "Rose", "Gold", "Light yellow", "Lime", "Light turquoise", "Blue-gray", "Lavender"];
const SHAPES = ["Triangle", "Right triangle", "Diamond", "Pentagon", "Hexagon", "Right arrow", "Left arrow", "Up arrow", "Down arrow", "Four-point star", "Five-point star", "Six-point star", "Rounded rectangle", "Rectangular callout", "Oval callout", "Cloud callout", "Heart", "Lightning"];
const PAINT = { Pencil: "draws freehand", Eraser: "erases", Fill: "fills", "Color picker": "?", Magnifier: "zoom", Text: "?", Brushes: "opens", Line: "draws line", Oval: "draws oval", Rectangle: "draws rectangle", ...Object.fromEntries(SHAPES.map(n => [n, "draws shape"])), ...Object.fromEntries(COLOURS.map(c => [c, `colour ${c.toLowerCase()}`])),
  "Zoom in": "zoom", Undo: "undoes", Rotate: "opens", Flip: "opens", "Rotate 180°": "paper", "Flip horizontal": "paper", "Flip vertical": "paper", Marker: "draws freehand" };

test("a paint program: every tool, shape and colour in a cell of its own on one paper, then what turns and mirrors it; a dead shape is found", { skip, timeout: 120_000 }, async t => {
  const env = await learn(t, "Paint", names(PAINT, { "Choose a colour": COLOURS }), { scene: { real: true, gallery: true, boxes: true, dead: true }, limit: 1, quick: true, ms: 110_000 });
  const bad = ["Color picker", "Magnifier", "Text", "Hexagon"], want = [...Object.keys(PAINT).filter(n => !COLOURS.includes(n) && !bad.includes(n)), "Choose a colour"];
  assert.deepEqual(want.filter(n => env.of[n] !== "proven"), [], JSON.stringify(env.s.items.filter(i => i.state !== "proven")));
  assert.notEqual(env.of.Hexagon, "proven", "it leaves the shape that was chosen before");
  const saw = n => env.s.items.find(i => i.name === n).saw, log = JSON.parse(/\{"id":[\s\S]*\}\s*$/.exec((await env.call("learn.copy")).text)[0]).log;
  assert.deepEqual([saw("Flip horizontal"), saw("Flip vertical"), saw("Rotate 180°"), saw("Fill"), saw("Undo")], ["the picture is mirrored", "the picture is upside down", "the picture is turned half", "the inside is black 0,0,0", "0 of 108 points are left"]);
  // From where the button goes down and up to how large it becomes: a size that was never tried, of every shape.
  for (const n of ["Rectangle", "Oval", "Diamond", "Heart", "Triangle"]) { const [w, h, mw, mh] = /asked for (\d+) × (\d+) px it became (\d+) × (\d+)$/.exec(saw(n))?.slice(1).map(Number) ?? assert.fail(`${n}: ${saw(n)}`); assert.ok(w > 120 && h > 70 && Math.abs(w - mw) < 2 && Math.abs(h - mh) < 2, saw(n)); }
  assert.match(saw("Line"), /both ends within [12] px/);
  assert.match(saw("Choose a colour"), /red 136,0,21; red 237,28,36/);
  const diamond = (await env.call("programs.manual", { app: "Paint" }).catch(() => null))?.functions?.find(f => f.name === "Diamond");
  if (diamond) assert.deepEqual(diamond.drag.map(d => d.of), ["start", "end"]);
  const time = env.s.time, round = log.find(x => x.what === "quick round");
  assert.equal(time.papers, 1, "one paper");
  t.diagnostic(`${round.proven} functions in ${round.seconds} s`);
});

const NOTE = { File: "opens", Edit: "opens", View: "opens", Undo: "undoes", Cut: "text", Find: "opens", "Time/Date": "text", "Zoom in": "zoom", "Zoom out": "zoom", "Word wrap": "look" };
test("a text program: on a sample in PKM's own page wrapping, size, cutting and taking back can be seen; his text and his settings are as before", { skip, timeout: 150_000 }, async t => {
  const env = await learn(t, "Notepad", names(NOTE), { scene: { note: true }, limit: 1, quick: true, ms: 140_000 });
  assert.deepEqual(Object.keys(NOTE).filter(n => env.of[n] !== "proven"), [], JSON.stringify(env.s.items.filter(i => i.state !== "proven")));
  const saw = n => env.s.items.find(i => i.name === n).saw, state = await env.helper().request("sim.state");
  assert.match(`${saw("Zoom in")} ${saw("Word wrap")} ${saw("Undo")}`, /lines 13 px high became .* the lines run in another way what was typed last is gone/);
  assert.deepEqual([state.tabs[0], state.settings], [["mine.txt", "my own words"], { zoom: 100, wrap: true }]);
});

const SOLID = { "Front view": "fits", "Turn right": "view", "Zoom in": "view", "Fit to window": "fits", Wireframe: "switch", "Cross section": "view", Properties: "opens", "Parts list": "opens" };
test("a viewer whose icons have no names: he is asked once, tips name them, and what each does to the view is measured and taken back", { skip, timeout: 90_000 }, async t => {
  let asked = 0, before;
  const during = async e => { before = (await e.helper().request("sim.state")).solid; for (let i = 0; i < 300; i++) { const a = (await e.task(e.taskId)).trail?.asks; if (a) { asked++; await e.call("trail.answer", { taskId: e.taskId, ask: a.id, button: a.buttons[0].id }); return; } await new Promise(r => setTimeout(r, 50)); } };
  const keys = [], wrap = l => { const ask = l.request.bind(l); return Object.assign(l, { request: (op, p, ms) => { if (op === "act") for (const a of p.actions) if (a.type === "keypress") keys.push(a.keys.join("+")); return ask(op, p, ms); } }); };
  // And a closer look at one: after each trial there is no taking back and no deleting in what is open.
  const script = names(SOLID), at = m => key(m, "Measure"), plan = m => ({ text: JSON.stringify({ about: "x", functions: [{ name: "Start measuring", area: "View", expect: "It is on.", steps: [{ press: at(m) }], check: { selected: at(m) }, undo: [{ press: at(m) }] }] }) });
  let once = false;
  const env = await learn(t, "Solid", script.map(f => m => { const r = f(m); if (once || !/"functions":\[\]/.test(r.text)) return r; try { const p = plan(m); once = true; return p; } catch { return r; } }), { scene: { solid: true }, limit: 1, quick: true, ms: 80_000, during, more: { wrap } });
  assert.equal(env.of["Start measuring"], "proven");
  assert.deepEqual(keys.filter(k => k !== "ESC"), [], "his model may be open in it");
  assert.equal(asked, 1);
  assert.deepEqual(Object.keys(SOLID).filter(n => env.of[n] !== "proven"), ["Properties"], "a button that does nothing is not proven: " + JSON.stringify(env.s.items.filter(i => i.state !== "proven")));
  assert.deepEqual((await env.helper().request("sim.state")).solid, before);
});
