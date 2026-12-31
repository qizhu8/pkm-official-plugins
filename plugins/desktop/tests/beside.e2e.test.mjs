// One picture in four ways at the same time, in four windows of a real drawing program (KolourPaint) on a display of its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { drawTogether, roomBeside } from "../dist/index.js";
import { landscape } from "./support/hills.mjs";
import { lacks, openDisplay, x11Helper } from "./support/x11.mjs";

const skip = lacks("kolourpaint") || (x11Helper() ? false : "the helper cannot be built here (no cargo)"), wait = ms => new Promise(r => setTimeout(r, ms));

test("four windows side by side, a whole picture in each, all of them grow at the same time; where they have no room nothing is opened or drawn", { skip, timeout: 170_000 }, async t => {
  const d = await openDisplay({ programs: ["kolourpaint"], width: 2560, height: 1440 });
  fs.mkdirSync(path.join(d.home, ".config"), { recursive: true });
  fs.writeFileSync(path.join(d.home, ".config/kolourpaintrc"), "[General Settings]\nLast Document Size=720,470\n");
  const link = await d.link(x11Helper());
  atEnd(t, async () => { await link.kill(); await d.close(); });
  await link.ready;
  await link.request("session.begin", { only: ["kolourpaint.exe"], blocked: [], allowed: [] });
  const file = path.join(d.home, "hills.png");
  fs.writeFileSync(file, landscape(5).png);
  const task = { link, myTurn: async () => true, elements: async () => (await link.request("observe", { quick: true, uiTree: { maxNodes: 900, depth: 25 } }, 20_000)).uiTree.nodes };
  const ours = async () => (await link.request("own.windows", {})).windows.map(w => w.window), opens = async () => {
    const before = await ours();
    await link.request("act", { actions: [{ type: "open", app: "kolourpaint.exe" }] }, 60_000);
    for (;;) { const one = (await ours()).find(w => !before.includes(w)); if (one) return one; await wait(100); }
  };
  const windows = [await opens()];
  await wait(1000);
  assert.deepEqual([await roomBeside(task, windows[0], 4), await roomBeside(task, windows[0], 9)], [true, false]);
  while (windows.length < 4) windows.push(await opens());
  await wait(1000);
  const ways = ["sketch", "dots", "outlines", "close"], all = [];
  link.onEvent(e => { if (e.event === "part") all.push(e.of.way); });
  const r = await drawTogether(task, { windows, ways, picture: file, seconds: 12, tools: { pen: "Pen" } });
  t.diagnostic(JSON.stringify(r));
  assert.deepEqual(r.map(p => [p.way, p.ok]), ways.map(w => [w, true]));
  // In so little time and with one thin pen none is finished; of what these colours can do, more than half is there.
  assert.ok(r.every(p => p.strokes > 50 && (p.like === undefined ? p.lines > 60 : p.like > p.most * .5)), JSON.stringify(r));
  assert.equal(new Set(all).size, 4);
  // What became of each, to be shown beside the picture.
  const sizes = [];
  for (const p of r) { const j = await link.request("paint.jpeg", { picture: p.picture }); sizes.push([j.width, j.height]); if (process.env.OUT) fs.writeFileSync(path.join(process.env.OUT, `beside-${p.way}.jpg`), Buffer.from(j.image, "base64")); }
  assert.ok(sizes.every(s => String(s) === String(sizes[0]) && s[0] > 400), JSON.stringify(sizes));
  assert.equal((await ours()).length, 4, "they stay");
});
