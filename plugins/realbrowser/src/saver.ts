/**
 * Runs as a short `pkm.process` child (`node dist/saver.js`, one JSON question on stdin, one JSON answer on stdout): puts a file
 * the browser downloaded into the folder the user chose, and looks which files are there. This plugin itself may not be able to
 * reach that folder. Never overwrites unless told so; tells sizes and numbers of lines, never what is in a file.
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

interface Ask { op: "look" | "save" | "aside" | "real"; folder: string; folders?: string[]; names?: string[]; lines?: boolean; from?: string; name?: string; overwrite?: boolean }

/** Lines with something in them; null when it is no plain text. */
function linesOf(file: string): number | null {
  const fd = fs.openSync(file, "r"), chunk = Buffer.alloc(1 << 20);
  try {
    let lines = 0, filled = false, wide = false;
    for (let at = 0, n; (n = fs.readSync(fd, chunk, 0, chunk.length, at)); at += n) {
      let i = 0;
      if (!at) { wide = n > 1 && (chunk[0] === 0xff && chunk[1] === 0xfe || chunk[0] === 0xfe && chunk[1] === 0xff); if (wide) i = 2; else if (chunk[0] === 0xef && chunk[1] === 0xbb && chunk[2] === 0xbf) i = 3; }
      for (; i < n; i++) {
        const c = chunk[i];
        if (c === 10) { if (filled) lines++; filled = false; }
        else if (c === 0) { if (!wide) return null; }
        else if (c !== 13 && c !== 32 && c !== 9) filled = true;
      }
    }
    return lines + (filled ? 1 : 0);
  } finally { fs.closeSync(fd); }
}
const isPage = (file: string) => { const fd = fs.openSync(file, "r"), b = Buffer.alloc(1024); try { return /^(<!--[\s\S]*?-->|<\?xml[^>]*>|\s)*<(!doctype html|html|head|body)\b/i.test(b.subarray(0, fs.readSync(fd, b, 0, 1024, 0)).toString("utf8").replace(/^\ufeff/, "")); } finally { fs.closeSync(fd); } };
const stat = (file: string) => { try { return fs.lstatSync(file); } catch { return null; } };
/** The real folder; of one that is not there yet, where it would be. */
function real(folder: string): string { try { return fs.realpathSync(folder); } catch { const up = path.dirname(folder); return up === folder ? folder : path.join(real(up), path.basename(folder)); } }

/** To its place in one step, so that nobody ever sees half of it. False: something is there already. */
function put(from: string, to: string, overwrite: boolean): boolean {
  const part = path.join(path.dirname(to), `.pkm-${randomBytes(6).toString("hex")}.part`);
  try {
    fs.copyFileSync(from, part, fs.constants.COPYFILE_EXCL);
    if (overwrite) { fs.renameSync(part, to); return true; }
    try { fs.linkSync(part, to); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      // A drive without links.
      try { fs.copyFileSync(part, to, fs.constants.COPYFILE_EXCL); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EEXIST") return false; throw e; }
    }
    return true;
  } finally { fs.rmSync(part, { force: true }); }
}

function answer(q: Ask): object {
  if (q.op === "real") return { folders: q.folders!.map(real) };
  if (q.op === "look") return { files: q.names!.map(name => { const file = path.join(q.folder, name), s = stat(file); return s ? { name, exists: true, size: s.isFile() ? s.size : 0, ...(q.lines && s.isFile() ? { lines: linesOf(file) } : {}) } : { name, exists: false }; }) };
  const size = fs.statSync(q.from!).size;
  if (q.op === "save") {
    if (!size) return { kind: "empty" };
    if (!/\.(html?|mht|mhtml|xhtml|svg|xml)$/i.test(q.name!) && isPage(q.from!)) return { kind: "web-page" };
  }
  fs.mkdirSync(q.folder, { recursive: true });
  let name = q.name!;
  for (let n = 1; !put(q.from!, path.join(q.folder, name), !!q.overwrite); n++) {
    if (q.op === "save" || n > 500) return { kind: "exists" };
    const e = path.extname(q.name!);
    name = `${path.basename(q.name!, e)} (${n})${e}`;
  }
  fs.rmSync(q.from!, { force: true });
  return { name, size, lines: q.op === "save" ? linesOf(path.join(q.folder, name)) : null };
}

let said: object;
try { said = answer(JSON.parse(fs.readFileSync(0, "utf8")) as Ask); } catch (error) { said = { kind: "write", error: String((error as Error).message).slice(0, 300) }; }
process.stdout.write(JSON.stringify(said));
