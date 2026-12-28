/**
 * Memory of a window's browser (all its processes), and what to do about hidden browsers: the ones without a window on
 * the user's screen, which nobody would notice growing. The user's own windows are only measured, never touched.
 */
import fs from "node:fs";
import type { Cdp } from "./cdp.js";

export interface Memory {
  /** What only these processes use. Memory they share with each other (the program itself) is not in it. */
  bytes: number;
  /** Windows: what they asked for, also what Windows moved out of memory. */
  commit: number | null;
  /** Only a too high number is known: shared memory is counted in every process. */
  rough: boolean;
  processes: Array<{ type: string; bytes: number }>;
}

/**
 * Memory of the browser and everything it started; null when this computer does not tell. The number is private memory:
 * the working sets that `tasklist` tells count the browser's own program again in every process, about 100 MB each.
 * `enough` (Windows): when even that sum is below it, it will do, and the exact and dearer question is not asked.
 */
export async function measure(cdp: Cdp, enough = 0): Promise<Memory | null> {
  const { processInfo } = await cdp.send<{ processInfo: Array<{ id: number; type: string }> }>("SystemInfo.getProcessInfo", {}, undefined, 5000);
  const pids = new Set(processInfo.map(p => p.id));
  const from = (bytes: Map<number, number>, commit: number | null, rough: boolean): Memory | null => {
    const processes = processInfo.filter(p => bytes.get(p.id)).map(p => ({ type: p.type.toLowerCase(), bytes: bytes.get(p.id)! })).sort((a, b) => b.bytes - a.bytes);
    return processes.length ? { bytes: processes.reduce((n, p) => n + p.bytes, 0), commit, rough, processes } : null;
  };
  if (process.platform === "linux") {
    const kb = (text: string, name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1]) || 0;
    const read = (file: string) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
    let rough = false;
    const bytes = new Map([...pids].map(pid => {
      const t = read(`/proc/${pid}/smaps_rollup`), own = kb(t, "Private_Clean") + kb(t, "Private_Dirty");
      rough ||= !own;
      return [pid, (own || kb(read(`/proc/${pid}/status`), "VmRSS")) * 1024] as const;
    }));
    return from(bytes, null, rough);
  }
  const { runProcess } = await import("@pkm/sdk/process");
  if (process.platform !== "win32") {
    const r = await runProcess("ps", ["-o", "pid=,rss=", "-p", [...pids].join(",")], { timeoutMs: 5000 });
    return from(new Map(r.stdout.toString("utf8").trim().split("\n").map(l => l.trim().split(/\s+/).map(Number)).map(([pid, kb]) => [pid, (kb || 0) * 1024])), null, true);
  }
  const rough = async () => from(parseTasklist((await runProcess("tasklist", ["/fo", "csv", "/nh"], { timeoutMs: 10_000 })).stdout.toString("utf8"), pids), null, true);
  const most = enough ? await rough() : null;
  if (most && most.bytes < enough) return most;
  const shell = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const r = await runProcess(shell, ["-NoProfile", "-NonInteractive", "-Command", privateQuery([...pids])], { timeoutMs: 20_000 }).catch(() => null);
  const own = parsePrivate(r?.stdout.toString("utf8") ?? "", pids);
  return own.bytes.size ? from(own.bytes, own.commit, false) : most ?? await rough();
}
export const browserMemory = async (cdp: Cdp, enough = 0): Promise<number | null> => (await measure(cdp, enough))?.bytes ?? null;

/** Asks Windows' process counters, the ones Task Manager shows. Class and property names are the same in every language. */
export const privateQuery = (pids: number[]) => `Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "${pids.map(p => `IDProcess=${Math.floor(p)}`).join(" or ")}" | ForEach-Object { "$($_.IDProcess) $($_.WorkingSetPrivate) $($_.PrivateBytes)" }`;
export function parsePrivate(text: string, pids: Set<number>) {
  const bytes = new Map<number, number>();
  let commit = 0;
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\d+) (\d+) (\d+)$/.exec(line.trim());
    if (m && pids.has(Number(m[1]))) { bytes.set(Number(m[1]), Number(m[2])); commit += Number(m[3]); }
  }
  return { bytes, commit: commit || null };
}

/** Bytes per wanted process from `tasklist /fo csv /nh`: "name","pid","session","#","123,456 K" (separators follow the locale). */
export function parseTasklist(csv: string, pids: Set<number>): Map<number, number> {
  return new Map(csv.split(/\r?\n/).map(line => [...line.matchAll(/"([^"]*)"/g)].map(m => m[1])).filter(c => c.length >= 5 && pids.has(Number(c[1])))
    .map(c => [Number(c[1]), (Number(c[4].replace(/\D/g, "")) || 0) * 1024]));
}

export const CHECK_MS = 60_000;
/** A page of a web app takes 0.3 to 0.6 GB with its browser; several of them fit in this. */
export const HIDDEN_LIMIT = 1.5e9;
const OVER_MS = 3 * 60_000;
const IDLE_MS = 2 * 60_000;
const RESTART_GAP_MS = 60 * 60_000;
const UNUSED_MS = 60 * 60_000;

export interface HiddenState { bytes: number | null; overSince: number | null; lastUse: number; lastRestart: number; granted: boolean }

/**
 * A hidden browser: restart it when it has been over the limit for some minutes and nobody uses it just now, at most
 * once an hour; close it when nobody looked at it, no agent used it and none may, for an hour. The caller still asks
 * the pages (`occupied`) before it does either.
 */
export function judge(s: HiddenState, now: number): "keep" | "restart" | "close" {
  if (!s.granted && now - s.lastUse > UNUSED_MS) return "close";
  if (s.overSince !== null && now - s.overSince >= OVER_MS && now - s.lastUse > IDLE_MS && now - s.lastRestart > RESTART_GAP_MS) return "restart";
  return "keep";
}

/**
 * The browser of another plugin (apps.ts) is meant to stay open, and what its page needs differs: after ten minutes PKM
 * takes that as its measure. It is restarted when it grew far over it. When that did not help for long, or it needs
 * more than PKM allows at all, it is closed and the user is told, instead of one restart after the other.
 */
export const APP_MOST = 3e9;
export const SETTLED_MS = 10 * 60_000;
const APP_GAP_MS = 6 * 60 * 60_000;
export const appLimit = (settled: number | null) => settled === null ? APP_MOST : Math.min(APP_MOST, Math.max(HIDDEN_LIMIT, settled * 1.4));
export function judgeApp(s: { overSince: number | null; lastRestart: number }, now: number): "keep" | "restart" | "stop" {
  if (s.overSince === null || now - s.overSince < OVER_MS) return "keep";
  return now - s.lastRestart > APP_GAP_MS ? "restart" : "stop";
}

/** In a page: text the user or an agent typed and did not send, or something playing. */
export function occupied(): boolean {
  const typed = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")]
    .some(e => !/^(hidden|checkbox|radio|button|submit|reset|image|range|color|file)$/.test(e.type) && e.value !== "" && e.value !== e.defaultValue);
  const written = [...document.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable=false])")].some(e => e.innerText.trim() !== "");
  return typed || written || [...document.querySelectorAll<HTMLMediaElement>("audio, video")].some(m => !m.paused && !m.ended);
}
