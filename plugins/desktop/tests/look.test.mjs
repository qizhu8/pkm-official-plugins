// How long a look takes and what it copies. The fake screen takes the time a 4K one may take: 35 ms for a picture, 7 ms for a million pixels.
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const uiTree = { maxNodes: 700, depth: 25 }, finish = () => ({ name: "done", arguments: { status: "done", summary: "Finished." } });
async function screen(t) {
  const env = await setup(t, [finish]);
  await env.start("x");
  const h = env.helper(), scene = p => h.request("sim.scene", p);
  await scene({ show: "screens", screens: [{ x: 0, y: 0, width: 3840, height: 2160, scale: 1.5, primary: true }] });
  await scene({ show: "window", app: "OUTLOOK.EXE", x: 100, y: 100 });
  await scene({ show: "slow", picture: 35, million: 7, elements: 200 });
  const look = async (image, more = {}) => { const from = performance.now(), r = await h.request("observe", { maxEdge: 1024, image, uiTree, ...more }); return { ...r, took: performance.now() - from }; };
  return { h, scene, look, captured: async () => (await h.request("sim.state")).captured };
}

test("what moves beside the window holds nothing up, and only the window is copied", { skip }, async t => {
  const { scene, look, captured } = await screen(t);
  await scene({ show: "moving", at: [2600, 1000, 900, 700] });
  await look({ what: "none" });
  const before = (await captured()).length, r = await look({ what: "none" }, { settleMs: 70 });
  assert.ok(r.ms.still < 800, JSON.stringify(r.ms));
  assert.equal(r.changed, 0, "nothing in the window changed");
  assert.deepEqual([...new Set((await captured()).slice(before).map(c => [c.x, c.y, c.width, c.height].join()))], ["100,100,900,560"]);
});

test("a small part of the window that never stops is not waited for; when most of it moves PKM waits, two seconds at most", { skip }, async t => {
  const { scene, look } = await screen(t);
  await scene({ show: "moving", at: [200, 200, 60, 40] });
  const small = (await look({ what: "none" }, { settleMs: 70 })).ms.still;
  await scene({ show: "moving", at: [120, 120, 800, 500] });
  const large = (await look({ what: "none" }, { settleMs: 70 })).ms.still;
  assert.ok(small < 1300 && large >= 1900 && large < 3000, JSON.stringify([small, large]));
});

test("a second look adds the picture to the elements that were just read, unless another window is in front by now", { skip }, async t => {
  const { scene, look, h } = await screen(t);
  // A window of the task: only of those the elements are read.
  await h.request("session.begin", { blocked: [], allowed: [], only: [] });
  await h.request("act", { actions: [{ type: "focus_app", app: "outlook" }] });
  await look({ what: "none" });
  const second = await look({ what: "window" }, { uiTree: { ...uiTree, same: true } });
  assert.ok(second.image && second.ms.elements < 100 && second.uiTree.nodes.some(n => n.name === "Send"), JSON.stringify(second.ms));
  await scene({ show: "browser", app: "msedge.exe" });
  const other = await look({ what: "window" }, { uiTree: { ...uiTree, same: true } });
  assert.ok(!other.uiTree.nodes.some(n => n.name === "Send"), "not the elements of the window before");
});

test("a task says where the time of its looks went", { skip }, async t => {
  const env = await setup(t, [() => act("Wait", [{ type: "wait", ms: 1 }]), finish]), { taskId } = await env.start("Look");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "done");
  const out = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId }), { looks } = (out.content ? JSON.parse(out.content[0].text) : out).usage;
  assert.ok(looks.n >= 2, JSON.stringify(looks));
  assert.deepEqual(Object.keys(looks.msEach), ["hidden", "still", "capture", "compare", "elements", "encode", "pipe", "store"]);
});
