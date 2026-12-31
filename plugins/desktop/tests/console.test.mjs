// A console inside a program: what is typed there runs and can do everything. PKM types nothing into it unless he says so for this task.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const said = m => m.map(x => typeof x.content === "string" ? x.content : JSON.stringify(x.content)).join("\n"), done = () => ({ name: "done", arguments: { status: "done", summary: "Made." } });
const code = m => act("Make a disc by a script", [{ type: "click", element: elementId(m, "Python Console") }, { type: "type", text: "import part" }, { type: "keypress", keys: ["ENTER"] }]);
async function go(t, script, answer, timing = {}) {
  const env = await setup(t, script, { timing }), { taskId } = await env.start("Make a disc");
  await env.helper().request("sim.scene", { show: "console" });
  await env.click("grant", "allow");
  const cards = [], h = env.helper();
  let r; for (const end = Date.now() + 20_000; Date.now() < end; await new Promise(x => setTimeout(x, 30))) {
    const { card } = (await h.request("sim.state")).overlay ?? {};
    if (card && card.card !== "grant" && !cards.some(c => c.card === card.card)) { cards.push(card); if (answer) await env.click(card.card, answer); }
    if ((r = await env.until(taskId, () => true, 1000)).endedAt) break;
  }
  return { env, r, cards, typed: (await h.request("sim.state")).log.filter(l => /type|key/i.test(l)) };
}
describe("a console in a program", { concurrency: 4 }, () => {
  test("No: nothing goes into it, it is not asked again, and the task goes on with the buttons", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [code, m => { assert.match(said(m), /does not want anything typed into a console.*buttons, menus/s); return code(m); }, m => { assert.match(said(m), /does not want anything typed/); return act("Make a disc", [{ type: "click", element: elementId(m, "Make a disc") }]); }, done], "stop");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.equal(e.cards.length, 1);
    assert.equal(e.cards[0].title, "cad has a console. May I use it for this task?");
    assert.match(JSON.stringify(e.cards[0].rows), /“Python Console” runs at once, and can do everything/);
    assert.deepEqual(e.cards[0].buttons.map(b => [b.id, !!b.primary]), [["stop", true], ["proceed", false]]);
    assert.ok(!JSON.stringify(e.typed).includes("import part"), JSON.stringify(e.typed));
  });
  test("no answer is No", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [code, m => { assert.match(said(m), /does not want anything typed/); return done(); }], null, { approveTimeoutMs: 400 });
    assert.deepEqual([e.r.state, e.cards.length], ["done", 1], e.r.result?.summary ?? e.r.reason);
  });
  test("Yes: it is typed once, from where it was refused, and for the rest of this task nobody is asked", { skip, timeout: 60_000 }, async t => {
    let now = "";
    const e = await go(t, [code, m => { now = said(m); return code(m); }, done], "proceed");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.equal(e.cards.length, 1);
    assert.equal(e.r.steps.filter(s => s.status === "completed").length >= 2, true, JSON.stringify(e.r.steps));
    assert.match(now, /Python 3\.11 ⏎ >>> import part”/, "what was refused was typed then, once");
  });
});
test("the picture a program shows while it starts is not the program: nothing is tried in it, and the model sees the program itself", { skip, timeout: 60_000 }, async t => {
  let seen = "", at = 0;
  const env = await setup(t, [() => { at = Date.now(); return act("Open the CAD program", [{ type: "open", app: "mspaint" }]); }, m => { seen = said(m); return done(); }]), { taskId } = await env.start("Make a disc");
  await env.helper().request("sim.scene", { show: "splash" });
  await env.click("grant", "allow");
  for (const end = Date.now() + 10_000; Date.now() < end && !(await env.helper().request("sim.state")).windows[0].app.includes("cad");) await new Promise(r => setTimeout(r, 30));
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(seen, "", "it is not asked about the picture");
  await env.helper().request("sim.scene", { show: "console" });
  const r = await env.until(taskId, x => x.endedAt, 20_000);
  assert.equal(r.state, "done", r.result?.summary ?? r.reason);
  assert.match(seen, /Make a disc/); assert.doesNotMatch(seen, /tells no names/);
  assert.ok(Date.now() - at < 10_000);
});
