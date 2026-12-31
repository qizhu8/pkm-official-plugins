// What he starts while something is at work waits its turn: one after the other, each with its own question; Stop holds the rest, and nothing is lost.
import assert from "node:assert/strict";
import { test } from "node:test";
import { panel } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, finish = () => ({ name: "done", arguments: { status: "done", summary: "Finished." } }), slow = async () => { await new Promise(r => setTimeout(r, 900)); return finish(); };
test("one after the other; Stop holds what waits until he says so; an agent is still told that it is busy", { skip, timeout: 60_000 }, async t => {
  const e = await setup(t, [slow, finish, slow, finish], { timing: { lineMs: 50 } }), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), list = () => call("tasks.list"), titles = async () => (await list()).line.map(w => w.title);
  const at = async (goal, state) => { for (const end = Date.now() + 15_000; ;) { const x = (await list()).tasks.find(t => t.goal === goal); if (x && (state === "over" ? x.endedAt : x.state === state)) return x; if (Date.now() > end) throw new Error(`${goal} never ${state}: ${JSON.stringify(x?.state)}`); await new Promise(r => setTimeout(r, 30)); } };
  await call("user.start", { goal: "First" });
  assert.equal((await call("user.start", { goal: "Second" })).waits, 1);
  assert.equal((await call("user.start", { goal: "Third" })).waits, 2);
  assert.equal((await call("user.start", { goal: "Fourth" })).waits, 3);
  const other = await e.host.callTool("pkm.desktop", "desktop_task", { goal: "From an agent" }).then(r => JSON.stringify(r), x => x.message);
  assert.match(other, /another desktop task/);
  await call("line.drop", { id: (await list()).line[2].id });
  assert.deepEqual(await titles(), ["Second", "Third"]);
  await e.click("grant", "allow");
  await at("First", "running");
  assert.match((await e.helper().request("sim.state")).overlay.panel.steps.map(s => s.text).join("|"), /Then: Second\|Then: Third/);
  await at("First", "over");
  await at("Second", "needs-grant"); await e.click("grant", "allow"); await at("Second", "over");
  await at("Third", "needs-grant");
  await call("user.start", { goal: "Fifth" });
  await e.click("grant", "allow"); await at("Third", "running");
  await call("user.control", { taskId: (await at("Third", "running")).id, op: "stop" });
  await at("Third", "over"); await new Promise(r => setTimeout(r, 400));
  const held = await list();
  assert.deepEqual([held.held, held.line.map(w => w.title), held.tasks.some(x => x.goal === "Fifth")], [true, ["Fifth"], false]);
  await call("line.go", {});
  assert.equal((await at("Fifth", "needs-grant")).goal, "Fifth");
  assert.deepEqual(await titles(), []);
});
test("the bar: folded a number, open one pale line for each", () => {
  const p = panel({ state: "running", goal: "x", steps: [], usage: {}, trail: { steps: [], manual: [], asks: null }, line: ["Learn Notepad", "Report"] }, "choosing", "en");
  assert.deepEqual([p.trail.sum, p.steps.map(s => [s.state, s.text])], ["0:00 · 2 waiting", [["next", "Then: Learn Notepad"], ["next", "Then: Report"]]]);
});
