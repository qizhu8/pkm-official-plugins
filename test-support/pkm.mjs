// Shared test support for this repository's plugins.
//
// Unit tests run on the SDK test host (`@pkm/sdk/testing`) and need nothing else. Tests that need a real PKM kernel or
// PKM's own (core) plugins read them from a built PKM checkout named by PKM_REPO (`npm run build:framework` there);
// without it they are skipped with that reason, so `npm test` still runs everywhere (CI has no PKM checkout).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const pkmRepo = process.env.PKM_REPO ? path.resolve(process.env.PKM_REPO) : null;
/** `test(name, { skip: needsPkm }, …)`: false when PKM_REPO names a PKM checkout, else the reason to skip. */
export const needsPkm = pkmRepo && fs.existsSync(path.join(pkmRepo, "framework/tests/helpers.mjs")) ? false
  : "needs a built PKM checkout: set PKM_REPO";

// The SDK test host's pkm.scheduler runs PKM's pkm-scheduler binary: from the checkout unless PKM_SCHEDULER_BIN is set.
if (pkmRepo && !process.env.PKM_SCHEDULER_BIN) {
  const bin = ["debug", "release"].map(p => path.join(pkmRepo, "framework/scheduler/target", p, "pkm-scheduler")).find(f => fs.existsSync(f));
  if (bin) process.env.PKM_SCHEDULER_BIN = bin;
}
/** `test(name, { skip: needsScheduler }, …)`: false when the test host can run pkm.scheduler, else why not. */
export const needsScheduler = process.env.PKM_SCHEDULER_BIN && fs.existsSync(process.env.PKM_SCHEDULER_BIN) ? false
  : "needs pkm-scheduler: set PKM_REPO to a PKM checkout with framework/scheduler built (or PKM_SCHEDULER_BIN)";

/** `{ manifest, definition }` of a plugin folder (built). */
export async function loadPlugin(dir) {
  return {
    manifest: JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")),
    definition: (await import(pathToFileURL(path.join(dir, "dist/index.js")).href)).default,
  };
}

/** A core plugin of the PKM checkout (`plugins/<name>`), e.g. "policy". */
export const corePlugin = name => loadPlugin(path.join(pkmRepo, "plugins", name));

/** PKM's kernel test helpers (startKernel, scratch, pin, …) from the checkout. */
export const kernelHelpers = () => import(pathToFileURL(path.join(pkmRepo, "framework/tests/helpers.mjs")).href);

/** Removes a scratch folder; never throws (a throwing after-hook would skip the rest of the teardown). */
export function removeScratch(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
}
