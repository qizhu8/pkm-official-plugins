// Many functions of a program tried in one go: each at its own place of the paper, judged there as soon as it is there; the same steps one after the other
// give the same and take longer. On the fake Paint of Windows 11.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bin, skip } from "./support/session.mjs";
import { stdioLink } from "./support/sim.mjs";

const COLOURS = ["Black", "Gray", "Dark red", "Red", "Orange", "Yellow", "Green", "Turquoise", "Indigo", "Purple", "Light gray", "Brown", "Rose", "Gold", "Light yellow", "Lime", "Light turquoise", "Blue-gray", "Lavender"], TOOLS = ["Rectangle", "Oval", "Line", "Pencil", "Brushes"];
async function paint(t) {
  const link = stdioLink(bin); t.after(() => link.kill()); await link.ready;
  await link.request("session.begin", { blocked: [], allowed: [], only: ["mspaint.exe"], title: "", labels: {} });
  await link.request("sim.scene", { show: "basics", real: true });
  await link.request("act", { actions: [{ type: "open", app: "mspaint.exe" }] });
  const { uiTree } = await link.request("observe", { quick: true, uiTree: { maxNodes: 900, depth: 25, places: true } }), { paper } = await link.request("paper", { points: [] });
  const press = name => { const n = uiTree.nodes.findLast(n => n.name === name); assert.ok(n, name); return { type: "press_element", space: "screen", x: n.at.x, y: n.at.y, role: n.role, name, id: n.automationId ?? "" }; };
  // 6 × 4 cells; in each one a drag of its own size.
  const cell = i => [paper[0] + i % 6 * 104 + 8, paper[1] + Math.floor(i / 6) * 82 + 6, 98, 74], size = i => [40 + i * 7 % 40, 24 + i * 5 % 30];
  const drag = i => { const [x, y] = cell(i), [w, h] = size(i), from = [x + 8, y + 8]; return { type: "path", space: "screen", path: [from, [from[0] + w / 2, from[1] + h / 2], [from[0] + w, from[1] + h]], gapUs: 3000 }; };
  // A click beside the last shape ends it.
  return { link, press, cell, drag, size, beside: { type: "click", space: "screen", x: paper[0] + 3, y: paper[1] + 336 } };
}

test("24 functions in one go: each is told by its own ink, in its colour and at its size, and it is much faster than one by one", { skip, timeout: 60_000 }, async t => {
  const { link, press, cell, drag, size, beside } = await paint(t), all = [...TOOLS.map(n => ["tool", n]), ...COLOURS.map(n => ["colour", n])];
  const first = [press("Red"), press("Rectangle")];
  const steps = all.map(([kind, name], i) => ({ id: name, see: cell(i), do: [...(i === TOOLS.length ? [press("Rectangle")] : []), press(name), drag(i)] }));
  const r = await link.request("batch", { steps: [{ id: "red", quiet: true, do: first }, ...steps, { id: "end", quiet: true, do: [beside] }] }, 60_000);
  assert.equal(r.status, "completed", JSON.stringify(r));
  const came = r.steps.slice(1, -1);
  if (process.env.SHOW) console.log(came.map(s => JSON.stringify(s).slice(0, 330)).join("\n"));
  assert.deepEqual(came.filter(s => s.status !== "changed" || s.late || s.touched || s.doubt), [], "each at its own place");
  for (const [i, s] of came.entries()) { const [w, h] = size(i), [, , bw, bh] = s.ink.box; assert.ok(Math.abs(bw - w) <= 12 && Math.abs(bh - h) <= 12, `${s.id}: ${bw} × ${bh} for a drag of ${w} × ${h}`); }
  // Without its frame an oval touches its box in the middles only, a rectangle everywhere.
  const top = id => came.find(s => s.id === id).ink.sides[1];
  assert.ok(top("Oval")[0] > .2 && top("Oval")[1] < .8 && top("Rectangle")[0] === 0 && top("Rectangle")[1] === 1, JSON.stringify([top("Oval"), top("Rectangle")]));
  assert.equal(new Set(came.slice(TOOLS.length).map(s => s.ink.colour.join())).size, COLOURS.length, "every colour is another one");
  assert.ok(came.every(s => s.ms < 200), `${came.map(s => s.ms)}`);
  // One look at all of them for whoever has to: numbered, in the order of the ids.
  const sheet = await link.request("batch.sheet", { only: ["Oval", "Red"] });
  assert.deepEqual([sheet.ids, sheet.mime, sheet.data.length > 500], [["Oval", "Red"], "image/jpeg", true]);
  assert.equal((await link.request("batch.sheet", {})).ids.length, 24);

  const one = await paint(t), from = Date.now();
  for (const s of steps.slice(0, 6)) { await one.link.request("change.mark"); await one.link.request("act", { actions: s.do, speed: "fast" }); await one.link.request("change.look", {}); }
  const each = (Date.now() - from) / 6, batch = r.ms.all / 25;
  t.diagnostic(`one by one ${Math.round(each)} ms each, in one go ${Math.round(batch)} ms each (${Math.round(60_000 / batch)} a minute); hands ${r.ms.act} ms, looks ${r.ms.look} ms of ${r.ms.all}`);
  assert.ok(batch < each / 2, `${batch} against ${each}`);
});

test("a button that is not there any more, one that does nothing: said, and the others are not held up", { skip, timeout: 60_000 }, async t => {
  const { link, press, cell, drag } = await paint(t), gone = { ...press("Oval"), name: "Star", id: "Star" };
  const r = await link.request("batch", { steps: [{ id: "a", see: cell(0), do: [press("Rectangle"), drag(0)] }, { id: "gone", see: cell(1), do: [gone, drag(1)] }, { id: "nothing", see: cell(2), do: [press("Red")] }, { id: "b", see: cell(3), do: [press("Line"), drag(3)] }] });
  assert.deepEqual(r.steps.map(s => [s.id, s.status]), [["a", "changed"], ["gone", "failed"], ["nothing", "same"], ["b", "changed"]], JSON.stringify(r));
  assert.ok(r.steps[1].why.length > 5);
});

test("he takes the mouse in the middle: it ends there, and what is left is said", { skip, timeout: 60_000 }, async t => {
  const { link, press, cell, drag } = await paint(t), going = link.request("batch", { steps: Array.from({ length: 24 }, (_, i) => ({ id: String(i), see: cell(i), do: [press("Rectangle"), drag(i)] })) });
  await new Promise(r => setTimeout(r, 250));
  await link.request("sim.physical", { kind: "mouse" });
  const r = await going;
  assert.ok(["interrupted", "paused"].includes(r.status) && r.next > 0 && r.next < 24 && r.steps.length === r.next, JSON.stringify({ ...r, steps: r.steps.length }));
});
