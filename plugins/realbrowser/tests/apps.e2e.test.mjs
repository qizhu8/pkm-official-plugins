// The browser of another plugin (pkm.realbrowser.app): one site, allowed once by the user, and what its plugin, agents and
// other plugins cannot do with it. The Teams it opens is a fake with the real addresses, behind the test's proxy.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeTeams } from "../../teams/tests/support/fake-teams.mjs";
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

test("one site, one yes, reads only on the app's page", { skip: !engine.executable && engine.reason, timeout: 180_000 }, async t => {
  const scratch = scratchDir("pkm-rb-app-"), teams = await fakeTeams(scratch, { signIn: "redirect" }), proxy = await startProxy({ hosts: teams.hosts });
  const display = process.env.DISPLAY;
  delete process.env.DISPLAY; delete process.env.WAYLAND_DISPLAY;
  const root = path.join(scratch, "root"), k = await startKernel(root);
  if (display) process.env.DISPLAY = display;
  t.after(async () => { await k.stop().catch(() => undefined); await proxy.close(); await teams.close(); fs.rmSync(scratch, { recursive: true, force: true }); });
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
  t.after(() => mcp.stop());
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

  // Deleted by the user: the permission is gone with it.
  await rb("identities.delete", { id: own.id });
  s = await app("state");
  assert.deepEqual([s.access, s.window], ["off", "closed"]);
  assert.deepEqual((await app("browsers")).browsers.map(b => b.name), ["Other"]);
  assert.ok(other.id);
});
