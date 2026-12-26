/**
 * The phone notification service: who may notify whom at which level, dedupe, rate limits, quiet hours, the push to
 * every device through Bark, the Activity history, the rules that turn PKM events into pushes, invites, and keeping
 * "My devices" in step on the user's Mine machines.
 */
import os from "node:os";
import qrcode from "qrcode-generator";
import type { CallInfo, PluginContext } from "@pkm/sdk";
import { BARK_APP, egressOf, encryptionProblem, isDeviceKey, isLevel, type Level, LEVEL_RANK, LIMITS, normalizeServer, parseBarkInput, type Push } from "./bark.js";
import { type Outcome, PROVIDERS } from "./providers.js";
import { Buckets, CALLER_LIMIT, inWindow, RECIPIENT_LIMIT, redact, RULE_LIMIT, validWindow } from "./limits.js";
import { type Config, type DeviceResult, type EncryptionMeta, type HistoryEntry, type Invite, Model, newId, type Receipt, type Source, type Target, type TargetKind, type Tombstone } from "./model.js";
import { claimKey, paired } from "./pair.js";
import { type Alert, type Lang, type RuleId, ruleLevel, severityAtLeast } from "./rules.js";
import { Claims, newer, newSyncKey, open, publicOf, seal, type Sealed } from "./sync.js";
import { Vault } from "./vault.js";

export const PLUGIN = "pkm.phone-notify";
const PORTAL_ACTOR = "plugin:pkm.portal-network";
function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}
const VSCODE_OPEN = "vscode://uone.personal-knowledge/open?url=";
const INVITE_MS = 30 * 60_000;
const PAIR_POLL_MS = 3000;
const RETRY_MS = 5 * 60_000, RETRY_MAX_MS = 6 * 3_600_000;

/** Who is asking: the user (PKM's UI), an agent, a program, a plugin, another machine, or PKM's own rules. */
export interface Caller {
  kind: "user" | "agent" | "program" | "plugin" | "peer" | "kernel";
  id: string;
  label: string;
  peer?: { hostId: string; alias: string; mine: boolean };
}

export interface SendInput {
  /** PKM's own pager: the title goes out without the machine name. */
  plain?: boolean;
  title: string;
  body: string;
  level?: string;
  group?: string;
  url?: string;
  sound?: string;
  badge?: number;
  recipient?: string;
  device?: string;
  requestId?: string;
  approval?: string;
  /** The tool or rule (Activity). */
  source: string;
  /** Bark `id` (replaces an earlier notification). */
  replaces?: string;
  /** bark_push: only your own devices. */
  ownOnly?: boolean;
  /** PKM's own sources: only these of My devices. */
  devicesIn?: string[];
}

export class PhoneError extends Error { constructor(message: string, readonly reason = "invalid") { super(message); } }

interface PeerInfo { hostId: string; alias: string; online: boolean; mine: boolean; lastSeen?: number | null }

export class Phone {
  readonly model: Model;
  readonly vault: Vault;
  readonly buckets: Buckets;
  readonly claims: Claims;
  /** Invite id → the key its phone registers with (never stored; a restart ends open invites). */
  private readonly pairing = new Map<string, string>();
  private pairTimer: NodeJS.Timeout | null = null;
  /** Phones added while the keys wait for the user's permission: the first push goes out once it is given. */
  private readonly unwelcomed = new Set<string>();
  private selfCache: { at: number; hostId: string | null; alias: string } | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private portalTimer: NodeJS.Timeout | null = null;
  /** Mine machines online at the last look. */
  private online = new Set<string>();
  /** Machines that did not take My devices: how often in a row, and when to try again. */
  private readonly refused = new Map<string, { times: number; until: number }>();
  private syncKey: string | null = null;

  constructor(readonly ctx: PluginContext, readonly fetcher: typeof fetch = (...a) => fetch(...a), readonly now: () => number = Date.now) {
    this.model = new Model(ctx);
    this.vault = new Vault(ctx);
    this.buckets = new Buckets(now);
    this.claims = new Claims(now);
  }

  // ---- identity ------------------------------------------------------------------------------------------------------

  /** This machine: Portal Host ID and name when the Portal runs, else the host name. */
  async self(): Promise<{ hostId: string | null; alias: string }> {
    if (this.selfCache && this.now() - this.selfCache.at < 60_000) return this.selfCache;
    let hostId: string | null = null, alias = os.hostname();
    try {
      const r = await this.ctx.call<{ self?: { hostId?: string; alias?: string } }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 });
      hostId = r.self?.hostId ?? null; alias = r.self?.alias || alias;
    } catch { /* no Portal */ }
    this.selfCache = { at: this.now(), hostId, alias };
    return this.selfCache;
  }

  async machineLabel(config?: Config): Promise<string> {
    const c = config ?? await this.model.config();
    return c.machineLabel || (await this.self()).alias;
  }

  async lang(config?: Config): Promise<Lang> {
    const c = config ?? await this.model.config();
    if (c.language !== "auto") return c.language;
    try {
      const v = (await this.ctx.call<{ value: unknown }>("pkm.settings", "get", { key: "pkm.settings/uiLanguage", default: "auto" }, { deadlineMs: 3000 })).value;
      if (typeof v === "string" && v.toLowerCase().startsWith("zh")) return "zh";
    } catch { /* no settings */ }
    return "en";
  }

  /** The caller of a tool or capability call, as the kernel stamped it. A call from another machine names it. */
  async callerOf(call: CallInfo, args?: Record<string, unknown>, tool?: string): Promise<Caller> {
    const actor = call.actor ?? (call.caller ? `plugin:${call.caller}` : "user:local");
    if (actor === PORTAL_ACTOR) {
      const stamped = args?.portalPeer as { hostId?: string; alias?: string; ownership?: string } | undefined;
      if (stamped?.hostId) return { kind: "peer", id: `peer:${stamped.hostId}`, label: stamped.alias ?? stamped.hostId, peer: { hostId: stamped.hostId, alias: stamped.alias ?? stamped.hostId, mine: stamped.ownership === "mine" } };
      const peer = tool ? await this.portalRequester(tool, args ?? {}) : null;
      if (!peer) throw new PhoneError("this call came over the Portal, but PKM cannot tell from which machine; it is refused (call again with a request_id)", "unknown-peer");
      return { kind: "peer", id: `peer:${peer.hostId}`, label: peer.alias, peer };
    }
    if (call.caller === null && (actor === "user:local" || actor === "user:remote")) return { kind: "user", id: actor, label: actor === "user:local" ? "you" : "you (remote UI)" };
    const origin = call.origin ?? null;
    const who = origin && !origin.startsWith("plugin:") ? origin : actor;
    if (who.startsWith("program:")) return { kind: "program", id: who.split("/")[0], label: who };
    if (who.startsWith("mcp:") || who.startsWith("agent:")) return { kind: "agent", id: who.split("/")[0], label: who };
    if (who === "kernel") return { kind: "kernel", id: "kernel", label: "PKM" };
    if (who.startsWith("user:")) return { kind: "user", id: who, label: "you" };
    return { kind: "plugin", id: who, label: who };
  }

  /** The machine behind a Portal mcp_call that is running this tool now (Portal's own record of it). */
  private async portalRequester(tool: string, args: Record<string, unknown>): Promise<{ hostId: string; alias: string; mine: boolean } | null> {
    try {
      const list = await this.ctx.call<{ incoming: Array<{ from: string; fromAlias: string; tool?: string; arguments?: unknown; running?: boolean }> }>("pkm.portal", "collab.list", { limit: 50 }, { deadlineMs: 5000 });
      const want = canonical(args);
      const names = new Set([tool, `${PLUGIN}/${tool}`, `pkm_phone-notify__${tool}`]);
      const froms = new Set(list.incoming.filter(r => r.running && names.has(String(r.tool)) && canonical(r.arguments ?? {}) === want).map(r => `${r.from}\n${r.fromAlias}`));
      if (froms.size !== 1) return null;
      const [hostId, alias] = [...froms][0].split("\n");
      return { hostId, alias, mine: (await this.trust())[hostId] === "mine" };
    } catch { return null; }
  }

  private async trust(): Promise<Record<string, string>> {
    try {
      const t = await this.ctx.call<{ peerTrust: Record<string, { ownership: string }> }>("pkm.portal", "trust.list", {}, { deadlineMs: 5000 });
      return Object.fromEntries(Object.entries(t.peerTrust ?? {}).map(([k, v]) => [k, v.ownership]));
    } catch { return {}; }
  }

  async peers(): Promise<PeerInfo[]> {
    try {
      const [nodes, trust] = await Promise.all([
        this.ctx.call<{ nodes: Array<{ hostId?: string; identity?: { hostId: string; alias: string }; alias?: string; presence?: string; lastSeen?: number }> }>("pkm.portal", "nodes.list", {}, { deadlineMs: 5000 }),
        this.trust()]);
      return nodes.nodes.map(n => {
        const hostId = n.hostId ?? n.identity?.hostId ?? "", alias = n.alias ?? n.identity?.alias ?? hostId.slice(0, 8);
        return { hostId, alias, online: n.presence === "online", mine: trust[hostId] === "mine", lastSeen: n.lastSeen ?? null };
      }).filter(p => p.hostId);
    } catch { return []; }
  }

  // ---- sending -------------------------------------------------------------------------------------------------------

  // ---- sources -------------------------------------------------------------------------------------------------------

  /**
   * The source behind an outside caller: created on first use — pending (an approval asks the user), allowed (Settings
   * "New sources: allow", or one of your Mine machines) or blocked — and kept up to date with the user's decision.
   */
  async sourceFor(caller: Caller, config: Config): Promise<Source> {
    let src = await this.model.source(caller.id);
    if (!src) {
      const kind: Source["kind"] = caller.kind === "peer" ? "peer" : caller.kind === "program" ? "program" : caller.kind === "agent" ? "agent" : "plugin";
      const state: Source["state"] = caller.kind === "peer" && caller.peer?.mine ? "allowed" : config.newSources === "allow" ? "allowed" : config.newSources === "block" ? "blocked" : "pending";
      src = { id: caller.id, kind, name: (caller.peer?.alias ?? caller.label).slice(0, 80), state, enabled: true, critical: "inherit", maxLevel: "critical", group: "",
        quiet: null, devices: [], people: [], firstAt: this.now() };
      await this.model.putSource(src);
    }
    if (src.state === "pending") src = await this.askSource(src);
    return src;
  }

  /** A pending source: its approval (asked once; re-asked when it expired) decides it. */
  private async askSource(src: Source): Promise<Source> {
    if (src.approval) {
      try {
        const a = await this.ctx.call<{ id: string; state: string }>("pkm.approvals", "get", { id: src.approval });
        if (a.state === "approved" || a.state === "denied") return this.decideSource(src.id, a.state === "approved" ? "allowed" : "blocked");
        if (a.state === "pending") return src;
      } catch { /* gone: ask again */ }
    }
    try {
      const what = { program: "The program", agent: "The agent", plugin: "The plugin", peer: "The machine" }[src.kind];
      const a = await this.ctx.call<{ id: string; state: string }>("pkm.approvals", "request", {
        title: `${what} “${src.name}” wants to send notifications to your phone`.slice(0, 500), action: "phone.source", resource: src.id,
        operationId: `source:${src.id}:${this.now()}`, timeoutMs: 7 * 86_400_000,
        detail: { summary: `Allow ${src.name} (${src.id}) to push to your phone? You can mute it, limit its level, quiet hours and devices, or revoke it later in Settings › Phone notifications › Sources. Nothing was sent.`,
          askedBy: { kind: src.kind === "peer" ? "remote" : "agent", name: src.name }, source: src.id, feature: "Phone notifications" } });
      const next = { ...src, approval: a.id };
      await this.model.putSource(next);
      return next;
    } catch (error) {
      this.ctx.log.warn(`source approval: ${(error as Error).message}`);
      return src;
    }
  }

  async decideSource(id: string, state: Source["state"]): Promise<Source> {
    const src = await this.model.source(id);
    if (!src) throw new PhoneError(`no source ${id}`);
    const next: Source = { ...src, state };
    delete next.approval;
    await this.model.putSource(next);
    return next;
  }

  /** Who `caller` may notify and how: the targets, or why not. */
  private async resolve(input: SendInput, caller: Caller, src: Source | null): Promise<{ targets: Target[]; recipient: string; maxLevel: Level }> {
    const wanted = (input.recipient ?? "").trim();
    if (!wanted || wanted === "me" || input.ownOnly) {
      let mine = (await this.model.targets("mine")).filter(t => t.enabled);
      if (src?.devices.length) mine = mine.filter(t => src.devices.includes(t.id));
      if (input.devicesIn?.length) mine = mine.filter(t => input.devicesIn!.includes(t.id));
      if (input.device) {
        const d = input.device.trim().toLowerCase();
        mine = mine.filter(t => t.id === input.device || t.name.toLowerCase() === d);
        if (!mine.length) throw new PhoneError(`no device of yours is named ${input.device} (or it is off)`, "no-devices");
      }
      if (!mine.length) throw new PhoneError("no phone is set up yet (or every device this source uses is off): Settings › Phone notifications", "no-devices");
      return { targets: mine, recipient: "me", maxLevel: src?.maxLevel ?? "critical" };
    }
    const person = (await this.model.targets("person")).find(t => t.id === wanted || t.name.toLowerCase() === wanted.toLowerCase());
    if (!person || (src && !src.people.includes(person.id))) throw new PhoneError(`no recipient ${wanted}${src ? " you may notify" : ""}`, "unknown-recipient");
    if (!person.enabled) throw new PhoneError(`${person.name} is turned off`, "no-devices");
    const cap = src && LEVEL_RANK[src.maxLevel] < LEVEL_RANK[person.maxLevel] ? src.maxLevel : person.maxLevel;
    return { targets: [person], recipient: person.name, maxLevel: cap };
  }

  /** Outside sources pass the kernel's decision point (the user's rules, critical approvals) and are audited there. */
  private async authorize(caller: Caller, src: Source, level: Level, recipient: string, args: Record<string, unknown>, config: Config, approval?: string): Promise<{ ok: true } | { ok: false; reason: string; message: string; approval?: string }> {
    const critical = level === "critical";
    const policy = src.critical === "inherit" ? config.criticalFromCallers : src.critical;
    if (critical && policy === "never")
      return { ok: false, reason: "critical-not-allowed", message: `critical alerts from ${src.name} are turned off (Settings › Phone notifications › Sources); send it at timeSensitive` };
    const summary = critical ? `Settings › Phone notifications › Sources: ${src.name} may send critical alerts` : `Settings › Phone notifications › Sources: ${src.name} is allowed`;
    const grant = critical ? policy === "allow" : true;
    const who = caller.label;
    const title = `${who} wants to send a critical alert to ${recipient === "me" ? "your phone" : recipient}: “${String(args.title ?? "").slice(0, 100)}”`;
    try {
      const check = await this.ctx.call<{ decision: string; reasons: string[]; approval?: { id: string; state: string } }>("pkm.authorize", "check", {
        action: critical ? "phone.notify.critical" : "phone.notify", resource: recipient, readOnly: false, arguments: args,
        details: { caller: caller.id, source: src.id, level }, ...(grant ? { userGrant: { summary } } : {}), ...(approval ? { approval } : {}),
        ...(!grant && !approval ? { request: { title: title.slice(0, 500), operationId: `critical:${caller.id}:${String(args.request_id ?? args.title ?? "").slice(0, 80)}`, timeoutMs: 3_600_000,
          detail: { summary: `A critical alert rings even when the phone is silent or in Do Not Disturb. Approve only for a real emergency. Asked by ${who}.`,
            askedBy: { kind: caller.kind === "peer" ? "remote" : "agent", name: who }, title: args.title, body: String(args.body ?? "").slice(0, 300), recipient } } } : {}),
      });
      if (check.decision === "allow") return { ok: true };
      if (check.decision === "approval-required") return { ok: false, reason: "approval-required", approval: check.approval?.id,
        message: `the user must approve this critical alert first (approval ${check.approval?.id ?? "?"}, PKM › Needs You); call again with the same request_id and approval` };
      return { ok: false, reason: "policy-denied", message: `refused by your PKM rules: ${check.reasons.join("; ")}` };
    } catch (error) {
      return { ok: false, reason: "policy-unavailable", message: `PKM could not check this call: ${(error as Error).message}` };
    }
  }

  private linkFor(url: string | undefined, style: Config["linkStyle"]): string | undefined {
    if (!url) return undefined;
    if (url.startsWith("pkm://")) return style === "none" ? undefined : style === "vscode" ? VSCODE_OPEN + encodeURIComponent(url) : url;
    return /^(https?|vscode|bark|shortcuts|msteams):\/\//i.test(url) ? url : undefined;
  }

  /** One push to everyone `input` names, with every check. Never throws for a refusal: the receipt says it. */
  async send(input: SendInput, caller: Caller): Promise<Receipt> {
    const config = await this.model.config();
    const at = this.now();
    const requestId = input.requestId ? String(input.requestId).slice(0, 128) : null;
    const scope = requestId ? `${caller.id}:${requestId}` : null;
    const level0: Level = input.level === undefined || input.level === null || input.level === "" ? "active" : isLevel(input.level) ? input.level : "active";
    const base = { requestId, level: level0, devices: [] as DeviceResult[], at };
    const label = await this.machineLabel(config);
    const record = async (r: Receipt, title: string) => {
      await this.model.addHistory({ at, source: input.source, caller: caller.label, recipient: r.recipient, title: redact(title, this.vault.secrets()).slice(0, 200),
        level: r.level, state: r.state, message: redact(r.message, this.vault.secrets()).slice(0, 300), machine: label } satisfies HistoryEntry).catch(() => undefined);
      return r;
    };
    if (scope) {
      const seen = await this.model.dedupe(scope);
      if (seen) return { ...seen, duplicate: true };
    }
    if (input.level !== undefined && input.level !== null && input.level !== "" && !isLevel(input.level))
      return record({ ...base, state: "refused", recipient: input.recipient ?? "me", reason: "invalid", message: "level: passive, active, timeSensitive or critical" }, input.title);
    const title = String(input.title ?? "").trim(), body = String(input.body ?? "").trim();
    if (!title && !body) return record({ ...base, state: "refused", recipient: input.recipient ?? "me", reason: "invalid", message: "a title or a body is needed" }, title);
    // An outside caller is a source: pending until the user allows it, mutable, revocable.
    const outside = caller.kind !== "user" && caller.kind !== "kernel";
    let src: Source | null = null;
    if (outside) {
      src = await this.sourceFor(caller, config);
      const refuse = (reason: string, message: string, extra: Partial<Receipt> = {}) =>
        this.model.noteStats(src!.id, title, "refused", at).then(() => record({ ...base, state: "refused", recipient: input.recipient ?? "me", reason, message, ...extra }, title));
      if (src.state === "pending") return refuse("source-pending", `${src.name} is a new source: the user is asked to allow it (approval ${src.approval ?? "?"}, PKM › Needs You, or Settings › Phone notifications › Sources). Nothing was sent; call again later with the same request_id`, src.approval ? { approval: src.approval } : {});
      if (src.state === "blocked") return refuse("source-blocked", `the user blocked ${src.name} (Settings › Phone notifications › Sources)`);
      if (!src.enabled) return refuse("source-muted", `the user muted ${src.name} (Settings › Phone notifications › Sources); nothing was sent`);
      if (inWindow(src.quiet, at, config.timeZone || undefined)) return refuse("quiet-hours", `quiet hours of ${src.name}; nothing was sent`);
    }
    let resolved: Awaited<ReturnType<Phone["resolve"]>>;
    try { resolved = await this.resolve(input, caller, src); }
    catch (error) {
      if (src) await this.model.noteStats(src.id, title, "refused", at);
      return record({ ...base, state: "refused", recipient: input.recipient ?? "me", reason: (error as PhoneError).reason ?? "invalid", message: (error as Error).message }, title);
    }
    const { targets, recipient, maxLevel } = resolved;
    const refused = async (reason: string, message: string, extra: Partial<Receipt> = {}) => {
      if (src) await this.model.noteStats(src.id, title, "refused", at);
      return record({ ...base, state: "refused", recipient, reason, message, ...extra }, title);
    };
    if (LEVEL_RANK[level0] > LEVEL_RANK[maxLevel]) return refused("level-not-allowed", `${recipient === "me" ? "this source" : recipient} accepts at most ${maxLevel}`);
    if (level0 === "critical" && caller.kind === "kernel" && !config.criticalFromPkm) return refused("critical-not-allowed", "PKM's own critical alerts are turned off");
    if (src) {
      const auth = await this.authorize(caller, src, level0, recipient, { title, body, level: level0, recipient, ...(requestId ? { request_id: requestId } : {}) }, config, input.approval);
      if (!auth.ok) return refused(auth.reason, auth.message, auth.approval ? { approval: auth.approval } : {});
    }
    const limits: Array<[string, typeof CALLER_LIMIT]> = targets.map(t => [`to:${t.id}`, RECIPIENT_LIMIT]);
    if (caller.kind !== "user" && caller.kind !== "kernel") limits.unshift([`from:${caller.id}`, CALLER_LIMIT]);
    if (input.source.startsWith("rule:")) limits.unshift([input.source, RULE_LIMIT]);
    const taken = this.buckets.takeAll(limits);
    if (!taken.ok) return record({ ...base, state: "refused", recipient, reason: "rate-limited", retryAfterMs: taken.retryAfterMs,
      message: `too many notifications (${taken.key.startsWith("from:") ? "from you" : taken.key.startsWith("to:") ? "to this phone" : "from this rule"}); try again in ${Math.ceil(taken.retryAfterMs / 1000)} s` }, title);
    try { await this.vault.load(); }
    catch (error) {
      const locked = (error as { reason?: string }).reason === "keys-locked";
      return record({ ...base, state: "refused", recipient, reason: locked ? "keys-locked" : "keys-unavailable", message: (error as Error).message }, title);
    }
    const push: Push = {
      title: label && !input.plain ? `[${label}] ${title}` : title, body, level: level0,
      group: (src?.group || input.group || src?.name || "PKM").slice(0, LIMITS.group),
      url: this.linkFor(input.url, config.linkStyle), sound: input.sound ? String(input.sound).slice(0, LIMITS.sound) : undefined,
      badge: Number.isInteger(input.badge) ? input.badge : undefined, id: input.replaces,
    };
    const devices = await Promise.all(targets.map(t => this.deliver(t, push, config)));
    const ok = devices.filter(d => d.state === "delivered").length;
    const state = ok === devices.length ? "delivered" : ok ? "partial" : "failed";
    const failed = devices.find(d => d.state === "failed");
    const receipt: Receipt = { ...base, state, recipient, devices,
      message: state === "delivered" ? `delivered to ${ok} device(s)` : `${ok} of ${devices.length} delivered${failed ? `; ${failed.name}: ${failed.message}` : ""}` };
    if (scope) await this.model.remember(scope, receipt).catch(() => undefined);
    if (input.source === "test" && ok) await this.model.setConfig({ testDeliveredAt: at }).catch(() => undefined);
    await this.model.noteStats(src?.id ?? input.source, title, state, at).catch(() => undefined);
    return record(receipt, title);
  }

  /** One device: quiet hours (silent, never for critical), then Bark. */
  private async deliver(t: Target, push: Push, config: Config): Promise<DeviceResult> {
    const quiet = push.level !== "critical" && inWindow(t.quiet, this.now(), config.timeZone || undefined);
    const level: Level = quiet ? "passive" : push.level;
    const secret = this.vault.get(t.id);
    if (!secret) return { id: t.id, name: t.name, state: "failed", message: "this machine has no key for it yet (your other machine has not shared it)", level };
    const enc = t.encryption && secret.enc ? { ...t.encryption, key: secret.enc.key, iv: secret.enc.iv } : null;
    const provider = PROVIDERS[t.provider];
    if (!provider) return { id: t.id, name: t.name, state: "failed", message: `this PKM cannot send through ${t.provider} (update the plugin)`, level };
    let outcome: Outcome;
    try { outcome = await provider.deliver({ server: t.server, key: secret.key, encryption: enc }, { ...push, level }, this.fetcher); }
    catch (error) {
      const e = error as Error;
      const msg = e.name === "TimeoutError" ? "the server did not answer within 15 s" : `cannot reach ${egressOf(t.server)}: ${e.message}`;
      return { id: t.id, name: t.name, state: "failed", code: 0, message: redact(msg, this.vault.secrets()), level };
    }
    if (outcome.ok) return { id: t.id, name: t.name, state: "delivered", code: 200, level };
    const hint = outcome.code === 403 && /proxy|egress|not allowed/i.test(outcome.message) ? `PKM may not reach ${egressOf(t.server)}; allow it in Settings › Phone notifications` : outcome.message;
    return { id: t.id, name: t.name, state: "failed", code: outcome.code, message: redact(hint, this.vault.secrets()), level };
  }

  // ---- rules ---------------------------------------------------------------------------------------------------------

  /** A PKM event as a push, if a rule wants it. */
  async alert(alert: Alert): Promise<Receipt | null> {
    const rules = await this.model.rules();
    const r = rules[alert.rule];
    if (!r.enabled || !severityAtLeast(alert.severity, r.minSeverity)) return null;
    const config = await this.model.config();
    // PKM Chat: only Chats and tasks the user asked for ("notify my phone when the result is ready"), unless "all".
    const watch = alert.rule === "chat" && alert.chat ? await this.model.watch(alert.chat) : null;
    if (alert.rule === "chat" && r.scope !== "all" && !watch) return null;
    const mine = (await this.model.targets("mine")).filter(t => t.enabled && (!r.devices.length || r.devices.includes(t.id)));
    if (!mine.length) return null;
    const lang = await this.lang(config);
    const title = alert.title[lang], body = alert.body[lang];
    const label = await this.machineLabel(config);
    if (await this.model.dedupe(`rule:${alert.key}`)) return null;
    if (inWindow(r.quiet, this.now(), config.timeZone || undefined)) {
      await this.model.addHistory({ at: this.now(), source: `rule:${alert.rule}`, caller: "PKM", recipient: "me", title, level: r.level, state: "held", message: "quiet hours of this source", machine: label });
      await this.model.noteStats(`rule:${alert.rule}`, title, "held", this.now());
      return null;
    }
    if (!(await this.claim(alert.key))) {
      await this.model.addHistory({ at: this.now(), source: `rule:${alert.rule}`, caller: "PKM", recipient: "me", title, level: r.level, state: "held", message: "another of your machines sent it", machine: label });
      await this.model.noteStats(`rule:${alert.rule}`, title, "held", this.now());
      return null;
    }
    const url = alert.place.link ?? (alert.place.route ? `pkm://phone/open/${encodeURIComponent(alert.place.route)}` : undefined);
    const receipt = await this.send({ ...(alert.plain ? { plain: true } : {}), ...(alert.badge !== undefined ? { badge: alert.badge } : {}), title: watch?.title ? `${title} · ${watch.title}` : title, body, level: ruleLevel(r, config.criticalFromPkm), group: r.group, url, source: `rule:${alert.rule}`,
      replaces: alert.replaces, ...(r.devices.length === 1 ? { device: r.devices[0] } : {}), ...(r.devices.length > 1 ? { devicesIn: r.devices } : {}) }, { kind: "kernel", id: "kernel", label: "PKM" });
    if (receipt.state === "delivered" || receipt.state === "partial") {
      await this.model.remember(`rule:${alert.key}`, receipt);
      if (watch?.once && alert.severity !== "warn") await this.model.dropWatch(watch.chat);
    }
    return receipt;
  }

  /** Whether this machine pushes an event the user's other machines may see too (claims, lower Host ID wins). */
  async claim(key: string): Promise<boolean> {
    const me = await this.self();
    if (!me.hostId) return true;
    this.claims.mine(key, me.hostId);
    const peers = (await this.peers()).filter(p => p.mine && p.online);
    await Promise.all(peers.map(async p => {
      try {
        const r = await this.peerCall<{ granted: boolean }>(p.hostId, { op: "claim", key, by: me.hostId }, 4000);
        if (r && r.granted === false) this.claims.ask(key, p.hostId);
      } catch { /* offline or older: push anyway */ }
    }));
    return this.claims.holds(key, me.hostId);
  }

  // ---- devices and people --------------------------------------------------------------------------------------------

  /** Every server host in use (the credential's scope). */
  async domains(extra: string[] = []): Promise<string[]> {
    const c = await this.model.config();
    return [...new Set([c.server, ...(await this.model.targets()).map(t => t.server), ...extra].map(s => new URL(s).hostname.toLowerCase()))];
  }

  async addTarget(input: { kind: TargetKind; name: string; server: string; key: string; encryption?: (EncryptionMeta & { key: string; iv?: string }) | null; maxLevel?: Level; quiet?: unknown }): Promise<Target> {
    if (!isDeviceKey(input.key)) throw new PhoneError("that is not a Bark key");
    const server = normalizeServer(input.server);
    if (input.encryption) { const p = encryptionProblem(input.encryption); if (p) throw new PhoneError(`encryption: ${p}`); }
    const me = await this.self();
    const t: Target = { id: newId(input.kind === "mine" ? "d" : "p"), kind: input.kind, provider: "bark", name: String(input.name || (input.kind === "mine" ? "iPhone" : "Someone")).trim().slice(0, 60),
      enabled: true, server, encryption: input.encryption ? { algorithm: input.encryption.algorithm, mode: input.encryption.mode } : null,
      quiet: validWindow(input.quiet) ? input.quiet : null, maxLevel: input.kind === "mine" ? "critical" : (isLevel(input.maxLevel) ? input.maxLevel : "active"),
      addedAt: this.now(), addedOn: me.alias, rev: this.now(), revBy: me.hostId ?? "local" };
    await this.vault.update(keys => { keys[t.id] = { key: input.key, ...(input.encryption ? { enc: { key: input.encryption.key, ...(input.encryption.iv ? { iv: input.encryption.iv } : {}) } } : {}) }; },
      await this.domains([server]));
    await this.model.putTarget(t);
    if (t.kind === "mine") this.syncSoon();
    return t;
  }

  async addByInput(kind: TargetKind, name: string, input: string, extra: { maxLevel?: Level } = {}): Promise<Target> {
    const config = await this.model.config();
    const parsed = parseBarkInput(input, config.server);
    return this.addTarget({ kind, name, server: parsed.server, key: parsed.key, ...extra });
  }

  async updateTarget(id: string, patch: Record<string, unknown>): Promise<Target> {
    const t = await this.model.target(id);
    if (!t) throw new PhoneError(`no device ${id}`);
    const next: Target = { ...t };
    if (typeof patch.name === "string" && patch.name.trim()) next.name = patch.name.trim().slice(0, 60);
    if (patch.enabled !== undefined) next.enabled = patch.enabled === true;
    if (patch.quiet !== undefined) { if (patch.quiet !== null && !validWindow(patch.quiet)) throw new PhoneError("quiet hours: from and to as HH:MM"); next.quiet = patch.quiet as Target["quiet"]; }
    if (t.kind === "person") {
      if (patch.maxLevel !== undefined) { if (!isLevel(patch.maxLevel)) throw new PhoneError("maxLevel"); next.maxLevel = patch.maxLevel; }
    }
    let secretChange: ((keys: Record<string, { key: string; enc?: { key: string; iv?: string } }>) => void) | null = null;
    if (patch.encryption !== undefined) {
      const e = patch.encryption as (EncryptionMeta & { key: string; iv?: string }) | null;
      if (e) { const p = encryptionProblem(e); if (p) throw new PhoneError(`encryption: ${p}`); }
      next.encryption = e ? { algorithm: e.algorithm, mode: e.mode } : null;
      secretChange = keys => { const cur = keys[id]; if (cur) keys[id] = { key: cur.key, ...(e ? { enc: { key: e.key, ...(e.iv ? { iv: e.iv } : {}) } } : {}) }; };
    }
    const me = await this.self();
    next.rev = this.now(); next.revBy = me.hostId ?? "local";
    if (secretChange) await this.vault.update(secretChange, await this.domains());
    await this.model.putTarget(next);
    if (next.kind === "mine") this.syncSoon();
    return next;
  }

  async removeTarget(id: string): Promise<void> {
    const t = await this.model.target(id);
    if (!t) return;
    const me = await this.self();
    const tomb: Tombstone = { id, rev: this.now(), revBy: me.hostId ?? "local" };
    await this.vault.update(keys => { delete keys[id]; }, await this.domains());
    await this.model.removeTarget(id, t.kind === "mine" ? tomb : undefined);
    if (t.kind === "mine") this.syncSoon();
  }

  // ---- invites -------------------------------------------------------------------------------------------------------

  /**
   * A code the phone scans once: Bark opens, registers with the Bark server under a key PKM claimed there, and PKM sees
   * that registration on the server. The phone never connects to this computer, so any network works.
   */
  async createInvite(kind: TargetKind, name: string, extra: { maxLevel?: Level } = {}) {
    const { server } = await this.model.config();
    const { key, link } = await claimKey(server, this.fetcher);
    const invite: Invite & { maxLevel?: Level } = { id: newId("inv"), token: newId("t"), kind, name: String(name || (kind === "mine" ? "iPhone" : "Someone")).trim().slice(0, 60),
      server, createdAt: this.now(), expiresAt: this.now() + INVITE_MS, state: "open", ...extra };
    this.pairing.set(invite.id, key);
    await this.model.putInvite(invite);
    this.watchPairing();
    return { id: invite.id, kind, name: invite.name, expiresAt: invite.expiresAt, link, qr: qrSvg(link) };
  }

  async cancelInvite(id: string): Promise<void> {
    this.pairing.delete(id);
    const inv = (await this.model.invites()).find(i => i.id === id);
    if (inv) await this.model.putInvite({ ...inv, state: "cancelled" });
    await this.tidyInvites();
  }

  /** Forget old invites; open ones without a key (PKM restarted) are over. */
  async tidyInvites(): Promise<void> {
    for (const i of await this.model.invites()) {
      if (i.state !== "open" ? i.createdAt < this.now() - 30 * 86_400_000 : i.expiresAt < this.now() - 86_400_000) await this.model.dropInvite(i.token);
      else if (i.state === "open" && !this.pairing.has(i.id)) await this.model.putInvite({ ...i, state: "cancelled" });
    }
  }

  private watchPairing(): void {
    if (this.pairTimer || !this.pairing.size) return;
    this.pairTimer = setTimeout(() => {
      void this.checkPairing().catch(error => this.ctx.log.warn(`pairing: ${(error as Error).message}`))
        .finally(() => { this.pairTimer = null; this.watchPairing(); });
    }, PAIR_POLL_MS);
    this.pairTimer.unref?.();
  }

  stopPairing(): void { this.pairing.clear(); if (this.pairTimer) clearTimeout(this.pairTimer); this.pairTimer = null; }

  /** Adds the phones that registered since the last look. */
  async checkPairing(): Promise<void> {
    for (const inv of await this.model.invites() as Array<Invite & { maxLevel?: Level }>) {
      const key = this.pairing.get(inv.id);
      if (!key) continue;
      if (inv.state !== "open" || inv.expiresAt <= this.now()) { this.pairing.delete(inv.id); continue; }
      if (!(await paired(inv.server, key, this.fetcher)) || !this.pairing.has(inv.id)) continue;
      const t = await this.addTarget({ kind: inv.kind, name: inv.name, server: inv.server, key, maxLevel: inv.maxLevel });
      this.pairing.delete(inv.id);
      await this.model.putInvite({ ...inv, state: "used", targetId: t.id });
      this.unwelcomed.add(t.id);
      await this.welcome();
    }
  }

  /** The first push to each new phone; kept until the user allows the keys. */
  async welcome(): Promise<void> {
    if (!this.unwelcomed.size || (await this.vault.state()).state !== "ready") return;
    for (const id of [...this.unwelcomed]) {
      if (!this.unwelcomed.delete(id)) continue;
      const t = await this.model.target(id);
      if (!t) continue;
      const lang = await this.lang(), machine = (await this.self()).alias;
      const r = await this.send({ title: lang === "zh" ? "PKM 已连接" : "PKM is connected",
        body: lang === "zh" ? `这部手机会收到 ${machine} 上 PKM 的通知。` : `This phone now gets notifications from PKM on ${machine}.`,
        source: "invite", ...(t.kind === "person" ? { recipient: t.id } : { device: t.id }), level: "active" }, { kind: "user", id: "user:local", label: "you" });
      if (r.state === "delivered" && t.kind === "mine") await this.model.setConfig({ testDeliveredAt: this.now() });
    }
  }

  // ---- My devices on your Mine machines ------------------------------------------------------------------------------

  private async syncPrivate(): Promise<string> {
    if (this.syncKey) return this.syncKey;
    const got = await this.ctx.call<{ value: string | null }>("pkm.secrets", "get", { key: "phone-notify.sync" });
    if (got.value) return (this.syncKey = got.value);
    const k = newSyncKey();
    await this.ctx.call("pkm.secrets", "set", { key: "phone-notify.sync", value: k.privatePem });
    return (this.syncKey = k.privatePem);
  }

  private async peerCall<T>(hostId: string, args: Record<string, unknown>, waitMs = 20_000): Promise<T> {
    const r = await this.ctx.call<{ result: { content?: Array<{ text?: string }> } }>("pkm.portal", "plugin.call", { node: hostId, tool: "phone_sync", arguments: args, waitMs }, { deadlineMs: waitMs + 5000 });
    return JSON.parse(r.result?.content?.[0]?.text ?? "null") as T;
  }

  /** After a change of My devices: share it with the user's online Mine machines soon (and again on the next tick). */
  syncSoon(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    void this.ctx.store.commit({ changes: [{ key: "syncDirty", value: true }] }).catch(() => undefined);
    this.syncTimer = setTimeout(() => { this.syncTimer = null; void this.syncPeers({ auto: true }).catch(error => this.ctx.log.warn(`sync: ${(error as Error).message}`)); }, 300);
    this.syncTimer.unref?.();
  }

  /**
   * The Portal changed (it says so for every call it carries, ours included): only a machine that has just come online is
   * a reason to share again. Machines that refuse (e.g. without this plugin) are retried by the timer, ever less often.
   */
  portalChanged(): void {
    if (this.portalTimer) return;
    this.portalTimer = setTimeout(() => {
      this.portalTimer = null;
      void this.checkOnline().catch(error => this.ctx.log.warn(`peers: ${(error as Error).message}`));
    }, 2000);
    this.portalTimer.unref?.();
  }

  async checkOnline(): Promise<void> {
    const online = new Set((await this.peers()).filter(p => p.mine && p.online).map(p => p.hostId));
    const came = [...online].filter(id => !this.online.has(id));
    this.online = online;
    if (!came.length || !(await this.ctx.store.get<boolean>("syncDirty")).value) return;
    for (const id of came) this.refused.delete(id);
    await this.syncPeers({ auto: true });
  }

  /** Sends My devices (records sealed for each machine) to every online Mine machine; `auto`: not to one that refused lately. */
  async syncPeers({ auto = false } = {}): Promise<Array<{ peer: string; ok: boolean; error?: string }>> {
    const peers = (await this.peers()).filter(p => p.mine && p.online && !(auto && (this.refused.get(p.hostId)?.until ?? 0) > this.now()));
    if (!peers.length) return [];
    const devices = await this.model.targets("mine");
    const tombstones = await this.model.tombstones();
    try { await this.vault.load(); } catch (error) { return peers.map(p => ({ peer: p.alias, ok: false, error: (error as Error).message })); }
    const keys = Object.fromEntries(devices.map(d => [d.id, this.vault.get(d.id)]).filter(([, s]) => s));
    const out: Array<{ peer: string; ok: boolean; error?: string }> = [];
    for (const p of peers) {
      try {
        const hello = await this.peerCall<{ publicKey: string }>(p.hostId, { op: "hello" });
        if (!hello?.publicKey) throw new Error("no sync key there");
        const sealed = seal(JSON.stringify(keys), hello.publicKey);
        const r = await this.peerCall<{ ok: boolean; error?: string }>(p.hostId, { op: "push", devices, tombstones, sealed });
        out.push({ peer: p.alias, ok: !!r?.ok, ...(r?.error ? { error: r.error } : {}) });
      } catch (error) { out.push({ peer: p.alias, ok: false, error: (error as Error).message }); }
      if (out.at(-1)!.ok) this.refused.delete(p.hostId);
      else {
        const times = (this.refused.get(p.hostId)?.times ?? 0) + 1;
        this.refused.set(p.hostId, { times, until: this.now() + Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** (times - 1)) });
      }
    }
    if (out.every(o => o.ok)) await this.ctx.store.commit({ changes: [{ key: "syncDirty", value: null }, { key: "syncedAt", value: this.now() }] }).catch(() => undefined);
    return out;
  }

  /** `phone_sync` from another of the user's machines (already checked: Portal stamped it, Mine). */
  async syncInbound(op: string, args: Record<string, unknown>, from: { hostId: string; alias: string }): Promise<unknown> {
    if (op === "hello") return { publicKey: publicOf(await this.syncPrivate()) };
    if (op === "claim") return this.claims.ask(String(args.key ?? ""), String(args.by ?? from.hostId));
    if (op !== "push") throw new PhoneError(`unknown sync operation ${op}`);
    const incoming = Array.isArray(args.devices) ? args.devices as Target[] : [];
    const tombs = Array.isArray(args.tombstones) ? args.tombstones as Tombstone[] : [];
    let keys: Record<string, { key: string; enc?: { key: string; iv?: string } }> = {};
    try { keys = JSON.parse(open(args.sealed as Sealed, await this.syncPrivate())); }
    catch { return { ok: false, error: "the keys could not be opened here (sync key changed?); they are sent again on the next sync" }; }
    let changed = 0;
    const secretChanges: Array<(k: Record<string, { key: string; enc?: { key: string; iv?: string } }>) => void> = [];
    for (const raw of incoming) {
      if (!raw || typeof raw.id !== "string" || raw.kind !== "mine") continue;
      const d = { ...raw, kind: "mine" as const };
      const local = await this.model.target(d.id), tomb = await this.model.tombstone(d.id);
      if (tomb && !newer(d, tomb)) continue;
      const secret = keys[d.id];
      if (newer(d, local)) {
        await this.model.putTarget(d);
        changed++;
        if (secret && isDeviceKey(secret.key)) secretChanges.push(k => { k[d.id] = secret; });
      } else if (secret && isDeviceKey(secret.key) && !this.vault.get(d.id)) secretChanges.push(k => { k[d.id] = secret; });
    }
    for (const tomb of tombs) {
      if (!tomb || typeof tomb.id !== "string") continue;
      const local = await this.model.target(tomb.id), mineTomb = await this.model.tombstone(tomb.id);
      if (local && newer(tomb, local)) { await this.model.removeTarget(tomb.id, tomb); secretChanges.push(k => { delete k[tomb.id]; }); changed++; }
      else if (!local && newer(tomb, mineTomb)) await this.ctx.store.commit({ changes: [{ key: `tomb:${tomb.id}`, value: tomb }] });
    }
    if (secretChanges.length) {
      try { await this.vault.update(k => { for (const f of secretChanges) f(k); }, await this.domains()); }
      catch (error) { return { ok: false, error: `the keys could not be stored here: ${(error as Error).message}` }; }
    }
    if (changed) this.ctx.log.info(`sync: ${changed} change(s) of My devices from ${from.alias}`);
    return { ok: true, changed };
  }

  // ---- state for the view --------------------------------------------------------------------------------------------

  async snapshot() {
    const [config, rules, devices, people, invites, vault, me, peers] = await Promise.all([this.model.config(), this.model.rules(), this.model.targets("mine"),
      this.model.targets("person"), this.model.invites(), this.vault.state(), this.self(), this.peers()]);
    return {
      app: { ...BARK_APP, qr: qrSvg(BARK_APP.url) }, config, rules, devices: devices.map(view), people: people.map(view), vault, machine: config.machineLabel || me.alias, hostId: me.hostId,
      invites: invites.filter(i => i.state === "open" && i.expiresAt > this.now()).map(i => ({ id: i.id, kind: i.kind, name: i.name, expiresAt: i.expiresAt })),
      peers: peers.map(p => ({ hostId: p.hostId, alias: p.alias, online: p.online, mine: p.mine })),
      syncedAt: (await this.ctx.store.get<number>("syncedAt")).value ?? null,
      sources: await this.model.sources(), stats: await this.model.stats(), watches: await this.model.watches(), recentChats: await this.model.recentChats(),
    };
  }
}

const view = (t: Target) => ({ id: t.id, kind: t.kind, provider: t.provider, name: t.name, enabled: t.enabled, server: t.server, encryption: t.encryption, quiet: t.quiet,
  maxLevel: t.maxLevel, addedAt: t.addedAt, addedOn: t.addedOn });

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).filter(k => k !== "portalPeer").sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}
