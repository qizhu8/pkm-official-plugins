import { AgentRuntimeState, ChatMessage, ChatMode, CHUNK_BYTES, FileMeta, Frame, MAX_FILE_BYTES, Member, MemberKind, ReplyPolicy } from "./chatroom-protocol.js";
// Port of legacy/src/chatroom/chatroom-client.ts: the same frames, resume and reconnect rules. Connections use ws.ts
// through the kernel egress proxy, or an in-process connection to this plugin's own Hub (`transport`).
import { connectWebSocket, WebSocket as WS, type WebSocketLike } from "./ws.js";
import { egressConnect } from "./egress.js";
type WebSocket = WebSocketLike;
const WebSocket = WS;
export type ChatTransport = (url: string, options: { handshakeTimeout: number }) => WebSocket;
const defaultTransport: ChatTransport = (url, options) => connectWebSocket(url, { connect: egressConnect, handshakeTimeout: options.handshakeTimeout });
import { randomBytes } from "node:crypto";
import { assertPeerEndpoint, parsePeerPacket, PeerDelivery, PeerPacket } from "./peer-protocol.js";
import type { NextRoomResumeCredential } from "./next-room-resume-store.js";

// ── Client (one connection == one room) ───────────────────────────────────────
export type ChatStatus = "disconnected" | "connecting" | "connected" | "error";

export interface JoinOpts {
  url:   string;
  room:  string;
  roomId?: string;
  user:  string;
  token: string;
  kind?: MemberKind;
  cid?:  string;   // stable identity id (persisted by the extension/MCP); defaults to a random per-instance id
  hostToken?: string; // ephemeral proof returned by the local Hub Create/Rehost API
  temporary?: boolean; // Room-scoped Managed Agent identity
}

export interface ClientEvents {
  onPeer?: (delivery: PeerDelivery) => void;
  onStatus:       (status: ChatStatus, detail?: string) => void;
  onMessage:      (m: ChatMessage) => void;
  onHistory:      (messages: ChatMessage[]) => void;
  onPresence:     (members: Member[]) => void;
  onMeetingSnapshot?: (snapshot: Record<string, unknown>) => void;
  onAgentState?:  (user: string, state: AgentRuntimeState) => void;
  onReadReceipt?: (messageId: string, read: number, total: number) => void;
  onFileComplete: (meta: FileMeta, from: string, data: Buffer) => void;
  onRejected?:    (code: string, msg: string) => void;
  onRenamed?:     (name: string) => void;
  onRekey?:       (secret: string) => void;
  onJoinPending?: (requestId: string, expiresAt: number) => void;
  onJoinApproved?: (participantId: string, outcome: "new" | "reuse") => void;
  loadResumeCredential?: (roomId: string | undefined, url: string, clientId: string, room: string) => Promise<NextRoomResumeCredential | undefined>;
  onResumeCredential?: (credential: NextRoomResumeCredential, room: string) => Promise<void>;
  onResumeScopeMismatch?: (url: string, room: string, clientId: string) => Promise<void>;
  /** The Hub stored a message sent with this clientRequestId (also for a repeated id: the original message). */
  onAccepted?: (clientRequestId: string, messageId: string) => void;
  /** The Hub refused the message sent with this clientRequestId; nothing was posted. */
  onRequestError?: (clientRequestId: string, code: string, msg: string) => void;
}

interface Incoming { meta: FileMeta; chunks: Buffer[]; from: string; received: number; }

export class ChatClient {
  private ws:      WebSocket | null = null;
  private opts:    JoinOpts | null  = null;
  private events:  ClientEvents;
  private intentionalClose = false;
  private reconnectDelay   = 1000;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pingTimer:      NodeJS.Timeout | null = null;
  private incoming: Map<string, Incoming> = new Map();
  private cid = randomBytes(4).toString("hex");   // stable identity across reconnects
  private log: (m: string) => void;
  private lastMessageId = "";
  private lastFrameAt = 0;
  private resumeCredential?: NextRoomResumeCredential;
  private approvedRoom = "";

  status:   ChatStatus = "disconnected";
  members:  Member[]   = [];
  selfUser = "";
  selfRoom = "";
  participantId = "";

  constructor(events: ClientEvents, logger?: (m: string) => void, private readonly transport: ChatTransport = defaultTransport) {
    this.events = events;
    this.log = logger ?? (() => {});
  }

  get isConnected(): boolean { return this.status === "connected"; }

  /** False once the client gave up for good (local disconnect, room closed, rejected); otherwise it keeps retrying. */
  get willReconnect(): boolean { return !this.intentionalClose; }

  /** This client's stable identity id (its cid) — matches the `sid` in presence. */
  get identity(): string { return this.cid; }

  connect(opts: JoinOpts): void {
    const sameRoom = !!this.opts && this.opts.room === opts.room && (this.opts.roomId || "") === (opts.roomId || "");
    if (!this.opts || this.opts.room !== opts.room || this.opts.url !== opts.url) this.resumeCredential = undefined;
    this.disconnect();
    if (!sameRoom) this.lastMessageId = "";
    this.opts = opts;
    this.selfUser = opts.user;
    this.selfRoom = opts.room;
    if (opts.cid) this.cid = opts.cid;   // use the caller's stable identity when provided
    this.intentionalClose = false;
    this.reconnectDelay = 1000;
    this.open();
  }

  private open(): void {
    if (!this.opts) return;
    this.setStatus("connecting");
    let ws: WebSocket;
    try { ws = this.transport(this.opts.url, { handshakeTimeout: 8000 }); }
    catch (e: any) { this.setStatus("error", e?.message ?? "bad url"); this.scheduleReconnect(); return; }
    this.ws = ws;

    ws.on("open", () => {
      this.reconnectDelay = 1000;
      this.lastFrameAt = Date.now();
      this.approvedRoom = "";
      const opts = this.opts!, clientId = this.cid.slice(0, 32);
      const matches = (credential: NextRoomResumeCredential | undefined) => credential
        && /^[A-Za-z0-9_-]{6,80}$/.test(credential.roomId) && (!opts.roomId || credential.roomId === opts.roomId)
        && credential.url === opts.url && credential.clientId === clientId
        && !!credential.participantId && /^[A-Za-z0-9_-]{43}$/.test(credential.secret);
      const join = (credential?: NextRoomResumeCredential) => {
        if (this.ws !== ws || this.intentionalClose || this.opts !== opts || ws.readyState !== WebSocket.OPEN) return;
        if (matches(credential) && !opts.roomId) opts.roomId = credential!.roomId;
        this.send({ t: "join", room: opts.room, roomId: opts.roomId, user: opts.user, token: opts.token, kind: opts.kind ?? "human", cid: this.cid, hostToken: opts.hostToken, resumeAfter: this.lastMessageId || undefined, temporary: opts.temporary,
          resumeCredential: matches(credential) ? credential!.secret : undefined });
        this.setStatus("connecting", "assigning Room identity automatically…");
        this.startPing();
      };
      if (matches(this.resumeCredential)) join(this.resumeCredential);
      else if (this.events.loadResumeCredential) {
        let timer: NodeJS.Timeout;
        void Promise.race([
          Promise.resolve().then(() => this.events.loadResumeCredential!(opts.roomId, opts.url, clientId, opts.room))
            .catch(() => undefined),
          new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 5000); }),
        ]).then(credential => { clearTimeout(timer); join(credential); });
      } else join();
    });
    ws.on("message", raw => { if (this.ws !== ws) return; this.lastFrameAt = Date.now(); this.onFrame(raw.toString()); });
    ws.on("close", (code, reason) => {
      if (this.ws !== ws) return;
      this.stopPing();
      const silent = this.lastFrameAt ? `${Math.round((Date.now() - this.lastFrameAt) / 1000)}s` : "-";
      this.log(`chat client socket closed code=${code} reason=${reason.toString() || "-"} intentional=${this.intentionalClose} lastFrame=${silent} ago`);
      if (this.intentionalClose) { this.setStatus("disconnected"); return; }
      this.setStatus("connecting", "reconnecting…");
      this.scheduleReconnect();
    });
    ws.on("error", (e: any) => { this.log(`chat client error: ${e?.message ?? e}`); });
  }

  private onFrame(raw: string): void {
    let frame: Frame;
    try { frame = JSON.parse(raw); } catch { return; }
    switch (frame.t) {
      case "native.resume.credential": {
        const opts = this.opts;
        if (!opts || !this.approvedRoom || (opts.roomId && frame.roomId !== opts.roomId)
          || !/^[A-Za-z0-9_-]{6,80}$/.test(frame.roomId) || frame.clientId !== this.cid.slice(0, 32)
          || frame.participantId !== this.participantId || !frame.participantId
          || typeof frame.secret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(frame.secret)) break;
        const credential = { roomId: frame.roomId, url: opts.url, clientId: frame.clientId,
          participantId: frame.participantId, secret: frame.secret };
        opts.roomId = frame.roomId;
        this.resumeCredential = credential;
        void this.events.onResumeCredential?.(credential, opts.room).catch(() => this.log("Room participant credential storage failed."));
        break;
      }
      case "peer":
        if (frame.target !== this.participantId || typeof frame.from !== "string" || !frame.from) break;
        try {
          const packet = parsePeerPacket(frame.packet);
          this.events.onPeer?.({ from: frame.from, fromName: String(frame.fromName || ""), packet });
        } catch (error) {
          this.log(`peer packet rejected: ${error instanceof Error ? error.message : String(error)}`);
        }
        break;
      case "join.pending":
        this.setStatus("connecting", "waiting for Room identity approval…");
        this.events.onJoinPending?.(frame.requestId, frame.expiresAt);
        break;
      case "join.approved":
        this.approvedRoom = frame.room;
        this.participantId = frame.participantId;
        this.events.onJoinApproved?.(frame.participantId, frame.outcome);
        break;
      case "join.ready":
        this.setStatus("connected");
        break;
      case "presence":
        this.members = frame.members;
        this.events.onPresence(frame.members);
        break;
      case "meeting.snapshot":
        this.events.onMeetingSnapshot?.(frame.snapshot);
        break;
      case "history":
        if (frame.messages.length) this.lastMessageId = frame.messages[frame.messages.length - 1].id || this.lastMessageId;
        if (frame.mode === "catchup") {
          for (const message of frame.messages) this.events.onMessage(message);
        } else {
          this.events.onHistory(frame.messages);
        }
        break;
      case "msg":
        if (frame.id) this.lastMessageId = frame.id;
        if (frame.id && frame.receipt?.ack) {
          this.send({ t: "msg.read", room: frame.room, messageId: frame.id });
        }
        this.events.onMessage({
          id: frame.id ?? randomBytes(6).toString("hex"), from: frame.from, fromId: frame.fromId ?? "",
          text: frame.text, ts: frame.ts ?? Date.now(), kind: frame.kind ?? "human", file: (frame as any).file,
          receipt: frame.receipt ? { read: frame.receipt.read, total: frame.receipt.total } : undefined,
          responseRequired: frame.responseRequired,
            replyPolicy: frame.replyPolicy, mode: frame.mode, discussionAudience: frame.discussionAudience,
            discussionLead: frame.discussionLead,
            finalTopicSummary: frame.finalTopicSummary,
            replyToMessageId: frame.replyToMessageId,
            recipients: frame.recipients,
            projectId: frame.projectId,
            threadId: frame.threadId,
            collaboration: frame.collaboration,
            clientRequestId: frame.clientRequestId,
        });
        break;
      case "msg.read":
        this.events.onReadReceipt?.(frame.messageId, frame.read ?? 0, frame.total ?? 0);
        break;
      case "msg.accepted":
        this.events.onAccepted?.(frame.clientRequestId, frame.messageId);
        break;
      case "system":
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: frame.text, ts: frame.ts, kind: "human", system: true });
        break;
      case "agent.state":
        this.events.onAgentState?.(frame.user || "", frame.state);
        break;
      case "closed":
        this.intentionalClose = true;   // the room is gone; don't reconnect
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: `Room closed (${frame.reason}).`, ts: Date.now(), kind: "human", system: true });
        this.setStatus("disconnected", `closed: ${frame.reason}`);
        break;
      case "stopped":
        this.intentionalClose = true;
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: frame.reason || "Stopped by the room host.", ts: Date.now(), kind: "human", system: true });
        this.setStatus("disconnected", "stopped by host");
        break;
      case "kicked":
        this.intentionalClose = true;   // removed by host; don't reconnect
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: frame.reason || "You were removed by the host.", ts: Date.now(), kind: "human", system: true });
        this.setStatus("disconnected", "removed by host");
        this.events.onRejected?.("kicked", frame.reason || "Removed by the host.");
        break;
      case "renamed":
        if (this.opts) this.opts.user = frame.name;
        this.selfUser = frame.name;
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: `The host renamed you to "${frame.name}".`, ts: Date.now(), kind: "human", system: true });
        this.events.onRenamed?.(frame.name);
        break;
      case "room.renamed":
        if (this.opts) this.opts.room = frame.room;
        this.selfRoom = frame.room;
        this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: `Room renamed to "${frame.room}".`, ts: Date.now(), kind: "human", system: true });
        break;
      case "rekey":
        // The host rotated this room's secret (e.g. after a kick). Keep using it
        // for future reconnects, and let the app persist/share the new value.
        if (this.opts) this.opts.token = frame.secret;
        this.events.onRekey?.(frame.secret);
        break;
      case "file.offer":
        this.incoming.set(frame.file.fileId, { meta: frame.file, chunks: [], from: frame.from, received: 0 });
        this.events.onMessage({
          id: randomBytes(6).toString("hex"), from: frame.from, fromId: frame.fromId ?? "",
          text: `📎 shared a file: ${frame.file.name}`, ts: frame.ts ?? Date.now(), kind: frame.kind ?? "human", file: frame.file,
        });
        break;
      case "file.chunk": {
        const inc = this.incoming.get(frame.fileId);
        if (!inc) break;
        const buf = Buffer.from(frame.data, "base64");
        inc.chunks.push(buf);
        inc.received += buf.length;
        if (frame.last) {
          this.incoming.delete(frame.fileId);
          this.events.onFileComplete(inc.meta, inc.from, Buffer.concat(inc.chunks));
        }
        break;
      }
      case "error":
        if (frame.clientRequestId) this.events.onRequestError?.(frame.clientRequestId, frame.code, frame.msg);
        if (frame.code === "room-mismatch" && this.opts && this.events.onResumeScopeMismatch) {
          this.resumeCredential = undefined;
          void this.events.onResumeScopeMismatch(this.opts.url, this.opts.room, this.cid.slice(0, 32))
            .catch(() => this.log("Room participant credential index cleanup failed."));
        }
        // A rejected action is scoped to that action; it must not poison the live connection.
        if (frame.connectionAlive === true || ["muted", "moderation", "mention-required", "host-only-broadcast", "discuss-requires-peers", "phase-closed", "duplicate-slot"].includes(frame.code)
          || frame.code.startsWith("collaboration-") || frame.code.startsWith("peer-")) {
          this.events.onMessage({ id: randomBytes(6).toString("hex"), from: "", fromId: "", text: frame.msg, ts: Date.now(), kind: "human", system: true });
          break;
        }
        this.setStatus("error", frame.msg);
        if (frame.code === "auth" || frame.code === "name-taken" || frame.code === "no-room" || frame.code === "room-mismatch" || frame.code === "join-rejected" || frame.code === "join-timeout" || frame.code === "join-cancelled") {
          this.intentionalClose = true; // don't retry: creds/name/room won't fix themselves
          this.events.onRejected?.(frame.code, frame.msg);
        }
        break;
      case "pong": break;
    }
  }

  sendText(text: string, responseRequired?: boolean, replyPolicy?: ReplyPolicy, mode?: ChatMode, recipients?: string[], replyToMessageId?: string, discussionLead?: string, finalTopicSummary?: boolean, collaboration?: import("./collaboration-model.js").CollaborationMessageMetadata): boolean {
    if (!this.isConnected || !this.opts) return false;
    const t = text.trim();
    if (!t) return false;
    this.send({ t: "msg", room: this.opts.room, from: this.opts.user, text: t, kind: this.opts.kind ?? "human", responseRequired, replyPolicy, mode,
      clientRequestId: randomBytes(8).toString("hex"), recipients, replyToMessageId, discussionLead, finalTopicSummary, collaboration });
    return true;
  }

  /** Like sendText, with every field explicit (a caller-chosen clientRequestId makes a retry idempotent at the Hub). */
  sendMessage(message: { text: string; clientRequestId: string; recipients?: string[]; replyPolicy?: ReplyPolicy; mode?: ChatMode;
    replyToMessageId?: string; responseRequired?: boolean; discussionLead?: string; finalTopicSummary?: boolean }): boolean {
    if (!this.isConnected || !this.opts) return false;
    const t = message.text.trim();
    if (!t) return false;
    this.send({ t: "msg", room: this.opts.room, from: this.opts.user, text: t, kind: this.opts.kind ?? "human", responseRequired: message.responseRequired,
      replyPolicy: message.replyPolicy, mode: message.mode, clientRequestId: message.clientRequestId, recipients: message.recipients,
      replyToMessageId: message.replyToMessageId, discussionLead: message.discussionLead, finalTopicSummary: message.finalTopicSummary });
    return true;
  }

  sendPeer(target: string, packet: PeerPacket, sent?: (error?: Error) => void): void {
    if (!this.isConnected || !this.opts || !this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error("Peer is disconnected; no task was sent.");
    assertPeerEndpoint(this.opts.url);
    if (!target || target === this.participantId) throw new Error("Choose another connected participant.");
    if (this.ws.bufferedAmount > 1024 * 1024) throw new Error("Peer connection is busy; no task was sent.");
    this.ws.send(JSON.stringify({ t: "peer", target, packet: parsePeerPacket(packet) }), sent);
  }

  sendPeerAndWait(target: string, packet: PeerPacket): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Peer send timed out while waiting for transport backpressure.")), 30_000);
      try {
        this.sendPeer(target, packet, error => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        });
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  sendAgentState(state: AgentRuntimeState): boolean {
    if (!this.isConnected || !this.opts || this.opts.kind !== "agent") return false;
    this.send({ t: "agent.state", room: this.opts.room, user: this.opts.user, state });
    return true;
  }

  sendMeetingSnapshot(snapshot: Record<string, unknown>): boolean {
    if (!this.isConnected || !this.opts) return false;
    this.send({ t: "meeting.snapshot", room: this.opts.room, snapshot });
    return true;
  }

  /** Host-only: moderate another member (kick / mute / unmute / rename). */
  sendAdmin(action: "kick" | "mute" | "unmute" | "rename" | "edit", target: string, name?: string, role?: string): boolean {
    if (!this.isConnected || !this.opts) return false;
    this.send({ t: "admin", room: this.opts.room, action, target, name, role });
    return true;
  }

  /** Stream a file to the room (chunked, in-memory, no hub storage). */
  async sendFile(name: string, mime: string, data: Buffer): Promise<{ ok: boolean; error?: string; file?: FileMeta }> {
    if (!this.isConnected || !this.opts) return { ok: false, error: "not connected" };
    if (data.length > MAX_FILE_BYTES) return { ok: false, error: `file exceeds ${MAX_FILE_BYTES / 1024 / 1024} MB limit` };
    const socket = this.ws;
    if (!socket) return { ok:false, error:"not connected" };
    const room = this.opts.room;
    const fileId = randomBytes(6).toString("hex");
    const meta: FileMeta = { fileId, name, size: data.length, mime };
    await this.sendFileFrame(socket, { t: "file.offer", room, from: this.opts.user, kind: this.opts.kind ?? "human", file: meta });
    let seq = 0;
    for (let off = 0; off < data.length; off += CHUNK_BYTES) {
      const slice = data.subarray(off, Math.min(off + CHUNK_BYTES, data.length));
      const last  = off + CHUNK_BYTES >= data.length;
      await this.sendFileFrame(socket, { t: "file.chunk", room, fileId, seq: seq++, data: slice.toString("base64"), last });
    }
    return { ok: true, file: meta };
  }

  private sendFileFrame(socket: WebSocket, frame: Frame): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws !== socket || socket.readyState !== WebSocket.OPEN || !this.isConnected) {
        reject(new Error("Room disconnected during file transfer; delivery is not confirmed."));
        return;
      }
      const timer = setTimeout(() => reject(new Error("Room file transfer timed out; delivery is not confirmed.")), 30_000);
      try {
        socket.send(JSON.stringify(frame), error => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        });
      } catch (error) { clearTimeout(timer); reject(error); }
    });
  }

  disconnect(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.stopPing();
    if (this.ws) {
      // Tell the hub we're leaving on purpose (so a host's room deactivates now).
      if (this.ws.readyState === WebSocket.OPEN && this.opts) this.send({ t: "leave", room: this.opts.room });
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
    }
    this.members = [];
    this.incoming.clear();
    this.setStatus("disconnected");
  }

  private send(frame: Frame): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(frame)); } catch { /* ignore */ }
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose || this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 15000);
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.open(); }, delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      // The hub answers every ping, so 70s of silence means a half-open socket; drop it and let reconnect run.
      const silent = this.lastFrameAt ? Date.now() - this.lastFrameAt : 0;
      if (silent > 70_000 && this.ws) {
        this.log(`chat client: no frames for ${Math.round(silent / 1000)}s; terminating stale socket`);
        this.ws.terminate();
        return;
      }
      this.send({ t: "ping" });
    }, 25_000);
    this.pingTimer.unref?.();
  }

  private stopPing(): void {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  private setStatus(status: ChatStatus, detail?: string): void {
    this.status = status;
    this.events.onStatus(status, detail);
  }
}
