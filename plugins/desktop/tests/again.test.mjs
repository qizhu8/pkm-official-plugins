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
  const e = await show(t, { manuals: null });
  await e.begin();
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250);
  await e.h("click", { name: "Type" }); await e.wait(450); await e.h("click", { name: "QR" }); await e.wait(450);
  await e.h("click", { name: "Show price" }); await e.wait(450); await e.h("drag", { name: "Size", dx: 60 }); await e.wait(450);
  await e.h("click", { name: "Add barcode" }); await e.wait(700);
  const id = await e.stop(), r = await e.rec("get", { id }), first = r.parts[0].first;
  await e.rec("part", { id, first, name: "Add a barcode" }); await e.rec("keep", { id, first });
  const c = await repeat(e, id, first, { Number: "4005900", Type: "Code 39" });
  assert.deepEqual([c.state, c.why, c.saw], ["proven", undefined, "Code 39 4005900"]);
  assert.deepEqual([c.now.labels, c.now.price, c.now.size], [["Code 39 4005900"], true, 80]);
  assert.match(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "labels", "other", "add-a-barcode.md"), "utf8"), /proof: \[".*<Type> <Number>/);
  // Something in it was changed afterwards: what was seen does not count for that.
  await e.rec("step", { id, step: r.steps.at(-2).id, remove: true });
  assert.equal((await e.rec("get", { id })).tried[first].old, true);
});

test("a line in the drawing program: drawn again as a part of the canvas, and seen on the picture; one step can be tried alone", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { manuals: null, front: "mspaint.exe" });
  await e.begin();
  await e.h("click", { name: "Pencil" }); await e.wait(450);
  await e.h("drag", { name: "Using Pencil tool on Canvas", dx: 140, dy: 60 }); await e.wait(500);
  const id = await e.stop(), r = await e.rec("get", { id }), first = r.parts[0].first;
  assert.deepEqual([r.parts.map(p => p.name), await e.says(id)], [["Draw with “Pencil”"], ["Click “Pencil”", "Draw a line on the canvas with “Pencil”, from the middle to the lower right"]]);
  await e.rec("keep", { id, first });
  const c = await repeat(e, id, first, {}, { front: "mspaint.exe" });
  if (c.state !== "proven") console.log(c.step, JSON.stringify((await e.helper().request("sim.state")).log), JSON.stringify((await e.helper().request("sim.state")).windows)); assert.deepEqual([c.state, c.why], ["proven", undefined]); assert.match(c.saw, /^[6-9] of 9 places/);
  const one = await repeat(e, id, first, {}, { front: "mspaint.exe", only: r.steps[0].id });
  assert.equal(one.state, "done");
});
test("before something is written over he is asked, and no is no; a missing button stops it where it is", { skip, timeout: 90_000 }, async t => {
  const e = await show(t, { manuals: null });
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
