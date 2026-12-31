// Tools › Desktop Control: tasks, what the model saw, user manuals. And its place in PKM's own bar.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { TREES, PAGE, PAST, root, set, shown } from "./support/page.mjs";

for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 300]]) test(`he says what to do, sees what runs and what was done (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width }), { view, page } = e, en = lang === "en";
  // One box and nothing to read: what PKM does here is for a closer look.
  await view.locator("#ask-in button").hover();
  assert.match(await view.locator("[role=tooltip]").innerText(), en ? /asks for your permission first\.\n.*while you watch: fill in forms/ : /在你看着的时候/);
  await e.picture("empty");
  await e.fits();
  const goal = view.getByPlaceholder(en ? "What shall I do on this computer?" : "要在这台电脑上做什么？"), begin = view.locator("#begin");
  assert.equal(await begin.isDisabled(), true);
  // It could not begin: he reads why, and what he wrote is still there.
  await set(e, () => { refuse = "no model that can see pictures"; });
  await goal.fill("Sort my downloads");
  await goal.press("Enter");
  await view.locator("#problem").waitFor();
  assert.match(await view.locator("#problem").innerText(), /no model that can see/);
  assert.equal(await goal.inputValue(), "Sort my downloads");
  await page.evaluate(past => { refuse = null; tasks = [{ id: "n1", goal: "Sort my downloads", state: "needs-grant", approvalId: "a1", createdAt: 1, steps: [] }, ...past]; }, PAST);
  await begin.click();
  const now = view.locator("#running .dc-item");
  await now.waitFor();
  assert.equal((await e.calls("user\\.start", 2)).length, 2);
  assert.match((await e.calls("user\\.start"))[1], /Sort my downloads/);
  assert.equal(await view.locator("#ask").isVisible(), false, "one at a time");
  assert.match(await now.innerText(), en ? /Waits for your permission/ : /等你允许/);
  // PKM's own card, the same as everywhere; it stays while the page is drawn again.
  await now.locator(".pkm-approval-banner button").first().waitFor();
  await e.picture("asks");
  await set(e, () => event("desktop.task.changed"));
  await page.waitForTimeout(600);
  await now.locator(".pkm-approval-banner button").first().click();
  await page.waitForFunction(() => decided.length);
  assert.deepEqual(await page.evaluate(() => decided[0]), ["a1", "approve"]);
  await set(e, () => { Object.assign(tasks[0], { state: "running", steps: [{ n: 1, intent: "Open the folder" }], job: { title: "Sort", items: [{ state: "done" }, { state: "check" }, { state: "open" }] } }); event("desktop.task.changed"); });
  await now.getByText("Open the folder").waitFor();
  assert.match(await now.innerText(), en ? /Working · 1 of 3 rows done · 1 to check/ : /正在做 · 3 行里完成了 1 行 · 1 行要看一下/);
  await e.picture("runs");
  await e.fits();
  await now.getByRole("button", { name: en ? "Pause" : "暂停" }).click();
  await now.getByRole("button", { name: en ? "Stop" : "停止" }).click();
  assert.deepEqual((await e.calls("user\\.control", 2)).map(c => /"op":"(\w+)"/.exec(c)[1]), ["pause", "stop"]);
  // A question is asked in one place only.
  await set(e, () => { Object.assign(tasks[0], { state: "confirm", confirm: { confirmId: "c" } }); event("desktop.task.changed"); });
  await now.getByRole("button", { name: en ? "Answer in Needs You" : "去“需要你”里回答" }).click();
  await set(e, () => { tasks[0].state = "done"; tasks[0].confirm = null; tasks[0].result = { summary: "Sorted." }; event("desktop.task.ended"); });
  await view.locator("#ask").waitFor();
  const side = view.locator('#known-list [data-key^="task:"]');
  await e.beside("p1");
  // The box is there while a task runs, too: that it is over is seen at the side.
  await side.nth(6).waitFor({ state: "attached" });
  assert.equal(await side.count(), 7, "all that are over");
  const past = view.locator("#one");
  assert.match(await past.innerText(), /<i>someone@example.com<\/i>[\s\S]*All three invoices are sent\./, "text, never markup");
  assert.equal(await view.locator("#ask").isVisible(), false);
  await past.locator("summary").click();
  assert.match(await past.innerText(), /Attach the files/);
  await set(e, () => event("desktop.task.ended"));
  await page.waitForTimeout(600);
  assert.equal(await past.locator("details").getAttribute("open"), "", "what he opened stays open");
  await e.picture("done");
  await e.fits();
  await e.beside("now");
  await view.locator("#ask").waitFor();
  await view.locator("#settings").click();
  await page.waitForFunction(() => opened.length > 1);
  assert.deepEqual(await page.evaluate(() => opened), [["shell/activity", undefined], ["pkm.settings/settings", "pkm.desktop"]]);
  assert.deepEqual(e.errors, []);
});

for (const [lang, width] of [["en", 860], ["zh-hans", 860], ["zh-hans", 380]]) test(`what the model saw: results first, small pictures beneath, some taken along, some deleted (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width }), { view, page } = e, en = lang === "en", b = name => view.getByRole("button", { name, exact: true });
  const say = en ? { goal: "Look at the part", c: ["How wide is it?", "Does it come apart?"], s: ["Press Measure", "Press Explode", "Press Parts"], r: ["40 mm wide", "it comes apart into 12 parts <b>all</b>"] } : { goal: "看看这个零件", c: ["有多宽？", "能拆开吗？"], s: ["点“测量”", "点“爆炸”", "点“部件”"], r: ["宽 40 毫米", "能拆成 12 个部件 <b>全部</b>"] };
  await page.evaluate(say => {
    const c = document.createElement("canvas"); [c.width, c.height] = [900, 560]; const g = c.getContext("2d"); g.fillStyle = "#89a"; g.fillRect(0, 0, 900, 560); g.fillStyle = "#cdd"; g.fillRect(300, 120, 280, 260); g.fillStyle = "#444"; g.fillRect(0, 500, 900, 60);
    window.jpeg = c.toDataURL("image/jpeg").split(",")[1];
    const picture = { width: 900, height: 560, bytes: 130000 }, look = (n, more) => ({ n, at: n, window: "viewer.exe — Part", picture, ...more });
    window.looks = { state: "stopped", summary: `1. ${say.r[0]}\n2. ${say.r[1]}`, checks: say.c.map((text, i) => ({ n: i + 1, text })), looks: [look(1), look(2, { step: say.s[0], read: say.r[0], check: 1 }), look(3, { step: say.s[0], like: true }), look(4, { step: say.s[0], same: 3 }), { n: 5, at: 5, window: "x" }, look(6, { step: say.s[1], read: say.r[1], check: 2 }), look(7, { step: say.s[2] }), look(8, { sheet: true, step: say.s[2] })] };
    window.runs = ["r1", "r2", "r3"].map((task, i) => ({ task, title: i ? `${say.goal} ${i + 1}` : say.goal, at: 1798600000000 - i * 9e6, pictures: i ? 16 : 7, bytes: i ? 2.1e6 : 9e5, keep: i === 2, running: false, ...(i ? {} : { askerName: "Linux (A6000)", asks: 1 }) }));
    tasks = [{ id: "r1", goal: say.goal, state: "stopped", createdAt: Date.now(), steps: [], reason: "x", usage: { calls: 2 } }];
    event("desktop.task.ended");
  }, say);
  const tile = view.locator(".dc-tile");
  // Somebody asks to see them: the task is shown at once.
  await tile.first().locator("img[src]").waitFor();
  assert.equal(await view.locator("#known-list .active").getAttribute("data-key"), "task:r1");
  const said = await view.locator(".dc-run-body").innerText();
  assert.ok(said.indexOf(say.r[0]) < said.indexOf(say.s[0]), "results first");
  assert.ok(said.includes(say.r[1]), "text, never markup");
  assert.equal(await tile.count(), 5, "two with nothing new are folded, one had no picture");
  assert.match(await tile.nth(1).innerText(), en ? /Press Measure\s+40 mm wide\s+2 more like it/ : /点“测量”\s+宽 40 毫米\s+还有 2 张差不多的/);
  const wide = (await tile.first().boundingBox()).width;
  assert.ok(width < 500 ? wide > 120 : wide > 170 && wide < 280, `${wide} px`);
  await e.picture("saw");
  await e.fits();
  // The agent asks: answered where the pictures are.
  assert.match(await view.locator(".dc-asks").innerText(), en ? /Linux \(A6000\) asks to see these 7 pictures/ : /Linux \(A6000\)想看这 7 张截图/);
  await view.locator(".dc-asks button").first().click();
  assert.match((await e.calls("seen\\.share", 1))[0], /"on":true/);
  await page.waitForTimeout(600);
  await tile.first().locator("img[src]").waitFor();
  // Large, and on with the arrows.
  await tile.nth(1).locator(".dc-thumb").click();
  const large = view.locator("#large");
  await large.locator("img[src]").waitFor();
  assert.match(await large.innerText(), /^2 \/ 5/);
  await e.picture("saw-large");
  await page.keyboard.press("ArrowRight");
  assert.match(await large.innerText(), /^3 \/ 5/);
  await page.keyboard.press("Escape");
  await large.waitFor({ state: "hidden" });
  // Some of them: copied, deleted, and back.
  await tile.nth(1).locator("input").check();
  await tile.nth(2).locator("input").check();
  await e.picture("saw-chosen");
  await b(en ? "Copy" : "复制").click();
  assert.match((await e.calls("seen\\.copy", 1))[0], /"n":\[2,6\]/);
  await view.locator(".dc-bar").getByRole("button", { name: en ? "Delete" : "删除", exact: true }).click();
  assert.match((await e.calls("seen\\.delete", 1))[0], /"n":\[2,3,4,6\]/, "those folded into it go, too");
  await b(en ? "Undo" : "撤销").click();
  await e.calls("seen\\.undo", 1);
  // Several tasks, chosen at the side.
  if (width > 600) {
    await view.locator("#known-filter").click();
    await view.locator(".pkm-context").getByText(en ? "Choose several" : "选多个", { exact: true }).click();
    await view.locator('#known-list [data-key="task:r2"]').click();
    await e.picture("saw-tasks");
    await b(en ? "Delete tasks" : "删除任务").click();
    assert.match((await e.calls("tried\\.delete", 1))[0], /"ids":\["task:r2"\]/);
    await b(en ? "Undo" : "撤销").click();
    await e.calls("tried\\.undo", 1);
  }
  // All of them, but not what he keeps.
  await e.beside("now");
  await view.locator("#ask-more").click();
  await view.locator(".pkm-context").getByText(en ? /Delete all pictures \(3 tasks · 5\.1 MB\)/ : /删除全部截图 \(3 个任务 · 5\.1 MB\)/).click();
  assert.match((await e.calls("seen\\.delete", 2)).at(-1), /"what":"pictures","tasks":\["r1","r2"\]/);
  assert.deepEqual(e.errors, []);
});

for (const [lang, width] of [["en", 1000], ["zh-hans", 1000], ["en", 320]]) test(`user manuals: a tree of areas and functions, cautions first, how it goes behind a click (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before: `window.trees = ${JSON.stringify(TREES)}; window.manual1 = ${JSON.stringify(PAGE)};` }), { view, page } = e, en = lang === "en", app = view.locator("#app");
  assert.equal(await view.locator("#parts [data-value=apps]").innerText(), en ? "User manuals" : "使用说明书");
  await e.tab("apps");
  await app.locator(".dc-node").first().waitFor();
  await app.locator('[data-key="sheets/#data"]').click();
  const all = await view.locator("#apps").innerText();
  assert.match(all, en ? /Sheets[\s\S]*0 of 5[\s\S]*Loses data · Sorting one column alone mixes up the rows <b>for good<\/b>[\s\S]*Asks you/ : /0\/5[\s\S]*会丢数据/, "text, never markup");
  assert.ok(all.indexOf(en ? "Loses data" : "会丢数据") < all.indexOf("Sort a table"), "what to be careful about comes first");
  assert.doesNotMatch(all, /merged cells|dc\./);
  const sort = app.locator('[data-key="sheets/told:sort"]');
  await sort.hover();
  assert.match(await view.locator("[role=tooltip]").innerText(), en ? /2 of 4 · open: where it is/ : /2\/4 · 还差：在哪里/);
  await sort.click();
  assert.match(await app.innerText(), en ? /Click any cell[\s\S]*Cannot be undone · after saving[\s\S]*Sort: the window “Sort” opens[\s\S]*Not known yet[\s\S]*merged cells[\s\S]*Seen by the program on[\s\S]*the first row: Anna[\s\S]*Found out in a task/ : /不能撤销[\s\S]*还不知道的[\s\S]*程序在/);
  await e.fits();
  await app.getByRole("button", { name: en ? "Delete this page" : "删除这一页" }).click();
  assert.match((await e.calls("manuals\\.forget", 1))[0], /"app":"sheets","id":"sort"/);
  // By keyboard, as in every tree: right opens, left closes, then to the one above. What he folded stays folded.
  await sort.focus();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await sort.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await view.locator(":focus").getAttribute("data-key"), "sheets/#data");
  await page.keyboard.press("ArrowLeft");
  await e.set(() => event("desktop.learn.changed"));
  await page.waitForTimeout(900);
  assert.equal(await sort.count(), 0, "folded stays folded");
  // What it does by itself stands below the programs.
  await e.beside("job:lists");
  assert.match(await app.innerText(), en ? /Parcel <b>lists<\/b>[\s\S]*Give it the file: Lines read: 250/ : /Parcel <b>lists<\/b>[\s\S]*Give it the file：Lines read: 250/);
  await app.getByRole("button").first().click();
  const asked = view.locator(".pkm-dialog");
  assert.match(await asked.innerText(), en ? /model does the first row again/ : /重新由模型来做/);
  assert.equal((await e.calls("ways\\.forget")).length, 0, "nothing before the yes");
  await asked.getByRole("button", { name: en ? "Delete" : "删除" }).click();
  await view.locator('#known-list [data-key="job:lists"]').waitFor({ state: "detached" });
  assert.deepEqual(e.errors, []);
});

test("where it cannot work it says so, and names his Windows computer when that is online", { timeout: 60_000 }, async t => {
  for (const [windows, said] of [[[], /works on Windows computers only\. Connect your Windows computer/], [["Office PC"], /Office PC is online: tell PKM Chat/]]) {
    const e = await shown(t, { before: `window.page = { possible: false, windows: ${JSON.stringify(windows)} }; window.hands = { possible: false }; jobs = [];` });
    assert.match(await e.view.locator("#not-here").innerText(), said);
    assert.equal(await e.view.locator("#ask").isVisible() || await e.view.locator("#parts").isVisible(), false);
    assert.equal(await e.view.locator("#ask-chat").isVisible(), windows.length > 0);
    await e.picture(`else-${windows.length}`);
  }
});

const shell = process.env.PKM_REPO && path.join(process.env.PKM_REPO, "framework/ui-shell"), has = shell && fs.existsSync(path.join(shell, "layout.js"));
test("it stands in Tools, can be moved like any other, and an existing layout of his stays as it is", { skip: has ? false : "needs PKM's source (PKM_REPO)" }, async () => {
  const load = f => import(pathToFileURL(path.join(shell, f)).href), { buildNavigation, iconOf } = await load("navigation.js"), { parseLayout, STANDARD } = await load("layout.js");
  const mine = JSON.parse(fs.readFileSync(path.join(root, "pkm-plugin.json"), "utf8")).contributes.views.map(v => ({ ...v, plugin: "pkm.desktop" }));
  const others = [["pkm.prompts", "lab", "Prompts", "tools"], ["pkm.servers", "servers", "Servers", "tools"], ["pkm.settings", "settings", "General", "settings"]].map(([plugin, id, title, group]) => ({ plugin, id, title, group, location: "main" }));
  const before = [...others, ...mine.map(v => ({ ...v, group: "settings" }))], after = [...others, ...mine];
  const where = (views, layout = STANDARD) => Object.fromEntries(buildNavigation({ views, previews: true, layout }).map(w => [w.id, w.entries.map(x => x.key).filter(k => !k.startsWith("shell/"))]));
  const KEY = "pkm.desktop/desktop";
  assert.ok(where(after).tools.includes(KEY) && !where(after).settings.includes(KEY));
  // His own order and tabs: everything else is where it was.
  const his = parseLayout({ v: 1, tabs: [{ id: "tab-mine1", name: "Mine" }], place: [["pkm.prompts/lab", "tab-mine1"]], order: { tools: ["pkm.servers/servers"] }, rail: [], icons: {} });
  const without = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.filter(x => x !== KEY)]));
  assert.deepEqual(without(where(after, his)), without(where(before, his)));
  assert.ok(where(after, his).tools.includes(KEY));
  // Moved by him, before or after the update: it stays there, with its icon and name.
  for (const to of ["knowledge", "tab-mine1"]) {
    const moved = parseLayout({ v: 1, tabs: [{ id: "tab-mine1", name: "Mine" }], place: [[KEY, to]], order: {}, rail: [], icons: {} });
    const at = buildNavigation({ views: after, previews: true, layout: moved }).find(w => w.id === to)?.entries.find(x => x.key === KEY);
    assert.ok(at, to);
    assert.deepEqual([at.title, iconOf(at), at.route], ["Desktop Control", "device-desktop", KEY]);
  }
});
