// How long a look takes and what it copies. The fake screen takes the time a 4K one may take: 35 ms for a picture, 7 ms for a million pixels.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));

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

test("a program of several windows is seen, read and clicked as one, whichever of them was clicked last", { skip }, async t => {
  const env = await setup(t, [finish]), chrome = await chromium.launch(), page = await chrome.newPage();
  t.after(() => chrome.close());
  await env.start("x");
  const h = env.helper();
  await h.request("session.begin", { blocked: [], allowed: [], only: [] });
  const colours = (data, points) => page.evaluate(async ([data, points]) => { const i = new Image(); i.src = `data:image/jpeg;base64,${data}`; await i.decode(); const c = document.createElement("canvas"); [c.width, c.height] = [i.width, i.height]; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return points.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3)); }, [data, points]);
  // The main window is at 200, 100 and 600 × 500 large; the flyout reaches to 860, the dialog to 1000. Another program lies beside and behind.
  for (const [part, width] of [["", 600], ["bar", 600], ["flyout", 660], ["dialog", 800]]) for (const edge of [2000, 371]) {
    await h.request("sim.scene", { show: "viewer", part });
    const r = await h.request("observe", { image: { what: "window", maxEdge: edge }, uiTree }), k = r.width / width, at = (x, y) => [Math.floor((x - 200) * k), Math.floor((y - 100) * k)];
    assert.ok(Math.abs(r.width / r.height - width / 500) < 0.02, `${part}: ${r.width}×${r.height}`);
    if (part !== "dialog") for (const name of ["Reset", "Measure", "Components"]) assert.ok(r.uiTree.nodes.some(n => n.name === name), `${part}: ${name}`);
    else assert.ok(r.uiTree.nodes.some(n => n.name === "File name"));
    assert.match(r.foreground.title, part === "dialog" ? /Save As/ : /Part - Viewer/);
    // A place in the picture is the same place on the screen, with and without scaling.
    if (part !== "dialog") {
      const [x, y] = at(310, 578), { targets } = await h.request("probe", { points: [{ x, y }] });
      assert.equal(targets[0].element?.name, "Measure", `${part} ${edge}: ${JSON.stringify(targets)}`);
    }
    const seen = await colours(r.image, [at(230, 500), ...(width > 600 ? [at(840, 120)] : [])]);
    assert.ok(seen[0][2] > 150, `${part}: the main window ${seen[0]}`);
    if (width > 600) assert.ok(seen[1].every(v => v < 25), `${part}: the other program is black, not ${seen[1]}`);
  }
});

test("a program that tells no names is not waited for: a name is given up after two seconds", { skip }, async t => {
  const env = await setup(t, [() => act("Open the parts list", [{ type: "click", name: "Parts" }]), finish]), { taskId } = await env.start("Look", {});
  await env.helper().request("sim.scene", { show: "window", app: "explorer.exe", x: 0, y: 0 });
  await env.helper().request("sim.scene", { show: "job-page", title: "Drawing", x: 100, y: 100, width: 700, height: 500 });
  const from = Date.now();
  await env.click("grant", "allow");
  const end = await env.until(taskId, x => x.state === "done", 12_000);
  assert.match(env.model.state.seen.join("\n"), /cannot be found by its name: this window does not tell what is in it/, JSON.stringify(end.steps));
  assert.ok(Date.now() - from < 7000, `${Date.now() - from} ms`);
});

test("a window that takes long to say nothing is not asked again", { skip }, async t => {
  const wait = i => () => act(`Wait ${i}`, [{ type: "wait", ms: 1 }]), env = await setup(t, [wait(1), wait(2), wait(3), wait(4), finish]), { taskId } = await env.start("Look", {});
  await env.helper().request("sim.scene", { show: "survey" });
  await env.helper().request("sim.scene", { show: "slow", elements: 700 });
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "done", 30_000);
  const out = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId }), { usage } = out.content ? JSON.parse(out.content[0].text) : out;
  assert.ok(usage.looks.n >= 4 && usage.looks.msEach.elements * usage.looks.n < 1500, JSON.stringify(usage.looks));
});

test("what the model saw is kept for the user: pictures, texts, answers, never what was typed; nobody else gets it", { skip }, async t => {
  const env = await setup(t, [() => ({ name: "look", arguments: { what: "window" } }), () => act("Write it", [{ type: "focus_app", app: "notepad" }, { type: "type", text: "secret plans" }]), finish]), { taskId } = await env.start("Write");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "done");
  const call = (method, args = {}, info) => env.host.call("pkm.desktop", method, { taskId, ...args }, info), { looks } = await call("seen.list");
  assert.ok(looks.length >= 3 && looks.some(l => l.picture), JSON.stringify(looks.map(l => [l.n, l.picture])));
  assert.match(looks.find(l => /^act/.test(l.answer)).outcome, /^completed/);
  const n = looks.find(l => l.picture).n, { data } = await call("seen.picture", { n });
  assert.deepEqual([...Buffer.from(data, "base64").subarray(0, 2)], [0xff, 0xd8]);
  const { html, name } = await call("seen.page");
  assert.ok(html.includes("data:image/jpeg;base64,") && /\.html$/.test(name) && !html.includes("secret plans") && !JSON.stringify(looks.map(l => l.answer)).includes("secret plans"));
  await assert.rejects(call("seen.list", { taskId: "../../other" }), /no such task/);
});
