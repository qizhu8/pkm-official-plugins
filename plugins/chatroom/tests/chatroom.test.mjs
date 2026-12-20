// pkm.chatroom on the SDK test host: a host PKM creates a Room on its Hub (127.0.0.1, ephemeral port), a second PKM
// joins with the Magic Link; messages, presence, events, links, moderation; speaking for someone goes through
// pkm.outbound (the real plugin) and this plugin's pkm.channel; a Room left by legacy PKM is rehosted from its files.
// Reconnecting (a 1 s backoff by design) is in reconnect.e2e.test.mjs (L2), so this file stays fast.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { definePlugin } from "@pkm/sdk";
import { createTestHost } from "@pkm/sdk/testing";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = async dir => ({
  manifest: JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")),
  definition: (await import(path.join(dir, "dist/index.js"))).default,
});
const chatroom = await load(path.resolve(here, ".."));
const outbound = await load(path.resolve(here, "../../outbound"));

// Polls a readiness condition; the bound only ends a test that would otherwise hang (a loaded machine can be slow).
const until = async (check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) return value; await new Promise(r => setTimeout(r, 20)); }
};

/** A plugin that is not pkm.outbound and tries to post (directly, or through pkm.channel). */
const agent = {
  manifest: { schema: "pkm.plugin/v3", id: "example.agent", name: "agent", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
    requires: { capabilities: { "pkm.chatroom": 1, "pkm.channel": 1, "pkm.outbound": 1 } }, contributes: { commands: [{ id: "call" }] } },
  definition: definePlugin({ commands: { call: (p, ctx) => ctx.call(p.capability, p.method, p.params, p.provider ? { provider: p.provider } : undefined) } }),
};

async function pkm(t, { secrets = new Map(), extra = [], stubs = {} } = {}) {
  const host = await createTestHost([chatroom, ...extra], {
    ...stubs,
    "pkm.secrets": {
      get: p => ({ value: secrets.get(p.key) ?? null, backend: "file" }),
      set: p => { secrets.set(p.key, p.value); return { value: true, backend: "file" }; },
      delete: p => { secrets.delete(p.key); return { value: true, backend: "file" }; },
    },
  });
  t.after(() => host.dispose());
  return Object.assign(host, { chat: (method, params = {}) => host.call("pkm.chatroom", method, params), secrets });
}

async function room(t, options = {}) {
  const host = await pkm(t, options.host);
  const guest = await pkm(t, options.guest);
  const created = await host.chat("rooms.create", { name: "Design", user: "Ada", port: 0, host: "127.0.0.1", ...options.create });
  assert.match(created.magicLink, /^pkchat:v1:/);
  const joined = await guest.chat("rooms.join", { magicLink: created.magicLink, user: "Grace" });
  assert.equal(joined.status, "connected");
  return { host, guest, created, joined };
}

test("host a Room, join it with the Magic Link, talk, see presence and events", async t => {
  const { host, guest, created, joined } = await room(t);
  const status = await host.chat("hub.status");
  assert.equal(status.running, true);
  assert.equal(status.rooms[0].room, "Design");
  assert.ok(fs.existsSync(path.join(status.roomsDir, created.roomId, "chatroom.db")), "legacy layout: <rooms>/<roomId>/chatroom.db");
  assert.ok(host.secrets.get(`personalKnowledge.chatroom.${created.roomId}.host`), "Room credentials are pkm.secrets under the legacy keys");

  const sent = await host.chat("messages.send", { connection: created.connection, text: "@Grace welcome", recipients: ["Grace"] });
  assert.match(sent.messageId, /^[0-9a-f]{12}$/);
  const got = await until(async () => (await guest.chat("messages.list", { connection: joined.connection })).messages.find(m => m.text === "@Grace welcome"));
  assert.equal(got.from, "Ada");
  const event = await until(() => guest.published.find(e => e.topic === "pkm.chatroom.message" && e.payload.text === "@Grace welcome"));
  assert.equal(event.durable, true);
  assert.equal(event.payload.mentionsMe, true);
  await assert.rejects(guest.chat("messages.send", { connection: joined.connection, text: "no mention" }), /mention-required/);
  await assert.rejects(guest.chat("messages.send", { connection: joined.connection, text: "@all hi" }), /host-only-broadcast/);

  const members = (await host.chat("members.list", { connection: created.connection })).members;
  assert.deepEqual(members.filter(m => m.present).map(m => [m.user, !!m.host]).sort(), [["Ada", true], ["Grace", false]]);
  const link = await guest.links.resolve(`pkm://chatroom/rooms/${created.roomId}`);
  assert.equal(link.exists, true);
  assert.equal(link.title, "Design");
  assert.match(link.summary, /joined · connected · 2 present/);

  // Moderation: the host mutes, the guest cannot post; leaving and closing.
  const grace = members.find(m => m.user === "Grace");
  await host.chat("admin", { connection: created.connection, action: "mute", target: `participant:${grace.participantId}` });
  await until(async () => (await host.chat("members.list", { connection: created.connection })).members.find(m => m.user === "Grace")?.muted);
  await assert.rejects(guest.chat("messages.send", { connection: joined.connection, text: "@Ada hello?", recipients: ["Ada"] }), /muted/);
  await guest.chat("rooms.leave", { connection: joined.connection });
  assert.equal((await guest.chat("rooms.list")).connections.length, 0);
  assert.equal([...guest.secrets.keys()].some(k => k.startsWith("chatroom.joined.")), false);
  await host.chat("rooms.close", { roomId: created.roomId });
  const stored = (await host.chat("rooms.stored")).rooms;
  assert.deepEqual(stored.map(r => [r.roomName, r.canRehost, r.messageCount]), [["Design", true, 1]]);
});

test("speaking for someone goes through pkm.outbound and this plugin's pkm.channel", async t => {
  const { host, guest, created, joined } = await room(t, { guest: { extra: [outbound, agent] } });
  // Only pkm.outbound may use pkm.channel; other plugins cannot post directly either.
  await assert.rejects(guest.invoke("example.agent", "call", { capability: "pkm.channel", method: "send", provider: "pkm.chatroom",
    params: { channel: joined.connection, to: ["Ada"], content: "sneaky", idempotencyKey: "k1" } }), /called by pkm.outbound only/);
  await assert.rejects(guest.invoke("example.agent", "call", { capability: "pkm.chatroom", method: "messages.send", params: { connection: joined.connection, text: "@Ada sneaky" } }),
    /for the user only/);

  // The agent drafts and asks to send: the user must approve this exact message.
  const draft = await guest.invoke("example.agent", "call", { capability: "pkm.outbound", method: "draft",
    params: { provider: "pkm.chatroom", channel: joined.connection, to: ["Ada"], content: "@Ada the agent's summary" } });
  const asked = await guest.invoke("example.agent", "call", { capability: "pkm.outbound", method: "send", params: { id: draft.message.id } });
  assert.equal(asked.message.state, "awaiting-approval");
  const hostSees = () => host.chat("messages.list", { connection: created.connection }).then(r => r.messages.find(m => m.text === "@Ada the agent's summary"));
  assert.equal(await hostSees(), undefined, "nothing is posted before the approval");
  await guest.decideApproval(asked.approval.id, "approve");
  const sent = await until(async () => { const m = (await guest.call("pkm.outbound", "get", { id: draft.message.id })).message; return m.state === "sent" && m; });
  assert.ok(sent, "delivered once approved");
  const posted = await until(hostSees);
  assert.equal(posted.from, "Grace");
  assert.equal(sent.messageId, posted.id);
  assert.deepEqual(posted.recipients, ["ada"]);

  // A repeated delivery with the same idempotency key does not post twice; status reconciles from the Room.
  const again = await guest.call("pkm.channel", "send", { channel: joined.connection, to: ["Ada"], content: "@Ada the agent's summary",
    idempotencyKey: sent.idempotencyKey }, "pkm.outbound", { provider: "pkm.chatroom" });
  assert.equal(again.messageId, posted.id);
  const status = await guest.call("pkm.channel", "status", { channel: joined.connection, idempotencyKey: sent.idempotencyKey }, "pkm.outbound", { provider: "pkm.chatroom" });
  assert.deepEqual(status, { state: "sent", messageId: posted.id });
  assert.deepEqual(await guest.call("pkm.channel", "status", { channel: joined.connection, idempotencyKey: "never" }, "pkm.outbound", { provider: "pkm.chatroom" }), { state: "not-sent" });
  assert.equal((await host.chat("messages.list", { connection: created.connection })).messages.filter(m => m.text === "@Ada the agent's summary").length, 1);

  // The user pressing send is their own approval.
  const own = await guest.call("pkm.outbound", "draft", { provider: "pkm.chatroom", channel: joined.connection, to: "Ada", content: "@Ada from me" });
  assert.equal((await guest.call("pkm.outbound", "send", { id: own.message.id })).message.state, "sent");
});

test("a Room stored by legacy PKM is listed and rehosted with its history and roster", async t => {
  const fixture = JSON.parse(fs.readFileSync(path.join(here, "fixtures/legacy-room/secrets.json"), "utf8"));
  const host = await pkm(t, { secrets: new Map(Object.entries(fixture.secrets)) });
  const rooms = (await host.chat("hub.status")).roomsDir;
  fs.cpSync(path.join(here, "fixtures/legacy-room/rooms"), rooms, { recursive: true });
  // A legacy Hub that crashed before its flush left the last message in chatroom.journal only: it is replayed.
  fs.appendFileSync(path.join(rooms, fixture.roomId, "chatroom.journal"), JSON.stringify({ op: "append", message: { id: "0123456789ab", participantId: null,
    aliasAtSend: "Hosty", senderKind: "human", messageType: "chat", content: "@all from the journal", metadata: { recipients: ["all"] }, createdAt: Date.now() } }) + "\n");
  const stored = (await host.chat("rooms.stored")).rooms;
  assert.deepEqual(stored.map(r => [r.roomId, r.roomName, r.messageCount, r.canRehost]), [[fixture.roomId, "General", 5, true]]);
  assert.equal(fs.readFileSync(path.join(rooms, fixture.roomId, "chatroom.journal"), "utf8"), "", "replayed once, then truncated");
  const rehosted = await host.chat("rooms.rehost", { roomId: fixture.roomId, user: "Hosty", port: 0, host: "127.0.0.1" });
  const history = (await host.chat("messages.list", { connection: rehosted.connection })).messages;
  assert.deepEqual(history.filter(m => !m.system && m.from !== "roombot").map(m => m.text),
    ["@Guesty hello there", "@Hosty reply", "@all announcement", "📎 shared a file: note.txt (13 B)", "@all from the journal"]);
  const members = (await host.chat("members.list", { connection: rehosted.connection })).members;
  const hosty = members.find(m => m.user === "Hosty");
  assert.equal(hosty.host, true, "the legacy host participant is the host again");
  assert.equal(hosty.present, true);
  assert.ok(members.some(m => m.user === "Guest2" && m.present === false), "earlier participants stay in the roster");
});

test("in the sandbox, joining a Hub outside the manifest's allowlist needs the user's grant", async t => {
  const host = await pkm(t);
  const guest = await pkm(t);
  const created = await host.chat("rooms.create", { name: "Ops", user: "Ada", port: 0, host: "127.0.0.1" });
  const previous = process.env.PKM_SANDBOX;
  process.env.PKM_SANDBOX = "bwrap";
  t.after(() => { if (previous === undefined) delete process.env.PKM_SANDBOX; else process.env.PKM_SANDBOX = previous; });
  const refused = await guest.chat("rooms.join", { magicLink: created.magicLink, user: "Grace" }).catch(error => error);
  assert.equal(refused.reason, "approval-required");
  const [approval] = guest.approvals("pending");
  assert.equal(approval.action, "permissions.network");
  assert.equal((await guest.chat("rooms.list")).connections.length, 0, "nothing was attempted");
  await guest.decideApproval(approval.id, "approve");
  assert.equal((await guest.chat("rooms.join", { magicLink: created.magicLink, user: "Grace" })).status, "connected");
});

test("legacy recent Rooms (pk.chat.recents) are imported once, without secrets; only the user's host imports them", async t => {
  const host = await pkm(t, { extra: [agent] });
  const recent = (id, lastJoined, extra = {}) => ({ id, url: "ws://10.0.0.5:7345", room: "Team", user: "Ada", host: false, port: 7345, lastJoined, ...extra });
  const result = await host.chat("recents.import", { recents: [recent("room:r1", 2, { roomId: "r1" }), recent("legacy:10.0.0.5||lab", 5, { room: "Lab" })] });
  assert.deepEqual(result, { imported: ["room:r1", "legacy:10.0.0.5||lab"], kept: [] });
  const { recents } = await host.chat("recents.list");
  assert.deepEqual(recents.map(r => [r.id, r.lastJoined, r.roomId ?? null]), [["legacy:10.0.0.5||lab", 5, null], ["room:r1", 2, "r1"]]);
  assert.ok(recents.every(r => !("secret" in r)));
  assert.deepEqual(await host.chat("recents.import", { recents: [recent("room:r1", 9, { roomId: "r1", user: "Changed" })] }), { imported: [], kept: ["room:r1"] }, "never replaces");
  await assert.rejects(host.chat("recents.import", { recents: [recent("x", 1, { url: "file:///etc/passwd" })] }), /Invalid legacy recent Room/);
  await assert.rejects(host.invoke("example.agent", "call", { capability: "pkm.chatroom", method: "recents.import", params: { recents: [] } }), /user only/);
});

test("every Room's database is registered with pkm.data (read-only Root file) and unregistered when the Room is deleted", async t => {
  const registered = new Map();
  const data = {
    catalog: () => ({ entries: [...registered.keys()].map(name => ({ id: `pkm.chatroom/${name}`, name })), shared: [] }),
    register: p => { registered.set(p.name, p); return { id: `pkm.chatroom/${p.name}` }; },
    unregister: p => ({ removed: registered.delete(p.name) }),
  };
  const host = await pkm(t, { stubs: { "pkm.data": data } });
  const created = await host.chat("rooms.create", { name: "Ledger", user: "Ada", port: 0, host: "127.0.0.1" });
  const name = `room-${created.roomId}`;
  const entry = await until(() => registered.get(name));
  assert.ok(entry, [...registered.keys()].join());
  assert.equal(entry.path, path.join((await host.chat("hub.status")).roomsDir, created.roomId, "chatroom.db"));
  assert.match(entry.purpose, /^Chatroom /);
  await host.chat("rooms.close", { roomId: created.roomId });
  await host.chat("rooms.delete", { roomId: created.roomId });
  assert.ok(await until(() => !registered.has(name)), "unregistered after the Room was deleted");
});
