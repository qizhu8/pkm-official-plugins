// A program that tells no names (helper core/viewer.rs: 4 menus, 14 icons, some with a tip; three of them would do harm): tried out in one go,
// remembered, and used by name in the next task.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const call = (name, args) => () => ({ name, arguments: args }), finish = call("done", { status: "done", summary: "Finished." });
const state = async env => (await env.helper().request("sim.state")).viewer, HARM = ["Stamps", "Save", "Print", "Close"];
async function begin(t, script, options = {}, scene = {}) {
  const env = await setup(t, script, options);
  // What an earlier task learned: kept on this computer.
  if (options.learned) fs.cpSync(options.learned, path.join(env.host.dataDir("pkm.desktop"), "guides"), { recursive: true });
  const { taskId } = await env.start("What can this program do?", options.start);
  await env.helper().request("sim.scene", { show: "survey", ...scene });
  await env.click("grant", "allow");
  return { ...env, taskId, over: () => env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 90_000) };
}
const elements = seen => [...seen.matchAll(/^e\d+ btn "([^"]+)"/gm)].map(m => m[1]);
/** Numbers of the buttons without a name, from the text of the survey. */
const nameless = text => [...text.matchAll(/^(\d+) \(no name\)/gm)].map(m => m[1]);

describe("a program is tried out", { concurrency: 2 }, () => {
test("a new program is tried out in one go: two calls of the model, nothing harmful is pressed, and all is as before", { skip, timeout: 120_000 }, async t => {
  let asked = null, came = "";
  const told = m => m.findLast(x => x.role === "tool").content;
  const NAMES = ["File", "View", "Tools", "Info", "Section", "Mass", "Close"];
  const env = await begin(t, [call("survey", {}), m => { asked = nameless(told(m)); return { name: "name_buttons", arguments: { names: Object.fromEntries(asked.map((n, i) => [n, NAMES[i]])) } }; }, m => { came = told(m); return finish(); }]), end = await env.over();
  assert.equal(end.state, "done", end.reason);
  assert.equal(asked.length, 7, "four menus and three icons have no tip");
  const v = await state(env), seen = env.model.state.seen.join("\n");
  assert.deepEqual(v.pressed.filter(p => HARM.includes(p)), [], "nothing that saves, prints, stamps or closes");
  assert.deepEqual([v.shift, v.zoom], [[0, 0], 1]);
  for (const line of [/“Measure”: a panel opens at the right; the same again undoes it/, /“Section”: a menu or small window opens; Esc undoes it/, /“Mass”: the dialog “Mass of the part” opens.*Esc undoes it/, /“Help”: nothing changes/, /“Play”: a small change; the same again undoes it/, /“Save”: not tried/, /“Layers”: a panel opens at the left; it could not be undone/, /“Close”: not tried/]) assert.match(came, line);
  assert.equal(end.usage.calls, 3);
  assert.match(seen, /not of the window: The buttons .* have no name/);
  console.log(`survey: ${end.usage.calls - 1} calls, ${end.usage.pictures} pictures, ${end.usage.input + end.usage.output} tokens, ${end.time.act / 1000} s of trying`);

  // The next task there: the buttons are in the list by name, it is told what they do, and a click needs no picture. In a version of the
  // program where they are elsewhere, too.
  for (const turned of [false, true]) {
    const next = await begin(t, [m => act("Open the measures", [{ type: "click", name: "Measure" }]), finish], { learned: path.join(env.host.dataDir("pkm.desktop"), "guides") }, { turned });
    const e = await next.over(), said = next.model.state.seen.join("\n");
    assert.equal(e.state, "done", `${e.reason} ${JSON.stringify(e.steps)}`);
    assert.deepEqual((await state(next)).pressed, ["Measure"], `turned ${turned}: ${said.slice(-300)}`);
    assert.ok(["Measure", "Section", "Save", "View"].every(n => elements(said).includes(n)), elements(said).join());
    assert.match(said, /What is known of viewer[\s\S]*Measure: a panel opens at the right.*\[tried\]/);
    assert.equal(e.usage.calls, 2);
  }
});

test("an agent finds out what a drag, the wheel and a key do; what cannot be undone stops it", { skip, timeout: 120_000 }, async t => {
  const env = await setup(t, []), { taskId } = await env.start("Get to know the viewer", { hands: true });
  await env.helper().request("sim.scene", { show: "survey" });
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "running");
  const tool = async args => { const r = await env.host.callTool("pkm.desktop", "try_steps", { taskId, find: { app: "viewer" }, ...args }); return r.content ? JSON.parse(r.content[0].text) : r; };
  // The viewer was open before, with a model in it: before the first drag he is asked, once for all that follows.
  const yes = env.until(taskId, x => x.state === "confirm").then(async x => { await env.click(x.confirm.confirmId, "proceed"); return x.confirm.label; });
  const r = await tool({ tries: [{ do: "drag", at: [500, 300], by: [100, 40] }, { do: "wheel", at: [500, 315], by: [-200] }, { do: "drag", at: [400, 300], by: [0, 90], back: ["H"] }, { do: "hover", at: [44, 604] }, { do: "click", at: [44, 604] }] });
  assert.match(await yes, /before this task/);
  const [drag, wheel, down, hover] = r.results;
  assert.ok(Math.abs(drag.moved.by[0] - 100) <= 8 && Math.abs(drag.moved.by[1] - 40) <= 8 && drag.back, JSON.stringify(drag));
  assert.ok(Math.abs(wheel.moved.times - 1.21) < 0.08 && wheel.back === "the same again", JSON.stringify(wheel));
  assert.equal(down.back, "H");
  assert.equal(hover.tip, "Reset");
  assert.deepEqual([(await state(env)).shift, (await state(env)).zoom], [[0, 0], 1]);
  assert.match(r.guide, /drag 100, 40: the view moved by .*\[tried\]/);
  const s = await tool({ survey: true, click: false });
  assert.deepEqual([s.found, s.nameless.length], [18, 7]);
  const stuck = await tool({ tries: [{ do: "click", at: [44 + 12 * 69, 604] }, { do: "click", at: [44, 604] }] });
  assert.match(stuck.stopped, /could not be brought back/);
  assert.equal(stuck.results.length, 1);
  const no = await tool({ tries: [{ do: "click", at: [44 + 6 * 69, 604] }] });
  assert.match(no.results[0].not ?? JSON.stringify([no, (await state(env)).pressed]), /“Save” may change/);
  assert.ok(!(await state(env)).pressed.some(p => HARM.includes(p)));
});

/** A question about his part, in a viewer that was open before: ten drags and clicks on it. */
async function looks(t, answer, goal = "How wide is it?") {
  const drag = i => ({ type: "drag", path: [{ x: 400 + i * 5, y: 300 }, { x: 440 + i * 5, y: 320 }] }), click = i => ({ type: "click", x: 420 + i * 5, y: 310 });
  const acts = Array.from({ length: 5 }, (_, i) => () => act(`Look from side ${i + 1}`, [drag(i), click(i)]));
  const env = await setup(t, [...acts, ...Array.from({ length: 2 }, () => call("done", { status: "done", summary: "It is wide." }))]), { taskId } = await env.start(goal), h = env.helper(), cards = [];
  await h.request("sim.scene", { show: "survey" });
  await env.click("grant", "allow");
  let r; for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(x => setTimeout(x, 30))) {
    const { card } = (await h.request("sim.state")).overlay ?? {};
    if (card && card.card !== "grant" && !cards.some(c => c.card === card.card)) { cards.push(card); await env.click(card.card, answer); }
    if ((r = await env.until(taskId, () => true, 1000)).endedAt) break;
  }
  return { r, cards, acts: r.steps.filter(s => s.actions?.some(a => a.startsWith("drag"))), view: await state(env), log: (await h.request("sim.state")).log, seen: env.model.state.seen.join("\n") };
}
test("a question about his part: he is asked once, and after his yes ten drags and clicks need no other", { skip, timeout: 90_000 }, async t => {
  const e = await looks(t, "proceed");
  assert.equal(e.r.state, "done", e.r.reason);
  assert.deepEqual([e.cards.length, e.acts.length, e.acts.filter(s => s.status === "completed").length], [1, 5, 5], JSON.stringify([e.cards, e.r.steps]).slice(0, 1500));
  assert.deepEqual([e.log.filter(l => /^press in viewer/.test(l)).length, e.view.shift], [10, [200, 100]]);
  assert.match(e.cards[0].title, /Turn or drag in “Part”\? It was open before this task/);
  assert.ok(!/Not checked/.test(e.r.result?.summary ?? ""), e.r.result?.summary);
});
test("a question that names his part is no permission to touch it", { skip, timeout: 90_000 }, async t => {
  const e = await looks(t, "stop", "How wide is the part that is open?");
  assert.deepEqual([e.cards.length, e.view.shift], [1, [0, 0]]);
});
test("his no: nothing is clicked on the part, he is not asked again, and the answer says so", { skip, timeout: 90_000 }, async t => {
  const e = await looks(t, "stop");
  assert.equal(e.cards.length, 1, JSON.stringify(e.cards));
  assert.equal(e.acts.filter(s => s.status === "completed").length, 0, JSON.stringify(e.r.steps).slice(0, 1500));
  assert.deepEqual([e.log.filter(l => /^press/.test(l)), e.view.shift], [[], [0, 0]]);
  assert.match(e.seen, /does not want the mouse used in “Part”/);
  assert.match(e.r.result?.summary ?? "", /Not checked: .*nothing was turned or clicked in “Part”, because you said no/);
});
});
