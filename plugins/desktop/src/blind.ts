/**
 * Tabs the user hides from agents in Real Browser. Desktop Control is no way around it: while a window shows such a tab it is
 * black in every picture, not in any element list, and gets no click and no key (the helper refuses it, core/policy.rs).
 * Real Browser says which windows; when it is installed and does not say it, all of its windows count as hidden.
 */
import type { PluginContext } from "@pkm/sdk";
import type { HelperLink } from "./link.js";
import { noProvider, WEB } from "./web.js";

export const HIDDEN_TAB = "hidden-tab";
const ANSWER_MS = 500;

export class Blind {
  private pids: number[] = [];
  constructor(private readonly ctx: PluginContext, private readonly link: HelperLink) {}

  /** Tells the helper which windows are hidden now. True: one more than when the last look began, so what was read is not used. */
  async more(): Promise<boolean> {
    // An older helper, or no browser of Real Browser on the screen: nobody has to be asked.
    const { pids: open = [] } = await this.link.request<{ pids?: number[] }>("browsers", {}, 3000).catch(() => ({ pids: [] as number[] }));
    const now = open.length ? await this.hidden(open) : [], before = this.pids;
    if (now.length !== before.length || now.some(p => !before.includes(p))) await this.link.request("blind", { pids: now }, 3000);
    this.pids = now;
    return now.some(p => !before.includes(p));
  }

  private async hidden(open: number[]): Promise<number[]> {
    try {
      const { windows } = await this.ctx.call<{ windows: Array<{ pid: number; hidden: boolean }> }>(WEB, "blind", {}, { deadlineMs: ANSWER_MS });
      const known = new Set(windows.map(w => w.pid));
      return [...new Set([...open.filter(p => !known.has(p)), ...windows.filter(w => w.hidden).map(w => w.pid)])];
    } catch (error) {
      // Not installed, or turned off: then nothing can be hidden with it.
      if (noProvider(error) && !(await this.ctx.providers("pkm.realbrowser").then(r => r.providers.length > 0, () => false))) return [];
      return open;
    }
  }
}
