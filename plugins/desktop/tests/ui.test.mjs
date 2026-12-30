// Settings › Desktop Control in Chromium: the shell around it is a stand-in that answers its calls.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? createRequire(import.meta.url).resolve("playwright"));
const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui");
const SHELL = lang => `<!doctype html><iframe id="v" src="/ui/index.html" style="width:760px;height:1160px;border:0"></iframe><script>
  let jobs = [{ name: "lists", title: "Parcel <b>lists</b>", steps: [{ purpose: "Open the list of the depot", ways: 1 }, { purpose: "Give it the file", holds: "Lines read: 250", ways: 2 }] }, { name: "rooms", title: "Rooms", steps: [{ purpose: "Fill in the request", ways: 1 }] }];
  window.calls = [];
  window.hands = { possible: true, running: null, failed: null, table: { at: 1798600000000, seconds: 96.4, done: true, pace: { pointUs: 500, characterUs: 0 }, long: { points: 10000, lost: 0, whole: true, seconds: 5.2 }, slow: { perSecond: 240 },
    text: { characters: 10000, wrong: 0, perSecond: 4200 }, kinds: { of: 14, wrong: ["wheel sideways"] }, across: { of: 400, lost: 0, whole: true }, dies: { wasDown: true, isDown: false },
    stop: { mouse: { tried: true, noticed: 9, ms: 12, doubtful: 6, down: [] }, esc: { tried: false } }, screens: [{ number: 1, scale: 1.5, hits: { of: 40, within1: 40 }, lost: 0, of: 1000 }, { number: 2, scale: 1, hits: { of: 40, within1: 38 }, lost: 3, of: 1000 }],
    quiet: [{ way: "pen", works: true, movesPointer: false, takesFocus: true }, { way: "touch", works: true, movesPointer: true, takesFocus: false }, { way: "messages", works: true, movesPointer: false }, { way: "element", works: true, movesPointer: false }, { way: "field", works: false }] } };
  addEventListener("message", e => { const m = e.data; if (m?.type !== "pkm.call") return;
    const method = m.args?.method ?? m.name, args = m.args?.params ?? m.args?.args ?? m.args; let value = {};
    if (/hands\\.get/.test(JSON.stringify(m))) value = window.hands;
    if (/ways/.test(JSON.stringify(m))) { calls.push(m); if (/ways.forget/.test(JSON.stringify(m))) { const n = /"name":"(lists|rooms)"/.exec(JSON.stringify(m))?.[1]; jobs = n ? jobs.filter(j => j.name !== n) : []; value = { forgotten: 1 }; } else value = { jobs }; }
    e.source.postMessage({ type: "pkm.reply", id: m.id, ok: true, value, result: value }, "*"); });
  v.onload = () => v.contentWindow.postMessage({ type: "pkm.theme", kind: "light", vars: {}, locale: ${JSON.stringify(lang)} }, "*");
</script>`;

test("the jobs PKM knows are listed by the names of their steps and deleted one by one, after a question", { timeout: 60_000 }, async t => {
  const server = http.createServer((q, r) => {
    const url = new URL(q.url, "http://x");
    if (!url.pathname.startsWith("/ui/")) { r.setHeader("content-type", "text/html"); r.end(SHELL(url.searchParams.get("lang") ?? "en")); return; }
    const file = path.join(ui, url.pathname.slice(4));
    r.setHeader("content-type", { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)] ?? "application/octet-stream");
    r.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  for (const lang of ["en", "zh-hans"]) {
    const page = await browser.newPage({ viewport: { width: 780, height: 1180 } }), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?lang=${lang}`);
    const view = page.frameLocator("#v"), rows = view.locator(".dc-job");
    await rows.nth(1).waitFor();
    assert.deepEqual(await view.locator(".dc-job summary").allInnerTexts(), ["Parcel <b>lists</b>", "Rooms"], "its name is text, never markup");
    const table = (await view.locator("#measured").innerText()).replace(/\s+/g, " ");
    for (const said of lang === "en" ? [/Clicks on screen 1 \(150 %\) 40 of 40 within 1 pixel\./, /3 of 1,000 points were lost/, /10,000 points in one go, none lost, 1,923 a second/, /Not right: wheel sideways/, /Noticed after 9 ms, still after 12 ms\. The last 6 points are doubtful/, /Not tried/, /Every key is let go/, /Works\. Your pointer stays where it is\. The window comes to the front/, /Does not work here/]
      : [/屏幕 1 上的点击（150%） 40 次里有 40 次误差不超过 1 像素/, /10,000 个点一笔画完/, /9 毫秒后发现，12 毫秒后完全停下。最后 6 个点不能算数/, /不正确：滚轮横向/, /所有按键都会松开/]) assert.match(table, said);
    if (process.env.PKM_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.PKM_SCREENSHOTS, `hands-${lang}.png`) });
    await view.locator("summary").first().click();
    assert.match(await rows.first().innerText(), lang === "en" ? /Give it the file: Lines read: 250/ : /Give it the file：Lines read: 250/);
    if (process.env.PKM_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.PKM_SCREENSHOTS, `jobs-${lang}.png`) });
    await rows.first().getByRole("button").click();
    const asked = view.getByRole("dialog").or(view.locator(".pkm-dialog"));
    assert.match(await asked.first().innerText(), lang === "en" ? /model does the first row again/ : /重新由模型来做/);
    assert.equal(await page.evaluate(() => calls.filter(c => /ways.forget/.test(JSON.stringify(c))).length), 0, "nothing before the yes");
    await asked.first().getByRole("button", { name: lang === "en" ? "Delete" : "删除" }).click();
    await rows.nth(1).waitFor({ state: "detached" });
    assert.deepEqual(await view.locator(".dc-job summary").allInnerTexts(), ["Rooms"]);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
