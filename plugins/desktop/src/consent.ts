/**
 * The kernel's permission for a whole task (`pkm.permissions` task.*, kernel 0.4.0): who gave the job, its lines, the review
 * before each submit, and passing on the user's click on this plugin's own card. Older kernels do not have it: then `null`,
 * and the task asks with approvals of its own as before (desktop.ts).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { CallOptions, PluginContext } from "@pkm/sdk";

/** A click on the screen is the user's, not part of the agent's call that began the task: called from outside of it. */
const outside = AsyncLocalStorage.snapshot();
const API = "pkm.permissions";
export interface Line { action: string; resource: string; with?: Record<string, unknown>; times?: number; askEach?: boolean }
export interface Asked { state: "asked" | "allowed"; approval?: string; version?: string; rest?: boolean }

export class Consent {
  /** The privilege `approvals.screen` is there: a click on the card decides the request itself. */
  private screen = true;
  private constructor(private readonly ctx: PluginContext, private readonly who: { asker: string } | { session: { id: string; name: string } }) {}

  /** For a job of PKM's Jobs: the permission is the job's own. */
  static forJob(ctx: PluginContext, session: { id: string; name: string }) { return new Consent(ctx, { session }); }

  /** Only while the agent's own call is served: the kernel says who asks. */
  static async of(ctx: PluginContext): Promise<Consent | null> {
    const r = await ctx.call<{ asker?: string }>(API, "task.asker", {}, { deadlineMs: 5000 }).catch(() => null);
    return r?.asker ? new Consent(ctx, { asker: r.asker }) : null;
  }
  private call<T>(method: string, params: Record<string, unknown>, options: CallOptions = { deadlineMs: 10_000 }) { return this.ctx.call<T>(API, method, { ...this.who, ...params }, options); }

  /** `execution`: the permission ends with it. */
  async job(goal: string, lines: Line[], execution?: string): Promise<Asked> {
    const r = await this.call<Asked>("task.request", { goal: goal.slice(0, 500), lines, prefer: "task", ...(execution ? { execution } : {}) });
    return r.approval && !r.version ? { ...r, version: await this.version(r.approval) } : r;
  }
  private async version(id: string) { return (await this.ctx.call<{ version?: string }>("pkm.approvals", "get", { id }, { deadlineMs: 5000 })).version; }

  review(line: Line, values: Array<{ label: string; value: string }>, more: { title?: string; index?: number; of?: number; timeoutMs?: number }) { return this.call<Asked>("task.review", { line, values, ...more }); }

  /** The user's click in PKM, while it is served. */
  async clicked(q: Asked, answer: "once" | "rest" | "deny"): Promise<boolean> {
    return this.ctx.call(API, "task.answer", { approval: q.approval, version: q.version, answer }, { deadlineMs: 5000 }).then(() => true, (error: Error) => { this.ctx.log.warn(`passing on the user's click: ${error.message}`); return false; });
  }

  /** The user's click on the card. False: this kernel or this installation cannot take it, and the request has to be withdrawn. */
  async answer(q: Asked, answer: "once" | "rest" | "deny"): Promise<boolean> {
    if (!this.screen || !q.approval) return false;
    try {
      await outside(() => this.ctx.call(API, "task.answer", { approval: q.approval, version: q.version, answer, screen: true }, { deadlineMs: 5000 }));
      return true;
    } catch (error) {
      const e = error as Error & { reason?: string };
      if (e.reason === "privilege-required" || /privilege/.test(e.message)) this.screen = false;
      // Some requests are answered in PKM only.
      else if (e.reason !== "local-only") this.ctx.log.warn(`passing on the user's answer: ${e.message}`);
      return false;
    }
  }
}
