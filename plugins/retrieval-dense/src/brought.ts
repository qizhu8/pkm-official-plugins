/**
 * Files that the user got himself, when this computer may not download them: he puts them into one folder, and a download looks there first. What they are
 * called does not matter, what is in them does: only the published file is taken, by its checksum. The plugins that fetch models (Voice, Dense Retrieval,
 * Copilot) have this same file.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface Wanted { name: string; url: string; /** Its exact size, where that is known. */ bytes?: number; /** Hex. */ sha256?: string | null; /** Base64, as npm writes it. */ sha512?: string }
const LIST = "what belongs here.txt";

/** The published file among those in `dir`; null when it is not there, or nobody knows its checksum. */
export async function brought(dir: string, file: Wanted): Promise<string | null> {
  const [kind, form, want] = file.sha256 ? ["sha256", "hex", file.sha256] as const : ["sha512", "base64", file.sha512] as const;
  let names: string[]; try { names = want ? fs.readdirSync(dir) : []; } catch { return null; }
  for (const name of names) {
    const at = path.join(dir, name);
    try {
      const is = fs.lstatSync(at);
      if (!is.isFile() || name === LIST || file.bytes !== undefined && is.size !== file.bytes) continue;
      const hash = createHash(kind);
      for await (const chunk of fs.createReadStream(at, { highWaterMark: 1 << 20 })) hash.update(chunk as Buffer);
      if (hash.digest(form) === want) return at;
    } catch { /* he is still copying it, or another program has it open */ }
  }
  return null;
}

/** Writes down what is still missing, where it belongs. What he is told then, in two languages; null when the folder cannot be made. */
export function askFor(dir: string, title: string, files: Wanted[]): [en: string, zh: string] | null {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, LIST), [`${title}: put these files into this folder, then start the download again. Any file name will do; PKM checks the contents.`,
      `${title}：把这些文件放进这个文件夹，再点一次下载。文件名不限，PKM 会核对内容。`, "",
      ...files.flatMap(f => [`${f.name}  ${f.url}`, `  ${f.bytes === undefined ? "" : `${f.bytes} bytes, `}${f.sha256 ? `SHA-256 ${f.sha256}` : f.sha512 ? `SHA-512 ${f.sha512}` : "no published checksum: this one can only be downloaded"}`])].join("\r\n"));
  } catch { return null; }
  return [`You can also bring the files yourself, from a source your company allows: which ones is written in ${dir}`, `也可以自己从公司允许的来源拿到文件放进去，需要哪些写在这个文件夹里：${dir}`];
}

/** All is in place: what was used goes, anything else in the folder is his. */
export function thanks(used: string[]): void {
  for (const f of used) fs.rmSync(f, { force: true });
  if (used.length) fs.rmSync(path.join(path.dirname(used[0]!), LIST), { force: true });
}
