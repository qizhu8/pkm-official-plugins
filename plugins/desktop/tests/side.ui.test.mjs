// One list at the side for every tab, and the programs as a dock: only the right side changes; a click opens what it is in the tab where it belongs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { known, oneRow } from "../dist/index.js";
import { shown } from "./support/page.mjs";

const AT = 1798654800000, NAMES = ["Paint", "Word", "<b>Label</b>", "Photos"];
const tree = (name, i) => ({ ...known.knownTree(`p${i}`, name, null, null), done: { proven: i, of: 4 }, tried: 0, learned: 0, at: AT + i, app: `p${i}.exe`, names: i === 1 ? ["Texte"] : [], program: { id: `i${i}`, exe: `p${i}.exe`, name }, mine: true, told: false });
const TASK = { id: "t1", goal: "Crop the picture to 640 × 480", state: "done", createdAt: AT, endedAt: AT + 5000, steps: [], result: { summary: "It is 640 × 480." } };
const before = `jobs = []; window.trees = ${JSON.stringify(NAMES.map(tree))}; window.dock = { order: ["p2", "p0", "p1", "p3"], gone: ["p3"] }; window.real = { p0: { open: false }, p1: { open: true }, p2: { open: false } };
  window.programs = (m, a) => m === "programs.mine" ? real : m === "programs.icon" ? { data: a.id === "i0" ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" : null } : m === "programs.find" ? { programs: [{ id: "new", name: "Label Maker", exe: "p2.exe", path: "D:\\\\new\\\\p2.exe" }], more: 0 } : m === "programs.bind" ? (real.p2 = { open: false, program: { id: "new", exe: "p2.exe" } }, {}) : {};
  window.tries = [{ id: "learn:s", kind: "own", app: "p0", program: "Paint", what: "Paint", state: "failed", at: ${AT} + 9e5, proven: 0, of: 3 }, { id: "task:t1", kind: "task", app: "", program: "", what: ${JSON.stringify(TASK.goal)}, state: "done", at: ${AT} }];
  window.tasks = [${JSON.stringify(TASK)}]; window.learn = { possible: true, modes: ["own"], session: null, manuals: [] };
  window.runsOf = { "task:t1": { task: ${JSON.stringify(TASK)} }, "learn:s": { live: false, session: { id: "s", app: "p0", title: "Paint", state: "failed", startedAt: 1, endedAt: 2, spent: 0, limit: 100, items: [] }, tree: null } };`;

for (const [lang, width] of [["en", 1000], ["zh-hans", 320]]) test(`the same list in every tab, and each entry opens where it belongs (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before }), { view, page } = e, keys = () => view.locator("#known-list [data-key]").evaluateAll(a => a.map(x => x.dataset.key)), tab = () => view.locator('#parts [aria-selected="true"]').getAttribute("data-value");
  await e.beside("t1");
  const all = await keys(), en = lang === "en";
  assert.deepEqual([await tab(), all.length, all[0], all.filter(k => k.startsWith("room:")).length], ["tasks", 7, "learn:s", 5]);
  assert.match(await view.locator("#one").innerText(), /Crop the picture[\s\S]*It is 640 × 480\./);
  for (const name of ["room", "apps", "tasks"]) {
    await e.tab(name);
    await page.waitForTimeout(150);
    assert.deepEqual([await keys(), await view.locator("#known-list .active").getAttribute("data-key")], [all, "task:t1"], `${name}: the list and what is chosen stay`);
    await e.fits();
  }
  assert.ok(await view.locator("#one").isVisible(), "and the task is still open in its tab");
  await e.beside("now");
  assert.ok(await view.locator("#ask").isVisible() && await view.locator("#one").isHidden(), "the tab once more: a new task");
  await e.beside("r4");
  assert.equal(await tab(), "room");
  await view.locator("#top h3").waitFor();
  await e.beside("learn:s");
  assert.equal(await tab(), "apps");
  await view.locator("#app .dc-state").waitFor();
  // By right click: a task once more is only written into the box, he starts it himself.
  if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click();
  await view.locator('#known-list [data-key="task:t1"]').click({ button: "right" });
  assert.deepEqual((await view.locator(".pkm-context [role^=menuitem]").allInnerTexts()).map(x => x.trim()), en ? ["Open", "Copy link", "Copy result", "Again", "Delete"] : ["打开", "复制链接", "复制结果", "再来一次", "删除"]);
  await view.locator(".pkm-context").getByText(en ? "Again" : "再来一次", { exact: true }).click();
  await page.waitForTimeout(300);
  assert.deepEqual([await tab(), await view.locator("#goal").inputValue(), (await e.calls("user\\.start")).length], ["tasks", "Crop the picture to 640 × 480", 0]);
  assert.deepEqual(e.errors, []);
});

test("an attempt has its program's icon, how it went on its corner, all in one line", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 1000, before: before + " window.real.p0.program = { id: 'i0' };" }), { view, page } = e, row = view.locator('#known-list [data-key="learn:s"]');
  await e.beside("learn:s"); await row.locator(".dc-sign img").waitFor(); await page.waitForTimeout(200);
  assert.deepEqual([await row.locator('[role="img"]').getAttribute("aria-label"), await row.locator(".dc-sign > .dc-bad").isVisible()], ["Stopped", true]);
  const [sign, title, time] = await row.evaluate(r => [".dc-sign", ".pkm-title", ".pkm-muted"].map(q => { const b = r.querySelector(q).getBoundingClientRect(); return { left: b.left, right: b.right, mid: b.y + b.height / 2 }; }));
  assert.ok(sign.right <= title.left && title.right <= time.left + 1 && Math.max(sign.mid, title.mid, time.mid) - Math.min(sign.mid, title.mid, time.mid) < 4, JSON.stringify([sign, title, time]));
  assert.deepEqual(e.errors, []);
});

test("the dock: his order, names for a closer look, by keyboard, moved, taken out; a click is this program here, and in the box of a task", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 900, before }), { view, page } = e, apps = view.locator("#dock .dc-app"), names = () => apps.evaluateAll(a => a.map(x => x.getAttribute("aria-label")));
  await e.tab("apps");
  await page.waitForTimeout(400);
  assert.deepEqual(await names(), ["<b>Label</b>, 2 of 4 functions proven", "Paint, 0 of 4 functions proven", "Word, 1 of 4 functions proven, open now", "Learn a new program"]);
  assert.equal(await view.locator("#dock b").count(), 0, "text, never markup");
  await apps.nth(1).click();
  assert.match(await view.locator("#app-head").innerText(), /^Paint\s*0 of 4/);
  await view.locator("#learn-own").click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"id":"i0"/, "the program itself, not a word");
  await e.tab("apps");
  await apps.nth(1).focus();
  await page.keyboard.press("ArrowRight");
  assert.match(await view.locator(":focus").getAttribute("aria-label"), /^Word/);
  await page.evaluate(() => event("desktop.learn.changed"));
  await page.waitForTimeout(1000);
  await page.keyboard.press("Control+ArrowLeft");
  assert.match((await e.calls("known\\.dock", 1))[0], /"order":\["p2","p1","p0"\]/);
  const [from, to] = [await apps.nth(0).boundingBox(), await apps.nth(2).boundingBox()];
  await page.mouse.move(from.x + 20, from.y + 20); await page.mouse.down(); await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 }); await page.mouse.move(to.x + 34, to.y + 20, { steps: 8 }); await page.mouse.up();
  assert.match((await e.calls("known\\.dock", 2))[1], /"order":\["p1","p0","p2"\]/);
  await apps.nth(2).click({ button: "right" });
  await view.locator(".pkm-context").getByText("Take out of the dock").click();
  assert.match((await e.calls("known\\.dock", 3))[2], /"gone":\["p3","p2"\]/);
  assert.equal(await apps.count(), 3);
  // The last one: a program that is not there yet. Only now there is a field.
  assert.ok(await view.locator("#learn-app").isHidden());
  await apps.last().click();
  assert.ok(await view.locator("#learn-app").isVisible());

  await e.tab("tasks");
  await view.locator("#goal").fill("Write a letter in texte, please");
  assert.match(await view.locator("#ask-in").innerText(), /Word/, "by a name he gave it");
  await view.locator("#goal").fill("Look at the context of this");
  assert.doesNotMatch(await view.locator("#ask-in").innerText(), /Word/, "not inside of another word");
  await apps.nth(1).click();
  assert.match(await view.locator("#ask-in").innerText(), /Paint/);
  await view.locator("#ask-most").fill("12");
  await view.locator("#begin").click();
  assert.match((await e.calls("user\\.start", 1))[0], /"goal":"Look at the context of this","program":\{"id":"i0"\},"credits":12/);
  await view.locator("#goal").fill("Open Word");
  await view.locator("#ask-in .dc-chip button").click();
  await view.locator("#begin").click();
  assert.doesNotMatch((await e.calls("user\\.start", 2))[1], /"program"|"app"/, "he took the manual out");
  assert.deepEqual(e.errors, []);
});

test("a program that is not where it was: a sign at the dock, and one question which it is now; its manual stays", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 900, before: `${before} real.p2.gone = true;` }), { view, page } = e, first = view.locator("#dock .dc-app").first(), label = () => first.getAttribute("aria-label");
  await e.tab("apps");
  await page.waitForTimeout(400);
  assert.equal(await label(), "<b>Label</b>, 2 of 4 functions proven, not at its place any more");
  assert.equal(await view.locator('#dock [data-key="p0"] img').count(), 1, "its own icon");
  assert.equal(await view.locator('#dock [data-key="p1"] .dc-letter').getAttribute("data-letter"), "W", "none: its first letter");
  await first.click();
  await view.getByText("“<b>Label</b>” is not where it was. Which program is it now?").waitFor();
  assert.match(await view.locator("#app-head").innerText(), /Label/);
  assert.ok(await view.locator("#learn-own").isHidden(), "nothing to begin before that is said");
  await e.picture("dock-gone");
  await view.locator("#learn-app").click(); await view.locator("#which-0").click();
  assert.match((await e.calls("programs\\.bind", 1))[0], /"app":"p2".*"id":"new"/);
  await page.waitForTimeout(300);
  assert.equal(await label(), "<b>Label</b>, 2 of 4 functions proven");
  assert.ok(await view.locator("#learn-app").isHidden(), "asked once");
  assert.deepEqual(e.errors, []);
});

test("a pasted path: the program of the folder with its icon; one that is known from another place is asked about once; nothing there is said", { timeout: 60_000 }, async t => {
  const CAD = { id: "C:\\T\\FreeCAD\\bin\\freecad.exe", name: "freecad", exe: "freecad.exe", path: "C:\\T\\FreeCAD\\bin\\freecad.exe", inside: "bin\\freecad.exe", other: "C:\\old\\freecad.exe" };
  const e = await shown(t, { width: 900, before: before + ` window.cad = ${JSON.stringify(CAD)}; window.programs = (m, a) => m === "programs.mine" ? real : m === "programs.icon" ? { data: null } : m === "programs.find" ? { programs: a.q.includes("FreeCAD") ? [cad] : [], more: 0, path: a.q } : {};` }), { view } = e, field = view.locator("#learn-app");
  await e.tab("apps");
  await view.locator("#dock .dc-plus").click();
  await field.fill("D:\\nothing"); await view.getByText("There is no program at D:\\nothing.").first().waitFor();
  await field.fill('"C:\\T\\FreeCAD"'); await view.locator("#which-0").getByText("bin\\freecad.exe").waitFor();
  assert.match(await view.locator("#which-file").innerText(), /isn’t in the list/);
  await e.picture("path"); await e.fits();
  await view.locator("#which-0").click();
  await view.locator("#learn-own").click();
  await view.locator(".pkm-dialog").getByText(/is this the same program/).waitFor();
  await e.picture("path-same");
  await view.locator(".pkm-dialog .primary").click();
  assert.match((await e.calls("programs\\.bind", 1))[0], /freecad\.exe/);
  assert.match((await e.calls("learn\\.start", 1))[0], /freecad\.exe/);
  assert.deepEqual(e.errors, []);
});

test("a program let go over the dock: by its path from the list of files; with only a name he is told what to do", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 900, before: before + ` window.programs = (m, a) => m === "programs.mine" ? real : m === "programs.icon" ? { data: null } : m === "programs.find" ? { programs: a.q.includes("freecad") ? [{ id: a.q, name: "freecad", exe: "freecad.exe", path: a.q }] : [], more: 0, path: a.q } : {};` }), { view } = e;
  await e.tab("apps");
  const drop = data => view.locator("#dock").evaluate((bar, data) => { const d = new DataTransfer(); for (const [k, v] of Object.entries(data)) if (k === "file") d.items.add(new File(["MZ"], v)); else d.setData(k, v); for (const kind of ["dragover", "drop"]) bar.dispatchEvent(new DragEvent(kind, { dataTransfer: d, bubbles: true, cancelable: true })); return bar.classList.contains("drop"); }, data);
  assert.equal(await drop({ "text/uri-list": "file:///c%3A/T/Free%20CAD/bin/freecad.exe" }), false);
  await view.locator("#which-0").getByText("freecad").waitFor();
  assert.equal(await view.locator("#learn-app").inputValue(), "c:\\T\\Free CAD\\bin\\freecad.exe");
  await drop({ file: "viewer.exe" });
  await view.getByText(/does not say where “viewer\.exe” is/).waitFor();
  assert.deepEqual(e.errors, []);
});

const FN = (id, name, state, machine = {}, more = {}) => ({ id, name, area: "File", labels: [], sentence: "", state, steps: [], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: AT, machine, ...more });
const APART = { app: "p0", name: "Paint", match: ["p0.exe"], at: AT, about: "", cautions: [], data: {}, functions: [
  FN("file/line", "Draw a line", "proven", { tries: [{ steps: "a" }, { steps: "b" }] }), FN("file/new", "New", "new"), FN("file/send", "Send by mail", "new", { refused: true }), FN("file/sign-in", "Sign in", "new", {}, { kind: "yours", area: "Account" }),
  FN("file/crop", "Crop", "partly", { tries: [{ steps: "a" }, { steps: "b" }] }, { why: "Tried, not seen" }), FN("file/once", "Tried once", "partly", { tries: [{ steps: "a" }] }, { why: "Tried, not seen" })] };
test("what exploring does not learn: one folded line at the end, in no figure, each with the way to show it; while a run goes on nothing moves", { timeout: 60_000 }, async t => {
  const run = { items: [{ id: "file/crop", name: "Crop", area: "File", state: "partly" }], startedAt: AT }, areas = r => r.children.map(a => [a.name, a.children.map(c => c.name)]);
  const tree = known.knownTree("p0", "Paint", APART, null), live = known.knownTree("p0", "Paint", APART, null, run);
  assert.deepEqual([areas(tree), tree.done], [[["File", ["Draw a line", "New", "Tried once"]], ["Not by exploring", ["Send by mail", "Sign in", "Crop"]]], { proven: 0, of: 3 }]);
  assert.deepEqual([areas(live).map(a => a[0]), live.done.of], [["File", "Account"], 6]);
  const e = await shown(t, { width: 900, before: before + ` trees[0] = ${JSON.stringify({ ...tree, tried: 0, learned: 0, at: AT, app: "p0.exe", names: [], program: { id: "i0", exe: "p0.exe", name: "Paint" }, mine: true, told: false })}; window.shows = []; window.record = (m, a) => { if (m === "left.show") shows.push(a); return m === "state" ? { possible: true, recording: null, asked: [] } : m === "list" ? { recordings: [] } : {}; };` }), { view, page } = e;
  await e.tab("apps"); await view.locator('#dock [data-key="p0"]').click();
  const line = view.locator("#app .dc-node", { hasText: "Not by exploring · 3" });
  await line.waitFor(); assert.equal(await view.locator("#app").getByText("Sign in").count(), 0, "folded");
  await line.click();
  const row = view.locator("#app .dc-node", { hasText: "Sign in" });
  await row.hover(); await view.locator("#dc-tip").getByText("You do this yourself.").waitFor(); await e.picture("apart"); await e.fits();
  await row.getByRole("button", { name: "I'll show it" }).click();
  await page.waitForFunction(() => shows.length);
  assert.deepEqual(await page.evaluate(() => [shows[0].app, shows[0].ids]), ["p0.exe", ["file/sign-in"]]);
  assert.deepEqual(e.errors, []);
});

test("a run that knew only the name stands with the program of that name; two of the same name, or none, stay apart", () => {
  const run = (id, app) => ({ id, app }), books = [{ app: "calculatorapp", names: ["Calculator", "CalculatorApp"] }, { app: "a", names: ["Notes"] }, { app: "b", names: ["Notes"] }];
  assert.deepEqual(oneRow([run(1, "calculator"), run(2, "notes"), run(3, "label-viewer"), run(4, "calculatorapp"), run(5, "")], books).map(a => a.app), ["calculatorapp", "notes", "label-viewer", "calculatorapp", ""]);
});

test("every program of the list can be renamed and deleted, also one that was only tried: its runs go with it", { timeout: 60_000 }, async t => {
  const bare = { ...tree("Label viewer", 9), id: "p9", app: "p9", mine: false, program: undefined, tried: 2, learned: 2 }, run = n => ({ id: `learn:b${n}`, kind: "own", app: "p9", program: "Label viewer", what: "Label viewer", state: "stopped", at: AT + n, proven: 0, of: 0 });
  const e = await shown(t, { width: 900, before: before + ` trees.push(${JSON.stringify(bare)}); tries.push(${JSON.stringify(run(1))}, ${JSON.stringify(run(2))}); localStorage.setItem("pkm.desktop.known", "programs");` }), { view, page } = e, row = view.locator('#known-list [data-key="p9"]').first(), menu = view.locator(".pkm-context");
  await e.tab("apps");
  await view.locator('#known-pages [data-value="programs"]').click();
  await row.click({ button: "right" });
  assert.deepEqual((await menu.locator('[role^="menuitem"]').allInnerTexts()).map(x => x.trim()).slice(-2), ["Rename", "Delete"]);
  if (process.env.PKM_UI_SHOTS) await page.screenshot({ path: `${process.env.PKM_UI_SHOTS}/desktop-row-menu.png` });
  await menu.getByText("Rename").click();
  await view.locator(".pkm-dialog input").fill("Viewer"); await page.keyboard.press("Enter");
  assert.match((await e.calls("programs\\.names", 1))[0], /"app":"p9","row":true,"names":\["Viewer"\]/);
  await row.click({ button: "right" }); await menu.getByText("Delete").click();
  assert.match(await view.locator(".pkm-dialog").innerText(), /Its 2 attempts go with it/);
  await view.locator(".pkm-dialog").getByRole("button", { name: "Delete" }).click();
  assert.match((await e.calls("tried\\.delete", 1))[0], /"learn:b2","learn:b1"/);
  assert.equal((await e.calls("learn\\.forget")).length, 0, "it has no manual");
  assert.deepEqual(e.errors, []);
});
