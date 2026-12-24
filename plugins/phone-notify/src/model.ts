/**
 * What pkm.phone-notify keeps in its store (the kernel's database; never a secret — keys live in the credential broker):
 * the settings, "My devices" (synced to the user's Mine machines), people (this machine only), rules, open invites,
 * the Activity history and the dedupe records of request ids.
 */
import type { PluginContext } from "@pkm/sdk";
import { type Level, isLevel, PUBLIC_SERVER } from "./bark.js";
import { type Window, validWindow } from "./limits.js";
import { DEFAULT_RULES, type RuleId, type RuleSetting } from "./rules.js";
import { isProvider, type ProviderId } from "./providers.js";

export type TargetKind = "mine" | "person";
export interface EncryptionMeta { algorithm: "aes128" | "aes192" | "aes256"; mode: "cbc" | "ecb" | "gcm" }

/** A phone (or iPad, Watch) with a push app (Bark today). */
export interface Target {
  id: string;
  kind: TargetKind;
  /** How pushes reach it (providers.ts); "bark" today. */
  provider: ProviderId;
  name: string;
  enabled: boolean;
  server: string;
  /** Bark end-to-end encryption of this device (its key and IV are in the credential broker). */
  encryption: EncryptionMeta | null;
  /** Hours this device only gets silent pushes (critical alerts still ring). */
  quiet: Window | null;
  /** People: the highest level anyone may use for them. */
  maxLevel: Level;
  /** People: who may notify them besides you — "agents" (agents, programs and plugins on this machine), "mine" (your other machines), "peer:<hostId>". */
  callers: string[];
  addedAt: number;
  /** Where it was bound (machine label). */
  addedOn: string;
  /** Last change: time and the machine (Host ID or "local") — last writer wins across your machines. */
  rev: number;
  revBy: string;
}

export interface Tombstone { id: string; rev: number; revBy: string }

export type CriticalPolicy = "ask" | "allow" | "never";
export type LinkStyle = "vscode" | "pkm" | "none";

export interface Config {
  /** Server for new devices and invites. */
  server: string;
  /** Agents, programs and other machines asking for a critical alert. */
  criticalFromCallers: CriticalPolicy;
  /** PKM's own rules may use critical (when a rule is set to it). */
  criticalFromPkm: boolean;
  /** Prefix of every push, e.g. "[Windows] …"; empty: this machine's Portal name, else its host name. */
  machineLabel: string;
  linkStyle: LinkStyle;
  /** The user's time zone (the view reports it) for quiet hours. */
  timeZone: string;
  /** Other machines (Host IDs) that may notify your own devices; your Mine machines always may. */
  mePeers: string[];
  /** Agents, programs and plugins on this machine may notify your own devices (non-critical). */
  localCallers: boolean;
  /** Language of pushes: "auto" follows PKM's language. */
  language: "auto" | "en" | "zh";
  /** Invite address host the user picked (one of this computer's addresses). */
  relayHost: string;
  testDeliveredAt: number | null;
}

export const DEFAULT_CONFIG: Config = {
  server: PUBLIC_SERVER, criticalFromCallers: "ask", criticalFromPkm: true, machineLabel: "", linkStyle: "vscode", timeZone: "",
  mePeers: [], localCallers: true, language: "auto", relayHost: "", testDeliveredAt: null,
};

export interface Invite { id: string; token: string; kind: TargetKind; name: string; server: string; createdAt: number; expiresAt: number; state: "open" | "used" | "cancelled"; targetId?: string }

export type ResultState = "delivered" | "partial" | "refused" | "failed";

export interface DeviceResult { id: string; name: string; state: "delivered" | "failed" | "skipped"; code?: number; message?: string; level?: Level }

export interface Receipt {
  state: ResultState;
  requestId: string | null;
  recipient: string;
  level: Level;
  devices: DeviceResult[];
  reason?: string;
  message: string;
  retryAfterMs?: number;
  approval?: string;
  duplicate?: boolean;
  at: number;
}

export interface HistoryEntry {
  at: number;
  source: string;
  caller: string;
  recipient: string;
  title: string;
  level: Level;
  state: ResultState | "held";
  message: string;
  machine: string;
}

const T = "t:", TOMB = "tomb:", INV = "inv:", HIST = "h:", DEDUPE = "dd:";
const MAX_HISTORY = 500;
/** Orders entries of the same millisecond (newest first). */
let seq = 0;

export class Model {
  constructor(private readonly ctx: PluginContext) {}

  async config(): Promise<Config> {
    return { ...DEFAULT_CONFIG, ...((await this.ctx.store.get<Partial<Config>>("config")).value ?? {}) };
  }
  async setConfig(patch: Partial<Config>): Promise<Config> {
    const next = { ...(await this.config()), ...patch };
    await this.ctx.store.commit({ changes: [{ key: "config", value: next }] });
    return next;
  }

  async rules(): Promise<Record<RuleId, RuleSetting>> {
    const saved = (await this.ctx.store.get<Partial<Record<RuleId, RuleSetting>>>("rules")).value ?? {};
    const out = {} as Record<RuleId, RuleSetting>;
    for (const [id, def] of Object.entries(DEFAULT_RULES) as Array<[RuleId, RuleSetting]>) out[id] = { ...def, ...(saved[id] ?? {}) };
    return out;
  }
  async setRule(id: RuleId, setting: RuleSetting): Promise<void> {
    const saved = (await this.ctx.store.get<Partial<Record<RuleId, RuleSetting>>>("rules")).value ?? {};
    await this.ctx.store.commit({ changes: [{ key: "rules", value: { ...saved, [id]: setting } }] });
  }

  private async listAll<V>(prefix: string): Promise<Array<{ key: string; value: V }>> {
    const out: Array<{ key: string; value: V }> = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.ctx.store.list<V>({ prefix, limit: 500, ...(after ? { after } : {}) });
      out.push(...page.entries.map(e => ({ key: e.key, value: e.value })));
      if (!page.next) return out;
      after = page.next;
    }
  }

  async targets(kind?: TargetKind): Promise<Target[]> {
    return (await this.listAll<Target>(T)).map(e => normalizeTarget(e.value)).filter(t => !kind || t.kind === kind).sort((a, b) => a.addedAt - b.addedAt);
  }
  async target(id: string): Promise<Target | null> {
    const v = (await this.ctx.store.get<Target>(T + id)).value;
    return v ? normalizeTarget(v) : null;
  }
  async putTarget(t: Target): Promise<void> {
    await this.ctx.store.commit({ changes: [{ key: T + t.id, value: t }, { key: TOMB + t.id, value: null }], events: [{ topic: "phone-notify.changed", payload: { target: t.id } }] });
  }
  async removeTarget(id: string, tomb?: Tombstone): Promise<void> {
    await this.ctx.store.commit({ changes: [{ key: T + id, value: null }, ...(tomb ? [{ key: TOMB + id, value: tomb }] : [])], events: [{ topic: "phone-notify.changed", payload: { target: id, removed: true } }] });
  }
  async tombstones(): Promise<Tombstone[]> { return (await this.listAll<Tombstone>(TOMB)).map(e => e.value); }
  async tombstone(id: string): Promise<Tombstone | null> { return (await this.ctx.store.get<Tombstone>(TOMB + id)).value ?? null; }

  async invites(): Promise<Invite[]> { return (await this.listAll<Invite>(INV)).map(e => e.value).sort((a, b) => b.createdAt - a.createdAt); }
  async invite(token: string): Promise<Invite | null> { return (await this.ctx.store.get<Invite>(INV + token)).value ?? null; }
  async putInvite(i: Invite): Promise<void> { await this.ctx.store.commit({ changes: [{ key: INV + i.token, value: i }], events: [{ topic: "phone-notify.changed", payload: { invite: i.id } }] }); }
  async dropInvite(token: string): Promise<void> { await this.ctx.store.commit({ changes: [{ key: INV + token, value: null }] }); }

  /** Newest first (keys sort by inverted time). */
  async history(limit = 100): Promise<HistoryEntry[]> {
    const page = await this.ctx.store.list<HistoryEntry>({ prefix: HIST, limit: Math.min(Math.max(1, limit), MAX_HISTORY) });
    return page.entries.map(e => e.value);
  }
  async addHistory(entry: HistoryEntry): Promise<void> {
    seq = (seq + 1) % 1_000_000;
    const key = `${HIST}${String(9_999_999_999_999 - entry.at).padStart(13, "0")}:${String(999_999 - seq).padStart(6, "0")}${Math.random().toString(36).slice(2, 6)}`;
    await this.ctx.store.commit({ changes: [{ key, value: entry }], events: [{ topic: "phone-notify.sent", payload: { at: entry.at, state: entry.state, source: entry.source } }] });
  }
  async pruneHistory(): Promise<void> {
    const all = await this.listAll<HistoryEntry>(HIST);
    const drop = all.slice(MAX_HISTORY).map(e => ({ key: e.key, value: null }));
    for (let i = 0; i < drop.length; i += 500) await this.ctx.store.commit({ changes: drop.slice(i, i + 500) });
  }

  async dedupe(scope: string): Promise<Receipt | null> {
    const v = (await this.ctx.store.get<{ receipt: Receipt; at: number }>(DEDUPE + scope)).value;
    return v && v.at > Date.now() - 86_400_000 ? v.receipt : null;
  }
  async remember(scope: string, receipt: Receipt): Promise<void> {
    await this.ctx.store.commit({ changes: [{ key: DEDUPE + scope, value: { receipt, at: Date.now() } }] });
  }
  async pruneDedupe(): Promise<void> {
    const cutoff = Date.now() - 86_400_000;
    const old = (await this.listAll<{ at: number }>(DEDUPE)).filter(e => e.value.at < cutoff).map(e => ({ key: e.key, value: null }));
    for (let i = 0; i < old.length; i += 500) await this.ctx.store.commit({ changes: old.slice(i, i + 500) });
  }
}

export function normalizeTarget(t: Partial<Target>): Target {
  return {
    id: String(t.id), kind: t.kind === "person" ? "person" : "mine", provider: isProvider(t.provider) ? t.provider : "bark", name: String(t.name ?? "Phone"), enabled: t.enabled !== false,
    server: String(t.server ?? PUBLIC_SERVER), encryption: t.encryption ?? null, quiet: validWindow(t.quiet) ? t.quiet : null,
    maxLevel: isLevel(t.maxLevel) ? t.maxLevel : t.kind === "person" ? "active" : "critical",
    callers: Array.isArray(t.callers) ? t.callers.filter((c): c is string => typeof c === "string").slice(0, 32) : [],
    addedAt: Number(t.addedAt ?? 0), addedOn: String(t.addedOn ?? ""), rev: Number(t.rev ?? 0), revBy: String(t.revBy ?? "local"),
  };
}

export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
