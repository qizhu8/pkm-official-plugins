/** The user's own clicks and keys in a tab PKM works in: then it is his, at once. (job.ts has the same for jobs, with more.) */
import { asPkm } from "./acting.js";
import type { CdpEvent } from "./cdp.js";
import { userWatch } from "./jobpage.js";
import type { BrowserWindow } from "./window.js";

const WORLD = "pkm-touch";
export class Touch {
  private off: (() => void) | null = null;
  private script: string | undefined;
  /** Keys PKM presses itself now. */
  private own = new Map<string, number>();
  private constructor(private readonly w: BrowserWindow, private readonly session: string, private readonly reason: string) {}

  static async on(w: BrowserWindow, tab: string, touched: () => void): Promise<Touch> {
    const session = w.sessionOf(tab).sessionId, t = new Touch(w, session, `touch:${tab}`), send = <T = any>(m: string, p: Record<string, unknown> = {}) => asPkm(() => w.cdp.send<T>(m, p, session, 5000));
    const listen = async () => {
      const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: tab, worldName: WORLD });
      await send("Runtime.addBinding", { name: "pkmUser", executionContextId });
      await send("Runtime.evaluate", { contextId: executionContextId, expression: `(${userWatch.toString()})().flush()` });
    };
    t.off = w.cdp.on((e: CdpEvent) => {
      if (e.sessionId !== session) return;
      if (e.method === "Page.frameNavigated" && !e.params.frame.parentId) void listen().catch(() => undefined);
      else if (e.method === "Runtime.bindingCalled" && e.params.name === "pkmUser") {
        let what: { key?: string; frame?: boolean }; try { what = JSON.parse(e.params.payload); } catch { return; }
        if (what.key !== undefined && (t.own.get(what.key) ?? 0) > Date.now()) return;
        // The focus going into a frame happens by itself while a page loads.
        if (!what.frame) touched();
      }
    });
    w.hold("Page", t.reason);
    const [s] = await Promise.all([send("Page.addScriptToEvaluateOnNewDocument", { source: `(${userWatch.toString()})()`, worldName: WORLD }), listen()]);
    t.script = s.identifier;
    return t;
  }
  presses(key: string) { this.own.set(key, Date.now() + 2000); }
  end() {
    this.off?.();
    this.off = null;
    if (this.script && this.w.alive) void asPkm(() => this.w.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: this.script }, this.session, 3000)).catch(() => undefined);
    this.w.release("Page", this.reason);
  }
}
