// An update of this plugin while the user's browser is open: the same browser goes on, with its tabs, its sign-ins and what the user hides.
import assert from "node:assert/strict";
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

async function open(t, identity, headless, env = {}) {
  const scratch = scratchDir("pkm-rb-update-"), site = await startSite();
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  atEnd(t, () => site.close());
  const k = await startKernel(path.join(scratch, "root"), [], env);
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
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

test("PKM stops while a browser is just starting: none is left behind", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const { k, rb, tap, w } = await open(t, {}, true);
  const other = await rb("identities.create", { name: "Late", engine: "system", systemBrowser: tap.path });
  await rb("close", { window: w.windowId });
  /** Browsers of this test's own folder. */
  const mine = () => fs.readdirSync("/proc").filter(p => /^\d+$/.test(p) && p !== String(process.pid)).filter(p => { try { const c = fs.readFileSync(`/proc/${p}/cmdline`, "utf8"); return c.includes(`--user-data-dir=${k.root}`) || c.includes("--user-data-dir=") && c.includes(path.basename(path.dirname(k.root))); } catch { return false; } });
  await until(() => !mine().length, "the first one is gone");
  const late = rb("launch", { identity: other.id, headless: true }).catch(() => null);
  await until(() => mine().length, "it is starting");
  await k.stop();
  await late;
  await until(() => !mine().length, "nothing is left");
});
