// Who drives a window, and what the user hides, in the page (a hidden window has no frame for it: the same as where PKM's
// extension may not run). The label is read past PKM, from the browser itself (support/tap.mjs).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";
import { pluginHost, tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };
const SHOWN_MS = 700;
process.env.PKM_REALBROWSER_SHOWN_MS = String(SHOWN_MS);

async function open(t, { access = true } = {}) {
  const scratch = scratchDir("pkm-rb-label-");
  const site = await startSite();
  const k = await startKernel(path.join(scratch, "root"));
  // The browser may still write its profile for a moment after PKM ended.
  t.after(async () => { await k.stop(); await site.close(); await until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"); });
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Label", engine: "system", systemBrowser: tap.path });
  const w = await rb("launch", { identity: id, headless: true, url: site.url("/") }), eyes = await tap.connect();
  const grant = () => rb("grants.grant", { identityId: id, kinds: ["control", "cookies"], minutes: 5, sites: "any" });
  if (access) await grant();
  const raw = (name, args = {}) => k.call("tools.call", { name: `pkm.realbrowser/${name}`, arguments: { window: w.windowId, ...args } });
  const tool = async (name, args) => { const r = await raw(name, args), body = JSON.parse(r.content[0].text); return r.isError ? { error: body.code, text: body.error } : body; };
  const state = async () => (await rb("state")).windows[0], tab = (await state()).tabs[0].targetId;
  const words = async (id = tab) => (await eyes.badge(id))?.words ?? null;
  return { k, rb, site, id, w, eyes, grant, tool, raw, state, tab, words };
}
const is = (page, text, tab) => until(async () => await page.words(tab) === text, `the label says ${text}`);

test("the label is true: nothing without access, none, controlled while a call runs and shortly after, none", options, async t => {
  const p = await open(t, { access: false });
  assert.equal(await p.words(), null, "without access PKM adds nothing");
  await p.grant();
  await is(p, "No Agent Attached");
  const slow = p.tool("act", { actions: [{ type: "wait", ms: 1200 }, { type: "click", selector: "#go" }] });
  await is(p, "Agent Controlled");
  assert.deepEqual([(await p.state()).label.words, (await p.state()).tabs[0].agent.busy], ["Agent Controlled", true], "PKM's page says the same");
  // Another agent's short call ends first: the window is still driven, for longer than a label lasts after a call.
  await p.tool("read", { what: "text" });
  await new Promise(r => setTimeout(r, SHOWN_MS + 150));
  assert.equal(await p.words(), "Agent Controlled", "the first call still runs");
  assert.equal((await slow).status, "completed");
  assert.equal(await p.words(), "Agent Controlled", "an agent thinks between its calls");
  await is(p, "No Agent Attached");
  // The access ends in the middle: the call stops and the page is left as it was.
  const cut = p.tool("act", { actions: [{ type: "wait", ms: 5000 }, { type: "navigate", url: p.site.url("/env.html") }] });
  await is(p, "Agent Controlled");
  await p.rb("grants.revoke", { identityId: p.id });
  assert.equal((await cut).error, "ACCESS_ENDED");
  assert.equal(await p.words(), null);
  assert.equal(new URL((await p.state()).tabs[0].url).pathname, "/");
});

test("it follows to other pages and new tabs, and comes back when a page takes it away", options, async t => {
  const p = await open(t);
  // Before the first script of the next page.
  assert.equal((await p.tool("navigate", { url: p.site.url("/early.html") })).title, "badge true");
  const { targetId } = await p.tool("tab", { action: "new", url: p.site.url("/early.html") });
  await is(p, "Agent Controlled", targetId);
  assert.equal(await p.eyes.evaluate(targetId, "document.title"), "badge true");
  const seen = await p.eyes.evaluate(targetId, `(() => { const b = document.querySelector("pkm-badge"); return [b.shadowRoot, b.textContent, typeof pkmEye, typeof __pkmBadge]; })()`);
  assert.deepEqual(seen, [null, "", "undefined", "undefined"], "the page finds an empty element, nothing to press or read");
  for (const spoil of [`b.remove()`, `b.style.setProperty("display", "none", "important")`, `b.setAttribute("hidden", ""), b.setAttribute("style", "")`]) {
    await p.eyes.evaluate(targetId, `(() => { const b = document.querySelector("pkm-badge"); ${spoil}; })()`);
    await until(async () => { const b = await p.eyes.badge(targetId); return b?.box.width > 60; }, `back after ${spoil}`);
  }
  // It makes room for something to click, and does not take a click itself but on the eye.
  const at = (await p.eyes.badge(targetId)).box;
  await p.eyes.evaluate(targetId, `document.body.insertAdjacentHTML("beforeend", '<button id="under" style="position:fixed;left:${at.x}px;top:${at.y}px;width:${at.width}px;height:${at.height}px">send</button>')`);
  await until(async () => { const b = (await p.eyes.badge(targetId)).box; return b.x >= at.x + at.width - 1 || b.x + b.width <= at.x + 1 || b.y + b.height <= at.y; }, "it steps aside");
});

test("without its label nothing is done", options, async t => {
  const p = await open(t);
  await p.eyes.evaluate(p.tab, `document.documentElement.style.opacity = "0.1"`);
  const r = await p.tool("act", { actions: [{ type: "click", selector: "#go" }] });
  assert.equal(r.error, "LABEL_NOT_SHOWN", JSON.stringify(r));
  assert.equal(await p.eyes.evaluate(p.tab, `document.getElementById("out").textContent`), "idle", "the click did not happen");
  await p.eyes.evaluate(p.tab, `document.documentElement.style.opacity = ""`);
  assert.equal((await p.tool("act", { actions: [{ type: "click", selector: "#go" }] })).status, "completed");
});

test("what is shown is renewed while it is so, and runs out by itself when PKM is gone", options, async t => {
  process.env.PKM_REALBROWSER_VALID_MS = "1200";
  t.after(() => { delete process.env.PKM_REALBROWSER_VALID_MS; });
  const p = await open(t), host = pluginHost(p.k);
  const slow = p.tool("act", { actions: [{ type: "wait", ms: 30_000 }] });
  slow.catch(() => undefined);
  await is(p, "Agent Controlled");
  for (const end = Date.now() + 3000; Date.now() < end; await new Promise(r => setTimeout(r, 40))) assert.equal(await p.words(), "Agent Controlled", "a call longer than the label is valid");
  process.kill(host, "SIGSTOP");
  t.after(() => { try { process.kill(host, "SIGCONT"); } catch { /* gone */ } });
  await is(p, "No Agent Attached");
  process.kill(host, "SIGCONT");
});

test("the user hides a tab with one click: a read under way gives nothing, and no agent gets it back", options, async t => {
  const p = await open(t);
  const { targetId: other } = await p.tool("tab", { action: "new", url: p.site.url("/env.html") });
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: p.tab });
  await p.tool("read", { tab: p.tab });
  const eye = async () => (await p.eyes.badge(p.tab)).eye;
  const slow = p.tool("wait", { tab: p.tab, text: "never there", timeoutMs: 20_000 }), start = Date.now();
  await until(async () => (await p.state()).tabs[0].agent?.busy, "the call runs");
  await p.eyes.press(p.tab, await eye());
  assert.equal((await slow).error, "TAB_HIDDEN");
  assert.ok(Date.now() - start < 5000, "at once");
  await is(p, "Agent Blind");

  const listed = (await p.tool("windows")).windows[0].tabs[0];
  assert.deepEqual([listed.title, listed.hidden, listed.url, listed.favicon], ["hidden by the user", true, undefined, undefined]);
  assert.ok(!JSON.stringify([await p.tool("windows"), await p.tool("tab", { action: "list" })]).includes("Home"));
  const there = await eye();
  for (const [name, args] of [["snapshot"], ["read"], ["act", { actions: [{ type: "click", ...there }] }], ["act", { actions: [{ type: "keypress", keys: ["Tab"] }, { type: "keypress", keys: ["Enter"] }] }], ["wait", { text: "x" }], ["navigate", { action: "reload" }], ["tab", { action: "close" }], ["upload", { selector: "#name", files: [{ name: "a", base64: "" }] }]])
    assert.equal((await p.tool(name, { tabId: p.tab, ...args })).error, "TAB_HIDDEN", name);
  assert.equal((await p.tool("close_window")).error, "TAB_HIDDEN");
  // Neither can the page.
  await p.eyes.evaluate(p.tab, `(() => { const b = document.querySelector("pkm-badge"); for (const t of ["pointerdown", "pointerup", "click"]) b.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: ${there.x}, clientY: ${there.y}, button: 0 })); b.click(); })()`);
  assert.equal((await p.state()).tabs[0].hidden, true);

  // It stays so: another page, a new permission, and a tab opened from it. The other tab goes on.
  await p.rb("view.navigate", { window: p.w.windowId, tab: p.tab, url: p.site.url("/store.html") });
  await p.grant();
  await is(p, "Agent Blind");
  await p.eyes.evaluate(p.tab, `document.getElementById("open").click()`);
  const born = await until(async () => (await p.state()).tabs.find(x => ![p.tab, other].includes(x.targetId)), "the new tab");
  assert.equal(born.hidden, true);
  assert.equal((await p.tool("read", { tab: born.targetId })).error, "TAB_HIDDEN");
  assert.match((await p.tool("read", { tab: other })).text, /languages/);
  assert.deepEqual((await p.tool("cookies_get")).cookies, [], "its site's cookies would tell what it is");

  // The user shows it again.
  await p.eyes.press(p.tab, await eye());
  await until(async () => !(await p.state()).tabs.find(x => x.targetId === p.tab).hidden, "shown again");
  assert.match((await p.tool("read", { tab: p.tab })).text, /Store/);
  // An agent's click never lands on the eye.
  const r = await p.tool("act", { tab: p.tab, actions: [{ type: "click", ...(await eye()) }] });
  assert.match(JSON.stringify(r), /LABEL_THERE|own label/);
  assert.equal((await p.state()).tabs.find(x => x.targetId === p.tab).hidden, false);
});
