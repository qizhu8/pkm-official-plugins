/**
 * What the user allowed an agent for a task, for a time, or altogether (PKM 5.1.44, kernel 0.4.0). The kernel keeps it, belongs to
 * one agent, and is asked at every call; nothing of it is kept here but what has to stop when it ends. An older PKM knows none of
 * this: then only the grants of this plugin count, as before.
 */
import type { PluginContext } from "@pkm/sdk";
import type { By, Permit } from "./control.js";

export type Covered = { by: By } | null;
interface Decision { decision: string; reasons?: string[] }

export class Permissions {
  private known: boolean | null = null;
  /** Permissions that are paused, over, or that the user stopped here (`<identity> <by>`). */
  private readonly over = new Set<string>();
  private readonly stopped = new Set<string>();
  constructor(private readonly ctx: () => PluginContext) {}

  /** Whether this PKM keeps permissions. */
  async available(): Promise<boolean> {
    if (this.known !== null) return this.known;
    try { await this.ctx().call("pkm.permissions", "task.status", {}, { deadlineMs: 5000 }); return this.known = true; }
    catch (error) {
      if (/has no method|no enabled plugin provides|not declared|does not provide/i.test((error as Error).message)) return this.known = false;
      // It answered, only not for this caller.
      if ((error as { reason?: string }).reason === "no-session" || /cannot tell this agent/.test((error as Error).message)) return this.known = true;
      return false;
    }
  }

  /** Whether the asker of this call may do exactly this. Asks nobody. */
  async covers(action: string, resource: string, args: Record<string, unknown>): Promise<Covered> {
    if (!await this.available()) return null;
    const d = await this.ctx().call<Decision>("pkm.authorize", "check", { action, resource, readOnly: false, arguments: args }, { deadlineMs: 5000 }).catch(() => null);
    if (d?.decision !== "allow") return null;
    return { by: byOf(d.reasons) };
  }

  /** The user stopped agents in this browser: a permission that goes on elsewhere does not count here until they allow it again. */
  stopHere(identity: string, by: By) { this.stopped.add(`${identity} ${by}`); }
  goOn(identity: string) { for (const k of this.stopped) if (k.startsWith(`${identity} `)) this.stopped.delete(k); }
  stoppedHere(identity: string, by: By) { return this.stopped.has(`${identity} ${by}`); }

  permit(identity: string, by: By): Permit { return { by, holds: () => !this.over.has(by) && !this.stoppedHere(identity, by) }; }

  /** What this plugin itself keeps for a while because the user said yes to an agent: taken back with everything else of that agent. */
  private kept: Array<{ asker: string; undo(): void }> = [];
  keeps(asker: string | undefined, undo: () => void) { if (asker) { this.kept.push({ asker, undo }); if (this.kept.length > 500) this.kept.shift()!.undo(); } }

  /** `pkm.permission.changed`. By what is over now, or null when it runs. */
  changed(e: { id?: unknown; state?: unknown; asker?: unknown }): By | null {
    const by = `permission:${String(e.id)}` as By;
    if (e.state === "running" || e.state === "all") { this.over.delete(by); return null; }
    const theirs = this.kept.filter(k => k.asker === e.asker);
    this.kept = this.kept.filter(k => k.asker !== e.asker);
    for (const k of theirs) k.undo();
    this.over.add(by);
    if (this.over.size > 500) this.over.delete(this.over.values().next().value!);
    return by;
  }
}

/** Which permission a decision comes from. A rule of the user's has no end that is told. */
export function byOf(reasons: string[] | undefined): By {
  const text = (reasons ?? []).join("\n"), id = /within permission (\S+)/.exec(text)?.[1];
  return id ? `permission:${id}` : /everything is allowed on this computer/.test(text) ? "permission:all" : "rule";
}
/** The user said yes to this one question, and to nothing longer. */
export const onlyThis = (d: { reasons?: string[] }) => (d.reasons ?? []).some(r => r.startsWith("approved by receipt"));
