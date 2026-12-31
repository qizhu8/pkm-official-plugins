// The same task a second time: the steps that worked go by themselves, each waits for what came then, and a model only looks at the end. Where something is
// different a model goes on from there. On the fake CAD program.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { route as R } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const said = m => m.map(x => typeof x.content === "string" ? x.content : x.content.map(c => c.text ?? "").join("")).join("\n");
const n = (role, name, id) => ({ id: `${role}/${name}`, role, name, rect: { x: 0, y: 0, width: 10, height: 10 }, ...(id ? { automationId: id } : {}) });

test("what a step leaves is what appeared and what went; what only moves or counts is left out; a place is a part of the window", () => {
  const t = new R.Trace(), before = [n("button", "New"), n("text", "12.5, 30 mm")];
  t.did("Make a disc", [{ type: "click", x: 10, y: 10, space: "screen", element: "button/New" }, { type: "type", text: "50" }, { type: "click", x: 300, y: 260 }, { type: "wait", ms: 5 }], [before[0]], { window: [100, 60, 1000, 800], results: [{ status: "done", place: [10, 10] }, { status: "done" }, { status: "done", place: [600, 460] }, { status: "done" }] }, { nodes: before, title: "Unnamed" });
  t.saw([n("tree item", "Pad"), n("text", "14.1, 2 mm"), n("button", "New")], "* Unnamed");
  assert.deepEqual(t.steps, [{ intent: "Make a disc", do: [{ type: "click", on: { role: "button", name: "New" } }, { type: "type", text: "50" }, { type: "click", at: [[.5, .5]], of: [1000, 800] }], came: [{ role: "tree item", name: "Pad" }], went: [], ms: t.steps[0].ms, title: "* Unnamed", was: t.steps[0].was, is: t.steps[0].is }]);
});
test("a step that is not asked this time is left out; what does not come ends it there and says what", async () => {
  const step = (intent, name, came) => ({ intent, do: [{ type: "click", on: { role: "button", name } }], came: came ? [{ role: "tree item", name: came }] : [], went: name === "Done" ? [{ role: "button", name: "Done" }] : [], ms: 100 });
  const w = { steps: [step("Close the welcome", "Done"), step("New", "New", "Document"), step("Oops", "Undo"), step("Disc", "Disc", "Pad")], need: [1, 2, 4] };
  const go = async disc => { const nodes = [n("button", "New")], did = [], r = await R.again(w, { final: false, note: () => {}, look: async () => ({ nodes: [...nodes], title: "", window: [0, 0, 100, 100] }), act: async a => { did.push(a[0].element); if (a[0].element === "button/New") nodes.push(n("tree item", "Document"), n("button", "Disc")); else if (disc) nodes.push(n("tree item", disc)); return { status: "completed" }; } }); return [r.done, r.why, did]; };
  assert.deepEqual(await go("Pad"), [3, undefined, ["button/New", "button/Disc"]]);
  assert.deepEqual(await go(""), [2, "after “Disc” this did not come: Pad", ["button/New", "button/Disc"]]);
});
test("only what led back to the same screen is left out; a field without a name is known by its number", () => {
  const step = (was, is, seen = true) => ({ intent: `${was}${is}`, do: [], came: seen ? [{ role: "text", name: is }] : [], went: [], ms: 1, was, is });
  assert.deepEqual(R.straight([step("a", "b"), step("b", "help"), step("help", "more"), step("more", "b"), step("b", "c")]), [1, 5]);
  assert.deepEqual(R.straight([step("a", "b"), step("b", "b", false), step("b", "c"), step("c", "b", false)]), [1, 2, 3, 4], "what showed nothing may have done something");
  const field = (x, y) => ({ id: `f${x},${y}`, role: "spinner", name: "", rect: { x, y, width: 80, height: 20 } }), before = [field(100, 10), field(100, 40), field(100, 70)], t = new R.Trace();
  t.did("Height", [{ type: "triple_click", x: 140, y: 50 }, { type: "type", text: "12" }], [], { window: [0, 0, 1000, 800], results: [{ status: "done", place: [140, 50] }, { status: "done" }] }, { nodes: before, title: "" });
  const { on } = t.steps[0].do[0];
  assert.deepEqual([on, R.find(before.map(n => ({ ...n, id: `new${n.rect.y}`, rect: { ...n.rect, x: 400 } })), on).id, R.find(before.slice(1), on)], [{ role: "spinner", name: "", nth: 1, of: 3 }, "new40", null]);
});
test("a typed value is traced back to what it comes from; with other values the same way is gone, and a value nobody saw used is no small thing", async () => {
  const values = { diameter: 120, bore: 40, holes: 6, hole: 9, circle: 84, thickness: 12, file: "/home/a/flange.FCStd" }, from = t => R.comesFrom(t, values);
  assert.deepEqual(["60 mm", "120", "4.5 mm", "-42", "6", "12 mm", "flange", "flange.FCStd", "/home/a/flange.FCStd"].map(from), [{ of: "diameter", times: .5 }, { of: "diameter", times: 1 }, { of: "hole", times: .5 }, { of: "circle", times: -.5 }, { of: "holes", times: 1 }, { of: "thickness", times: 1 }, { of: "file" }, { of: "file" }, { of: "file" }]);
  assert.deepEqual([from("14 mm"), from("0"), from("see 6 pages"), R.comesFrom("10", { a: 10, b: 10 })], [null, null, null, null], "a constant, nothing, a text, and two that fit alike");
  const type = text => ({ type: "type", text, ...(from(text) ? { by: from(text) } : {}) }), way = { need: [1, 2], values, steps: [{ intent: "a", do: [type("60 mm"), type("6"), type("14 mm")], came: [{ role: "tree item", name: "flange" }], went: [], ms: 1, title: "flange - CAD" }, { intent: "b", do: [type("flange")], came: [], went: [], ms: 1 }] };
  assert.deepEqual(R.loose(way), ["bore", "hole", "circle", "thickness"]);
  const w = R.withValues(way, { ...values, holes: 8, diameter: 100.5, file: "/home/a/two.FCStd" });
  assert.deepEqual([w.steps[0].do.map(d => d.text), w.steps[0].came[0].name, w.steps[0].title, w.steps[1].do[0].text], [["50.25 mm", "8", "14 mm"], "two", "two - CAD", "two"]);
  assert.deepEqual([R.withValues(way, { ...values, bore: 30 }), R.withValues(way, { ...values, more: 1 })], [null, null], "a model does it then");
  assert.equal(R.filled("{holes} holes, {x}", values), "6 holes, {x}");
});
describe("in a task", { concurrency: 3 }, () => {
  const GOAL = "In CAD make a disc and a hole and save it", done = () => ({ name: "done", arguments: { status: "done", summary: "Made." } });
  const press = (intent, name) => m => act(intent, [{ type: "click", element: elementId(m, name) }]);
  async function twice(t, script, change = {}, answers = ["allow", "allow"]) {
    const env = await setup(t, script), out = [];
    for (const more of [{}, change]) {
      const { taskId } = await env.host.call("pkm.desktop", "user.start", { goal: GOAL }, undefined, { actor: "user:local", userAction: true });
      await env.helper().request("sim.scene", { show: "cad", ...more });
      for (const end = Date.now() + 5000; Date.now() < end && (await env.helper().request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
      const { card } = (await env.helper().request("sim.state")).overlay, calls = env.model.state.calls;
      await env.click("grant", answers[out.length]);
      const r = await env.until(taskId, x => x.endedAt, 40_000);
      out.push({ r, card, calls: env.model.state.calls - calls, made: (await env.helper().request("sim.state")).cad });
    }
    return out;
  }
  const FIRST = [() => act("Open CAD", [{ type: "open", app: "cad.exe" }]), press("Close the welcome page", "Close welcome"), press("Open the help by mistake", "Help"), press("Close it again", "Close help"), press("Make a disc", "Disc"), press("Make a hole", "Hole"), done];
  test("the second time without a model, but for one look at the end", { skip, timeout: 90_000 }, async t => {
    const [a, b] = await twice(t, [...FIRST, m => { assert.match(said(m), /repeated by itself all 3 steps.*Make a hole/s); return done(); }]);
    assert.deepEqual([a.r.state, a.made, b.r.state, b.made, b.calls], ["done", ["Disc", "Hole"], "done", ["Disc", "Hole"], 1], b.r.result?.summary ?? b.r.reason);
    assert.match(JSON.stringify(b.card), /I did this before/);
  });
  test("“Find another way” on the card: nothing is repeated, and the new way takes the place of the old one", { skip, timeout: 90_000 }, async t => {
    const again = FIRST.filter((_, i) => i !== 2 && i !== 3), [, b] = await twice(t, [...FIRST, ...again], {}, ["allow", "allow:anew"]);
    assert.deepEqual([b.card.buttons.map(x => x.label), b.r.state, b.made, b.calls], [["Allow", "Find another way", "Don't allow"], "done", ["Disc", "Hole"], again.length], b.r.result?.summary ?? b.r.reason);
  });
  test("a kept way that sends asks again each time; without his yes nothing is sent, and what he typed stands in no manual", { skip, timeout: 90_000 }, async t => {
    const env = await setup(t, [FIRST[0], FIRST[1], press("Make a disc", "Disc"), press("Send the part to Anna", "Send"), done, m => { assert.match(said(m), /look at the picture in the next message first.*Do step 3/s); return press("Send the part to Anna", "Send")(m); }]), out = [], cad = async () => (await env.helper().request("sim.state")).cad;
    for (const word of ["proceed", "deny"]) {
      const { taskId } = await env.host.call("pkm.desktop", "user.start", { goal: "In CAD make a disc and send it" }, undefined, { actor: "user:local", userAction: true });
      await env.helper().request("sim.scene", { show: "cad", renamed: ["Hole", "Send"] });
      for (const end = Date.now() + 5000; Date.now() < end && (await env.helper().request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
      const calls = env.model.state.calls; await env.click("grant", "allow");
      const { confirm } = await env.until(taskId, x => x.confirm || x.endedAt, 40_000), before = await cad(), asked = env.model.state.calls - calls;
      await env.click(confirm.confirmId, word);
      const r = await env.until(taskId, x => x.endedAt || word === "deny" && x.state === "paused", 40_000);
      out.push([before, await cad(), r.state === "done", asked]);
    }
    assert.deepEqual(out[0].slice(0, 3), [["Disc"], ["Disc", "Send"], true]);
    assert.deepEqual([out[1][0], out[1][1], out[1][3]], [["Disc"], ["Disc"], 1], "the disc by itself; then a model looks, he is asked, and nothing was sent");
    const dir = env.host.dataDir("pkm.desktop"), manual = path.join(dir, "user-manuals/cad/_data/desktop.json");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "ways.json"), "utf8")).map(w => w.steps.at(-1).do[0].on?.name), ["Send"]);
    assert.ok(!fs.existsSync(manual) || !/"routes"|Send the part/.test(fs.readFileSync(manual, "utf8")));
    await env.host.call("pkm.desktop", "learn.forget", { app: "cad.exe" }, undefined, { actor: "user:local", userAction: true });
    assert.equal(fs.readFileSync(path.join(dir, "ways.json"), "utf8"), "[]", "with its manual its ways are forgotten");
  });
  test("a step of an automation: its file must be there; the same words with the same values go without a model, and what was found wrong is not gone again", { skip, timeout: 120_000 }, async t => {
    const file = () => path.join(env.host.dataDir("pkm.desktop"), "part.cad"), told = m => assert.match(said(m), /PKM looked: there is no file .*part\.cad/s);
    const env = await setup(t, [...FIRST, done, ...FIRST, m => { told(m); return done(); }, m => { told(m); return done(); }, m => { assert.match(said(m), /An earlier try at the same did not come out right.*Made/s); return FIRST[0](m); }, ...FIRST.slice(1), m => { told(m); fs.writeFileSync(file(), "a part"); return { name: "done", arguments: { status: "check", summary: "Made; I cannot see the folder." } }; }]), dir = env.host.dataDir("pkm.desktop"), out = [], args = { task: "In CAD make a disc and {n} hole", values: { n: 1 } };
    const run = async (more = {}, write) => {
      const calls = env.model.state.calls, had = env.helper(), r = env.host.call("pkm.desktop", "kept", { ...args, ...more });
      while (env.helper() === had) await new Promise(r => setTimeout(r, 10));
      await env.helper().request("sim.scene", { show: "cad" });
      for (const end = Date.now() + 5000; Date.now() < end && (await env.helper().request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
      write?.(); await env.click("grant", "allow");
      const v = await r; out.push([v.$failed?.message ?? v.summary, env.model.state.calls - calls]); return v;
    };
    await run(); await run();
    assert.deepEqual(out, [["Made.", FIRST.length], ["Made.", 1]]);
    await env.host.call("pkm.desktop", "kept.wrong", { task: args.task });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "ways.json"), "utf8")), []);
    await run({ file: file() });
    assert.match(out[2][0], /it said it is done, but there is no file/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "ways.json"), "utf8")), [], "not kept either");
    const made = await run({ file: file() });
    assert.deepEqual([made.$failed, made.file, JSON.parse(fs.readFileSync(path.join(dir, "ways.json"), "utf8")).length], [undefined, file(), 1], "that the file is there is no question for a picture");
  });
  test("a model does the one step that is different, then the known way goes on by itself", { skip, timeout: 90_000 }, async t => {
    const [, b] = await twice(t, [...FIRST, m => { assert.match(said(m), /“Disc” is not there.*Do step 2/s); return press("Make a disc", "Plate")(m); }, m => { assert.match(said(m), /by itself the rest of the steps/); return done(); }], { renamed: ["Disc", "Plate"] });
    assert.deepEqual([b.r.state, b.made, b.calls], ["done", ["Plate", "Hole"], 2], b.r.result?.summary ?? b.r.reason);
  });
  test("a tool that is gone: a model goes on from there, and the new way is kept", { skip, timeout: 90_000 }, async t => {
    const [, b] = await twice(t, [...FIRST, m => { assert.match(said(m), /repeated the first 2 of them.*“Hole” is not there.*Still to do.*3\. Make a hole/s); return press("Make a hole in the other way", "Bore")(m); }, done], { renamed: ["Hole", "Bore"] });
    assert.deepEqual([b.r.state, b.made, b.calls], ["done", ["Disc", "Bore"], 2], b.r.result?.summary ?? b.r.reason);
  });
});
