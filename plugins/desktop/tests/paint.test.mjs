// What the user showed in the real Paint of Windows 11 on 30 December (fixtures/show-paint-1.txt), told again to the plugin: the drawing is a line on the
// canvas, a slider says from what to what, what follows the pointer is no result, and each tool and setting is a function of its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { derive, outcome, sentence, shownHow as how, shownThen as then, Steps } from "../dist/index.js";

const lines = fs.readFileSync(new URL("fixtures/show-paint-1.txt", import.meta.url), "utf8").split("told by the helper:\n")[1].trim().split("\n").map(l => JSON.parse(l));
const rect = ([x, y, width, height]) => ({ x, y, width, height }), WINDOW = { id: 1, title: "Untitled - Paint", rect: rect([196, 218, 3050, 1672]), main: true }, POPUP = { id: 2, title: "PopupHost", rect: rect([832, 395, 370, 600]) };
const el = (role, name, at, more = {}) => ({ role, name, rect: rect(at), enabled: true, focused: false, password: false, ...more });

/** Paint, as far as its result tells of it. */
function told() {
  let tool = "Brushes", undo = false, pointer = "", size = "5 pixels", opacity = "100%", stickers = false, brushes = false;
  const state = (name, on, off) => ({ state: tool === name ? on : off });
  const nodes = l => [el("window", WINDOW.title, [196, 218, 3050, 1672]), el("button", "Undo", [380, 226, 40, 40], { enabled: undo }),
    el("button", "Pencil", [624, 292, 48, 47], { automationId: "PencilTool", ...state("Pencil", "on", "off") }), el("button", "Eraser", [624, 352, 48, 48], { automationId: "EraserTool", ...state("Eraser", "on", "off") }),
    el("radio button", "Brushes", [832, 305, 60, 83], { automationId: "BrushesSplitButton", ...(brushes ? { state: "expanded" } : state("Brushes", "selected", "collapsed")) }), el("button", "Stickers", [937, 311, 51, 70], { state: stickers ? "expanded" : "collapsed" }),
    el("group", `Using ${tool} tool on Canvas`, [568, 489, 2305, 1296], { automationId: "image" }), el("slider", "Size", l.look > 48 ? [220, 654, 48, 458] : [220, 930, 48, 396], { value: size }), el("slider", "Opacity", [220, 1206, 48, 458], { value: opacity }),
    ...(tool === "Eraser" ? [el("button", "Generative erase", [700, 360, 60, 60])] : []), ...(pointer ? [el("text", pointer, [300, 1850, 120, 24])] : []), ...(stickers ? [el("text", "Collection", [753, 430, 200, 24]), el("list item", "Collection sticker", [753, 463, 96, 96])] : []),
    ...(l.windows.includes("PopupHost") ? brushes ? [el("menu item", "Brush", [837, 402, 357, 64]), el("menu item", "Crayon", [837, 466, 357, 64])] : [el("text", size, [840, 400, 60, 24])] : [])];
  const AFTER = { 32175: () => { tool = "Pencil"; pointer = "822, 538px"; }, 32864: () => { undo = true; pointer = "544, 992px"; }, 35123: () => { pointer = ""; }, 37395: () => { tool = "Eraser"; pointer = "837, 445px"; }, 38100: () => { pointer = ""; }, 40892: () => { stickers = true; }, 41686: () => { stickers = false; },
    52202: () => { brushes = true; }, 52877: () => { brushes = false; }, 53582: () => { tool = "Brushes"; }, 55023: () => { tool = "Eraser"; }, 56522: () => { size = "24 pixels"; pointer = "1085, 599px"; }, 58247: () => { pointer = ""; }, 62102: () => { tool = "Pencil"; }, 64975: () => { size = "11 pixels"; pointer = "1084, 328px"; }, 65808: () => { pointer = ""; }, 69273: () => { opacity = "55%"; pointer = "1144, 807px"; } };
  return lines.flatMap(l => {
    if (l.look && l.windows) return [{ event: "show.look", n: l.look, at: l.t, done: !l.moving, secret: false, field: null, nodes: nodes(l), windows: l.windows.map(t => t === "PopupHost" ? POPUP : WINDOW) }];
    if (!l.press) return [{ event: "show.wheel", at: l.t, p: { x: l.wheel[0], y: l.wheel[1] } }];
    const point = p => ({ x: p[0], y: p[1] }), over = { ...el(l.over.role, l.over.name, l.over.at), ...(l.over.id ? { automationId: l.over.id } : {}) };
    AFTER[l.t]?.();
    return [{ event: "show.press", at: l.t, to: l.t + l.ms, button: l.press, count: 1, p: point(l.p), ...(l.end ? { end: point(l.end) } : {}), over, window: 1, look: l.look, fresh: true, hover: null, live: null }];
  });
}
function recorded(lang) {
  const s = new Steps();
  for (const e of told()) s.add(e);
  s.rest();
  const r = derive({ schema: "pkm.desktop.record/v1", privacy: "private", id: "r", title: "", clock: "epoch-ms", lang, program: { exe: "mspaint.exe", window: WINDOW.title }, startedAt: 0, pauses: [], steps: s.steps, notes: [] }), v = then(r.params);
  return { r, says: id => { const x = r.steps.find(s => s.id === id); return `${sentence(x, lang, v)}${outcome(x, lang, v) ? ` → ${outcome(x, lang, v)}` : ""}`; }, how: id => how(r.steps.find(s => s.id === id), lang, v) };
}

test("the real Paint: lines on the canvas, sliders with their numbers, no noise, one function for each tool and setting", () => {
  const { r, says, how } = recorded("en");
  assert.equal(r.steps.length, 23);
  assert.deepEqual(r.steps.filter(s => s.weak), []);
  assert.deepEqual(r.parts.map(p => [p.name, p.folded ?? "", p.steps.length]), [["Draw with “Pencil”", "", 3], ["Erase", "", 2], ["Stickers", "looked", 2], ["Erase", "again", 2], ["Brushes", "looked", 3], ["Change “Size”", "", 3], ["Draw with “Pencil”", "again", 2], ["Change “Size”", "again", 3], ["Change “Opacity”", "", 3]]);
  const [s1, s2] = r.steps, size = r.steps.find(s => s.do.what === "set"), rub = r.steps[4], list = r.steps[9];
  assert.equal(says(s1.id), "Click “Pencil” → “Pencil” is on");
  assert.equal(says(s2.id), "Draw a line on the canvas with “Pencil”, from the middle to the right");
  assert.equal(says(rub.id), "Erase on the canvas, in the middle");
  assert.equal(says(list.id), "Click “Brushes” → the list of “Brushes” opens, “Brushes” is open");
  assert.equal(says(size.id), "Set “Size” from 5 pixels to 24 pixels");
  assert.deepEqual([s2.target.id, s2.do.at, s2.do.by], ["image", { x: .37, y: .35 }, { x: .319, y: .242 }], "parts of the canvas, not of the window");
  assert.doesNotMatch(r.steps.map(s => says(s.id)).join("\n"), /px|PopupHost|Undo|this place/);
  assert.equal(how(s1.id), "Found by its name “Pencil” in what Windows tells about this window (the program calls it PencilTool), not by its place on the screen. PKM presses its middle with the mouse.");
  assert.deepEqual(r.questions, []);
});
test("the same in Chinese", () => {
  const { r, says } = recorded("zh");
  assert.deepEqual([says("s2"), says(r.steps.find(s => s.do.what === "set").id)], ["用“Pencil”在画布上画线，从中间到右边", "把“Size”从 5 pixels 调到 24 pixels"]);
  assert.deepEqual(r.parts.filter(p => !p.folded).map(p => p.name), ["用“Pencil”画", "擦除", "调整“Size”", "调整“Opacity”"]);
});
