// Load a TypeScript module of this plugin for unit tests: bundled in memory with esbuild (the plugin's build tool),
// imported from a data: URL. Nothing is written to disk.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

export async function load(name) {
  const out = await build({ entryPoints: [path.join(src, `${name}.ts`)], bundle: true, platform: "node", format: "esm", write: false, logLevel: "silent",
    external: ["@pkm/sdk", "@pkm/sdk/*"] });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}
