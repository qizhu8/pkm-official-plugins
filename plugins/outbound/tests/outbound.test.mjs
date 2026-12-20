// pkm.outbound: draft-first sending on someone's behalf, approvals bound to the exact message, rate limits, unknown
// outcomes reconciled instead of resent. Kernel interfaces come from the S1 stand-in; the channel is a fake connector.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { definePlugin } from "@pkm/sdk";
import definition from "../dist/index.js";
import { corePlugin, needsPkm } from "../../../test-support/pkm.mjs";
import { createS1Host } from "./support/s1-host.mjs";
import { fakeTeams } from "./support/fake-teams.mjs";

const read = url => JSON.parse(fs.readFileSync(new URL(url, import.meta.url), "utf8"));
const manifest = read("../pkm-plugin.json");
// pkm.policy is a PKM core plugin: from the PKM checkout (PKM_REPO).
const policyPlugin = needsPkm ? null : await corePlugin("policy");

// An agent runtime: presents a delegation token for agent:twin when given one.
const runtime = { manifest: { schema: "pkm.plugin/v3", id: "example.runtime", name: "runtime", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
  requires: { capabilities: { "pkm.outbound": 1 } }, contributes: { commands: [{ id: "do" }] } },
  definition: definePlugin({ commands: { do: ({ method, params, token }, ctx) => ctx.call("pkm.outbound", method, params, token ? { delegation: token } : undefined) } }) };

async function setup(t, { policy = false } = {}) {
  const teams = fakeTeams();
  const host = await createS1Host([{ manifest, definition }, runtime, teams.plugin, ...(policy ? [policyPlugin] : [])]);
  t.after(() => host.dispose());
  const out = (method, params) => host.call("pkm.outbound", method, params);
  const token = async (scopes = ["draft", "send-as-user"]) => (await host.issueToken({ agent: "agent:twin", onBehalfOf: "user:local", holder: "example.runtime", scopes })).token;
  const agent = async (method, params, scopes) => host.invoke("example.runtime", "do", { method, params, token: scopes === null ? undefined : await token(scopes) });
  const message = { provider: "example.teams", channel: "chat-42", to: "ada@contoso.com", content: "On my way." };
  return { host, teams, out, agent, message };
}

test("an agent drafts and sends for the user: the user approves the exact message, it is delivered once", async t => {
  const { host, teams, out, agent, message } = await setup(t);
  const { message: m } = await agent("draft", message);
  assert.deepEqual([m.state, m.actor, m.onBehalfOf, m.plugin], ["draft", "agent:twin", "user:local", "example.runtime"]);
  const asked = await agent("send", { id: m.id });
  assert.equal(asked.message.state, "awaiting-approval");
  assert.equal(teams.state.sends.length, 0, "nothing goes out before approval");
  assert.equal(asked.approval.action, "outbound.send");
  assert.equal(asked.approval.resource, "example.teams/chat-42");
  assert.equal((await agent("send", { id: m.id })).message.state, "awaiting-approval", "asking again waits for the same approval");
  assert.equal(host.approvals().length, 1);

  await host.decide(asked.approval.id, "approve");
  const sent = (await out("get", { id: m.id })).message;
  assert.deepEqual([sent.state, sent.messageId, sent.sentBy], ["sent", "msg-1", "user:local"]);
  assert.equal(teams.state.sends[0].idempotencyKey, `${m.id}:1`);
  assert.deepEqual([teams.state.sends[0].actor, teams.state.sends[0].onBehalfOf], ["agent:twin", "user:local"]);
  assert.ok(host.approvals()[0].consumed, "the approval was a one-time receipt");
  assert.equal((await agent("send", { id: m.id })).message.state, "sent", "sending again is a no-op");
  assert.equal(teams.state.sends.length, 1);
  assert.deepEqual((await out("audit", { message: m.id })).records.map(r => r.action), ["sent", "sending", "awaiting-approval", "drafted"]);
  assert.ok(!host.published.some(e => e.publisher === "pkm.outbound" && JSON.stringify(e.payload).includes("On my way.")), "content is not copied into events");
});

test("delegation scopes: no draft scope, no draft; a draft-only agent cannot send; plugins cannot speak for the user", async t => {
  const { host, agent, out, message } = await setup(t);
  await assert.rejects(agent("draft", message, ["read"]), /needs a delegation with scope draft/);
  const { message: m } = await agent("draft", message, ["draft"]);
  await assert.rejects(agent("send", { id: m.id }, ["draft"]), /needs a delegation with scope send-as-user/);
  const { message: own } = await agent("draft", message, null);
  assert.deepEqual([own.actor, own.onBehalfOf], ["plugin:example.runtime", null], "a plugin without delegation speaks as itself");
  await assert.rejects(agent("send", { id: m.id }, null), /plugin:example.runtime may not send for user:local/);
  await assert.rejects(out("draft", { ...message, provider: "example.nobody" }), /does not provide pkm.channel/);
  await assert.rejects(out("draft", { ...message, to: [] }), /to: one or up to 100/);
  assert.equal(host.approvals().length, 0);
});

test("allow rules skip the approval; policy providers and denials stop it; the user's own send is their approval", { skip: needsPkm }, async t => {
  const { host, teams, agent, out, message } = await setup(t, { policy: true });
  host.setKernelRules([{ action: "outbound.send", resource: "example.teams/*", decision: "allow" }]);
  const { message: m } = await agent("draft", message);
  const first = await agent("send", { id: m.id });
  assert.equal(first.message.state, "sent", `kernel allow rule: no approval (${JSON.stringify(first.message.decision)})`);

  await out("limits.set", { provider: "example.teams", perMinute: 100 });
  await host.call("pkm.policy.rules", "put", { rule: { id: "outside", effect: "require-approval", action: "outbound.send", args: { to: { not: "*@contoso.com" } } } });
  await host.call("pkm.policy.rules", "put", { rule: { id: "no-ceo", effect: "deny", action: "outbound.send", actor: "agent:*", args: { to: "ceo@contoso.com" } } });
  const { message: ext } = await agent("draft", { ...message, to: "eve@other.example" });
  assert.equal((await agent("send", { id: ext.id })).message.state, "awaiting-approval", "the policy provider tightened the allow rule");
  const { message: ceo } = await agent("draft", { ...message, to: "ceo@contoso.com" });
  const denied = (await agent("send", { id: ceo.id })).message;
  assert.equal(denied.state, "denied");
  assert.match(denied.error, /no-ceo/);
  await assert.rejects(agent("send", { id: ceo.id }), /is denied/);

  host.setKernelRules([]);
  const { message: mine } = await out("draft", { ...message, to: "eve@other.example" });
  assert.equal(mine.onBehalfOf, "user:local");
  assert.equal((await out("send", { id: mine.id })).message.state, "sent", "the user pressing send needs no further approval");
  const { message: theirs } = await agent("draft", message);
  const pending = await agent("send", { id: theirs.id });
  await host.decide(pending.approval.id, "deny");
  assert.equal((await out("get", { id: theirs.id })).message.state, "denied");
  assert.equal(teams.state.sends.length, 2);
});

test("unknown outcomes are never resent: reconcile with the channel (or the user resolves) first", async t => {
  const { host, teams, agent, out, message } = await setup(t);
  host.setKernelRules([{ action: "outbound.send", decision: "allow" }]);
  teams.state.mode = "unknown";
  const { message: m } = await agent("draft", message);
  assert.equal((await agent("send", { id: m.id })).message.state, "unknown");
  await assert.rejects(agent("send", { id: m.id }), /reconcile it first/);
  teams.state.mode = "ok";
  const r = await agent("reconcile", { id: m.id });
  assert.deepEqual([r.reconciled, r.message.state, r.message.messageId], [true, "sent", "msg-unknown"]);
  assert.equal(teams.state.sends.length, 1, "reconciled, not resent");

  teams.state.mode = "fail";
  const { message: f } = await agent("draft", message);
  assert.equal((await agent("send", { id: f.id })).message.state, "failed", "a refused send is known not to have gone out");
  teams.state.mode = "ok";
  assert.equal((await agent("send", { id: f.id })).message.state, "sent", "so it may be sent again");

  teams.state.mode = "unknown";
  const { message: u } = await agent("draft", message);
  await agent("send", { id: u.id });
  teams.state.delivered.clear();
  teams.state.statusUnknown = true;
  assert.equal((await agent("reconcile", { id: u.id })).reconciled, false, "the channel does not know either");
  await assert.rejects(host.call("pkm.outbound", "resolve", { id: u.id, outcome: "not-sent" }, "example.runtime"), /only the user/);
  assert.equal((await out("resolve", { id: u.id, outcome: "not-sent" })).message.state, "failed");
});

test("rate limits per provider and channel", async t => {
  const { host, teams, agent, out, message } = await setup(t);
  host.setKernelRules([{ action: "outbound.send", decision: "allow" }]);
  await out("limits.set", { provider: "example.teams", channel: "chat-42", perMinute: 2 });
  await assert.rejects(host.call("pkm.outbound", "limits.set", { perMinute: 1000 }, "example.runtime"), /set by the user/);
  for (let i = 0; i < 2; i++) assert.equal((await agent("send", { id: (await agent("draft", message)).message.id })).message.state, "sent");
  const { message: third } = await agent("draft", message);
  await assert.rejects(agent("send", { id: third.id }), /rate-limited: example.teams\/chat-42 allows 2 sends per minute/);
  assert.equal((await out("get", { id: third.id })).message.state, "draft", "still a draft; send it later");
  assert.equal((await agent("send", { id: (await agent("draft", { ...message, channel: "chat-7" })).message.id })).message.state, "sent", "other channels have their own budget");
  assert.equal(teams.state.sends.length, 3);
  assert.equal((await out("limits.get", { provider: "example.teams", channel: "chat-42" })).limits.perMinute, 2);
});
