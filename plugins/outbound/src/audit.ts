/**
 * Audit trail kept in the plugin's own store: every record is committed together with a durable event (one kernel
 * transaction), so the event log and the queryable trail never disagree. Old records are pruned in batches.
 */
import type { PluginContext } from "@pkm/sdk";

export const AUDIT_PREFIX = "audit:";
const MAX_RECORDS = 5000;
const PRUNE_BATCH = 500;
let seq = 0;
const counter = { n: 0 };

export interface AuditRecord { at: number; action: string; [k: string]: unknown }

export const auditKey = (at: number) => `${AUDIT_PREFIX}${String(at).padStart(15, "0")}:${String(++seq % 1e6).padStart(6, "0")}:${Math.random().toString(36).slice(2, 8)}`;

/** Commit `changes` plus one audit record and its event atomically. */
export async function commitAudited(context: PluginContext, record: AuditRecord, topic: string,
  changes: Array<{ key: string; value: unknown }> = [], operationId?: string) {
  const result = await context.store.commit({ operationId, changes: [...changes, { key: auditKey(record.at), value: record }], events: [{ topic, payload: record }] });
  if (!result.replayed && ++counter.n % PRUNE_BATCH === 0) await prune(context).catch(e => context.log.warn(`audit prune failed: ${(e as Error).message}`));
  return result;
}

async function prune(context: PluginContext) {
  const keys: string[] = [];
  let after: string | undefined;
  do {
    const page = await context.store.list({ prefix: AUDIT_PREFIX, after, limit: 1000 });
    keys.push(...page.entries.map(e => e.key));
    after = page.next ?? undefined;
  } while (after);
  const drop = keys.slice(0, Math.max(0, keys.length - MAX_RECORDS));
  for (let i = 0; i < drop.length; i += 1000) await context.store.commit({ changes: drop.slice(i, i + 1000).map(key => ({ key, value: null })) });
}

/** Newest first, optionally filtered. */
export async function readAudit(context: PluginContext, filter: (r: AuditRecord) => boolean = () => true, limit = 100) {
  const all: AuditRecord[] = [];
  let after: string | undefined;
  do {
    const page = await context.store.list<AuditRecord>({ prefix: AUDIT_PREFIX, after, limit: 1000 });
    all.push(...page.entries.map(e => e.value));
    after = page.next ?? undefined;
  } while (after);
  return all.filter(filter).reverse().slice(0, Math.max(1, Math.min(1000, limit)));
}
