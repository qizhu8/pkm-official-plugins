/**
 * pkm.outbound — policy for speaking externally on someone's behalf (Teams messages, mail, posts …).
 *
 * - Drafting is free (within the caller's delegation); sending passes the kernel's decision point
 *   (`pkm.authorize.check`, which also asks every `pkm.policy` provider): an allow rule lets it through, otherwise the
 *   user approves the exact message (the approval is bound to its arguments hash and consumed once).
 * - Per provider/channel rate limits.
 * - A send whose outcome is unknown (timeout, crash, lost connection) is never retried automatically: it stays
 *   `unknown` until `reconcile` asks the channel (`status` by idempotency key) or the user resolves it.
 * - Every step is audited (store + durable `pkm.outbound.*` events). Message content is not copied into events.
 *
 * Delivery goes through `pkm.channel` v1 (multi-provider; one provider per connector):
 *   send   { channel, to, subject?, content, idempotencyKey, actor, onBehalfOf } → { messageId }
 *          errors: `rejected` = nothing was sent; `failed` = the provider ran and is sure nothing was sent
 *   status { channel, idempotencyKey } → { state: "sent" | "not-sent" | "unknown", messageId? }
 */
import { definePlugin, PkmCallError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { commitAudited, readAudit } from "./audit.js";
import { actorOf, type Approval } from "./s1.js";

export type State = "draft" | "awaiting-approval" | "sending" | "sent" | "unknown" | "failed" | "denied" | "discarded";
export interface Message {
  id: string; state: State;
  provider: string; channel: string; to: string[]; subject?: string; content: string;
  /** Who drafted it, for whom, from which plugin. */
  actor: string; onBehalfOf: string | null; plugin: string | null;
  executionId: string | null;
  createdAt: number; updatedAt: number;
  approvalId?: string; attempt: number; idempotencyKey?: string; messageId?: string;
  error?: string; decision?: { decision: string; reasons: string[] };
  sentAt?: number; sentBy?: string;
}
export interface Limits { perMinute: number; perHour: number; perDay: number }
export const DEFAULT_LIMITS: Limits = { perMinute: 5, perHour: 60, perDay: 300 };
const WINDOWS: Array<[keyof Limits, number]> = [["perMinute", 60_000], ["perHour", 3_600_000], ["perDay", 86_400_000]];
const MAX_CONTENT = 256 * 1024;
const CHANNEL = "pkm.channel";

const fail = (message: string) => new Error(message);
const now = () => Date.now();
const ident = /^[A-Za-z0-9._:@/-]{1,200}$/;

/** One pipeline at a time per key (message, rate bucket): JS interleaves at every await. */
const queues = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tail = next.catch(() => undefined);
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return next;
}

async function load(context: PluginContext, id: unknown): Promise<Message> {
  if (typeof id !== "string") throw fail("message id is required");
  const m = (await context.store.get<Message>(`msg:${id}`)).value;
  if (!m) throw fail(`no message ${id}`);
  return m;
}

async function save(context: PluginContext, m: Message, action: string, extra: Record<string, unknown> = {}, more: Array<{ key: string; value: unknown }> = []) {
  m.updatedAt = now();
  await commitAudited(context, { at: m.updatedAt, action, message: m.id, state: m.state, provider: m.provider, channel: m.channel, to: m.to,
    actor: m.actor, onBehalfOf: m.onBehalfOf, ...extra }, `pkm.outbound.${action}`, [{ key: `msg:${m.id}`, value: m }, ...more]);
  return m;
}

const bucket = (m: Pick<Message, "provider" | "channel">) => `${m.provider}/${m.channel}`;
async function limitsFor(context: PluginContext, key: string): Promise<Limits> {
  return { ...DEFAULT_LIMITS, ...((await context.store.get<Partial<Limits>>("limits:*")).value ?? {}), ...((await context.store.get<Partial<Limits>>(`limits:${key}`)).value ?? {}) };
}
/** Sends within the last day; null when another send would exceed a limit (with the wait). */
async function rateCheck(context: PluginContext, key: string) {
  const limits = await limitsFor(context, key);
  const t = now();
  const sent = ((await context.store.get<number[]>(`rate:${key}`)).value ?? []).filter(x => x > t - 86_400_000);
  for (const [name, ms] of WINDOWS) {
    const inWindow = sent.filter(x => x > t - ms);
    if (inWindow.length >= limits[name]) return { ok: false as const, limit: name, max: limits[name], retryAfterMs: inWindow[inWindow.length - limits[name]] + ms - t, sent };
  }
  return { ok: true as const, sent };
}

/** May the caller act for the message's principal? Users always; agents need a delegation with `scope`. */
function mayActFor(call: CallInfo, onBehalfOf: string | null, scope: "draft" | "send-as-user") {
  const who = actorOf(call);
  if (onBehalfOf === null) return;
  if (who.actor === onBehalfOf || (call.caller === null && who.actor === "user:local")) return;
  if (who.onBehalfOf === onBehalfOf && who.scopes?.includes(scope)) return;
  throw new PkmCallError("rejected", `${who.actor} may not ${scope === "draft" ? "draft" : "send"} for ${onBehalfOf}: needs a delegation with scope ${scope}`, "delegation-scope");
}

async function draft(params: any, context: PluginContext, call: CallInfo) {
  const who = actorOf(call);
  const { provider, channel, subject, content, operationId, executionId } = params ?? {};
  const to = typeof params?.to === "string" ? [params.to] : params?.to;
  if (typeof provider !== "string" || !ident.test(provider)) throw fail(`provider: the ${CHANNEL} provider plugin id`);
  if (typeof channel !== "string" || !ident.test(channel)) throw fail("channel: the provider's channel id (chat, conversation, mailbox …)");
  if (!Array.isArray(to) || !to.length || to.length > 100 || !to.every((x: unknown) => typeof x === "string" && x.length <= 320)) throw fail("to: one or up to 100 recipients");
  if (typeof content !== "string" || !content.length || Buffer.byteLength(content) > MAX_CONTENT) throw fail("content: 1 byte to 256 KiB of text");
  if (subject !== undefined && (typeof subject !== "string" || subject.length > 1000)) throw fail("subject: up to 1000 characters");
  const onBehalfOf = who.onBehalfOf ?? (who.actor.startsWith("user:") ? who.actor : null);
  mayActFor(call, onBehalfOf, "draft");
  const providers = (await context.providers(CHANNEL)).providers.map(p => p.plugin);
  if (!providers.includes(provider)) throw fail(`${provider} does not provide ${CHANNEL} (providers: ${providers.join(", ") || "none"})`);
  const opKey = typeof operationId === "string" ? `op:${call.caller ?? "client"}:${operationId}` : null;
  if (opKey) {
    const known = (await context.store.get<string>(opKey)).value;
    if (known) return { message: await load(context, known), duplicate: true };
  }
  const id = `m-${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const m: Message = { id, state: "draft", provider, channel, to, ...(subject ? { subject } : {}), content, actor: who.actor, onBehalfOf, plugin: call.caller,
    executionId: typeof executionId === "string" ? executionId : null, createdAt: now(), updatedAt: now(), attempt: 0 };
  await save(context, m, "drafted", {}, opKey ? [{ key: opKey, value: id }] : []);
  return { message: m, duplicate: false };
}

/** The bound arguments of a send: approving them approves exactly this message. */
const boundArgs = (m: Message) => ({ message: m.id, provider: m.provider, channel: m.channel, to: m.to, subject: m.subject ?? null, content: m.content, onBehalfOf: m.onBehalfOf });

async function send(params: any, context: PluginContext, call: CallInfo) {
  const id = params?.id;
  return serial(`msg:${id}`, async () => {
    const m = await load(context, id);
    const who = actorOf(call);
    switch (m.state) {
      case "sent": return { message: m };
      case "sending": case "unknown": throw new PkmCallError("rejected", `message ${m.id}: the last send's outcome is unknown; reconcile it first (never resent blindly)`, "reconcile-first");
      case "denied": case "discarded": throw fail(`message ${m.id} is ${m.state}`);
      case "awaiting-approval": {
        const a = await context.call<Approval>("pkm.approvals", "get", { id: m.approvalId });
        if (a.state === "pending") return { message: m, approval: a };
        if (a.state !== "approved") { m.state = "denied"; m.error = `approval ${a.state}`; return { message: await save(context, m, "denied", { approval: a.id, by: a.decidedBy }) }; }
        break;
      }
    }
    if (m.state !== "awaiting-approval") mayActFor(call, m.onBehalfOf, "send-as-user");
    return deliver(context, m, who.actor, call.caller === null && who.actor === "user:local");
  });
}

/** Authorize, rate-limit and hand to the channel. `byUser`: the local user pressed send (their own approval). */
async function deliver(context: PluginContext, m: Message, by: string, byUser: boolean) {
  return serial(`rate:${bucket(m)}`, async () => {
    const rate = await rateCheck(context, bucket(m));
    if (!rate.ok) {
      await commitAudited(context, { at: now(), action: "rate-limited", message: m.id, provider: m.provider, channel: m.channel, limit: rate.limit, max: rate.max }, "pkm.outbound.rate-limited");
      throw new PkmCallError("rejected", `rate-limited: ${bucket(m)} allows ${rate.max} sends ${rate.limit.replace("per", "per ").toLowerCase()}; retry in ${Math.ceil(rate.retryAfterMs / 1000)} s`, "rate-limited");
    }
    const check = await context.call<{ decision: "allow" | "deny" | "approval-required"; reasons: string[]; approval?: Approval }>("pkm.authorize", "check", {
      // The agent's execution goes in details: an approval's executionId must be one this plugin owns.
      action: "outbound.send", resource: bucket(m), readOnly: false, arguments: boundArgs(m), ...(m.approvalId ? { approval: m.approvalId } : {}),
      details: { actor: m.actor, onBehalfOf: m.onBehalfOf, plugin: m.plugin, channel: m.channel, to: m.to, domains: domainsOf(m.to), executionId: m.executionId },
      ...(byUser ? {} : { request: { title: `Send as ${m.onBehalfOf ?? m.actor} to ${m.to.join(", ")} via ${bucket(m)}`, detail: { ...boundArgs(m), actor: m.actor } } }),
    });
    m.decision = { decision: check.decision, reasons: check.reasons };
    if (check.decision === "deny") { m.state = "denied"; m.error = check.reasons.join("; "); return { message: await save(context, m, "denied", { by }) }; }
    if (check.decision === "approval-required" && !byUser) {
      if (!check.approval) throw fail("the kernel required an approval but created none");
      m.state = "awaiting-approval"; m.approvalId = check.approval.id;
      return { message: await save(context, m, "awaiting-approval", { approval: check.approval.id }), approval: check.approval };
    }
    // Record the attempt before handing it over: a crash from here on leaves `sending`, which reads as unknown.
    m.attempt += 1;
    m.idempotencyKey = `${m.id}:${m.attempt}`;
    m.state = "sending"; delete m.error;
    await save(context, m, "sending", { by, attempt: m.attempt }, [{ key: `rate:${bucket(m)}`, value: [...rate.sent, now()] }]);
    let r: { messageId?: string } | undefined;
    try {
      r = await context.call<{ messageId?: string }>(CHANNEL, "send", { channel: m.channel, to: m.to, ...(m.subject ? { subject: m.subject } : {}), content: m.content,
        idempotencyKey: m.idempotencyKey, actor: m.actor, onBehalfOf: m.onBehalfOf }, { provider: m.provider });
    } catch (error) {
      // Duck-typed: errors from the kernel or the test host are not instances of this bundle's PkmCallError class.
      const outcome = typeof (error as PkmCallError)?.outcome === "string" ? (error as PkmCallError).outcome : "dispatched-unresolved";
      m.error = `${outcome}: ${(error as Error).message}`;
      m.state = outcome === "rejected" || outcome === "failed" ? "failed" : "unknown";
      await save(context, m, m.state === "failed" ? "failed" : "unknown", { by, outcome });
      return { message: m };
    }
    // Outside the try: if recording `sent` fails, the message stays `sending`, which reads as unknown (never resent).
    m.state = "sent"; m.messageId = r?.messageId; m.sentAt = now(); m.sentBy = by;
    return { message: await save(context, m, "sent", { by, messageId: m.messageId }) };
  });
}

function domainsOf(to: string[]) {
  return [...new Set(to.map(x => /@([A-Za-z0-9.-]+)$/.exec(x)?.[1]?.toLowerCase()).filter((d): d is string => !!d))];
}

async function reconcile(params: any, context: PluginContext, call: CallInfo) {
  return serial(`msg:${params?.id}`, async () => {
    const m = await load(context, params?.id);
    if (m.state !== "unknown" && m.state !== "sending") return { message: m, reconciled: false };
    const r = await context.call<{ state: "sent" | "not-sent" | "unknown"; messageId?: string }>(CHANNEL, "status", { channel: m.channel, idempotencyKey: m.idempotencyKey }, { provider: m.provider });
    const by = actorOf(call).actor;
    if (r.state === "sent") { m.state = "sent"; m.messageId = r.messageId; m.sentAt ??= now(); }
    else if (r.state === "not-sent") { m.state = "failed"; m.error = "reconciled: the channel never received it"; }
    else return { message: m, reconciled: false };
    return { message: await save(context, m, "reconciled", { by, channelState: r.state }), reconciled: true };
  });
}

/** The user settles an unknown outcome by hand (e.g. after checking the chat). */
async function resolve(params: any, context: PluginContext, call: CallInfo) {
  if (call.caller !== null) throw fail("only the user resolves an unknown send");
  if (params?.outcome !== "sent" && params?.outcome !== "not-sent") throw fail("outcome: sent or not-sent");
  return serial(`msg:${params?.id}`, async () => {
    const m = await load(context, params?.id);
    if (m.state !== "unknown" && m.state !== "sending") throw fail(`message ${m.id} is ${m.state}, not unknown`);
    if (params.outcome === "sent") { m.state = "sent"; m.sentAt ??= now(); } else { m.state = "failed"; m.error = "resolved by the user: not sent"; }
    return { message: await save(context, m, "resolved", { by: actorOf(call).actor, outcome: params.outcome }) };
  });
}

async function discard(params: any, context: PluginContext, call: CallInfo) {
  return serial(`msg:${params?.id}`, async () => {
    const m = await load(context, params?.id);
    if (["sent", "sending", "unknown", "discarded"].includes(m.state)) throw fail(`message ${m.id} is ${m.state}`);
    if (call.caller !== null && call.caller !== m.plugin) throw fail("only the user or the drafting plugin discards a message");
    if (m.state === "awaiting-approval" && m.approvalId) await context.call("pkm.approvals", "cancel", { id: m.approvalId }).catch(() => undefined);
    m.state = "discarded";
    return { message: await save(context, m, "discarded", { by: actorOf(call).actor }) };
  });
}

async function setLimits(params: any, context: PluginContext, call: CallInfo) {
  if (call.caller !== null) throw fail("rate limits are set by the user");
  const key = params?.provider && params?.channel ? `${params.provider}/${params.channel}` : params?.provider ? `${params.provider}/*` : "*";
  const limits: Partial<Limits> = {};
  for (const [name] of WINDOWS) {
    const v = params?.[name];
    if (v === undefined) continue;
    if (!Number.isInteger(v) || v < 0 || v > 100_000) throw fail(`${name}: integer 0-100000`);
    limits[name] = v;
  }
  await commitAudited(context, { at: now(), action: "limits", key, limits }, "pkm.outbound.limits", [{ key: `limits:${key}`, value: limits }]);
  return { key, limits: await limitsFor(context, key) };
}

async function list(params: any, context: PluginContext) {
  const out: Message[] = [];
  let after: string | undefined;
  do {
    const page = await context.store.list<Message>({ prefix: "msg:", after, limit: 1000 });
    out.push(...page.entries.map(e => e.value));
    after = page.next ?? undefined;
  } while (after);
  return { messages: out.filter(m => (!params?.state || m.state === params.state) && (!params?.provider || m.provider === params.provider))
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, Math.min(1000, params?.limit ?? 200)) };
}

const api = {
  draft, send, reconcile, resolve, discard,
  get: async (params: any, context: PluginContext) => ({ message: await load(context, params?.id) }),
  list,
  "limits.get": async (params: any, context: PluginContext) => ({ limits: await limitsFor(context, params?.provider && params?.channel ? `${params.provider}/${params.channel}` : "*") }),
  "limits.set": setLimits,
  audit: async (params: any, context: PluginContext) => ({ records: await readAudit(context, r => !params?.message || r.message === params.message, params?.limit) }),
};

export default definePlugin({
  capabilities: { "pkm.outbound": api },
  commands: {
    list: (p, context) => list(p, context),
    send: (p, context, call) => send(p, context, call),
    discard: (p, context, call) => discard(p, context, call),
    reconcile: (p, context, call) => reconcile(p, context, call),
    resolve: (p, context, call) => resolve(p, context, call),
    limits: (p, context, call) => setLimits(p, context, call),
  },
  events: {
    "pkm.approval.changed": async (event: PkmEvent<Approval>, context: PluginContext) => {
      const a = event.payload;
      if (event.kind !== "event" || !a || a.owner !== context.id || a.action !== "outbound.send" || a.state === "pending") return;
      const id = (a.detail as { message?: string } | null)?.message;
      if (typeof id !== "string") return;
      await serial(`msg:${id}`, async () => {
        const m = (await context.store.get<Message>(`msg:${id}`)).value;
        if (!m || m.state !== "awaiting-approval" || m.approvalId !== a.id) return;
        const current = await context.call<Approval>("pkm.approvals", "get", { id: a.id });   // trust the kernel, not the payload
        if (current.state === "approved") {
          try { await deliver(context, m, current.decidedBy ?? "approval", false); }
          catch (error) {
            // Rate limited: stay approved-and-waiting; the next send (or reconcile) picks it up with the same approval.
            if ((error as PkmCallError)?.reason !== "rate-limited") throw error;
          }
        } else if (current.state !== "pending") {
          m.state = "denied"; m.error = `approval ${current.state}`;
          await save(context, m, "denied", { approval: a.id, by: current.decidedBy });
        }
      });
    },
  },
});
