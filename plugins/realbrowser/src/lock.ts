/** The mark a browser puts on its profile while it runs. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Whether a program has this profile open now, and which process it is, as the browser itself marks it. */
export function inUse(profile: string, platform: NodeJS.Platform = process.platform): { pid: number | null } | null {
  // On Windows the file is there exactly as long as the browser runs: the system deletes it with its last handle.
  if (platform === "win32") return fs.existsSync(path.join(profile, "lockfile")) ? { pid: null } : null;
  let to: string;
  try { to = fs.readlinkSync(path.join(profile, "SingletonLock")); } catch { return null; }
  const at = to.lastIndexOf("-"), pid = Number(to.slice(at + 1));
  // Of another computer that shares this folder: not known here, so taken for open.
  if (to.slice(0, at) !== os.hostname()) return { pid: null };
  // Ended, but not yet collected by the system: it holds nothing any more, though it still has its number.
  try { if (/^\d+ \(.*\) [ZX]/s.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8"))) return null; } catch { /* no such place here, or gone */ }
  try { process.kill(pid, 0); return { pid }; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM" ? { pid } : null; }
}

/** What a browser that was ended by force left lying: its mark, whose process is gone. The next one sometimes stumbles over it. */
export function clearLeft(profile: string): void {
  if (process.platform === "win32" || inUse(profile)) return;
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) try { fs.unlinkSync(path.join(profile, name)); } catch { /* none */ }
}

/**
 * A browser that ended has helpers that write its last sign-ins a moment longer. Waits, at most `mostMs`, until none of them is left (where that can be seen)
 * and the file is quiet. Before the same profile is opened again.
 */
export async function wroteAll(profile: string, mostMs = 4000): Promise<void> {
  const files = ["Default/Network/Cookies", "Default/Network/Cookies-journal", "Default/Cookies", "Default/Cookies-journal"].map(f => path.join(profile, f));
  const state = () => files.map(f => { try { const s = fs.statSync(f); return `${s.size} ${s.mtimeMs}`; } catch { return ""; } }).join("|");
  const helpers = () => {
    if (process.platform !== "linux") return false;
    try { return fs.readdirSync("/proc").some(p => /^\d+$/.test(p) && Number(p) !== process.pid && (() => { try { return fs.readFileSync(`/proc/${p}/cmdline`, "utf8").split("\0").includes(`--user-data-dir=${profile}`); } catch { return false; } })()); } catch { return false; }
  };
  const end = Date.now() + mostMs;
  while (helpers() && Date.now() < end) await new Promise(r => setTimeout(r, 50));
  for (let was = state(), quiet = Date.now(); Date.now() - quiet < 300 && Date.now() < end;) { await new Promise(r => setTimeout(r, 50)); const now = state(); if (now !== was) { was = now; quiet = Date.now(); } }
}
