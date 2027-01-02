// The drawing engine as Actions: a picture is taken, drawn in a program PKM has never seen, compared and mended. With a stand-in for PKM's Workflows, which
// hears how far it is and asks it to stop; what stands on the paper is read by the test itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { apart, landscape } from "./support/hills.mjs";
import { setup, skip } from "./support/session.mjs";
import { namedTools } from "../dist/index.js";

const PROGRAM = "daub.exe", wait = ms => new Promise(r => setTimeout(r, ms));
async function studio(t, seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-act-")), pic = landscape(seed), file = path.join(dir, "hills.png"), said = [], over = new Map(), stop = { at: Infinity };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, pic.png);
  const env = await setup(t, [], { stubs: { "pkm.workflows": { "automations.progress": p => { said.push(p); return p.done >= stop.at ? { stop: true } : {}; }, "automations.finished": ({ run, output }) => { over.set(run, output); return {}; } } } });
  /** The run of an Action, as Workflows gives it. `scene`: this program is there when it begins. */
  const run = async (method, args, { id = "r1", goesOn = false, scene = true, answer = "allow" } = {}) => {
    const old = env.helper(), first = await env.host.call("pkm.desktop", method, { ...args, $run: { id, work: id, attempt: 1, goesOn } }, undefined, { actor: "user:local" });
    assert.deepEqual(first, { $goesOn: true });
    if (scene) { while (env.helper() === old) await wait(10); await env.helper().request("sim.scene", scene === true ? { show: "atelier", seed } : scene); await env.click("grant", answer); }
    for (const end = Date.now() + 60_000; !over.has(id);) { if (Date.now() > end) throw new Error("it never ended"); await wait(30); }
    const r = over.get(id); over.delete(id); return r;
  };
  const tasks = async () => (await env.host.call("pkm.desktop", "tasks.list")).tasks;
  return { ...env, run, file, pic, said, stop, tasks, off: () => apart(env.helper(), pic) };
}

test("drawn, then compared and mended: one permission for both, and the numbers are those of the paper", { skip, timeout: 90_000 }, async t => {
  const e = await studio(t, 31), drawn = await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 5, more: true });
  assert.equal(drawn.$failed, undefined, JSON.stringify(drawn));
  assert.ok(drawn.drawing?.startsWith(e.host.dataDir("pkm.desktop")) && fs.existsSync(drawn.drawing), "without a path PKM keeps it");
  assert.deepEqual([drawn.program, drawn.way, drawn.$changed, drawn.strokes > 100], [PROGRAM, "dots", [PROGRAM], true]);
  assert.ok(e.said.length > 1 && e.said.every(s => s.of === 5 && s.run === "r1") && /Draw “hills\.png”/.test(e.said[0].now));
  const before = await e.off(), checked = await e.run("picture.check", { picture: e.file, program: PROGRAM, repair: 5, more: false }, { id: "r2", scene: false });
  assert.equal(checked.good, true, JSON.stringify(checked));
  assert.ok(checked.like >= drawn.like - 1 && checked.like <= checked.most && await e.off() <= before + 1, `${before} → ${await e.off()}`);
  const all = await e.tasks();
  assert.deepEqual(all.map(x => [x.state, x.goal]), [["done", "Draw “hills.png” in daub.exe"]], "one task, asked for once, over at the end");
  assert.match(all[0].result.summary, /“hills\.png” in daub\.exe: \d+ % like the picture, detail by detail/);
});

test("the drawing is handed on as a file: what stands on the paper, never over another file; without a path PKM keeps it", { skip, timeout: 90_000 }, async t => {
  const e = await studio(t, 34), to = path.join(path.dirname(e.file), "new", "sketch.png"), args = { picture: e.file, program: PROGRAM, seconds: 5, way: "sketch", more: true };
  const r = await e.run("picture.draw", { ...args, file: to });
  assert.deepEqual([r.$failed, r.drawing, r.$changed], [undefined, to, [PROGRAM, to]]);
  // The file and the paper are the same drawing: measured against the picture they are equally like it.
  const h = e.helper(), paper = await h.request("paint.read", { path: to }), was = await h.request("sim.atelier", { size: true });
  assert.ok(Math.abs(paper.width - was.board[0]) <= 1 || Math.abs(paper.height - was.board[1]) <= 1, JSON.stringify([paper, was]));
  const bytes = fs.readFileSync(to), again = await e.run("picture.check", { ...args, seconds: undefined, repair: 5, file: to }, { id: "r2", scene: false });
  assert.equal(again.drawing, to.replace("sketch.png", "sketch (2).png"));
  assert.deepEqual(fs.readFileSync(to), bytes, "his file is as it was");
  const bad = await e.run("picture.check", { ...args, seconds: undefined, repair: 5, file: "sketch.png" }, { id: "r3", scene: false });
  assert.equal(bad.$failed.code, "input");
});

test("stopped in the middle, then on: what stands there stays and only the rest is drawn; a paper with something on it is not touched", { skip, timeout: 90_000 }, async t => {
  const e = await studio(t, 32); e.stop.at = 2;
  const cut = await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 20 });
  assert.deepEqual([cut.$failed?.code, (await e.tasks())[0].state], ["stopped", "running"], "his permission holds: it is the same work");
  const half = await e.off();
  e.stop.at = Infinity;
  const on = await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 6 }, { goesOn: true, scene: false });
  assert.deepEqual([on.good, (await e.tasks()).map(x => x.state)], [true, ["done"]], JSON.stringify(on));
  assert.ok(await e.off() < half, `${half} → ${await e.off()}`);
});

test("stopped in the middle the paper is still where it was, also when more is on it than at the last look", { skip, timeout: 60_000 }, async t => {
  for (const seed of [31, 32, 33]) {
    const e = await studio(t, seed); e.stop.at = 2;
    await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 20 });
    const paper = await e.helper().request("sim.atelier", { size: true });
    assert.deepEqual((await e.helper().request("paint.canvas", { on: true })).canvas, [...paper.at, ...paper.board], `${seed}`);
  }
});

test("a paper with something on it is not touched; the caller hears that it can be drawn over; compared without mending nothing changes", { skip, timeout: 90_000 }, async t => {
  const e = await studio(t, 33);
  await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 5, more: true });
  const was = await e.off(), no = await e.run("picture.draw", { picture: e.file, program: PROGRAM, seconds: 5 }, { id: "r2", scene: false });
  assert.deepEqual([no.$failed.code, no.$next, no.strokes], ["paper-used", [{ choice: "draw-over", with: { goes_on: true } }], 0]);
  const only = await e.run("picture.check", { picture: e.file, program: PROGRAM, more: false }, { id: "r3", scene: false });
  assert.deepEqual([only.strokes, only.like > 50, await e.off()], [0, true, was], JSON.stringify(only));
});

// A new Windows, 2027-01-01: Paint stood on Select, and the Action gave up with "the tool that is chosen does not draw".
test("nobody knows its tools and another one is chosen: the pencil and its breadth are found by their names, without a model", { skip, timeout: 90_000 }, async t => {
  assert.deepEqual(namedTools(["button|Paste", "button|Brush size", "button|Fill", "button|Eraser", "button|Pencil", "slider|Opacity", "slider|Size", "button|Brushes"].map(x => ({ role: x.split("|")[0], name: x.split("|")[1], at: {} }))), { pen: "Pencil", sizes: ["Size"], fill: "Fill" });
  assert.deepEqual(namedTools([{ role: "button", name: "铅笔", at: {} }, { role: "slider", name: "粗细", at: {} }]), { pen: "铅笔", sizes: ["粗细"] });
  const e = await studio(t, 5), r = await e.run("picture.draw.sketch", { picture: e.file, program: "mspaint.exe", seconds: 8 }, { scene: { show: "basics", real: true, tool: "Fill" } });
  assert.equal(r.$failed, undefined, JSON.stringify(r)); assert.ok(r.strokes > 30 && r.like > 50, JSON.stringify(r)); assert.equal(e.model.state.calls, 0);
});

test("the program is not open: the Action opens it itself", { skip, timeout: 60_000 }, async t => {
  const e = await studio(t, 36), run = e.run("picture.draw", { picture: e.file, program: "notepad.exe", seconds: 5 }, { scene: false });
  while (!(await e.helper()?.request("sim.state").catch(() => null))?.overlay?.card) await wait(30);
  await e.helper().request("sim.scene", { show: "he-closes", app: "notepad.exe" });
  await e.helper().request("sim.scene", { show: "he-closes", app: "Notepad.exe" });
  await e.click("grant", "allow");
  const r = await run, { windows } = await e.helper().request("sim.state");
  assert.doesNotMatch(r.$failed?.message ?? "", /unknown action|did not open/, "a paper is not in it, but it was opened");
  assert.ok(windows.some(w => /^notepad\.exe$/i.test(w.app)), JSON.stringify(windows));
});

test("he says no: the caller hears it, nothing is drawn", { skip, timeout: 60_000 }, async t => {
  const e = await studio(t, 34), r = await e.run("picture.draw", { picture: e.file, program: PROGRAM }, { answer: "deny" });
  assert.deepEqual([r.$failed.code, r.strokes], ["needs-ok", 0]);
});

test("a picture is taken from a file or the clipboard; one that is not there is said", { skip, timeout: 60_000 }, async t => {
  const e = await studio(t, 35), read = picture => e.host.call("pkm.desktop", "picture.read", { picture });
  assert.deepEqual(await read(e.file), { file: e.file, title: "hills.png", by: "", source: "", width: 320, height: 200, others: [] });
  assert.equal((await read(path.join(path.dirname(e.file), "none.png"))).$failed.code, "no-picture");
  assert.equal((await read("clipboard")).$failed.code, "no-picture");
});
