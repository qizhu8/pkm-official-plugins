// What is published must not say whose computer it was built on: no /home/<name>, /Users/<name> or C:\Users\<name> in it. "me" and "someone" stand for nobody: examples.
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const HOME = /(?:\/home\/|(?<![\w.:/-])\/Users\/|[A-Za-z]:[\\/]{1,4}Users[\\/]{1,4})(?!(?:Public|Default|me|someone)(?![\w.-]))([A-Za-z][\w.-]*)/g;
/** The first such paths in `bytes`, also as Windows writes them (UTF-16) and in a .tgz. */
export function privatePaths(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
  const found = new Set();
  // The second half of a UTF-16 text may begin at an odd place.
  for (const text of [bytes.toString("latin1"), bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le")]) for (const m of text.matchAll(HOME)) if (found.add(m[0]).size >= 3) return [...found];
  return [...found];
}
/** Of a plugin folder: its pinned files, and its package of this version when it is there. `{ file, paths }` for each that has some. */
export function privateFiles(repo, dir) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")), tgz = path.join(repo, "artifacts", `${m.id}-${m.version}.tgz`);
  return [path.join(dir, "pkm-plugin.json"), ...Object.keys(m.files ?? {}).map(f => path.join(dir, f)), tgz].filter(f => fs.existsSync(f)).flatMap(file => { const paths = privatePaths(fs.readFileSync(file)); return paths.length ? [{ file: path.relative(repo, file), paths }] : []; });
}
