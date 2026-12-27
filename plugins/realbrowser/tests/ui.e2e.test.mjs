// L2 (UI): the My browser view (Tools › Browser › My browser) in the real PKM shell, in Chromium: no page errors while
// clicking through the engine download offer, identities, every part (overview with a running window and an agent
// grant, network and location, cookies, audio, agents) and the dialogs, in English and Simplified Chinese; then the
// marketplace's uninstall dialog, which offers the engine and the identities separately, with sizes.
// PKM_SCREENSHOTS=<dir> saves a screenshot of each state.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, uiShell } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";

let chromium = null;
try { ({ chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright")); } catch { /* no Playwright here */ }
const engine = available() && chromium && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build, Playwright or Linux" };
const shots = process.env.PKM_SCREENSHOTS;

test("Browser view: click through every part without page errors (en, zh-hans)", { skip: !engine.executable && engine.reason, timeout: 180_000 }, async t => {
  const scratch = scratchDir("pkm-rb-ui-");
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const site = await startSite();
  t.after(() => site.close());
  const root = path.join(scratch, "root");
  const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]);
  t.after(() => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const web = await k.web();
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });

  const browser = await chromium.launch({ executablePath: engine.executable });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url().replace(/[?#].*/, "")}`); });
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${web.url}#token=${web.token}`);
  await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`);
  await page.reload();
  const view = page.frameLocator('iframe[data-plugin="pkm.realbrowser"]');
  const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };

  // A fresh install: the engine is offered with its size, nothing more.
  await view.locator("#engineBanner:not([hidden])").waitFor();
  assert.match(await view.locator("#engineDownloadText").textContent(), /Download \(209 MB\)/);
  await shot("en-01-fresh");
  await view.locator("#engineDownload").click();
  await view.locator("#dialog:not([hidden])").waitFor();
  assert.match(await view.locator("#dialogText").textContent(), /storage\.googleapis\.com.*209 MB/);
  await shot("en-02-download-confirm");
  await view.locator("#dialogCancel").click();
  assert.equal((await rb("engine.status")).download, null, "cancel downloads nothing");

  // Identities, as a user would have them: an engine in place, a proxied Tokyo identity with a running window and agent access.
  const engineDir = path.join(root, ".pkm/kernel/data/pkm.realbrowser/engine");
  fs.mkdirSync(engineDir, { recursive: true });
  fs.symlinkSync(path.resolve(engine.executable, "../.."), path.join(engineDir, path.basename(path.resolve(engine.executable, "../.."))));
  const tokyo = await rb("identities.create", { name: "Tokyo shopping", country: "JP" });
  await rb("proxy.set", { id: tokyo.id, url: "socks5://ada@203.0.113.10:1080", password: "secret" });
  await rb("identities.update", { id: tokyo.id, lastCheck: undefined, audio: { sites: [{ origin: "https://meet.example.com", microphone: "allow", camera: "ask" }] } });
  await rb("identities.create", { name: "Berlin work", country: "DE" });
  await rb("identities.create", { name: "Private", burn: true });
  const plain = await rb("identities.create", { name: "Plain" });
  const w = await rb("launch", { identity: plain.id, headless: true, url: site.url("/") });
  await rb("grants.grant", { identityId: plain.id, kinds: ["control", "audio"], minutes: 60, sites: "any" });

  // English.
  await view.locator("#list .pkm-tree-item", { hasText: "Plain" }).click();
  await view.locator("#tabs li").first().waitFor();
  await view.locator("#recheck").click();
  await view.locator("#checks .codicon-eye").waitFor();
  assert.match(await view.locator("#checks li").last().textContent(), /Sites see.*·/);
  await shot("en-03-overview-running");
  const parts = ["location", "data", "audio", "agents"];
  await view.locator("#list .pkm-tree-item", { hasText: "Tokyo shopping" }).click();
  for (const [n, part] of parts.entries()) {
    await view.locator(`#parts [data-value="${part}"]`).click();
    await view.locator(`[data-part="${part}"]:not([hidden])`).waitFor();
    if (part === "location") assert.equal(await view.locator("#timezone").inputValue(), "Asia/Tokyo");
    await shot(`en-0${4 + n}-${part}`);
  }
  await view.locator("#list .pkm-tree-item", { hasText: "Plain" }).click();
  await view.locator("#grants li", { hasText: "Read and drive pages" }).waitFor();
  await shot("en-08-agents-granted");
  await view.locator("#add").click();
  await view.locator("#dialog:not([hidden])").waitFor();
  await shot("en-09-new-identity");
  await view.locator("#dialogCancel").click();

  // The session list: tabs with small screenshots and the window's recent agent actions.
  await k.call("tools.call", { name: "pkm.realbrowser/act", arguments: { window: w.windowId, actions: [{ type: "type", selector: "#name", text: "Ada" }] } });
  await view.locator("#parts [data-value=overview]").click();
  await view.locator("#tabs img.rb-thumb").waitFor({ timeout: 20_000 });
  await view.locator("#windowLog li", { hasText: "act" }).first().waitFor({ timeout: 20_000 });
  await shot("en-10-sessions");
  // Live view: the page drawn inside PKM, used with the mouse and keyboard; navigation from the address field.
  await view.locator("#tabs li button[title='Show live']").first().click();
  await view.locator('[data-part="live"]:not([hidden]) #liveView canvas[data-frames]').waitFor({ timeout: 20_000 });
  await view.locator("#liveUrl").fill(site.url("/live.html"));
  await view.locator("#liveUrl").press("Enter");
  await view.locator("#liveUrl[value$='/live.html'], #liveUrl").first().waitFor();
  const read = async () => JSON.parse((await k.call("tools.call", { name: "pkm.realbrowser/read", arguments: { window: w.windowId, what: "text", selector: "#echo" } })).content[0].text).text;
  for (let i = 0; i < 200 && (await read().catch(() => "")) !== "empty"; i++) await new Promise(r => setTimeout(r, 100));
  const box = await view.locator("#liveView canvas").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await page.keyboard.type("hi there");
  for (let i = 0; i < 200 && (await read()) !== "typed hi there"; i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(await read(), "typed hi there", "clicks and keys in the live view reach the page");
  await shot("en-11-live");
  // Opened inside PKM (no separate window: what a machine without a desktop does), it shows in the live view at once.
  await view.locator("#list .pkm-tree-item", { hasText: "Berlin work" }).click();
  await view.locator("#inView").check();
  await view.locator("#launch").click();
  await view.locator('[data-part="live"]:not([hidden]) #liveView canvas[data-frames]').waitFor({ timeout: 30_000 });
  await shot("en-12-inside-pkm");
  const berlin = (await rb("state")).windows.find(x => x.identity === "Berlin work");
  assert.equal(berlin.headless, true);
  await rb("close", { window: berlin.windowId });
  // Sites agents may open, per identity.
  await rb("sites.add", { identityId: plain.id, site: "example.org" });
  await view.locator("#list .pkm-tree-item", { hasText: "Plain" }).click();
  await view.locator("#parts [data-value=agents]").click();
  await view.locator("#agentSites li", { hasText: "example.org" }).waitFor();
  await shot("en-13-agent-sites");

  // Simplified Chinese (Settings › Language), the same parts.
  await page.locator('#workspace-rail .workspace-button[data-workspace="settings"]').click();
  await page.locator('#workspace-context .tab[data-entry="shell/language"], #workspace-context .tab[data-members~="shell/language"]').click();
  const sub = page.locator('#workspace-subtabs:not([hidden]) [data-entry="shell/language"]');
  if (await sub.count()) await sub.click();
  await page.locator("#language-select").selectOption("zh-hans");
  await page.waitForFunction(() => document.documentElement.lang === "zh-hans");
  await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`);
  await page.reload();
  await view.locator("#list .pkm-tree-item", { hasText: "Plain" }).click();
  await view.locator("#tabs li").first().waitFor();
  assert.equal(await view.locator('[data-i18n="rb.identities"]').textContent(), "身份");
  await shot("zh-01-overview-running");
  await view.locator("#list .pkm-tree-item", { hasText: "Tokyo shopping" }).click();
  for (const [n, part] of parts.entries()) {
    await view.locator(`#parts [data-value="${part}"]`).click();
    await view.locator(`[data-part="${part}"]:not([hidden])`).waitFor();
    await shot(`zh-0${2 + n}-${part}`);
  }
  await view.locator("#addPrivate").click();
  await view.locator("#dialog:not([hidden])").waitFor();
  await shot("zh-06-new-private");
  await view.locator("#dialogCancel").click();

  await rb("close", { window: w.windowId });

  // Uninstall from the Plugin Marketplace: the plugin offers to delete its engine and its identities, separately,
  // with sizes, nothing ticked by default; only what is ticked goes.
  fs.writeFileSync(path.join(engineDir, "extra.bin"), Buffer.alloc(3_000_000));
  await page.locator("#open-applications-button").click();
  const card = page.locator(".plugin", { hasText: "真实浏览器" }); // the localized plugin name (manifest `names`)
  // Since PKM 5.1.39 the card's actions are behind its details.
  if (await card.locator(".plugin-more").isHidden()) await card.locator("button[aria-expanded]").first().click();
  await card.locator("button.danger").click();
  const dialog = page.locator("#shell-uninstall");
  await dialog.waitFor();
  const labels = await dialog.locator("label").allTextContents();
  assert.equal(labels.length, 2, labels.join(" | "));
  assert.match(labels[0], /浏览器内核.*3 MB/);
  assert.match(labels[1], /身份.*4 个/);
  assert.deepEqual(await dialog.locator("input[type=checkbox]").evaluateAll(b => b.map(x => x.checked)), [false, false]);
  await shot("zh-07-uninstall");
  await dialog.locator("input[type=checkbox]").nth(1).check();
  await dialog.locator("button.danger").click();
  await card.waitFor({ state: "detached" });
  const data = path.join(root, ".pkm/kernel/data/pkm.realbrowser");
  assert.ok(!fs.existsSync(path.join(data, "identities")), "identities deleted as chosen");
  assert.ok(fs.existsSync(path.join(engineDir, "extra.bin")), "the engine kept (not chosen)");
  assert.ok(!(await k.call("plugins.list")).plugins.some(p => p.id === "pkm.realbrowser"));
  assert.deepEqual(errors, []);
});
