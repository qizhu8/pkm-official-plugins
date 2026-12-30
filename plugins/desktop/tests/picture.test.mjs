// A picture is drawn in a program PKM has never seen: another window, other places, colours and names each time. Asked for in words, done by the task as any
// other; what counts is what is on the paper afterwards, read by the test itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import zlib from "node:zlib";
import { toolsOf } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";

const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), e = Buffer.alloc(4); n.writeUInt32BE(data.length); e.writeUInt32BE(crc(b)); return Buffer.concat([n, b, e]); };
/** Hills, a sun and a house, all from a number. */
export function landscape(seed, w = 320, h = 200) {
  let s = seed; const r = () => (s = s * 1103515245 + 12345 & 0x7fffffff) / 0x7fffffff, sun = [r() * w, r() * h * .4, 14 + r() * 16], house = [w * (.1 + r() * .6), 40 + r() * 40], a = r() * 6, px = (x, y) => {
    if (x > house[0] && x < house[0] + house[1] && y > h * .55 && y < h * .55 + house[1]) return y < h * .55 + house[1] * .3 ? [170, 40, 40] : [235, 215, 180];
    if ((x - sun[0]) ** 2 + (y - sun[1]) ** 2 < sun[2] ** 2) return [250, 210, 60];
    return y > h * .7 + 12 * Math.sin(x / 40 + a) ? [60, 140, 70] : [120 + y / 3, 170 + y / 4, 235];
  };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y).map(Math.round), y * (w * 3 + 1) + 1 + x * 3);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return { png: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]), at: (x, y) => px(x * w, y * h) };
}
/** How far the paper is from the picture, in the middle of each field that shows some of it (0 to 255). */
async function apart(env, pic, size) {
  const [A, D] = [48, 36], all = await env.helper().request("sim.atelier", { across: A, down: D }), { board } = size, by = Math.min(board[0] / 320, board[1] / 200), [w, h] = [320 * by / board[0], 200 * by / board[1]];
  let sum = 0, n = 0;
  for (let y = 0; y < D; y++) for (let x = 0; x < A; x++) { const [u, v] = [((x + .5) / A - (1 - w) / 2) / w, ((y + .5) / D - (1 - h) / 2) / h]; if (u < .03 || v < .03 || u > .97 || v > .97) continue; const want = pic.at(u, v), is = all[y * A + x]; sum += (Math.abs(want[0] - is[0]) + Math.abs(want[1] - is[1]) + Math.abs(want[2] - is[2])) / 3; n++; }
  return sum / n;
}
const file = (t, pic) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); const f = path.join(dir, "hills.png"); fs.writeFileSync(f, pic.png); return f; };

const draws = (picture, more = {}) => ({ name: "draw_picture", arguments: { intent: "Draw the hills", picture, seconds: 6, ...more } }), done = { name: "done", arguments: { status: "done", summary: "The hills are drawn." } };
/** `script`: gets the picture's file and the names of the tools of this program, from thin to broad, the bucket last. */
async function asked(t, seed, script, during) {
  const pic = landscape(seed), at = file(t, pic); let names = [], heard = [];
  const env = await setup(t, script.map(s => m => { heard.push(JSON.stringify(m)); return typeof s === "function" ? s(at, names, heard.at(-1)) : s; })), { taskId } = await env.start(`Draw the picture ${at} in the program Daub, in 6 seconds.`);
  ({ names } = await env.helper().request("sim.scene", { show: "atelier", seed }));
  await env.click("grant", "allow");
  await during?.({ ...env, taskId });
  const task = await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 40_000), e = await env.helper().request("sim.atelier", { across: 1, down: 1, size: true });
  return { env, task, heard, off: await apart(env, pic, e) };
}

for (const seed of [11, 12, 13, 14]) test(`asked for in words, in a drawing program nobody knows (${seed})`, { skip, timeout: 60_000 }, async t => {
  const r = await asked(t, seed, [(at, names) => draws(at, { tools: { sizes: names.slice(0, -1), fill: names.at(-1) }, way: seed % 2 ? "dots" : "outlines" }), done]);
  assert.equal(r.task.state, "done", r.task.reason);
  assert.ok(r.env.model.state.sent[0].tools.some(x => x.name === "draw_picture"), "it is offered as the goal names a picture");
  assert.match(r.heard[1], /drawn: \d+ % like the picture, compared on the screen/);
  assert.ok(r.off < 34, `${r.off} of 255 from the picture`);
  assert.deepEqual(r.task.steps.map(s => [s.intent, s.status]), [["Draw the hills", "completed"]]);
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
