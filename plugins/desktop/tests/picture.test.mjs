// A picture is drawn in a program PKM has never seen: another window, other places, colours and names each time. Asked for in words, done by the task as any
// other; what counts is what is on the paper afterwards, read by the test itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { drawPicture, fitPaper, toolsOf } from "../dist/index.js";
import { apart, landscape } from "./support/hills.mjs";
import { setup, skip } from "./support/session.mjs";

const file = (t, pic) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const f = path.join(dir, "hills.png"); fs.writeFileSync(f, pic.png); return f; };

const draws = (picture, more = {}) => ({ name: "draw_picture", arguments: { intent: "Draw the hills", picture, seconds: 6, ...more } }), done = { name: "done", arguments: { status: "done", summary: "The hills are drawn." } };
/** `script`: gets the picture's file and the names of the tools of this program, from thin to broad, the bucket last. */
async function asked(t, seed, script, during, scene = {}) {
  const pic = landscape(seed), at = file(t, pic); let names = [], heard = [];
  const env = await setup(t, script.map(s => m => { heard.push(JSON.stringify(m)); return typeof s === "function" ? s(at, names, heard.at(-1)) : s; })), { taskId } = await env.start(`Draw the picture ${at} in the program Daub, in 6 seconds.`);
  ({ names } = await env.helper().request("sim.scene", { show: "atelier", seed, ...scene }));
  await env.click("grant", "allow");
  await during?.({ ...env, taskId });
  const task = await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 40_000);
  return { env, task, heard, off: await apart(env.helper(), pic) };
}

describe("pictures", { concurrency: 3 }, () => {
for (const seed of [11, 12, 13, 14]) test(`asked for in words, in a drawing program nobody knows (${seed})`, { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, seed, [(at, names) => draws(at, { tools: { sizes: names.slice(0, -1), fill: names.at(-1) }, way: seed % 2 ? "dots" : "outlines" }), done]);
  assert.equal(r.task.state, "done", r.task.reason);
  assert.ok(r.env.model.state.sent[0].tools.some(x => x.name === "draw_picture"), "it is offered as the goal names a picture");
  assert.match(r.heard[1], /done, the whole picture is there: \d+ % like the picture, of \d+ % that are possible with the \d+ colours/);
  assert.ok(r.off < 34, `${r.off} of 255 from the picture`);
  assert.deepEqual(r.task.steps.map(s => [s.intent, s.status]), [["Draw the hills", "completed"]]);
});

test("breadths from another zoom or screen are not believed: three strokes are tried first, and the picture is as good as ever", { skip, timeout: 60_000 }, async t => {
  // Written down where everything was a third as large: with them every dot would be three times too broad.
  const r = await asked(t, 13, [(at, names) => draws(at, { tools: { sizes: names.slice(0, -1), widths: names.slice(0, -1).map((name, i) => ({ name, px: i + 1 })) } }), done]);
  assert.equal(r.task.state, "done", r.task.reason);
  assert.ok(r.off < 34, `${r.off} of 255 from the picture`);
});

test("a program in which a colour can be dragged away: none is, however fast it draws", { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, 11, [(at, names) => draws(at, { tools: { sizes: names.slice(0, -1), fill: names.at(-1) } }), done], undefined, { touchy: true });
  assert.equal(r.task.state, "done", r.task.reason);
  assert.equal((await r.env.helper().request("sim.atelier", { size: true })).dragged, 0);
});

test("a program that takes two fast strokes for one: a sketch has no line that nobody drew", { skip, timeout: 60_000 }, async t => {
  const off = async scene => (await asked(t, 12, [(at, names) => draws(at, { way: "sketch", seconds: 10, tools: { sizes: names.slice(0, -1) } }), done], undefined, scene)).env.helper().request("sim.atelier", { across: 60, down: 40 });
  const [calm, fast] = await Promise.all([off({}), off({ touchy: true })]), dark = p => p.map(c => c[0] + c[1] + c[2]);
  const [a, b] = [dark(calm), dark(fast)], apart = a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length / 3;
  assert.ok(apart < 12, `${apart} of 255 from the same sketch in a program that takes them as they come`);
});

test("nothing is known of its tools: the pen it holds is measured, and that is enough; a wrong name says which there are", { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, 21, [at => draws(at, { tools: { pen: "Pencil" } }), (at, names, said) => { assert.ok(said.includes("nothing called “Pencil” is in this window") && names.every(n => said.includes(n))); return draws(at); }, done]);
  assert.equal(r.task.state, "done", r.task.reason);
  assert.ok(r.off < 40, `${r.off} of 255 from the picture`);
});

test("he takes the mouse in the middle: it stops at once, and goes on afterwards with what is missing", { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, 12, [(at, names) => draws(at, { tools: { sizes: names.slice(0, -1) } }), done], async env => {
    await env.until(env.taskId, x => x.steps.some(s => s.intent === "Draw the hills"));
    await new Promise(r => setTimeout(r, 2500));
    await env.helper().request("sim.physical", { kind: "mouse" });
    await env.until(env.taskId, x => x.state === "paused");
    // Longer than any plan it may be making just then.
    await new Promise(r => setTimeout(r, 1200));
    await env.click("status", "resume");
  });
  assert.equal(r.task.state, "done", r.task.reason);
  assert.match(r.heard[1], /the user had the mouse 1×/);
  assert.ok(r.off < 30, `${r.off} of 255 from the picture`);
});

test("its bars go to another place in the middle: PKM looks where paper and colours are now, and goes on with what is missing", { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, 14, [(at, names) => draws(at, { seconds: 9, tools: { sizes: names.slice(0, -1) } }), done], async env => {
    await env.until(env.taskId, x => x.steps.some(s => s.intent === "Draw the hills"));
    await new Promise(r => setTimeout(r, 3500));
    await env.helper().request("sim.scene", { show: "rearranged", dx: 0, dy: 48 });
  });
  assert.equal(r.task.state, "done", r.task.reason);
  assert.match(r.heard[1], /done, the whole picture is there/);
  assert.ok(r.off < 30, `${r.off} of 255 from the picture`);
});

test("a file that is no picture, or a window without colours, is said and nothing is drawn", { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, 13, [() => draws("/nowhere/x.png"), (at, _n, said) => { assert.match(said, /the picture cannot be read/); return { name: "done", arguments: { status: "failed", summary: "The file is not there." } }; }]);
  assert.equal(r.task.state, "failed");
  assert.ok((await r.env.helper().request("sim.atelier", { across: 8, down: 6 })).every(c => c.every(v => v === 255)), "the paper is empty");
});

test("which control draws, chooses a size and fills comes from the roles in its manual, whatever they are called", () => {
  const fn = (role, state, steps, names) => ({ role, state, machine: { plan: { steps }, elements: Object.entries(names).map(([k, name]) => ({ k, name })) } });
  const m = { functions: [fn("draw", "proven", [{ press: "k1" }, { drag: [] }], { k1: "羽毛" }), fn("size", "proven", [{ press: "k1" }, { set: "k2", to: .7 }], { k1: "羽毛", k2: "Breite" }), fn("fill", "partly", [{ press: "k3" }], { k3: "Eimer" })] };
  assert.deepEqual(toolsOf(m), { pen: "羽毛", sizes: ["Breite"] }, "only what is proven");
  assert.deepEqual(toolsOf(null), {});
});
});

/** A program whose paper has a size of its own, asked for by Ctrl+E as in Paint. `deaf`: so many times the dialog changes nothing. */
function sheet({ size = [960, 540], undo = false, resizes = true, deaf = 0 } = {}) {
  const ROOM = [1534, 588], did = []; let open = null, focus = null, paper = size;
  const canvas = () => [20, 200, Math.min(paper[0], ROOM[0]), Math.min(paper[1], ROOM[1])], at = (x, y) => ({ x, y }), OVER = { x: 9, y: 9 };
  const elements = async () => [{ role: "button", name: "Undo", enabled: undo, at: OVER }, ...(resizes ? [{ role: "button", name: "Resize and skew", at: OVER }] : []), ...(open ? [{ role: "edit", name: "Width: Minimum1", value: open[0], at: at(600, 600) }, { role: "edit", name: "Height: Minimum1", value: open[1], at: at(800, 600) }, { role: "button", name: "OK", at: at(700, 700) }] : [])];
  const does = a => {
    did.push(a.type);
    if (a.type === "keypress" && a.keys.join() === "CTRL,E") open = paper.map(String); else if (a.type === "keypress" && a.keys[0] === "ESC") open = null;
    else if (a.type === "strokes" && open) { const [x, y] = a.strokes.at(-1)[0]; if (y === 700) { if (deaf-- <= 0) paper = open.map(Number); open = null; } else focus = x === 600 ? 0 : 1; }
    else if (a.type === "type" && open) open[focus] = a.text;
  };
  const link = { request: async (op, p) => op === "act" ? (p.actions.forEach(does), { status: "completed" }) : op === "paint.canvas" ? { canvas: canvas(), window: 1, used: 0, colour: [255, 255, 255], at: [0, 0, 1600, 852] } : {} };
  return { task: { link, elements, myTurn: async () => true }, did, was: { canvas: canvas(), window: 1, used: 0, colour: [255, 255, 255] }, paper: () => paper };
}
test("an empty new paper gets the proportions of the picture and the room there is; any other paper is not touched", async () => {
  const tall = { width: 768, height: 1032 }, p = sheet(), now = await fitPaper(p.task, tall, p.was);
  assert.deepEqual([now.canvas.slice(2), p.paper()], [[435, 584], [435, 584]]);
  for (const other of [sheet({ undo: true }), sheet({ resizes: false })]) { assert.equal(await fitPaper(other.task, tall, other.was), null); assert.deepEqual([other.did, other.paper()], [[], [960, 540]]); }
  const used = sheet(); assert.equal(await fitPaper(used.task, tall, { ...used.was, used: 9 }), null); assert.deepEqual(used.did, []);
  // The rim of a large paper under the bars of its window is no drawing: real Paint, 2027-01-02.
  const rim = sheet({ size: [920, 614] }); await fitPaper(rim.task, tall, { ...rim.was, used: 1 }); assert.deepEqual(rim.paper(), [435, 584]);
});
test("a dialog that does nothing once is asked again, and the paper is never left larger than the window", async () => {
  const tall = { width: 768, height: 1032 }, late = sheet({ deaf: 1 }); await fitPaper(late.task, tall, late.was); assert.deepEqual(late.paper(), [435, 584]);
  // It grew, and then the program takes no other size: back to what it was, as soon as it takes one again.
  const p = sheet(), request = p.task.link.request; let n = 0;
  p.task.link.request = async (op, q) => { if (op === "act" && q.actions[0].type === "strokes" && q.actions[0].strokes[0][0][1] === 700 && [2, 3].includes(++n)) q = { actions: [{ type: "keypress", keys: ["ESC"] }] }; return request(op, q); };
  await fitPaper(p.task, tall, p.was); assert.deepEqual(p.paper(), [960, 540]);
});
test("a picture with time is drawn region by region: its colours in rounds of ten, each told what comes later, and what stands there stays", async () => {
  const palette = [[0, 0, 0], [255, 255, 255], [200, 30, 40], [30, 90, 200]].map((rgb, i) => ({ rgb, clicks: [[100 + i * 20, 50]] })), own = Array.from({ length: 30 }, (_, i) => ({ rgb: [40 + i * 5, 90, 60], instead: 0 })), drawn = []; let mine = [], open = false, text = "";
  const spots = { open: [30, 5], fields: [[300, 100]], ok: [300, 400] }, mix = { open: { role: "button", name: "Edit colors", n: 0 }, hex: { role: "edit", name: "hex", n: 0 }, hash: true, ok: { role: "button", name: "OK", n: 0 }, spots };
  const link = { request: async (op, p) => {
    if (op === "paint.read") return { picture: 1, width: 300, height: 200 };
    if (op === "paint.canvas") return { canvas: [0, 100, 300, 200], at: [0, 0, 800, 600], app: "paint.exe", used: 0, colour: [255, 255, 255], window: 1 };
    if (op === "paint.tools") return { colours: [...palette, ...mine.map((rgb, i) => ({ rgb, clicks: [[300 + i * 20, 50]] }))] };
    if (op === "paint.own") return { own: p.regions ? own.slice(0, p.most) : [] };
    if (op === "paint.draw") { drawn.push(p); return { status: "done", strokes: 100, like: 95, most: 97, bare: 0, seconds: 1, at: [0, 100, 300, 200], widths: p.tools.pens.map((x, i) => [...x.clicks.at(-1).slice(0, 2), [1, 7, 26][i]]) }; }
    // Its own colours have ten places, and the eleventh takes the first one's.
    for (const a of p.actions ?? []) { if (a.type === "type") text = a.text; const at = a.strokes?.at(-1)[0]; if (at?.[1] === 5) open = true; else if (at?.[1] === 400 && open) { open = false; mine = [...mine, [1, 3, 5].map(i => parseInt(text.slice(i, i + 2), 16))].slice(-10); } }
    return { status: "completed" };
  } };
  const task = { link, timing: { dialogMs: 0 }, record: {}, myTurn: async () => true, elements: async () => [{ role: "button", name: "Edit colors", at: { x: 30, y: 5 } }, { role: "slider", name: "Size", at: { x: 10, y: 300 }, size: [20, 200] }] };
  const r = await drawPicture(task, { picture: "x.png", seconds: 180, mix, own: true, tools: { sizes: ["Size"] } });
  assert.deepEqual([r.ok, r.strokes, r.mixed], [true, 300, 30], JSON.stringify(r));
  assert.deepEqual(drawn.map(d => [d.way, d.goesOn, d.tools.colours.length, (d.later ?? []).length]), [["regions", false, 14, 20], ["regions", true, 14, 10], ["regions", true, 14, 0]]);
  assert.deepEqual(drawn[1].tools.pens.map(p => p.width), [1, 7, 26], "how broad its pens are is not tried again on the drawing");
  // In a few seconds it is drawn as before.
  drawn.length = 0; await drawPicture(task, { picture: "x.png", seconds: 15, mix, own: true, tools: { sizes: ["Size"] } }); assert.equal(drawn[0].way, "dots");
});
