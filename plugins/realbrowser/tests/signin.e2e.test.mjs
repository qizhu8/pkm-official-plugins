// A sign-in made a moment ago stays when the window opens again on a busy computer: PKM waits until the browser has written it down, and says so.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { screen, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };

test("on a busy computer the last sign-in is written down before the browser is ended", { skip: !engine.executable && engine.reason, timeout: 120_000 }, async t => {
  const display = await screen(t);
  if (!display) return t.skip("no Xvfb");
  const scratch = scratchDir("pkm-rb-signin-"), seen = [], home = path.join(scratch, "home");
  fs.mkdirSync(home);
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "ended"));
  const server = http.createServer((q, r) => { if (q.url === "/in") { seen.push(/in=1/.test(q.headers.cookie ?? "")); r.setHeader("set-cookie", "in=1"); } r.setHeader("content-type", "text/html"); r.setHeader("cache-control", "no-store"); r.end("<title>in</title>Hello"); });
  await new Promise(r => server.listen(0, r)); atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const k = await startKernel(path.join(scratch, "root"), [], { HOME: home, DISPLAY: display, PKM_REALBROWSER_CROWDED: "1" });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 100_000 });
  const program = path.join(scratch, "browser.sh"); // only that it does not wait for this machine's key store
  fs.writeFileSync(program, `#!/bin/bash\nexec "${engine.executable}" --password-store=basic "$@"\n`, { mode: 0o755 });
  const { id } = await rb("identities.create", { name: "Mine", engine: "system", systemBrowser: program });
  atEnd(t, () => rb("close", { identity: id }).catch(() => {}));
  await rb("open", { identity: id, url: `http://127.0.0.1:${server.address().port}/in` });
  await until(() => seen.length === 1, "signed in");
  const at = Date.now(), back = rb("control", { identity: id });
  await until(async () => (await rb("state")).identities[0].saving, "it says that it saves first", 20_000);
  await back;
  await until(() => seen.length === 2, "the page again", 20_000);
  assert.equal(seen[1], true, "still signed in");
  assert.ok(Date.now() - at > 15_000, "it waited for the browser's own write");
  assert.equal((await rb("state")).identities[0].saving, false);
});
