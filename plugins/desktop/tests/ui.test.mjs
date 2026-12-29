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
const SHELL = lang => `<!doctype html><iframe id="v" src="/ui/index.html" style="width:760px;height:560px;border:0"></iframe><script>
  let jobs = [{ name: "lists", title: "Parcel <b>lists</b>", steps: [{ purpose: "Open the list of the depot", ways: 1 }, { purpose: "Give it the file", holds: "Lines read: 250", ways: 2 }] }, { name: "rooms", title: "Rooms", steps: [{ purpose: "Fill in the request", ways: 1 }] }];
  window.calls = [];
  addEventListener("message", e => { const m = e.data; if (m?.type !== "pkm.call") return;
    const method = m.args?.method ?? m.name, args = m.args?.params ?? m.args?.args ?? m.args; let value = {};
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
    const page = await browser.newPage({ viewport: { width: 780, height: 580 } }), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?lang=${lang}`);
    const view = page.frameLocator("#v"), rows = view.locator(".dc-job");
    await rows.nth(1).waitFor();
    assert.deepEqual(await view.locator(".dc-job summary").allInnerTexts(), ["Parcel <b>lists</b>", "Rooms"], "its name is text, never markup");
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
