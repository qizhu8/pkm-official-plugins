/**
 * pkm.chatroom — Chatrooms, port of legacy PKM Chatroom: host Rooms on this machine's Chat Hub (legacy protocol and
 * Room storage under `<Root>/chatrooms/`), join Rooms hosted elsewhere (Magic Links, reconnect, resume), messages,
 * presence, moderation.
 *
 * It is also a `pkm.channel` connector: `pkm.outbound` delivers messages drafted for someone through it (channel = a
 * connected Room), so speaking in a Room on someone's behalf passes the outbound policy (allow rule or the user's
 * approval of the exact message, rate limits, no blind resends). Only pkm.outbound may call `pkm.channel`; other
 * plugins cannot post through `pkm.chatroom` either — only the user can.
 */
import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { definePlugin, PkmCallError, type CallInfo, type PkmUrl, type PluginContext } from "@pkm/sdk";
import type { SecretStorageLike } from "./chat-room-credentials.js";
import type { ChatMessage, ChatMode, MemberKind, ReplyPolicy } from "./chatroom-protocol.js";
import { egressEntry, sandboxed } from "./egress.js";
import { KeepAlive } from "./keepalive.js";
import { ChatroomService, DEFAULT_HUB_PORT, type Connection, type ConnectionRecord } from "./service.js";
import { AgentTools, CHAT_TOOLS } from "./agents.js";
import { RoomCollaboration } from "./collaboration.js";
import { ICON_PNG_BASE64 } from "./icon.js";
import { syncRoomDatabases } from "./databases.js";
import { projectsOverview as buildProjectsOverview } from "./projects-overview.js";
import { CHAT_SESSION_IDLE, CHAT_TURN_COMPLETED, type ChatTurnCompletedEvent } from "@pkm/sdk/contracts/chat-inbox";

const OUTBOUND = "pkm.outbound";
const WATCHDOG = "watchdog";
const MAX_EVENT_TEXT = 4000;

interface Instance { service?: ChatroomService; keepAlive: KeepAlive; restored?: Promise<void>; agents?: AgentTools; collab?: RoomCollaboration;
  settings: Record<string, unknown>; roomDatabases?: Promise<unknown> }
const instances = new Map<string, Instance>();
const instance = (context: PluginContext): Instance => {
  let found = instances.get(context.dataDir);
  if (!found) instances.set(context.dataDir, found = { keepAlive: new KeepAlive(context, "chatroom.link"), settings: {} });
  return found;
};

/** Typed settings (manifest `contributes.settings`, legacy keys `personalKnowledge.chat*`), read through pkm.settings. */
export const SETTINGS: Record<string, unknown> = { hubPort: DEFAULT_HUB_PORT, hubUrl: "", defaultRoom: "general", displayName: "", sharedSecret: "",
  inviteHost: "", historyLimitMB: 10, browserPagePreview: false };
async function setting<T>(context: PluginContext, key: string): Promise<T> {
  const fallback = SETTINGS[key] as T;
  try { return (await context.call<{ value: T }>("pkm.settings", "get", { key: `${context.id}/${key}`, default: fallback })).value ?? fallback; }
  catch { return fallback; }
}
async function refreshSettings(context: PluginContext) {
  const self = instance(context);
  for (const key of Object.keys(SETTINGS)) self.settings[key] = await setting(context, key);
  // Legacy: Magic Links fall back to the machine's external link host (pkm.portal-network setting externalLinkHost).
  try { self.settings.externalLinkHost = (await context.call<{ value: string }>("pkm.settings", "get", { key: "pkm.portal-network/externalLinkHost", default: "" })).value ?? ""; }
  catch { self.settings.externalLinkHost = ""; }
  return self.settings;
}
const userName = (context: PluginContext, given: unknown) => {
  const name = String(given ?? "").trim() || String(instance(context).settings.displayName ?? "").trim();
  if (name) return name;
  try { return os.userInfo().username || "Host"; } catch { return "Host"; }
};

function agentsOf(context: PluginContext): AgentTools {
  const self = instance(context);
  return self.agents ??= new AgentTools(context, () => ready(context), context.manifest.version);
}
function collabOf(context: PluginContext): RoomCollaboration {
  const self = instance(context);
  return self.collab ??= new RoomCollaboration(context, () => ready(context), roomsDirOf(context.dataDir));
}

/** Legacy Rooms live in `<Knowledge Root>/chatrooms/`. */
export function roomsDirOf(dataDir: string): string {
  if (process.env.PKM_ROOT) return path.join(process.env.PKM_ROOT, "chatrooms");
  const marker = `${path.sep}.pkm${path.sep}kernel${path.sep}data${path.sep}`;
  const at = dataDir.lastIndexOf(marker);
  return at > 0 ? path.join(dataDir.slice(0, at), "chatrooms") : path.join(dataDir, "chatrooms");
}

function installationId(dataDir: string): string {
  const file = path.join(dataDir, "installation-id");
  try { const id = fs.readFileSync(file, "utf8").trim(); if (id) return id; } catch { /* first start */ }
  const id = randomUUID();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, id, { mode: 0o600 });
  return id;
}

/** In the sandbox only allowlisted hosts are reachable; others need the user's grant (pkm.permissions, 1.14). */
async function allowEgress(context: PluginContext, url: string, reason: string) {
  if (!sandboxed()) return;
  const entry = egressEntry(url);
  const asked = await context.call<{ granted: boolean; approval?: { id: string } }>("pkm.permissions", "request", { network: [entry], reason });
  if (!asked.granted) throw new PkmCallError("rejected", `approval-required: reaching ${entry} needs your approval (approval ${asked.approval?.id ?? "?"}); approve it, then try again`, "approval-required");
}

function get(context: PluginContext): ChatroomService {
  const self = instance(context);
  if (self.service) return self.service;
  const secrets: SecretStorageLike = {
    get: async key => (await context.call<{ value: string | null }>("pkm.secrets", "get", { key })).value ?? undefined,
    store: async (key, value) => { await context.call("pkm.secrets", "set", { key, value }); },
    delete: async key => { await context.call("pkm.secrets", "delete", { key }); },
  };
  const service: ChatroomService = self.service = new ChatroomService({
    dataDir: context.dataDir,
    roomsDir: roomsDirOf(context.dataDir),
    installationId: installationId(context.dataDir),
    historyLimitBytes: Math.max(1, Number(self.settings.historyLimitMB ?? 10)) * 1024 * 1024,
    secrets,
    saveJoined: async records => {
      await context.store.commit({ changes: [{ key: "joined", value: records }] });
      if (records.length) await context.timers.set(WATCHDOG, { everyMs: 60_000 }); else await context.timers.cancel(WATCHDOG);
    },
    log: line => context.log.info(line),
    ingress: async (port, bind) => {
      try { return await context.network.listen({ port, bind }); }
      catch (error) {
        if (bind !== "lan" || (error as { reason?: string }).reason !== "approval-required") throw error;
        // Hosting for other machines needs the user's grant; ask once, then the user retries (or the grant exists already).
        const asked = await context.call<{ granted: boolean; approval?: { id: string } }>("pkm.permissions", "request", { listen: ["lan"], reason: "host Chatrooms for other machines" });
        if (asked.granted) return context.network.listen({ port, bind });
        throw new PkmCallError("rejected", `approval-required: hosting Rooms for other machines needs your approval (approval ${asked.approval?.id ?? "?"}); approve it, or host on 127.0.0.1`, "approval-required");
      }
    },
    allowEgress: url => allowEgress(context, url, "join a Chatroom"),
    message: (connection, message) => {
      if (connection.kind === "hosted" || connection.kind === "joined") publishMessage(context, connection, message);
      if (connection.kind === "agent") agentsOf(context).onMessage(connection, message);
      if (connection.kind === "managed") collabOf(context).onAgentMessage(connection, message);
      if (connection.kind === "hosted") void collabOf(context).onHostMessage(connection, message);
    },
    history: (connection, messages) => {
      if (connection.kind === "agent") agentsOf(context).onHistory(connection, messages);
      if (connection.kind === "managed") for (const message of messages) collabOf(context).onAgentMessage(connection, message);
      if (connection.kind === "hosted") void collabOf(context).onHostHistory(connection);
    },
    statusChanged: connection => { if (connection.kind === "agent") agentsOf(context).onStatus(connection); },
    changed: () => { if (service.active) void self.keepAlive.hold(); else void self.keepAlive.release(); },
  });
  service.hub.setBrowserPage(() => self.settings.browserPagePreview === true, Buffer.from(ICON_PNG_BASE64, "base64"));
  self.restored = (async () => {
    const saved = (await context.store.get<ConnectionRecord[]>("joined")).value ?? [];
    await service.restore(saved);
    if (service.active) void self.keepAlive.hold();
  })().catch(error => context.log.warn(`restore joined Rooms: ${String(error)}`));
  return service;
}

/** Room databases → pkm.data (in the background: it never delays a Room operation). */
function registerRooms(context: PluginContext): Promise<unknown> {
  const self = instance(context);
  return self.roomDatabases = (self.roomDatabases ?? Promise.resolve()).then(async () => {
    const stored = await (await ready(context)).listStoredRooms().catch(() => []);
    return syncRoomDatabases(context, roomsDirOf(context.dataDir), new Map(stored.map(room => [room.roomId, room.roomName])));
  }).catch(error => context.log.warn(`Room databases: ${(error as Error).message}`));
}

async function ready(context: PluginContext): Promise<ChatroomService> {
  const service = get(context);
  await instance(context).restored;
  return service;
}

function publishMessage(context: PluginContext, connection: Connection, message: ChatMessage): void {
  const mine = !!message.fromId && message.fromId === connection.participantId;
  const mentionsMe = (message.recipients ?? []).some(name => name === "all" || name.toLocaleLowerCase() === connection.user.toLocaleLowerCase());
  void context.publish("pkm.chatroom.message", {
    connection: connection.id, roomId: connection.roomId ?? null, room: connection.room, id: message.id, from: message.from, fromId: message.fromId,
    kind: message.kind, system: !!message.system, ts: message.ts, recipients: message.recipients ?? [], mine, mentionsMe,
    replyPolicy: message.replyPolicy ?? null, text: message.text.slice(0, MAX_EVENT_TEXT), truncated: message.text.length > MAX_EVENT_TEXT,
  }, { operationId: `msg:${connection.id}:${message.id}` }).catch(error => context.log.warn(`message event: ${String(error)}`));
}

const isUser = (call: CallInfo) => call.caller === null && (call.actor === undefined || call.actor === "user:local" || call.actor === "user:remote");
const RECENTS_KEY = "recents";
/** A legacy recent Room (`pk.chat.recents`) without its secret. */
interface RecentRoom { id: string; url: string; room: string; roomId?: string; user: string; host: boolean; port: number; lastJoined: number }
function validRecent(value: any): RecentRoom {
  const text = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
  if (!value || typeof value !== "object" || !text(value.id, 2048) || !text(value.url, 2048) || !/^(wss?|https?):\/\//.test(value.url) || !text(value.room, 256) || !text(value.user, 256)
    || (value.roomId !== undefined && !text(value.roomId, 256)) || typeof value.host !== "boolean" || !Number.isSafeInteger(value.port) || value.port < 0 || value.port > 65535
    || !Number.isFinite(value.lastJoined)) throw new Error("Invalid legacy recent Room.");
  return { id: value.id, url: value.url, room: value.room, ...(value.roomId ? { roomId: value.roomId } : {}), user: value.user, host: value.host, port: value.port, lastJoined: value.lastJoined };
}

const userOnly = (call: CallInfo, what: string) => {
  if (!isUser(call)) throw new PkmCallError("rejected", `${what} is for the user only; agents and plugins post through pkm.outbound (draft, then send)`, "privilege-required");
};

function view(connection: Connection) {
  return { connection: connection.id, kind: connection.kind, room: connection.room, roomId: connection.roomId ?? null, url: connection.url,
    user: connection.user, status: connection.status, detail: connection.detail ?? null, participantId: connection.participantId || null,
    members: connection.members.length, present: connection.members.filter(member => member.present !== false).length };
}

const recipientsOf = (value: unknown): string[] | undefined =>
  typeof value === "string" ? recipientsOf(value.split(",")) :
    Array.isArray(value) ? value.map(item => String(item).replace(/^@/, "").trim()).filter(Boolean).slice(0, 64) : undefined;

/** `pkm.channel` idempotency: the outbound key becomes the Hub's clientRequestId, which the Hub deduplicates. */
const requestIdOf = (idempotencyKey: string) => `ob-${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 40)}`;

/** Maps a failed post to call outcomes: refused or not connected → nothing was sent; no confirmation → unknown. */
function sendError(error: unknown): Error {
  const code = (error as { code?: string })?.code;
  const message = (error as Error)?.message ?? String(error);
  if (code === "unknown-outcome") return new PkmCallError("dispatched-unresolved", message);
  if (code === "not-connected") return new PkmCallError("rejected", message);
  return new PkmCallError("failed", message);
}

const portOf = (value: unknown, context?: PluginContext) =>
  (Number.isInteger(value) ? Number(value) : Number(context ? instance(context).settings.hubPort ?? DEFAULT_HUB_PORT : DEFAULT_HUB_PORT));
const inviteHostOf = (context: PluginContext, given?: string) =>
  given || String(instance(context).settings.inviteHost ?? "") || String(instance(context).settings.externalLinkHost ?? "") || undefined;

async function projectsOverview(context: PluginContext, projectId: string) {
  const s = await ready(context);
  return buildProjectsOverview(context, projectId, { hosted: s.hub.isRunning ? s.hub.adminRooms() : [], stored: await s.listStoredRooms(),
    connections: [...s.connections.values()].map(c => ({ connection: c.id, roomId: c.roomId ?? null, room: c.room, kind: c.kind, status: c.status, messages: c.messages.length })) });
}

const chatroom = {
  "hub.status": async (_p: unknown, context: PluginContext) => {
    const s = await ready(context);
    return { running: s.hub.isRunning, port: s.hub.port || null, url: s.hub.isRunning ? s.hubUrl() : null,
      reachable: s.hub.isRunning && !sandboxed(), rooms: s.hub.adminRooms(), roomsDir: roomsDirOf(context.dataDir) };
  },
  "hub.start": async (p: { port?: number; host?: string; advertisedHost?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Starting the Hub");
    const s = await ready(context);
    await refreshSettings(context);
    await s.startHub(portOf(p?.port, context), typeof p?.host === "string" ? p.host : "0.0.0.0", inviteHostOf(context, p?.advertisedHost));
    return chatroom["hub.status"](null, context);
  },
  "hub.stop": async (_p: unknown, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Stopping the Hub");
    const s = await ready(context);
    for (const room of s.hub.adminRooms()) await collabOf(context).roomClosing(room.roomId, s.connections.get(room.roomId)?.user);
    await s.stopHub();
    return { stopped: true };
  },
  "rooms.create": async (p: { name?: string; user?: string; secret?: string; port?: number; host?: string; projectId?: string; threadId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Creating a Room");
    const s = await ready(context);
    const settings = await refreshSettings(context);
    if (!s.hub.isRunning) await s.startHub(portOf(p?.port, context), typeof p?.host === "string" ? p.host : undefined, inviteHostOf(context));
    const ownership = typeof p?.projectId === "string" && p.projectId && typeof p?.threadId === "string" && p.threadId ? { projectId: p.projectId, threadId: p.threadId } : undefined;
    const created = await s.createRoom(String(p?.name ?? settings.defaultRoom ?? "general"), userName(context, p?.user), p?.secret || String(settings.sharedSecret ?? "") || undefined, ownership);
    void registerRooms(context);
    return { roomId: created.roomId, room: created.room, connection: created.connection, url: s.hubUrl(), secret: created.secret, magicLink: created.magicLink };
  },
  "rooms.rehost": async (p: { roomId?: string; user?: string; port?: number; host?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Rehosting a Room");
    const s = await ready(context);
    await refreshSettings(context);
    if (!s.hub.isRunning) await s.startHub(portOf(p?.port, context), typeof p?.host === "string" ? p.host : undefined, inviteHostOf(context));
    const rehosted = await s.rehostRoom(String(p?.roomId ?? ""), userName(context, p?.user));
    return { roomId: rehosted.roomId, room: rehosted.room, connection: rehosted.connection, url: s.hubUrl(), secret: rehosted.secret, magicLink: rehosted.magicLink };
  },
  "rooms.close": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Closing a Room");
    const s = await ready(context);
    const roomId = String(p?.roomId ?? "");
    await collabOf(context).roomClosing(roomId, s.connections.get(roomId)?.user);
    await s.closeRoom(roomId);
    return { closed: true };
  },
  "rooms.stored": async (_p: unknown, context: PluginContext) => ({ rooms: await (await ready(context)).listStoredRooms() }),
  /** Rooms joined before (legacy globalState `pk.chat.recents`, imported at cutover); their secrets stay in pkm.secrets under the legacy key. */
  "recents.list": async (_p: unknown, context: PluginContext) => ({ recents: (await context.store.get<RecentRoom[]>(RECENTS_KEY)).value ?? [] }),
  "recents.import": async (p: { recents?: unknown }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Importing recent Rooms");
    if (!Array.isArray(p?.recents) || p.recents.length > 50) throw new Error("recents must be a list of at most 50 legacy recent Rooms");
    const incoming = p.recents.map(validRecent);
    for (let attempt = 0; ; attempt++) {
      const current = await context.store.get<RecentRoom[]>(RECENTS_KEY);
      const recents = [...(current.value ?? [])];
      const imported: string[] = [], kept: string[] = [];
      for (const recent of incoming) {
        if (recents.some(r => r.id === recent.id)) { kept.push(recent.id); continue; }
        recents.push(recent);
        imported.push(recent.id);
      }
      if (!imported.length) return { imported, kept };
      recents.sort((a, b) => b.lastJoined - a.lastJoined);
      try { await context.store.commit({ expectedVersion: current.version, changes: [{ key: RECENTS_KEY, value: recents }] }); }
      catch (error) { if (attempt >= 3) throw error; continue; }
      return { imported, kept };
    }
  },
  "rooms.rename": async (p: { roomId?: string; name?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Renaming a Room");
    const s = await ready(context);
    const roomId = String(p?.roomId ?? "");
    if (s.hub.adminRooms().some(room => room.roomId === roomId)) return { room: await s.hub.renameActiveRoom(roomId, String(p?.name ?? "")) };
    await s.listStoredRooms();
    await s.hub.renameStoredRoom(roomId, String(p?.name ?? ""));
    return { room: String(p?.name ?? "").trim() };
  },
  "rooms.delete": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Deleting a Room");
    const s = await ready(context);
    await s.listStoredRooms();
    await s.hub.deleteStoredRoom(String(p?.roomId ?? ""));
    void registerRooms(context);
    return { deleted: true };
  },
  "rooms.repair": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Repairing a stored Room");
    const s = await ready(context);
    await s.listStoredRooms();
    return s.hub.repairStoredRoom(String(p?.roomId ?? ""));
  },
  "rooms.forceClose": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Force-closing a Room's active Host");
    const s = await ready(context);
    const roomId = String(p?.roomId ?? "");
    const stored = (await s.listStoredRooms()).find(room => room.roomId === roomId);
    if (!stored?.canForceClose || !stored.activeUrl) throw new Error("Force Close is available only for your own Room hosted elsewhere with a verified Host credential.");
    await allowEgress(context, stored.activeUrl, "force-close a Room's active Host");
    await s.hub.forceCloseRemoteRoom(roomId);
    return { closed: true };
  },
  "agents.add": async (p: { connection?: string; roomId?: string; name?: string; role?: string; sessionId?: string; model?: { provider?: string; id?: string } }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Adding a managed agent to a Room");
    let sessionId = String(p?.sessionId ?? "");
    // Legacy picked a model and the extension ran the agent; here the agent is a new PKM Chat with that model (pkm.chat).
    if (!sessionId) {
      const name = String(p?.name ?? "").trim();
      if (!name) throw new Error("name is required");
      const model = p?.model?.provider || p?.model?.id ? { provider: p.model.provider, id: p.model.id } : undefined;
      const created = await context.call<{ chat: { id: string } }>("pkm.chat", "create", { title: `Chatroom agent ${name}`.slice(0, 120), ...(model ? { model } : {}) });
      sessionId = created.chat.id;
    }
    return collabOf(context).add({ connection: String(p?.connection ?? p?.roomId ?? ""), name: String(p?.name ?? ""), role: p?.role, sessionId });
  },
  /** Models a new managed agent can use (pkm.chat `models`); `available: false` without pkm.chat. Read-only. */
  "agents.models": async (_p: unknown, context: PluginContext) => {
    try {
      const { providers } = await context.call<{ providers: Array<{ provider: string; description?: { label?: string; configured?: boolean }; models?: Array<{ id: string; label?: string }>; error?: string }> }>("pkm.chat", "models", {});
      return { available: true, providers: providers.filter(p => !p.error).map(p => ({ provider: p.provider, label: p.description?.label ?? p.provider,
        models: (p.models ?? []).map(m => ({ id: m.id, label: m.label ?? m.id })) })) };
    } catch (error) { return { available: false, providers: [], reason: (error as Error).message }; }
  },
  /** Everything the Chatroom view shows in one read: Hub, hosted / stored / joined Rooms, managed agents, defaults. */
  "rooms.overview": async (_p: unknown, context: PluginContext) => {
    const s = await ready(context);
    const settings = instance(context).settings;
    const hosted = s.hub.isRunning ? s.hub.adminRooms() : [];
    const active = new Set(hosted.map(room => room.roomId));
    const connections = [...s.connections.values()].filter(c => c.kind === "hosted" || c.kind === "joined").map(c => {
      const last = c.messages.filter(m => !m.system).at(-1);
      const self = c.members.find(m => !!c.participantId && m.participantId === c.participantId);
      return { ...view(c), selfMuted: !!self?.muted, lastMessage: last ? { id: last.id, from: last.from, text: last.text.slice(0, 160), ts: last.ts } : null,
        lastId: c.messages.at(-1)?.id ?? null, messageCount: c.messages.length };
    });
    return {
      hub: { running: s.hub.isRunning, port: s.hub.port || null, url: s.hub.isRunning ? s.hubUrl() : null },
      defaults: { user: userName(context, ""), room: String(settings.defaultRoom || "general") },
      hosted, connections,
      stored: (await s.listStoredRooms()).filter(room => !active.has(room.roomId)),
      agents: collabOf(context).list(),
    };
  },
  /**
   * Projects › Overview (read-only): Projects and their Threads from pkm.workflows, each Thread's Room (linked, or a
   * Room created for it), the selected Project's cockpit counts and its development items on Todo Boards (pkm.board).
   * Missing plugins are reported as unavailable, not as errors.
   */
  "projects.overview": async (p: { projectId?: string }, context: PluginContext) => projectsOverview(context, String(p?.projectId ?? "")),
  "agents.list": async (_p: unknown, context: PluginContext) => { await ready(context); return { agents: collabOf(context).list() }; },
  "agents.remove": async (p: { id?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Removing a managed agent");
    return collabOf(context).remove(String(p?.id ?? ""));
  },
  "meetings.get": async (p: { roomId?: string }, context: PluginContext) => { await ready(context); return collabOf(context).snapshot(String(p?.roomId ?? "")); },
  "meetings.start": async (p: { connection?: string; requestId?: string; expectedRevision?: number }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Starting a Meeting");
    const s = await ready(context);
    return { meeting: await collabOf(context).startNow(s.connection(String(p?.connection ?? "")), String(p?.requestId || `start:${Date.now()}`), Number(p?.expectedRevision ?? 0)) };
  },
  "meetings.change": async (p: { connection?: string; action?: string; meetingId?: string; requestId?: string; expectedRevision?: number }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Changing a Meeting");
    const action = String(p?.action ?? "");
    if (!["adjourn", "trash", "restore", "delete"].includes(action)) throw new PkmCallError("rejected", "action must be adjourn, trash, restore or delete");
    const s = await ready(context);
    return collabOf(context).mutate(s.connection(String(p?.connection ?? "")), action as "adjourn", String(p?.meetingId ?? ""),
      String(p?.requestId || `${action}:${Date.now()}`), Number(p?.expectedRevision ?? 0));
  },
  "rooms.rotateSecret": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Rotating a Room secret");
    const secret = await (await ready(context)).hub.rotateRoomSecret(String(p?.roomId ?? ""));
    if (!secret) throw new Error(`Room ${String(p?.roomId)} is not active here.`);
    return { rotated: true };
  },
  "rooms.invite": async (p: { roomId?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Inviting to a Room");
    return (await ready(context)).invite(String(p?.roomId ?? ""));
  },
  "rooms.join": async (p: { magicLink?: string; url?: string; room?: string; secret?: string; user?: string; kind?: MemberKind }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Joining a Room");
    const settings = await refreshSettings(context);
    const connection = await (await ready(context)).join({ magicLink: p?.magicLink, url: p?.url || (p?.magicLink ? undefined : String(settings.hubUrl || "") || undefined),
      room: p?.room || (p?.magicLink ? undefined : String(settings.defaultRoom || "") || undefined), secret: p?.secret, user: userName(context, p?.user),
      kind: p?.kind === "agent" ? "agent" : "human" });
    return view(connection);
  },
  "rooms.leave": async (p: { connection?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Leaving a Room");
    await (await ready(context)).leave(String(p?.connection ?? ""));
    return { left: true };
  },
  "rooms.list": async (_p: unknown, context: PluginContext) => ({ connections: [...(await ready(context)).connections.values()].map(view) }),
  "messages.list": async (p: { connection?: string; after?: string; limit?: number }, context: PluginContext) => {
    const connection = (await ready(context)).connection(String(p?.connection ?? ""));
    let messages = connection.messages;
    if (p?.after) { const at = messages.findIndex(message => message.id === p.after); if (at >= 0) messages = messages.slice(at + 1); }
    const limit = Math.max(1, Math.min(1000, Number(p?.limit) || 200));
    return { connection: connection.id, room: connection.room, messages: messages.slice(-limit) };
  },
  "messages.send": async (p: { connection?: string; text?: string; recipients?: string[]; replyPolicy?: ReplyPolicy; mode?: ChatMode; replyToMessageId?: string; clientRequestId?: string;
    discussionLead?: string },
    context: PluginContext, call: CallInfo) => {
    userOnly(call, "Posting directly");
    const s = await ready(context);
    const connection = s.connection(String(p?.connection ?? ""));
    try {
      return await s.send(connection, { text: String(p?.text ?? ""), recipients: recipientsOf(p?.recipients), replyPolicy: p?.replyPolicy, mode: p?.mode,
        replyToMessageId: p?.replyToMessageId, clientRequestId: p?.clientRequestId,
        ...(p?.mode === "discuss" && typeof p.discussionLead === "string" && p.discussionLead.trim() ? { discussionLead: p.discussionLead.trim().slice(0, 60) } : {}) });
    } catch (error) { throw sendError(error); }
  },
  "members.list": async (p: { connection?: string }, context: PluginContext) => {
    const connection = (await ready(context)).connection(String(p?.connection ?? ""));
    return { connection: connection.id, members: connection.members };
  },
  admin: async (p: { connection?: string; action?: "kick" | "mute" | "unmute" | "rename" | "edit"; target?: string; name?: string; role?: string }, context: PluginContext, call: CallInfo) => {
    userOnly(call, "Moderation");
    const s = await ready(context);
    const connection = s.connection(String(p?.connection ?? ""));
    if (!["kick", "mute", "unmute", "rename", "edit"].includes(String(p?.action))) throw new Error("action must be kick, mute, unmute, rename or edit");
    if (!s.admin(connection, p.action!, String(p?.target ?? ""), p?.name, p?.role)) throw new Error(`Not connected to ${connection.room}.`);
    return { sent: true };
  },
};

const channel = {
  send: async (p: { channel?: string; to?: string[]; subject?: string; content?: string; idempotencyKey?: string; actor?: string; onBehalfOf?: string },
    context: PluginContext, call: CallInfo) => {
    if (call.caller !== OUTBOUND) throw new PkmCallError("rejected", `pkm.channel is called by ${OUTBOUND} only (drafts pass its policy first)`, "privilege-required");
    if (typeof p?.idempotencyKey !== "string" || !p.idempotencyKey) throw new PkmCallError("rejected", "idempotencyKey is required");
    const s = await ready(context);
    let connection: Connection;
    try { connection = s.connection(String(p.channel ?? "")); } catch (error) { throw new PkmCallError("rejected", (error as Error).message); }
    const recipients = recipientsOf(p.to) ?? [];
    if (!recipients.length) throw new PkmCallError("rejected", "a Chatroom message needs recipients: participant aliases, or all (Room Host only)");
    const text = (p.subject ? `**${p.subject}**\n` : "") + String(p.content ?? "");
    const clientRequestId = requestIdOf(p.idempotencyKey);
    const key = `sent:${connection.id}:${clientRequestId}`;
    await context.store.commit({ changes: [{ key, value: { state: "sending", at: Date.now(), actor: p.actor ?? null, onBehalfOf: p.onBehalfOf ?? null } }] });
    try {
      const hint = agentsOf(context).hints.get(AgentTools.hintKey(connection.id, String(p.content ?? "")));
      const { messageId } = await s.send(connection, { text, recipients, clientRequestId, ...(hint ? { replyPolicy: hint.replyPolicy, finalTopicSummary: hint.finalTopicSummary } : {}) });
      await context.store.commit({ changes: [{ key, value: { state: "sent", messageId, at: Date.now() } }] });
      return { messageId };
    } catch (error) {
      const failure = sendError(error) as PkmCallError;
      if (failure.outcome !== "dispatched-unresolved")
        await context.store.commit({ changes: [{ key, value: { state: "not-sent", error: failure.message, at: Date.now() } }] });
      throw failure;
    }
  },
  status: async (p: { channel?: string; idempotencyKey?: string }, context: PluginContext, call: CallInfo) => {
    if (call.caller !== OUTBOUND) throw new PkmCallError("rejected", `pkm.channel is called by ${OUTBOUND} only`, "privilege-required");
    const s = await ready(context);
    const connection = s.connection(String(p?.channel ?? ""));
    const clientRequestId = requestIdOf(String(p?.idempotencyKey ?? ""));
    const key = `sent:${connection.id}:${clientRequestId}`;
    const record = (await context.store.get<{ state: string; messageId?: string }>(key)).value;
    if (record?.state === "sent") return { state: "sent", messageId: record.messageId };
    // The Hub keeps clientRequestId with every message: the Room's history answers what the reply did not.
    const posted = connection.messages.find(message => message.clientRequestId === clientRequestId && message.fromId === connection.participantId);
    if (posted) {
      await context.store.commit({ changes: [{ key, value: { state: "sent", messageId: posted.id, at: Date.now() } }] });
      return { state: "sent", messageId: posted.id };
    }
    if (!record || record.state === "not-sent") return { state: "not-sent" };
    return { state: "unknown" };
  },
};

const folded = (name: string) => name.trim().toLocaleLowerCase();

async function resolveRoom(link: PkmUrl, context: PluginContext) {
  const [area, id] = link.segments;
  const s = await ready(context);
  if (!area) return { exists: true, kind: "chatroom", title: "Chatrooms", summary: `${s.connections.size} connected Room(s)`, target: { view: "chatroom", params: {} } };
  if ((area === "hosted" || area === "joined") && !id) {
    const list = [...s.connections.values()].filter(c => c.kind === area);
    return { exists: true, kind: `chatroom-${area}`, title: area === "hosted" ? "Hosted Rooms" : "Joined Rooms", summary: list.map(c => c.room).join(", "), target: { view: "chatroom", params: {} } };
  }
  if (area === "rooms" && id) {
    try {
      const connection = s.connection(id);
      const last = connection.messages.filter(m => !m.system).at(-1);
      return { exists: true, kind: "chatroom-room", title: connection.room,
        summary: `${connection.kind} · ${connection.status} · ${connection.members.filter(m => m.present !== false).length} present${last ? ` · ${last.from}: ${last.text.slice(0, 120)}` : ""}`,
        target: { view: "chatroom", params: { roomId: connection.roomId ?? null, connection: connection.id } } };
    } catch {
      const stored = (await s.listStoredRooms()).find(room => room.roomId === id || folded(room.roomName) === folded(id));
      return stored ? { exists: true, kind: "chatroom-stored", title: stored.roomName, summary: `stored · ${stored.messageCount} messages`,
        target: { view: "chatroom", params: { roomId: stored.roomId } } } : { exists: false, reason: `No Room ${id}` };
    }
  }
  return { exists: false, reason: "Chatroom links are pkm://chatroom, pkm://chatroom/hosted, pkm://chatroom/joined or pkm://chatroom/rooms/<id>." };
}

const toolResult = (value: unknown) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });

/** The legacy MCP chat tools (chat_server.py), served in-process; posts pass pkm.outbound (the plugin is the sender). */
async function runTool(name: string, args: Record<string, unknown>, context: PluginContext, call: CallInfo): Promise<unknown> {
  const agents = agentsOf(context);
  const deadline = call.deadline ?? Date.now() + 300_000;
  const str = (key: string) => (args[key] === undefined || args[key] === null ? undefined : String(args[key]));
  const num = (key: string) => (args[key] === undefined || args[key] === null || args[key] === "" ? undefined : Number(args[key]));
  const bool = (key: string) => (args[key] === undefined ? undefined : args[key] === true || args[key] === "true");
  switch (name) {
    case "check_chat_version": return agents.checkVersion();
    case "chat_capabilities": return agents.capabilities();
    case "chat_join": return agents.join(str("magic_link") ?? "", str("name") ?? "");
    case "chat_post": return agents.post({ text: str("text"), name: str("name"), continue_working: bool("continue_working"), require_reply: bool("require_reply"),
      final_topic_summary: bool("final_topic_summary") }, deadline);
    case "chat_read": return agents.read({ limit: num("limit"), only_new: bool("only_new"), name: str("name") });
    case "chat_history": return agents.history({ limit: num("limit"), name: str("name") });
    case "chat_standby": return agents.standby({ timeout: num("timeout"), max_messages: num("max_messages"), max_bytes: num("max_bytes"),
      batch_wait_ms: num("batch_wait_ms"), name: str("name") }, deadline);
    case "chat_members": return agents.members({ name: str("name") });
    case "chat_status": return agents.status({ name: str("name") });
    case "chat_leave": return agents.leave({ name: str("name") });
  }
  throw new PkmCallError("rejected", `unknown tool ${name}`);
}

export default definePlugin({
  async activate(context) { await refreshSettings(context); await ready(context); void registerRooms(context); },
  async deactivate(context) {
    const self = instances.get(context.dataDir);
    instances.delete(context.dataDir);
    await self?.service?.dispose();
    await self?.keepAlive.release();
  },
  capabilities: { "pkm.chatroom": chatroom, "pkm.channel": channel },
  commands: {
    status: (_p, context) => chatroom["hub.status"](null, context),
    create: (p, context, call) => chatroom["rooms.create"](p ?? {}, context, call),
    join: (p, context, call) => chatroom["rooms.join"](p ?? {}, context, call),
    open: (p: { roomId?: string } | null, context) =>
      context.links.open(p?.roomId ? `pkm://chatroom/rooms/${encodeURIComponent(p.roomId)}` : "pkm://chatroom"),
    /** The Meeting Note of a Meeting (current, history or trash) of a Room hosted here: pkm://notes/Chatroom Meetings/<room>/<start>. */
    openMeetingNote: async (p: { roomId?: string; meetingId?: string } | null, context) => {
      await ready(context);
      const snapshot = collabOf(context).snapshot(String(p?.roomId ?? ""));
      const record = [snapshot.current, ...snapshot.history, ...snapshot.trash].find(meeting => meeting?.id === p?.meetingId);
      if (!record?.markdownPath) throw new Error(`No Meeting ${String(p?.meetingId)} in this Room.`);
      const slug = record.markdownPath.replace(/\\/g, "/").replace(/\.md$/i, "").split("/").map(encodeURIComponent).join("/");
      return context.links.open(`pkm://notes/${slug}`);
    },
    rehost: (p, context, call) => chatroom["rooms.rehost"](p ?? {}, context, call),
    rename: (p, context, call) => chatroom["rooms.rename"](p ?? {}, context, call),
    repair: (p, context, call) => chatroom["rooms.repair"](p ?? {}, context, call),
    forceClose: (p, context, call) => chatroom["rooms.forceClose"](p ?? {}, context, call),
    close: (p, context, call) => chatroom["rooms.close"](p ?? {}, context, call),
    delete: (p, context, call) => chatroom["rooms.delete"](p ?? {}, context, call),
  },
  tools: Object.fromEntries(["check_chat_version", ...CHAT_TOOLS].map(name => [name, async (args: Record<string, unknown> | null, context: PluginContext, call: CallInfo) =>
    toolResult(await runTool(name, args ?? {}, context, call))])),
  events: {
    [CHAT_TURN_COMPLETED]: async (event, context) => { await ready(context); await collabOf(context).onTurnCompleted(event.payload as ChatTurnCompletedEvent); },
    [CHAT_SESSION_IDLE]: async (event, context) => { await ready(context); await collabOf(context).onSessionIdle(String((event.payload as { sessionId?: string })?.sessionId ?? "")); },
    "settings.changed": async (event, context) => { if ((event.payload as { plugin?: string })?.plugin === context.id) await refreshSettings(context); },
  },
  timers: {
    [WATCHDOG]: async (_p, context) => { const s = await ready(context); return { connections: s.connections.size }; },
  },
  links: { chatroom: { resolve: (link, context) => resolveRoom(link, context) } },
});
