// L2 (UI): My browser as a browser and an inspector, in the real PKM shell, in Chromium (Playwright) against local
// pages that set cookies, storage and permissions:
//  - the page fills the pane at its size and pixel ratio (narrow and wide), frames never flicker, clicks, keys and IME
//    text reach the page, Escape gives the keys back;
//  - tabs: new (+, Ctrl+T), target=_blank / window.open become tabs, switch (click, Ctrl+1), reorder by drag, close
//    (Ctrl+W), reopen (Ctrl+Shift+T); an agent's tool call on a tab shows on that tab and in the activity timeline;
//  - bookmarks: the star (Ctrl+D), the bar (Ctrl+Shift+B), the manager, HTML import / export, the shared folder,
//    and the read-only agent tool;
//  - the inspector: cookies (masked, reveal, add, edit, delete, filter), storage, history, downloads, network (HAR export
//    with consent), permissions, what websites see, audio devices.
// PKM_SCREENSHOTS=<dir> saves screenshots (en and zh-hans, wide and narrow).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, startMcp, uiShell } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";

let chromium = null;
try { ({ chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright")); } catch { /* no Playwright here */ }
const engine = available() && chromium && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build, Playwright or Linux" };
const shots = process.env.PKM_SCREENSHOTS;
const until = async (fn, what, ms = 20_000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise(r => setTimeout(r, 100));
  }
};

test("My browser: fitted page, tabs, bookmarks, agents' actions and the identity inspector", { skip: !engine.executable && engine.reason, timeout: 300_000 }, async t => {
  const scratch = scratchDir("pkm-rb-insp-");
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const site = await startSite();
  t.after(() => site.close());
  const root = path.join(scratch, "root");
  const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]);
  t.after(() => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const web = await k.web();
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const tool = async (name, args) => {
    const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, arguments: args });
    const out = JSON.parse(r.content[0].text);
    if (r.isError) throw new Error(out.error);
    return out;
  };
  // An agent: an MCP client of the kernel.
  const agent = async (name, args) => {
    const mcp = await startMcp(root);
    try {
      const r = await mcp.call("tools/call", { name: `pkm_realbrowser__${name}`, arguments: args });
      const out = JSON.parse(r.content[0].text);
      if (r.isError) throw new Error(out.error);
      return out;
    } finally { await mcp.stop(); }
  };
  const engineDir = path.join(root, ".pkm/kernel/data/pkm.realbrowser/engine");
  fs.mkdirSync(engineDir, { recursive: true });
  fs.symlinkSync(path.resolve(engine.executable, "../.."), path.join(engineDir, path.basename(path.resolve(engine.executable, "../.."))));
  const us = await rb("identities.create", { name: "US Chrome Test", country: "US" });
  const other = await rb("identities.create", { name: "Berlin work", country: "DE" });
  const w = await rb("launch", { identity: us.id, headless: true, url: site.url("/store.html") });
  // The test reads pages through the agent tools.
  await rb("grants.grant", { identityId: us.id, kinds: ["control", "cookies"], minutes: 30, sites: "any" });

  const browser = await chromium.launch({ executablePath: engine.executable });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${web.url}#token=${web.token}`);
  await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`);
  await page.reload();
  const view = page.frameLocator('iframe[data-plugin="pkm.realbrowser"]');
  const frame = () => ({ evaluate: async (fn, arg) => (await (await page.locator('iframe[data-plugin="pkm.realbrowser"]').elementHandle()).contentFrame()).evaluate(fn, arg) });
  const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const tabs = () => view.locator("#liveTabs .bc-tab");
  // Focus the page without clicking a link (bottom right corner).
  const focusPage = async () => { const b = await view.locator("#liveView canvas").boundingBox(); await page.mouse.click(b.x + b.width - 20, b.y + b.height - 20); };
  const activeUrl = async () => (await rb("state")).windows.find(x => x.windowId === w.windowId).tabs.find(x => x.active)?.url ?? "";

  await view.locator("#list .pkm-tree-item", { hasText: "US Chrome Test" }).click();
  await view.locator('#parts [data-value="live"]').click();
  const canvas = view.locator("#liveView canvas.bc-canvas");
  await until(async () => Number(await canvas.getAttribute("data-frames")) > 0, "a first frame");

  // Size: the page is laid out at the pane's CSS size and pixel ratio (no letterbox), in a wide and a narrow pane.
  // (Playwright's deviceScaleFactor breaks the layout of cross-origin frames such as a view's, so the ratio checked is the view's own.)
  const dpr = await frame().evaluate(() => devicePixelRatio);
  const fitted = async () => {
    let box = null;
    return until(async () => {
      box = await view.locator("#liveView").boundingBox();
      const e = (await rb("inspect.emulation", { id: us.id, seen: true })).seen;
      return e && Math.abs(Number(e.viewport.split("×")[0]) - Math.floor(box.width)) <= 1 && Math.abs(Number(e.viewport.split("×")[1].split(" ")[0]) - Math.floor(box.height)) <= 1 && e.dpr === dpr ? e : null;
    }, "page laid out at the pane's size");
  };
  await fitted();
  const paneShare = async () => { const p = await view.locator("#liveView").boundingBox(); return (p.width * p.height) / (1400 * 900); };
  await shot("en-wide-00-first");
  assert.ok(await paneShare() > 0.25, `the page takes most of the view (${await paneShare()})`);
  // The inspector beside the page can be hidden: the page grows into its place.
  const before = (await view.locator("#liveView").boundingBox()).width;
  await view.locator("#inspectToggle").click();
  await until(async () => (await view.locator("#liveView").boundingBox()).width > before + 200, "page grows without the inspector");
  await fitted();
  await shot("en-wide-01-browse");
  // No flicker: while frames arrive the canvas always shows a page (never blank between frames).
  const blank = await frame().evaluate(async () => {
    const c = document.querySelector("#liveView canvas"), g = c.getContext("2d");
    let blanks = 0;
    for (let i = 0; i < 30; i++) {
      const d = g.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 4), 4, 4).data;
      if (!d.some(x => x > 0)) blanks++;
      await new Promise(r => requestAnimationFrame(r));
    }
    return blanks;
  });
  assert.equal(blank, 0, "no blank frames");

  // Keys, IME text and Escape.
  await view.locator("#liveUrl").fill(site.url("/live.html"));
  await view.locator("#liveUrl").press("Enter");
  await until(async () => (await activeUrl()).endsWith("/live.html"), "navigated from the address field");
  const read = async () => (await tool("read", { window: w.windowId, what: "text", selector: "#echo" })).text;
  await until(async () => (await read()) === "empty", "live page ready");
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 30);
  await page.keyboard.type("hi");
  await until(async () => (await read()) === "typed hi", "typed text reaches the page");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.insertText", { text: "你" });
  await until(async () => (await read()) === "typed hi你", "IME text reaches the page");
  await page.keyboard.press("Escape");
  assert.equal(await frame().evaluate(() => document.activeElement?.tagName), "CANVAS", "Escape gives the keys back to PKM");
  await page.keyboard.type("zz");
  await new Promise(r => setTimeout(r, 500));
  assert.equal(await read(), "typed hi你", "after Escape keys stay in PKM");

  // Tabs.
  await view.locator("#liveUrl").fill(site.url("/store.html"));
  await view.locator("#liveUrl").press("Enter");
  await until(async () => (await tool("read", { window: w.windowId, what: "text", selector: "#state" })).text === "stored", "store page");
  assert.equal(await tabs().count(), 1);
  await until(async () => (await tabs().first().locator("img.bc-tab-icon").count()) === 1, "the page's icon on its tab");
  // target=_blank: a new tab next to its opener, in front.
  const c2 = await canvas.boundingBox();
  await page.mouse.click(c2.x + 50, c2.y + 40);
  await until(async () => (await tabs().count()) === 2, "target=_blank opened a tab");
  await until(async () => /Live/.test(await view.locator('#liveTabs .bc-tab[aria-selected="true"]').textContent()), "the new tab is in front");
  // Ctrl+T in the page opens a tab; Ctrl+1 goes to the first.
  await focusPage();
  await page.keyboard.press("Control+t");
  await until(async () => (await tabs().count()) === 3, "Ctrl+T");
  await view.locator("#liveUrl").fill(site.url("/env.html"));
  await view.locator("#liveUrl").press("Enter");
  await until(async () => (await activeUrl()).endsWith("/env.html"), "the new tab navigated");
  await focusPage();
  await page.keyboard.press("Control+1");
  await until(async () => (await activeUrl()).endsWith("/store.html"), "Ctrl+1");
  // Drag the last tab to the front.
  await tabs().nth(2).dragTo(tabs().nth(0), { targetPosition: { x: 5, y: 10 } });
  await until(async () => /Env/.test(await tabs().nth(0).textContent()), "reordered by drag");
  assert.match((await rb("state")).windows[0].tabs[0].url, /env\.html$/, "the order is the window's");
  // Close (Ctrl+W) and reopen (Ctrl+Shift+T).
  await tabs().nth(0).click();
  await until(async () => (await activeUrl()).endsWith("/env.html"), "clicked tab in front");
  await focusPage();
  await page.keyboard.press("Control+w");
  await until(async () => (await tabs().count()) === 2, "Ctrl+W");
  await focusPage();
  await page.keyboard.press("Control+Shift+t");
  await until(async () => (await tabs().count()) === 3 && /Env/.test(await tabs().nth(0).textContent()), "Ctrl+Shift+T reopened it in its place");

  // An agent drives one tab: the tab shows it, and the identity's activity timeline says who did what.
  const listed = (await agent("tab", { window: w.windowId, action: "list" })).tabs;
  const store = listed.find(x => x.url.endsWith("/store.html"));
  assert.ok(store && Number.isInteger(store.index), "agents see tabs with their place");
  await agent("navigate", { window: w.windowId, tabId: store.targetId, url: site.url("/store.html?agent=1") });
  await until(async () => (await view.locator(`#liveTabs .bc-tab[data-id="${store.targetId}"] .codicon-robot`).count()) === 1, "the agent's tab is marked");
  await shot("en-wide-02-tabs-agent");

  // Bookmarks: Ctrl+D on the page, the bar, the manager, import/export, the shared folder, and the agent tool.
  await tabs().filter({ hasText: "Store" }).first().click();
  await focusPage();
  await page.keyboard.press("Control+d");
  await view.locator("#dialog:not([hidden])").waitFor();
  await view.locator("#dialogBody input").first().fill("My store");
  await view.locator("#dialogOk").click();
  await view.locator("#marks .bc-mark", { hasText: "My store" }).waitFor();
  await until(async () => (await view.locator("#star").getAttribute("aria-pressed")) === "true", "the star is lit on a bookmarked page");
  await rb("bookmarks.add", { id: us.id, parentId: "bar", folder: true, title: "Reading" });
  const shared = await rb("bookmarks.add", { id: us.id, parentId: "shared", title: "Team wiki", url: site.url("/env.html") });
  assert.ok(shared.bookmark.id.startsWith("s:"));
  assert.equal((await rb("bookmarks.get", { id: other.id })).shared.bar[0].title, "Team wiki", "the shared folder is in every identity");
  const htmlFile = path.join(scratch, "import.html");
  fs.writeFileSync(htmlFile, `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3><DL><p><DT><A HREF="${site.url("/live.html")}">Imported live</A></DL><p></DL>`);
  await view.locator("#marksManage").click();
  await view.locator("#dialog:not([hidden]) .pkm-list").waitFor();
  await shot("en-wide-03-bookmark-manager");
  await view.locator("#marksFile").setInputFiles(htmlFile);
  await until(async () => /1 bookmarks/.test(await view.locator("#dialogText").textContent()), "import preview");
  await view.locator("#dialogOk").click();
  await view.locator("#marks .bc-mark", { hasText: "Imported live" }).waitFor();
  await view.locator("#marks .bc-mark", { hasText: "Imported live" }).click();
  await until(async () => (await activeUrl()).endsWith("/live.html"), "a bookmark opens in the tab");
  const marks = await agent("bookmarks", { identity: us.id, query: "store" });
  assert.deepEqual(marks.bookmarks.map(b => b.title), ["My store"]);
  await focusPage();
  await page.keyboard.press("Control+Shift+b");
  await until(async () => await view.locator("#marks").isHidden(), "Ctrl+Shift+B hides the bar");
  await view.locator("#marksToggle").click();
  await view.locator("#marks:not([hidden])").waitFor();
  const exported = await rb("bookmarks.export", { id: us.id });
  assert.match(exported.text, /My store/);

  // The inspector (beside the page).
  await view.locator("#inspectToggle").click();
  const section = async name => { await view.locator(`#inspectTabs [data-value="${name}"]`).click(); await view.locator("#inBody").locator(":scope > *").first().waitFor(); };
  await section("activity");
  await view.locator("#inBody li", { hasText: "opened a page" }).first().waitFor();
  assert.ok(await view.locator("#inBody li .codicon-robot").count() > 0, "agents' actions in the timeline");
  await shot("en-wide-04-activity");
  await section("cookies");
  const row = view.locator("#inBody tr", { hasText: "visitor" });
  await row.waitFor();
  assert.doesNotMatch(await view.locator("#inBody").textContent(), /ada-lovelace/, "cookie values are masked");
  await row.locator('button[title="Show the value"]').click();
  await view.locator("#inBody td", { hasText: "ada-lovelace-1815" }).waitFor();
  await view.locator("#inBody tr", { hasText: "server" }).waitFor();
  await shot("en-wide-05-cookies");
  await rb("cookies.set", { id: us.id, cookie: { name: "added", value: "by-user", domain: "127.0.0.1", path: "/" } });
  await rb("cookies.set", { id: us.id, cookie: { name: "renamed", value: "", domain: "127.0.0.1", path: "/" }, replace: { name: "added", domain: "127.0.0.1", path: "/" }, keepValue: true });
  const after = (await rb("cookies.list", { id: us.id })).cookies;
  assert.ok(after.some(c => c.name === "renamed" && c.valueLength === 7) && !after.some(c => c.name === "added"), "edit keeps the value");
  await rb("cookies.delete", { id: us.id, name: "renamed", domain: "127.0.0.1", path: "/" });
  assert.ok(!(await rb("cookies.list", { id: us.id })).cookies.some(c => c.name === "renamed"));
  await section("storage");
  await view.locator("#inBody .pkm-card", { hasText: "localStorage" }).first().waitFor();
  assert.match(await view.locator("#inBody").textContent(), /shop/, "IndexedDB databases listed");
  await view.locator("#inBody button", { hasText: "View localStorage" }).first().click();
  await view.locator("#inBody td", { hasText: "token" }).waitFor();
  assert.doesNotMatch(await view.locator("#inBody").textContent(), /s3cr3t/, "storage values are masked too");
  await shot("en-wide-06-storage");
  await section("history");
  await view.locator("#inBody tr", { hasText: "/live.html" }).first().waitFor();
  await section("network");
  await view.locator("#inBody tr", { hasText: "/icon.png" }).first().waitFor({ timeout: 20_000 }).catch(() => view.locator("#inBody tr", { hasText: "/store.html" }).first().waitFor());
  await shot("en-wide-07-network");
  await view.locator('#inBody button[title="Export HAR"]').click();
  await view.locator("#dialog:not([hidden])").waitFor();
  const [har] = await Promise.all([page.waitForEvent("download"), view.locator("#dialogOk").click()]);
  const harText = fs.readFileSync(await har.path(), "utf8");
  assert.ok(JSON.parse(harText).log.entries.length > 0);
  assert.doesNotMatch(harText, /visitor=ada/, "cookies are left out of the HAR by default");
  await section("permissions");
  await rb("permissions.set", { id: us.id, origin: new URL(site.url("/")).origin, name: "geolocation", setting: "allow" });
  await view.locator("#inRefresh").click();
  await view.locator("#inBody tr", { hasText: "Location" }).locator("td", { hasText: "allowed" }).waitFor();
  await shot("en-wide-08-permissions");
  await section("emulation");
  await view.locator("#inBody td", { hasText: "Time zone" }).waitFor();
  assert.match(await view.locator("#inBody").textContent(), /America\//, "the US time zone is what sites see");
  await shot("en-wide-09-what-sites-see");
  await section("devices");
  await view.locator("#inBody .pkm-facts").waitFor();
  await section("downloads");
  await view.locator("#inBody").locator(":scope > *").first().waitFor();

  // Full panel: only the tabs and the page; the page is laid out bigger.
  const normal = (await view.locator("#liveView").boundingBox()).height;
  await view.locator("#fullEnter").click();
  await until(async () => (await view.locator("#liveView").boundingBox()).height > normal + 40, "full panel");
  await fitted();
  await shot("en-wide-10-full-panel");
  await view.locator("#fullExit").click();

  // Narrow: the same view in a 560 px pane.
  await page.setViewportSize({ width: 620, height: 900 });
  await until(async () => (await view.locator("#liveView").boundingBox()).width < 600 && (await view.locator("#liveView").boundingBox()).width > 300, "narrow pane");
  await fitted();
  // The inspector floats over the page in a narrow pane.
  await shot("en-narrow-01-inspector-over-page");
  await view.locator("#inspectToggle").click();
  await shot("en-narrow-02-browse");

  // Simplified Chinese, wide and narrow.
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.locator('#workspace-rail .workspace-button[data-workspace="settings"]').click();
  await page.locator('#workspace-context .tab[data-entry="shell/language"], #workspace-context .tab[data-members~="shell/language"]').click();
  const sub = page.locator('#workspace-subtabs:not([hidden]) [data-entry="shell/language"]');
  if (await sub.count()) await sub.click();
  await page.locator("#language-select").selectOption("zh-hans");
  await page.waitForFunction(() => document.documentElement.lang === "zh-hans");
  await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`);
  await page.reload();
  await view.locator("#list .pkm-tree-item", { hasText: "US Chrome Test" }).click();
  await view.locator('#parts [data-value="live"]').click();
  await until(async () => Number(await canvas.getAttribute("data-frames")) > 0, "a frame (zh)");
  assert.equal(await view.locator('[data-i18n="rb.inspect.title"]').textContent(), "检查器");
  await section("cookies");
  await view.locator("#inBody tr", { hasText: "visitor" }).waitFor();
  await shot("zh-wide-01-browse-cookies");
  await section("emulation");
  await view.locator("#inBody td", { hasText: "时区" }).waitFor();
  await shot("zh-wide-02-what-sites-see");
  await view.locator('#parts [data-value="data"]').click();
  await section("activity");
  await shot("zh-wide-03-activity");
  await view.locator('#parts [data-value="live"]').click();
  await page.setViewportSize({ width: 620, height: 900 });
  await until(async () => (await view.locator("#liveView").boundingBox()).width < 600 && (await view.locator("#liveView").boundingBox()).width > 300, "narrow pane (zh)");
  await shot("zh-narrow-01-browse");

  await rb("close", { window: w.windowId });
  assert.deepEqual(errors, []);
});
