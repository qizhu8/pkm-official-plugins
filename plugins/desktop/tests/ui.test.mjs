// Tools › Desktop Control in Chromium: the shell around it is a stand-in that answers its calls. And its place in PKM's own bar.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ui = path.join(root, "ui");
const TABLE = { at: 1798600000000, seconds: 96.4, done: true, pace: { pointUs: 500, characterUs: 0 }, long: { points: 10000, lost: 0, whole: true, seconds: 5.2 }, slow: { perSecond: 240 },
  text: { characters: 10000, wrong: 0, perSecond: 4200 }, kinds: { of: 14, wrong: ["wheel sideways", "a key that repeats", "a shortcut with Ctrl and Shift"], taken: ["CTRL+SHIFT+F9"] }, across: { of: 400, lost: 0, whole: true }, dies: { wasDown: true, isDown: false },
  stop: { mouse: { tried: true, noticed: 9, ms: 12, doubtful: 6, down: [] }, esc: { tried: false } }, screens: [{ number: 1, scale: 1.5, hits: { of: 40, within1: 40 }, lost: 0, of: 1000 }, { number: 2, scale: 1, hits: { of: 40, within1: 38 }, lost: 3, of: 1000 }],
  quiet: [{ way: "pen", works: true, movesPointer: false, takesFocus: true }, { way: "touch", works: true, movesPointer: true, takesFocus: false }, { way: "messages", works: true, movesPointer: false }, { way: "element", works: true, movesPointer: false }, { way: "field", works: false }] };
const JOBS = [{ name: "lists", title: "Parcel <b>lists</b>", steps: [{ purpose: "Open the list of the depot", ways: 1 }, { purpose: "Give it the file", holds: "Lines read: 250", ways: 2 }] }, { name: "rooms", title: "Rooms", steps: [{ purpose: "Fill in the request", ways: 1 }] }];
const task = (id, goal, state, more = {}) => ({ id, goal, state, createdAt: 1798600000000, steps: [], ...more });
const PAST = [task("p1", "Send the three invoices to <i>someone@example.com</i>", "done", { result: { status: "done", summary: "All three invoices are sent." }, steps: [{ n: 1, intent: "Open the mail" }, { n: 2, intent: "Attach the files" }] }),
  task("p2", "Parcel lists", "done", { job: { title: "Parcel lists", items: [{ state: "done" }, { state: "check" }] } }), task("p3", "Tidy the desktop", "failed", { reason: "the folder is not there" }), task("p4", "d", "stopped"), task("p5", "e", "denied"), task("p6", "f", "done")];
const SHELL = (lang, width) => `<!doctype html><body style="margin:0"><iframe id="v" src="/ui/index.html" style="width:${width}px;height:1160px;border:0"></iframe><script>
  let jobs = ${JSON.stringify(JOBS)};
  window.calls = []; window.opened = []; window.copied = []; window.decided = [];
  window.page = { possible: true, windows: [] }; window.tasks = []; window.hands = { possible: true, running: null, failed: null, table: ${JSON.stringify(TABLE)}, last: null }; window.refuse = null;
  addEventListener("message", e => { const m = e.data;
    if (m?.type === "pkm.approval.decide") decided.push([m.id, m.decision]);
    if (m?.type === "pkm.open") opened.push([m.route, m.surface]);
    if (m?.type !== "pkm.call") return;
    const text = JSON.stringify(m), args = m.args?.params ?? m.args?.args ?? m.args; let value = {}, error = null;
    const is = name => text.includes('"' + name + '"');
    if (m.op === "copy" || m.kind === "copy" || m.action === "copy" || typeof (args?.text ?? m.text) === "string") { copied.push(args?.text ?? m.text); value = { copied: true }; } else if (is("hands.get")) value = hands; else if (is("page")) value = page; else if (is("tasks.list")) value = { tasks }; else if (is("seen.list")) value = { looks: window.looks }; else if (is("seen.picture")) value = { data: window.jpeg }; else if (is("seen.page")) { calls.push(m); value = { name: "run.html", html: "<p>all of it</p>" }; } else if (is("ways.list")) value = { jobs };
    else { calls.push(m); if (is("ways.forget")) { const n = /"name":"(lists|rooms)"/.exec(text)?.[1]; jobs = n ? jobs.filter(j => j.name !== n) : []; } if (refuse) error = refuse; }
    e.source.postMessage({ type: "pkm.reply", id: m.id, ok: !error, value, result: value, error: error ?? undefined }, "*"); });
  window.event = topic => v.contentWindow.postMessage({ type: "pkm.event", topic, event: { topic }, payload: {} }, "*");
  v.onload = () => v.contentWindow.postMessage({ type: "pkm.theme", kind: "light", vars: {}, locale: ${JSON.stringify(lang)} }, "*");
</script>`;

/** `before`: what is there when the page opens. */
async function shown(t, { lang = "en", width = 760, before = "" } = {}) {
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, "http://x");
    if (!url.pathname.startsWith("/ui/")) { r.setHeader("content-type", "text/html"); r.end(SHELL(lang, width).replace("  addEventListener", `${before}\n  addEventListener`)); return; }
    const file = path.join(ui, url.pathname.slice(4));
    r.setHeader("content-type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf" }[path.extname(file)] ?? "application/octet-stream");
    r.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: width + 10, height: 1180 } }), errors = [];
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const view = page.frameLocator("#v");
  await view.locator(".dc-page").waitFor();
  await page.waitForTimeout(150);
  const picture = async name => { if (process.env.PKM_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.PKM_SCREENSHOTS, `${name}-${lang}-${width}.png`) }); };
  const fits = async () => assert.deepEqual(await view.locator("body").evaluate(b => [...b.querySelectorAll("*")].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(e).display !== "none").map(e => e.id || e.className)), [], "nothing is cut off");
  return { page, view, errors, picture, fits, calls: async (re, n = 0) => { if (n) await page.waitForFunction(([re, n]) => window.calls.filter(c => new RegExp(re).test(JSON.stringify(c))).length >= n, [re, n]); return page.evaluate(re => window.calls.map(c => JSON.stringify(c)).filter(c => new RegExp(re).test(c)), re); } };
}
const set = (e, code) => e.page.evaluate(code);

for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 300]]) test(`he says what to do, sees what runs and what was done (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width }), { view, page } = e, en = lang === "en";
  assert.match(await view.locator("#empty").innerText(), en ? /while you watch: fill in forms/ : /在你看着的时候/);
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
  const past = view.locator("#past .dc-item");
  assert.equal(await past.count(), 5);
  await view.locator("#more").click();
  assert.equal(await past.count(), 7);
  assert.match(await past.nth(1).innerText(), /<i>someone@example.com<\/i>/, "text, never markup");
  await past.nth(1).locator("summary").click();
  assert.match(await past.nth(1).innerText(), /All three invoices are sent\.[\s\S]*Attach the files/);
  await set(e, () => event("desktop.task.ended"));
  await page.waitForTimeout(600);
  assert.equal(await past.nth(1).locator("details").getAttribute("open"), "", "what he opened stays open");
  await e.picture("done");
  await e.fits();
  await view.locator("#settings").click();
  await page.waitForFunction(() => opened.length > 1);
  assert.deepEqual(await page.evaluate(() => opened), [["shell/activity", undefined], ["pkm.settings/settings", "pkm.desktop"]]);
  assert.deepEqual(e.errors, []);
});

for (const [lang, width] of [["en", 760], ["zh-hans", 300]]) test(`what the model saw can be looked at under the task and saved as one file (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width }), { view, page } = e, en = lang === "en";
  await page.evaluate(() => {
    const c = document.createElement("canvas"); [c.width, c.height] = [900, 500]; const g = c.getContext("2d"); g.fillStyle = "#89a"; g.fillRect(0, 0, 900, 500); g.fillStyle = "#444"; g.fillRect(0, 450, 900, 50);
    window.jpeg = c.toDataURL("image/jpeg").split(",")[1];
    window.looks = [{ n: 1, at: 1, window: "viewer.exe — Part - Viewer <b>1</b>", text: "", picture: { width: 900, height: 500, bytes: 9 } }, { n: 2, at: 2, window: "viewer.exe — Part - Viewer", text: "e1 button" }];
    tasks = [{ id: "s1", goal: "Look at the part", state: "failed", createdAt: Date.now(), steps: [], reason: "x", usage: { calls: 2 } }];
    event("desktop.task.ended");
  });
  const row = view.locator("#past .dc-item");
  await row.locator("summary").first().click();
  await row.locator(".dc-seen > summary").click();
  await row.locator(".dc-saw img[src]").waitFor();
  assert.match(await row.innerText(), en ? /stay on this computer for 3 days/ : /保留 3 天/);
  assert.match(await row.innerText(), /<b>1<\/b>/, "text, never markup");
  await page.waitForTimeout(100);
  await e.picture("saw");
  await e.fits();
  await set(e, () => event("desktop.task.ended"));
  await page.waitForTimeout(600);
  assert.equal(await row.locator(".dc-saw img[src]").count(), 1, "it stays open while the list is drawn again");
  const [file] = await Promise.all([page.waitForEvent("download"), row.getByRole("button", { name: en ? "Save as one file" : "保存成一个文件" }).click()]);
  assert.equal(file.suggestedFilename(), "run.html");
  assert.deepEqual(e.errors, []);
});
for (const lang of ["en", "zh-hans"]) test(`the test of mouse and keyboard, and what PKM knows how to do (${lang})`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang }), { view, page } = e, en = lang === "en", rows = view.locator(".dc-job");
  assert.match(await view.locator("#tested").innerText(), en ? /^Tested .*2026/ : /2026.*测过/);
  await view.locator("#hands > summary").click();
  const table = (await view.locator("#measured").innerText()).replace(/\s+/g, " ");
  for (const said of en ? [/Clicks on screen 1 \(150 %\) 40 of 40 within 1 pixel\./, /3 of 1,000 points were lost/, /10,000 points in one go, none lost, 1,923 a second/, /Not right: wheel sideways, a key that repeats, a shortcut with Ctrl and Shift\./, /Shortcut CTRL\+SHIFT\+F9: taken by another program/, /Noticed after 9 ms, still after 12 ms\. The last 6 points are doubtful/, /Not tried/, /Every key is let go/, /Works\. Your pointer stays where it is\. The window comes to the front/, /Does not work here/]
    : [/屏幕 1 上的点击（150%） 40 次里有 40 次误差不超过 1 像素/, /10,000 个点一笔画完/, /9 毫秒后发现，12 毫秒后完全停下。最后 6 个点不能算数/, /不正确：滚轮横向/, /被别的程序占用/, /所有按键都会松开/]) assert.match(table, said);
  assert.doesNotMatch(table, /dc\.hands/);
  await e.picture("hands");
  // One that came to nothing: what he can do is on the page, what is known goes with Copy; the table before it stays.
  await set(e, () => { hands = { ...hands, failed: "PKM could not test. Try again.", last: { at: 1798600900000, done: false, code: "window", why: "window: it ended", apart: { exitCode: 5 } } }; hands.table.apart = { exitCode: 5 }; event("desktop.hands.changed"); });
  await view.getByText("PKM could not test. Try again.").waitFor();
  assert.doesNotMatch(await view.locator("body").innerText(), /it ended|exitCode/);
  assert.match(await view.locator("#measured").innerText(), en ? /used a window inside its own program/ : /改用了自己程序里的窗口/);
  await e.picture("hands-failed");
  await view.locator("#copy").click();
  await page.waitForFunction(() => copied.length);
  assert.match(await page.evaluate(() => copied[0]), /"done":true[\s\S]*"exitCode":5/);

  await view.locator("#known > summary").click();
  assert.deepEqual(await rows.locator("summary").allInnerTexts(), ["Parcel <b>lists</b>", "Rooms"], "its name is text, never markup");
  await rows.first().locator("summary").click();
  assert.match(await rows.first().innerText(), en ? /Give it the file: Lines read: 250/ : /Give it the file：Lines read: 250/);
  await e.picture("jobs");
  await rows.first().getByRole("button").click();
  const asked = view.getByRole("dialog").or(view.locator(".pkm-dialog"));
  assert.match(await asked.first().innerText(), en ? /model does the first row again/ : /重新由模型来做/);
  assert.equal((await e.calls("ways\\.forget")).length, 0, "nothing before the yes");
  await asked.first().getByRole("button", { name: en ? "Delete" : "删除" }).click();
  await rows.nth(1).waitFor({ state: "detached" });
  assert.deepEqual(await rows.locator("summary").allInnerTexts(), ["Rooms"]);
  assert.deepEqual(e.errors, []);
});

test("where it cannot work it says so, and names his Windows computer when that is online", { timeout: 60_000 }, async t => {
  for (const [windows, said] of [[[], /works on Windows computers only\. Connect your Windows computer/], [["Office PC"], /Office PC is online: tell PKM Chat/]]) {
    const e = await shown(t, { before: `window.page = { possible: false, windows: ${JSON.stringify(windows)} }; window.hands = { possible: false };` });
    assert.match(await e.view.locator("#not-here").innerText(), said);
    assert.equal(await e.view.locator("#ask").isVisible() || await e.view.locator("#hands").isVisible(), false);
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
