// What the Agent could not do, he shows: only what he ticks, one after the other, with "Skip" and "I don't know either"; then PKM practises each once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { skip } from "./support/session.mjs";
import { fs, path, show } from "./support/show.mjs";
import { leftOf } from "../dist/index.js";

const text = functions => () => ({ text: JSON.stringify({ about: "Draws.", functions }) }), USER = { actor: "user:local", userAction: true };
test("he shows two of four, knows one no better, and what he showed is learned after one practice at another place; he is asked for the rest no more", { skip, timeout: 120_000 }, async t => {
  let way = "Ctrl+B";
  const plan = key => name => ({ name, area: "Draw", expect: `It can ${name.toLowerCase()}.`, steps: [{ key }], check: { opens: "Nothing like it" } });
  const e = await show(t, { front: "mspaint.exe", script: Array.from({ length: 12 }, () => () => text(way ? ["Draw a line", "Draw dots", "Zoom in", "Turn it"].map(plan(way)) : [])((way = ""))) }), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), state = () => e.rec("state");
  const until = async (check, what, ms = 30_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} ${JSON.stringify(await state())}`); await new Promise(r => setTimeout(r, 30)); } };
  const scene = () => e.helper().request("sim.scene", { show: "basics", starts: "mspaint.exe" });
  assert.equal((await state()).left, undefined);
  const run = async () => { const was = e.helper(); await call("learn.start", { app: "Paint", limit: 100 }); await until(() => e.helper() !== was, "its helper"); await e.helper().request("sim.scene", { show: "basics" }); await e.click("grant", "allow"); return until(async () => { const s = await state(); return !s.learning && s.left; }, "the run is over"); };
  // Tried in one way: that is no reason to ask him yet.
  const first = await run();
  assert.deepEqual([first.untried, first.items], [4, []]);
  way = "Ctrl+I";
  const left = await run();
  assert.deepEqual([left.app, left.items.map(i => i.name)], ["mspaint.exe", ["Draw a line", "Draw dots", "Zoom in", "Turn it"]]);
  const id = n => left.items.find(i => i.name === n).id;
  const before = e.helper(); await e.rec("left.show", { app: left.app, ids: [id("Draw a line"), id("Zoom in"), id("Turn it")], lang: "en" });
  const task = e.helper(); assert.notEqual(task, before); await task.request("sim.scene", { show: "basics", starts: "mspaint.exe" }); await e.click("grant", "allow");
  const next = name => until(async () => { const s = await state(); return s.recording?.state === "recording" && s.lesson.items.find(i => i.state === "shows")?.name === name; }, name);
  await next("Draw a line");
  const bar = async () => (await e.helper().request("sim.stage")).at(-1).bar;
  assert.deepEqual([(await bar()).words, (await bar()).buttons.map(b => b.do)], ["Show me: Draw a line", ["mic", "skip", "nobody", "stop"]]);
  await e.h("click", { name: "Pencil" }); await e.wait(450); await e.h("drag", { name: "Using Pencil tool on Canvas", dx: 140, dy: 60 }); await e.wait(500);
  assert.deepEqual((await bar()).buttons.map(b => b.do), ["mic", "undo", "stop"]);
  await e.h("button", { which: "stop" });
  await next("Zoom in"); await e.h("button", { which: "nobody" });
  await next("Turn it"); await e.h("button", { which: "skip" });
  const { lesson } = await until(async () => { const s = await state(); return s.lesson?.phase === "over" && s; }, "practised");
  assert.deepEqual(lesson.items.map(i => [i.name, i.state, i.why]), [["Draw a line", "learned", undefined], ["Zoom in", "nobody", undefined], ["Turn it", "skipped", undefined]]);
  // Its hand drew somewhere else than he did, and took it back.
  const did = (await task.request("sim.state")).log; assert.ok(did.some(l => /CTRL\+(Z|VK5A)|undo/i.test(l)), JSON.stringify(did.slice(-6)));
  const m = (await call("learn.get")).manuals[0], f = m.functions.find(x => x.name === "Draw a line");
  assert.deepEqual([f.state, f.by, f.id], ["proven", "together", id("Draw a line")], "it is that very function");
  await e.rec("left.over");
  assert.deepEqual((await state()).left.items.map(i => i.name), ["Draw dots", "Turn it"], "what nobody knows is not asked again");
  await e.rec("left.later", { app: left.app, ids: [id("Draw dots"), id("Turn it")] });
  assert.deepEqual((await state()).left.items, []);
});

test("what was never tried, or tried in one way only, is no reason to ask him: it says how many are left for the Agent", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { front: "mspaint.exe" }), dir = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/calc/_data"), tries = n => Array.from({ length: n }, (_, i) => ({ at: 1, steps: `[${i}]`, saw: "nothing" }));
  const f = (name, state, n, more = {}) => ({ id: `sums/${name}`, name, area: "Sums", labels: [], sentence: "", steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, state, ...(n ? { why: "Tried, not seen: “Pi” is not in sight" } : {}), machine: { tries: tries(n), ...more } });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify({ app: "calc", name: "Calculator", match: ["calc.exe"], at: 1, about: "", cautions: [], data: {}, functions: [f("Insert pi", "new", 0), f("Factorial", "partly", 1), f("Absolute value", "partly", 2), f("Save", "new", 0, { refused: true })] }));
  const item = (name, state) => ({ id: `sums/${name}`, name, area: "Sums", expect: "", state, tries: 1, ...(state === "partly" ? { why: "Tried, not seen: “Pi” is not in sight" } : {}) });
  const run = l => leftOf({ dataDir: e.host.dataDir("pkm.desktop"), manifest: { id: "pkm.desktop" }, store: {}, log: { warn: () => undefined }, call: async () => { throw new Error("no enabled plugin provides it"); } }, "calc.exe", l && { items: l });
  for (const r of [await run(null), await run([item("Insert pi", "expected"), item("Factorial", "partly"), item("Absolute value", "partly")])]) {
    assert.equal(r.untried, 2);
    assert.deepEqual(r.items.map(i => [i.name, !!i.why]), [["Absolute value", true]]);
  }
});

test("he shows what reaches outside of the program: it is written down, and PKM never does it by itself to practise", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { front: "mspaint.exe" }), dir = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data"), state = () => e.rec("state");
  const until = async (check, what) => { for (const end = Date.now() + 20_000; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} ${JSON.stringify(await state())}`); await new Promise(r => setTimeout(r, 30)); } };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify({ app: "mspaint", name: "Paint", match: ["mspaint.exe"], at: 1, about: "", cautions: [], data: {}, functions: [{ id: "file/send", name: "Send by mail", area: "File", labels: [], sentence: "", steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, state: "new", machine: { refused: true } }] }));
  const before = e.helper(); await e.rec("left.show", { app: "mspaint.exe", ids: ["file/send"], lang: "en" });
  await until(() => e.helper() !== before, "its helper"); await e.helper().request("sim.scene", { show: "basics", starts: "mspaint.exe" }); await e.click("grant", "allow");
  await until(async () => (await state()).recording?.state === "recording", "it is recorded"); await e.wait(500);
  await e.h("click", { name: "Pencil" }); await e.wait(500);
  const did = async () => JSON.stringify((await e.helper().request("sim.state")).log).length, was = await did();
  await e.h("button", { which: "stop" });
  const { lesson } = await until(async () => { const s = await state(); return s.lesson?.phase === "over" && s; }, "it is over");
  assert.deepEqual(lesson.items.map(i => [i.name, i.state]), [["Send by mail", "shown"]]);
  assert.equal(await did(), was, "nothing was done after he had shown it");
});
