// L2 (UI): the My browser page (Tools › Browser › My browser) in the real PKM shell, in Chromium, as its user meets it:
//  - on a computer with a desktop: nothing to set up with Edge or Chrome installed, one button on the empty page, a
//    browser that needs only a name (and gets no emulation), Open → its own window, what the page says about it, agents
//    (take over, hand back, stop), every part, turning a country off, deleting; no page wider than a 340 px pane;
//    From a paired device, where the window is out of sight, it can be shown in PKM;
//  - on a computer without one: the pages show here; the engine is offered where there is no browser at all;
//  - the marketplace's uninstall dialog, which offers the engine and the browsers separately, with sizes.
// PKM_SCREENSHOTS=<dir> saves a screenshot of each state.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, startMcp, uiShell } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";
import { spyBrowser } from "./support/spy.mjs";

let chromium = null;
try { ({ chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright")); } catch { /* no Playwright here */ }
const engine = available() && chromium && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build, Playwright or Linux" };
const shots = process.env.PKM_SCREENSHOTS;
const options = { skip: !engine.executable && engine.reason, timeout: 180_000 };
const until = async (fn, what, ms = 15_000) => {
  for (const end = Date.now() + ms; ;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise(r => setTimeout(r, 100));
  }
};
/** A PKM on a computer with (`edge`) or without a desktop and an installed browser, and its My browser page. */
async function start(t, { edge = false, chrome = false } = {}) {
  const scratch = scratchDir("pkm-rb-ui-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const site = await startSite();
  atEnd(t, () => site.close());
  // Only browsers of the test: this machine's own must not decide what the page offers.
  let spy = null, env = { DISPLAY: undefined };
  if (edge) {
    spy = spyBrowser(scratch, engine.executable, { own: true });
    fs.mkdirSync(path.join(scratch, "bin"));
    fs.symlinkSync(spy.path, path.join(scratch, "bin", "microsoft-edge"));
    if (chrome) fs.symlinkSync(spy.path, path.join(scratch, "bin", "google-chrome"));
    env = { PATH: `${path.join(scratch, "bin")}:${process.env.PATH}`, DISPLAY: ":99" }; // the stand-in never opens it
  }
  const root = path.join(scratch, "root"), k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell], env);
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const web = await k.web();
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const browser = await chromium.launch({ executablePath: engine.executable });
  atEnd(t, () => browser.close());
  const errors = [];
  const visit = async (token, url = web.url, { windows = false } = {}) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage();
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    // As on Windows, where Edge signs in with the Windows account by itself: the one thing of it the page is told.
    if (windows) await page.route(/pkm\.realbrowser.*app\.js/, async route => {
      const answer = await route.fetch(), body = (await answer.text()).replace("layout ??= next.layout;", `$&
        for (const p of [...next.programs, ...next.identities.map(i => i.program)]) p.signsIn = p.id === "edge";`);
      await route.fulfill({ response: answer, body });
    });
    await page.goto(`${url}#token=${token}`);
    const show = async () => { await page.goto(`${url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`); await page.reload(); };
    await show();
    const view = page.frameLocator('iframe[data-plugin="pkm.realbrowser"]');
    const part = async name => { await view.locator(`#parts [data-value="${name}"]`).click(); await view.locator(`[data-part="${name}"]:not([hidden])`).waitFor(); };
    const menu = async (button, label) => { await view.locator(button).click(); await view.locator(".pkm-menu button, .pkm-menu [role^=menuitem]", { hasText: label }).first().click(); };
    const inFrame = async (fn, arg) => (await (await page.locator('iframe[data-plugin="pkm.realbrowser"]').elementHandle()).contentFrame()).evaluate(fn, arg);
    const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
    return { page, view, part, menu, inFrame, shot, show };
  };
  return { scratch, site, root, k, rb, web, spy, errors, visit, ...(await visit(web.token)) };
}
const language = async (page, tag) => {
  await page.locator('#workspace-rail .workspace-button[data-workspace="settings"]').click();
  await page.locator('#workspace-context .tab[data-entry="shell/language"], #workspace-context .tab[data-members~="shell/language"]').first().click();
  const sub = page.locator('#workspace-subtabs:not([hidden]) [data-entry="shell/language"]');
  if (await sub.count()) await sub.click();
  await page.locator("#language-select").selectOption(tag);
  await page.waitForFunction(l => document.documentElement.lang === l, tag);
};

// Each has a PKM, a site and a browser of its own: they run side by side.
describe("the My browser page", { concurrency: true }, () => {
test("a computer with Edge: a browser needs a name and one click, opens as its own window, and the page is its control panel", options, async t => {
  const { site, root, k, rb, spy, errors, visit, page, view, part, menu, inFrame, shot, show } = await start(t, { edge: true });
  // Nothing to set up, nothing about an engine, one thing to do.
  const setup = await k.call("capabilities.call", { capability: "pkm.setup", provider: "pkm.realbrowser", method: "status", params: {} });
  assert.equal(setup.state, "ready", "an installed browser is enough");
  await view.locator("#addFirst").waitFor();
  assert.ok(await view.locator("#engineBanner").isHidden());
  assert.equal(await inFrame(() => [...document.querySelectorAll("#main button")].filter(b => b.checkVisibility()).length), 1, "one button");
  await shot("en-01-empty");
  await view.locator("#addFirst").click();
  assert.equal(await inFrame(() => [...document.querySelectorAll("#dialogBody input")].filter(b => b.checkVisibility()).length), 1, "only a name is asked");
  assert.equal(await view.locator("#dialogBody select").first().inputValue(), "edge", "the program is chosen already");
  await view.locator("#dialogBody input").first().fill("Teams");
  await shot("en-02-new");
  await page.keyboard.press("Enter");
  await view.locator("#open").waitFor();
  const [made] = (await rb("state")).identities;
  assert.deepEqual([made.name, made.emulation, made.proxy, made.burn, made.opensWith], ["Teams", {}, null, false, "Microsoft Edge"], "no country and no emulation unless chosen");
  assert.ok(await view.locator("#pretend").isHidden());
  await shot("en-03-closed");

  // He opens it himself: his alone, and it says so. Agents are let in with one question in one line.
  await view.locator("#open").click();
  await view.locator("#handWindow", { hasText: "Agents cannot use this window." }).waitFor();
  assert.deepEqual([(await rb("state")).windows, await view.locator("#start").isHidden(), await view.locator("#close").isVisible()], [[], true, true]);
  // At a glance, in the list and above its page, by the same names as at the browser; the first time also in words.
  await view.locator("#mode", { hasText: "By hand only (whole browser)" }).waitFor();
  await view.locator("#firstModeText", { hasText: /open by hand only: agents cannot see it\. Change that/ }).waitFor();
  assert.equal(await view.locator("#list .rb-mode").getAttribute("data-mode"), "hand");
  await shot("en-03-by-hand");
  const choices = async () => (await view.locator(".pkm-context button").allInnerTexts()).map(x => x.trim().split("\n")[0]);
  await view.locator("#list .rb-mode").click();
  assert.deepEqual(await choices(), ["Agents can help", "Agents blind for this tab", "By hand only (whole browser)"]);
  await shot("en-03-choices-by-hand"); await page.keyboard.press("Escape");
  await view.locator("#firstModeOk").click(); assert.ok(await view.locator("#firstMode").isHidden());
  await view.locator("#toControl").click();
  await view.locator("#dialogText", { hasText: "closes and opens again with the same pages" }).waitFor();
  await shot("en-03-let-agents-help");
  await view.locator("#dialogOk").click();
  await view.locator("#ownWindow").waitFor();
  await view.locator("#firstModeText", { hasText: "Agents can help in this browser; they ask you first." }).waitFor();
  await view.locator("#mode", { hasText: "Agents can help" }).click();
  await view.locator(".pkm-context button", { hasText: "Agents blind for this tab" }).click();
  await view.locator("#mode", { hasText: "Agents blind for this tab" }).waitFor();
  assert.ok(await view.locator("#firstMode").isHidden(), "he found it");
  await shot("en-03-blind");
  await view.locator("#list .rb-mode").click(); await shot("en-03-choices"); await view.locator(".pkm-context button", { hasText: "Agents can help" }).click();
  await view.locator("#mode", { hasText: "Agents can help" }).waitFor();
  // Pages that did not come back when it opened again: said at once, with their addresses, and opened on his click.
  const note = path.join(root, ".pkm/kernel/data/pkm.realbrowser/identities", made.id, "pages.json"), gone = [site.url("/env.html"), site.url("/live.html"), site.url("/store.html")];
  await until(async () => !fs.existsSync(note), "compared, all are back"); // a slow computer still compares while the page shows the window
  fs.writeFileSync(note, JSON.stringify({ at: Date.now(), to: "control", windows: [{ pages: gone.map(url => ({ url })) }], missing: gone.slice(1) }));
  await view.locator("#lostText", { hasText: "Pages that did not come back: 2." }).waitFor();
  await view.locator("#lostShow").click(); await view.locator("#dialogBody label").nth(1).waitFor(); await shot("en-03-lost");
  await view.locator("#dialogOk").click(); await view.locator("#lost").waitFor({ state: "hidden" });
  const back = async () => (await rb("state")).windows[0].tabs.filter(x => /live|store/.test(x.url));
  assert.equal((await back()).length, 2); assert.ok(!fs.existsSync(note));
  const w = (await rb("state")).windows[0];
  assert.equal(w.headless, false, "its own window");
  for (const x of await back()) await rb("view.tab", { window: w.windowId, action: "close", targetId: x.targetId });
  await rb("view.navigate", { window: w.windowId, url: site.url("/env.html") });
  await rb("view.tab", { window: w.windowId, action: "new", url: site.url("/live.html") });
  await view.locator("#ownTitle", { hasText: "Live" }).waitFor();
  assert.ok(await view.locator("#liveBody").isHidden() && await view.locator("#ownHere").isHidden(), "no picture of it, and none offered");
  await view.locator("#ownTabs summary").click();
  await view.locator("#tabs li", { hasText: "Env" }).locator("button").click();
  await view.locator("#ownTitle", { hasText: "Env" }).waitFor();
  assert.ok(spy.seen().includes("Page.bringToFront") && !spy.seen().some(m => /Screencast|captureScreenshot|Metrics/.test(m)));
  const eye = async (from, to) => { await view.locator("#mode", { hasText: from }).click(); await view.locator(".pkm-context button", { hasText: to }).click(); await view.locator("#mode", { hasText: to }).waitFor(); };
  await eye("Agents can help", "Agents blind for this tab");
  assert.equal((await rb("state")).windows[0].tabs.filter(x => x.hidden).length, 1);
  await shot("en-04-open");
  await eye("Agents blind for this tab", "Agents can help");

  // From a phone or another computer the window on this one's screen is out of sight: only there it can be shown in PKM.
  const { origin } = await k.call("web.start", { address: "127.0.0.1:0", ui: uiShell, persist: false });
  const { code } = await k.call("web.pair", { label: "Desk", access: "full", userAction: true });
  const paired = await (await fetch(`${origin}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json();
  const far = await visit(paired.token, `${origin}/`);
  await far.view.locator("#ownHere").click();
  await far.view.locator("#liveView canvas[data-frames]").waitFor();
  assert.ok(await far.view.locator("#ownFront").isHidden());
  await far.shot("en-04-from-another-device");
  await far.menu("#liveMore", "Stop showing");
  await far.view.locator("#ownHere").waitFor();
  await until(async () => spy.seen().filter(m => /Screencast$/.test(m)).at(-1) === "Page.stopScreencast", "its pictures stop");
  assert.ok(!spy.seen().includes("Emulation.setDeviceMetricsOverride"), "its size is the user's");
  await far.page.close();

  // Agents: what they do in words; take over, hand back, stop.
  await part("agents");
  await view.locator("#agentsNow", { hasText: "may not" }).waitFor();
  await view.locator("#grant").click();
  await view.locator("#agentsNow", { hasText: "until" }).waitFor();
  assert.deepEqual((await rb("state")).grants.map(g => [g.kinds, g.sites]), [[["control"], "ask"]], "the least by default");
  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  const read = async () => { const r = await mcp.call("tools/call", { name: "pkm_realbrowser__read", arguments: { window: w.windowId, what: "text" } }); return JSON.parse(r.content[0].text); };
  assert.match((await read()).text, /languages/);
  await view.locator("#agentText", { hasText: "read text" }).waitFor();
  await shot("en-05-agents");
  await view.locator("#agentTake").click();
  await view.locator("#agentText", { hasText: "You took over" }).waitFor();
  const act = async () => { const r = await mcp.call("tools/call", { name: "pkm_realbrowser__act", arguments: { window: w.windowId, actions: [{ type: "wait", ms: 1 }] } }); return JSON.parse(r.content[0].text).status; };
  assert.equal(await act(), "handoff", "an agent waits while the user has it");
  assert.ok(await view.locator("#agentShow").isVisible());
  await view.locator("#agentResume").click();
  await view.locator("#agentTake").waitFor();
  assert.equal(await act(), "completed");
  await view.locator("#agentStop").click();
  await view.locator("#agentBar").waitFor({ state: "hidden" });
  assert.deepEqual((await rb("state")).grants, []);

  // A country is a choice, says what it is, and goes away with one click.
  await part("privacy");
  // His standing answer to cookie questions: "ask me" until he chooses, kept at once.
  assert.deepEqual([await view.locator("#cookieAnswer").inputValue(), await view.locator("#cookieAnswer option").allInnerTexts()], ["ask", ["Ask me", "Only necessary", "Allow all"]]);
  await view.locator("#cookieAnswer").selectOption("necessary");
  await until(async () => (await rb("state")).identities[0].cookieAnswer === "necessary", "kept");
  await view.locator("#country").selectOption("JP");
  await until(async () => (await view.locator("#timezone").inputValue()) === "Asia/Tokyo", "the country brings its time zone");
  await view.locator("#emulationSave").click();
  await view.locator("#pretendText", { hasText: "Pretends to be in: Japan" }).waitFor();
  assert.equal((await rb("state")).identities[0].emulation.locale, "ja-JP");
  await shot("en-06-privacy");
  await view.locator("#pretendOff").click();
  await view.locator("#pretend").waitFor({ state: "hidden" });
  assert.deepEqual((await rb("state")).identities[0].emulation, {});
  await part("page");
  await part("privacy");
  assert.deepEqual([await view.locator("#country").inputValue(), await view.locator("#timezone").inputValue()], ["", ""]);
  for (const section of ["emulation", "permissions"]) {
    await view.locator(`details[data-section="${section}"] > summary`).click();
    await view.locator(`details[data-section="${section}"] #inBody > *`).nth(1).waitFor();
  }
  // Data, in words, each section loading when chosen.
  await part("data");
  assert.deepEqual(await view.locator("#inspectTabs button").allTextContents(), ["Activity", "History", "Downloads", "Cookies", "Site storage", "Network"]);
  for (const section of ["history", "downloads", "cookies", "storage", "network", "activity"]) {
    await view.locator(`#inspectTabs [data-value="${section}"]`).click();
    await view.locator("#inBody > *").first().waitFor();
  }
  await view.locator("#inBody li", { hasText: "Env" }).first().waitFor();
  await shot("en-07-data");
  await part("more");
  await view.locator("#facts dd", { hasText: /\d+ MB|\d GB/ }).waitFor();
  assert.match((await view.locator("#facts dd").allTextContents()).at(-1), /^Microsoft Edge · \/.*microsoft-edge$/, "the path is here");
  await shot("en-08-more");

  // No icon-only parts, no flag emoji, and nothing wider than a narrow pane.
  assert.deepEqual(await view.locator("#parts button").allTextContents(), ["Page", "Lists", "Privacy", "Data", "Agents", "My steps", "More"]);
  await page.setViewportSize({ width: 392, height: 760 }); // a 340 px pane
  for (const name of ["page", "lists", "privacy", "data", "agents", "steps", "more"]) {
    await part(name);
    await new Promise(r => setTimeout(r, 400));
    const m = await inFrame(() => { const main = document.getElementById("main"); return { pane: innerWidth, over: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth), flags: /[\u{1F1E6}-\u{1F1FF}]/u.test(document.body.innerText + document.body.innerHTML) }; });
    assert.ok(m.pane <= 341 && m.over <= 0 && !m.flags, `${name}: ${JSON.stringify(m)}`);
    await shot(`en-narrow-${name}`);
  }
  await page.setViewportSize({ width: 1280, height: 820 });

  // The rest is in the menu; deleting says what is lost.
  await menu("#menu", "Rename");
  await view.locator("#dialogBody input").fill("Work");
  await view.locator("#dialogOk").click();
  await view.locator("#name", { hasText: "Work" }).waitFor();
  await menu("#menu", "Delete");
  await view.locator("#dialogBody li").nth(1).waitFor();
  const lost = (await view.locator("#dialogBody li").allTextContents()).join(" | ");
  assert.match(lost, /sign-ins, cookies.*history \(\d+ pages\)/);
  await shot("en-09-delete");
  await page.keyboard.press("Escape");
  assert.equal((await rb("state")).identities.length, 1);
  await part("page");
  await view.locator("#close").click();
  await view.locator("#open").waitFor();
  assert.equal((await rb("state")).windows.length, 0);

  // Chinese: the same page, without the word for an identity.
  await language(page, "zh-hans");
  await show();
  await view.locator("#open", { hasText: "打开" }).waitFor();
  assert.deepEqual(await view.locator("#parts button").allTextContents(), ["页面", "列表", "隐私", "数据", "智能体", "我的步骤", "更多"]);
  for (const name of ["privacy", "data", "agents", "steps", "more"]) {
    await part(name);
    await new Promise(r => setTimeout(r, 300));
    assert.doesNotMatch(await inFrame(() => document.body.innerText), /身份/, name);
    await shot(`zh-${name}`);
  }
  assert.deepEqual(errors, []);
});

test("a computer without a desktop: the page is shown here; without any browser the engine is offered", options, async t => {
  const { site, root, k, rb, errors, page, view, shot } = await start(t);
  // No browser at all: what is missing, its size, and nothing until confirmed.
  if (!(await rb("state")).systemBrowsers.length) {
    await view.locator("#engineBanner:not([hidden])").waitFor();
    assert.match(await view.locator("#engineDownloadText").textContent(), /Download \(209 MB\)/);
    await shot("en-20-no-browser");
    await view.locator("#engineDownload").click();
    await view.locator("#dialog:not([hidden])").waitFor();
    assert.match(await view.locator("#dialogText").textContent(), /storage\.googleapis\.com.*209 MB/);
    await view.locator("#dialogCancel").click();
    assert.equal((await rb("engine.status")).download, null, "cancel downloads nothing");
  }
  const engineDir = path.join(root, ".pkm/kernel/data/pkm.realbrowser/engine");
  fs.mkdirSync(engineDir, { recursive: true });
  fs.symlinkSync(path.resolve(engine.executable, "../.."), path.join(engineDir, path.basename(path.resolve(engine.executable, "../.."))));
  const plain = await rb("identities.create", { name: "Plain", engine: "bundled" });
  await view.locator("#startText", { hasText: "no desktop" }).waitFor();
  await view.locator("#open").click();
  await view.locator("#liveView canvas[data-frames]").waitFor({ timeout: 30_000 });
  const w = (await rb("state")).windows[0];
  assert.equal(w.headless, true);
  // The page, used with the mouse and keyboard; navigation from the address field.
  await view.locator("#liveUrl").fill(site.url("/live.html"));
  await view.locator("#liveUrl").press("Enter");
  await rb("grants.grant", { identityId: plain.id, kinds: ["control"], minutes: 60, sites: "any" });
  const read = async () => JSON.parse((await k.call("tools.call", { name: "pkm.realbrowser/read", arguments: { window: w.windowId, what: "text", selector: "#echo" } })).content[0].text).text;
  await until(async () => (await read()) === "empty", "the page");
  const box = await view.locator("#liveView canvas").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await page.keyboard.type("hi there");
  await until(async () => (await read()) === "typed hi there", "clicks and keys in the live view reach the page");
  await view.locator("#label", { hasText: "Agent Controlled" }).waitFor();
  await shot("en-21-live");
  // The eye: this tab is not for agents until the user says so.
  await view.locator("#liveEye").click();
  await view.locator('#liveEye[aria-pressed="true"]').waitFor();
  assert.equal((await rb("state")).windows[0].tabs[0].hidden, true);
  assert.match((await k.call("tools.call", { name: "pkm.realbrowser/read", arguments: { window: w.windowId } })).content[0].text, /TAB_HIDDEN/);
  await shot("en-22-hidden");
  await view.locator("#liveEye").click();
  await view.locator('#liveEye[aria-pressed="false"]').waitFor();
  await view.locator("#close").click();
  await view.locator("#open").waitFor();

  // Uninstall from the Plugin Marketplace: the plugin offers to delete its engine and its browsers, separately,
  // with sizes, nothing ticked by default; only what is ticked goes.
  await language(page, "zh-hans");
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
  assert.match(labels[0], /3 MB/);
  assert.match(labels[1], /1 个/);
  assert.deepEqual(await dialog.locator("input[type=checkbox]").evaluateAll(b => b.map(x => x.checked)), [false, false]);
  await dialog.locator("input[type=checkbox]").nth(1).check();
  await dialog.locator("button.danger").click();
  await card.waitFor({ state: "detached" });
  const data = path.join(root, ".pkm/kernel/data/pkm.realbrowser");
  assert.ok(!fs.existsSync(path.join(data, "identities")), "browsers deleted as chosen");
  assert.ok(fs.existsSync(path.join(engineDir, "extra.bin")), "the engine kept (not chosen)");
  assert.ok(!(await k.call("plugins.list")).plugins.some(p => p.id === "pkm.realbrowser"));
  assert.deepEqual(errors, []);
});

test("which program opens a browser: seen and switched at Open and in the header, sign-ins stay with their program, and what Edge does by itself is said", options, async t => {
  const { scratch, site, root, k, rb, web, spy, errors, visit, page: first } = await start(t, { edge: true, chrome: true });
  await first.close();
  const { page, view, part, inFrame, shot } = await visit(web.token, web.url, { windows: true });
  const menu = () => view.locator(".pkm-menu button, .pkm-menu [role^=menuitem]");
  const text = () => inFrame(() => document.body.innerText);

  // New browser: the program is there, chosen already, with what Edge does; one that is meant to be separate is not Edge.
  await view.locator("#addFirst").click();
  const program = view.locator("#dialogBody select").first();
  assert.deepEqual((await program.locator("option").allTextContents()).map(x => x.replace(/ · .*/, "")), ["Google Chrome", "Microsoft Edge", "Chrome for Testing"]);
  assert.ok(await program.isVisible());
  await program.selectOption("edge");
  await view.locator("#dialogBody", { hasText: "Edge signs in with your Windows account by itself" }).waitFor();
  await shot("en-30-new-edge");
  await view.locator("#dialogBody input").first().fill("Teams");
  await view.locator("#dialogOk").click();
  await view.locator("#startProgram", { hasText: "Microsoft Edge" }).waitFor();
  assert.doesNotMatch(await text(), /\/bin\/|microsoft-edge/, "a name, not a path");
  await view.locator("#list .pkm-tree-item", { hasText: "Microsoft Edge" }).waitFor();
  // Not used yet: switched without a question.
  await view.locator("#startProgram").click();
  await menu().filter({ hasText: "Google Chrome" }).waitFor();
  await shot("en-31-menu");
  assert.equal(await inFrame(() => document.querySelectorAll(".pkm-menu [aria-checked=true], .pkm-menu .codicon-check").length) > 0, true, "the current one is marked");
  await menu().filter({ hasText: "Google Chrome" }).click();
  await view.locator("#startProgram", { hasText: "Google Chrome" }).waitFor();
  await view.locator("#startProgram").click();
  await menu().filter({ hasText: "Microsoft Edge" }).click();
  await view.locator("#startProgram", { hasText: "Microsoft Edge" }).waitFor();

  const { id } = (await rb("state")).identities[0];
  await view.locator("#open").click();
  await view.locator("#handWindow").waitFor();
  await rb("control", { identity: id });
  await view.locator("#headProgram", { hasText: "Microsoft Edge" }).waitFor();
  const w = (await rb("state")).windows[0];
  await rb("view.navigate", { window: w.windowId, url: site.url("/env.html") });
  await rb("cookies.set", { id, cookie: { name: "session", value: "edge", domain: "127.0.0.1", path: "/", expires: Math.floor(Date.now() / 1000) + 3600 } });
  await shot("en-32-open");
  // Before agents get in: what that means, on the page and in the question an agent's request asks.
  await part("agents");
  assert.match(await view.locator("#agentsMean").textContent(), /every site this browser is signed in to, as you\. .*company's sites and data/);
  await shot("en-33-agents");
  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  await mcp.call("tools/call", { name: "pkm_realbrowser__read", arguments: { window: w.windowId, what: "text" } });
  await view.locator("#access", { hasText: /wants to use “Teams” for 30 minutes\..*as you\..*company's sites and data/ }).waitFor();
  await shot("en-34-asked");
  // The shell asks once more, in its own dialog, with the same meaning.
  await view.locator('#access [data-decision="approve"]').click();
  await page.locator("#shell-confirm", { hasText: /every site this browser is signed in to, as you/ }).waitFor();
  await shot("en-34-confirm");
  await page.locator("#shell-confirm button", { hasText: /Cancel|Decide later/ }).click();
  await page.locator("#shell-confirm").waitFor({ state: "detached" });

  // Switching while it is open says what happens to the sign-ins, and opens it again.
  await view.locator("#headProgram").click();
  await menu().filter({ hasText: "Google Chrome" }).click();
  await view.locator("#dialogText", { hasText: "Sign-ins do not come along: Google Chrome starts with none of them. Microsoft Edge keeps its own" }).waitFor();
  await shot("en-35-switch");
  await view.locator("#dialogCancel").click();
  assert.equal((await rb("state")).windows[0].windowId, w.windowId, "nothing without a yes");
  await view.locator("#headProgram").click();
  await menu().filter({ hasText: "Google Chrome" }).click();
  await view.locator("#dialogOk").click();
  await view.locator("#headProgram", { hasText: "Google Chrome" }).waitFor();
  await until(async () => (await rb("state")).windows[0]?.tabs[0].url.endsWith("/env.html"), "open again with its page");
  assert.ok(!(await rb("cookies.list", { id })).cookies.some(c => c.name === "session"));
  await view.locator("#headProgram").click();
  await menu().filter({ hasText: "Microsoft Edge" }).click();
  await view.locator("#dialogText", { hasText: "Microsoft Edge still has its own sign-ins" }).waitFor();
  await view.locator("#dialogOk").click();
  await view.locator("#headProgram", { hasText: "Microsoft Edge" }).waitFor();
  await until(async () => (await rb("cookies.list", { id })).cookies.some(c => c.name === "session"), "Edge's sign-in is back");
  await part("page");
  await page.setViewportSize({ width: 392, height: 760 });
  await new Promise(r => setTimeout(r, 400));
  assert.ok((await view.locator("#close").boundingBox()).height < 40 && (await view.locator("#name").evaluate(n => n.scrollWidth <= n.clientWidth)), "the header has room in a narrow pane");
  await shot("en-36-narrow-open");
  await page.setViewportSize({ width: 1280, height: 820 });
  await view.locator("#close").click();
  await view.locator("#open").waitFor();

  // The account the browser itself is signed in with, as Edge notes it in its profile.
  const local = path.join(root, ".pkm/kernel/data/pkm.realbrowser/identities", id, "profile/Local State"), json = JSON.parse(fs.readFileSync(local, "utf8"));
  json.profile.info_cache.Default.user_name = "ada@contoso.example";
  fs.writeFileSync(local, JSON.stringify(json));
  await part("privacy");
  await view.locator("#account", { hasText: "Microsoft Edge is signed in as ada@contoso.example." }).waitFor();
  await shot("en-36-account");
  await part("agents");
  await view.locator("#agentsMean", { hasText: "as you (ada@contoso.example)" }).waitFor();

  // Separate: not Edge, unless the user picks it.
  await view.locator("#add").click();
  await program.waitFor();
  await view.locator("#dialogBody summary").click();
  for (const [what, on, off] of [["private", () => view.locator("#dialogBody input[type=checkbox]").check(), () => view.locator("#dialogBody input[type=checkbox]").uncheck()],
    ["a country", () => view.locator("#dialogBody select").nth(1).selectOption("JP"), () => view.locator("#dialogBody select").nth(1).selectOption("")]]) {
    await on();
    assert.notEqual(await program.inputValue(), "edge", what);
    await off();
  }
  await view.locator("#dialogCancel").click();
  await page.setViewportSize({ width: 392, height: 760 });
  await part("page");
  await new Promise(r => setTimeout(r, 400));
  assert.ok(await inFrame(() => { const m = document.getElementById("main"); return m.scrollWidth <= m.clientWidth; }));
  await shot("en-37-narrow");
  await page.setViewportSize({ width: 1280, height: 820 });
  void [scratch, k, spy];
  assert.deepEqual(errors, []);
});
});
