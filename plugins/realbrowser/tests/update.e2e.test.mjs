// An update of this plugin while the user's browser is open: the same browser goes on, with its tabs, its sign-ins and what the user hides.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";
import { screen, tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const executable = process.env.PKM_FRAME_BROWSER ?? engine.executable;

async function open(t, identity, headless, env = {}, old = false) {
  const scratch = scratchDir("pkm-rb-update-"), site = await startSite();
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  atEnd(t, () => site.close());
  const k = await startKernel(path.join(scratch, "root"), [], env);
  atEnd(t, () => k.stop());
  const install = await firstParty(k, scratch);
  // An older version: this one, with an eye that knows nothing of its choices.
  const before = path.join(scratch, "before");
  if (old) {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "pkm-plugin.json"), "utf8")), put = (f, change) => { const text = change(fs.readFileSync(path.join(pluginDir, f), "utf8")); fs.writeFileSync(path.join(before, f), text); manifest.files[f] = createHash("sha256").update(text).digest("hex"); };
    for (const f of Object.keys(manifest.files)) fs.cpSync(path.join(pluginDir, f), path.join(before, f));
    put("extension/worker.js", t => t.replace(/^globalThis\.pkmCode = .*$/m, "").replace(/chrome\.runtime\.onMessage\.addListener[^]*?\n\}\);/, "")); put("extension/manifest.json", t => t.replace(/"version": "[^"]+"/, '"version": "0.1"').replace(/"default_popup": "menu.html",?/, ""));
    fs.writeFileSync(path.join(before, "pkm-plugin.json"), JSON.stringify({ ...manifest, version: "0.0.1" }));
  }
  await install(old ? before : pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, executable), { id } = await rb("identities.create", { name: "Mine", engine: "system", systemBrowser: tap.path, ...identity });
  const w = await rb("launch", { identity: id, headless, url: site.url("/") });
  return { k, rb, tap, id, w, site, state: async () => (await rb("state")).windows, async update() {
    const next = path.join(scratch, "next"), manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "pkm-plugin.json"), "utf8"));
    for (const f of Object.keys(manifest.files)) fs.cpSync(path.join(pluginDir, f), path.join(next, f));
    fs.writeFileSync(path.join(next, "pkm-plugin.json"), JSON.stringify({ ...manifest, version: "99.0.0" }));
    await k.call("plugins.install", { path: next, bundled: true });
  } };
}

for (const shown of [false, true]) test(`an update keeps an open browser (${shown ? "on the screen" : "inside PKM"})`, { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const display = shown ? await screen(t) : null;
  if (shown && !display) return t.skip("no Xvfb");
  const { k, rb, tap, id, w, site, state, update } = await open(t, {}, !shown, display ? { DISPLAY: display } : {}), eyes = await tap.connect();
  await rb("view.tab", { window: w.windowId, action: "new", url: site.url("/env.html") });
  const tabs = (await state())[0].tabs.map(x => x.targetId);
  await eyes.evaluate(tabs[0], "document.cookie = 'session=1', window.kept = 'as it was'");
  await rb("tab.hide", { window: w.windowId, tab: tabs[1] });
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 5, sites: "any" });
  const tool = async (tab, name = "read") => { const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, arguments: { window: w.windowId, tab } }), b = JSON.parse(r.content[0].text); return r.isError ? b.code : b; };
  assert.equal((await tool(tabs[0])).title, "Home");

  await update();
  const [now] = await until(async () => { const l = await state(); return l.length && l; }, "the window is there again");
  assert.deepEqual([now.windowId ?? now.id, now.tabs.map(x => x.targetId), now.tabs.map(x => !!x.hidden)], [w.windowId, tabs, [false, true]]);
  assert.equal(await eyes.evaluate(tabs[0], "window.kept + document.cookie"), "as it wassession=1", "the same page, still open");
  assert.equal(await tool(tabs[0]), "ACCESS_REQUIRED", "no agent goes on by itself");
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 5, sites: "any" });
  assert.equal((await tool(tabs[0])).title, "Home");
  assert.equal(await tool(tabs[1]), "TAB_HIDDEN");
  assert.equal((await state())[0].label.shown.in, shown ? "frame" : "page");
  await rb("close", { window: w.windowId });
  await until(async () => !(await state()).length, "it closes as always");
});

test("an update opens a browser again that cannot go on: its identity's settings would be gone for a moment", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const display = await screen(t);
  if (!display) return t.skip("no Xvfb");
  const p = await open(t, { emulation: { timezone: "Asia/Tokyo" } }, false, { DISPLAY: display });
  await p.rb("view.tab", { window: p.w.windowId, action: "new", url: p.site.url("/env.html") });
  await p.update();
  const now = await until(async () => { const [x] = await p.state(); return x?.tabs[1]?.url.endsWith("/env.html") && x; }, "it is open again, with its tabs");
  assert.deepEqual([now.tabs.length, new URL(now.tabs[0].url).pathname, (now.windowId ?? now.id) === p.w.windowId], [2, "/", false]);
});

test("a browser that stays open while an older version of this plugin is replaced gets the new eye", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const display = await screen(t);
  if (!display) return t.skip("no Xvfb");
  const p = await open(t, {}, false, { DISPLAY: display }, true), eyes = await p.tap.connect(), code = async () => { const x = (await eyes.targets()).find(x => x.type === "service_worker" && x.url.includes("mjoigfknmhmkhllfkkfloimonokbgdbb")); /* (A worker that is just being replaced never answers.) */ return x && Promise.race([eyes.evaluate(x.targetId, "(async () => [globalThis.pkmCode ?? null, await chrome.action.getPopup({})])()"), new Promise(r => setTimeout(r, 1000))]); };
  assert.deepEqual(await until(code, "the old eye"), [null, ""]);
  await p.update();
  await until(async () => (await p.state())[0], "it goes on");
  const { version } = JSON.parse(fs.readFileSync(path.join(pluginDir, "extension/manifest.json"), "utf8"));
  // (Looked at seldom: a second connection to a worker that is just starting keeps it from starting.)
  await until(async () => { await new Promise(r => setTimeout(r, 3000)); const c = await code(); return c?.[0] === version && c[1].endsWith("/menu.html"); }, "the new eye", 20_000);
  assert.equal((await p.rb("state")).identities[0].eyeOld, false);
});

test("an open window holds nothing up; an agent that works in it does, until it is done", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const p = await open(t, {}, true), running = async () => (await p.k.call("executions.list", { owner: "pkm.realbrowser", state: "running" })).executions.map(e => e.kind).sort();
  assert.deepEqual(await running(), ["realbrowser-window"]);
  await p.rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  const act = p.k.call("tools.call", { name: "pkm.realbrowser/act", arguments: { window: p.w.windowId, actions: [{ type: "wait", ms: 2500 }] } });
  await until(async () => (await running()).includes("realbrowser-work"), "work");
  await act;
  await until(async () => !(await running()).includes("realbrowser-work"), "over");
});
