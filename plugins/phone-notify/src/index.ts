/**
 * pkm.phone-notify — phone notifications; provider Bark (iOS) today (providers.ts). See README.md.
 *
 * - `phone_notify` / `pkm.notify.phone` v1: provider-neutral, for agents (MCP), programs (`pkm call`), plugins and the
 *   user's other machines over the Portal; callers never see Bark, servers or keys.
 * - `bark_push`: the owner's low-level tool (own devices, Bark options).
 * - `pkm.phone-notify` v1: the Settings page (devices, people, invites, rules, Activity).
 * - Rules: PKM events (approvals, GitHub Sync, plugins, Portal, Actions, PKM Chat, Desktop Control) → pushes.
 * - `phone_sync`: internal, between the user's Mine machines (through pkm.portal plugin.call).
 */
import { definePlugin, PkmCallError, requestPermission, setupProvider, SetupError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { notifyMe } from "./automations.js";
import { isMuted, lookAtNeeds, lookSoon, noteApproval } from "./needs.js";
import { isLevel, normalizeServer, egressOf, PUBLIC_SERVER, type Level } from "./bark.js";
import { validWindow } from "./limits.js";
import type { Config, Source } from "./model.js";
import { canonical, type Caller, Phone, PhoneError, PLUGIN, type SendInput } from "./notify.js";
import { actionAlert, agentJobAlert, approvalAlert, type ApprovalLike, chatAlert, checkRulePatch, desktopAlert, peerOfflineAlert, pluginAlert, RULE_IDS, type RuleId, syncAlert } from "./rules.js";

const phones = new Map<string, Phone>();
export function phoneOf(ctx: PluginContext): Phone {
  let p = phones.get(ctx.dataDir);
  if (!p) { p = new Phone(ctx); phones.set(ctx.dataDir, p); }
  return p;
}
/** Tests: a fake fetch and clock for this context. */
export function usePhone(ctx: PluginContext, phone: Phone) { phones.set(ctx.dataDir, phone); }

const isUser = (call: CallInfo) => call.caller === null && (call.actor ?? "user:local").startsWith("user:");
const userOnly = (call: CallInfo, what: string) => {
  if (!isUser(call)) throw new PkmCallError("rejected", `${what} is decided by the user in Settings › Phone notifications`, "user-only");
};
const fail = (error: unknown): never => {
  if (error instanceof PhoneError) throw new PkmCallError("failed", error.message, error.reason);
  throw error;
};
const text = (value: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) });
const str = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max) : undefined;

function sendInput(args: Record<string, unknown>, source: string, ownOnly: boolean): SendInput {
  return {
    title: String(args.title ?? ""), body: String(args.body ?? ""), level: str(args.level, 20), group: str(args.group, 64), url: str(args.url, 2000),
    sound: ownOnly ? str(args.sound, 64) : undefined, badge: ownOnly && Number.isInteger(args.badge) ? Number(args.badge) : undefined,
    recipient: ownOnly ? undefined : str(args.recipient, 80), device: ownOnly ? str(args.device, 80) : undefined,
    requestId: str(args.request_id ?? args.requestId, 128), approval: str(args.approval, 128), source, ownOnly,
  };
}

async function toolSend(args: Record<string, unknown>, ctx: PluginContext, call: CallInfo, tool: "phone_notify" | "bark_push") {
  const phone = phoneOf(ctx);
  let caller: Caller;
  try { caller = await phone.callerOf(call, args, tool); }
  catch (error) { return text({ state: "refused", reason: (error as PhoneError).reason ?? "unknown-peer", message: (error as Error).message }, true); }
  // bark_push is the owner's tool: only for this machine's user, agents and programs (never another machine).
  if (tool === "bark_push" && caller.kind === "peer") return text({ state: "refused", reason: "not-allowed", message: "bark_push is for this machine; other machines use phone_notify" }, true);
  const receipt = await phone.send(sendInput(args, tool, tool === "bark_push"), caller);
  return text(receipt, receipt.state === "refused" || receipt.state === "failed");
}

/** What a caller may notify (no keys, no servers). */
async function recipientsFor(phone: Phone, caller: Caller) {
  const config = await phone.model.config();
  const out: Array<{ id: string; name: string; maxLevel: Level }> = [];
  const outside = caller.kind !== "user" && caller.kind !== "kernel";
  const src = outside ? await phone.model.source(caller.id) : null;
  const usable = !outside || (src?.state === "allowed" && src.enabled);
  const mine = (await phone.model.targets("mine")).filter(t => t.enabled && (!src?.devices.length || src.devices.includes(t.id)));
  if (usable && mine.length) out.push({ id: "me", name: "me", maxLevel: src?.maxLevel ?? "critical" });
  for (const p of await phone.model.targets("person")) if (p.enabled && usable && (!outside || src!.people.includes(p.id))) out.push({ id: p.id, name: p.name, maxLevel: p.maxLevel });
  return { recipients: out, critical: src && src.critical !== "inherit" ? src.critical : config.criticalFromCallers,
    ...(outside ? { source: src ? { state: src.state, enabled: src.enabled } : { state: "new" } } : {}) };
}

const SOURCE_KINDS = ["program", "agent", "plugin", "peer"];
function checkSourcePatch(p: Record<string, unknown>): Partial<Source> {
  const out: Partial<Source> = {};
  if (p.name !== undefined) out.name = String(p.name).trim().slice(0, 80) || undefined;
  if (p.enabled !== undefined) out.enabled = p.enabled === true;
  if (p.critical !== undefined) { if (!["inherit", "ask", "allow", "never"].includes(String(p.critical))) throw new PhoneError("critical: inherit, ask, allow or never"); out.critical = p.critical as Source["critical"]; }
  if (p.maxLevel !== undefined) { if (!isLevel(p.maxLevel)) throw new PhoneError("maxLevel"); out.maxLevel = p.maxLevel; }
  if (p.group !== undefined) out.group = String(p.group).trim().slice(0, 64);
  if (p.quiet !== undefined) { if (p.quiet !== null && !validWindow(p.quiet)) throw new PhoneError("quiet hours: from and to as HH:MM"); out.quiet = p.quiet as Source["quiet"]; }
  for (const k of ["devices", "people"] as const) if (p[k] !== undefined) {
    if (!Array.isArray(p[k])) throw new PhoneError(`${k}: ids`);
    out[k] = (p[k] as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 32);
  }
  if (out.name === undefined) delete out.name;
  return out;
}

/** "Notify my phone when the result is ready" for one PKM Chat (or task): agents in that Chat, the user, local programs. */
async function setWatch(phone: Phone, call: CallInfo, p: Record<string, unknown>) {
  const caller = await phone.callerOf(call, p, "phone_watch");
  if (caller.kind === "peer") throw new PhoneError("another machine cannot change what this machine's Chats notify", "not-allowed");
  const chat = String(p.chat_id ?? p.chatId ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(chat)) throw new PhoneError("chat_id: the PKM Chat (its id) whose result you want on the phone", "invalid");
  if (p.off === true) { await phone.model.dropWatch(chat); return { chat, watching: false }; }
  const w = { chat, title: String(p.title ?? "").trim().slice(0, 80), once: p.once !== false, at: phone.now(), by: caller.label };
  await phone.model.putWatch(w);
  const chatSource = (await phone.model.rules()).chat;
  return { chat, watching: true, once: w.once, ...(chatSource.enabled ? {} : { note: "the PKM Chat source is off in Settings › Phone notifications › Sources; nothing is pushed until it is on" }) };
}

function checkConfigPatch(p: Record<string, unknown>): Partial<Config> {
  const out: Partial<Config> = {};
  if (p.criticalFromCallers !== undefined) { if (!["ask", "allow", "never"].includes(String(p.criticalFromCallers))) throw new PhoneError("criticalFromCallers: ask, allow or never"); out.criticalFromCallers = p.criticalFromCallers as Config["criticalFromCallers"]; }
  if (p.criticalFromPkm !== undefined) out.criticalFromPkm = p.criticalFromPkm === true;
  if (p.newSources !== undefined) { if (!["ask", "allow", "block"].includes(String(p.newSources))) throw new PhoneError("newSources: ask, allow or block"); out.newSources = p.newSources as Config["newSources"]; }
  if (p.machineLabel !== undefined) out.machineLabel = String(p.machineLabel).replace(/[\u0000-\u001f[\]]/g, "").trim().slice(0, 40);
  if (p.linkStyle !== undefined) { if (!["vscode", "pkm", "none"].includes(String(p.linkStyle))) throw new PhoneError("linkStyle: vscode, pkm or none"); out.linkStyle = p.linkStyle as Config["linkStyle"]; }
  if (p.language !== undefined) { if (!["auto", "en", "zh"].includes(String(p.language))) throw new PhoneError("language: auto, en or zh"); out.language = p.language as Config["language"]; }
  if (p.timeZone !== undefined) {
    const tz = String(p.timeZone).slice(0, 64);
    try { if (tz) new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new PhoneError("unknown time zone"); }
    out.timeZone = tz;
  }
  return out;
}

const L = (en: string, zh: string) => ({ en, "zh-hans": zh });

const setup = setupProvider({
  phone: {
    async check(ctx) {
      const mine = await phoneOf(ctx).model.targets("mine");
      return mine.length ? { done: true, detail: L(mine.map(d => d.name).join(", "), mine.map(d => d.name).join("、")) } : { done: false };
    },
    // The user's turn, not a failure: show the page and leave the step to do; `check` completes it once a device is there.
    async run({ context }) { await context.links.open("pkm://phone/open/pkm.phone-notify%2Fphone").catch(() => undefined); },
  },
  allow: {
    async check(ctx) {
      const s = await phoneOf(ctx).vault.state();
      return s.state === "ready" ? { done: true, detail: L("PKM may use the Bark keys", "PKM 可以使用 Bark 密钥") }
        : s.state === "locked" ? { done: false, problem: { message: L("Phone notifications needs your permission to use the Bark device keys.", "手机通知需要你允许它使用 Bark 设备密钥。"), code: "needs-approval",
          approval: s.approval && s.approval !== "?" ? { id: s.approval, state: "pending", title: "Phone notifications wants to use the Bark device keys", kind: "permission" } : null } }
        : { done: false };
    },
    async run({ context }) {
      const s = await phoneOf(context).vault.state();
      if (s.state === "locked") await context.links.open("pkm://phone/open/shell%2Fapprovals").catch(() => undefined);
    },
  },
  test: {
    async check(ctx) {
      const at = (await phoneOf(ctx).model.config()).testDeliveredAt;
      return at ? { done: true, detail: L(`Delivered ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`, `已送达 ${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`) } : { done: false };
    },
    async run({ context }) {
      const r = await sendTest(phoneOf(context));
      if (r.state !== "delivered" && r.state !== "partial")
        throw new SetupError(r.message, L("Check the device on the Phone notifications page and try again.", "请在“手机通知”页面检查设备后重试。"), r.reason, L(r.message, r.message));
    },
  },
});

async function sendTest(phone: Phone, id?: string) {
  const lang = await phone.lang();
  const target = id ? await phone.model.target(id) : null;
  return phone.send({
    title: lang === "zh" ? "PKM 测试通知" : "PKM test notification",
    body: lang === "zh" ? "如果你看到这条，手机通知已就绪。重要的事情 PKM 会发到这里。" : "If you see this, phone notifications work. PKM sends what needs you here.",
    level: "active", source: "test", ...(target?.kind === "person" ? { recipient: target.id } : target ? { device: target.id } : {}),
  }, { kind: "user", id: "user:local", label: "you" });
}

// ---- rules ---------------------------------------------------------------------------------------------------------

async function ruleEnabled(phone: Phone, rule: RuleId) { return (await phone.model.rules())[rule].enabled; }

async function onApproval(event: PkmEvent, ctx: PluginContext) {
  const a = event.payload as ApprovalLike | undefined;
  if (event.kind !== "event" || !a?.id) return;
  const phone = phoneOf(ctx);
  if (a.state === "approved") void phone.welcome().catch(() => undefined);
  await noteApproval(ctx, a, phone.now());
  await lookSoon(ctx);
  const decided = a as ApprovalLike & { action?: string; resource?: string };
  if (a.owner === ctx.id && decided.action === "phone.source" && decided.resource && (a.state === "approved" || a.state === "denied")) {
    const src = await phone.model.source(decided.resource);
    if (src?.state === "pending" && src.approval === a.id) await phone.decideSource(src.id, a.state === "approved" ? "allowed" : "blocked");
    return;
  }
  if (a.state !== "pending") { await ctx.store.commit({ changes: [{ key: `due:${a.id}`, value: null }] }); return; }
  if (a.owner === ctx.id || !(await ruleEnabled(phone, "approvals"))) return;
  const delay = ((await phone.model.rules()).approvals.delayMinutes ?? 0) * 60_000;
  if (!delay) { if (!(await isMuted(ctx, a.id))) await phone.alert(approvalAlert(a)); return; }
  await ctx.store.commit({ changes: [{ key: `due:${a.id}`, value: { at: Date.now() + delay, approval: a } }] });
  await armDue(ctx);
}

async function armDue(ctx: PluginContext) {
  const due = (await ctx.store.list<{ at: number }>({ prefix: "due:", limit: 200 })).entries;
  if (!due.length) return;
  const next = Math.min(...due.map(e => e.value.at));
  await ctx.timers.set("due", { delayMs: Math.max(1000, next - Date.now()) });
}

async function fireDue(ctx: PluginContext) {
  const phone = phoneOf(ctx);
  for (const e of (await ctx.store.list<{ at: number; approval: ApprovalLike }>({ prefix: "due:", limit: 200 })).entries) {
    if (e.value.at > Date.now()) continue;
    await ctx.store.commit({ changes: [{ key: e.key, value: null }] });
    // Still pending: a decision, an expiry or a withdrawal would have removed this entry (onApproval).
    if (await isMuted(ctx, e.value.approval.id)) continue;
    await phone.alert(approvalAlert(e.value.approval));
  }
  await armDue(ctx);
}

async function checkPeers(ctx: PluginContext) {
  const phone = phoneOf(ctx);
  if (!(await ruleEnabled(phone, "portal"))) return;
  const peers = (await phone.peers()).filter(p => p.mine);
  for (const p of peers) {
    const key = `off:${p.hostId}`;
    const rec = (await ctx.store.get<{ since: number; alerted?: boolean }>(key)).value;
    if (p.online) { if (rec) await ctx.store.commit({ changes: [{ key, value: null }] }); continue; }
    const since = rec?.since ?? (p.lastSeen || Date.now());
    if (!rec) { await ctx.store.commit({ changes: [{ key, value: { since } }] }); continue; }
    const minutes = Math.round((Date.now() - since) / 60_000);
    if (!rec.alerted && minutes >= 10) {
      await phone.alert(peerOfflineAlert(p, since, minutes));
      await ctx.store.commit({ changes: [{ key, value: { since, alerted: true } }] });
    }
  }
}

async function tick(ctx: PluginContext) {
  const phone = phoneOf(ctx);
  await checkPeers(ctx).catch(error => ctx.log.warn(`peers: ${(error as Error).message}`));
  await phone.tidyInvites().catch(() => undefined);
  const dirty = (await ctx.store.get<boolean>("syncDirty")).value;
  const synced = (await ctx.store.get<number>("syncedAt")).value ?? 0;
  if (dirty || Date.now() - synced > 30 * 60_000) await phone.syncPeers({ auto: true }).catch(error => ctx.log.warn(`sync: ${(error as Error).message}`));
  const pruned = (await ctx.store.get<number>("prunedAt")).value ?? 0;
  if (Date.now() - pruned > 86_400_000) {
    await phone.model.pruneHistory().catch(() => undefined);
    await phone.model.pruneDedupe().catch(() => undefined);
    await ctx.store.commit({ changes: [{ key: "prunedAt", value: Date.now() }] });
  }
}

const alertOf = (f: (p: Record<string, unknown>, topic: string) => ReturnType<typeof syncAlert>) => async (event: PkmEvent, ctx: PluginContext) => {
  if (event.kind !== "event" || !event.payload || typeof event.payload !== "object") return;
  const alert = f(event.payload as Record<string, unknown>, event.topic ?? "");
  if (alert) await phoneOf(ctx).alert(alert);
};

// ---- the plugin ----------------------------------------------------------------------------------------------------

export default definePlugin({
  async activate(ctx) {
    await ctx.timers.set("tick", { everyMs: 5 * 60_000 }).catch(error => ctx.log.warn(`timer: ${(error as Error).message}`));
    await lookSoon(ctx).catch(error => ctx.log.warn(`timer: ${(error as Error).message}`));
  },
  async deactivate(ctx) { phoneOf(ctx).stopPairing(); phones.delete(ctx.dataDir); },

  commands: {
    test: async (_args, ctx, call) => { userOnly(call, "a test notification"); return sendTest(phoneOf(ctx)); },
  },

  tools: {
    phone_notify: (args, ctx, call) => toolSend(args ?? {}, ctx, call, "phone_notify"),
    bark_push: (args, ctx, call) => toolSend(args ?? {}, ctx, call, "bark_push"),
    phone_watch: async (args, ctx, call) => {
      try { return text(await setWatch(phoneOf(ctx), call, args ?? {})); }
      catch (error) { return text({ ok: false, reason: (error as PhoneError).reason ?? "invalid", message: (error as Error).message }, true); }
    },
    phone_sync: async (args, ctx, call) => {
      const peer = (args ?? {}).portalPeer as { hostId?: string; alias?: string; ownership?: string } | undefined;
      if (call.actor !== "plugin:pkm.portal-network" || peer?.ownership !== "mine" || !peer.hostId)
        return text({ ok: false, error: "phone_sync is only for PKM on your own machines (over the Portal)" }, true);
      try { return text(await phoneOf(ctx).syncInbound(String(args.op ?? ""), args, { hostId: peer.hostId, alias: peer.alias ?? peer.hostId })); }
      catch (error) { return text({ ok: false, error: (error as Error).message }, true); }
    },
  },

  capabilities: {
    "pkm.notify.phone": {
      // The Action `notify_me` (`contributes.automations`, automations.ts).
      "automations.notify_me": async (p, ctx, call) => { const phone = phoneOf(ctx), caller = await phone.callerOf(call).catch(fail); return notifyMe(a => phone.send(sendInput(a, "pkm.notify.phone", false), caller), p); },
      describe: async (_p, ctx, call) => {
        const phone = phoneOf(ctx);
        const caller = await phone.callerOf(call).catch(fail);
        return { ready: (await phone.model.targets("mine")).some(t => t.enabled), levels: ["passive", "active", "timeSensitive", "critical"], ...(await recipientsFor(phone, caller)) };
      },
      recipients: async (_p, ctx, call) => { const phone = phoneOf(ctx); return recipientsFor(phone, await phone.callerOf(call).catch(fail)); },
      watch: async (p, ctx, call) => { try { return await setWatch(phoneOf(ctx), call, p ?? {}); } catch (error) { return fail(error); } },
      unwatch: async (p, ctx, call) => { try { return await setWatch(phoneOf(ctx), call, { ...(p ?? {}), off: true }); } catch (error) { return fail(error); } },
      send: async (p, ctx, call) => {
        const phone = phoneOf(ctx);
        const args = (p ?? {}) as Record<string, unknown>;
        const caller = await phone.callerOf(call, args).catch(fail);
        return phone.send(sendInput({ ...args, request_id: args.requestId ?? args.request_id }, "pkm.notify.phone", false), caller);
      },
    },
    "pkm.phone-notify": {
      state: async (_p, ctx) => phoneOf(ctx).snapshot(),
      history: async (p, ctx) => ({ entries: await phoneOf(ctx).model.history(Number(p?.limit ?? 100)) }),
      "keys.check": async (_p, ctx, call) => { userOnly(call, "using the keys"); const v = phoneOf(ctx).vault; v.reset(); return v.state(); },
      "server.set": async (p, ctx, call) => {
        userOnly(call, "the Bark server");
        let server: string;
        try { server = normalizeServer(String(p?.server ?? "")); } catch (error) { throw new PkmCallError("failed", (error as Error).message, "invalid"); }
        if (new URL(server).hostname !== new URL(PUBLIC_SERVER).hostname) {
          // One global approval; the view shows Allow / Deny on it and saves the address once allowed.
          const r = await requestPermission(ctx, { network: [egressOf(server)], reason: "Send phone notifications through your Bark server",
            want: { en: `send phone notifications through ${new URL(server).host}`, "zh-hans": `通过 ${new URL(server).host} 发送手机通知` }, again: true });
          if (!r.granted) return { server, granted: false, approval: r.approval?.id ?? null };
        }
        await phoneOf(ctx).model.setConfig({ server });
        return { server, granted: true };
      },
      "config.set": async (p, ctx, call) => {
        userOnly(call, "phone notification settings");
        try { return await phoneOf(ctx).model.setConfig(checkConfigPatch((p?.patch ?? {}) as Record<string, unknown>)); } catch (error) { return fail(error); }
      },
      "rules.set": async (p, ctx, call) => {
        userOnly(call, "the rules");
        const phone = phoneOf(ctx);
        const id = String(p?.id ?? "") as RuleId;
        if (!(RULE_IDS as readonly string[]).includes(id)) throw new PkmCallError("failed", `unknown rule ${id}`, "invalid");
        try { const next = checkRulePatch(id, p?.patch, (await phone.model.rules())[id]); await phone.model.setRule(id, next); return next; }
        catch (error) { throw new PkmCallError("failed", (error as Error).message, "invalid"); }
      },
      "device.add": async (p, ctx, call) => {
        userOnly(call, "adding a device");
        const kind = p?.kind === "person" ? "person" : "mine";
        try { return await phoneOf(ctx).addByInput(kind, String(p?.name ?? ""), String(p?.input ?? ""), { maxLevel: isLevel(p?.maxLevel) ? p.maxLevel : undefined }); }
        catch (error) { throw new PkmCallError("failed", (error as Error).message, (error as PhoneError).reason ?? "invalid"); }
      },
      "device.update": async (p, ctx, call) => {
        userOnly(call, "changing a device");
        try { return await phoneOf(ctx).updateTarget(String(p?.id ?? ""), (p?.patch ?? {}) as Record<string, unknown>); }
        catch (error) { throw new PkmCallError("failed", (error as Error).message, "invalid"); }
      },
      "device.remove": async (p, ctx, call) => { userOnly(call, "removing a device"); await phoneOf(ctx).removeTarget(String(p?.id ?? "")); return { removed: true }; },
      "invite.create": async (p, ctx, call) => {
        userOnly(call, "an invite");
        const kind = p?.kind === "person" ? "person" : "mine";
        try { return await phoneOf(ctx).createInvite(kind, String(p?.name ?? ""), { maxLevel: isLevel(p?.maxLevel) ? p.maxLevel : undefined }); }
        catch (error) { throw new PkmCallError("failed", (error as Error).message, "pairing"); }
      },
      "invite.cancel": async (p, ctx, call) => { userOnly(call, "an invite"); await phoneOf(ctx).cancelInvite(String(p?.id ?? "")); return { cancelled: true }; },
      test: async (p, ctx, call) => { userOnly(call, "a test notification"); return sendTest(phoneOf(ctx), typeof p?.id === "string" ? p.id : undefined); },
      "source.update": async (p, ctx, call) => {
        userOnly(call, "a source");
        const phone = phoneOf(ctx);
        const src = await phone.model.source(String(p?.id ?? ""));
        if (!src) throw new PkmCallError("failed", `no source ${String(p?.id)}`, "invalid");
        try { const next = { ...src, ...checkSourcePatch((p?.patch ?? {}) as Record<string, unknown>) }; await phone.model.putSource(next); return next; }
        catch (error) { return fail(error); }
      },
      "source.decide": async (p, ctx, call) => {
        userOnly(call, "a source");
        const state = p?.state === "allowed" ? "allowed" : p?.state === "blocked" ? "blocked" : null;
        if (!state) throw new PkmCallError("failed", "state: allowed or blocked", "invalid");
        const phone = phoneOf(ctx);
        const src = await phone.model.source(String(p?.id ?? ""));
        if (src?.approval) await ctx.call("pkm.approvals", "cancel", { id: src.approval }).catch(() => undefined);
        try { return await phone.decideSource(String(p?.id ?? ""), state); } catch (error) { return fail(error); }
      },
      "source.remove": async (p, ctx, call) => { userOnly(call, "a source"); await phoneOf(ctx).model.dropSource(String(p?.id ?? "")); return { removed: true }; },
      "watch.set": async (p, ctx, call) => { userOnly(call, "a Chat's notification"); try { return await setWatch(phoneOf(ctx), call, p ?? {}); } catch (error) { return fail(error); } },
      "sync.now": async (_p, ctx, call) => { userOnly(call, "sharing My devices"); return { results: await phoneOf(ctx).syncPeers() }; },
    },
    "pkm.setup": setup,
  },

  events: {
    "pkm.approval.changed": onApproval,
    "sync.failed": alertOf((p, topic) => syncAlert(topic, p)),
    "attention.changed": async (_event, ctx) => { await lookSoon(ctx); },
    // Paged with everything else that waits (Needs You), unless that is off.
    "sync.conflict": async (event, ctx) => { if (!(await ruleEnabled(phoneOf(ctx), "needs"))) await alertOf((p, topic) => syncAlert(topic, p))(event, ctx); },
    "$kernel.plugin.crashed": alertOf((p, topic) => pluginAlert(topic, p, PLUGIN)),
    "$kernel.plugin.over-budget": alertOf((p, topic) => pluginAlert(topic, p, PLUGIN)),
    "workflows.actions.run": alertOf(p => actionAlert(p)),
    "chat.turn.completed": async (event, ctx) => {
      const p = (event.payload ?? {}) as Record<string, unknown>;
      if (event.kind !== "event" || typeof p.sessionId !== "string") return;
      await phoneOf(ctx).model.noteChat(p.sessionId, String(p.outcome ?? ""), Date.now());
      const alert = chatAlert(p);
      if (alert && !(p.outcome === "blocked" && await ruleEnabled(phoneOf(ctx), "needs"))) await phoneOf(ctx).alert(alert);
    },
    "agent.session.message": alertOf(p => agentJobAlert(p)),
    "desktop.task.changed": async (event, ctx) => {
      const state = (event.payload as { state?: unknown } | undefined)?.state, rules = await phoneOf(ctx).model.rules();
      // Its permission is an approval and its "Your turn" a Needs You item: said once, there.
      if (state === "needs-grant" && (rules.needs.enabled || rules.approvals.enabled) || state === "handoff" && rules.needs.enabled) return;
      await alertOf((p, topic) => desktopAlert(topic, p))(event, ctx);
    },
    "desktop.task.ended": alertOf((p, topic) => desktopAlert(topic, p)),
    "pkm.portal.changed": async (_event, ctx) => { phoneOf(ctx).portalChanged(); },
  },

  timers: {
    tick: async (_t, ctx) => tick(ctx),
    due: async (_t, ctx) => fireDue(ctx),
    needs: async (_t, ctx) => lookAtNeeds(ctx, phoneOf(ctx)),
  },

  links: {
    phone: {
      resolve(link) {
        const [what, ...rest] = link.segments;
        if (what === "open" && rest.length) {
          const route = rest.join("/");
          if (!/^[a-z0-9.-]+\/[a-z0-9.-]+$/i.test(route)) return { exists: false, reason: "not a PKM view" };
          return { exists: true, kind: "view", title: route, target: { view: route } };
        }
        return { exists: true, kind: "view", title: "Phone notifications", target: { view: "phone" } };
      },
    },
  },
});

import * as barkLib from "./bark.js";
import * as limitsLib from "./limits.js";
import * as syncLib from "./sync.js";
import * as rulesLib from "./rules.js";
/** For tests only: the pure parts and the service. */
export const internals = { notifyMe, lookAtNeeds, bark: barkLib, limits: limitsLib, sync: syncLib, rules: rulesLib, Phone, canonical, validWindow, usePhone, phoneOf };
