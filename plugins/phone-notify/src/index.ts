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
import { definePlugin, PkmCallError, setupProvider, SetupError, type CallInfo, type PkmEvent, type PluginContext } from "@pkm/sdk";
import { isLevel, normalizeServer, egressOf, PUBLIC_SERVER, type Level } from "./bark.js";
import { validWindow } from "./limits.js";
import type { Config } from "./model.js";
import { canonical, type Caller, Phone, PhoneError, PLUGIN, type SendInput } from "./notify.js";
import { actionAlert, approvalAlert, type ApprovalLike, chatAlert, checkRulePatch, desktopAlert, peerOfflineAlert, pluginAlert, RULE_IDS, type RuleId, syncAlert } from "./rules.js";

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
  const mine = (await phone.model.targets("mine")).filter(t => t.enabled);
  const meAllowed = caller.kind === "user" || caller.kind === "kernel" || (caller.kind === "peer" ? caller.peer!.mine || config.mePeers.includes(caller.peer!.hostId) : config.localCallers);
  if (meAllowed && mine.length) out.push({ id: "me", name: "me", maxLevel: "critical" });
  for (const p of await phone.model.targets("person")) {
    if (!p.enabled) continue;
    const ok = caller.kind === "user" || (["agent", "program", "plugin"].includes(caller.kind) && p.callers.includes("agents"))
      || (caller.kind === "peer" && (p.callers.includes(`peer:${caller.peer!.hostId}`) || (caller.peer!.mine && p.callers.includes("mine"))));
    if (ok) out.push({ id: p.id, name: p.name, maxLevel: p.maxLevel });
  }
  return { recipients: out, critical: config.criticalFromCallers };
}

function checkConfigPatch(p: Record<string, unknown>): Partial<Config> {
  const out: Partial<Config> = {};
  if (p.criticalFromCallers !== undefined) { if (!["ask", "allow", "never"].includes(String(p.criticalFromCallers))) throw new PhoneError("criticalFromCallers: ask, allow or never"); out.criticalFromCallers = p.criticalFromCallers as Config["criticalFromCallers"]; }
  if (p.criticalFromPkm !== undefined) out.criticalFromPkm = p.criticalFromPkm === true;
  if (p.localCallers !== undefined) out.localCallers = p.localCallers === true;
  if (p.machineLabel !== undefined) out.machineLabel = String(p.machineLabel).replace(/[\u0000-\u001f[\]]/g, "").trim().slice(0, 40);
  if (p.linkStyle !== undefined) { if (!["vscode", "pkm", "none"].includes(String(p.linkStyle))) throw new PhoneError("linkStyle: vscode, pkm or none"); out.linkStyle = p.linkStyle as Config["linkStyle"]; }
  if (p.language !== undefined) { if (!["auto", "en", "zh"].includes(String(p.language))) throw new PhoneError("language: auto, en or zh"); out.language = p.language as Config["language"]; }
  if (p.timeZone !== undefined) {
    const tz = String(p.timeZone).slice(0, 64);
    try { if (tz) new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new PhoneError("unknown time zone"); }
    out.timeZone = tz;
  }
  if (p.mePeers !== undefined) {
    if (!Array.isArray(p.mePeers)) throw new PhoneError("mePeers: Host IDs");
    out.mePeers = p.mePeers.filter((h): h is string => typeof h === "string" && /^[0-9a-f-]{36}$/.test(h)).slice(0, 32);
  }
  if (p.relayHost !== undefined) out.relayHost = String(p.relayHost).slice(0, 64);
  return out;
}

const L = (en: string, zh: string) => ({ en, "zh-hans": zh });

const setup = setupProvider({
  phone: {
    async check(ctx) {
      const mine = await phoneOf(ctx).model.targets("mine");
      return mine.length ? { done: true, detail: L(mine.map(d => d.name).join(", "), mine.map(d => d.name).join("、")) } : { done: false };
    },
    async run({ context }) {
      await context.links.open("pkm://phone/open/pkm.phone-notify%2Fphone").catch(() => undefined);
      throw new SetupError("add your iPhone in Settings › Phone notifications",
        L("Open Settings › Phone notifications › My devices: scan the QR code with your iPhone's camera, or paste the address the Bark app shows.",
          "打开 设置 › 手机通知› 我的设备：用 iPhone 相机扫描二维码，或粘贴 Bark 应用里显示的地址。"), "open-view",
        L("Add your iPhone on the Phone notifications page (it is open now).", "请在“手机通知”页面添加你的 iPhone（已为你打开）。"));
    },
  },
  allow: {
    async check(ctx) {
      const s = await phoneOf(ctx).vault.state();
      return s.state === "ready" ? { done: true, detail: L("PKM may use the Bark keys", "PKM 可以使用 Bark 密钥") }
        : s.state === "locked" ? { done: false, problem: { message: L("Waiting for your approval in Activity › Approvals", "正在等待你在 活动 › 审批 中批准"), code: "keys-locked" } } : { done: false };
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
  if (a.state !== "pending") { await ctx.store.commit({ changes: [{ key: `due:${a.id}`, value: null }] }); return; }
  if (a.owner === ctx.id || !(await ruleEnabled(phone, "approvals"))) return;
  const delay = ((await phone.model.rules()).approvals.delayMinutes ?? 0) * 60_000;
  if (!delay) { await phone.alert(approvalAlert(a)); return; }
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
    let current: ApprovalLike | null = null;
    try { current = await ctx.call<ApprovalLike>("pkm.approvals", "get", { id: e.value.approval.id }); } catch { current = null; }
    if (current?.state === "pending") await phone.alert(approvalAlert(current));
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
  await phone.closeRelayIfIdle().catch(() => undefined);
  const dirty = (await ctx.store.get<boolean>("syncDirty")).value;
  const synced = (await ctx.store.get<number>("syncedAt")).value ?? 0;
  if (dirty || Date.now() - synced > 30 * 60_000) await phone.syncPeers().catch(error => ctx.log.warn(`sync: ${(error as Error).message}`));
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
  },
  async deactivate(ctx) { await phoneOf(ctx).relay.stop(); phones.delete(ctx.dataDir); },

  commands: {
    test: async (_args, ctx, call) => { userOnly(call, "a test notification"); return sendTest(phoneOf(ctx)); },
  },

  tools: {
    phone_notify: (args, ctx, call) => toolSend(args ?? {}, ctx, call, "phone_notify"),
    bark_push: (args, ctx, call) => toolSend(args ?? {}, ctx, call, "bark_push"),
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
      describe: async (_p, ctx, call) => {
        const phone = phoneOf(ctx);
        const caller = await phone.callerOf(call).catch(fail);
        return { ready: (await phone.model.targets("mine")).some(t => t.enabled), levels: ["passive", "active", "timeSensitive", "critical"], ...(await recipientsFor(phone, caller)) };
      },
      recipients: async (_p, ctx, call) => { const phone = phoneOf(ctx); return recipientsFor(phone, await phone.callerOf(call).catch(fail)); },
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
          const r = await ctx.call<{ granted: boolean; approval?: { id: string } }>("pkm.permissions", "request", { network: [egressOf(server)], reason: "Send phone notifications through your Bark server" });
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
        try { return await phoneOf(ctx).addByInput(kind, String(p?.name ?? ""), String(p?.input ?? ""), { maxLevel: isLevel(p?.maxLevel) ? p.maxLevel : undefined, callers: Array.isArray(p?.callers) ? p.callers : undefined }); }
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
        return phoneOf(ctx).createInvite(kind, String(p?.name ?? ""), p?.lan !== false,
          { maxLevel: isLevel(p?.maxLevel) ? p.maxLevel : undefined, callers: Array.isArray(p?.callers) ? p.callers.filter((c: unknown) => typeof c === "string") : undefined });
      },
      "invite.cancel": async (p, ctx, call) => { userOnly(call, "an invite"); await phoneOf(ctx).cancelInvite(String(p?.id ?? "")); return { cancelled: true }; },
      test: async (p, ctx, call) => { userOnly(call, "a test notification"); return sendTest(phoneOf(ctx), typeof p?.id === "string" ? p.id : undefined); },
      "sync.now": async (_p, ctx, call) => { userOnly(call, "sharing My devices"); return { results: await phoneOf(ctx).syncPeers() }; },
    },
    "pkm.setup": setup,
  },

  events: {
    "pkm.approval.changed": onApproval,
    "sync.failed": alertOf((p, topic) => syncAlert(topic, p)),
    "sync.conflict": alertOf((p, topic) => syncAlert(topic, p)),
    "$kernel.plugin.crashed": alertOf((p, topic) => pluginAlert(topic, p, PLUGIN)),
    "$kernel.plugin.over-budget": alertOf((p, topic) => pluginAlert(topic, p, PLUGIN)),
    "workflows.actions.run": alertOf(p => actionAlert(p)),
    "chat.turn.completed": alertOf(p => chatAlert(p)),
    "desktop.task.changed": alertOf((p, topic) => desktopAlert(topic, p)),
    "desktop.task.ended": alertOf((p, topic) => desktopAlert(topic, p)),
    "pkm.portal.changed": async (_event, ctx) => {
      // A machine came online (or went away): share My devices if something is waiting, check who is offline.
      const phone = phoneOf(ctx);
      if ((await ctx.store.get<boolean>("syncDirty")).value) phone.syncSoon();
    },
  },

  timers: {
    tick: async (_t, ctx) => tick(ctx),
    due: async (_t, ctx) => fireDue(ctx),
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
export const internals = { bark: barkLib, limits: limitsLib, sync: syncLib, rules: rulesLib, Phone, canonical, validWindow, usePhone, phoneOf };
