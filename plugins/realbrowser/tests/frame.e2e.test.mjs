// The label in the browser's own frame: a real window on a screen without a monitor (Xvfb), PKM's extension in it. What the
// toolbar and the tab strip show is asked from the browser itself, past PKM. PKM_FRAME_BROWSER tries another browser than the
// tests' engine; PKM_SCREENSHOTS saves pictures of the whole window (needs xwd).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";
import { photo, pluginHost, screen, tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const executable = process.env.PKM_FRAME_BROWSER ?? engine.executable, shots = process.env.PKM_SCREENSHOTS;
const options = { skip: !engine.executable && engine.reason, timeout: 90_000 };
const EXTENSION = "mjoigfknmhmkhllfkkfloimonokbgdbb";
process.env.PKM_REALBROWSER_SHOWN_MS = "900";

async function open(t, env = {}) {
  const display = await screen(t);
  if (!display) { t.skip("no Xvfb"); return null; }
  Object.assign(process.env, { DISPLAY: display, ...env });
  t.after(() => { for (const k of Object.keys(env)) delete process.env[k]; });
  const scratch = scratchDir("pkm-rb-frame-");
  const site = await startSite();
  const k = await startKernel(path.join(scratch, "root"));
  // The browser may still write its profile for a moment after PKM ended.
  t.after(async () => { await k.stop(); await site.close(); await until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"); });
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, executable), { id } = await rb("identities.create", { name: "Mine", engine: "system", systemBrowser: tap.path });
  const w = await rb("launch", { identity: id, url: site.url("/"), windowSize: { width: 1200, height: 760 }, extraArgs: ["--window-position=20,10"] }), eyes = await tap.connect();
  const tool = async (name, args = {}) => { const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, arguments: { window: w.windowId, ...args } }), body = JSON.parse(r.content[0].text); return r.isError ? { error: body.code, text: body.error } : body; };
  const state = async () => (await rb("state")).windows[0], tab = (await state()).tabs[0].targetId;
  const worker = async () => (await until(async () => (await eyes.targets()).find(x => x.type === "service_worker" && x.url.includes(EXTENSION)), "the worker runs")).targetId;
  const ask = async expression => { for (let n = 0; ; n++) try { return await eyes.evaluate(await worker(), expression); } catch (error) { if (n > 4 || !/No SW/.test(error.message)) throw error; } };
  /** Every tab in order: [what the eye says, the words around it]. */
  const strip = () => ask(`(async () => Promise.all((await chrome.tabs.query({})).map(async t => [(await chrome.action.getTitle({ tabId: t.id })).split("\\n")[0], t.groupId < 0 ? null : (await chrome.tabGroups.get(t.groupId)).title])))()`);
  /** The user's click on the eye, for the tab in front. */
  const press = async () => ask(`chrome.tabs.query({ active: true }).then(([t]) => pkmChoose(t.id, said.hidden[t.id] ? "help" : "blind"))`);
  const grant = () => rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 5, sites: "any" });
  const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await new Promise(r => setTimeout(r, 600)); photo(display, path.join(shots, `${name}.png`)); } };
  return { scratch, tap, k, rb, site, id, w, eyes, tool, state, tab, ask, strip, press, grant, shot };
}
const shows = (p, want) => until(async () => { const s = await p.strip(); if (JSON.stringify(s) === JSON.stringify(want)) return true; throw new Error(JSON.stringify(s)); }, JSON.stringify(want));
const NONE = ["Agents can help", null], RED = ["Agent Controlled", "Agent Controlled"], DARK = ["Agents blind for this tab", "Agent Blind"];

test("in the browser's frame: the eye and the words follow the agents, the user's tabs keep their places, a click hides", options, async t => {
  const p = await open(t);
  if (!p) return;
  assert.deepEqual((await p.state()).label.shown, { in: "frame" });
  await shows(p, [NONE]);
  assert.equal(await p.eyes.evaluate(p.tab, "document.querySelector('pkm-badge')"), null, "nothing in the page");
  assert.deepEqual(await p.ask("chrome.action.getUserSettings()"), { isOnToolbar: true });
  await p.grant();
  await p.shot("not-attached");
  // Three more tabs of the user's, one pinned, two in a group of theirs.
  for (const url of ["/env.html", "/live.html", "/upload.html"]) await p.rb("view.tab", { window: p.w.windowId, action: "new", url: p.site.url(url) });
  await p.ask(`(async () => { const l = await chrome.tabs.query({}); await chrome.tabs.update(l[0].id, { pinned: true }); const g = await chrome.tabs.group({ tabIds: [l[1].id, l[2].id] }); await chrome.tabGroups.update(g, { title: "Mine" }); })()`);
  const tabs = (await p.state()).tabs.map(x => x.targetId), order = async () => p.ask("chrome.tabs.query({}).then(l => l.map(t => t.id))"), was = await order();
  const RED1 = ["Agent Controlled", null], MINE = ["Agent Controlled", "Mine"];
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: tabs[3] });
  const slow = p.tool("act", { tab: tabs[3], actions: [{ type: "wait", ms: 1500 }] });
  await shows(p, [RED1, MINE, MINE, RED]);
  assert.deepEqual((await p.state()).tabs.map(x => x.agent?.busy ?? null), [null, null, null, true], "PKM's page says the same");
  await p.shot("controlled");
  // A pinned tab, and one in a group of the user's, stay what they are: there the eye alone says it.
  assert.equal((await p.tool("read", { tab: tabs[0] })).title, "Home");
  assert.equal((await p.tool("read", { tab: tabs[1] })).title, "Env");
  assert.equal((await slow).status, "completed");
  await shows(p, [NONE, ["Agents can help", "Mine"], ["Agents can help", "Mine"], NONE]);
  assert.deepEqual(await order(), was);

  // Folding the words away brings them back, and the tab with them.
  const again = p.tool("act", { tab: tabs[3], actions: [{ type: "wait", ms: 2500 }] });
  await shows(p, [RED1, MINE, MINE, RED]);
  await p.ask(`chrome.tabGroups.query({ title: "Agent Controlled" }).then(([g]) => chrome.tabGroups.update(g.id, { collapsed: true }))`);
  await until(() => p.ask(`Promise.all([chrome.tabGroups.query({ collapsed: true }), chrome.tabs.query({ active: true })]).then(([g, [t]]) => !g.length && t.id === ${was[3]})`), "unfolded, the same tab in front");

  // One click on the eye.
  await p.press();
  assert.equal((await again).error, "TAB_HIDDEN");
  await shows(p, [RED1, MINE, MINE, DARK].map(x => x === DARK ? x : ["Agents can help", x[1]]));
  await p.shot("blind");
  assert.equal((await p.tool("snapshot", { tab: tabs[3] })).error, "TAB_HIDDEN");
  await p.rb("view.navigate", { window: p.w.windowId, tab: tabs[3], url: p.site.url("/store.html") });
  await p.grant();
  await shows(p, [NONE, ["Agents can help", "Mine"], ["Agents can help", "Mine"], DARK]);
  // A tab from it starts hidden, one from another tab does not.
  await p.eyes.evaluate(tabs[3], `document.getElementById("pop").click()`);
  await until(async () => (await p.state()).tabs.find(x => !tabs.includes(x.targetId))?.hidden, "hidden from the start");
  const known = (await p.state()).tabs.map(x => x.targetId);
  await p.rb("view.navigate", { window: p.w.windowId, tab: tabs[0], url: p.site.url("/store.html") });
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: tabs[0] });
  await p.eyes.evaluate(tabs[0], `document.getElementById("pop").click()`);
  await until(async () => { const x = (await p.state()).tabs.find(x => !known.includes(x.targetId)); return x && !x.hidden; }, "from another tab: not hidden");
  // For Desktop Control: which windows, without a title.
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: tabs[3] });
  await p.press();
  await until(async () => !(await p.state()).tabs.find(x => x.targetId === tabs[3]).hidden, "shown again");
});

test("PKM is gone: the frame says so by itself; closed and opened again, no word is left", options, async t => {
  const p = await open(t, { PKM_REALBROWSER_VALID_MS: "1500" });
  if (!p) return;
  await p.grant();
  const slow = p.tool("act", { actions: [{ type: "wait", ms: 30_000 }] });
  slow.catch(() => undefined);
  await shows(p, [RED]);
  for (const end = Date.now() + 2500; Date.now() < end; await new Promise(r => setTimeout(r, 60))) assert.deepEqual(await p.strip(), [RED], "a call longer than the label is valid");
  const host = pluginHost(p.k);
  process.kill(host, "SIGSTOP");
  try { await shows(p, [NONE]); } finally { process.kill(host, "SIGCONT"); }
  await shows(p, [RED]);
  await p.eyes.send("Browser.close").catch(() => undefined);
  await until(async () => !(await p.rb("state")).windows.length, "closed");
  await p.rb("launch", { identity: p.id });
  const eyes = await p.tap.connect(), asked = async expression => eyes.evaluate((await eyes.targets()).find(x => x.type === "service_worker" && x.url.includes(EXTENSION)).targetId, expression);
  await until(async () => (await asked("chrome.action.getTitle({})")).startsWith("Agents can help"), "it says so");
  await new Promise(r => setTimeout(r, 1000)); // Edge opens what was grouped again, by itself
  assert.deepEqual(await asked("Promise.all([chrome.tabGroups.query({}), chrome.tabs.query({})]).then(([g, t]) => [g.length, t.length])"), [0, 1]);
});

test("a job of another PKM plugin holds the window while it renews; that plugin learns which windows show a hidden tab", options, async t => {
  const p = await open(t);
  if (!p) return;
  await fixture(p.k, p.scratch, "app-user");
  const control = (method, params) => p.k.call("capabilities.call", { capability: "pkm.app-user", method: "control", params: { method, params }, deadlineMs: 20_000 });
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser.control", method: "hidden", params: {} }), /PKM's own plugins/);
  await control("attach", { window: p.w.windowId, job: "one", ms: 1500 });
  assert.deepEqual(await p.strip(), [RED], "shown when attach answers");
  await new Promise(r => setTimeout(r, 800));
  await control("attach", { window: p.w.windowId, job: "one", ms: 1500 });
  await new Promise(r => setTimeout(r, 1000));
  assert.deepEqual(await p.strip(), [RED], "renewed");
  await shows(p, [NONE]);
  assert.deepEqual((await control("hidden")).windows, []);
  await p.press();
  await shows(p, [DARK]);
  const [w] = (await control("hidden")).windows;
  assert.deepEqual([w.windowId, w.showing, w.minimized, w.bounds.width], [p.w.windowId, true, false, 1200]);
  assert.match(fs.readFileSync(`/proc/${w.pid}/cmdline`, "utf8"), /remote-debugging-pipe/);
  await assert.rejects(control("attach", { window: p.w.windowId, job: "one", ms: 1500 }), /hides this tab/);
});

test("a browser that opens its pages again by itself: what was hidden is not shown to agents", options, async t => {
  const p = await open(t);
  if (!p) return;
  await p.press();
  await shows(p, [DARK]);
  await p.eyes.send("Browser.close").catch(() => undefined);
  await until(async () => !(await p.rb("state")).windows.length, "closed");
  const [profile] = fs.readdirSync(path.join(p.k.root, ".pkm/kernel/data/pkm.realbrowser/identities", p.id)).filter(n => n.startsWith("profile")), file = path.join(p.k.root, ".pkm/kernel/data/pkm.realbrowser/identities", p.id, profile, "Default/Preferences");
  const prefs = JSON.parse(await until(() => fs.readFileSync(file, "utf8"), "its settings"));
  fs.writeFileSync(file, JSON.stringify({ ...prefs, session: { ...prefs.session, restore_on_startup: 1 } }));
  await p.rb("launch", { identity: p.id });
  const back = await until(async () => (await p.state()).tabs.find(x => x.url === p.site.url("/")), "the page is back");
  assert.equal(back.hidden, true, JSON.stringify((await p.state()).tabs));
  await new Promise(r => setTimeout(r, 1500));
  assert.equal((await p.state()).tabs.find(x => x.targetId === back.targetId).hidden, true, "also when the browser has said where its tabs come from");
});

test("a job's tab opens behind the user's, with the words around it; what is hidden is told without asking the browser", options, async t => {
  const p = await open(t);
  if (!p) return;
  await fixture(p.k, p.scratch, "desktop");
  const desktop = (method, params) => p.k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 20_000 }), job = (method, params = {}) => desktop("job", { method, params: { job: "j", ...params } });
  await p.k.call("tools.call", { name: "pkm.desktop/begin", arguments: { job: "j", title: "x", windows: [p.w.windowId], sites: [new URL(p.site.url("/")).host], folders: [] } });
  await job("allow", { by: "user:click" });
  const { tab } = await job("open", { window: p.w.windowId, url: p.site.url("/env.html") });
  await shows(p, [["Agent Controlled", null], RED]);
  assert.deepEqual(await p.ask("chrome.tabs.query({}).then(l => l.map(t => t.active))"), [true, false]);
  assert.equal((await job("see", { tab })).title, "Env");
  assert.equal((await job("places", { tab, refs: [] })).front, false, "another tab is in front there");
  const blind = async () => (await job("blind")).windows;
  const [w] = await blind();
  assert.deepEqual([w.title, w.hidden], ["Home", false]);
  assert.match(fs.readFileSync(`/proc/${w.pid}/cmdline`, "utf8"), /remote-debugging-pipe/);
  // The job's tab is hidden, but not the one in sight.
  await p.rb("tab.hide", { window: p.w.windowId, tab });
  assert.deepEqual((await blind()).map(x => x.hidden), [false]);
  await p.ask("chrome.tabs.query({ index: 1 }).then(([t]) => chrome.tabs.update(t.id, { active: true }))");
  await until(async () => { const [x] = await blind(); return x.hidden && x.title === ""; }, "now it is in sight");
  assert.ok((await desktop("heard", {})).heard.some(h => h[0] === "realbrowser.blind.changed"));
});

test("the eye opens the three states by name: blind for this tab, and by hand only for the whole browser", options, async t => {
  const p = await open(t, {}, { plain: true });
  if (!p) return;
  const popup = async () => {
    await p.ask("chrome.action.openPopup().then(() => 1)");
    const { targetId } = await until(async () => (await p.eyes.targets()).find(x => x.url === `chrome-extension://${EXTENSION}/menu.html`), "the choices");
    await until(() => p.eyes.evaluate(targetId, "document.querySelectorAll('button').length"), "drawn");
    return { rows: () => p.eyes.evaluate(targetId, "[...document.querySelectorAll('button')].map(b => [b.querySelector('span').textContent, b.getAttribute('aria-checked')])"), press: what => p.eyes.evaluate(targetId, `document.querySelector("[data-what=${what}]").click(), 1`), gone: () => until(async () => !(await p.eyes.targets()).some(x => x.targetId === targetId), "closed again") };
  };
  const tabs = (await p.state()).tabs.length, first = await popup();
  { const want = [["Agents can help", "true"], ["Agents blind for this tab", "false"], ["By hand only (whole browser)", "false"]]; await until(async () => JSON.stringify(await first.rows()) === JSON.stringify(want), "the three states, the one that is so marked"); }
  assert.equal((await p.state()).tabs.length, tabs, "it is no tab of his");
  await p.shot("eye-choices");
  await first.press("blind"); await first.gone();
  await shows(p, [DARK]);
  const second = await popup();
  await until(async () => (await second.rows()).map(r => r[1]).join() === "false,true,false", "drawn at once, corrected when the eye answers");
  await second.press("help"); await second.gone();
  await shows(p, [NONE]);
  await (await popup()).press("hand");
  const i = await until(async () => { const s = await p.rb("state"); return !s.windows.length && s.identities.find(x => x.id === p.id).byHand; }, "by hand only", 25_000);
  assert.ok(i.since);
  await p.shot("by-hand");
  await p.rb("close", { identity: p.id });
});

test("the eye's choices never depend on its worker: put to sleep, they are all there and PKM hears them; the eye is woken, not given up", options, async t => {
  const p = await open(t);
  if (!p) return;
  // (PKM may wake it again at once: it is another one then.)
  const asleep = async () => { const { targetId } = (await until(async () => (await p.eyes.targets()).filter(x => x.type === "service_worker" && x.url.includes(EXTENSION)), "the worker"))[0] ?? {}; if (targetId) { await p.eyes.send("Target.closeTarget", { targetId }); for (const end = Date.now() + 2000; Date.now() < end && (await p.eyes.targets()).some(x => x.targetId === targetId);) await new Promise(r => setTimeout(r, 25)); /* it can stay in the list, ended */ } };
  // (The page behind the eye in a tab of its own: without the worker a test cannot open it over the eye.)
  const menu = async () => { const { targetId } = await p.eyes.send("Target.createTarget", { url: `chrome-extension://${EXTENSION}/menu.html`, background: true }); await until(() => p.eyes.evaluate(targetId, "document.querySelectorAll('button:not([hidden])').length === 3 && !!now"), "the three choices"); return { targetId, choose: what => p.eyes.evaluate(targetId, `document.querySelector("[data-what=${what}]").click(), 1`), close: () => p.eyes.send("Target.closeTarget", { targetId }).catch(() => {}) }; };
  const hidden = async () => (await p.state()).tabs.find(x => x.targetId === p.tab).hidden;
  await asleep();
  const one = await menu(); await one.choose("blind"); await until(async () => await hidden(), "heard"); await one.close();
  await asleep();
  const two = await menu(); await two.choose("help"); await until(async () => !await hidden(), "heard again"); await two.close();
  await shows(p, [NONE]);
  assert.deepEqual((await p.state()).label.shown, { in: "frame" }, "the eye is still there");
  // PKM does not answer: it says so, in words, and the choices stay.
  const host = pluginHost(p.k), three = await menu();
  process.kill(host, "SIGSTOP");
  try { await three.choose("blind"); await until(() => p.eyes.evaluate(three.targetId, "/PKM does not answer/.test(document.getElementById('said').textContent) && !document.querySelector('button').disabled"), "said"); } finally { process.kill(host, "SIGCONT"); }
});
