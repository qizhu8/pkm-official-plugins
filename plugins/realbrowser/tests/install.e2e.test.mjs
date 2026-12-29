// L2: installing pkm.realbrowser is the user's choice and asks nothing by itself. After install: no engine download,
// no prompt, no approval, no event; launching says the engine is missing (with its size) and the download refuses
// to start without that size confirmed. Agents see the tools over MCP but get nothing without a grant. Uninstall
// offers to delete the engine and the identities separately, with sizes (pkm.cleanup), and keeps them otherwise.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, startMcp } from "./support/kernel.mjs";

const json = r => JSON.parse(r.content[0].text);

test("installed on request only; no download or prompt until the user confirms; agents need a grant; uninstall cleanup", { skip: !available() && "no kernel build", timeout: 120_000 }, async t => {
  const scratch = scratchDir("pkm-rb-install-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const root = path.join(scratch, "root");
  const k = await startKernel(root);
  atEnd(t, () => k.stop());
  assert.ok(!(await k.call("plugins.list")).plugins.some(p => p.id === "pkm.realbrowser"), "a fresh PKM does not have it");

  const install = await firstParty(k, scratch);
  const record = await install(pluginDir);
  assert.equal(record.id, "pkm.realbrowser");
  const listed = (await k.call("plugins.list")).plugins.find(p => p.id === "pkm.realbrowser");
  assert.deepEqual(listed.grantedPrivileges.sort(), ["approvals", "process", "unconfined"], "first party: the privileges its manifest declares (an install from the official source lists them for consent)");
  assert.equal(listed.sandbox, "off", "the user's browser runs unconfined (privilege unconfined)");

  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const state = await rb("state");
  assert.equal(state.engine.installed, false);
  assert.ok(state.engine.downloadBytes > 150_000_000 && state.engine.downloadBytes < 250_000_000, String(state.engine.downloadBytes));
  assert.equal(state.engine.download, null, "no download started by itself");
  const dataDir = path.join(root, ".pkm/kernel/data/pkm.realbrowser");
  const engineDir = path.join(dataDir, "engine");
  assert.ok(!fs.existsSync(engineDir), "nothing downloaded at install");
  assert.deepEqual((await k.call("approvals.list", {})).approvals ?? [], [], "nothing asks the user unasked");
  const events = await k.call("events.read", { topic: "realbrowser.*" }).catch(() => ({ events: [] }));
  assert.deepEqual(events.events ?? [], []);

  const id = (await rb("identities.create", { name: "Berlin", country: "DE" })).id;
  await assert.rejects(rb("launch", { identity: id, headless: true }), /engine is not installed; download it first \(\d{9} bytes\)/);
  await assert.rejects(rb("engine.download", { confirmBytes: 1 }), /confirm that size/);
  assert.ok(!fs.existsSync(engineDir) || fs.readdirSync(engineDir).length === 0, "an unconfirmed download writes nothing");

  // Agents: the tools are there (MCP gateway), but without the user's grant they get nothing.
  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  const names = (await mcp.call("tools/list")).tools.map(x => x.name).filter(n => n.startsWith("pkm_realbrowser__"));
  for (const tool of ["identities", "windows", "open_window", "close_window", "tab", "navigate", "snapshot", "act", "wait", "read", "upload", "downloads",
    "cookies_get", "cookies_set", "audio_capture", "audio_inject"]) assert.ok(names.includes(`pkm_realbrowser__${tool}`), `missing MCP tool ${tool}`);
  const open = await mcp.call("tools/call", { name: "pkm_realbrowser__open_window", arguments: { identity: id } });
  assert.equal(open.isError, true);
  assert.equal(json(open).code, "ACCESS_REQUIRED");
  assert.equal(json(await mcp.call("tools/call", { name: "pkm_realbrowser__identities", arguments: {} })).identities[0].country, "DE");
  // The user's side is not reachable for agents (it is no tool; plugins calling it are refused as non-users).
  assert.ok(!names.some(n => /grant|engine|cleanup/.test(n)));

  // Plugins › Set up (pkm.setup): needs setup until an engine is chosen; the choices say what they cost; the download
  // never starts without its size confirmed.
  const setup = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.setup", provider: "pkm.realbrowser", method, params });
  const s = await setup("status");
  const [engineStep, identityStep] = s.steps, found = state.systemBrowsers.length > 0;
  assert.deepEqual([s.state, engineStep.state], found ? ["ready", "done"] : ["needs-setup", "todo"], "an installed browser needs no setup");
  const download = engineStep.choices.find(c => c.id === "download");
  assert.equal(download.downloadBytes, state.engine.downloadBytes, "the exact size for this platform");
  const system = engineStep.choices.filter(c => c.id.startsWith("system"));
  assert.ok(system.length, JSON.stringify(engineStep.choices));
  assert.deepEqual([identityStep.state, identityStep.detail], ["done", { en: "1 browser", "zh-hans": "1 个浏览器" }]);
  await assert.rejects(setup("run", { step: "engine", choice: "download" }), /confirm that size/);
  await assert.rejects(setup("run", { step: "engine", choice: "download", confirmBytes: 1 }), /confirm that size/);
  if (system[0].unavailable) await assert.rejects(setup("run", { step: "engine", choice: "system" }), /choose one of: download/);
  else {
    await setup("run", { step: "engine", choice: system[0].id });
    assert.equal((await setup("status")).state, "ready", "a browser on this computer: ready, nothing downloaded");
  }
  assert.ok(!fs.existsSync(engineDir) || fs.readdirSync(engineDir).length === 0, "setup downloaded nothing unasked");

  // Uninstall: what would be deleted, separately and with sizes; nothing is deleted unless chosen.
  fs.mkdirSync(path.join(engineDir, "fake"), { recursive: true });
  fs.writeFileSync(path.join(engineDir, "fake", "blob"), Buffer.alloc(4096));
  const plan = await k.call("capabilities.call", { capability: "pkm.cleanup", provider: "pkm.realbrowser", method: "plan", params: {} });
  const by = Object.fromEntries(plan.items.map(i => [i.id, i]));
  assert.ok(by.engine.bytes >= 4096 && by.identities.bytes > 0 && by.identities.count === 1, JSON.stringify(plan));
  const purged = await k.call("capabilities.call", { capability: "pkm.cleanup", provider: "pkm.realbrowser", method: "purge", params: { items: ["engine"] } });
  assert.ok(purged.freed.engine >= 4096);
  assert.ok(!fs.existsSync(engineDir), "engine deleted");
  assert.equal((await rb("state")).identities.length, 1, "identities kept: the user did not choose them");
  await k.call("plugins.uninstall", { id: "pkm.realbrowser" });
  assert.ok(fs.existsSync(path.join(dataDir, "identities")), "uninstall without purge keeps the identities");
});
