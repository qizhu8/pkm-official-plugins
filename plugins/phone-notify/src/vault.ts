/**
 * The device secrets (Bark device keys and per-device encryption keys) live in ONE credential of PKM's credential broker
 * (`pkm.credentials`, kind token, scoped to the Bark servers' hosts), never in this plugin's files, store, logs or
 * events. One credential means one consent: the first use asks the user once (Activity › Approvals); after that this
 * plugin reads it back with `inject` (first-party plugins only) and keeps it in memory while it runs.
 */
import type { PluginContext } from "@pkm/sdk";

export interface DeviceSecret { key: string; enc?: { key: string; iv?: string } }
export interface VaultData { v: 1; keys: Record<string, DeviceSecret> }
export type VaultState = { state: "ready" } | { state: "empty" } | { state: "locked"; approval: string } | { state: "unavailable"; message: string };

const NAME = "Phone notifications";
const REQUESTER = "plugin:pkm.phone-notify";
const META = "vault";

interface VaultMeta { credential: string; domains: string[] }

export class Vault {
  private data: VaultData | null = null;
  private pending: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly ctx: PluginContext) {}

  private meta = async () => (await this.ctx.store.get<VaultMeta>(META)).value ?? null;

  /** Every secret value, for redaction. */
  secrets(): string[] {
    if (!this.data) return [];
    return Object.values(this.data.keys).flatMap(s => [s.key, s.enc?.key ?? "", s.enc?.iv ?? ""]).filter(Boolean);
  }

  /** Whether the keys can be used now; asks for the user's consent once (a pending approval) when needed. */
  async state(): Promise<VaultState> {
    try { await this.load(); return this.data && Object.keys(this.data.keys).length ? { state: "ready" } : { state: "empty" }; }
    catch (error) {
      if (this.pending) return { state: "locked", approval: this.pending };
      return { state: "unavailable", message: (error as Error).message };
    }
  }

  /** The keys (loaded once per run). Throws `keys-locked` while the user's consent is pending. */
  async load(): Promise<VaultData> {
    if (this.data) return this.data;
    const meta = await this.meta();
    if (!meta) return (this.data = { v: 1, keys: {} });
    const r = await this.ctx.call<{ state: string; value?: string; approval?: { id: string } }>("pkm.credentials", "inject",
      { credential: meta.credential, requester: REQUESTER, domain: meta.domains[0], field: "token" });
    if (r.state === "approval-required") {
      this.pending = r.approval?.id ?? "?";
      throw Object.assign(new Error(`keys-locked: PKM asks you once to let phone notifications use the Bark keys (approval ${this.pending}, Activity › Approvals)`), { reason: "keys-locked" });
    }
    this.pending = null;
    const parsed = JSON.parse(r.value ?? "{}") as VaultData;
    this.data = parsed?.v === 1 && parsed.keys && typeof parsed.keys === "object" ? parsed : { v: 1, keys: {} };
    return this.data;
  }

  get(id: string): DeviceSecret | undefined { return this.data?.keys[id]; }

  /** Changes the keys (one change at a time); `domains`: every server host in use. */
  update(change: (keys: Record<string, DeviceSecret>) => void, domains: string[]): Promise<void> {
    const run = this.queue.then(async () => {
      const data = await this.load();
      const next: VaultData = { v: 1, keys: { ...data.keys } };
      change(next.keys);
      const fresh = await this.save(next, domains);
      this.data = next;
      // A new credential needs the user's consent before its first use: ask now, while the user is setting it up, so
      // pushes never stop later (e.g. at night, after PKM restarted) waiting for an approval nobody saw.
      if (fresh) { this.data = null; await this.load().catch(() => undefined); }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** True when it created a new credential. */
  private async save(data: VaultData, domains: string[]): Promise<boolean> {
    const want = [...new Set(domains.map(d => d.toLowerCase()))].sort();
    const meta = await this.meta();
    const token = JSON.stringify(data);
    if (meta && want.every(d => meta.domains.includes(d))) {
      await this.ctx.call("pkm.credentials", "rotate", { id: meta.credential, secret: { token } });
      return false;
    }
    // A new server host: the broker only changes a credential's scope for the user, so this plugin replaces its own
    // credential (and the next use asks the user once again).
    const domainsNext = [...new Set([...(meta?.domains ?? []), ...want])].sort();
    if (!domainsNext.length) domainsNext.push("api.day.app");
    const created = await this.ctx.call<{ credential: { id: string } }>("pkm.credentials", "create", {
      name: NAME, kind: "token", secret: { token }, scope: { domains: domainsNext, requesters: [`${REQUESTER} via pkm.phone-notify`] } });
    await this.ctx.store.commit({ changes: [{ key: META, value: { credential: created.credential.id, domains: domainsNext } satisfies VaultMeta }] });
    if (meta) await this.ctx.call("pkm.credentials", "delete", { id: meta.credential }).catch(() => undefined);
    this.pending = null;
    return true;
  }

  /** Forget the cached keys (after another process changed them, or for tests). */
  reset(): void { this.data = null; }
}
