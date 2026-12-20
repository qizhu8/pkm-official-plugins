// Agents in Rooms on the SDK test host: the legacy MCP chat tools (chat_join / chat_post / chat_standby …) post through
// pkm.outbound; managed agents answer directed messages through pkm.chat.inbox; Meetings start on a Discuss message,
// record the discussion and write a Meeting Note when adjourned; typed settings and the Room browser page (preview).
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

// Polls a readiness condition; the bound only ends a test that would otherwise hang (a loaded machine can be slow).
const until = async (check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) return value; await new Promise(r => setTimeout(r, 20)); }
};

async function pkm(t, stubs = {}, settings = {}) {
  const secrets = new Map();
  const host = await createTestHost([chatroom, outbound], {
    "pkm.secrets": {
      get: p => ({ value: secrets.get(p.key) ?? null, backend: "file" }),
      set: p => { secrets.set(p.key, p.value); return { value: true, backend: "file" }; },
      delete: p => { secrets.delete(p.key); return { value: true, backend: "file" }; },
    },
    "pkm.settings": { get: p => ({ value: Object.hasOwn(settings, p.key) ? settings[p.key] : p.default }) },
    ...stubs,
  });
  t.after(() => host.dispose());
  return Object.assign(host, {
    chat: (method, params = {}) => host.call("pkm.chatroom", method, params),
    tool: async (name, args = {}) => JSON.parse((await host.callTool("pkm.chatroom", name, args)).content[0].text),
    settings,
  });
}

const messagesOf = async (host, connection) => (await host.chat("messages.list", { connection })).messages;

test("an agent joins with the MCP chat tools; its posts pass pkm.outbound (approval), then it waits for directed messages", async t => {
  const host = await pkm(t);
  const agent = await pkm(t);
  const created = await host.chat("rooms.create", { name: "Design", user: "Ada", port: 0, host: "127.0.0.1" });

  assert.equal((await agent.tool("check_chat_version")).capability, "pkm-chatroom");
  assert.equal((await agent.tool("chat_join", { magic_link: created.magicLink, name: "" })).error_code, "alias-required");
  const joined = await agent.tool("chat_join", { magic_link: created.magicLink, name: "Bot" });
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.active_aliases, ["Bot"]);
  const status = await agent.tool("chat_status", {});
  assert.equal(status.alias, "Bot");
  assert.ok((await agent.tool("chat_members", {})).present.some(m => m.user === "Ada"));

  assert.equal((await agent.tool("chat_post", { text: "no mention", continue_working: true })).error_code, "mention-required");
  // The plugin speaks for the agent: pkm.outbound asks the user to approve this exact message.
  const asked = await agent.tool("chat_post", { text: "@Ada first draft is ready", continue_working: true, require_reply: false });
  assert.equal(asked.error_code, "approval-required", JSON.stringify(asked));
  assert.equal((await messagesOf(host, created.connection)).find(m => m.text === "@Ada first draft is ready"), undefined, "nothing posted before approval");
  await agent.decideApproval(asked.approval_id, "approve");
  const posted = await until(async () => (await messagesOf(host, created.connection)).find(m => m.text === "@Ada first draft is ready"));
  assert.equal(posted.from, "Bot");
  assert.equal(posted.replyPolicy ?? "none", "none", "require_reply=false reaches the Hub");
  // Asking again with the same text reports the same (sent) draft: never posted twice. (The Room shows the message
  // just before pkm.outbound records it as sent; wait for that record.)
  assert.ok(await until(async () => (await agent.call("pkm.outbound", "get", { id: asked.outbound_message_id })).message.state === "sent"));
  const again = await agent.tool("chat_post", { text: "@Ada first draft is ready", continue_working: true });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal((await messagesOf(host, created.connection)).filter(m => m.text === "@Ada first draft is ready").length, 1);

  // A directed message ends the standby with the batch; an undirected one does not.
  const waiting = agent.tool("chat_standby", { timeout: 120 });   // returns on the directed message
  await host.chat("messages.send", { connection: created.connection, text: "@Bot can you add tests?", recipients: ["Bot"] });
  const woke = await waiting;
  assert.equal(woke.event, "message", JSON.stringify(woke));
  assert.ok(woke.messages.some(m => m.text === "@Bot can you add tests?"));
  assert.ok((await agent.tool("chat_history", { limit: 10 })).messages.some(m => m.text === "@Bot can you add tests?"));

  // Host /stop ends the participation.
  const stopped = agent.tool("chat_standby", { timeout: 120 });   // returns when the Room closes
  await host.chat("rooms.close", { roomId: created.roomId });
  const ended = await stopped;
  assert.match(ended.event, /closed|stopped|removed/, JSON.stringify(ended));
  assert.equal((await agent.tool("chat_leave", {})).ok, true);
  assert.deepEqual((await agent.tool("chat_status", {})).active_aliases, []);
});

test("a managed agent answers directed messages through pkm.chat.inbox and replies through pkm.outbound", async t => {
  const delivered = [];
  const host = await pkm(t, {
    "pkm.chat.inbox": { deliver: p => { delivered.push(p); return { accepted: true, deliveryId: `d${delivered.length}`, duplicate: false }; } },
  });
  const created = await host.chat("rooms.create", { name: "Ops", user: "Ada", port: 0, host: "127.0.0.1" });
  const added = await host.chat("agents.add", { connection: created.connection, name: "Helper", role: "reviewer", sessionId: "s1" });
  assert.equal(added.status, "standby");
  await until(async () => (await host.chat("members.list", { connection: created.connection })).members.some(m => m.user === "Helper" && m.present));

  await host.chat("messages.send", { connection: created.connection, text: "@Helper please review the plan", recipients: ["Helper"] });
  const work = await until(() => delivered[0]);
  assert.equal(work.sessionId, "s1");
  assert.match(work.message.workItemId, new RegExp(`^chatroom:${created.roomId}:`));
  assert.match(work.message.text, /please review the plan/);
  // The plugin records the delivery once pkm.chat.inbox answered (after the stub returned): wait for it before the
  // turn completes, as a real turn always ends after its delivery.
  assert.ok(await until(async () => (await host.chat("agents.list")).agents[0].status === "working"));

  await host.emit("chat.turn.completed", { sessionId: "s1", workItemId: work.message.workItemId, attempt: 1, outcome: "succeeded", result: { text: "Looks good." } });
  // The reply is posted for the agent: pkm.outbound asks the user first.
  const approval = await until(() => host.approvals("pending").find(a => JSON.stringify(a).includes("Looks good.")));
  assert.ok(approval, "reply awaits the user's approval");
  await host.decideApproval(approval.id, "approve");
  const reply = await until(async () => (await messagesOf(host, created.connection)).find(m => m.from === "Helper"));
  assert.equal(reply.text, "@Ada Looks good.");

  assert.deepEqual(await host.chat("agents.remove", { id: added.id }), { removed: true });
  assert.deepEqual((await host.chat("agents.list")).agents, []);
});

test("a Discuss message starts a Meeting; adjourning writes the Meeting Note", async t => {
  const host = await pkm(t);
  const guest = await pkm(t);
  const created = await host.chat("rooms.create", { name: "Planning", user: "Ada", port: 0, host: "127.0.0.1" });
  await guest.chat("rooms.join", { magicLink: created.magicLink, user: "Grace" });
  await until(async () => (await host.chat("members.list", { connection: created.connection })).members.some(m => m.user === "Grace" && m.present));
  await host.chat("messages.send", { connection: created.connection, text: "@all How do we ship v5?", recipients: ["all"], mode: "discuss" });
  const meeting = await until(async () => (await host.chat("meetings.get", { roomId: created.roomId })).current);
  assert.equal(meeting.title, "@all How do we ship v5?");
  assert.ok(fs.existsSync(path.join((await host.chat("hub.status")).roomsDir, created.roomId, "meetings", "canonical.json")));
  await host.chat("messages.send", { connection: created.connection, text: "@all Plan: merge, test, release.", recipients: ["all"] });
  await until(async () => (await host.chat("meetings.get", { roomId: created.roomId })).current?.revision > meeting.revision);
  const current = (await host.chat("meetings.get", { roomId: created.roomId })).current;
  await host.chat("meetings.change", { connection: created.connection, action: "adjourn", meetingId: current.id, expectedRevision: current.revision });
  const snapshot = await host.chat("meetings.get", { roomId: created.roomId });
  assert.equal(snapshot.current, null);
  const notes = path.join(host.root, "notes", "Chatroom Meetings");
  const written = await until(() => fs.existsSync(notes) && fs.readdirSync(notes, { recursive: true }).find(f => String(f).endsWith(".md")));
  assert.ok(written, "Meeting Note written through pkm.root");
  assert.match(fs.readFileSync(path.join(notes, String(written)), "utf8"), /ship v5/);
});

test("typed settings: Hub port, display name and the Room browser page (preview, off by default)", async t => {
  const host = await pkm(t, {}, { "pkm.chatroom/displayName": "Ada L.", "pkm.chatroom/hubPort": 0 });
  const created = await host.chat("rooms.create", { name: "Settings", host: "127.0.0.1" });
  const status = await host.chat("hub.status");
  assert.ok(status.port > 0);
  assert.ok((await host.chat("members.list", { connection: created.connection })).members.some(m => m.user === "Ada L." && m.host));
  const page = () => fetch(`http://127.0.0.1:${status.port}/?room=Settings`);
  assert.equal((await page()).status, 404, "the browser page awaits approval");
  host.settings["pkm.chatroom/browserPagePreview"] = true;
  await host.emit("settings.changed", { plugin: "pkm.chatroom", key: "pkm.chatroom/browserPagePreview", value: true });
  const served = await page();
  assert.equal(served.status, 200);
  const html = await served.text();
  assert.match(html, /new WebSocket/);
  assert.match(html, /rel="icon"/);
  assert.equal((await fetch(`http://127.0.0.1:${status.port}/favicon.ico`)).headers.get("content-type"), "image/png");
});
