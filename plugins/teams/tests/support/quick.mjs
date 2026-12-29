// The plugin once more from the same sources, with short waits for what happens in Teams (src/pace.ts): what is tested is the same, and no test
// waits half a minute for a chat to be quiet. What ships is tested too: `shipped` in kernel.mjs, and every real time on a clock in the unit tests.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const PACE = 0.1;
export async function quickPlugin(from, to) {
  for (const f of ["ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(from, f), path.join(to, f), { recursive: true });
  await build({ entryPoints: [path.join(from, "src/index.ts")], bundle: true, platform: "node", format: "esm", define: { PKM_PACE: String(PACE) }, outfile: path.join(to, "dist/index.js"), logLevel: "error" });
  execFileSync(process.execPath, [path.join(from, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", to], { stdio: "ignore", cwd: to });
  return to;
}
