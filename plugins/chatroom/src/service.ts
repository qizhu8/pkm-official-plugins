/**
 * The Chatrooms of one PKM: the Hub that hosts Rooms (legacy Chat Hub protocol and Room storage) and the connections
 * this PKM's user holds — to its own hosted Rooms (in process) and to Rooms hosted elsewhere (WebSocket through the
 * kernel egress proxy, reconnecting with the legacy backoff and resume rules).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { createChatMagicLink, chatInviteMessage, parseChatMagicLink } from "./chat-magic-link.js";
import type { SecretStorageLike } from "./chat-room-credentials.js";
import { ChatClient, type ChatStatus, type ChatTransport } from "./chatroom-client.js";
import { ChatHub } from "./chatroom-hub.js";
import type { ChatMessage, Member, MemberKind, ReplyPolicy, ChatMode } from "./chatroom-protocol.js";
import { NextRoomResumeStore } from "./next-room-resume-store.js";
import { connectWebSocket } from "./ws.js";
import { egressConnect } from "./egress.js";

export const DEFAULT_HUB_PORT = 7345;
const HISTORY_KEEP = 5000;

export interface ConnectionRecord {
  id: string;
  /** hosted: this PKM's own Room; joined: a Room elsewhere; agent: an MCP agent's identity (chat_join); managed: a managed agent. */
  kind: "hosted" | "joined" | "agent" | "managed";
  /** Through the in-process connection to this PKM's Hub. */
  local?: boolean;
  /** Room-scoped identity forgotten when the Room closes (managed agents). */
  temporary?: boolean;
  url: string;
  room: string;
  roomId?: string;
  user: string;
  memberKind: MemberKind;
  cid: string;
}

export interface Connection extends ConnectionRecord {
  client: ChatClient;
  status: ChatStatus;
  detail?: string;
  messages: ChatMessage[];
  members: Member[];
  participantId: string;
  pending: Map<string, { resolve(messageId: string): void; reject(error: Error & { code?: string }): void }>;
}

export interface ChatroomServiceOptions {
  dataDir: string;
  roomsDir: string;
  installationId: string;
  secrets: SecretStorageLike;
  /** Durable record of joined Rooms (survives restarts; secrets stay in `secrets`). */
  saveJoined(records: ConnectionRecord[]): Promise<void>;
  log(line: string): void;
  message(connection: Connection, message: ChatMessage, live: boolean): void;
  /** Baseline history replaced a connection's messages. */
  history?(connection: Connection, messages: ChatMessage[]): void;
  /** A connection's status changed. */
  statusChanged?(connection: Connection): void;
  changed(): void;
  transport?: ChatTransport;
  /** Listen through the kernel (`context.network.listen`). */
  ingress?: import("./ws.js").Ingress;
  /** Makes sure the sandbox lets this plugin reach `url` (asks the user through pkm.permissions when needed). */
  allowEgress?: (url: string) => Promise<void>;
  historyLimitBytes?: number;
}

const canonical = (name: string) => ChatHub.canonRoom(name);

export class ChatroomService {
  readonly hub: ChatHub;
  readonly connections = new Map<string, Connection>();
  private readonly resume: NextRoomResumeStore;
  private hubConfigured = false;

  constructor(private readonly options: ChatroomServiceOptions) {
    this.hub = new ChatHub(line => options.log(line));
    if (options.ingress) this.hub.setIngress(options.ingress);
    this.resume = new NextRoomResumeStore(options.secrets);
  }

  get active(): boolean { return this.hub.isRunning || this.connections.size > 0; }

  private configure(): void {
    if (this.hubConfigured) return;
    this.hubConfigured = true;
    this.hub.configureArchive(path.join(this.options.dataDir, "archive"), this.options.historyLimitBytes ?? 10 * 1024 * 1024);
    this.hub.configureLifecycle(this.options.roomsDir, this.options.historyLimitBytes ?? 10 * 1024 * 1024, this.options.installationId, this.options.secrets);
  }

  async startHub(port = DEFAULT_HUB_PORT, host = "0.0.0.0", advertisedHost?: string): Promise<void> {
    this.configure();
    // A loopback-only Hub is reached at 127.0.0.1, not at the machine's LAN address.
    if (advertisedHost || host === "127.0.0.1" || host === "localhost") this.hub.setAdvertisedHost(advertisedHost ?? "127.0.0.1");
    await this.hub.start(port, host);
    this.options.changed();
  }

  async stopHub(): Promise<void> {
    for (const connection of [...this.connections.values()]) if (connection.kind === "hosted") this.drop(connection.id);
    await this.hub.stop();
    this.hubConfigured = false;
    this.options.changed();
  }

  hubUrl(): string { return `ws://${this.hub.publicHost}:${this.hub.port}`; }

  async listStoredRooms() { this.configure(); return this.hub.listStoredRooms(); }

  async createRoom(name: string, user: string, secret?: string, ownership?: { projectId: string; threadId: string }) {
    if (!this.hub.isRunning) await this.startHub();
    const created = await this.hub.createRoom(name, secret, ownership);
    const connection = this.connect({ id: created.roomId, kind: "hosted", url: `${this.hubUrl()}/${encodeURIComponent(created.room)}`, room: created.room,
      roomId: created.roomId, user, memberKind: "human", cid: await this.hostCid() }, created.secret, created.hostToken);
    await this.ready(connection);
    return { ...created, connection: connection.id, magicLink: createChatMagicLink(connection.url, created.secret, created.roomId) };
  }

  async rehostRoom(roomId: string, user: string) {
    if (!this.hub.isRunning) await this.startHub();
    const rehosted = await this.hub.rehostRoom(roomId);
    const connection = this.connect({ id: rehosted.roomId, kind: "hosted", url: `${this.hubUrl()}/${encodeURIComponent(rehosted.room)}`, room: rehosted.room,
      roomId: rehosted.roomId, user, memberKind: "human", cid: await this.hostCid() }, rehosted.secret, rehosted.hostToken);
    await this.ready(connection);
    return { ...rehosted, connection: connection.id, magicLink: createChatMagicLink(connection.url, rehosted.secret, rehosted.roomId) };
  }

  async closeRoom(roomId: string): Promise<void> {
    this.drop(roomId);
    await this.hub.adminCloseRoom(roomId);
    this.options.changed();
  }

  async invite(roomId: string): Promise<{ magicLink: string; message: string }> {
    const connection = this.connections.get(roomId);
    if (!connection || connection.kind !== "hosted") throw new Error(`Room ${roomId} is not hosted here.`);
    const secret = await this.options.secrets.get(`personalKnowledge.chatroom.${roomId}.join`);
    if (!secret) throw new Error("The Room secret is unavailable.");
    const magicLink = createChatMagicLink(connection.url, secret, roomId);
    return { magicLink, message: chatInviteMessage(magicLink) };
  }

  /** Joins a Room hosted elsewhere: a Magic Link, or url + room + secret. */
  async join(input: { magicLink?: string; url?: string; room?: string; secret?: string; user: string; kind?: MemberKind }) {
    let url: string, room: string, secret: string, roomId: string | undefined;
    if (input.magicLink) {
      const parsed = parseChatMagicLink(input.magicLink);
      const at = new URL(parsed.url);
      room = decodeURIComponent(at.pathname.replace(/^\/+/, ""));
      at.pathname = ""; url = at.toString().replace(/\/$/, "");
      secret = parsed.secret; roomId = parsed.roomId;
    } else {
      if (!input.url || !input.room || !input.secret) throw new Error("Join needs a Magic Link, or url, room and secret.");
      url = input.url.replace(/\/$/, ""); room = input.room; secret = input.secret;
    }
    if (!input.user?.trim()) throw new Error("Choose your alias in the Room (user).");
    await this.options.allowEgress?.(url);
    const existing = [...this.connections.values()].find(c => c.url.startsWith(url) && canonical(c.room) === canonical(room));
    if (existing) return existing;
    const id = randomUUID();
    await this.options.secrets.store(`chatroom.joined.${id}.secret`, secret);
    const connection = this.connect({ id, kind: "joined", url: `${url}/${encodeURIComponent(room)}`, room, roomId, user: input.user.trim(),
      memberKind: input.kind ?? "human", cid: randomBytes(4).toString("hex") }, secret);
    await this.persistJoined();
    try { await this.ready(connection); }
    catch (error) {
      await this.options.secrets.delete(`chatroom.joined.${id}.secret`);
      await this.persistJoined();
      throw error;
    }
    return connection;
  }

  /** Reconnects the joined Rooms saved by an earlier run. */
  async restore(records: ConnectionRecord[]): Promise<void> {
    for (const record of records) {
      if (this.connections.has(record.id) || record.kind !== "joined") continue;
      const secret = await this.options.secrets.get(`chatroom.joined.${record.id}.secret`);
      if (!secret) { this.options.log(`joined Room ${record.room}: secret missing; not reconnected`); continue; }
      this.connect(record, secret);
    }
  }

  async leave(id: string): Promise<void> {
    const connection = this.connection(id);
    this.drop(connection.id);
    if (connection.kind === "joined") {
      await this.options.secrets.delete(`chatroom.joined.${connection.id}.secret`);
      await this.persistJoined();
    }
    this.options.changed();
  }

  connection(idOrRoom: string): Connection {
    const direct = this.connections.get(idOrRoom);
    if (direct) return direct;
    const found = [...this.connections.values()].filter(c => c.roomId === idOrRoom || canonical(c.room) === canonical(idOrRoom));
    if (found.length === 1) return found[0];
    if (found.length > 1) throw new Error(`Several connected Rooms are called ${idOrRoom}; use the connection id.`);
    throw new Error(`No connected Room ${idOrRoom}.`);
  }

  /** Posts a message and waits for the Hub to store it (or refuse it). */
  send(connection: Connection, message: { text: string; recipients?: string[]; replyPolicy?: ReplyPolicy; mode?: ChatMode; replyToMessageId?: string; clientRequestId?: string;
    finalTopicSummary?: boolean; discussionLead?: string },
    timeoutMs = 15_000): Promise<{ messageId: string; clientRequestId: string }> {
    const clientRequestId = (message.clientRequestId ?? randomBytes(8).toString("hex")).slice(0, 120);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { connection.pending.delete(clientRequestId); reject(Object.assign(new Error("The Hub did not confirm the message in time; it may or may not have been posted."), { code: "unknown-outcome" })); }, timeoutMs);
      timer.unref?.();
      connection.pending.set(clientRequestId, {
        resolve: messageId => { clearTimeout(timer); resolve({ messageId, clientRequestId }); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      if (!connection.client.sendMessage({ ...message, clientRequestId })) {
        connection.pending.delete(clientRequestId);
        clearTimeout(timer);
        reject(Object.assign(new Error(`Not connected to ${connection.room} (${connection.status}); nothing was sent.`), { code: "not-connected" }));
      }
    });
  }

  admin(connection: Connection, action: "kick" | "mute" | "unmute" | "rename" | "edit", target: string, name?: string, role?: string): boolean {
    return connection.client.sendAdmin(action, target, name, role);
  }

  async dispose(): Promise<void> {
    for (const id of [...this.connections.keys()]) this.drop(id);
    if (this.hub.isRunning) await this.hub.stop();
  }

  private drop(id: string): void {
    const connection = this.connections.get(id);
    if (!connection) return;
    this.connections.delete(id);
    connection.client.disconnect();
    for (const pending of connection.pending.values()) pending.reject(Object.assign(new Error("The connection closed before the Hub confirmed the message."), { code: "unknown-outcome" }));
    connection.pending.clear();
  }

  private async persistJoined(): Promise<void> {
    await this.options.saveJoined([...this.connections.values()].filter(c => c.kind === "joined").map(({ id, kind, url, room, roomId, user, memberKind, cid }) =>
      ({ id, kind, url, room, roomId, user, memberKind, cid })));
  }

  /** A stable identity (cid) for this PKM's host participant. */
  private async hostCid(): Promise<string> {
    const file = path.join(this.options.dataDir, "host-cid");
    try { return fs.readFileSync(file, "utf8").trim(); } catch { /* first use */ }
    const cid = createHash("sha256").update(this.options.installationId).digest("hex").slice(0, 8);
    fs.writeFileSync(file, cid, { mode: 0o600 });
    return cid;
  }

  /** A connection for an agent identity (MCP `chat_join` or a managed agent): to this Hub in process, else over the network. */
  async connectAgent(record: ConnectionRecord, secret: string): Promise<Connection> {
    if (this.connections.has(record.id)) throw new Error(`${record.user} is already connected.`);
    const local = this.hub.isRunning && !!record.roomId && this.hub.adminRooms().some(room => room.roomId === record.roomId);
    if (!local) await this.options.allowEgress?.(record.url);
    const connection = this.connect({ ...record, local }, secret);
    try { await this.ready(connection, 120_000); }
    catch (error) { this.drop(connection.id); throw error; }
    return connection;
  }

  /** Drops a connection (its client leaves the Room). */
  disconnect(id: string): void { this.drop(id); this.options.changed(); }

  private connect(record: ConnectionRecord, secret: string, hostToken?: string): Connection {
    const local = record.kind === "hosted" || record.local === true;
    const transport: ChatTransport = local ? () => this.hub.connectLocal() : (this.options.transport
      ?? ((url, opts) => connectWebSocket(url, { connect: egressConnect, handshakeTimeout: opts.handshakeTimeout })));
    let connection!: Connection;
    const client = new ChatClient({
      onStatus: (status, detail) => { connection.status = status; connection.detail = detail; this.options.statusChanged?.(connection); this.options.changed(); },
      onMessage: message => {
        const list = connection.messages;
        if (!message.system && list.some(item => item.id === message.id)) return;
        list.push(message);
        if (list.length > HISTORY_KEEP) list.splice(0, list.length - HISTORY_KEEP);
        this.options.message(connection, message, true);
      },
      onHistory: messages => { connection.messages = messages.slice(-HISTORY_KEEP); this.options.history?.(connection, connection.messages); },
      onPresence: members => { connection.members = members; this.options.changed(); },
      onFileComplete: (meta, from) => this.options.log(`file ${meta.name} from ${from} received in ${connection.room} (${meta.size} bytes; not kept)`),
      onRejected: (code, msg) => this.options.log(`Room ${connection.room}: ${code}: ${msg}`),
      onRenamed: name => { connection.user = name; void this.persistJoined(); },
      onRekey: newSecret => {
        if (connection.kind === "joined") void this.options.secrets.store(`chatroom.joined.${connection.id}.secret`, newSecret);
      },
      onJoinApproved: participantId => { connection.participantId = participantId; },
      onAccepted: (clientRequestId, messageId) => connection.pending.get(clientRequestId)?.resolve(messageId),
      onRequestError: (clientRequestId, code, msg) => connection.pending.get(clientRequestId)?.reject(Object.assign(new Error(`${code}: ${msg}`), { code })),
      loadResumeCredential: local ? undefined : async (roomId, url, clientId, room) => roomId ? this.resume.load(roomId, url, clientId) : this.resume.loadByName(room, url, clientId),
      onResumeCredential: local ? undefined : async (credential, room) => { await this.resume.save(credential, room); if (!connection.roomId) { connection.roomId = credential.roomId; await this.persistJoined(); } },
      onResumeScopeMismatch: local ? undefined : async (url, room, clientId) => this.resume.deleteName(room, url, clientId),
    }, line => this.options.log(line), transport);
    connection = { ...record, client, status: "connecting", messages: [], members: [], participantId: "", pending: new Map() };
    this.connections.set(record.id, connection);
    client.connect({ url: record.url, room: record.room, roomId: record.roomId, user: record.user, token: secret, kind: record.memberKind, cid: record.cid, hostToken, temporary: record.temporary });
    return connection;
  }

  private ready(connection: Connection, timeoutMs = 15_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const check = () => {
        if (connection.status === "connected") return resolve();
        if (!connection.client.willReconnect || !this.connections.has(connection.id)) {
          this.drop(connection.id);
          return reject(new Error(`Could not join ${connection.room}: ${connection.detail ?? connection.status}`));
        }
        if (Date.now() - started > timeoutMs) return resolve();   // keeps trying in the background
        setTimeout(check, 20);
      };
      check();
    });
  }
}
