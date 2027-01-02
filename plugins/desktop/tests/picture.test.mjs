// A picture is drawn in a program PKM has never seen: another window, other places, colours and names each time. Asked for in words, done by the task as any
// other; what counts is what is on the paper afterwards, read by the test itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { toolsOf } from "../dist/index.js";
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
