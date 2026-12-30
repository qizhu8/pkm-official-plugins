// User manuals: a program's functions, one page each, with cautions and how sure it is. A task writes what it found out, and is told only what
// its goal needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { manual } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";

const { divide, index, learned, list, lookUp, page, forget, readLearned, seen } = manual;
/** What an agent wrote down about a 3D viewer: headings of three depths, warnings in between. */
const GIVEN = `# 3D viewer
Shows parts of machines.

## Cautions
- Saving over the file: the old one is lost, it cannot be undone
- Printing asks for a paper size

## Views
### Turn the part
Drag with the left button; arrow keys turn it by 10 degrees.

Then press F to see all of it.
### Zoom
Wheel, or the button Zoom area.
**Caution:** the wheel also zooms a drawing that you only want to scroll

#### Not known
- whether the pen can do it

## Measure
Click Measure, then two edges. The length stands at the right.

## Take apart
### Explode
Slider at the bottom.
### Hide a part`;

function folder(t) { const dataDir = fs.mkdtempSync(path.join(import.meta.dirname, ".manual-")); t.after(() => fs.rmSync(dataDir, { recursive: true, force: true })); return { dataDir }; }
const guide = (ctx, more) => { fs.mkdirSync(path.join(ctx.dataDir, "guides"), { recursive: true }); fs.writeFileSync(path.join(ctx.dataDir, "guides", "viewer.json"), JSON.stringify({ app: "viewer", title: "3D viewer", at: 1000, buttons: [], lines: [], ...more })); };

test("a text is divided at its headings: areas, functions, cautions by kind, and what is not known", () => {
  const r = divide(GIVEN, 5);
  assert.equal(r.about, "Shows parts of machines.");
  assert.deepEqual(r.cautions.map(c => c.kind), ["loses", "asks"]);
  assert.deepEqual(r.pages.map(p => [p.id, p.area, p.how.length > 0]), [["turn-the-part", "Views", true], ["zoom", "Views", true], ["measure", "", true], ["explode", "Take apart", true], ["hide-a-part", "Take apart", false]]);
  assert.deepEqual([r.pages[1].cautions.map(c => c.text), r.pages[1].unknown], [["the wheel also zooms a drawing that you only want to scroll"], ["whether the pen can do it"]]);
  assert.match(r.pages[0].how, /Then press F/);
  assert.equal(divide("## 导出\n点“另存为”。\n## 注意\n- 会覆盖原文件\n- 不能撤销", 1).cautions.map(c => c.kind).join(), "loses,final");
  // No headings: notes. A heading in code is none.
  assert.deepEqual(divide("Only a line.\n```\n# not a heading\n```", 1).pages.map(p => [p.id, p.facts]), [["notes", "notes"]]);
});

test("what was known before is all there, and a page can go without the text it is from", async t => {
  const ctx = folder(t);
  guide(ctx, { given: GIVEN, lines: [{ text: "drag 100, 0: the view moved", from: "tried", at: 900 }], buttons: [{ name: "Measure", from: "tip", look: "AAAA", at: 900, does: { what: "panel", side: "right", back: "the same again" } }, { name: "Explode", from: "tip", at: 900, does: { what: "view", back: null } }, { name: "Save", from: "tip", at: 900, not: "may save" }] });
  const [m] = await list(ctx);
  assert.deepEqual([m.app, m.title, m.described, m.proven, m.of, m.entries.filter(e => e.facts).map(e => e.id)], ["viewer", "3D viewer", 4, 0, 5, ["how-it-behaves", "buttons"]]);
  assert.match(JSON.stringify(m.cautions), /“Explode” could not be undone/);
  const all = [m.title, m.about, JSON.stringify(m.cautions), ...(await Promise.all(m.entries.map(async e => { const p = await page(ctx, "viewer.exe", e.id); return [p.title, p.area, p.how, JSON.stringify([p.cautions, p.unknown])].join("\n"); })))].join("\n");
  for (const word of GIVEN.replace(/[#*]/g, " ").match(/[\p{L}\p{N}]{4,}/gu)) assert.ok(all.toLowerCase().includes(word.toLowerCase()) || /^(Cautions?|known)$/i.test(word), word);
  assert.match(all, /drag 100, 0: the view moved[\s\S]*Save: not tried \(may save\)/);
  assert.deepEqual((await page(ctx, "viewer", "measure")).buttons.map(b => [b.name, b.look]), [["Measure", undefined]], "what the button did when it was tried stands with it");
  await forget(ctx, "viewer", "zoom");
  assert.ok(!(await list(ctx))[0].entries.some(e => e.id === "zoom"));
  await forget(ctx, "viewer");
  assert.deepEqual(await list(ctx), []);
});

test("proven only with a proof; another way without one does not replace it; a new version means: check again", async t => {
  const ctx = folder(t), state = async () => { const [m] = await list(ctx); return m.entries.map(e => [e.id, e.state]); };
  assert.deepEqual(readLearned("- Crop a picture | Home > Crop, drag, Enter | what is cut off is gone, it cannot be undone after saving\nno way told\nSave as | CTRL+SHIFT+S"), [{ title: "Crop a picture", how: "Home > Crop, drag, Enter", care: "what is cut off is gone, it cannot be undone after saving" }, { title: "Save as", how: "CTRL+SHIFT+S", care: "" }]);
  await learned(ctx, "mspaint.exe", { title: "Crop a picture", how: "Home > Crop", care: "cannot be undone" });
  assert.deepEqual(await state(), [["crop-a-picture", "described"]]);
  await learned(ctx, "mspaint.exe", { title: "crop a picture", how: "CTRL+SHIFT+X" }, { saw: "the size: 200 × 100", version: "11.2410.28.0" });
  let p = await page(ctx, "mspaint", "crop-a-picture");
  assert.deepEqual([p.state, p.title, p.how, p.cautions, p.proof.saw], ["proven", "Crop a picture", "CTRL+SHIFT+X", [{ kind: "final", text: "cannot be undone" }], "the size: 200 × 100"]);
  await learned(ctx, "mspaint.exe", { title: "Crop a picture", how: "Somewhere else" });
  assert.equal((await page(ctx, "mspaint", "crop-a-picture")).how, "CTRL+SHIFT+X");
  await seen(ctx, "mspaint.exe", "11.2410.99.0");
  assert.deepEqual(await state(), [["crop-a-picture", "proven"]], "a repair moves nothing");
  await seen(ctx, "mspaint.exe", "11.2601.1.0");
  assert.deepEqual(await state(), [["crop-a-picture", "again"]]);
  await seen(ctx, "mspaint.exe", "");
  assert.equal((await list(ctx))[0].version, "11.2601.1.0");
  await assert.rejects(forget(ctx, "mspaint", "../x"), /no such function/);
});

test("of a large manual a task is told the cautions, the contents and what its goal is about: under a fifth of it", async t => {
  const ctx = folder(t), areas = ["Cells", "Charts", "Data", "Print", "Review", "View", "Formulas", "Share"];
  guide(ctx, { title: "Sheets", given: `# Sheets\n\n## Cautions\n- Sorting only one column mixes up the rows, the old order is lost\n\n${areas.map(a => `## ${a}\n${Array.from({ length: 12 }, (_, i) => `### ${a === "Charts" && i === 3 ? "Change the colour of a line chart" : `${a} thing ${i}`}\n${`Open ${a}, choose number ${i}, then press the button in the middle and wait until it is there. `.repeat(3)}`).join("\n")}`).join("\n\n")}` });
  const whole = fs.readFileSync(path.join(ctx.dataDir, "guides", "viewer.json"), "utf8").length, r = await index(ctx, "viewer.exe", "Make the line in the chart green: change its colour");
  assert.equal(r.more, true);
  assert.match(r.text, /Sorting only one column[\s\S]*Change the colour of a line chart \(change-the-colour-of-a-line-chart\)[\s\S]*## Change the colour of a line chart \[not proven\]\nOpen Charts, choose number 3/);
  assert.ok(areas.every(a => r.text.includes(`- ${a}: `)), "every area is named");
  console.log(`manual of 96 functions: ${Math.round(whole / 4)} tokens, told ${Math.round(r.text.length / 4)}`);
  assert.ok(r.text.length < whole / 5, `${r.text.length} of ${whole}`);
  assert.match(await lookUp(ctx, "viewer.exe", "print-thing-4"), /^## Print thing 4/);
  assert.match(await lookUp(ctx, "viewer.exe", "area:Print"), /Print thing 0 \(print-thing-0\)/);
  assert.match(await lookUp(ctx, "viewer.exe", "nothing at all"), /no such page/);
  const small = await index(ctx, "viewer.exe", "zzz");
  assert.ok(small.text.length < r.text.length && !/## .*thing/.test(small.text), "nothing it is not about");
});

const call = (name, args) => () => ({ name, arguments: args });
async function begin(t, script, { goal, learnedBefore, version = "11.2410.28.0", ...more }) {
  const env = await setup(t, script), at = path.join(env.host.dataDir("pkm.desktop"), "manuals");
  if (learnedBefore) fs.cpSync(learnedBefore, at, { recursive: true });
  const { taskId } = await env.start(goal, more);
  await env.helper().request("sim.scene", { show: "basics", version });
  await env.click("grant", "allow");
  const end = await env.until(taskId, x => x.endedAt, 30_000);
  return { ...env, end, at };
}
describe("in tasks", { concurrency: 2 }, () => {
  test("what a task found out is in the manual, proven when the program read the result; the next task there begins with it", { skip }, async t => {
    const calculate = () => act("Calculate", [{ type: "type", text: "123*456" }, { type: "keypress", keys: ["ENTER"] }]), learnt = "Multiply | type 123*456 as 12*34, then Enter | Esc clears everything, it is lost";
    const e = await begin(t, [calculate, call("done", { status: "done", summary: "56,088", learned: learnt })], { goal: "Calculate 123 × 456", apps: ["Calculator"], checks: [{ what: "the result", shows: "56088" }] });
    assert.equal(e.end.state, "done", e.end.reason);
    const { manuals: [m] } = await e.host.call("pkm.desktop", "manuals.list", {}), p = await e.host.call("pkm.desktop", "manuals.page", { app: m.app, id: "multiply" });
    assert.deepEqual([m.version, m.proven, m.of, p.state, p.proof.version, p.cautions[0].kind], ["11.2410.28.0", 1, 1, "proven", "11.2410.28.0", "loses"]);
    const next = await begin(t, [calculate, call("done", { status: "done", summary: "x" })], { goal: "Calculate 123 × 456", apps: ["Calculator"], learnedBefore: e.at, version: "12.0.0.0" });
    assert.match(next.model.state.seen.join("\n"), /What is known of CalculatorApp[\s\S]*## Multiply \[proven with an earlier version\]\ntype 123\*456/);
    assert.equal((await next.host.call("pkm.desktop", "manuals.list", {})).manuals[0].entries[0].state, "again");
  });

  test("without a check it is only described; a page of a large manual is read on demand", { skip }, async t => {
    let told = "";
    const e = await begin(t, [call("manual", { page: "print-thing-2" }), m => { told = m.findLast(x => x.role === "tool").content; return act("Calculate", [{ type: "type", text: "1+1" }], { done: "2", learned: "Add | type both with + between" }); }], { goal: "Add two numbers", apps: ["Calculator"], guide: `# Calc\n${Array.from({ length: 60 }, (_, i) => `## Print thing ${i}\n${"Do this and then that, slowly. ".repeat(4)}`).join("\n")}` });
    assert.equal(e.end.state, "done", e.end.reason);
    assert.match(told, /## Print thing 2 \[not proven\]/);
    const m = (await e.host.call("pkm.desktop", "manuals.list", {})).manuals[0];
    assert.deepEqual([m.entries.find(x => x.id === "add").state, m.described, m.proven], ["described", 61, 0]);
    await assert.rejects(e.host.call("pkm.desktop", "manuals.page", { app: "x", id: "y" }), /no such function/);
  });
});
