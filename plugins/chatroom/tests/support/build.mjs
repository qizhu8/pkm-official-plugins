// Bundles the plugin's internals for tests that exercise them directly (protocol parity, transport). One bundle per
// process: node --test runs test files in parallel processes.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, `../.build/internals-${process.pid}.mjs`);
let built;
export function internals() {
  built ??= build({ entryPoints: [path.join(here, "internals.ts")], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "error" })
    .then(async () => { const lib = await import(out); fs.rmSync(out, { force: true }); return lib; });
  return built;
}
