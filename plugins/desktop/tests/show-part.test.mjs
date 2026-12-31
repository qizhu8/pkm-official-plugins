// A part of his own task that PKM cannot do: "Let me show you". He does it himself on the same document, it is written into the manual, and the task goes on.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { skip } from "./support/session.mjs";
import { show } from "./support/show.mjs";

const STORED = fs.readFileSync(new URL("./fixtures/paint-2026-12-30.json", import.meta.url), "utf8"), USER = { actor: "user:local", userAction: true }, parts = l => ({ text: JSON.stringify({ parts: l }) });
const k = name => JSON.parse(STORED).data.elements.find(e => e.name === name).k;
/** The pencil part presses the eraser: it leaves no ink, and the other way it is told does not either. */
const BAD = { steps: [{ press: k("Eraser") }, { drag: [[.2, .75], [.6, .75]] }], check: { ink: "drag" } }, NAME = "A wavy line below";
const PLAN = () => parts([{ name: "Red rectangle", do: "shapes/draw-a-rectangle-shape", at: [[[.25, .2], [.75, .5]]], colour: "red", shape: "rectangle" }, { name: NAME, ...BAD, learn: { name: "Draw a wavy line", area: "Draw", does: "A wavy line." } }]);
const again = () => ({ text: JSON.stringify({ about: "", functions: [{ name: "x", area: "Draw", expect: "x", ...BAD }] }) });
async function begun(t, script, timing = {}) {
  // The recording has a helper of its own, and so a desktop of its own: there Paint is started for it.
  let first = 0;
  const e = await show(t, { script: [PLAN, again, again, ...script], front: "mspaint.exe", wrap: l => Object.assign(l, first++ ? {} : { scene: true }), timing: { grantTimeoutMs: 20_000, ...timing } }), dir = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data"), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "desktop.json"), STORED);
  const { taskId } = await call("user.start", { goal: "In Paint: a red rectangle and a wavy line below" });
  await e.helper().request("sim.scene", { show: "basics", real: true });
  await e.until(taskId, x => x.approvalId || x.state === "needs-grant" && !x.thinks, 5000);
  await e.click("grant", "allow");
  const asks = await e.until(taskId, x => x.trail?.asks || x.endedAt, 40_000);
  return { ...e, call, taskId, asks: asks.trail.asks, asked: asks };
}
describe("a part that fails", { concurrency: 4 }, () => {
  test("he shows it: it is done, stands in the manual as shown by him, and nothing of it is tried again", { skip, timeout: 90_000 }, async t => {
    const e = await begun(t, [() => assert.fail("no more questions")]);
    assert.equal(e.asks?.text, `I can't get this done: ${NAME}. In 60 s I look for a way myself.`, e.asked.result?.summary);
    assert.deepEqual(e.asks.buttons.map(b => b.label), ["Let me show you", "Look for a way", "Leave it out", "Stop"]);
    await e.call("trail.answer", { taskId: e.taskId, ask: e.asks.id, button: "show" });
    for (const end = Date.now() + 10_000; (await e.rec("state")).recording?.state !== "recording";) { if (Date.now() > end) throw new Error("never began"); await new Promise(r => setTimeout(r, 30)); }
    await e.h("click", { name: "Pencil" }); await e.wait(400); await e.h("drag", { name: "Using Pencil tool on Canvas", dx: 140, dy: 60 }); await e.wait(500);
    await e.stop();
    const r = await e.until(e.taskId, x => x.endedAt, 30_000);
    assert.equal(r.state, "done", r.result?.summary ?? r.reason);
    assert.deepEqual(r.trail.steps.map(s => [s.how, s.state]), [["action", "done"], ["shown", "done"]]);
    const book = JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data/desktop.json"), "utf8")), f = book.functions.find(f => f.name === "Draw a wavy line");
    assert.deepEqual([f?.by, f?.state], ["you", "partly"]);
    assert.equal(book.data.tasks, undefined, "what he did himself is no task that PKM can repeat");
  });
  test("he is not there: it goes on by itself; left out is left out, and no model looks for it", { skip, timeout: 90_000 }, async t => {
    const alone = await begun(t, [m => { assert.match(JSON.stringify(m), new RegExp(`Still to do: ${NAME}`)); return { name: "done", arguments: { status: "failed", summary: "no way" } }; }], { showMs: 700 });
    assert.equal((await alone.until(alone.taskId, x => x.endedAt, 20_000)).result.summary, "no way");
    const e = await begun(t, [() => assert.fail("no more questions")]);
    await e.call("trail.answer", { taskId: e.taskId, ask: e.asks.id, button: "skip" });
    assert.match((await e.until(e.taskId, x => x.endedAt, 20_000)).result.summary, new RegExp(`1 of 2 parts are done. Left out: ${NAME}`));
  });
});
