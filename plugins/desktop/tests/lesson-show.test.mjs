// What the Agent could not do, he shows: only what he ticks, one after the other, with "Skip" and "I don't know either"; then PKM practises each once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { skip } from "./support/session.mjs";
import { show } from "./support/show.mjs";

const text = functions => () => ({ text: JSON.stringify({ about: "Draws.", functions }) }), USER = { actor: "user:local", userAction: true };
test("he shows two of four, knows one no better, and what he showed is learned after one practice at another place; he is asked for the rest no more", { skip, timeout: 120_000 }, async t => {
  const plan = name => ({ name, area: "Draw", expect: `It can ${name.toLowerCase()}.`, steps: [{ key: "Ctrl+B" }], check: { opens: "Nothing like it" } });
  const e = await show(t, { front: "mspaint.exe", script: [text(["Draw a line", "Draw dots", "Zoom in", "Turn it"].map(plan)), text([]), text([]), text([]), text([])] }), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), state = () => e.rec("state");
  const until = async (check, what, ms = 30_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} ${JSON.stringify(await state())}`); await new Promise(r => setTimeout(r, 30)); } };
  const scene = () => e.helper().request("sim.scene", { show: "basics", starts: "mspaint.exe" });
  assert.equal((await state()).left, undefined);
  await call("learn.start", { app: "Paint", limit: 100 }); await e.helper().request("sim.scene", { show: "basics" }); await e.click("grant", "allow");
  const { left } = await until(async () => { const s = await state(); return s.left && s; }, "the run is over");
  if (!left.items.length) console.log(JSON.stringify((await call("learn.get")).session).slice(0, 1500));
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
