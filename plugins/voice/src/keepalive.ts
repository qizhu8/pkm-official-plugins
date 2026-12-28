/**
 * Keeps the plugin process running while it holds live connections: the kernel stops idle plugins, but never one
 * that holds an execution lease. One `kind` execution per process; it ends when the connections close, and a lost
 * lease (crash, kernel restart) fails it (`recovery: "fail"`) — the call is over then.
 *
 * The same file is in PKM (plugins/portal-network and plugins/chatroom); plugins never import each other.
 */
import { randomUUID } from "node:crypto";
import type { PluginContext } from "@pkm/sdk";

const LEASE_MS = 60_000;

export class KeepAlive {
  private held?: { id: string; epoch: number; timer: NodeJS.Timeout };
  private pending?: Promise<void>;

  constructor(private readonly context: PluginContext, private readonly kind: string) {}

  get holding(): boolean { return !!this.held; }

  hold(): Promise<void> {
    if (this.held) return Promise.resolve();
    this.pending ??= (async () => {
      try {
        const { execution, lease } = await this.context.executions.create({ kind: this.kind, start: true, leaseMs: LEASE_MS, recovery: "fail",
          operationId: `${this.kind}:${randomUUID()}` });
        if (!lease) return;
        const timer = setInterval(() => {
          if (!this.held) return;
          void this.context.executions.heartbeat(execution.id, lease.epoch, { leaseMs: LEASE_MS }).catch(error => this.context.log.warn(`${this.kind} heartbeat: ${String(error)}`));
        }, LEASE_MS / 3);
        timer.unref?.();
        this.held = { id: execution.id, epoch: lease.epoch, timer };
      } catch (error) { this.context.log.warn(`${this.kind}: could not hold a lease: ${String(error)}`); }
      finally { this.pending = undefined; }
    })();
    return this.pending;
  }

  async release(): Promise<void> {
    await this.pending;
    const held = this.held;
    if (!held) return;
    this.held = undefined;
    clearInterval(held.timer);
    await this.context.executions.update(held.id, held.epoch, { state: "succeeded" }).catch(error => this.context.log.warn(`${this.kind} release: ${String(error)}`));
  }
}
