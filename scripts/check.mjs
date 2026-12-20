#!/usr/bin/env node
// The repository's conformance gate: `pkm-plugin check` (validate, implementation vs manifest, UI kit and translations,
// install → activate → contributions → providers → disable → uninstall in a throwaway kernel) for every plugin.
//
//   PKM_REPO=/path/to/pkm npm run check [-- <plugin folder name> …]
//
// The kernel and plugin host come from a built PKM checkout (PKM_REPO, `npm run build:framework` there), or from
// PKM_KERNEL and PKM_PLUGIN_HOST. Build this repository first (`npm run build`).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkm = process.env.PKM_REPO && path.resolve(process.env.PKM_REPO);
const env = { ...process.env };
if (pkm) {
  env.PKM_KERNEL ??= path.join(pkm, "framework/kernel/target/debug", process.platform === "win32" ? "pkm-kernel.exe" : "pkm-kernel");
  env.PKM_PLUGIN_HOST ??= path.join(pkm, "framework/plugin-host/dist/main.js");
}
if (!env.PKM_KERNEL || !env.PKM_PLUGIN_HOST || !fs.existsSync(env.PKM_KERNEL) || !fs.existsSync(env.PKM_PLUGIN_HOST)) {
  console.error("pkm-plugin check needs a PKM kernel: set PKM_REPO to a built PKM checkout (or PKM_KERNEL and PKM_PLUGIN_HOST)");
  process.exit(2);
}
const wanted = process.argv.slice(2);
const plugins = fs.readdirSync(path.join(repo, "plugins")).sort()
  .filter(name => fs.existsSync(path.join(repo, "plugins", name, "pkm-plugin.json")) && (!wanted.length || wanted.includes(name)));
const bin = path.join(repo, "node_modules/@pkm/sdk/bin/pkm-plugin.mjs");
const failed = [];
for (const name of plugins) {
  console.log(`── ${name}`);
  const r = spawnSync(process.execPath, [bin, "check", "."], { cwd: path.join(repo, "plugins", name), env, stdio: "inherit" });
  if (r.status !== 0) failed.push(name);
}
console.log(failed.length ? `✗ ${failed.length} of ${plugins.length} plugin(s) failed: ${failed.join(", ")}` : `✓ ${plugins.length} plugin(s) pass pkm-plugin check`);
process.exit(failed.length ? 1 : 0);
