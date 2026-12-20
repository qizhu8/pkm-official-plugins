/**
 * A small ZIP extractor (stored and deflate entries, Unix modes and symlinks) so the engine can be unpacked on every
 * platform without an `unzip` binary. Only for archives whose SHA-256 was verified first; still refuses entries that
 * would land outside the destination and absolute or escaping symlinks.
 */
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";

interface Entry { name: string; method: number; compressed: number; size: number; offset: number; mode: number; unix: boolean }

function readAt(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = fs.readSync(fd, buffer, read, length - read, position + read);
    if (n === 0) break;
    read += n;
  }
  return buffer.subarray(0, read);
}

export function listZip(file: string): Entry[] {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const tail = readAt(fd, Math.max(0, size - 65_557), Math.min(size, 65_557));
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error("not a ZIP file (no end of central directory)");
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff) throw new Error("ZIP64 archives are not supported");
    const cd = readAt(fd, cdOffset, cdSize);
    const entries: Entry[] = [];
    for (let p = 0, i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt central directory");
      const madeBy = cd.readUInt16LE(p + 4) >> 8;
      const method = cd.readUInt16LE(p + 10);
      const compressed = cd.readUInt32LE(p + 20), uncompressed = cd.readUInt32LE(p + 24);
      const nameLength = cd.readUInt16LE(p + 28), extraLength = cd.readUInt16LE(p + 30), commentLength = cd.readUInt16LE(p + 32);
      const external = cd.readUInt32LE(p + 38), offset = cd.readUInt32LE(p + 42);
      if (compressed === 0xffffffff || uncompressed === 0xffffffff || offset === 0xffffffff) throw new Error("ZIP64 entries are not supported");
      const name = cd.subarray(p + 46, p + 46 + nameLength).toString("utf8");
      entries.push({ name, method, compressed, size: uncompressed, offset, mode: (external >>> 16) & 0xffff, unix: madeBy === 3 });
      p += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally { fs.closeSync(fd); }
}

/** Extract `file` into `dest` (created). Returns the number of files written. */
export async function extractZip(file: string, dest: string, onProgress?: (done: number, total: number) => void): Promise<number> {
  const entries = listZip(file);
  const root = path.resolve(dest);
  fs.mkdirSync(root, { recursive: true });
  const total = entries.reduce((n, e) => n + e.size, 0);
  let done = 0, files = 0;
  const fd = fs.openSync(file, "r");
  try {
    for (const e of entries) {
      const target = path.resolve(root, e.name);
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`entry ${e.name} would land outside the destination`);
      const type = e.mode & 0o170000;
      if (e.name.endsWith("/") || (e.unix && type === 0o040000)) { fs.mkdirSync(target, { recursive: true }); continue; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const local = readAt(fd, e.offset, 30);
      if (local.readUInt32LE(0) !== 0x04034b50) throw new Error(`corrupt local header of ${e.name}`);
      const start = e.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      if (e.unix && type === 0o120000) {
        const raw = readAt(fd, start, e.compressed);
        const link = (e.method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8");
        const resolved = path.resolve(path.dirname(target), link);
        if (path.isAbsolute(link) || (resolved !== root && !resolved.startsWith(root + path.sep))) throw new Error(`symlink ${e.name} points outside the destination`);
        fs.rmSync(target, { force: true });
        if (process.platform !== "win32") fs.symlinkSync(link, target);
        continue;
      }
      if (e.method !== 0 && e.method !== 8) throw new Error(`${e.name}: compression method ${e.method} is not supported`);
      const source = fs.createReadStream(file, { start, end: start + e.compressed - 1 });
      const out = fs.createWriteStream(target, { mode: e.unix && (e.mode & 0o111) ? 0o755 : 0o644 });
      if (e.compressed === 0) { out.end(); await new Promise(r => out.on("close", r)); }
      else if (e.method === 8) await pipeline(source, zlib.createInflateRaw(), out);
      else await pipeline(source, out);
      done += e.size;
      files++;
      onProgress?.(done, total);
    }
  } finally { fs.closeSync(fd); }
  return files;
}
