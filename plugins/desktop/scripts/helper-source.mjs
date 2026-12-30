// What the helper is built from, as one number: it stands in the program, so that a test sees when the program is older than its source.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function helperSource(plugin) {
  const root = path.join(plugin, "helper"), files = ["Cargo.toml", "Cargo.lock", "build.rs"], walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const f = `${d}/${e.name}`; if (e.isDirectory()) walk(f); else files.push(f); } };
  walk("src");
  const h = createHash("sha256");
  for (const f of files.sort()) if (fs.existsSync(path.join(root, f))) h.update(`${f}\0${fs.readFileSync(path.join(root, f), "latin1").replaceAll("\r\n", "\n")}\0`);
  return `pkm-helper-source:${h.digest("hex").slice(0, 24)}`;
}
