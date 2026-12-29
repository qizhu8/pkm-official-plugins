// A page that is open already is used before a new tab is opened: by jobs of Desktop Control and by agents. The user's own work
// in it is protected, and he gets his address back.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };
const PAGE = `<!doctype html><title>Tasks</title><label>Name <input id="n"></label> <button id="more" onclick="window.open('/help')">Help</button>`;

async function open(t) {
  const scratch = scratchDir("pkm-rb-open-"), server = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(PAGE.replace("Tasks", q.url.startsWith("/tasks") ? "Tasks" : q.url)); });
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const k = await startKernel(path.join(scratch, "root"));
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  await fixture(k, scratch, "desktop");
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path }), site = `127.0.0.1:${server.address().port}`, url = p => `http://${site}${p}`;
  const w = await rb("launch", { identity: id, headless: true, url: url("/tasks?view=1") }), eyes = await tap.connect();
  const job = (id, method, params = {}) => k.call("capabilities.call", { capability: "pkm.desktop", method: "job", params: { method, params: { job: id, ...params } }, deadlineMs: 30_000 });
  const tabs = async () => (await rb("state")).windows[0].tabs, paths = async () => (await tabs()).map(x => x.url.replace(url(""), ""));
  return { k, rb, w, id, eyes, url, job, tabs, paths, begin: async j => { await k.call("tools.call", { name: "pkm.desktop/begin", arguments: { job: j, title: "x", windows: [w.windowId], sites: [site], folders: [] } }); await job(j, "allow", { by: "user:click" }); },
    start: (j, p, more = {}) => job(j, "open", { window: w.windowId, url: url(p), where: "open", else: "tab", ...more }),
    another: async p => { await rb("view.tab", { window: w.windowId, action: "new", url: url(p) }); return until(async () => { const x = (await tabs()).find(x => x.url === url(p)); return x && await eyes.evaluate(x.targetId, "document.readyState === 'complete'") && x.targetId; }, p); },
    type: async (tab, text) => { await eyes.press(tab, await eyes.evaluate(tab, "(r => ({ x: r.x + 9, y: r.y + 9 }))(n.getBoundingClientRect())")); await eyes.send("Input.insertText", { text }, await eyes.session(tab)); } };
}

test("a job goes on in the tab that shows its page; the user's work there is protected and his address comes back", options, async t => {
  const p = await open(t), { job, url } = p, [first] = (await p.tabs()).map(x => x.targetId), same = await p.another("/tasks");
  await p.eyes.evaluate(same, "window.mine = 1");
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: first });
  const found = (await job("a", "pages", { url: url("/tasks") })).pages;
  assert.deepEqual(found.map(f => [f.tab, f.match, f.front, f.free, f.title]), [[same, "same", false, true, "Tasks"], [first, "query", true, true, "Tasks"]], "the same address before the one in front");

  await p.begin("a");
  const a = await p.start("a", "/tasks");
  assert.deepEqual([a.status, a.tab, a.where, a.navigated, a.title, await p.eyes.evaluate(same, "window.mine")], ["ok", same, "open", false, "Tasks", 1], "in place: nothing is loaded");
  assert.equal((await p.tabs()).find(x => x.targetId === same).agent.actor !== undefined, true);
  // Another job at the same time does not get into it. It takes the other one, and gives it back as it was.
  await p.begin("b");
  const b = await p.start("b", "/tasks?row=5");
  assert.deepEqual([b.tab, b.navigated], [first, true]);
  await p.start("b", "/tasks?row=6");
  assert.deepEqual(await p.paths(), ["/tasks?row=6", "/tasks"]);
  // A page it opens beside it goes with it.
  const s = await job("b", "see", { tab: first });
  await job("b", "do", { tab: first, actions: [{ type: "click", ref: s.elements.find(e => e.name === "Help").ref }] });
  await until(async () => (await p.tabs()).length === 3, "the page opened another");
  await p.rb("view.tab", { window: p.w.windowId, action: "activate", targetId: first });
  await job("b", "end");
  await until(async () => (await p.paths()).join() === "/tasks?view=1,/tasks" && await p.eyes.evaluate(first, "document.readyState === 'complete'"), "back where the user was");
  await job("a", "end");

  // Typed and not sent: in both. Nothing is opened, nothing is touched, until he says so.
  await p.type(first, "half");
  await p.type(same, "a sentence");
  await p.begin("c");
  const c = await p.start("c", "/tasks");
  assert.deepEqual([c.status, c.why, c.title, (await p.tabs()).length], ["protected", "unsaved", "Tasks", 2]);
  const own = await p.start("c", "/tasks", { where: "tab" });
  assert.deepEqual([own.status, own.where, (await p.tabs()).length], ["ok", "tab", 3]);
  await job("c", "end");
  assert.deepEqual([await p.eyes.evaluate(first, "n.value"), await p.eyes.evaluate(same, "n.value")], ["half", "a sentence"]);
  // The next one goes on in the tab of the last.
  await p.begin("d");
  const d = await p.start("d", "/tasks");
  assert.deepEqual([d.tab, d.reused, (await p.tabs()).length], [own.tab, true, 3]);
  await job("d", "end");

  // Hidden by the user: neither used nor told about.
  const secret = await p.another("/private");
  await p.rb("tab.hide", { window: p.w.windowId, tab: secret });
  assert.deepEqual((await job("e", "pages", { url: url("/private") })).pages.map(f => [f.title, f.url, f.free, f.why]), [["", "", false, "hidden"]]);
  await p.begin("e");
  assert.deepEqual(await p.start("e", "/private"), { status: "protected", why: "hidden" });
  // No such page: a new tab.
  assert.equal((await p.start("e", "/tasks/new")).where, "tab");
});

test("agents: the page that is open is used, a second one only when asked for, and the user's unsent text stays", options, async t => {
  const p = await open(t), [first] = (await p.tabs()).map(x => x.targetId);
  await p.rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  const tool = async (name, args) => { const r = await p.k.call("tools.call", { name: `pkm.realbrowser/${name}`, actor: "mcp:external/copilot:1a2b", arguments: args }), b = JSON.parse(r.content[0].text); assert.ok(!r.isError, JSON.stringify(b)); return b; }, window = p.w.windowId;
  assert.deepEqual((r => [r.targetId, r.reused])(await tool("tab", { window, action: "new", url: p.url("/tasks?view=1") })), [first, true]);
  assert.equal((await tool("open_window", { identity: p.id, url: p.url("/tasks?view=1") })).tab, first);
  assert.equal((await p.tabs()).length, 1);
  const twice = await tool("tab", { window, action: "new", another: true, url: p.url("/tasks?view=1") });
  assert.notEqual(twice.targetId, first);
  // Another query: in the agent's own tab, never in the user's.
  assert.equal((await tool("tab", { window, action: "new", url: p.url("/tasks?view=2") })).targetId, twice.targetId);
  assert.deepEqual(await p.paths(), ["/tasks?view=1", "/tasks?view=2"]);
  await p.rb("view.tab", { window, action: "activate", targetId: first });
  await p.type(first, "half");
  const r = await tool("navigate", { window, url: p.url("/elsewhere") });
  assert.match(r.note, /unfinished/);
  assert.deepEqual([await p.eyes.evaluate(first, "n.value + location.search"), (await p.tabs()).length], ["half?view=1", 3]);
});
