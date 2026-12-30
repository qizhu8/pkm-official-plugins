// A caller that does the work itself (`hands: true`): what it is told, files instead of pictures, many steps in one go, what it may not
// do, and the user who takes the mouse or is asked. Real helper on the fake desktop; there is no model that could be asked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import zlib from "node:zlib";
import { setup, skip } from "./support/session.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const said = r => r?.content ? JSON.parse(r.content[0].text) : r;
/** A PNG's size and the colour at a place. */
function png(file) {
  const b = fs.readFileSync(file), at = [], width = b.readUInt32BE(16), height = b.readUInt32BE(20);
  for (let i = 8; i < b.length; i += 12 + b.readUInt32BE(i)) if (b.toString("latin1", i + 4, i + 8) === "IDAT") at.push(b.subarray(i + 8, i + 8 + b.readUInt32BE(i)));
  const raw = zlib.inflateSync(Buffer.concat(at)), row = width * 3, out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) for (let x = 0, f = raw[y * (row + 1)]; x < row; x++) {
    const v = raw[y * (row + 1) + 1 + x], a = x >= 3 ? out[y * row + x - 3] : 0, up = y ? out[(y - 1) * row + x] : 0, c = x >= 3 && y ? out[(y - 1) * row + x - 3] : 0;
    const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
    out[y * row + x] = v + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
  }
  return { width, height, at: (x, y) => `#${out.subarray(y * row + x * 3, y * row + x * 3 + 3).toString("hex")}` };
}
const RED = "#dc1e1e", BLUE = "#1e3cdc", GREEN = "#14963c";
const zigzag = (y, n = 40) => Array.from({ length: n }, (_, i) => [40 + i * 14, y + (i % 2) * 24]);
const PARTS = [["Red", RED, 100], ["Blue", BLUE, 200], ["Green", GREEN, 300]].map(([id, colour, y]) => ({ id, setup: [{ click: id }], steps: [0, 1, 2].map(k => ({ path: zigzag(y + k * 26), colour, width: 3 })) }));

async function own(t, { allow = true, scenes = [{ show: "canvas", x: 200, y: 100 }], goal = "Draw the plan and fill in the form", args = {}, ...options } = {}) {
  const env = await setup(t, [], { continueByItself: true, ...options });
  const { taskId, state } = await env.start(goal, { hands: true, ...args });
  assert.equal(state, "needs-grant");
  for (const s of scenes) await env.helper().request("sim.scene", s);
  const tool = async (name, more = {}) => said(await env.host.callTool("pkm.desktop", name, { taskId, ...more }));
  if (allow) { await env.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow" }); await env.until(taskId, x => x.state === "running"); }
  return { ...env, taskId, tool, status: more => tool("desktop_task_status", more), window: async (app = "draw.exe") => (await tool("look_around")).windows.find(w => w.app === app)?.window };
}

describe("with its own hands", { concurrency: true, skip }, () => {
  test("it looks around in words, takes one picture as a file, does all of it in one go and compares by data", { timeout: 60_000 }, async t => {
    const e = await own(t, { allow: false });
    await assert.rejects(e.tool("look_around"), /busy: the user did not allow it yet/);
    const card = (await e.helper().request("sim.state")).overlay.card, text = JSON.stringify(card);
    assert.match(text, /no model of PKM looks at your screen/);
    assert.doesNotMatch(text, /The model .* gets pictures|tokens/);
    await e.click("grant", "allow");
    await e.until(e.taskId, x => x.state === "running");
    const s = await e.status();
    assert.deepEqual([s.state, /look_around, capture, run_stretch, read_back/.test(s.waiting)], ["ready", true]);

    const around = await e.tool("look_around"), draw = around.windows.find(w => w.app === "draw.exe");
    assert.deepEqual([around.screens.length, draw.title, draw.at, draw.front, draw.screen], [1, "Drawing - Draw", [200, 100, 900, 600], true, 1]);
    const inside = (await e.tool("look_around", { find: { app: "draw" } })).window;
    assert.ok(inside.controls.includes("button “Red” [80, 10, 60, 26]") && inside.controls.includes("edit “Name” [670, 60, 200, 26]"), inside.controls.join("\n"));

    const shot = await e.tool("capture", { window: draw.window });
    assert.equal(JSON.stringify(shot).length < 600, true, "a path, never the picture");
    const image = png(shot.file.path);
    assert.deepEqual([image.width, image.height, image.at(300, 300), shot.scale], [900, 600, "#ffffff", 1]);
    const again = await e.tool("capture", { window: draw.window });
    assert.deepEqual([again.file.path, /nothing changed/.test(again.unchanged)], [shot.file.path, true]);

    const r = await e.tool("run_stretch", { window: draw.window, title: "Draw the plan", size: [900, 600], undo: ["CTRL", "Z"], parts: [...PARTS, { id: "form", steps: [{ set: "Name", to: "Anna 安娜" }, { click: "Add row", once: true, seen: { text: "Row 1 was added" } }] }] });
    assert.deepEqual([r.status, r.done, r.of, r.left, r.unproven, r.parts, r.user, r.summary], ["done", 11, 11, 0, 0, ["Red", "Blue", "Green", "form"], [], "11 of 11 steps are done, all of them seen."], JSON.stringify(r));
    const back = await e.tool("read_back", { window: draw.window, points: [[40, 100], [40, 200], [54, 324], [620, 500], [5000, 1]], controls: true });
    assert.deepEqual(back.colours, [RED, BLUE, GREEN, "#ffffff", null]);
    assert.ok(back.controls.some(c => /^edit “Name” .* = “Anna 安娜”/.test(c)) && back.controls.some(c => /Row 1 was added/.test(c)));
    const end = await e.tool("desktop_task_stop", { done: true, reason: "The plan is drawn." });
    assert.deepEqual([end.state, end.result.summary], ["done", "The plan is drawn."]);
    assert.equal(e.model.state?.sent?.length ?? 0, 0, "no model");
    assert.equal((await e.host.call("pkm.desktop", "tasks.list", {})).tasks[0].usage.calls, 0);
  });

  test("the user takes the mouse in the middle: it waits, the caller hears nothing it has to do, and it goes on to the end", { timeout: 60_000 }, async t => {
    const e = await own(t), window = await e.window();
    const long = PARTS.map(p => ({ ...p, steps: p.steps.map(s => ({ ...s, gapUs: 12_000 })) }));
    const first = await e.tool("run_stretch", { window, parts: long, undo: ["CTRL", "Z"], waitSeconds: 0 });
    assert.equal(first.status, "running");
    await assert.rejects(e.tool("capture", { window }), /busy: a stretch runs/);
    await wait(700);
    await e.helper().request("sim.physical", { kind: "mouse" });
    await wait(200);
    assert.match((await e.task(e.taskId)).steps.at(-1).intent, /You took over\. PKM stopped at step \d/);
    const s = await e.status({ waitSeconds: 30 });
    assert.deepEqual([s.state, s.stretch.status, s.stretch.left], ["ready", "done", 0], JSON.stringify(s));
    const back = await e.tool("read_back", { window, points: [[40, 100], [40, 200], [40, 300]] });
    assert.deepEqual(back.colours, [RED, BLUE, GREEN]);
  });

  test("what is sent is asked for each time, and a no is an end the caller is told not to work around", { timeout: 60_000 }, async t => {
    const e = await own(t, { scenes: [], goal: "Answer the mail" }), window = await e.window("OUTLOOK.EXE");
    const send = { window, steps: [{ click: "Message body" }, { type: "Thank you" }, { click: "Send" }, { wait: 10 }] };
    const run = e.tool("run_stretch", send);
    const c = await e.until(e.taskId, x => x.state === "confirm");
    assert.match(JSON.stringify(c.confirm), /Send/);
    assert.equal((await e.helper().request("sim.state")).log.includes("sent"), false);
    await e.host.call("pkm.desktop", "user.confirm", { taskId: e.taskId, confirmId: c.confirm.confirmId, decision: "proceed" });
    const yes = await run; assert.equal(yes.status, "done", JSON.stringify(yes));
    const second = e.tool("run_stretch", { window, steps: [{ click: "Send" }] });
    const d = await e.until(e.taskId, x => x.state === "confirm");
    await e.host.call("pkm.desktop", "user.confirm", { taskId: e.taskId, confirmId: d.confirm.confirmId, decision: "stop" });
    const no = await second;
    assert.deepEqual([no.status, no.code, no.left], ["halted", "needs-ok", 1]);
    assert.equal((await e.helper().request("sim.state")).log.filter(l => l === "sent").length, 1);
  });

  test("a button that comes up in the middle of the area is looked at before it is pressed, also when it runs as an Action", { timeout: 60_000 }, async t => {
    const dots = { undo: ["CTRL", "Z"], steps: Array.from({ length: 60 }, (_, i) => ({ path: [[60 + (i % 20) * 20, 100 + Math.floor(i / 20) * 40]], colour: "#000000", width: 3 })) };
    for (const [name, words] of [["Buy now", /Buy now|buy/i], ["", /no name/]]) for (const by of ["tool", "action"]) {
      const e = await own(t, { goal: "Fill the area", scenes: [{ show: "canvas", x: 200, y: 100 }, { show: "canvas-button", after: 70, name, x: 200, y: 160, width: 160, height: 40 }] });
      const run = by === "tool" ? e.tool("run_stretch", { find: { app: "draw" }, within: [10, 60, 640, 500], ...dots }) : e.host.call("pkm.desktop", "stretch", { find: { app: "draw" }, within: [10, 60, 640, 500], parts: [dots], undo: dots.undo });
      // First: this window is one picture for Windows. His yes is for all of it.
      const surface = await e.until(e.taskId, x => x.state === "confirm");
      assert.match(surface.confirm.why, /Windows says nothing about what is at these places/);
      await e.host.call("pkm.desktop", "user.confirm", { taskId: e.taskId, confirmId: surface.confirm.confirmId, decision: "proceed" });
      const c = await e.until(e.taskId, x => x.state === "confirm" && x.confirm.confirmId !== surface.confirm.confirmId);
      assert.match(`${c.confirm.why} ${c.confirm.label}`, words);
      assert.equal((await e.helper().request("sim.state")).log.some(l => l === `click ${name}`), false, "not pressed before he was asked");
      await e.host.call("pkm.desktop", "user.confirm", { taskId: e.taskId, confirmId: c.confirm.confirmId, decision: "stop" });
      const r = await run;
      assert.equal(by === "tool" ? r.code : r.$failed.code, "needs-ok", JSON.stringify(r));
      assert.ok(r.done > 5 && r.left > 5);
      assert.equal((await e.helper().request("sim.state")).log.some(l => l === `click ${name}`), false);
    }
  });

  test("nothing that sends goes into the setup of a part, and a text with a line break is looked at as Enter", { timeout: 60_000 }, async t => {
    const e = await own(t, { scenes: [], goal: "Answer the mail" }), window = await e.window("OUTLOOK.EXE");
    const r = await e.tool("run_stretch", { window, parts: [{ id: "a", setup: [{ click: "Send" }], steps: [{ wait: 1 }, { wait: 1 }, { wait: 1 }, { wait: 1 }] }] });
    assert.deepEqual([r.status, r.code], ["halted", "input"]);
    for (const undo of [["ENTER"], ["CTRL", "ENTER"]]) await assert.rejects(e.tool("run_stretch", { window, undo, steps: [{ wait: 1 }] }), /undo is the shortcut/);
    const two = e.tool("run_stretch", { window, steps: [{ click: "Message body" }, { type: "Hello\nAnna" }, { wait: 1 }, { wait: 1 }] });
    const c = await e.until(e.taskId, x => x.state === "confirm");
    await e.host.call("pkm.desktop", "user.confirm", { taskId: e.taskId, confirmId: c.confirm.confirmId, decision: "stop" });
    assert.equal((await two).code, "needs-ok");
    assert.equal((await e.helper().request("sim.state")).log.includes("sent"), false);
  });

  test("a step, a picture, a step, a picture is refused by the code", { timeout: 60_000 }, async t => {
    const e = await own(t), window = await e.window();
    await e.tool("capture", { window, small: true });
    for (let i = 1; i < 4; i++) await e.tool("capture", { window, region: [i * 10, 60, 200, 200] });
    await assert.rejects(e.tool("capture", { screen: 1 }), /budget: 4 pictures were taken and 0 steps done/);
    await assert.rejects(e.tool("read_back", { window, file: true }), /budget/);
    for (let i = 0; i < 6; i++) await e.tool("run_stretch", { window, steps: [{ click: "Red" }] });
    await assert.rejects(e.tool("run_stretch", { window, steps: [{ click: "Red" }] }), /budget: 6 stretches of fewer than 4 steps.*Put what belongs together into one/s);
    // Work earns the next look.
    assert.equal((await e.tool("run_stretch", { window, steps: Array.from({ length: 16 }, (_, i) => ({ path: [[40 + i * 30, 100], [40 + i * 30, 400]], colour: RED })) })).status, "done");
    const more = await e.tool("capture", { window });
    assert.equal(more.picturesLeft, 0);
  });

  test("steps from a file: only the one that is meant, and only inside of the part that was named", { timeout: 60_000 }, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-")), file = path.join(dir, "lines.json");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const e = await own(t), window = await e.window(), within = [10, 60, 640, 500], setup = Object.fromEntries(PARTS.map(p => [p.id, p.setup]));
    const write = plan => { fs.writeFileSync(file, JSON.stringify(plan)); return createHash("sha256").update(fs.readFileSync(file)).digest("hex"); };
    const run = more => e.tool("run_stretch", { window, file, within, setup, ...more });
    const digest = write({ undo: ["CTRL", "Z"], parts: PARTS.map(({ setup: _, ...p }) => p) });
    await assert.rejects(run({ digest: digest.replace(/^./, c => c === "0" ? "1" : "0") }), /its digest is another/);
    assert.deepEqual([(await run({ digest, only: ["Blue"] })).parts, (await run({ digest })).status], [["Blue"], "done"]);
    for (const [bad, why] of [[{ steps: [{ path: [[40, 100], [700, 100]], colour: RED }] }, /step 1 of part 1 is no line or point inside/], [{ steps: [{ click: "Add row" }] }, /no line or point/], [{ steps: [{ keys: ["CTRL", "S"] }] }, /no line or point/], [{ parts: [{ steps: [], setup: [{ click: "Red" }] }] }, /lines and points only/]]) {
      write(bad);
      await assert.rejects(run({ setup: undefined }), why);
    }
    fs.writeFileSync(file, "secret text of somebody");
    await assert.rejects(run({}), error => /is no JSON \(line 1, column 1\)/.test(error.message) && !/secret/.test(error.message));
    await assert.rejects(run({ file: path.join(dir, "none.json") }), /cannot be read/);
    assert.equal((await e.helper().request("sim.state")).log.some(l => /Add row|CTRL\+S/.test(l)), false);
  });

  test("two large screens: the open window on the one that is meant is used, not the small one, and the other screen is read in full", { timeout: 90_000 }, async t => {
    const e = await own(t, { goal: "Copy what is on screen 2 into the drawing on screen 1", scenes: [{ show: "screens", screens: [{ name: "a", x: 0, y: 0, width: 3840, height: 2160, scale: 1.5 }, { name: "b", x: -3840, y: 0, width: 3840, height: 2160, scale: 2 }] },
      { show: "canvas", x: 100, y: 100 }, { show: "small", app: "draw.exe" }, { show: "canvas", x: 900, y: 400 }, { show: "window", app: "notepad.exe", x: -3000, y: 500 }] });
    const a = await e.tool("look_around");
    assert.deepEqual(a.screens.map(s => [s.at[0], s.scale]).sort((x, y) => x[0] - y[0]), [[-3840, 2], [0, 1.5]]);
    assert.deepEqual(a.windows.filter(w => w.app === "draw.exe").map(w => !!w.minimized), [false, true]);
    const two = a.windows.find(w => w.app === "notepad.exe").screen, one = a.windows.find(w => w.app === "draw.exe" && !w.minimized).screen;
    assert.notEqual(one, two);
    const shot = await e.tool("capture", { screen: two });
    assert.deepEqual([shot.file.width, shot.file.height, shot.scale], [3840, 2160, 2]);
    assert.equal(png(shot.file.path).at(3840 - 3000 + 20, 700), "#fafafa");
    const r = await e.tool("run_stretch", { find: { app: "draw", screen: one }, parts: PARTS });
    assert.equal(r.status, "done", JSON.stringify(r));
    assert.equal((await e.tool("look_around")).windows.filter(w => w.minimized).length, 1, "the small one stays small");
    await assert.rejects(e.tool("capture", { find: { app: "paintbrush" } }), /window-gone: no open window of paintbrush/);
  });

  test("what the task may not see is black, and is not named", { timeout: 60_000 }, async t => {
    const e = await own(t, { args: { apps: ["draw.exe"] } }), a = await e.tool("look_around");
    const others = a.windows.filter(w => w.app !== "draw.exe");
    assert.ok(others.length >= 3 && others.every(w => w.notYours && w.window === undefined && w.title === undefined), JSON.stringify(a.windows));
    const image = png((await e.tool("capture", { screen: 1 })).file.path);
    assert.deepEqual([image.at(60, 40), image.at(500, 400)], ["#000000", "#ffffff"]);
    const id = (await e.helper().request("own.windows")).windows.length;
    await assert.rejects(e.tool("capture", { window: 1 }), /not-allowed|window-gone/);
    assert.ok(id);
  });

  test("a caller that went away does not keep the computer", { timeout: 60_000 }, async t => {
    const e = await own(t, { timing: { ownIdleMs: 600 } });
    const end = await e.until(e.taskId, x => x.state === "done");
    assert.match(end.reason, /nothing was done for 10 minutes/);
    await assert.rejects(e.tool("look_around"), /the task is done/);
  });
});
