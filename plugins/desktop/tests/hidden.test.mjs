// Tabs the user hides from agents in Real Browser: Desktop Control is no way around it (src/blind.ts, core/policy.rs).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { pidOf } from "./support/sim.mjs";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
const wait = ms => new Promise(r => setTimeout(r, ms));
const done = () => ({ name: "done", arguments: { status: "done", summary: "Finished." } });
const TITLE = "notepad.exe - Untitled - Notepad", PID = pidOf("msedge.exe");
const plugin = (id, provides, capability) => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: provides }, files: {} }, definition: { capabilities: capability } });
/** Real Browser: `answer()` is what it says about its windows. */
const browser = answer => plugin("pkm.realbrowser", { "pkm.realbrowser": 1, "pkm.realbrowser.job": 1 }, { "pkm.realbrowser": {}, "pkm.realbrowser.job": { blind: answer } });
const says = hidden => () => ({ windows: [{ pid: PID, title: "", hidden }] });

async function begin(t, script, plugins) {
  const env = await setup(t, script, { plugins, timing: { tabMs: 40, noticeMs: 0 } });
  const { taskId } = await env.start("Read the page", { apps: ["msedge.exe", "notepad.exe"] });
  for (let i = 0; i < 200 && !(await env.helper().request("sim.state")).overlay.card; i++) await wait(20);
  await env.helper().request("sim.scene", { show: "browser", app: "msedge.exe", marked: true });
  await env.click("grant", "allow");
  return { ...env, taskId, over: () => env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state)), seen: () => env.model.state.sent.map(p => JSON.stringify(p.messages)).join("\n") };
}

test("a hidden tab: no title, no elements, no picture of its window, no click; the step waits until it is shown again", { skip }, async t => {
  let hidden = true;
  const type = () => act("Type into the page", [{ type: "type", text: "hello" }]);
  const env = await begin(t, [type, type, done], [browser(() => says(hidden)())]);
  const p = await env.until(env.taskId, x => x.state === "paused" && x.banner?.kind !== "takeover");
  assert.equal(p.banner.text, "You hid this tab. PKM goes on when you show it again.");
  assert.ok(!/Search the web|notepad\.exe - Untitled/.test(env.seen()), env.seen());
  assert.ok(!Array.isArray(env.model.state.sent[0].messages.at(-1).content), "not even a black picture of this window alone");
  await wait(150);
  assert.ok(!(await env.helper().request("sim.state")).log.some(l => /hello/.test(l)));
  assert.equal((await env.task(env.taskId)).banner.kind, "hidden");
  hidden = false;
  const end = await env.over();
  assert.equal(end.state, "done", end.reason);
  assert.match(env.seen(), /the user had hidden this tab from you\. It is shown again now/);
  assert.match(env.seen(), /Search the web/);
});

test("he hides it between the look and the model: the picture is thrown away and never sent", { skip }, async t => {
  let asked = 0;
  // Shown while PKM looks (before and after it), hidden when the picture is about to leave.
  const env = await begin(t, [done], [browser(() => says(++asked > 2)())]);
  await env.over();
  const first = env.model.state.sent[0].messages.at(-1).content;
  assert.ok(!Array.isArray(first), "no picture");
  assert.ok(!/Search the web/.test(env.seen()));
});

test("Real Browser is there and does not answer, or is too old to say it: all of its windows count as hidden; not there: none", { skip }, async t => {
  const silent = await begin(t, [done], [browser(() => new Promise(() => undefined))]);
  await silent.over();
  assert.ok(!/Search the web/.test(silent.seen()));
  const old = await begin(t, [done], [plugin("pkm.realbrowser", { "pkm.realbrowser": 1 }, { "pkm.realbrowser": {} })]);
  await old.over();
  assert.ok(!/Search the web/.test(old.seen()));
  const none = await begin(t, [done], []);
  await none.over();
  assert.match(none.seen(), /Search the web/);
});

test("in a picture of the screen its window is black", { skip }, async t => {
  const env = await setup(t, [done]), link = async () => { const { taskId } = await env.start("x"); return taskId; };
  await link();
  const h = env.helper();
  await h.request("sim.scene", { show: "browser", app: "msedge.exe", marked: true });
  await h.request("sim.scene", { show: "window", app: "notepad.exe", x: 40, y: 40 });
  assert.deepEqual((await h.request("browsers")).pids, [PID]);
  const chrome = await chromium.launch(), page = await chrome.newPage();
  t.after(() => chrome.close());
  const at = async points => page.evaluate(async ([data, points]) => { const i = new Image(); i.src = `data:image/jpeg;base64,${data}`; await i.decode(); const c = document.createElement("canvas"); [c.width, c.height] = [i.width, i.height]; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return points.map(([x, y]) => Math.max(...g.getImageData(x, y, 1, 1).data.slice(0, 3))); },
    [(await h.request("observe", { image: { what: "screen", maxEdge: 1280 } })).image, points]);
  const inside = [[960, 700], [1200, 420]], beside = [[1250, 200]];
  assert.ok((await at([...inside, ...beside])).every(v => v > 40), "as it is");
  await h.request("blind", { pids: [PID] });
  const now = await at([...inside, ...beside]);
  assert.ok(now[0] < 20 && now[1] < 20 && now[2] > 40, JSON.stringify(now));
});
