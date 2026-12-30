// Lists of pages as the user meets them (My browser › Lists): pasted or from a table, seen at a glance, one page that waits for him opened and left out, saved as
// a table. PKM_SCREENSHOTS=<dir> saves pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, uiShell } from "./support/kernel.mjs";
import { listSite } from "./support/listsite.mjs";
import { until } from "./support/tap.mjs";

let chromium = null;
try { ({ chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright")); } catch { /* no Playwright here */ }
const engine = available() && chromium && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build, Playwright or Linux" };
const shots = process.env.PKM_SCREENSHOTS;

test("a list from a table: started with one click, seen at a glance, what waits is opened or left out, saved as a table", { skip: !engine.executable && engine.reason, timeout: 120_000 }, async t => {
  const scratch = scratchDir("pkm-rb-listsui-"), site = await listSite(t), { url } = site;
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "ended"));
  const k = await startKernel(path.join(scratch, "root"), ["--http", "127.0.0.1:0", "--ui", uiShell], { DISPLAY: undefined, PKM_REALBROWSER_LIST_GAP_MS: "150", PKM_REALBROWSER_LIST_CHECK_MS: "2500" });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 40_000 }), web = await k.web();
  const { id } = await rb("identities.create", { name: "Reads", engine: "system", systemBrowser: engine.executable });
  await rb("identities.update", { id, cookieAnswer: "necessary" });
  const browser = await chromium.launch({ executablePath: engine.executable });
  atEnd(t, () => browser.close());
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })).newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`${web.url}#token=${web.token}`);
  const show = async () => { await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`); await page.reload(); };
  const view = page.frameLocator('iframe[data-plugin="pkm.realbrowser"]'), shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  await show();
  await view.locator('#parts [data-value="lists"]').click();
  await view.locator("#listHint").waitFor();
  assert.ok(await view.locator("#listBox").isHidden());

  await view.locator("#listNew").click();
  assert.ok(await view.locator("#dialogOk").isDisabled(), "nothing to read yet");
  await view.locator("#dialogBody textarea").fill("nothing here");
  await view.locator("#dialogBody", { hasText: "There is no web address in it." }).waitFor();
  const urls = [...Array.from({ length: 6 }, (_, n) => url(`shop${n + 1}`, n)), url("cookie"), url("check", 1), url("check", 2), url("check", 3), url("form"), url("itself"), url("no"), url("robots", "not/x"), url("login"), url("gone")];
  fs.writeFileSync(path.join(scratch, "Offers.csv"), `Shop;Address\r\n${urls.map((u, n) => `"Shop; ${n}";${u}`).join("\r\n")}\r\nagain;${urls[0]}\r\n`);
  await view.locator("#listFile").setInputFiles(path.join(scratch, "Offers.csv"));
  await view.locator("#dialogBody", { hasText: "Pages: 16, sites: 14. In it twice: 1." }).waitFor();
  await shot("lists-1-new");
  await view.locator("#dialogOk").click();
  await view.locator("#listNow", { hasText: /of 16 pages, about 1 min more/ }).waitFor();
  await shot("lists-2-running");
  await view.locator("#listNow", { hasText: "Done: 9 of 16 pages read" }).waitFor({ timeout: 60_000 });
  assert.deepEqual((await view.locator("#listStates button").allInnerTexts()), ["All 16", "Read 9", "Waits for you 4", "Refused 2", "Did not work 1"]);
  await view.locator("#listYoursText", { hasText: "Pages that need you: 4 (sites: 2)." }).waitFor();
  assert.match(await view.locator("#listGuards").innerText(), /answered as you chose: 1\. Pages by who protects them: Cloudflare 4, Akamai 1, reCAPTCHA 1\./);
  await shot("lists-3-done");

  const [file] = await Promise.all([page.waitForEvent("download"), view.locator("#listSave").click()]), table = fs.readFileSync(await file.path(), "utf8");
  assert.equal(file.suggestedFilename(), "Offers.csv");
  assert.equal(table.split("\r\n").length, 18);
  assert.ok(table.startsWith('\ufeff"Address","Result","Why","Protected by","Cookies","Title","When"\r\n'));
  assert.ok(table.includes(`"${url("check", 2)}","Waits for you","not opened: waits for the same site","Cloudflare"`), table);

  // Only what waits; one row each for him to act on.
  await view.locator("#listStates button", { hasText: "Waits for you" }).click();
  await until(async () => await view.locator("#listRows tbody tr").count() === 4, "only those");
  assert.equal(await view.locator('#listRows button[title="Open it and do it yourself"]').count(), 2);
  await view.locator("#listRows tr", { hasText: "login" }).locator('button[title="Leave it out"]').click();
  await view.locator("#listYoursText", { hasText: "Pages that need you: 3 (sites: 1)." }).waitFor();
  await view.locator('#listRows button[title="Open it and do it yourself"]').click();
  const tab = await until(async () => (await rb("state")).windows[0].tabs.find(x => /check\.localhost/.test(x.url)), "it is open");
  await view.locator("#listSkipAll").click();
  await view.locator("#listYours").waitFor({ state: "hidden" });
  await view.locator("#listStates button", { hasText: "All" }).click();
  await view.locator('#listRows button[title="Show what was read"]').first().click();
  await until(async () => /What shop1 offers|What shop offers/.test(await view.locator("#dialogBody textarea").inputValue()), "its text");
  await view.locator("#dialogOk").click();
  await page.setViewportSize({ width: 400, height: 800 });
  assert.ok(await view.locator("body").evaluate(b => b.scrollWidth <= b.clientWidth + 1 && document.getElementById("listBox").scrollWidth <= document.getElementById("listBox").parentElement.clientWidth + 1), "no wider than a narrow pane");
  await shot("lists-4-narrow");
  await page.setViewportSize({ width: 1280, height: 820 });

  await view.locator("#listDelete").click();
  await view.locator("#dialogOk").click();
  await view.locator("#listHint").waitFor();
  assert.deepEqual(errors, []);
});
