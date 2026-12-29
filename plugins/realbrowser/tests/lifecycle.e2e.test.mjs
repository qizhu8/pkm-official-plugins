// L2: engine lifecycle. One browser per identity (a second launch, even concurrent, returns the same window). When
// PKM is killed (SIGKILL: no shutdown code runs) every browser process goes down with it, and the next start cleans
// up what the dead windows left: private ("burn after use") identities with their profile, the agent microphone file.
// A persistent identity opens again on the same profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };

test("one browser per identity; a killed kernel leaves no browser, and the next start removes what the windows left", { skip: !engine.executable && engine.reason, timeout: 180_000 }, async t => {
  const scratch = scratchDir("pkm-rb-life-");
  const root = path.join(scratch, "root");
  const data = path.join(root, ".pkm/kernel/data/pkm.realbrowser");
  let k = await startKernel(root);
  atEnd(t, async () => { await k.stop().catch(() => undefined); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 90_000 });
  const system = { engine: "system", systemBrowser: engine.executable };
  const kept = await rb("identities.create", { name: "Kept", ...system });
  const burner = await rb("identities.create", { name: "Private", burn: true, ...system });

  const [a, b] = await Promise.all([rb("launch", { identity: kept.id, headless: true }), rb("launch", { identity: kept.id, headless: true })]);
  assert.equal(a.windowId, b.windowId, "one window per identity");
  await rb("launch", { identity: burner.id, headless: true, agentAudio: true });
  assert.equal((await rb("state")).windows.length, 2);
  assert.ok(fs.existsSync(path.join(data, "windows", burner.id, "mic.wav")));
  // Every process of these browsers (renderers, GPU, utilities too) carries the profile path.
  const browsers = () => execFileSync("ps", ["-eo", "pid,args"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter(l => l.includes(`--user-data-dir=${data}`));
  const main = () => browsers().filter(l => l.trim().split(/\s+/)[1] === engine.executable && !l.includes("--type="));
  assert.equal(main().length, 2, `a browser per identity: ${main().join("\n")}`);

  k.child.kill("SIGKILL");
  for (const end = Date.now() + 15_000; browsers().length && Date.now() < end;) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(browsers(), [], "every browser went down with the kernel");

  k = await startKernel(root);
  const state = await rb("state");
  assert.deepEqual(state.identities.map(i => i.name), ["Kept"], "the private identity is gone");
  assert.equal(fs.existsSync(path.join(data, "identities", burner.id)), false);
  assert.equal(fs.existsSync(path.join(data, "windows")), false);
  assert.deepEqual(state.windows, []);
  const again = await rb("launch", { identity: kept.id, headless: true });
  assert.equal(again.tabs.length, 1, "the persistent profile opens again");
  await rb("close", { window: again.windowId });
});
