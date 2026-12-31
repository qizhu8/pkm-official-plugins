// Names of his files and documents: covered in every picture before it leaves the computer, and not in a question for the web.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { askable, forgetOpen, hideOpen, veiled } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
// role, name, x, y, width, height, how long its words are. The window is at 100, 50.
const THINGS = [["image", "", 130, 52, 300, 24, 40], ["button", "Undo", 500, 52, 40, 24, 4], ["tab", "", 100, 90, 400, 30], ["tab item", "Blue Heron 7", 100, 90, 150, 30, 12], ["tab item", "Letter to Anna", 260, 90, 150, 30, 14], ["tab", "", 100, 130, 400, 30], ["tab item", "Insert", 100, 130, 80, 30, 6],
  ["list", "Recent files", 100, 200, 300, 100], ["list item", "Tax return", 100, 200, 300, 24, 10], ["list item", "Garden", 100, 230, 300, 24, 6], ["button", "Bold", 600, 200, 80, 24, 5], ["document", "Page", 420, 250, 300, 200, 20], ["status bar", "D:\\Drawings\\Blue Heron 7.docx · 3 pages", 100, 620, 500, 24, 40]];
const SPOTS = { title: [150, 62], undo: [510, 62], heron: [120, 100], anna: [280, 100], insert: [110, 140], tax: [120, 210], garden: [115, 240], bold: [610, 210], page: [430, 260], status: [150, 630] };

async function seen(t, goal, image, over) {
  const env = await setup(t, [() => act("Wait", [{ type: "wait", ms: 60_000 }])]), chrome = await chromium.launch(), page = await chrome.newPage();
  t.after(() => chrome.close());
  await env.start(goal);
  await env.helper().request("sim.scene", { show: "things", app: "writer.exe", title: "Blue Heron 7.docx - Writer", things: THINGS });
  if (over) await env.helper().request("sim.scene", { show: "things", app: "writer.exe", title: "Find - Writer", at: [250, 80, 200, 60], over: true, things: [["button", "OK", 270, 94, 60, 24, 6]] });
  await env.click("grant", "allow");
  await new Promise(r => setTimeout(r, 400));
  const r = await env.helper().request("observe", { image: { maxEdge: 2560, ...image }, quality: 95, uiTree: { maxNodes: 700, depth: 25 } }), [ox, oy] = image.what === "screen" ? [0, 0] : [100, 50];
  const dark = await page.evaluate(async ([data, points]) => { const i = new Image(); i.src = `data:image/jpeg;base64,${data}`; await i.decode(); const c = document.createElement("canvas"); [c.width, c.height] = [i.width, i.height]; const g = c.getContext("2d"); g.drawImage(i, 0, 0); return points.map(([x, y]) => g.getImageData(x, y, 1, 1).data[0] < 110); }, [r.image, Object.values(SPOTS).map(([x, y]) => [x - ox, y - oy])]);
  return { shown: Object.keys(SPOTS).filter((_, i) => dark[i]), names: r.uiTree.private ?? [] };
}
for (const what of ["window", "screen"]) test(`in a picture of the ${what} the title, the tabs, the status bar and what was open last are covered, and nothing else`, { skip, timeout: 40_000 }, async t => {
  const r = await seen(t, "Make the text bold", { what });
  assert.deepEqual(r.shown, ["undo", "insert", "bold", "page"]);
  assert.ok(["Blue Heron 7", "Letter to Anna", "Tax return", "Garden"].every(n => r.names.includes(n)), r.names.join(" | "));
});
test("a dialog that lies over a name is not covered with it", { skip, timeout: 40_000 }, async t => {
  assert.deepEqual((await seen(t, "Make the text bold", { what: "screen" }, true)).shown, ["undo", "anna", "insert", "bold", "page"], "where a name was stands the OK of the dialog now; what is behind the dialog stays covered");
});
test("a file his task names stays; the others are covered all the same", { skip, timeout: 40_000 }, async t => {
  assert.deepEqual((await seen(t, "Count the pages of Blue Heron 7", { what: "window" })).shown, ["title", "undo", "heron", "insert", "bold", "page", "status"]);
});
test("while a program is learned no word of what is open there goes to a model; a name that is a button's, too, stays; the next task starts anew", () => {
  hideOpen(["D:\\Drawings\\Blue Heron 7.docx", "*Letter to Anna", "Rectangle", "a.txt"], ["Rectangle", "Oval"]);
  assert.deepEqual(veiled({ list: "k1 tab “Blue Heron 7”, k2 tab “letter_to_anna.docx”, k3 button “Rectangle”" }), { list: "k1 tab “‹document›”, k2 tab “‹document›.docx”, k3 button “Rectangle”" });
  assert.equal(askable("Microsoft Paint how to: Open Blue Heron 7"), "Microsoft Paint how to: Open");
  forgetOpen();
  assert.equal(veiled("Blue Heron 7"), "Blue Heron 7");
});
test("only the program, its maker and what a function is called is asked on the web", () => {
  for (const [q, is] of [["Microsoft Paint keyboard shortcuts", "Microsoft Paint keyboard shortcuts"], ["Microsoft Paint how to: Save as .png", "Microsoft Paint how to: Save as .png"], ["Writer how to: Open “My diary”", "Writer how to: Open"], ["Writer how to: Print C:\\Users\\anna\\tax.pdf", "Writer how to: Print"], ["Writer how to: Mail it to anna@example.org", "Writer how to: Mail it to"], ["Writer how to: Export tax-2026.pdf again", "Writer how to: Export again"], ["this program help: all tools", null]]) assert.equal(askable(q), is, q);
});
test("a window that does not belong to the task: the model hears neither its title nor what is in it", { skip, timeout: 40_000 }, async t => {
  const wait = () => act("Wait", [{ type: "wait", ms: 1 }]);
  const env = await setup(t, [wait, async () => { await env.helper().request("sim.scene", { show: "things", app: "writer.exe", title: "Private diary - Writer", things: THINGS }); return wait(); }, wait, () => ({ name: "done", arguments: { status: "done", summary: "Done." } })]);
  const { taskId } = await env.start("Read my mail", { apps: ["OUTLOOK.EXE"] });
  await env.click("grant", "allow");
  await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state) || x.steps.length >= 3, 20_000);
  const told = JSON.stringify(env.model.state.sent);
  assert.match(told, /writer\.exe is not one of the apps/, "it was in front");
  assert.ok(!/Private diary|Blue Heron|Letter to Anna/.test(told), told.slice(Math.max(0, told.search(/Private diary|Blue Heron|Letter to Anna/) - 300)).slice(0, 700));
});
test("while a program is learned the titles of his other windows are known, too: whoever would send one sends ‹document›", { skip, timeout: 40_000 }, async t => {
  const env = await setup(t, [() => act("Wait", [{ type: "wait", ms: 60_000 }])]);
  await env.start("Learn Writer");
  for (const [app, title] of [["EXCEL.EXE", "Quellwasser 7431.xlsx - Excel"], ["notepad.exe", "Letter to Anna - Notepad"], ["writer.exe", "Untitled - Writer"]]) await env.helper().request("sim.scene", { show: "things", app, title, things: [["button", "Bold", 600, 200, 80, 24, 5]] });
  await env.click("grant", "allow");
  await new Promise(r => setTimeout(r, 300));
  const { uiTree } = await env.helper().request("observe", { quick: true, uiTree: { maxNodes: 100, depth: 5 } });
  assert.deepEqual(uiTree.private.filter(n => /Quell|Anna/.test(n)), ["Letter to Anna", "Quellwasser 7431.xlsx"]);
  hideOpen(uiTree.private);
  assert.equal(veiled("Open windows: Quellwasser 7431.xlsx - Excel; Letter to Anna - Notepad"), "Open windows: ‹document›.xlsx - Excel; ‹document› - Notepad");
  forgetOpen();
});
