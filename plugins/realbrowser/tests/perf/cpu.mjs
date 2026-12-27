// CPU of processes from /proc (Linux): one tick = 10 ms, so ticks per second = percent of one core.
import fs from "node:fs";
const stat = pid => { try { return fs.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1).split(" "); } catch { return null; } };
export const ticks = pids => [pids].flat().reduce((n, p) => { const s = stat(p); return n + (s ? Number(s[11]) + Number(s[12]) : 0); }, 0);
export const command = pid => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " "); } catch { return ""; } };
/** A process and everything it started. */
export function family(pid) {
  const up = new Map(fs.readdirSync("/proc").filter(p => /^\d+$/.test(p)).map(p => [p, stat(p)?.[1]]));
  const out = [String(pid)];
  for (const p of out) for (const [child, parent] of up) if (parent === p) out.push(child);
  return out;
}
export const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const field = (file, name) => { try { return Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(fs.readFileSync(file, "utf8"))?.[1] ?? 0); } catch { return 0; } };
/** Memory in kB: one process's resident set; a tree's proportional set (shared pages counted once). */
export const rss = pid => field(`/proc/${pid}/status`, "VmRSS");
export const pss = pids => [pids].flat().reduce((n, p) => n + field(`/proc/${p}/smaps_rollup`, "Pss"), 0);
