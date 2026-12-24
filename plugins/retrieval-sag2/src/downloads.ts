/**
 * Pinned downloads with resume: every file goes to `<name>.part` first (kept when stopped, so the next click continues
 * with an HTTP Range request), is checked against its published size and SHA-256, then moved into place. The network
 * access is asked through PKM's approvals on the user's click (`requestPermission`), never in the background.
 */
import { type PluginContext, requestPermission } from "@pkm/sdk";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { FileSpec } from "./catalog.js";

export interface Progress { done: number; total: number; file: string }
export type NeedsApproval = { state: "needs-approval"; approval: { id: string; state: string }; message: string; denied?: boolean };

/** The network access for `hosts` (on the user's click). null: granted. */
export async function askNetwork(context: PluginContext, hosts: string[], reason: string, want: string): Promise<NeedsApproval | null> {
  const r = await requestPermission(context, { network: hosts, reason, want, again: true });
  return r.granted ? null : { state: "needs-approval", approval: r.approval ?? { id: "", state: r.blocked ? "denied" : "pending" }, message: r.message,
    ...(r.denied || r.blocked ? { denied: true } : {}) };
}

const sha256File = (file: string) => {
  const h = createHash("sha256");
  const fd = fs.openSync(file, "r"), buf = Buffer.allocUnsafe(1 << 20);
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest("hex");
};

/** Whether `file` is in place with the published size and checksum. */
export const verified = (file: string, spec: FileSpec) => { try { return fs.statSync(file).size === spec.bytes && sha256File(file) === spec.sha256; } catch { return false; } };

/** Download `files` (name → spec) from `urlOf(name)` into `dir`, resuming `.part` files; `signal` stops and keeps them. */
export async function fetchFiles(dir: string, files: Record<string, FileSpec>, urlOf: (name: string) => string, signal: AbortSignal,
  progress: (p: Progress) => void): Promise<void> {
  const total = Object.values(files).reduce((n, f) => n + f.bytes, 0);
  let done = 0;
  for (const [name, spec] of Object.entries(files)) {
    const file = path.join(dir, name), part = `${file}.part`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (verified(file, spec)) { done += spec.bytes; progress({ done, total, file: name }); continue; }
    let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (have > spec.bytes) { fs.rmSync(part); have = 0; }
    if (have < spec.bytes) {
      const response = await fetch(urlOf(name), { redirect: "follow", signal, headers: have ? { range: `bytes=${have}-` } : {} });
      if (!response.ok || !response.body) throw new Error(`download failed (${response.status}): ${name}`);
      // A server that ignores Range sends the whole file: start again.
      if (have && response.status !== 206) { fs.rmSync(part, { force: true }); have = 0; }
      const out = fs.openSync(part, have ? "a" : "w", 0o600);
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          have += chunk.byteLength;
          if (have > spec.bytes) throw new Error(`${name} is larger than the published file`);
          fs.writeSync(out, chunk);
          progress({ done: done + have, total, file: name });
        }
      } finally { fs.closeSync(out); }
    }
    if (!verified(part, spec)) { fs.rmSync(part, { force: true }); throw new Error(`${name}: size or checksum differs from the published file`); }
    fs.renameSync(part, file);
    done += spec.bytes;
    progress({ done, total, file: name });
  }
}

/** Extract the entries of a .tar.gz below one of `keep` (paths after the archive's top folder) into `dest`. */
export function extractTarGz(archive: string, dest: string, keep: string[]): number {
  const data = zlib.gunzipSync(fs.readFileSync(archive));
  let at = 0, count = 0, longName: string | null = null;
  while (at + 512 <= data.length) {
    const header = data.subarray(at, at + 512);
    if (header.every(b => b === 0)) break;
    const field = (o: number, n: number) => header.subarray(o, o + n).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(field(124, 12).trim() || "0", 8), type = field(156, 1), prefix = field(345, 155);
    let name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    longName = null;
    const body = data.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "L") { longName = body.toString("utf8").replace(/\0.*$/s, ""); continue; }
    if (type === "g" || type === "x") continue;
    name = name.split("/").slice(1).join("/");
    if (!name || name.split("/").includes("..") || !keep.some(k => name === k || (k.endsWith("/") && name.startsWith(k)))) continue;
    const target = path.join(dest, name);
    if (type === "5") { fs.mkdirSync(target, { recursive: true }); continue; }
    if (type !== "0" && type !== "") continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body, { mode: 0o644 });
    count++;
  }
  return count;
}
