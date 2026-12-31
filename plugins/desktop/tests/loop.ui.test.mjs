// A task from a User manual on the page: he starts it, sees how each step is done and what was written into the manual, and answers its question there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { known, Trail, withHow } from "../dist/index.js";
import { shown } from "./support/page.mjs";

const FN = { id: "draw/line", name: "Draw a <b>line</b>", labels: ["画线"], area: "Draw", sentence: "A line.", state: "proven", steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, text: "# Line" };
function task(state, asks) {
  const t = new Trail(), ref = { app: "mspaint", function: "draw/line" }, a = t.begin({ words: "Draw the <i>upper</i> line", how: "action", run: "r1", name: "Draw a line", ref });
  t.wrote([{ id: "c1", at: 1, what: "changed", app: "mspaint", appName: "Paint", function: { id: FN.id, name: "Line" }, differences: [{ line: "Step 1", was: "Press **Pencil**", now: "Press **Pen**" }], because: { kind: "task" } }]);
  t.end(a, { state: "done", saw: "a straight line", nano: 5e7 });
  const b = t.begin({ words: "Draw the lower line", how: "hand", why: "not in the manual yet" });
  if (asks) void t.ask("I can't get this done.", [{ id: "again", label: "Try again", main: true }, { id: "skip", label: "Leave it out" }]); else t.end(b, { state: "done" });
  const r = { id: "t1", goal: "Two lines", state, createdAt: 1798600000000, endedAt: state === "done" ? 1798600040000 : undefined, steps: [], trail: t.data(), how: "2 steps: 1 Action, 1 worked out · 0:16" };
  return { ...r, shown: { en: withHow(r, "en"), "zh-hans": withHow(r, "zh-hans") } };
}
const before = (list, manuals = [{ app: "mspaint", name: "Paint", at: 1, about: "", cautions: [], functions: [FN] }]) => `window.learned = ${JSON.stringify({ possible: true, modes: ["own"], session: null, manuals })}; window.tasks = ${JSON.stringify(list)}; window.trees = ${JSON.stringify(manuals.map(m => ({ ...known.knownTree(m.app, m.name, { ...m, data: {}, match: [] }, null), tried: 0, learned: 0, at: 1, app: m.app, names: [], program: { id: "p", exe: "mspaint.exe", name: m.name }, mine: true, told: false })))};`;

for (const [lang, width, dark] of [["en", 760, false], ["zh-hans", 320, true]]) test(`a task with a User manual: started, followed, answered (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const zh = lang !== "en", e = await shown(t, { lang, width, dark, before: before([]) }), { view, page } = e, said = m => page.evaluate(m => calls.filter(c => JSON.stringify(c).includes(`"${m}"`)).length, m);
  assert.equal(await view.locator("#begin").isDisabled(), true);
  await view.locator('#dock [data-key="mspaint"]').click();
  await view.locator("#goal").fill(zh ? "画两条线" : "Two lines");
  await e.picture("loop-1"); await e.fits();
  await view.locator("#begin").click();
  assert.match((await e.calls("user\\.start", 1))[0], /"program":\{"id":"p"\},"credits":20/);
  await page.evaluate(list => { window.tasks = list; event("desktop.task.changed"); }, [task("running", true)]);
  await view.locator(".dc-trail").waitFor();
  // One line for each step; the rest when it is opened.
  const line = view.locator(".dc-trail li").first(), folded = await view.locator("#running").innerText();
  assert.ok(!/seen|看到|corrected|改正|0\.05/.test(folded), folded);
  await e.picture("loop-2"); await e.fits();
  await line.locator("summary").click();
  await view.locator(".dc-trail li").last().locator("summary").click();
  const text = await view.locator("#running").innerText();
  for (const want of zh ? ["Action：Draw a line", "说明书已改正：Paint › Line", "看到：a straight line"] : ["Action: Draw a line", "Manual corrected: Paint › Line", "Worked out", "seen: a straight line", "not in the manual yet"]) assert.ok(text.includes(want), `${want} in ${text}`);
  assert.ok(text.includes("Draw the <i>upper</i> line"), "words are text, never a page");
  await e.picture("loop-3"); await e.fits();
  await view.getByRole("button", { name: "Leave it out" }).click();
  await page.waitForFunction(() => calls.some(c => JSON.stringify(c).includes('"trail.answer"')));
  assert.equal(await said("trail.answer"), 1);
  await page.evaluate(list => { window.tasks = list; event("desktop.task.ended"); }, [task("done", false)]);
  await view.locator("#ask").waitFor();
});
test("without a manual there is nothing to start", { timeout: 60_000 }, async t => {
  const { view } = await shown(t, { before: before([], []) });
  await view.locator("#ask").waitFor();
  assert.equal(await view.locator("#dock").isVisible() || await view.locator(".dc-chip").count() > 0, false);
});
test("while it works out the parts it says so, can be stopped, and nobody is asked yet", { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang: "zh-hans", width: 320, before: before([{ id: "t1", goal: "用画图画一个红色长方形", state: "needs-grant", thinks: true, createdAt: 1798600000000, steps: [] }]) }), said = e.view.locator("#running");
  await said.getByText("正在想怎么做").waitFor();
  assert.deepEqual(await said.getByRole("button").allInnerTexts(), ["停止"]);
  await e.picture("loop-thinks"); await e.fits();
});
test("what waits stands below what runs, one line each; a done task can be kept", { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang: "en", width: 320, before: `${before([task("running", false)])} window.line = [{ id: "w1", kind: "learn", title: "Learn Notepad" }, { id: "w2", kind: "task", title: "In Paint: a red rectangle" }];` }), running = e.view.locator("#running");
  await running.locator(".dc-next").last().waitFor();
  assert.deepEqual(await running.locator(".dc-next .dc-name").allInnerTexts(), ["Learn Notepad", "In Paint: a red rectangle"]);
  assert.equal(await e.view.locator("#ask").isVisible(), true, "the next one can be typed");
  assert.equal(await running.getByRole("button", { name: /Begin now/ }).count(), 0, "it begins by itself");
  await e.picture("line-320"); await e.fits();
  await running.getByRole("button", { name: "Take it off: Learn Notepad" }).click();
  await e.page.waitForFunction(() => calls.some(c => JSON.stringify(c).includes('"line.drop"') && JSON.stringify(c).includes('"w1"')));
  await e.page.evaluate(list => { window.tasks = list; window.held = true; event("desktop.task.ended"); }, [{ ...task("done", false), keeps: true }]);
  await running.getByRole("button", { name: "Begin now: Learn Notepad" }).waitFor();
});
