/**
 * Memory of a window's browser (all its processes), and what to do about hidden browsers: the ones without a window on
 * the user's screen, which nobody would notice growing. The user's own windows are only measured, never touched.
 */
import fs from "node:fs";
import type { Cdp } from "./cdp.js";

/** Bytes of the browser and everything it started; null when this computer does not tell. Shared pages count once on
 *  Linux; Windows and macOS count them in every process, so their number is a little high. */
export async function browserMemory(cdp: Cdp): Promise<number | null> {
  const { processInfo } = await cdp.send<{ processInfo: Array<{ id: number }> }>("SystemInfo.getProcessInfo", {}, undefined, 5000);
  const pids = new Set(processInfo.map(p => p.id));
  if (process.platform === "linux") {
    const kb = (file: string, name: string) => { try { return Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(fs.readFileSync(file, "utf8"))?.[1]) || 0; } catch { return 0; } };
    return sumOrNull([...pids].map(pid => kb(`/proc/${pid}/smaps_rollup`, "Pss") || kb(`/proc/${pid}/status`, "VmRSS")));
  }
  const { runProcess } = await import("@pkm/sdk/process");
  const windows = process.platform === "win32";
  const r = await (windows ? runProcess("tasklist", ["/fo", "csv", "/nh"], { timeoutMs: 10_000 }) : runProcess("ps", ["-o", "pid=,rss=", "-p", [...pids].join(",")], { timeoutMs: 5000 }));
  const text = r.stdout.toString("utf8");
  return sumOrNull(windows ? parseTasklist(text, pids) : text.trim().split("\n").map(l => Number(l.trim().split(/\s+/)[1]) || 0));
}
const sumOrNull = (kb: number[]) => { const n = kb.reduce((a, b) => a + b, 0); return n ? n * 1024 : null; };

/** kB per wanted process from `tasklist /fo csv /nh`: "name","pid","session","#","123,456 K" (separators follow the locale). */
export function parseTasklist(csv: string, pids: Set<number>): number[] {
  return csv.split(/\r?\n/).map(line => [...line.matchAll(/"([^"]*)"/g)].map(m => m[1])).filter(c => c.length >= 5 && pids.has(Number(c[1])))
    .map(c => Number(c[4].replace(/\D/g, "")) || 0);
}

export const CHECK_MS = 30_000;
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

/** In a page: text the user or an agent typed and did not send, or something playing. */
export function occupied(): boolean {
  const typed = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input")]
    .some(e => !/^(hidden|checkbox|radio|button|submit|reset|image|range|color|file)$/.test(e.type) && e.value !== "" && e.value !== e.defaultValue);
  const written = [...document.querySelectorAll<HTMLElement>("[contenteditable]:not([contenteditable=false])")].some(e => e.innerText.trim() !== "");
  return typed || written || [...document.querySelectorAll<HTMLMediaElement>("audio, video")].some(m => !m.paused && !m.ended);
}
