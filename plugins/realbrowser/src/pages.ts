/** Which open tab already shows a page, so that work goes on there and tabs do not pile up; and what the user has going on in one. */
import { asPkm } from "./acting.js";
import { control } from "./control.js";
import { pageWork } from "./page.js";
import type { BrowserWindow } from "./window.js";

export type Why = "hidden" | "yours" | "download" | "unsaved" | "playing";
export interface OpenPage { tab: string; url: string; title: string; match: "same" | "query"; front: boolean; why: Why | null }

/** The same address; or the same page with another query. (`#/…` is an address too, `#part` is not.) */
export function sameAddress(a: string, b: string): "same" | "query" | null {
  try {
    const [x, y] = [new URL(a), new URL(b)], path = (u: URL) => u.pathname.replace(/\/+$/, ""), route = (u: URL) => /^#!?\//.test(u.hash) ? u.hash : "";
    if (!/^https?:$/.test(x.protocol) || x.origin !== y.origin || path(x) !== path(y)) return null;
    return x.search === y.search && route(x) === route(y) ? "same" : "query";
  } catch { return null; }
}

export async function workIn(w: BrowserWindow, tab: string): Promise<ReturnType<typeof pageWork> | null> {
  return asPkm(async () => {
    const session = w.sessionOf(tab).sessionId, { executionContextId: contextId } = await w.cdp.send("Page.createIsolatedWorld", { frameId: tab, worldName: "pkm-work" }, session, 2000);
    return (await w.cdp.send("Runtime.evaluate", { contextId, expression: `(${pageWork.toString()})()`, returnByValue: true }, session, 2000)).result?.value ?? null;
  }).catch(() => null);
}

/** Why nobody but the user should work in this tab now. `known`: what a job left filled in there itself. */
export async function protectedBy(w: BrowserWindow, tab: string, known: string[] = []): Promise<Why | null> {
  if (control.isHidden(w.id, tab)) return "hidden";
  if ([...w.downloads.values()].some(d => d.tab === tab && d.state === "inProgress")) return "download";
  const now = await workIn(w, tab);
  // A page that does not answer: perhaps a question of its own stands there.
  if (!now) return "yours";
  if (now.playing) return "playing";
  return now.active && (now.typing && !known.length || now.filled.some(f => !known.includes(f))) ? "unsaved" : null;
}

/** Open tabs with this page, the best first: the same address before another query, the one in front, one a job used, the last one looked at. */
export async function openPages(w: BrowserWindow, url: string, more: { taken?: (tab: string) => boolean; left?: Map<string, { filled: string[] }> } = {}): Promise<OpenPage[]> {
  await w.sync();
  const front = await w.visibleTab(), fronts = [...w.label.frame?.fronts.values() ?? []], left = [...more.left?.keys() ?? []];
  const found = w.listTabs().flatMap(t => { const match = sameAddress(t.url, url); return match && t.attached ? [{ tab: t.targetId, url: t.url, title: t.title, match, front: t.targetId === front || fronts.includes(t.targetId) }] : []; });
  const rank = (p: { tab: string; match: string; front: boolean }) => [p.match === "same" ? 0 : 1, p.front ? 0 : 1, left.includes(p.tab) ? left.length - left.indexOf(p.tab) : 1e6, -(w.tabs.get(p.tab)?.usedAt ?? w.tabs.get(p.tab)?.createdAt ?? 0)];
  found.sort((a, b) => { const [x, y] = [rank(a), rank(b)], i = x.findIndex((v, n) => v !== y[n]); return i < 0 ? 0 : x[i] - y[i]; });
  return Promise.all(found.map(async p => ({ ...p, why: more.taken?.(p.tab) ? "yours" as const : await protectedBy(w, p.tab, more.left?.get(p.tab)?.filled) })));
}
