// The read APIs and small additions behind the Chatroom and Projects › Overview views, on the SDK test host:
// rooms.overview, agents.models / agents.add with a model (a new pkm.chat Chat), projects.overview (pkm.workflows,
// pkm.board, Rooms created for a Thread), the Discussion Lead of a Discuss message, the managed agent's reply from a
// pkm.chat turn (`summary`) and link targets into the Chatroom view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = async dir => ({
  manifest: JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")),
  definition: (await import(path.join(dir, "dist/index.js"))).default,
});
const chatroom = await load(path.resolve(here, ".."));
const outbound = await load(path.resolve(here, "../../outbound"));
const until = async (check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) return value; await new Promise(r => setTimeout(r, 20)); }
};

async function pkm(t, stubs = {}) {
  const secrets = new Map();
  const host = await createTestHost([chatroom, outbound], {
    "pkm.secrets": {
      get: p => ({ value: secrets.get(p.key) ?? null, backend: "file" }),
      set: p => { secrets.set(p.key, p.value); return { value: true, backend: "file" }; },
      delete: p => { secrets.delete(p.key); return { value: true, backend: "file" }; },
    },
    "pkm.settings": { get: p => ({ value: p.default }) },
    ...stubs,
  });
  t.after(() => host.dispose());
  return Object.assign(host, { chat: (method, params = {}) => host.call("pkm.chatroom", method, params) });
}

test("rooms.overview: Hub, hosted Rooms with their connection and last message, stored Rooms, managed agents", async t => {
  const host = await pkm(t, { "pkm.chat.inbox": { deliver: () => ({ accepted: true, deliveryId: "d", duplicate: false }) } });
  const empty = await host.chat("rooms.overview");
  assert.equal(empty.hub.running, false);
  assert.deepEqual([empty.hosted, empty.connections, empty.agents], [[], [], []]);
  assert.ok(empty.defaults.user && empty.defaults.room === "general");

  const created = await host.chat("rooms.create", { name: "Design", user: "Ada", port: 0, host: "127.0.0.1" });
  await host.chat("messages.send", { connection: created.connection, text: "@all hello", recipients: ["all"] });
  await host.chat("agents.add", { connection: created.connection, name: "Helper", sessionId: "s1" });
  const live = await until(async () => { const o = await host.chat("rooms.overview"); return o.connections[0]?.lastMessage?.text === "@all hello" ? o : null; });
  assert.equal(live.hub.running, true);
  assert.deepEqual(live.hosted.map(r => r.room), ["Design"]);
  const c = live.connections[0];
  assert.deepEqual([c.kind, c.room, c.user, c.status, c.selfMuted, c.lastMessage.from], ["hosted", "Design", "Ada", "connected", false, "Ada"]);
  assert.ok(c.messageCount >= 1 && c.lastId);
  assert.deepEqual(live.agents.map(a => a.name), ["Helper"]);
  assert.ok(!live.connections.some(x => x.kind === "managed"), "agents' own connections are not Rooms of the user");
  assert.deepEqual(live.stored, [], "an active Room is not listed as stored");

  await host.chat("rooms.close", { roomId: created.roomId });
  const closed = await host.chat("rooms.overview");
  assert.deepEqual([closed.hosted, closed.connections, closed.agents], [[], [], []]);
  assert.deepEqual(closed.stored.map(r => [r.roomName, r.canRehost]), [["Design", true]]);
});

test("agents.models and agents.add with a model: the agent is a new PKM Chat; without pkm.chat models are unavailable", async t => {
  const created = [];
  const host = await pkm(t, {
    "pkm.chat": {
      models: () => ({ providers: [{ provider: "example.model", description: { label: "Fake model" }, models: [{ id: "fake-1", label: "Fake" }] },
        { provider: "broken", error: "down", models: [] }] }),
      create: p => { created.push(p); return { chat: { id: `chat-${created.length}` } }; },
    },
    "pkm.chat.inbox": { deliver: () => ({ accepted: true, deliveryId: "d", duplicate: false }) },
  });
  assert.deepEqual(await host.chat("agents.models"), { available: true, providers: [{ provider: "example.model", label: "Fake model", models: [{ id: "fake-1", label: "Fake" }] }] });
  const room = await host.chat("rooms.create", { name: "Ops", user: "Ada", port: 0, host: "127.0.0.1" });
  const agent = await host.chat("agents.add", { connection: room.connection, name: "Scout", role: "reviewer", model: { provider: "example.model", id: "fake-1" } });
  assert.deepEqual(created, [{ title: "Chatroom agent Scout", model: { provider: "example.model", id: "fake-1" } }]);
  assert.equal(agent.sessionId, "chat-1");
  await assert.rejects(host.chat("agents.add", { connection: room.connection, name: " " }), /name is required/);

  const bare = await pkm(t);
  const none = await bare.chat("agents.models");
  assert.equal(none.available, false);
  assert.deepEqual(none.providers, []);
});

test("a managed agent posts the answer pkm.chat reports as `summary`", async t => {
  const delivered = [];
  const host = await pkm(t, { "pkm.chat.inbox": { deliver: p => { delivered.push(p); return { accepted: true, deliveryId: `d${delivered.length}`, duplicate: false }; } } });
  const room = await host.chat("rooms.create", { name: "Ops", user: "Ada", port: 0, host: "127.0.0.1" });
  await host.chat("agents.add", { connection: room.connection, name: "Helper", sessionId: "s1" });
  await until(async () => (await host.chat("members.list", { connection: room.connection })).members.some(m => m.user === "Helper" && m.present));
  await host.chat("messages.send", { connection: room.connection, text: "@Helper status?", recipients: ["Helper"] });
  const work = await until(() => delivered[0]);
  assert.ok(await until(async () => (await host.chat("agents.list")).agents[0].status === "working"));
  await host.emit("chat.turn.completed", { sessionId: "s1", workItemId: work.message.workItemId, attempt: 1, outcome: "succeeded", result: { replyId: "r1", summary: "All green." } });
  const approval = await until(() => host.approvals("pending").find(a => JSON.stringify(a).includes("All green.")));
  assert.ok(approval, "the reply passes pkm.outbound");
  await host.decideApproval(approval.id, "approve");
  const reply = await until(async () => (await host.chat("messages.list", { connection: room.connection })).messages.find(m => m.from === "Helper"));
  assert.equal(reply.text, "@Ada All green.");
});

test("a Discuss message carries its Discussion Lead to the Meeting", async t => {
  const host = await pkm(t);
  const guest = await pkm(t);
  const room = await host.chat("rooms.create", { name: "Plan", user: "Ada", port: 0, host: "127.0.0.1" });
  await guest.chat("rooms.join", { magicLink: room.magicLink, user: "Grace" });
  await until(async () => (await host.chat("members.list", { connection: room.connection })).members.some(m => m.user === "Grace" && m.present));
  await host.chat("messages.send", { connection: room.connection, text: "@all Which release?", recipients: ["all"], mode: "discuss", discussionLead: "Grace" });
  const meeting = await until(async () => (await host.chat("meetings.get", { roomId: room.roomId })).current);
  assert.equal(meeting.lead, "Grace");
});

test("projects.overview: Projects and Threads from pkm.workflows, each Thread's Room, cockpit counts, development items from pkm.board", async t => {
  const snapshot = {
    projects: [
      { projectId: "default", name: "Default", systemKind: "default-project", status: "planned", links: [] },
      { projectId: "p1", name: "PKM v5", status: "active", goal: "Ship", successCriteria: ["green"], links: [{ kind: "chat", id: "c" }], secret: "not exposed" },
      { projectId: "p2", name: "Old", status: "completed", archivedAt: "2026-01-01T00:00:00Z", links: [] },
    ],
    threads: [
      { threadId: "t1", projectId: "p1", name: "General", systemKind: "general-thread", archived: false },
      { threadId: "t2", projectId: "p1", name: "UI review", archived: false },
      { threadId: "t3", projectId: "p1", name: "Linked", archived: false, chatroom: { roomId: "gone", roomName: "Gone", linkedAt: "x" } },
    ],
  };
  const cockpits = [];
  const host = await pkm(t, {
    "pkm.workflows": {
      "projects.snapshot": () => snapshot,
      "projects.cockpit": p => { cockpits.push(p.projectId); return { project: {}, cockpit: { items: [1, 2, 3], now: { running: [1], waiting: [], review: [1, 2], blocked: [] }, reviewInbox: [1], hasActiveRuns: true } }; },
    },
    "pkm.board": { projects: () => ({ projects: [{ projectId: "p1", boards: ["Projects/Dev"], items: [{ id: "a", title: "Root", state: "WIP", developmentKind: "direction" }] }] }) },
  });
  const first = await host.chat("projects.overview");
  assert.equal(first.selected, "default", "the system Default Project first, as legacy");
  assert.deepEqual(first.development, { projectId: "default", boards: [], items: [] });
  const o = await host.chat("projects.overview", { projectId: "p1" });
  assert.deepEqual([o.workflows, o.board, o.selected], [true, true, "p1"]);
  assert.deepEqual(o.projects.find(p => p.projectId === "p1"), { projectId: "p1", name: "PKM v5", status: "active", goal: "Ship", successCriteria: ["green"], links: 1 });
  assert.deepEqual(o.cockpit, { items: 3, now: { running: 1, waiting: 0, review: 2, blocked: 0 }, reviewInbox: 1, hasActiveRuns: true });
  assert.deepEqual(cockpits, ["default", "p1"]);
  assert.deepEqual(o.development.items.map(i => i.title), ["Root"]);
  assert.equal(o.threads.find(th => th.threadId === "t2").room, null);
  assert.equal(o.threads.find(th => th.threadId === "t3").room.state, "missing", "a linked Room that is gone");

  // A Room hosted for a Thread records project and thread (legacy threadOpenChatroom) and is found through them.
  const room = await host.chat("rooms.create", { name: "PKM v5 · UI review", user: "Ada", port: 0, host: "127.0.0.1", projectId: "p1", threadId: "t2" });
  await host.chat("messages.send", { connection: room.connection, text: "@all kickoff", recipients: ["all"] });
  const active = await until(async () => { const x = await host.chat("projects.overview", { projectId: "p1" }); const r = x.threads.find(th => th.threadId === "t2").room; return r?.messageCount ? r : null; });
  assert.deepEqual([active.roomId, active.roomName, active.state], [room.roomId, "PKM v5 · UI review", "active"]);
  await host.chat("rooms.close", { roomId: room.roomId });
  const stored = (await host.chat("projects.overview", { projectId: "p1" })).threads.find(th => th.threadId === "t2").room;
  assert.deepEqual([stored.state, stored.canRehost], ["stored", true]);

  const bare = await pkm(t);
  const unavailable = await bare.chat("projects.overview");
  assert.deepEqual([unavailable.workflows, unavailable.board, unavailable.projects], [false, false, []]);
});

test("links into the Chatroom view: pkm://chatroom and a Room open the view at that Room", async t => {
  const host = await pkm(t);
  const room = await host.chat("rooms.create", { name: "Design", user: "Ada", port: 0, host: "127.0.0.1" });
  const top = await host.links.resolve("pkm://chatroom");
  assert.equal(top.target.view, "pkm.chatroom/chatroom");
  const one = await host.links.resolve(`pkm://chatroom/rooms/${room.roomId}`);
  assert.equal(one.target.view, "pkm.chatroom/chatroom");
  assert.deepEqual(one.target.params, { roomId: room.roomId, connection: room.connection });
  await host.chat("rooms.close", { roomId: room.roomId });
  const stored = await host.links.resolve(`pkm://chatroom/rooms/${room.roomId}`);
  assert.deepEqual([stored.kind, stored.target.params], ["chatroom-stored", { roomId: room.roomId }]);
});
