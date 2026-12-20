// Chatroom protocol and storage parity harness: one Room scenario (host, guest, agent, refused joins, mentions,
// receipts, idempotent posts, slash commands, moderation, files, Meeting state, secret rotation, close) run with the
// legacy ChatHub/ChatClient (to record golden frames and the stored Room) or with this plugin's (to compare). Every
// frame passes a recording relay; values that differ between runs are normalised.
import { DatabaseSync } from "node:sqlite";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const direct = (host, port) => new Promise((resolve, reject) => {
  const socket = net.connect({ host, port });
  socket.once("connect", () => { socket.off("error", reject); resolve(socket); });
  socket.once("error", reject);
});

export async function startRecorder(ws, upstream) {
  const events = [];
  let connections = 0, last = Date.now();
  const server = http.createServer();
  ws.acceptWebSockets(server, { maxPayload: 100 << 20 }, client => {
    const c = connections++;
    const queue = [];
    const up = ws.connectWebSocket(upstream(), { connect: direct });
    // Keepalive ping/pong (every 25 s per client) depends on how long the run takes, not on the scenario: recording
    // it would count toward the step counts and end steps before their frames arrived on a slow machine.
    const record = (d, raw) => {
      let f; try { f = JSON.parse(String(raw)); } catch { f = { raw: String(raw) }; }
      if (f?.t === "ping" || f?.t === "pong") return;
      last = Date.now(); events.push({ c, d, f });
    };
    client.on("message", raw => { record(">", raw); if (up.readyState === 1) up.send(String(raw)); else queue.push(String(raw)); });
    up.on("open", () => { for (const m of queue.splice(0)) up.send(m); });
    up.on("message", raw => { record("<", raw); client.send(String(raw)); });
    up.on("close", code => { last = Date.now(); events.push({ c, d: "<", close: code === 1005 ? 1000 : code }); client.close(code === 1005 || code === 1006 ? 1000 : code); });
    client.on("close", () => { if (up.readyState === 1) up.close(1000); });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `ws://127.0.0.1:${server.address().port}`,
    events,
    async quiet(ms) { last = Date.now(); while (Date.now() - last < ms) await new Promise(r => setTimeout(r, 25)); },
    /** True once at least `count` frames (and closes) passed; false after `ms`. */
    async reach(count, ms) { const end = Date.now() + ms; while (events.length < count && Date.now() < end) await new Promise(r => setTimeout(r, 10)); return events.length >= count; },
    close: () => new Promise(resolve => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIME_KEYS = new Set(["ts", "lastSeen", "stateChangedAt", "expiresAt", "at", "createdAt"]);

/** Ids, secrets, times and addresses become placeholders; transcripts compare as per-connection multisets. */
export function normalize(value, key) {
  if (typeof value === "string") {
    if (key === "secret" || key === "token" || key === "hostToken" || key === "resumeCredential") return "<secret>";
    if (key === "joinSecretHash") return "<hash>";
    if (UUID.test(value)) return "<uuid>";
    if (/^[0-9a-f]{12}$/.test(value) && (key === "id" || key === "messageId" || key === "replyToMessageId" || key === "fileId")) return "<mid>";
    if (/^[0-9a-f]{8}$/.test(value) && key === "id") return "<conn>";
    if (/^[0-9a-f]{16}$/.test(value) && key === "clientRequestId") return "<rid>";
    if (key === "id" && /^stored:/.test(value)) return "stored:<uuid>";
    return value.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>").replace(/ws:\/\/[^\s/`"]+/g, "ws://<host>").replace(/pkchat:v1:[A-Za-z0-9_.-]+/g, "pkchat:v1:<link>");
  }
  if (typeof value === "number" && key && TIME_KEYS.has(key)) return 0;
  if (Array.isArray(value)) return value.map(v => normalize(v));
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) if (value[k] !== undefined) out[k] = normalize(value[k], k);
    return out;
  }
  return value;
}

export function transcript(events) {
  const out = {};
  for (const event of events) (out[`c${event.c}`] ??= []).push(event.f ? [event.d, normalize(event.f)] : [event.d, { close: event.close }]);
  return out;
}

export const multiset = transcript => Object.fromEntries(Object.entries(transcript).map(([c, frames]) => [c, frames.map(f => JSON.stringify(f)).sort()]));

/** The stored Room as legacy and this plugin both read it: the SQLite file's rows, normalised. */
export function dumpRoom(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = sql => db.prepare(sql).all().map(row => ({ ...row }));
    const json = text => text == null ? null : normalize(JSON.parse(text));
    return {
      metadata: rows("SELECT schema_version, current_name, state, owner_installation_id IS NOT NULL AS owner, length(host_credential_hash) AS hostHash, length(join_secret_hash) AS joinHash, host_participant_id IS NOT NULL AS host, project_id, thread_id, deactivated_at IS NOT NULL AS deactivated FROM room_metadata"),
      events: rows("SELECT event_type, payload_json FROM room_events ORDER BY sequence").map(r => ({ type: r.event_type, payload: json(r.payload_json) })),
      messages: rows("SELECT alias_at_send, sender_kind, message_type, content, metadata_json, participant_id IS NOT NULL AS participant FROM messages ORDER BY sequence")
        .map(r => ({ ...r, content: normalize(r.content), metadata_json: json(r.metadata_json) })),
      memberships: rows("SELECT kind, role, temporary, forgotten_at IS NOT NULL AS forgotten FROM memberships ORDER BY created_at, kind"),
      aliases: rows("SELECT alias_key, alias_display, released_at IS NOT NULL AS released FROM alias_history ORDER BY sequence"),
      pendingJoins: rows("SELECT alias_key, alias_display, kind, temporary, status, participant_id IS NOT NULL AS participant FROM pending_joins ORDER BY requested_at, alias_key"),
      columns: Object.fromEntries(["room_metadata", "room_events", "messages", "memberships", "alias_history", "pending_joins"]
        .map(t => [t, rows(`PRAGMA table_info(${t})`).map(c => `${c.name} ${c.type}${c.notnull ? " NOT NULL" : ""}${c.pk ? " PK" : ""}`)])),
    };
  } finally { db.close(); }
}

const noop = () => undefined;
const events = () => ({ onStatus: noop, onMessage: noop, onHistory: noop, onPresence: noop, onFileComplete: noop });

/**
 * `impl`: { hub(): { start(), createRoom(name), rotate(roomId), close(roomId), stop(), roomsDir }, client(events) } where the
 * client is a ChatClient (legacy or ours).
 */
export async function runScenario(ws, impl, { quietMs, steps }) {
  const hub = await impl.hub();
  const port = await hub.start();
  const rec = await startRecorder(ws, () => `ws://127.0.0.1:${port}`);
  // A step ends when the frames it causes have passed: with `steps` (the golden's frame count after each step) once that
  // many arrived — a readiness condition, so a slow machine waits instead of starting the next step early — then, as
  // when recording, after `quietMs` without a frame. `counts` records this run's counts (written into the golden).
  const counts = [];
  let behind = false;   // after one step missed its count, the rest only wait for quiet (the comparison shows the gap)
  const step = async () => {
    if (steps && !behind) behind = !(await rec.reach(steps[counts.length] ?? 0, 15_000));
    await rec.quiet(quietMs);
    counts.push(rec.events.length);
  };
  const clients = [];
  const client = () => { const c = impl.client(events()); clients.push(c); return c; };
  const url = `${rec.url}/General`;
  try {
    const room = await hub.createRoom("General");
    const host = client();
    host.connect({ url, room: "General", user: "Hosty", token: room.secret, kind: "human", cid: "hostcid1", hostToken: room.hostToken }); await step();   // c0
    const guest = client();
    guest.connect({ url, room: "General", user: "Guesty", token: room.secret, kind: "human", cid: "guestcid" }); await step();                           // c1
    client().connect({ url, room: "General", user: "Mallory", token: "wrong-secret", kind: "human", cid: "badcid01" }); await step();                    // c2 auth
    client().connect({ url: `${rec.url}/Nope`, room: "Nope", user: "Lost", token: room.secret, kind: "human", cid: "lostcid1" }); await step();          // c3 no-room
    client().connect({ url, room: "General", user: "guesty", token: room.secret, kind: "human", cid: "othercid" }); await step();                      // c4 name-taken
    const agent = client();
    agent.connect({ url, room: "General", user: "Botty", token: room.secret, kind: "agent", cid: "agentcid" }); await step();                          // c5
    host.sendText("@Guesty hello there"); await step();                                     // receipt + automatic msg.read
    guest.sendText("hello without a mention"); await step();                                // mention-required
    guest.sendText("@all hi"); await step();                                                // host-only-broadcast
    guest["send"]({ t: "msg", room: "General", from: "Guesty", text: "@Hosty reply", kind: "human", clientRequestId: "req-1", recipients: ["Hosty"] }); await step();
    guest["send"]({ t: "msg", room: "General", from: "Guesty", text: "@Hosty reply", kind: "human", clientRequestId: "req-1", recipients: ["Hosty"] }); await step();   // duplicate
    guest["send"]({ t: "msg", room: "General", from: "Guesty", text: "@Hosty other", kind: "human", clientRequestId: "req-1", recipients: ["Hosty"] }); await step();   // conflict
    guest.sendText("/help"); await step();
    host.sendText("@all announcement", undefined, "none", "announce"); await step();
    agent.sendAgentState("thinking"); await step();
    host.sendMeetingSnapshot({ history: [], trash: [], topic: "plan" }); await step();
    guest.sendMeetingSnapshot({ history: [], trash: [] }); await step();                  // meeting-host-only
    const guestKey = "participant:" + guest.participantId, agentKey = "participant:" + agent.participantId;
    host.sendAdmin("mute", guestKey); await step();
    guest.sendText("@Hosty muted?"); await step();
    host.sendAdmin("unmute", guestKey); await step();
    host.sendAdmin("rename", guestKey, "Guest2"); await step();
    host.sendAdmin("edit", agentKey, "Botty", "reviewer"); await step();
    await guest.sendFile("note.txt", "text/plain", Buffer.from("a shared file")); await step();
    host.sendAdmin("kick", agentKey); await step();
    guest.disconnect(); await step();
    await hub.rotate(room.roomId); await step();
    const late = client();
    late.connect({ url, room: "General", user: "Guest2", token: room.secret, kind: "human", cid: "guestcid" }); await step();                           // c6 old secret
    await hub.close(room.roomId); await step();
    const stored = await hub.stored();
    for (const c of clients) c.disconnect();
    await hub.stop();
    return {
      steps: counts,
      transcript: transcript(rec.events),
      stored: stored.map(r => ({ roomName: r.roomName, canRehost: r.canRehost, activeElsewhere: !!r.activeElsewhere, messageCount: r.messageCount, owner: !!r.ownerInstallationId, host: !!r.hostParticipantId })),
      storage: dumpRoom(path.join(hub.roomsDir, room.roomId, "chatroom.db")),
      roomId: room.roomId,
    };
  } finally {
    for (const c of clients) try { c.disconnect(); } catch { /* already */ }
    await rec.close();
    await hub.stop().catch(() => undefined);
  }
}
