/**
 * The way from an agent to a browser. While an agent's call runs (`asAgent`), every DevTools command it causes, whatever code
 * sends it, passes the gate below: before it is written, the call must still have its access, the tab must not be hidden by the
 * user, and the browser must show "Agent Controlled" (label.ts, read back). When the answer comes the first two are asked again,
 * so a call that was under way when the user hid the tab gets nothing. What PKM does for itself leaves the call with `asPkm`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { control, tabHidden, type Lease } from "./control.js";
import type { BrowserWindow } from "./window.js";

export interface Call { lease: Lease | null }
const acting = new AsyncLocalStorage<Call | null>();
export const asAgent = <T>(call: Call, fn: () => T): T => acting.run(call, fn);
export const asPkm = <T>(fn: () => T): T => acting.run(null, fn);
export const currentCall = () => acting.getStore() ?? null;

/** What the gate below refuses. Never to be taken for "there is no such element". */
export const refused = (error: unknown) => ["TAB_HIDDEN", "ACCESS_ENDED", "ACCESS_REQUIRED", "LABEL_NOT_SHOWN", "LABEL_THERE", "BROWSER_PAGE", "NO_WINDOW"].includes((error as { code?: string })?.code ?? "");
export const orElse = <T>(value: T) => (error: unknown): T => { if (refused(error)) throw error; return value; };

const fail = (message: string, code: string) => Object.assign(new Error(message), { code });

/** Pages of the browser itself (settings, extensions, other extensions' pages): agents may only leave them. */
export const browserPage = (url: string) => !!url && !/^(https?|about|data|blob|file|filesystem|chrome-error):/i.test(url) && !newTabPage(url);
export const newTabPage = (url: string) => /^(chrome|edge|brave|vivaldi|opera):\/\/(newtab|new-tab-page|startpage)\b/i.test(url);
const LEAVES = /^(Page\.(enable|navigate|navigateToHistoryEntry|getNavigationHistory|reload)|Fetch\.|Target\.)/;

/** What the gate says about one command: wait for `before` (when it is there), send, then `after`. */
export interface Pass { before: Promise<void> | null; after(): void }

export function gate(w: BrowserWindow) {
  return (method: string, params: Record<string, unknown>, sessionId?: string): Pass | null => {
    const call = acting.getStore();
    if (!call) return null;
    const lease = call.lease;
    if (!lease || lease.window !== w.id) throw fail("no agent's call is open on this window", "ACCESS_REQUIRED");
    const named = typeof params.targetId === "string" ? params.targetId : null, tab = sessionId ? w.tabOfSession(sessionId) : named;
    if (sessionId && !tab) throw fail("this tab is gone", "NO_TAB");
    const check = () => {
      lease.check();
      if (!lease.actor.startsWith("plugin:") && !w.access()) throw fail("the user ended the access to this window", "ACCESS_ENDED");
      if (tab && control.isHidden(w.id, tab)) throw tabHidden();
    };
    check();
    if (tab && browserPage(w.tabs.get(tab)?.url ?? "") && !LEAVES.test(method)) throw fail("this is a page of the browser itself; agents can only open another address in it", "BROWSER_PAGE");
    // What concerns no tab shows at the one in front, unless the user hides that.
    const at = tab ?? w.shownTab();
    lease.touch(at);
    const input = tab !== null && method.startsWith("Input.");
    if (input) w.label.agentInput(tab, method, params);
    const shown = w.label.confirm(at);
    return {
      before: shown ? shown.then(check, error => { if (input) w.label.agentInputDone(tab); throw error; }) : null,
      after() { if (input) w.label.agentInputDone(tab); check(); },
    };
  };
}
