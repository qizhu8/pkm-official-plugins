// On a real PKM kernel in its sandbox: the switch for VS Code's voice opens the port, VS Code gets in with the address PKM gives,
// another address after "renew", nothing listens when it is off. The recognizer and the voice are pretended.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { needsPkm, removeScratch } from "../../../test-support/pkm.mjs";
import { catalog, VSCODE_PORT } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const skip = needsPkm || (process.platform !== "linux" && "Linux harness");
const session = url => new Promise(resolve => {
  const ws = new WebSocket(`${url}?token=gho_pretended`, { headers: { origin: "vscode-file://vscode-app" } });
  ws.onopen = () => ws.send(JSON.stringify({ type: "start_session", session_context: { sessions: [] } }));
  ws.onmessage = e => { if (JSON.parse(e.data).type === "session_init") resolve(ws); };
  ws.onerror = () => resolve(null);
});

test("switched on, VS Code gets in with the address PKM gives; renewed or off, the old one is worth nothing", { skip, timeout: 120_000 }, async t => {
  const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs"), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "v-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice");
  atEnd(t, () => removeScratch(scratch));
  for (const f of ["dist", "ui", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: copy });
  const k = await startKernel(root, []);
  atEnd(t, () => k.stop());
  await k.call("plugins.install", { path: copy, bundled: true });
  const cap = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.voice", method, params, deadlineMs: 60_000 });
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const dir = path.join(root, ".pkm/kernel/data/pkm.voice/voice", `${p.id}-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }
  assert.deepEqual([(await cap("vscode.state")).on, (await cap("vscode.state")).open], [false, false], "off until he switches it on");
  let s = await cap("vscode.set", { on: true });
  // The port is always the same one; on this server somebody else may have it.
  if (s.problem === "port") return t.skip(`port ${VSCODE_PORT} is in use`);
  const url = s.settings["agents.voice.backendUrl"], ws = await session(url);
  assert.ok(ws, "VS Code gets in"); assert.equal((await cap("vscode.state")).connected, true);
  assert.ok(!JSON.stringify(await cap("state")).includes(url.split("/")[3]), "the secret is only in the answer to its own page");
  const closed = new Promise(r => { ws.onclose = e => r(e.code); });
  s = await cap("vscode.set", { renew: true });
  assert.equal(await closed, 1001);
  assert.equal(await session(url), null, "the old address");
  (await session(s.settings["agents.voice.backendUrl"])).close();
  assert.equal((await cap("vscode.set", { on: false })).open, false);
  assert.equal(await session(s.settings["agents.voice.backendUrl"]), null, "off");
});
