/** For Desktop Control: which windows on the screen show a tab the user hides from agents. No titles, no addresses. */
import { control } from "./control.js";
import type { BrowserWindow } from "./window.js";

export interface HiddenHost { windows(): BrowserWindow[] }
export interface HiddenWindow {
  windowId: string;
  /** The browser's main process (its windows belong to it), when it is known. */
  pid: number | null;
  /** Place on the screen (the browser's units); null when it is not known: then all windows of the process are meant. */
  bounds: { left: number; top: number; width: number; height: number } | null;
  minimized: boolean;
  /** The hidden tab is the one in front. */
  showing: boolean;
}
const pids = new WeakMap<BrowserWindow, number>();
async function pidOf(w: BrowserWindow): Promise<number | null> {
  if (!pids.has(w)) {
    const r = await w.cdp.send<{ processInfo: Array<{ id: number; type: string }> }>("SystemInfo.getProcessInfo", {}, undefined, 3000).catch(() => null);
    const pid = r?.processInfo.find(p => p.type === "browser")?.id;
    if (pid) pids.set(w, pid);
  }
  return pids.get(w) ?? null;
}

export async function hiddenWindows(host: HiddenHost): Promise<HiddenWindow[]> {
  const lists = await Promise.all(host.windows().filter(w => !w.options.headless && control.hiddenTabs(w.id).length).map(async w => {
    const pid = await pidOf(w), found = new Map<number, HiddenWindow>();
    await Promise.all(control.hiddenTabs(w.id).map(async tab => {
      const [at, front] = await Promise.all([
        w.cdp.send("Browser.getWindowForTarget", { targetId: tab }, undefined, 3000).catch(() => null),
        w.cdp.send("Runtime.evaluate", { expression: "document.visibilityState", returnByValue: true }, w.tabs.get(tab)?.sessionId, 1000).then(r => r.result?.value !== "hidden", () => true),
      ]);
      const key = at?.windowId ?? -1, b = at?.bounds, old = found.get(key);
      found.set(key, { windowId: w.id, pid, bounds: b && b.width ? { left: b.left, top: b.top, width: b.width, height: b.height } : null, minimized: b?.windowState === "minimized", showing: front || !!old?.showing });
    }));
    return [...found.values()];
  }));
  return lists.flat();
}
