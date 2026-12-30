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
const TABLE = { seed: 48213, drawings: [{ name: "basic", strokes: 4, arrived: 4, points: 532, lost: 0, largest: 0.4, mean: 0.02, seconds: 0.6 }, { name: "signature", strokes: 5, arrived: 5, points: 777, lost: 0, largest: 0, mean: 0, seconds: 2.1 }], at: 1798600000000, seconds: 96.4, done: true, pace: { pointUs: 500, characterUs: 0 }, long: { points: 10000, lost: 0, whole: true, seconds: 5.2 }, slow: { perSecond: 240 },
  text: { characters: 10000, wrong: 0, perSecond: 4200, tongues: [{ name: "en", right: 170, of: 170 }, { name: "th", right: 160, of: 161, at: 512, wanted: "น้ำใจ", got: "นำใจ" }, { name: "emoji", right: 90, of: 90 }], caps: { on: true, wrong: 0, of: 500, bad: [] }, method: { on: false, wrong: 0, of: 500, bad: [] } }, kinds: { of: 14, wrong: ["wheel sideways", "a key that repeats", "a shortcut with Ctrl and Shift"], taken: ["CTRL+SHIFT+F9"] }, across: { of: 400, lost: 0, whole: true }, dies: { wasDown: true, isDown: false }, pops: { ok: true, limit: 24, frame: 17, screen: false, small: 6, speed: 1600, hit: 48, of: 60, beside: 0, late: 7, see: 24, find: 2, click: 3, whole: 29 }, packet: { ok: true, opened: 3, of: 3, messages: 11, wrong: 0, click: 31, open: 28 },
  stop: { mouse: { tried: true, noticed: 9, ms: 12, doubtful: 6, down: [] }, esc: { tried: false } }, screens: [{ number: 1, scale: 1.5, hits: { of: 40, within1: 40 }, lost: 0, of: 1000 }, { number: 2, scale: 1, hits: { of: 40, within1: 38 }, lost: 3, of: 1000 }],
  quiet: [{ way: "pen", works: true, movesPointer: false, takesFocus: true }, { way: "touch", works: true, movesPointer: true, takesFocus: false }, { way: "messages", works: true, movesPointer: false }, { way: "element", works: true, movesPointer: false }, { way: "field", works: false }] };
const JOBS = [{ name: "lists", title: "Parcel <b>lists</b>", steps: [{ purpose: "Open the list of the depot", ways: 1 }, { purpose: "Give it the file", holds: "Lines read: 250", ways: 2 }] }, { name: "rooms", title: "Rooms", steps: [{ purpose: "Fill in the request", ways: 1 }] }];
const task = (id, goal, state, more = {}) => ({ id, goal, state, createdAt: 1798600000000, steps: [], ...more });
const PAST = [task("p1", "Send the three invoices to <i>someone@example.com</i>", "done", { result: { status: "done", summary: "All three invoices are sent." }, steps: [{ n: 1, intent: "Open the mail" }, { n: 2, intent: "Attach the files" }] }),
  task("p2", "Parcel lists", "done", { job: { title: "Parcel lists", items: [{ state: "done" }, { state: "check" }] } }), task("p3", "Tidy the desktop", "failed", { reason: "the folder is not there" }), task("p4", "d", "stopped"), task("p5", "e", "denied"), task("p6", "f", "done")];
const SHELL = (lang, width) => `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="v" src="/ui/index.html" style="width:${width}px;height:1160px;border:0"></iframe><script>
  let jobs = ${JSON.stringify(JOBS)};
  window.calls = []; window.opened = []; window.copied = []; window.decided = [];
  window.page = { possible: true, windows: [] }; window.tasks = []; window.hands = { possible: true, running: null, failed: null, table: ${JSON.stringify(TABLE)}, last: null }; window.refuse = null;
  addEventListener("message", e => { const m = e.data;
    if (m?.type === "pkm.approval.decide") decided.push([m.id, m.decision]);
    if (m?.type === "pkm.open") opened.push([m.route, m.surface]);
    if (m?.type !== "pkm.call") return;
    const text = JSON.stringify(m), args = m.args?.params ?? m.args?.args ?? m.args; let value = {}, error = null;
    const is = name => text.includes('"' + name + '"');
    if (m.op === "copy" || m.kind === "copy" || m.action === "copy" || typeof (args?.text ?? m.text) === "string") { copied.push(args?.text ?? m.text); value = { copied: true }; } else if (is("hands.get")) value = hands; else if (is("page")) value = page; else if (is("tasks.list")) value = { tasks }; else if (is("seen.runs")) value = { runs: window.runs ?? [], bytes: (window.runs ?? []).reduce((n, r) => n + r.bytes, 0) }; else if (is("guides.list")) value = { guides: window.guides ?? [] };
    else if (is("seen.list")) value = window.looks; else if (is("seen.delete")) { calls.push(m); const ids = /"tasks":(\\[[^\\]]*\\])/.exec(text); window.was = window.runs; if (ids) window.runs = window.runs.filter(r => !JSON.parse(ids[1]).includes(r.task)); value = { undo: "u1", ms: 10000 }; } else if (is("seen.undo")) { calls.push(m); window.runs = window.was; value = {}; } else if (is("seen.picture")) value = { data: window.jpeg }; else if (is("seen.page")) { calls.push(m); value = { name: "run.html", html: "<p>all of it</p>" }; } else if (is("ways.list")) value = { jobs };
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
  const saw = view.locator("#saw"), tile = view.locator(".dc-tile");
  await saw.waitFor();
  assert.match(await saw.innerText(), en ? /3 tasks · 5\.1 MB/ : /3 个任务 · 5\.1 MB/);
  // From the task itself it is one click.
  await view.locator("#past .dc-item summary").first().click();
  await view.locator("#past").getByRole("button", { name: en ? "What it saw" : "它看到了什么" }).click();
  await tile.first().locator("img[src]").waitFor();
  assert.equal(await view.locator(".dc-run-body").count(), 1, "the newest is open, the others are one line");
  const said = await view.locator(".dc-run-body").innerText();
  assert.ok(said.indexOf(say.r[0]) < said.indexOf(say.s[0]), "results first");
  assert.ok(said.includes(say.r[1]), "text, never markup");
  assert.equal(await tile.count(), 5, "two with nothing new are folded, one had no picture");
  assert.match(await tile.nth(1).innerText(), en ? /Press Measure\s+40 mm wide\s+2 more like it/ : /点“测量”\s+宽 40 毫米\s+还有 2 张差不多的/);
  const wide = (await tile.first().boundingBox()).width;
  assert.ok(width < 500 ? wide > 120 : wide > 170 && wide < 230, `${wide} px`);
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
  await b(en ? "Delete" : "删除").first().click();
  assert.match((await e.calls("seen\\.delete", 1))[0], /"n":\[2,3,4,6\]/, "those folded into it go, too");
  await b(en ? "Undo" : "撤销").click();
  await e.calls("seen\\.undo", 1);
  // Whole tasks: two plain choices.
  await view.locator(".dc-run").nth(1).locator(".dc-run-head input").check();
  await e.picture("saw-tasks");
  await b(en ? "Delete tasks" : "删除任务").click();
  assert.match((await e.calls("seen\\.delete", 2))[1], /"what":"run","tasks":\["r2"\]/);
  await page.waitForTimeout(500);
  assert.equal(await view.locator(".dc-run").count(), 2);
  await b(en ? "Undo" : "撤销").click();
  await e.calls("seen\\.undo", 2);
  // All of them, but not what he keeps.
  await b(en ? "Delete all pictures" : "删除全部截图").click();
  assert.match((await e.calls("seen\\.delete", 3))[2], /"what":"pictures","tasks":\["r1","r2"\]/);
  assert.deepEqual(e.errors, []);
});

test("programs PKM knows: what it found out, and it can be forgotten", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 760 }), { view, page } = e;
  await page.evaluate(() => { window.guides = [{ app: "viewer", at: 1, lines: [{ text: "drag 100, 0: the view moved", from: "tried" }], buttons: [{ name: "Measure", from: "tip", does: { what: "panel", side: "right", back: "the same again" } }, { name: "Save", from: "tip", not: "x" }] }]; event("desktop.task.ended"); });
  await view.locator("#programs > summary").click();
  await view.locator("#guides summary").click();
  assert.match(await view.locator("#guides").innerText(), /drag 100, 0: the view moved[\s\S]*Measure: [\s\S]*right[\s\S]*Save/);
  await e.picture("programs");
  await e.fits();
  await view.locator("#guides button").click();
  await view.locator(".pkm-dialog, dialog").getByRole("button", { name: "Delete" }).click();
  assert.match((await e.calls("guides\\.forget", 1))[0], /"app":"viewer"/);
});
for (const lang of ["en", "zh-hans"]) test(`the test of mouse and keyboard, and what PKM knows how to do (${lang})`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang }), { view, page } = e, en = lang === "en", rows = view.locator(".dc-job");
  assert.match(await view.locator("#tested").innerText(), en ? /^Tested .*2026/ : /2026.*测过/);
  await view.locator("#hands > summary").click();
  const table = (await view.locator("#measured").innerText()).replace(/\s+/g, " ");
  for (const said of en ? [/Clicks on screen 1 \(150 %\) 40 of 40 within 1 pixel\./, /3 of 1,000 points were lost/, /10,000 points in one go, none lost, 1,923 a second/, /Not right: wheel sideways, a key that repeats, a shortcut with Ctrl and Shift\./, /Shortcut CTRL\+SHIFT\+F9: taken by another program/, /Noticed after 9 ms, still after 12 ms\. The last 6 points are doubtful/, /Not tried/, /Every key is let go/, /Works\. Your pointer stays where it is\. The window comes to the front/, /Does not work here/]
    : [/屏幕 1 上的点击（150%） 40 次里有 40 次误差不超过 1 像素/, /10,000 个点一笔画完/, /9 毫秒后发现，12 毫秒后完全停下。最后 6 个点不能算数/, /不正确：滚轮横向/, /被别的程序占用/, /所有按键都会松开/]) assert.match(table, said);
  assert.doesNotMatch(table, /dc\.hands/);
  assert.match(table, en ? /English 170\/170, Thai 160\/161, Emoji 90\/90\. Thai: from character 512 “น้ำใจ” should stand there, but it is “นำใจ”\..*input method off 500 characters, none wrong/ : /英语 170\/170, 泰语 160\/161, 表情 90\/90.*从第 512 个字符起应为“น้ำใจ”.*关闭你的输入法时 500 个字符/);
  assert.match(table, en ? /Its limit: 24 ms \(this screen draws every 17 ms\)\. Down to 6 pixels small\. Up to 1,600 pixels a second fast\. Hit 48 of 60.*Usually it sees one after 24 ms.*Opened 3 of 3 among 11 messages: clicked 31 ms after it came, the coin after 28 ms\./ : /极限：24 毫秒（这块屏幕每 17 毫秒刷新一次）。.*60 个里点中 48 个.*11 条消息里来了 3 个红包，抢到 3 个/);
  assert.match(table, en ? /4 strokes, 532 points in 0\.6 s, none lost\. At most 0\.4 px beside the line/ : /4 笔、532 个点，用时 0\.6 秒/);
  // Said on the page and true: hands.test has no model and sends no picture (tests/hands.test.mjs).
  assert.match(await view.locator("#hands").innerText(), en ? /No AI model is used: it costs no credits, and no picture leaves this computer/ : /不用 AI 模型：不花 credits，也没有截图离开这台电脑/);
  await view.locator("#same").click();
  assert.match((await e.calls("hands\\.test", 1))[0], /"seed":48213/);
  await view.locator("#picture").click();
  assert.match((await e.calls("hands\\.test", 2))[1], /"picture":true/);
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
