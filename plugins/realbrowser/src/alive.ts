/**
 * What keeps this plugin awake, and what may not be broken off. An open window only keeps it awake, and goes on over an update: `standing` (PKM 5.1.59; an older one
 * does not know the word and takes it for work). While something runs that would be lost, there is one ordinary execution beside it, for all windows.
 */
import type { PluginContext } from "@pkm/sdk";

const LEASE_MS = 60_000, LINGER_MS = 3000;
type Title = { en: string; "zh-hans": string };
type Held = { id: string; epoch: number };

/** For an open window. */
export async function standing(ctx: PluginContext, kind: string, input: unknown, leaseMs: number): Promise<Held> {
  const spec = { kind, input, start: true, leaseMs, standing: true, title: { en: "An open browser", "zh-hans": "打开着的浏览器" } satisfies Title };
  const { execution, lease } = await ctx.executions.create(spec as Parameters<PluginContext["executions"]["create"]>[0]);
  return { id: execution.id, epoch: lease!.epoch };
}

export class Work {
  private held: Promise<Held> | null = null;
  private idle: NodeJS.Timeout | null = null;
  private beat: NodeJS.Timeout | null = null;
  /** `what`: what runs now that an update would break off; null: nothing. */
  constructor(private readonly ctx: () => PluginContext, private readonly what: () => Title | null) {}

  /** Something may have begun or ended. */
  look() {
    const title = this.what();
    if (!title) { if (this.held && !this.idle) { this.idle = setTimeout(() => { this.idle = null; if (this.what()) return; void this.end(); }, LINGER_MS); this.idle.unref?.(); } return; }
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (this.held) return;
    const ctx = this.ctx(), spec = { kind: "realbrowser-work", input: {}, start: true, leaseMs: LEASE_MS, title };
    const held = this.held = ctx.executions.create(spec as Parameters<PluginContext["executions"]["create"]>[0]).then(c => ({ id: c.execution.id, epoch: c.lease!.epoch }));
    held.catch(() => { if (this.held === held) this.held = null; });
    this.beat = setInterval(() => { void held.then(h => ctx.executions.heartbeat(h.id, h.epoch, { leaseMs: LEASE_MS })).catch(() => undefined); this.look(); }, LEASE_MS / 4);
    this.beat.unref?.();
  }
  async end() {
    const held = this.held;
    this.held = null;
    if (this.idle) clearTimeout(this.idle);
    if (this.beat) clearInterval(this.beat);
    this.idle = this.beat = null;
    await held?.then(h => this.ctx().executions.update(h.id, h.epoch, { state: "succeeded", result: {} })).catch(() => undefined);
  }
}
