/**
 * Room persistence: one SQLite database per Room at `<rooms>/<roomId>/chatroom.db`, with the legacy schema (v2:
 * room_metadata, room_events, messages, memberships, alias_history, pending_joins), so legacy PKM and this plugin read
 * each other's Rooms. Port of legacy chat-persistence.ts + chat-persistence-worker.ts on `node:sqlite`:
 *
 * - legacy kept the database in memory (sql.js), wrote every change to `chatroom.journal` first and flushed the whole
 *   file later; here every change is a durable SQLite transaction on the file itself (rollback journal, `synchronous
 *   = FULL`, no WAL, so legacy's whole-file reader sees a complete database). A non-empty legacy journal is replayed
 *   (idempotently) when a Room opens, then truncated.
 * - The history byte limit drops the oldest messages (100 at a time) and compacts, like legacy's flush.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface PersistedChatMessage {
  id: string;
  participantId?: string;
  aliasAtSend: string;
  senderKind: string;
  messageType: string;
  content: string;
  metadata?: unknown;
  createdAt: number;
}

export interface OpenRoomResult {
  messages: PersistedChatMessage[];
  replayed: number;
}

export interface StoredRoomInfo {
  roomId: string;
  roomName: string;
  state: "stored" | "active";
  updatedAt: number;
  messageCount: number;
  ownerInstallationId?: string;
  hostCredentialHash?: string;
  joinSecretHash?: string;
  hostParticipantId?: string;
  activeUrl?: string;
  projectId?: string;
  threadId?: string;
}

export interface RoomCredentialsMetadata {
  ownerInstallationId: string;
  hostCredentialHash: string;
  joinSecretHash: string;
  projectId?: string;
  threadId?: string;
}

export type JoinDecision = "new" | "reuse" | "reject" | "timeout" | "cancel";

export interface PersistedPendingJoinRequest {
  requestId: string;
  alias: string;
  aliasKey: string;
  clientKey: string;
  kind: string;
  temporary?: boolean;
  requestedAt: number;
  expiresAt: number;
}

export interface PersistedJoinResolution {
  requestId: string;
  outcome: JoinDecision;
  participantId?: string;
  resolvedAt: number;
  reason?: string;
}

export interface ParticipantIdentityState {
  memberships: { participantId: string; kind: string; role: string; temporary: boolean; createdAt: number; updatedAt: number; forgottenAt?: number }[];
  aliases: { aliasKey: string; alias: string; participantId: string; assignedAt: number; releasedAt?: number }[];
  pendingJoins: { requestId: string; aliasKey: string; alias: string; clientKey: string; kind: string; temporary: boolean; status: string; requestedAt: number; expiresAt: number; resolvedAt?: number; participantId?: string; reason?: string }[];
}

interface LifecycleEvent { id: string; type: string; payload?: unknown; createdAt: number; state?: "active" | "stored" }
interface AliasRelease { participantId: string; aliasKey?: string; releasedAt: number }
interface ParticipantForget { participantId: string; forgottenAt: number }
interface AliasRename { participantId: string; alias: string; aliasKey: string; renamedAt: number }
interface ParticipantRoleUpdate { participantId: string; role: string; updatedAt: number }

export function normalizeChatAlias(alias: string): string {
  return alias.trim().normalize("NFKC").toLocaleLowerCase();
}

const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS room_metadata (
  room_id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL,
  current_name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'stored',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE,
  participant_id TEXT,
  alias_at_send TEXT NOT NULL,
  sender_kind TEXT NOT NULL,
  message_type TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_created_at ON messages(created_at);
CREATE TABLE IF NOT EXISTS memberships (
  participant_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  temporary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  forgotten_at INTEGER
);
CREATE TABLE IF NOT EXISTS alias_history (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  alias_key TEXT NOT NULL,
  alias_display TEXT NOT NULL,
  participant_id TEXT NOT NULL REFERENCES memberships(participant_id),
  assigned_at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS alias_history_active_alias ON alias_history(alias_key) WHERE released_at IS NULL;
CREATE TABLE IF NOT EXISTS pending_joins (
  request_id TEXT PRIMARY KEY,
  alias_key TEXT NOT NULL,
  alias_display TEXT NOT NULL,
  client_key TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  temporary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  resolved_at INTEGER,
  participant_id TEXT,
  reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS pending_joins_reserved_alias ON pending_joins(alias_key) WHERE status = 'pending';
`;

type Db = DatabaseSync;
type Row = Record<string, unknown>;
const all = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).all(...(params as never[])) as Row[];
const one = (db: Db, sql: string, ...params: unknown[]) => db.prepare(sql).get(...(params as never[])) as Row | undefined;
const run = (db: Db, sql: string, ...params: unknown[]) => { db.prepare(sql).run(...(params as never[])); };
const nul = (value: unknown) => (value === undefined ? null : value);

function columns(db: Db, table: string): Set<string> {
  return new Set(all(db, `PRAGMA table_info(${table})`).map(row => String(row.name)));
}

function migrate(db: Db): void {
  db.exec(SCHEMA);
  const meta = columns(db, "room_metadata");
  for (const [column, type] of [["state", "TEXT NOT NULL DEFAULT 'stored'"], ["owner_installation_id", "TEXT"], ["host_credential_hash", "TEXT"],
    ["join_secret_hash", "TEXT"], ["deactivated_at", "INTEGER"], ["host_participant_id", "TEXT"], ["project_id", "TEXT"], ["thread_id", "TEXT"]])
    if (!meta.has(column)) db.exec(`ALTER TABLE room_metadata ADD COLUMN ${column} ${type}`);
  const members = columns(db, "memberships");
  if (!members.has("role")) db.exec("ALTER TABLE memberships ADD COLUMN role TEXT NOT NULL DEFAULT ''");
  const pending = columns(db, "pending_joins");
  if (!pending.has("client_key")) db.exec("ALTER TABLE pending_joins ADD COLUMN client_key TEXT NOT NULL DEFAULT ''");
  if (!members.has("temporary")) db.exec("ALTER TABLE memberships ADD COLUMN temporary INTEGER NOT NULL DEFAULT 0");
  if (!pending.has("temporary")) {
    db.exec("ALTER TABLE pending_joins ADD COLUMN temporary INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE pending_joins SET temporary=1 WHERE client_key LIKE 'managed-%'");
  }
  if (!members.has("temporary")) {
    db.exec(`UPDATE memberships SET temporary=1 WHERE participant_id IN
      (SELECT participant_id FROM pending_joins WHERE temporary=1 AND participant_id IS NOT NULL)`);
  }
}

function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  // No WAL: legacy reads the whole database file at once.
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 2000;");
  migrate(db);
  return db;
}

function assertRoomId(roomId: string): void {
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(roomId)) throw new Error("Invalid room ID.");
}

function transaction<T>(db: Db, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try { const result = work(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch { /* already rolled back */ } throw error; }
}

interface RoomHandle { roomId: string; roomName: string; dir: string; dbPath: string; journalPath: string; db: Db; appends: number }

function insertMessage(room: RoomHandle, message: PersistedChatMessage): void {
  run(room.db, `INSERT OR IGNORE INTO messages
      (message_id, participant_id, alias_at_send, sender_kind, message_type, content, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  message.id, message.participantId || null, message.aliasAtSend, message.senderKind,
  message.messageType, message.content, JSON.stringify(message.metadata ?? null), message.createdAt);
}

function insertLifecycleEvent(room: RoomHandle, event: LifecycleEvent): void {
  run(room.db, `INSERT OR IGNORE INTO room_events(event_id, event_type, payload_json, created_at) VALUES(?, ?, ?, ?)`,
    event.id, event.type, JSON.stringify(event.payload ?? null), event.createdAt);
  if (event.state) {
    run(room.db, `UPDATE room_metadata SET state=?, updated_at=?, deactivated_at=? WHERE room_id=?`,
      event.state, event.createdAt, event.state === "stored" ? event.createdAt : null, room.roomId);
  }
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  if (event.type === "room.secret_rotated") {
    if (!payload.joinSecretHash) throw new Error("Secret rotation event is missing joinSecretHash.");
    run(room.db, "UPDATE room_metadata SET join_secret_hash=?, updated_at=? WHERE room_id=?", payload.joinSecretHash, event.createdAt, room.roomId);
  }
  if (event.type === "room.host_assigned") {
    if (!payload.participantId) throw new Error("Host assignment event is missing participantId.");
    run(room.db, "UPDATE room_metadata SET host_participant_id=?, updated_at=? WHERE room_id=?", payload.participantId, event.createdAt, room.roomId);
  }
  if (event.type === "room.renamed") {
    const roomName = String(payload.roomName || "").trim();
    if (!roomName) throw new Error("Room rename event is missing roomName.");
    room.roomName = roomName;
    run(room.db, "UPDATE room_metadata SET current_name=?, updated_at=? WHERE room_id=?", roomName, event.createdAt, room.roomId);
  }
  if (event.type === "room.deactivated") {
    const reason = String(payload.reason || "Room deactivated.");
    run(room.db, `UPDATE pending_joins SET status='cancelled', resolved_at=?, reason=? WHERE status='pending'`, event.createdAt, reason);
    run(room.db, `UPDATE memberships SET updated_at=? WHERE participant_id IN
      (SELECT participant_id FROM alias_history WHERE released_at IS NULL)`, event.createdAt);
    run(room.db, "UPDATE alias_history SET released_at=? WHERE released_at IS NULL", event.createdAt);
  }
}

function resolutionStatus(outcome: JoinDecision): string {
  if (outcome === "new") return "approved_new";
  if (outcome === "reuse") return "approved_reuse";
  if (outcome === "reject") return "rejected";
  if (outcome === "timeout") return "timed_out";
  return "cancelled";
}

function applyJoinRequest(room: RoomHandle, request: PersistedPendingJoinRequest): void {
  run(room.db, `INSERT OR IGNORE INTO pending_joins
    (request_id, alias_key, alias_display, client_key, kind, temporary, status, requested_at, expires_at)
    VALUES(?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  request.requestId, request.aliasKey, request.alias, request.clientKey, request.kind, request.temporary ? 1 : 0, request.requestedAt, request.expiresAt);
}

function applyJoinResolution(room: RoomHandle, resolution: PersistedJoinResolution): void {
  const pending = one(room.db, `SELECT alias_key, alias_display, kind, temporary FROM pending_joins WHERE request_id=?`, resolution.requestId);
  if (!pending) return;
  if (resolution.outcome === "new" && resolution.participantId) {
    run(room.db, `INSERT OR IGNORE INTO memberships(participant_id, kind, temporary, created_at, updated_at) VALUES(?, ?, ?, ?, ?)`,
      resolution.participantId, String(pending.kind), Number(pending.temporary) ? 1 : 0, resolution.resolvedAt, resolution.resolvedAt);
  }
  if ((resolution.outcome === "new" || resolution.outcome === "reuse") && resolution.participantId) {
    run(room.db, `INSERT OR IGNORE INTO alias_history(alias_key, alias_display, participant_id, assigned_at) VALUES(?, ?, ?, ?)`,
      String(pending.alias_key), String(pending.alias_display), resolution.participantId, resolution.resolvedAt);
    run(room.db, "UPDATE memberships SET updated_at=? WHERE participant_id=?", resolution.resolvedAt, resolution.participantId);
  }
  run(room.db, `UPDATE pending_joins SET status=?, resolved_at=?, participant_id=?, reason=? WHERE request_id=?`,
    resolutionStatus(resolution.outcome), resolution.resolvedAt, resolution.participantId || null, resolution.reason || null, resolution.requestId);
}

function applyAliasRelease(room: RoomHandle, release: AliasRelease): void {
  if (release.aliasKey) run(room.db, `UPDATE alias_history SET released_at=? WHERE participant_id=? AND released_at IS NULL AND alias_key=?`, release.releasedAt, release.participantId, release.aliasKey);
  else run(room.db, `UPDATE alias_history SET released_at=? WHERE participant_id=? AND released_at IS NULL`, release.releasedAt, release.participantId);
  run(room.db, "UPDATE memberships SET updated_at=? WHERE participant_id=?", release.releasedAt, release.participantId);
}

function applyParticipantForget(room: RoomHandle, forget: ParticipantForget): void {
  applyAliasRelease(room, { participantId: forget.participantId, releasedAt: forget.forgottenAt });
  run(room.db, "UPDATE memberships SET forgotten_at=?, updated_at=? WHERE participant_id=?", forget.forgottenAt, forget.forgottenAt, forget.participantId);
}

function applyAliasRename(room: RoomHandle, rename: AliasRename): void {
  applyAliasRelease(room, { participantId: rename.participantId, releasedAt: rename.renamedAt });
  run(room.db, `INSERT OR IGNORE INTO alias_history(alias_key, alias_display, participant_id, assigned_at) VALUES(?, ?, ?, ?)`,
    rename.aliasKey, rename.alias, rename.participantId, rename.renamedAt);
  run(room.db, "UPDATE memberships SET updated_at=? WHERE participant_id=?", rename.renamedAt, rename.participantId);
}

function applyParticipantRole(room: RoomHandle, update: ParticipantRoleUpdate): void {
  run(room.db, "UPDATE memberships SET role=?, updated_at=? WHERE participant_id=?", update.role, update.updatedAt, update.participantId);
}

/** One entry of a legacy `chatroom.journal` (or a change made here). */
function applyEntry(room: RoomHandle, entry: any): boolean {
  if (entry.op === "append" && entry.message) { insertMessage(room, entry.message); return true; }
  if (entry.op === "lifecycle" && entry.event) { insertLifecycleEvent(room, entry.event); return true; }
  if (entry.op === "join.request" && entry.joinRequest) { applyJoinRequest(room, entry.joinRequest); return true; }
  if (entry.op === "join.resolve" && entry.resolution) { applyJoinResolution(room, entry.resolution); return true; }
  if (entry.op === "alias.release" && entry.aliasRelease) { applyAliasRelease(room, entry.aliasRelease); return true; }
  if (entry.op === "participant.forget" && entry.participantForget) { applyParticipantForget(room, entry.participantForget); return true; }
  if (entry.op === "alias.rename" && entry.aliasRename) { applyAliasRename(room, entry.aliasRename); return true; }
  if (entry.op === "participant.role" && entry.roleUpdate) { applyParticipantRole(room, entry.roleUpdate); return true; }
  return false;
}

/** Replays a legacy journal left by a crashed legacy Hub (its entries are idempotent), then truncates it. */
function replayJournal(room: RoomHandle): number {
  let raw = "";
  try { raw = fs.readFileSync(room.journalPath, "utf-8"); } catch { return 0; }
  if (!raw.trim()) return 0;
  let replayed = 0;
  transaction(room.db, () => {
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      if (applyEntry(room, JSON.parse(line))) replayed++;
    }
  });
  fs.writeFileSync(room.journalPath, "", { mode: 0o600 });
  return replayed;
}

function readMessages(room: RoomHandle): PersistedChatMessage[] {
  return all(room.db, `SELECT message_id, participant_id, alias_at_send, sender_kind, message_type, content, metadata_json, created_at
    FROM messages ORDER BY sequence`).map(row => ({
    id: String(row.message_id), participantId: row.participant_id == null ? undefined : String(row.participant_id),
    aliasAtSend: String(row.alias_at_send), senderKind: String(row.sender_kind), messageType: String(row.message_type),
    content: String(row.content), metadata: row.metadata_json == null ? null : JSON.parse(String(row.metadata_json)),
    createdAt: Number(row.created_at),
  }));
}

export class ChatPersistence {
  private readonly rooms = new Map<string, RoomHandle>();
  private readonly log: (message: string) => void;

  constructor(private readonly rootDir: string, _flushDelayMs = 500, private readonly historyLimitBytes = 0, logger?: (message: string) => void) {
    this.log = logger ?? (() => {});
    fs.mkdirSync(rootDir, { recursive: true });
  }

  async openRoom(roomId: string, roomName: string): Promise<OpenRoomResult> {
    assertRoomId(roomId);
    const existing = this.rooms.get(roomId);
    if (existing) return { messages: readMessages(existing), replayed: 0 };
    const dir = path.join(this.rootDir, roomId);
    fs.mkdirSync(dir, { recursive: true });
    const dbPath = path.join(dir, "chatroom.db");
    const db = openDb(dbPath);
    const now = Date.now();
    run(db, `INSERT INTO room_metadata(room_id, schema_version, current_name, state, created_at, updated_at)
      VALUES(?, 2, ?, 'active', ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET current_name=excluded.current_name, state='active', updated_at=excluded.updated_at`, roomId, roomName, now, now);
    const room: RoomHandle = { roomId, roomName, dir, dbPath, journalPath: path.join(dir, "chatroom.journal"), db, appends: 0 };
    this.rooms.set(roomId, room);
    const replayed = replayJournal(room);
    return { messages: readMessages(room), replayed };
  }

  async createRoom(roomId: string, roomName: string, credentials: RoomCredentialsMetadata): Promise<OpenRoomResult> {
    assertRoomId(roomId);
    if (this.rooms.has(roomId) || fs.existsSync(path.join(this.rootDir, roomId, "chatroom.db"))) throw new Error(`Room ${roomId} already exists.`);
    const result = await this.openRoom(roomId, roomName);
    const room = this.rooms.get(roomId)!;
    run(room.db, `UPDATE room_metadata SET schema_version=2, owner_installation_id=?, host_credential_hash=?, join_secret_hash=?, project_id=?, thread_id=? WHERE room_id=?`,
      credentials.ownerInstallationId, credentials.hostCredentialHash, credentials.joinSecretHash, credentials.projectId || null, credentials.threadId || null, roomId);
    this.lifecycleNow(room, { id: randomUUID(), type: "room.created", payload: { roomName, projectId: credentials.projectId, threadId: credentials.threadId }, createdAt: Date.now(), state: "active" });
    return result;
  }

  async recordLifecycle(roomId: string, type: string, state?: "active" | "stored", payload?: unknown): Promise<void> {
    this.lifecycleNow(this.room(roomId), { id: randomUUID(), type, state, payload, createdAt: Date.now() });
  }

  async listStoredRooms(): Promise<StoredRoomInfo[]> {
    const result: StoredRoomInfo[] = [];
    if (!fs.existsSync(this.rootDir)) return result;
    for (const entry of fs.readdirSync(this.rootDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const lockPath = path.join(this.rootDir, entry.name, "chatroom.lock");
      let lock: { roomName?: string; activeUrl?: string } | undefined;
      if (fs.existsSync(lockPath)) {
        try { lock = JSON.parse(fs.readFileSync(lockPath, "utf8")); } catch { continue; }
      }
      const dbPath = path.join(this.rootDir, entry.name, "chatroom.db");
      if (!fs.existsSync(dbPath)) continue;
      const open = this.rooms.get(entry.name);
      let db: Db | undefined;
      try {
        db = open?.db ?? openDb(dbPath);
        const discovered: RoomHandle = open ?? { roomId: entry.name, roomName: "", dir: path.join(this.rootDir, entry.name), dbPath,
          journalPath: path.join(this.rootDir, entry.name, "chatroom.journal"), db, appends: 0 };
        if (!lock && !open) replayJournal(discovered);
        const metadata = one(db, `SELECT room_id, current_name, state, updated_at, owner_installation_id, host_credential_hash, join_secret_hash,
          host_participant_id, project_id, thread_id FROM room_metadata LIMIT 1`);
        if (!metadata) continue;
        if (!lock && !open && String(metadata.state) !== "stored") {
          this.lifecycleNow(discovered, { id: randomUUID(), type: "room.deactivated", payload: { reason: "hub-restart" }, createdAt: Date.now(), state: "stored" });
        }
        const messageCount = Number(one(db, "SELECT COUNT(*) AS n FROM messages")?.n ?? 0);
        const text = (value: unknown) => value == null ? undefined : String(value);
        result.push({
          roomId: String(metadata.room_id), roomName: String(lock?.roomName || metadata.current_name), state: lock ? "active" : "stored",
          updatedAt: Number(metadata.updated_at), messageCount,
          ownerInstallationId: text(metadata.owner_installation_id), hostCredentialHash: text(metadata.host_credential_hash),
          joinSecretHash: text(metadata.join_secret_hash), hostParticipantId: text(metadata.host_participant_id),
          projectId: text(metadata.project_id), threadId: text(metadata.thread_id), activeUrl: lock?.activeUrl,
        });
      } catch { /* ignore a corrupt or unrecognised Room database */ }
      finally { if (!open) try { db?.close(); } catch { /* ignore */ } }
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async setRoomState(roomId: string, state: "active" | "stored"): Promise<void> {
    run(this.room(roomId).db, "UPDATE room_metadata SET state=?, updated_at=? WHERE room_id=?", state, Date.now(), roomId);
  }

  async append(roomId: string, message: PersistedChatMessage): Promise<void> {
    const room = this.room(roomId);
    insertMessage(room, message);
    if (++room.appends % 200 === 0) this.trim(room);
  }

  async appendMany(roomId: string, messages: PersistedChatMessage[]): Promise<void> {
    if (!messages.length) return;
    const room = this.room(roomId);
    transaction(room.db, () => { for (const message of messages) insertMessage(room, message); });
  }

  async requestJoin(roomId: string, request: Omit<PersistedPendingJoinRequest, "aliasKey"> & { aliasKey?: string }): Promise<void> {
    const room = this.room(roomId);
    const joinRequest = { ...request, aliasKey: request.aliasKey ?? normalizeChatAlias(request.alias) } as PersistedPendingJoinRequest;
    const expectedKey = normalizeChatAlias(joinRequest.alias);
    if (!joinRequest.requestId || !joinRequest.alias.trim() || joinRequest.alias.length > 60 || joinRequest.aliasKey !== expectedKey) throw new Error("Invalid Join request alias.");
    if (!joinRequest.clientKey || joinRequest.clientKey.length > 64) throw new Error("Join request requires a valid client identity key.");
    if (joinRequest.expiresAt <= joinRequest.requestedAt) throw new Error("Join request expiry must be after its request time.");
    if (one(room.db, "SELECT 1 AS x FROM pending_joins WHERE request_id=?", joinRequest.requestId)) throw new Error(`Join request ${joinRequest.requestId} already exists.`);
    if (one(room.db, "SELECT 1 AS x FROM pending_joins WHERE alias_key=? AND status='pending'", joinRequest.aliasKey)) throw new Error(`Alias "${joinRequest.alias}" is already reserved by a pending Join.`);
    if (one(room.db, "SELECT 1 AS x FROM alias_history WHERE alias_key=? AND released_at IS NULL", joinRequest.aliasKey)) throw new Error(`Alias "${joinRequest.alias}" is currently active.`);
    this.mutate(room, { op: "join.request", joinRequest });
  }

  async resolveJoin(roomId: string, resolution: PersistedJoinResolution): Promise<void> {
    const room = this.room(roomId);
    const pending = one(room.db, `SELECT alias_key, alias_display, status FROM pending_joins WHERE request_id=?`, resolution.requestId);
    if (!pending) throw new Error(`Pending Join ${resolution.requestId} was not found.`);
    if (String(pending.status) !== "pending") throw new Error(`Pending Join ${resolution.requestId} is already resolved.`);
    if (resolution.outcome === "new" || resolution.outcome === "reuse") {
      if (!resolution.participantId) throw new Error("Approved Join requires a participant ID.");
      if (one(room.db, "SELECT 1 AS x FROM alias_history WHERE alias_key=? AND released_at IS NULL", String(pending.alias_key)))
        throw new Error(`Alias "${String(pending.alias_display)}" is currently active.`);
      const membership = one(room.db, "SELECT forgotten_at FROM memberships WHERE participant_id=?", resolution.participantId);
      if (resolution.outcome === "new" && membership) throw new Error(`Participant ${resolution.participantId} already exists.`);
      if (resolution.outcome === "reuse" && !membership) throw new Error(`Participant ${resolution.participantId} was not found.`);
      if (resolution.outcome === "reuse" && membership?.forgotten_at != null) throw new Error(`Participant ${resolution.participantId} was forgotten.`);
    }
    this.mutate(room, { op: "join.resolve", resolution });
  }

  async releaseAlias(roomId: string, participantId: string, releasedAt: number, alias?: string): Promise<void> {
    const room = this.room(roomId);
    const aliasKey = alias ? normalizeChatAlias(alias) : undefined;
    const active = aliasKey
      ? one(room.db, "SELECT 1 AS x FROM alias_history WHERE participant_id=? AND released_at IS NULL AND alias_key=?", participantId, aliasKey)
      : one(room.db, "SELECT 1 AS x FROM alias_history WHERE participant_id=? AND released_at IS NULL", participantId);
    if (!active) return;
    this.mutate(room, { op: "alias.release", aliasRelease: { participantId, releasedAt, aliasKey } });
  }

  async renameAlias(roomId: string, participantId: string, alias: string, renamedAt: number): Promise<void> {
    const room = this.room(roomId);
    const aliasKey = normalizeChatAlias(alias);
    if (!alias.trim() || alias.length > 60) throw new Error("Invalid alias.");
    const membership = one(room.db, "SELECT forgotten_at FROM memberships WHERE participant_id=?", participantId);
    if (!membership) throw new Error(`Participant ${participantId} was not found.`);
    if (membership.forgotten_at != null) throw new Error(`Participant ${participantId} was forgotten.`);
    if (one(room.db, "SELECT 1 AS x FROM pending_joins WHERE alias_key=? AND status='pending'", aliasKey)) throw new Error(`Alias "${alias}" is reserved by a pending Join.`);
    const owner = one(room.db, "SELECT participant_id FROM alias_history WHERE alias_key=? AND released_at IS NULL", aliasKey);
    if (owner && String(owner.participant_id) !== participantId) throw new Error(`Alias "${alias}" is currently active.`);
    this.mutate(room, { op: "alias.rename", aliasRename: { participantId, alias, aliasKey, renamedAt } });
  }

  async setParticipantRole(roomId: string, participantId: string, role: string, updatedAt: number): Promise<void> {
    const room = this.room(roomId);
    const membership = one(room.db, "SELECT forgotten_at FROM memberships WHERE participant_id=?", participantId);
    if (!membership) throw new Error(`Participant ${participantId} was not found.`);
    if (membership.forgotten_at != null) throw new Error(`Participant ${participantId} was forgotten.`);
    this.mutate(room, { op: "participant.role", roleUpdate: { participantId, role: role.slice(0, 120), updatedAt } });
  }

  async forgetParticipant(roomId: string, participantId: string, forgottenAt: number): Promise<void> {
    const room = this.room(roomId);
    const membership = one(room.db, "SELECT forgotten_at FROM memberships WHERE participant_id=?", participantId);
    if (!membership) throw new Error(`Participant ${participantId} was not found.`);
    if (membership.forgotten_at != null) return;
    this.mutate(room, { op: "participant.forget", participantForget: { participantId, forgottenAt } });
  }

  async identityState(roomId: string): Promise<ParticipantIdentityState> {
    const db = this.room(roomId).db;
    const opt = (value: unknown) => value == null ? undefined : Number(value);
    return {
      memberships: all(db, "SELECT participant_id, kind, role, temporary, created_at, updated_at, forgotten_at FROM memberships ORDER BY created_at, participant_id")
        .map(row => ({ participantId: String(row.participant_id), kind: String(row.kind), role: String(row.role), temporary: !!Number(row.temporary),
          createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), forgottenAt: opt(row.forgotten_at) })),
      aliases: all(db, "SELECT alias_key, alias_display, participant_id, assigned_at, released_at FROM alias_history ORDER BY sequence")
        .map(row => ({ aliasKey: String(row.alias_key), alias: String(row.alias_display), participantId: String(row.participant_id),
          assignedAt: Number(row.assigned_at), releasedAt: opt(row.released_at) })),
      pendingJoins: all(db, "SELECT request_id, alias_key, alias_display, client_key, kind, temporary, status, requested_at, expires_at, resolved_at, participant_id, reason FROM pending_joins ORDER BY requested_at, request_id")
        .map(row => ({ requestId: String(row.request_id), aliasKey: String(row.alias_key), alias: String(row.alias_display), clientKey: String(row.client_key),
          kind: String(row.kind), temporary: !!Number(row.temporary), status: String(row.status), requestedAt: Number(row.requested_at),
          expiresAt: Number(row.expires_at), resolvedAt: opt(row.resolved_at), participantId: row.participant_id == null ? undefined : String(row.participant_id),
          reason: row.reason == null ? undefined : String(row.reason) })),
    };
  }

  async flush(roomId: string): Promise<{ bytes: number }> {
    const room = this.room(roomId);
    this.trim(room);
    return { bytes: fs.statSync(room.dbPath).size };
  }

  async closeRoom(roomId: string, reason = "closed"): Promise<{ bytes: number }> {
    const room = this.rooms.get(roomId);
    if (!room) return { bytes: 0 };
    this.lifecycleNow(room, { id: randomUUID(), type: "room.deactivated", payload: { reason }, createdAt: Date.now(), state: "stored" });
    this.trim(room);
    room.db.close();
    this.rooms.delete(roomId);
    return { bytes: fs.statSync(room.dbPath).size };
  }

  async dispose(): Promise<void> {
    for (const room of [...this.rooms.values()]) await this.closeRoom(room.roomId, "hub-shutdown");
  }

  private room(roomId: string): RoomHandle {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error(`Room ${roomId} is not open in persistence.`);
    return room;
  }

  private lifecycleNow(room: RoomHandle, event: LifecycleEvent): void {
    transaction(room.db, () => insertLifecycleEvent(room, event));
  }

  private mutate(room: RoomHandle, entry: object): void {
    transaction(room.db, () => applyEntry(room, entry));
  }

  /** Keeps the database under the history byte limit by dropping the oldest messages (legacy flush rule). */
  private trim(room: RoomHandle): void {
    if (this.historyLimitBytes <= 0) return;
    const size = () => Number(one(room.db, "SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()")?.n ?? 0);
    let guard = 0;
    while (size() > this.historyLimitBytes && guard++ < 1000) {
      const count = Number(one(room.db, "SELECT COUNT(*) AS n FROM messages")?.n ?? 0);
      if (count <= 1) break;
      run(room.db, `DELETE FROM messages WHERE sequence IN (SELECT sequence FROM messages ORDER BY sequence LIMIT ?)`, Math.min(100, count - 1));
      room.db.exec("VACUUM");
    }
    if (guard) this.log(`room ${room.roomId}: trimmed history to ${size()} bytes`);
  }
}
