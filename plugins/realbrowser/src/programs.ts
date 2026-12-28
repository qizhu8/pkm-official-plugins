/**
 * Which program opens a browser of the user (Microsoft Edge, Google Chrome, Chromium, the downloaded engine), and whose
 * a profile is. A profile belongs to the program that made it: each encrypts its cookies with a key of its own, and one
 * that opens another's profile throws the cookies it cannot read away, for good (tried with Edge and Chrome 159 on a
 * Linux key store; on Windows Chrome's app-bound encryption ties the key to the program). So every program gets its own
 * profile folder, and none is ever converted or deleted.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as engine from "./engine.js";
import type { Identity } from "./model.js";

export interface Program { id: string; name: string; path: string | null; downloadBytes?: number }

/** What can be chosen: each installed browser once, then the engine PKM downloads. */
export function programs(dataDir: string, installed = engine.systemBrowsers()): Program[] {
  const s = engine.status(dataDir), seen = new Set<string>();
  return [...installed.filter(b => !seen.has(b.kind) && seen.add(b.kind)).map(b => ({ id: b.kind, name: engine.BROWSER_NAMES[b.kind], path: b.path })),
    ...(s.supported || s.installed ? [{ id: "bundled", name: s.name, path: s.installed ? s.executable! : null, ...(s.installed ? {} : { downloadBytes: s.downloadBytes }) }] : [])];
}

/** The program a path belongs to: an installed one, else by its name (it may be gone), else one of its own. */
export function programOfPath(file: string, installed = engine.systemBrowsers()): string {
  const known = installed.find(b => b.path === file)?.kind;
  if (known) return known;
  const name = path.basename(file.replaceAll("\\", "/")).toLowerCase();
  return /edge/.test(name) ? "edge" : /chromium/.test(name) ? "chromium" : /chrome/.test(name) ? "chrome" : `other-${createHash("sha256").update(file).digest("hex").slice(0, 8)}`;
}

export function programId(i: Pick<Identity, "engine" | "systemBrowser" | "program">, installed = engine.systemBrowsers()): string {
  if (i.program) return i.program;
  if (i.engine === "bundled") return "bundled";
  return i.systemBrowser ? programOfPath(i.systemBrowser, installed) : installed[0]?.kind ?? "bundled";
}

/** An identity's program with the path to start, null when it is not on this computer (any more). */
export function programOf(dataDir: string, i: Identity, installed = engine.systemBrowsers()): Program {
  const id = programId(i, installed), known = programs(dataDir, installed).find(p => p.id === id);
  if (id !== "bundled" && i.systemBrowser && programOfPath(i.systemBrowser, installed) === id && fs.existsSync(i.systemBrowser))
    return { id, name: known?.name ?? engine.BROWSER_NAMES[id] ?? path.basename(i.systemBrowser), path: i.systemBrowser };
  return known ?? { id, name: engine.BROWSER_NAMES[id] ?? path.basename(i.systemBrowser ?? id), path: null };
}

/**
 * Edge signs a new profile in with the Windows account by itself ("implicit sign-in"); only machine-wide policies turn
 * that off, nothing per profile or window. Chrome does it only when a policy says so (CloudAPAuthEnabled).
 */
export const signsInByItself = (program: string, platform: NodeJS.Platform = process.platform) => program === "edge" && platform === "win32";

/** The program for a new browser: the first installed; for one that is meant to be separate, none that signs in by itself. */
export function programForNew(dataDir: string, separate: boolean, installed = engine.systemBrowsers(), platform: NodeJS.Platform = process.platform): string {
  const list = programs(dataDir, installed);
  return (separate ? list.find(p => !signsInByItself(p.id, platform)) : null)?.id ?? list[0]?.id ?? "bundled";
}

export const used = (profileDir: string) => fs.existsSync(path.join(profileDir, "Local State"));

/**
 * Who opened a profile last, from the version it left ("Last Version"): Edge counts its builds from far below Chrome's
 * (159.0.4402 and 159.0.8154 are the same month), and both grow by about 55 with every major version.
 */
export function lastOpenedBy(profileDir: string): "edge" | "not-edge" | null {
  let version: number[];
  try { version = fs.readFileSync(path.join(profileDir, "Last Version"), "utf8").trim().split(".").map(Number); } catch { return null; }
  const [major, , build] = version;
  if (!(major >= 100) || !Number.isFinite(build)) return null;
  return build < 3040 + 55 * (major - 100) ? "edge" : "not-edge";
}

/**
 * Whose the profile of an identity from before 0.8.1 is (one folder, whatever opened it), and which program opens the
 * identity from now on: the one chosen, unless it was only standing in for an engine that was never downloaded.
 */
export function adopt(dataDir: string, i: Identity, profileDir: string, installed = engine.systemBrowsers()): { program: string; profileOf: string } {
  const chosen = programId(i, installed), last = lastOpenedBy(profileDir);
  if (last === "edge") return { profileOf: "edge", program: chosen === "bundled" && !engine.status(dataDir).installed ? "edge" : chosen };
  if (last === "not-edge" && chosen === "edge") return { profileOf: programs(dataDir, installed).find(p => p.id !== "edge" && p.path)?.id ?? "bundled", program: chosen };
  return { profileOf: chosen, program: chosen };
}

const accounts = new Map<string, { mtime: number; account: string | null }>();
/** The account the browser itself is signed in with, as it writes it into the profile; null when it is not (or unknown). */
export function accountOf(profileDir: string): string | null {
  const file = path.join(profileDir, "Local State");
  try {
    const mtime = fs.statSync(file).mtimeMs, known = accounts.get(file);
    if (known?.mtime === mtime) return known.account;
    const name = JSON.parse(fs.readFileSync(file, "utf8")).profile?.info_cache?.Default?.user_name;
    const account = typeof name === "string" && name ? name.slice(0, 200) : null;
    accounts.set(file, { mtime, account });
    return account;
  } catch { return null; }
}
