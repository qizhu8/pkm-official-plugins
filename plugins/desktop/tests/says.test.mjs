// He steers a task while it runs: at the foot of the list, in his own words or with a picture. Whatever works just then stops and does what he said.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { wiki } from "./support/wiki.mjs";

const STORED = fs.readFileSync(new URL("./fixtures/paint-2026-12-30.json", import.meta.url), "utf8"), USER = { actor: "user:local", userAction: true };
const kind = () => ({ text: '{"needs": "picture", "subject": "Liberty", "style": "dots"}' }), done = { name: "done", arguments: { status: "done", summary: "done" } }, all = m => m.map(x => typeof x.content === "string" ? x.content : JSON.stringify(x.content)).join("\n");
/** A drawing task whose picture has to be found. */
async function draws(t, script, during) {
  const w = wiki(), was = globalThis.fetch; globalThis.fetch = w.get; t.after(() => { globalThis.fetch = was; });
  const env = await setup(t, [kind, ...script], { timing: { drawS: 12, showMs: 50 } }), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data");
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "desktop.json"), STORED);
  const call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER), { taskId } = await call("user.start", { goal: "In Paint: draw Liberty" });
  await env.helper().request("sim.scene", { show: "basics", real: true });
  await env.click("grant", "allow:give:find");
  const says = (is, more = {}) => env.helper().request("sim.says", { is, ...more }), asks = () => env.until(taskId, x => x.trail?.asks || x.endedAt, 20_000);
  await during({ ...env, call, taskId, says, asks, asked: w.asked });
  const r = await env.until(taskId, x => x.endedAt, 50_000), log = JSON.parse((await call("loop.copy")).text);
  if (process.env.LOG) console.error(r.result?.summary, r.reason, JSON.stringify(log.map(l => ({ ...l, seen: undefined, said: typeof l.said === "string" ? l.said.slice(0, 200) : l.said }))).replaceAll("},{", "},\n{").slice(0, 7000), JSON.stringify(r.trail.steps.map(s => [s.words, s.state, s.saw, s.failed])));
  return { ...env, r, log, paper: await env.helper().request("sim.paper", { at: [[.5, .5]] }) };
}
const blue = ([[r, g, b]]) => b > r + 60 && g > r;

// The picture is found by the net of this process: one after the other.
describe("steering", { skip }, () => {
  test("the picture that was found is not what he means: his own words look for another", { timeout: 60_000 }, async t => {
    const e = await draws(t, [() => ({ text: '{"best": [1]}' }), m => { assert.match(all(m), /the statue, not the painting/); return { text: '{"find": "Statue of Liberty"}' }; }, () => ({ text: '{"best": [2]}' })], async e => {
      assert.match((await e.asks()).trail.asks.text, /Leading the People/);
      await e.says("begins"); await e.until(e.taskId, x => x.state === "paused");
      await e.says("said", { text: "the statue, not the painting" });
      const r = await e.until(e.taskId, x => /Statue of Liberty/.test(x.trail?.asks?.text ?? ""));
      await e.call("trail.answer", { taskId: e.taskId, ask: r.trail.asks.id, button: "yes" });
    });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.ok(e.log.find(l => l.what === "shown" && l.said === "the statue, not the painting"));
  });
  test("he gives his own picture instead: that one is drawn", { timeout: 60_000 }, async t => {
    const e = await draws(t, [() => ({ text: '{"best": [1]}' })], async e => { await e.asks(); await e.says("begins"); await e.says("said", { text: "draw this one", size: [300, 200] }); });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.ok(blue(e.paper), e.paper.join());
  });
  test("the picture he pinned lies over Paint: it says which window, and draws when that is away", { timeout: 60_000 }, async t => {
    const e = await draws(t, [() => ({ text: '{"best": [1]}' })], async e => {
      await e.asks(); await e.helper().request("sim.scene", { show: "pinned", at: [0, 0, 700, 700] });
      await e.says("begins"); await e.says("said", { text: "draw this one", size: [300, 200] });
      const r = await e.until(e.taskId, x => /lies over/.test(x.trail?.asks?.text ?? "") || x.endedAt, 20_000);
      assert.equal(r.trail?.asks?.text, "“A pinned picture” lies over the place where I draw. Please move it away, then I go on.", r.result?.summary);
      await e.helper().request("sim.scene", { show: "pinned" }); await e.call("trail.answer", { taskId: e.taskId, ask: r.trail.asks.id, button: "go" });
    });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason); assert.ok(blue(e.paper), e.paper.join());
  });
  test("in the middle of a drawing he gives another picture: it stops at once and draws his", { timeout: 60_000 }, async t => {
    const e = await draws(t, [() => ({ text: '{"best": [1]}' }), m => { assert.match(all(m), /He says: not this, mine\nWith it he gives a picture/); return { text: '{"picture": "another", "style": null}' }; }], async e => {
      const r = await e.asks(); await e.call("trail.answer", { taskId: e.taskId, ask: r.trail.asks.id, button: "yes" });
      await e.until(e.taskId, x => x.trail?.steps.some(s => s.state === "now")); await new Promise(r => setTimeout(r, 2500));
      await e.says("begins"); await e.until(e.taskId, x => x.state === "paused");
      await e.says("said", { text: "not this, mine", size: [300, 200] });
    });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.ok(blue(e.paper), e.paper.join()); assert.deepEqual(e.r.words.map(w => [w.text, w.picture]), [["not this, mine", true]]);
  });
  test("he begins to write while the model already says that it is done: it does not end, and does what he said", { timeout: 60_000 }, async t => {
    const heard = []; let env;
    env = await setup(t, [() => act("Write it", [{ type: "open", app: "notepad" }]), async m => { const say = (is, more) => env.helper().request("sim.says", { is, ...more }); await say("begins"); setTimeout(() => void say("said", { text: "in French" }), 700); return done; }, m => { heard.push(all(m)); return done; }, () => done]);
    const { taskId } = await env.start("Write a greeting"); await env.click("grant", "allow");
    const r = await env.until(taskId, x => x.endedAt, 20_000); assert.equal(r.state, "done", r.reason); assert.match(heard[0] ?? "", /in French/);
  });
  test("a task nobody knew: what he says is the next thing the model reads, with his picture as a file; left empty it goes on as it was", { timeout: 60_000 }, async t => {
    const heard = [], says = s => m => { heard.push(all(m)); return s; };
    const env = await setup(t, [says(act("Write it", [{ type: "open", app: "notepad" }, { type: "wait", ms: 1500 }])), says(act("Again", [{ type: "wait", ms: 300 }])), says(done), says(done)]), { taskId } = await env.start("Write a greeting");
    await env.click("grant", "allow"); await env.until(taskId, x => x.steps.length);
    const say = (is, more) => env.helper().request("sim.says", { is, ...more });
    await say("begins"); await env.until(taskId, x => x.state === "paused"); await say("ends"); await env.until(taskId, x => x.state !== "paused");
    await say("begins"); await say("said", { text: "in French", size: [64, 48] });
    const r = await env.until(taskId, x => x.endedAt); assert.equal(r.state, "done", r.reason);
    const at = heard.findIndex(h => h.includes("in French")); assert.ok(at > 0, heard.at(-1));
    const file = /the file (\S+\.png)/.exec(heard[at])[1]; assert.ok(fs.existsSync(file));
  });
});
