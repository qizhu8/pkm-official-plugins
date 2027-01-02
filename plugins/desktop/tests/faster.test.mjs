// The same task once more gets quicker: less is waited each time it goes well, another way is measured beside the known one, and he may take any of it away.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { manualStore as S, route as R } from "../dist/index.js";
import { removeScratch } from "../../../test-support/pkm.mjs";

const dir = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-faster-")); t.after(() => removeScratch(d)); return { dataDir: d, store: {}, call: async () => { throw new Error("no Library"); }, log: { info() {}, warn() {} } }; };
const trace = (...names) => { const t = new R.Trace(); t.steps.push(...names.map(n => ({ intent: n, do: [{ type: "click", on: { role: "button", name: n } }], came: [], went: [], ms: 100 }))); return t; };
const about = { goal: "Move report.txt to the archive", app: "explorer.exe", ms: 5000, nano: 0 };

test("each time it went well a little less is waited; where that was too little, never so little again", () => {
  const w = { went: { ok: 0, of: 0 } }, calm = [];
  for (let i = 0; i < 6; i++) { R.paced(w, true, 3000 - i * 100); calm.push(w.calm); }
  assert.deepEqual(calm, [120, 72, 43, 26, 20, 20]);
  R.paced(w, false, 9000);
  assert.deepEqual([w.calm, w.floor, w.times.length], [200, 34, 6], "the failed one says nothing of its speed");
  for (let i = 0; i < 9; i++) R.paced(w, true, 2500);
  assert.equal(w.calm, 34);
});

test("what the last step showed is how the next one begins: no second look, and no fixed pause", async () => {
  const step = (name, came) => ({ intent: name, do: [{ type: "click", on: { role: "button", name } }], came: [{ role: "text", name: came }], went: [], ms: 100 }), nodes = [{ id: "a", role: "button", name: "A" }, { id: "b", role: "button", name: "B" }], sent = [];
  let looks = 0;
  const r = await R.again({ steps: [step("A", "a done"), step("B", "b done")], need: [1, 2], calm: 30 }, { final: false, note() {}, look: async () => { looks++; return { nodes: [...nodes], title: "", window: [0, 0, 9, 9] }; }, act: async a => { sent.push(a); nodes.push({ id: `t${sent.length}`, role: "text", name: sent.length === 1 ? "a done" : "b done" }); return { status: "completed" }; } });
  assert.deepEqual([r.done, r.why, looks], [2, undefined, 3]);
});

test("another way is kept beside the known one, both are measured, and the faster is taken; the same one again is no second way", async t => {
  const ctx = dir(t), goal = about.goal;
  const long = await R.keepRoute(ctx, trace("Open", "Cut", "Open the other", "Paste"), about);
  assert.equal(await R.keepRoute(ctx, trace("One", "Two"), { ...about, goal: "Something else" }), null, "two steps are no way worth keeping");
  for (let i = 0; i < 5; i++) { R.paced(long, true, 6000); long.went = { ok: i + 1, of: i + 1 }; }
  await R.change(ctx, long);
  const short = await R.keepRoute(ctx, trace("Open", "Cut and paste"), about);
  assert.ok(short.asked, "it is not asked for a shorter one again");
  for (let i = 0; i < 5; i++) { R.paced(short, true, 2000); short.went = { ok: i + 1, of: i + 1 }; }
  await R.change(ctx, short);
  const same = await R.keepRoute(ctx, trace("Open", "Cut and paste"), about);
  assert.deepEqual([same.went, same.calm], [{ ok: 5, of: 5 }, short.calm], "what is known of it stays");
  let fast = 0;
  for (let i = 0; i < 300; i++) if ((await R.routeOf(ctx, goal)).steps.length === 2) fast++;
  assert.ok(fast > 190, `${fast} of 300`);
  const [row, ...more] = await R.routes(ctx);
  assert.deepEqual([more.length, row.ways, row.ok, row.first, row.now, row.steps], [0, 2, 10, 6000, 2000, ["Open", "Cut and paste"]]);
  await R.removeRoute(ctx, row.id, false);
  assert.equal(await R.routeOf(ctx, goal), null);
  const again = await R.keepRoute(ctx, trace("Open", "Cut", "Open the other", "Paste"), about);
  await R.removeRoute(ctx, again.id, true);
  assert.equal(await R.keepRoute(ctx, trace("Open", "Cut", "Open the other", "Paste"), about), null, "he said never again");
});

test("what he does not want learned is said in his words: it goes, does not come again, and comes back when he takes the words away", async t => {
  const ctx = dir(t), f = (name, area, more = {}) => ({ name, area, sentence: `${name}.`, ...more }), names = async () => (await S.manual(ctx, "winword.exe")).functions.map(x => x.name).sort();
  await S.learn(ctx, "winword.exe", { functions: [f("Print the page", "File"), f("Record a macro", "View", { labels: ["录制宏"] }), f("Make it bold", "Text"), f("Sprint view", "View")] });
  assert.equal(await S.avoid(ctx, "winword.exe", "printing, 宏"), 2);
  assert.deepEqual(await names(), ["Make it bold", "Sprint view"]);
  await S.learn(ctx, "winword.exe", { functions: [f("Print two sides", "File"), f("Make it italic", "Text")] });
  assert.deepEqual(await names(), ["Make it bold", "Make it italic", "Sprint view"]);
  await S.avoid(ctx, "winword.exe", "");
  await S.putBack(ctx, "winword.exe", "file/print-the-page");
  assert.deepEqual(await names(), ["Make it bold", "Make it italic", "Print the page", "Sprint view"]);
});
