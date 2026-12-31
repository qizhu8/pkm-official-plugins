// What he types in the one box, for a program whose manual has proven functions: they are taken by themselves. The functions are those of his own Paint of
// 2026-12-30 as they were stored (fixtures/paint-2026-12-30.json: the numbers of the controls are of three different looks), on a fake Paint of Windows 11.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const STORED = fs.readFileSync(new URL("./fixtures/paint-2026-12-30.json", import.meta.url), "utf8"), USER = { actor: "user:local", userAction: true }, parts = l => ({ text: JSON.stringify({ parts: l }) });
/** As the real model answered on 2026-12-31: red and blue are said, but nothing chooses them. */
const TWO = () => parts([{ name: "Red rectangle", do: "shapes/draw-a-rectangle-shape", at: [[[.25, .2], [.75, .5]]], colour: "red", shape: "rectangle" }, { name: "Blue line below the rectangle", do: "shapes/draw-a-straight-line", at: [[[.25, .7], [.75, .7]]], colour: "blue", shape: "line" }]);
const RED = "237,28,36", BLUE = "63,72,204", PLACES = [[.5, .2], [.25, .35], [.75, .35], [.5, .5], [.4, .7], [.6, .7]];
async function go(t, script, goal, { start = "page", scene = {}, names, ...more } = {}) {
  const env = await setup(t, script), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data");
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "desktop.json"), names ? JSON.stringify({ ...JSON.parse(STORED), data: { ...JSON.parse(STORED).data, names } }) : STORED);
  const call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER), taskId = start === "page" ? (await call("user.start", { goal })).taskId : (await env.start(goal, more)).taskId;
  await env.helper().request("sim.scene", { show: "basics", real: true, ...scene });
  await env.click("grant", "allow");
  const r = await env.until(taskId, x => x.endedAt || x.request, 40_000), ink = async () => (await env.helper().request("sim.paper", { at: PLACES })).map(c => c.join()), log = async () => JSON.parse((await call("loop.copy")).text);
  if (process.env.LOG) console.error(JSON.stringify((await log().catch(() => [])).map(l => ({ ...l, seen: undefined, said: undefined })), null, 0).slice(0, 2500));
  return { ...env, call, r, ink, log, calls: () => env.model.state.calls };
}
const RIGHT = [RED, RED, RED, RED, BLUE, BLUE];

describe("a program with proven functions", { concurrency: 14 }, () => {
  test("his sentence, his box: one question to the model, every press is a proven one or the colour he said, none is wrong", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [TWO, () => assert.fail("a second question")], "In Paint: draw a red rectangle and below it a blue line");
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual([await e.ink(), e.calls()], [RIGHT, 1]);
    const tried = (await e.log()).filter(l => l.what === "tried"), of = JSON.parse(STORED).data.elements, name = s => "press" in s ? of.find(x => x.k === s.press)?.name : "drag" in s ? "drag" : "?";
    assert.deepEqual(tried.map(l => [l.yes, l.steps.map(name)]), [[true, ["Red", "Rectangle", "drag"]], [true, ["Indigo", "Line", "drag"]]]);
    assert.deepEqual(e.r.trail.steps.map(s => [s.how, s.name, s.state, s.turns]), [["action", "Draw a rectangle shape", "done", []], ["action", "Draw a straight line", "done", []]]);
  });
  test("he calls the program by a name of his own", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [TWO, () => assert.fail("a second question")], "In Bilder: draw a red rectangle and below it a blue line", { names: ["Bilder"] });
    assert.deepEqual([e.r.state, await e.ink(), e.calls()], ["done", RIGHT, 1], e.r.result?.summary ?? e.r.reason);
  });
  test("an agent's desktop_task and PKM Chat take the same way; no program is named, but the model opens it", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => act("Open Paint", [{ type: "open", app: "mspaint" }]), TWO, () => assert.fail("a third question")], "Draw a red rectangle and below it a blue line", { start: "agent" });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual([await e.ink(), e.calls()], [RIGHT, 2]);
  });
  test("what the manual cannot do goes on as in any task, with what is done said, in the same window and with the same permission", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [() => parts([TWO().text && JSON.parse(TWO().text).parts[0], { name: "Write a greeting", steps: [], look: [] }]), m => { assert.match(JSON.stringify(m), /Goal: In Paint/); return { name: "done", arguments: { status: "failed", summary: "It cannot write." } }; }], "In Paint: draw a red rectangle and write a greeting");
    assert.deepEqual([e.r.state, e.calls()], ["failed", 2], e.r.result?.summary);
    assert.ok(!e.r.trail.asks, "nobody was asked by the first way");
  });
  test("a picture that is open already is looked at, not drawn over by plan; a table, a page or another program are no task for it", { skip, timeout: 60_000 }, async t => {
    const e = await go(t, [m => { assert.match(JSON.stringify(m), /Goal: In Paint: make this picture smaller/); return { name: "done", arguments: { status: "failed", summary: "no" } }; }], "In Paint: make this picture smaller");
    assert.equal(e.calls(), 1);
    const other = await go(t, [m => { assert.match(JSON.stringify(m), /Goal: Open the painting folder/); return { name: "done", arguments: { status: "failed", summary: "no" } }; }], "Open the painting folder");
    assert.equal(other.calls(), 1);
  });
});
