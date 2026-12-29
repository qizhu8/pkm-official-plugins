// What the user allowed one agent for a task (PKM 5.1.44, kernel 0.4.0): Real Browser asks nothing for it, keeps nothing of it, and
// stops when it is paused or over. With an older kernel this file is skipped; the others show that all goes on as before there.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, corePluginDir, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { startSite } from "./support/site.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const COPILOT = "mcp:external/copilot:1a2b", CLAUDE = "mcp:external/claude:9f9f";

test("a permission for a task: covered without a question, for that agent only, and over at once", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const scratch = scratchDir("pkm-rb-allow-"), site = await startSite(), k = await startKernel(path.join(scratch, "root"));
  t.after(async () => { await k.stop(); await site.close(); await until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"); });
  if (!await k.call("allow.list", {}).catch(() => null)) return t.skip("this kernel keeps no permissions");
  const install = await firstParty(k, scratch);
  await install(pluginDir);
  await install(corePluginDir("mcp-tools"));
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path });
  const w = await rb("launch", { identity: id, headless: true }), eyes = await tap.connect(), tab = w.tabs[0].targetId, words = async () => (await eyes.badge(tab))?.words ?? null;
  const call = async (name, args = {}, actor = COPILOT) => { const r = await k.call("tools.call", { name, arguments: args, actor, policy: true }), body = r.content ? JSON.parse(r.content[0].text) : r; return r.isError ? { ...body, error: body.code } : body; };
  const tool = (name, args, actor) => call(`pkm.realbrowser/${name}`, { window: w.windowId, ...args }, actor), host = `127.0.0.1:${site.port}`, folder = path.join(scratch, "out");
  const asked = async () => (await k.call("approvals.list", { state: "pending" })).approvals.filter(a => a.owner === "pkm.realbrowser");

  const refused = await tool("read");
  assert.deepEqual([refused.error, refused.needs.line], ["ACCESS_REQUIRED", { action: "realbrowser.access", resource: "Work", with: { kind: "control" } }], "it says what to ask for");
  await k.call("approvals.decide", { id: refused.needs.approvalId, decision: "deny" });
  const tools = ["read", "navigate", "act", "upload", "tab", "wait"].map(n => ({ action: "tools.invoke", resource: `pkm.realbrowser/${n}` }));
  const task = await call("pkm.mcp-tools/permission_request", { goal: "Upload", lines: [refused.needs.line, { action: "realbrowser.navigate", resource: host }, { action: "realbrowser.upload", resource: host, with: { folder } }, ...tools] });
  await k.call("approvals.decide", { id: task.approval, decision: "approve" });
  const before = (await asked()).length;
  assert.equal((await tool("navigate", { url: site.url("/upload.html") })).status, "completed");
  assert.equal(await words(), "Agent Controlled");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.txt"), "hello");
  assert.deepEqual((await tool("upload", { selector: "#f", files: [{ path: path.join(folder, "a.txt") }] })).uploaded, ["a.txt"]);
  assert.equal((await asked()).length, before, "nobody was asked");
  const state = await rb("state");
  assert.deepEqual([state.grants.map(g => [g.from, g.expiresAt]), state.identities[0].agentSites], [[["permission", null]], []], "nothing is kept here that others could use");
  // Another address, and another agent: asks as always.
  assert.equal((await tool("navigate", { url: "http://localhost:1/" })).status, "approval-required");
  assert.equal((await tool("read", {}, CLAUDE)).error, "ACCESS_REQUIRED");

  // Paused in the middle: the call stops, the window says so; it goes on when the user says so.
  const [held] = (await k.call("allow.list", {})).permissions, change = what => k.call("allow.change", { id: held.id, change: what });
  const slow = tool("act", { actions: [{ type: "wait", ms: 20_000 }] });
  await until(async () => (await rb("state")).windows[0].tabs[0].agent?.busy, "it runs");
  await change("pause");
  assert.equal((await slow).error, "ACCESS_ENDED");
  await until(async () => await words() === null, "no access, no label");
  assert.equal((await tool("read")).error ?? "asks", "ACCESS_REQUIRED");
  await change("resume");
  assert.match((await tool("read")).url, /upload\.html/);
  // Stopped in My browser: also a permission that goes on elsewhere does not count here.
  await rb("grants.revoke", { id: (await rb("state")).grants[0].id });
  assert.equal((await tool("read")).error, "ACCESS_ENDED");
  assert.deepEqual((await rb("state")).grants, []);
  await change("stop");

  // A plain yes to this plugin's own question while the agent has a task: it ends with that task, not after its minutes.
  const other = await rb("launch", { identity: (await rb("identities.create", { name: "Home", engine: "system", systemBrowser: engine.executable })).id, headless: true });
  const look = () => tool("read", { window: other.windowId }), plain = await look();
  assert.equal(plain.error, "ACCESS_REQUIRED", JSON.stringify(plain));
  const next = await call("pkm.mcp-tools/permission_request", { goal: "Look", lines: [{ action: "tools.invoke", resource: "pkm.realbrowser/read" }] });
  await k.call("approvals.decide", { id: next.approval, decision: "approve" });
  await k.call("approvals.decide", { id: plain.needs.approvalId, decision: "approve" });
  await until(async () => (await rb("state")).grants.some(g => !g.from), "the plugin's own grant");
  assert.equal((await look()).url, "about:blank");
  const running = (await k.call("allow.list", {})).permissions.find(x => x.state === "running");
  await k.call("allow.change", { id: running.id, change: "stop" });
  await until(async () => !(await rb("state")).grants.length, "nothing is left of it");
});
