// PKM does once more what he showed, with other values: it finds the things by their names, looks after each step, and stops where it is different.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { skip } from "./support/session.mjs";
import { show } from "./support/show.mjs";

/** The program as he left it: a new helper of the simulation knows nothing of the one before. */
async function repeat(e, id, first, values = {}, { allow = true, during, only, front = "labels.exe" } = {}) {
  const old = e.helper(), doing = e.rec("again", { id, first, values, only, lang: "en" });
  const until = async (check, what) => { for (const end = Date.now() + 40_000; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await new Promise(r => setTimeout(r, 40)); } };
  await until(() => e.helper() !== old, "a new helper");
  await e.helper().request("sim.scene", front === "mspaint.exe" ? { show: "basics", starts: front } : { show: "littles", front });
  await e.click("grant", allow ? "allow" : "deny");
  await doing;
  let asked = 0;
  return until(async () => { const r = await e.rec("get", { id }), t = r.tried?.[only ? `only:${only}` : first]; if (!t) return null; if (t.state !== "running") return { ...t, r, asked, now: allow ? await e.helper().request("sim.littles").catch(() => null) : null }; if (await during?.()) asked++; return null; }, "an end");
}

describe("PKM repeats it", { concurrency: 4 }, () => {
test("with another number and another kind: it is done, a program saw it, and the manual says proven", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, {});
  await e.begin();
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250);
  await e.h("click", { name: "Type" }); await e.wait(450); await e.h("click", { name: "QR" }); await e.wait(450);
  await e.h("click", { name: "Show price" }); await e.wait(450); await e.h("drag", { name: "Size", dx: 60 }); await e.wait(450);
  await e.h("click", { name: "Add barcode" }); await e.wait(700);
  const id = await e.stop(), r = await e.rec("get", { id }), first = r.parts[0].first;
  await e.rec("part", { id, first, name: "Add a barcode" }); await e.rec("keep", { id, first });
  const c = await repeat(e, id, first, { Number: "4005900", Type: "Code 39" });
  assert.deepEqual([c.state, c.why, c.saw], ["proven", undefined, "Code 39 4005900"]);
  assert.deepEqual([c.undone, c.r.stages[first].at(-1)], [undefined, { stage: "undo", state: "open" }], "nothing tells how it is taken back: it is not tried");
  assert.deepEqual([c.now.labels, c.now.price, c.now.size], [["Code 39 4005900"], true, 80]);
  assert.match(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "labels", "other", "add-a-barcode.md"), "utf8"), /proof: \[".*<Type> <Number>/);
  // Something in it was changed afterwards: what was seen does not count for that.
  await e.rec("step", { id, step: r.steps.at(-2).id, remove: true });
  assert.equal((await e.rec("get", { id })).tried[first].old, true);
});

test("a line in the drawing program: drawn again as a part of the canvas, and seen on the picture; one step can be tried alone", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { front: "mspaint.exe" });
  await e.begin();
  await e.h("click", { name: "Pencil" }); await e.wait(450);
  await e.h("drag", { name: "Using Pencil tool on Canvas", dx: 140, dy: 60 }); await e.wait(500);
  const id = await e.stop(), r = await e.rec("get", { id }), first = r.parts[0].first;
  assert.deepEqual([r.parts.map(p => p.name), await e.says(id)], [["Draw with “Pencil”"], ["Click “Pencil”", "Draw a line on the canvas with “Pencil”, from the middle to the lower right"]]);
  await e.rec("keep", { id, first });
  assert.deepEqual((await e.rec("get", { id })).stages[first].map(s => s.state), ["said", "said", "said", "open"]);
  const c = await repeat(e, id, first, {}, { front: "mspaint.exe" });
  if (c.state !== "proven") console.log(c.step, JSON.stringify((await e.helper().request("sim.state")).log), JSON.stringify((await e.helper().request("sim.state")).windows)); assert.deepEqual([c.state, c.why], ["proven", undefined]); assert.match(c.saw, /^[6-9] of 9 places/);
  // Taken back with Ctrl+Z, and all is as before: so it is known how to undo it, and nothing is left on his picture.
  assert.equal(c.undone, true);
  assert.deepEqual(c.r.stages[first].map(s => [s.stage, s.state, s.text]), [["where", "proven", "Pencil"], ["use", "proven", "2"], ["result", "proven", "there is a line where it was dragged."], ["undo", "proven", "Ctrl+Z"]]);
  const f = JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "mspaint", "_data", "desktop.json"), "utf8")).functions[0];
  assert.deepEqual([f.state, f.unknown, f.machine.plan.steps[0], f.machine.elements[0].name, f.machine.plan.check, f.machine.stages.length], ["proven", [], { press: "s1" }, "Pencil", { ink: "line" }, 4]);
  // Used in another window later, where the same buttons have other numbers.
  const { remap } = await import("../dist/index.js"), now = [{ k: "k1", role: "button", name: "Fill" }, { ...f.machine.elements[0], k: "k7" }];
  assert.deepEqual([remap(f.machine.plan, f.machine.elements, now)?.steps[0], remap(f.machine.plan, f.machine.elements, now.slice(0, 1))], [{ press: "k7" }, null]);
  const one = await repeat(e, id, first, {}, { front: "mspaint.exe", only: r.steps[0].id });
  assert.equal(one.state, "done");
});
test("he takes it back while he shows it: that is how it is undone, no step of it", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { front: "mspaint.exe" });
  await e.begin();
  await e.h("click", { name: "Pencil" }); await e.wait(450);
  await e.h("drag", { name: "Using Pencil tool on Canvas", dx: 140, dy: 60 }); await e.wait(400); await e.h("key", { keys: ["CTRL", "Z"] }); await e.wait(500);
  const id = await e.stop(), r = await e.rec("get", { id }), p = r.parts[0];
  assert.deepEqual([r.parts.length, p.steps.length, r.says[p.undo].text, r.stages[p.first].at(-1)], [1, 2, "Press Ctrl+Z", { stage: "undo", state: "said", text: "Press Ctrl+Z" }]);
});
test("in the middle of a task he shows a part: the task waits, what he did is in the manual, and the task does it with another value", { skip, timeout: 60_000 }, async t => {
  let task;
  const e = await show(t, { opened: x => { task = x; } }), user = { actor: "user:local", userAction: true };
  const { taskId } = await e.start("Make a label", { apps: ["labels.exe"], hands: true }), mine = e.helper();
  await mine.request("sim.scene", { show: "littles", front: "labels.exe" });
  await e.click("grant", "allow"); await e.until(taskId, x => x.state === "running");
  await assert.rejects(e.rec("windows"), /./, "a recording of its own does not begin beside a task");
  const came = task.showOne({ app: "labels.exe", name: "Add a barcode", area: "Labels", lang: "en" });
  for (const end = Date.now() + 8000; (await e.rec("state")).recording?.state !== "recording"; ) { if (Date.now() > end) throw new Error("never began"); await new Promise(r => setTimeout(r, 30)); }
  assert.equal(task.state, "paused");
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250); await e.h("click", { name: "Add barcode" }); await e.wait(700);
  await e.stop();
  const one = await came;
  assert.deepEqual([one.fn.id, one.fn.state, one.fn.by, one.fn.unknown], ["labels/add-a-barcode", "partly", "you", ["how to undo it"]]);
  assert.deepEqual([(await e.rec("state")).asked, task.state], [[], "paused"]);
  await task.resume("user:local");
  const did = await task.doShown({ recording: one.recording, first: one.first, values: { Number: "4005900" }, lang: "en" });
  assert.deepEqual([did.state, did.saw, did.undone, (await mine.request("sim.littles")).labels], ["proven", "EAN-13 4005900", undefined, ["EAN-13 4005900"]]);
  assert.deepEqual(task.trail.steps.slice(-2).map(s => [s.how, s.state, s.name]), [["shown", "done", "Add a barcode"], ["shown", "done", "Add a barcode"]]);
});
test("before something is written over he is asked, and no is no; a missing button stops it where it is", { skip, timeout: 90_000 }, async t => {
  const e = await show(t, {});
  await e.begin();
  await e.h("click", { name: "Export…" }); await e.wait(500); await e.h("type", { text: "old.png" }); await e.wait(300); await e.h("click", { name: "Save" }); await e.wait(500); await e.h("click", { name: "Yes" }); await e.wait(2400);
  const id = await e.stop(), first = (await e.rec("get", { id })).parts[0].first, asks = answer => async () => { const c = (await e.host.call("pkm.desktop", "tasks.list")).tasks[0]?.confirm?.confirmId; if (!c) return false; await e.click(c, answer); return true; };
  const no = await repeat(e, id, first, {}, { during: asks("stop") });
  assert.deepEqual([no.state, JSON.parse(no.why).is, no.now.exported, no.asked > 0], ["stopped", "no", null, true]);
  const yes = await repeat(e, id, first, { "File name": "new.png" }, { during: asks("proceed") });
  // Under another name there is nothing to replace: the question he answered then does not come.
  assert.deepEqual([yes.state, JSON.parse(yes.why)], ["differs", { is: "result", name: "Replace?" }]);
  const same = await repeat(e, id, first, {}, { during: asks("proceed") });
  assert.deepEqual([same.state, same.why, same.saw], ["proven", undefined, "Exported old.png"]);
});
});
