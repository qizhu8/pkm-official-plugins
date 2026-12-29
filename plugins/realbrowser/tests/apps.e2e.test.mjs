// The browser of another plugin (pkm.realbrowser.app): one site, allowed once by the user, and what its plugin, agents and
// other plugins cannot do with it. The Teams it opens is a fake with the real addresses, behind the test's proxy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fakeTeams } from "../../teams/tests/support/fake-teams.mjs";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, startMcp } from "./support/kernel.mjs";
import { load } from "./support/load.mjs";
import { startProxy } from "./support/proxy.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };

test("which pages are the app, sign-in, or neither", async () => {
  const { kindOf, SITES } = await load("apps");
  for (const [url, kind] of [["https://teams.cloud.microsoft/v2/", "app"], ["https://teams.microsoft.com/", "app"], ["https://login.microsoftonline.com/common/oauth2", "sign-in"], ["https://device.login.microsoftonline.com/", "sign-in"],
    ["https://login.live.com/x", "sign-in"], ["http://teams.cloud.microsoft/", "other"], ["https://teams.cloud.microsoft.evil.test/", "other"], ["https://evilmicrosoftonline.com/", "other"], ["https://evil.test/#https://teams.cloud.microsoft", "other"],
    ["file:///etc/passwd", "other"], ["about:blank", "loading"], ["", "loading"]]) assert.equal(kindOf(SITES.teams, url), kind, url);
});

test("a browser that needs too much memory stays closed until the user opens it", async () => {
  const { PluginApps } = await load("apps");
  const stored = { apps: { "pkm.x": { site: "teams", browser: "b", allowedAt: 1, wanted: true } }, made: {} }, launched = [];
  const ctx = { store: { get: async () => ({ value: stored }), commit: async () => undefined }, publish: async () => undefined, log: { warn() {} } };
  const window = { id: "w", identity: { id: "b" }, options: { headless: true }, tabs: new Map(), close: async () => { running = null; }, sync: async () => undefined, listTabs: () => [{ url: "https://teams.cloud.microsoft/", active: true }] };
  let running = window;
  const apps = new PluginApps({ ctx: () => ctx, identities: () => [{ id: "b", name: "B" }], running: () => running, launch: async () => { launched.push(1); return running = window; }, memory: async () => null, drive: (_w, _p, _op, fn) => fn(), hides: () => false, revoke() {}, audit() {} });
  await apps.load();
  await apps.stop(window, 3.2e9);
  const s = await apps.state("pkm.x", false);
  assert.deepEqual([s.window, s.stopped.bytes, apps.keeps("b"), launched.length], ["closed", 3.2e9, false, 0]);
  await apps.open("pkm.x");
  assert.deepEqual([(await apps.state("pkm.x", false)).stopped, apps.keeps("b"), launched.length], [undefined, true, 1]);
  // PKM stops: its window goes, and the plugin that sees that gets no new one.
  apps.shutdown();
  await window.close();
  await assert.rejects(apps.open("pkm.x"), /stopping/);
  assert.equal(launched.length, 1);
});

async function setup(t, options) {
  const scratch = scratchDir("pkm-rb-app-"), teams = await fakeTeams(scratch, options), proxy = await startProxy({ hosts: teams.hosts });
  const root = path.join(scratch, "root"), k = await startKernel(root, [], { DISPLAY: undefined, WAYLAND_DISPLAY: undefined });
  atEnd(t, async () => { await k.stop().catch(() => undefined); await proxy.close(); await teams.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const install = await firstParty(k, scratch);
  await install(pluginDir);
  const user = path.join(scratch, "app-user"), manifest = path.join(user, "pkm-plugin.json");
  fs.cpSync(path.join(pluginDir, "tests/fixtures/app-user"), user, { recursive: true });
  const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  m.files = { "index.mjs": createHash("sha256").update(fs.readFileSync(path.join(user, "index.mjs"))).digest("hex") };
  fs.writeFileSync(manifest, JSON.stringify(m));
  await k.call("plugins.install", { path: user, bundled: true });
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 90_000 });
  const as = how => (method, params) => k.call("capabilities.call", { capability: "pkm.app-user", method: how, params: { method, params }, deadlineMs: 90_000 });
  const app = as("app");
  const exe = path.join(scratch, "chrome");
  fs.writeFileSync(exe, `#!/bin/sh\nexec "${engine.executable}" --ignore-certificate-errors "$@"\n`);
  fs.chmodSync(exe, 0o755);
  const own = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: exe });
  await rb("proxy.set", { id: own.id, url: `http://127.0.0.1:${proxy.httpPort}` });
  const other = await rb("identities.create", { name: "Other", engine: "system", systemBrowser: exe });
  const until = async check => { for (const end = Date.now() + 20_000; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`not in time: ${check}`); await new Promise(r => setTimeout(r, 100)); } };
  return { k, teams, rb, app, as, own, other, until, root, scratch };
}

// Each has a kernel, a fake Teams and a browser of its own: they run side by side.
describe("on a real kernel", { concurrency: true }, () => {
test("one site, one yes, reads only on the app's page", { skip: !engine.executable && engine.reason, timeout: 180_000 }, async t => {
  const { k, teams, rb, app, as, own, other, until, root, scratch } = await setup(t, { signIn: "redirect" });

  await assert.rejects(app("ask", { site: "https://evil.test" }), /site is one of teams/);
  await assert.rejects(app("open"), /did not allow/);
  await assert.rejects(app("run", { script: "() => 1" }), /did not allow/);
  await rb("grants.grant", { identityId: own.id, kinds: ["control"], minutes: 30, sites: "any" });
  assert.equal((await app("ask", { site: "teams", browser: own.id })).access, "asked");
  await assert.rejects(app("open"), /did not allow/, "asking is not a yes");
  assert.equal((await app("ask", { site: "teams", browser: own.id })).access, "asked");
  const pending = (await k.call("approvals.list", { state: "pending" })).approvals;
  assert.equal(pending.length, 1, "asked once");
  await k.call("approvals.decide", { id: pending[0].id, decision: "approve" });
  let s = await app("open");
  assert.deepEqual([s.access, s.window, s.browser.name], ["allowed", "hidden", "Work"]);
  await until(async () => (await app("state")).page === "app");

  // Reads: plain data of this page; no token, not much, no way to the rest of the plugin.
  assert.deepEqual((await app("run", { script: "(a, b) => ({ host: location.hostname, sum: a + b })", args: [2, 3] })).result, { host: "teams.cloud.microsoft", sum: 5 });
  await until(async () => (await app("run", { script: "() => document.querySelectorAll('[role=treeitem]').length" })).result === 20);
  await assert.rejects(app("run", { script: "() => localStorage.getItem('msal.token')" }), /looks like a sign-in token/);
  await assert.rejects(app("run", { script: "() => 'ab '.repeat(200000)" }), /too much/);
  await assert.rejects(app("run", { script: "() => { throw new Error('the salary is 72000') }" }), error => /the read failed: Error/.test(error.message) && !/salary/.test(error.message));
  await assert.rejects(as("user")("cookies.export", { id: own.id }), /user|only/i);

  // Nobody looks: the page counts as hidden and draws nothing. While its picture is shown in PKM it is awake.
  const seen = async () => (await app("run", { script: "() => document.visibilityState" })).result;
  assert.equal(await seen(), "hidden");
  const shown = (await rb("state")).windows[0].windowId;
  await rb("view.frame", { window: shown, width: 800, height: 600 });
  await until(async () => await seen() === "visible");
  await rb("view.stop", { window: shown });
  await until(async () => await seen() === "hidden");
  // Teams' own way to say "read", from the page, its worker and its service worker: none leaves the browser.
  await until(async () => (await app("state")).readMarksStopped === 3);
  await app("run", { script: "() => fetch('/api/chatsvc/emea/v1/users/ME/conversations/x/properties?name=consumptionHorizonBookmark', { method: 'PUT', body: '{}' })" });
  assert.equal((await app("state")).readMarksStopped, 4, "its mark for unread too");
  assert.equal(teams.log.some(l => /consumptionhorizon/i.test(l)), false);
  const { memory } = await app("state", { memory: true });
  assert.ok(memory.bytes > 50e6 && !memory.rough && memory.processes.some(p => p.type === "renderer"), JSON.stringify(memory));

  // Reading only: nothing the plugin's code does in the page sends a message, on none of the page's ways.
  const url = "/api/chatsvc/emea/v1/users/ME/conversations/48%3Anotes/messages", post = (by, body) => app("run", { script: "(u, b) => fetch(u, { method: 'POST', body: JSON.stringify(b) }).then(r => r.status)", args: [url + by, body] });
  const message = { content: "<p>hello</p>", messagetype: "RichText/Html", clientmessageid: "1" };
  assert.deepEqual([(await post("", message)).result, (await post("?viasw", message)).result], [403, 403]);
  assert.deepEqual([(await post("", { content: "", messagetype: "Control/Typing" })).result, teams.sent.length], [201, 0], "typing is not told, and Teams does not mind");
  await assert.rejects(app("write.start", { to: "48:notes", text: "hello" }), /did not allow sending/);
  assert.equal((await app("ask.write")).write, "asked");
  const second = (await k.call("approvals.list", { state: "pending" })).approvals;
  assert.deepEqual(second.map(a => a.action), ["realbrowser.app.write"]);
  await k.call("approvals.decide", { id: second[0].id, decision: "approve" });
  await until(async () => (await app("state")).write === "allowed");
  assert.equal((await post("", message)).result, 403, "allowed, but no message is under way");
  // One: to this chat, with this text.
  const { id } = await app("write.start", { to: "48:notes", text: "hello" });
  await assert.rejects(app("write.start", { to: "48:notes", text: "more" }), /on its way/);
  assert.deepEqual([(await post("", { ...message, content: "<p>hello!</p>" })).result, (await post("?viasw", message)).result, (await post("", { ...message, clientmessageid: "2" })).result], [403, 201, 403]);
  const became = await app("write.state", { id, end: true });
  assert.deepEqual([became.passed, became.stopped, became.why, became.status, became.message > 1e12], [1, 2, "another text", 201, true]);
  assert.deepEqual([teams.sent.length, (await post("", message)).result], [1, 403]);
  assert.equal((await app("end.write")).write, "off");
  await assert.rejects(app("write.start", { to: "48:notes", text: "hello" }), /did not allow sending/);

  // Other sites are not even asked for; pages in a new tab go.
  await app("run", { script: "() => { location.href = 'https://evil.test/steal?x=1'; }" });
  await until(async () => (await app("state")).blocked);
  await app("run", { script: "() => { window.open('https://teams.cloud.microsoft/v2/popup'); }" });
  await new Promise(r => setTimeout(r, 1500));
  assert.equal((await rb("state")).windows[0].tabs.length, 1);
  assert.equal(teams.log.some(l => l.includes("evil.test")), false);
  assert.equal((await app("state")).page, "app");

  // Agents: what the user granted before is over, and they do not see it.
  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  const tool = async (name, args) => { const r = await mcp.call("tools/call", { name, arguments: args }); return { error: !!r.isError, text: r.content?.[0]?.text ?? "" }; };
  const tools = (await mcp.call("tools/list", {})).tools.map(x => x.name), named = n => tools.find(x => x.endsWith(n));
  if (named("identities")) {
    assert.doesNotMatch((await tool(named("identities"), {})).text, /"Work"/);
    const r = await tool(named("open_window"), { identity: own.id });
    assert.ok(r.error && /only for the plugin/.test(r.text), r.text);
  }
  assert.deepEqual((await rb("grants.list")).grants, []);

  // Restarted for its memory, the limits are there again.
  await rb("window.restart", { window: (await rb("state")).windows[0].windowId });
  await until(async () => { const x = await app("state"); return x.window === "hidden" && x.page === "app" && !x.blocked; });
  await app("run", { script: "() => { location.href = 'https://evil.test/again'; }" });
  await until(async () => (await app("state")).blocked);
  assert.equal(teams.log.some(l => l.includes("evil.test")), false);

  // No screen here: said in a way the plugin can tell from other failures, and the hidden one goes on.
  await assert.rejects(app("show"), error => error.data?.reason === "NO_DISPLAY");
  assert.deepEqual([(await app("state")).window, (await app("state")).page], ["hidden", "app"]);

  // Ended for a while, and back.
  await app("rest");
  await until(async () => (await app("state")).page === "loading");
  await app("open");
  await until(async () => (await app("state")).page === "app");

  // Deleted by the user: the permission is gone with it.
  await rb("identities.delete", { id: own.id });
  s = await app("state");
  assert.deepEqual([s.access, s.window], ["off", "closed"]);
  assert.deepEqual((await app("browsers")).browsers.map(b => b.name), ["Other"]);
  assert.ok(other.id);
});

// PKM_MEASURE=<seconds>: also prints what each way needs after that time.
test("the hidden page loads no pictures, sound, fonts or reports, on none of its ways; as asked, everything", { skip: !engine.executable && engine.reason, timeout: 400_000 }, async t => {
  const { k, teams, app, own, until } = await setup(t, { heavy: true }), seconds = Number(process.env.PKM_MEASURE) || 0;
  await app("ask", { site: "teams", browser: own.id });
  await k.call("approvals.decide", { id: (await k.call("approvals.list", { state: "pending" })).approvals[0].id, decision: "approve" });
  const extra = () => teams.log.filter(l => /\/pic\/|ring|woff|profilepicture|events\.data/.test(l));
  const ready = () => until(async () => { const s = await app("state"); return s.page === "app" && (await app("run", { script: "() => document.querySelectorAll('[role=treeitem]').length > 0 && !!document.body.dataset.report" }).catch(() => ({}))).result; });
  const measure = async name => {
    if (!seconds) return;
    const a = (await app("state", { memory: true })).cpuSeconds;
    await new Promise(r => setTimeout(r, seconds * 1000));
    const { memory, cpuSeconds, bytes, skipped } = await app("state", { memory: true });
    console.log(`MEASURE ${name}: ${Math.round(memory.bytes / 1e6)} MB private, renderer ${Math.round(memory.processes.filter(p => p.type === "renderer").reduce((n, p) => n + p.bytes, 0) / 1e6)} MB, processor until then ${a.toFixed(1)} s, then ${((cpuSeconds - a) / seconds * 100).toFixed(1)} %, loaded ${(bytes / 1e6).toFixed(1)} MB, left out ${skipped}`);
  };
  await app("open", { measure: true });
  await ready();
  await new Promise(r => setTimeout(r, 2000));
  assert.deepEqual(extra(), [], "the page has its list, and its reports are answered");
  // Loaded again, everything goes through the app's service worker.
  await app("run", { script: "() => { delete document.body.dataset.report; location.reload(); }" });
  await ready();
  await new Promise(r => setTimeout(r, 1500));
  assert.deepEqual(extra(), [], "nor through its service worker");
  assert.ok((await app("state")).skipped > 80);
  await measure("without");
  await app("rest");
  await measure("empty page");
  await app("open", { full: true, measure: true });
  await ready();
  await until(() => extra().filter(l => /pic/.test(l)).length >= 80);
  for (const kind of [/\/pic\/4\.png\?viasw/, /woff/, /profilepicture/, /events\.data/]) assert.ok(extra().some(l => kind.test(l)), String(kind));
  await measure("with everything");
});

test("a picture of a message: exactly the one that was named, from the app's own store, once; the page itself still loads none", { skip: !engine.executable && engine.reason, timeout: 180_000 }, async t => {
  const { k, teams, app, own, until } = await setup(t, {});
  await app("ask", { site: "teams", browser: own.id });
  await assert.rejects(app("picture.start", { ref: "0-weu-d1-one" }), /did not allow/);
  await k.call("approvals.decide", { id: (await k.call("approvals.list", { state: "pending" })).approvals[0].id, decision: "approve" });
  await app("open");
  await until(async () => (await app("state")).page === "app");
  const at = (ref, host = "eu-api.asm.skype.com") => `https://${host}/v1/objects/${ref}/views/imgo`, loaded = () => teams.log.filter(l => /objects/.test(l)).map(l => /objects\/([\w-]+)/.exec(l)[1]);
  for (const p of [{}, { ref: "x/../y" }, { ref: "0-weu-d1-one", url: at("0-weu-d1-two") }, { ref: "0-weu-d1-one", url: at("0-weu-d1-one", "evil.test") }, { ref: "0-weu-d1-one", url: at("0-weu-d1-one", "asm.skype.com.evil.test") }, { ref: "0-weu-d1-one", url: at("0-weu-d1-one", "a@asm.skype.com") }, { ref: "0-weu-d1-one", url: at("0-weu-d1-one").replace("https", "http") }, { ref: "0-weu-d1-one", url: "https://teams.cloud.microsoft/api/me" }]) await assert.rejects(app("picture.start", p), /only the app's own address/, JSON.stringify(p));
  assert.deepEqual(loaded(), []);
  // Another picture that the page asks for meanwhile stays out.
  const { id } = await app("picture.start", { ref: "0-weu-d1-one", url: at("0-weu-d1-one") });
  await app("run", { script: `() => { new Image().src = ${JSON.stringify(at("0-weu-d1-two"))}; return 1; }` });
  await until(async () => (await app("picture.state", { id })).state === "done");
  assert.equal((await app("picture.state", { id })).picture, null, "only when it is taken");
  const { picture } = await app("picture.state", { id, end: true });
  assert.deepEqual([picture.mime, picture.size > 100_000, picture.image.memory], ["image/png", true, true]);
  await assert.rejects(app("picture.state", { id, end: true }), /over/);
  await app("run", { script: `() => { new Image().src = ${JSON.stringify(at("0-weu-d1-one") + "?again")}; return 1; }` });
  // What is no picture is not given, whatever its server calls it.
  const other = await app("picture.start", { ref: "0-weu-d1-webp", url: at("0-weu-d1-webp") });
  await until(async () => (await app("picture.state", { id: other.id })).why === "another kind of picture");
  assert.equal((await app("picture.state", { id: other.id, end: true })).picture, null);
  assert.deepEqual(loaded(), ["0-weu-d1-one", "0-weu-d1-webp"]);
});
});
