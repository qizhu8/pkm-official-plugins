// The S1 plugins together: an agent acting for the user asks to send a Teams message → pkm.outbound → kernel decision
// point with the pkm.policy provider → the user's approval → the connector posts through pkm.credentials (OAuth token
// from the UI host) → the token never reaches the agent, the connector or any event.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { test } from "node:test";
import { definePlugin } from "@pkm/sdk";
import { corePlugin, loadPlugin, needsPkm } from "../../../test-support/pkm.mjs";
import { createS1Host } from "./support/s1-host.mjs";
import { fakeTeams } from "./support/fake-teams.mjs";

// pkm.identity, pkm.policy and pkm.credentials are PKM core plugins: from the PKM checkout (PKM_REPO).
const load = name => name === "outbound" ? loadPlugin(new URL("..", import.meta.url).pathname) : corePlugin(name);

// The agent runtime holding agent:twin's delegation: it obtains a token from pkm.identity and presents it.
const runtime = { manifest: { schema: "pkm.plugin/v3", id: "example.runtime", name: "agent runtime", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js",
  requires: { capabilities: { "pkm.identity": 1, "pkm.outbound": 1, "pkm.credentials": 1 } }, contributes: { commands: [{ id: "act" }] } },
  definition: definePlugin({ commands: { act: async ({ grantId, steps }, ctx) => {
    const { token } = await ctx.call("pkm.identity", "tokens.issue", { grantId });
    const out = [];
    for (const [cap, method, params] of steps) out.push(await ctx.call(cap, method, typeof params === "function" ? params(out) : params, { delegation: token }).catch(e => ({ error: e.message })));
    return out;
  } } }) };

test("agent requests send → outbound → policy → approval → credentials fill", { skip: needsPkm }, async t => {
  const graph = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", () => { graph.push({ method: req.method, url: req.url, auth: req.headers.authorization, body }); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: `graph-${graph.length}`, echo: req.headers.authorization })); });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;

  const teams = fakeTeams({ graph: url });
  const host = await createS1Host([await load("identity"), await load("outbound"), await load("policy"), await load("credentials"), runtime, teams.plugin],
    { oauth: () => ({ accessToken: "graph-access-token", refreshToken: "graph-refresh-token", expiresAt: Date.now() + 3_600_000, tokenType: "Bearer" }) });
  t.after(() => host.dispose());

  // The user: profiles, a grant for agent:twin, a policy rule, and a Teams account connected through the UI host.
  await host.call("pkm.identity", "actors.put", { actor: { id: "agent:twin", name: "Twin", principal: "user:local" } });
  const { grant } = await host.call("pkm.identity", "grants.create", { agent: "agent:twin", scopes: ["read", "draft", "send-as-user"], holders: ["example.runtime"], allow: ["pkm.outbound"] });
  await host.call("pkm.policy.rules", "put", { rule: { id: "outside", effect: "require-approval", action: "outbound.send", args: { to: { not: "*@contoso.com" } } } });
  host.setKernelRules([{ action: "outbound.send", resource: "example.teams/*", decision: "allow" }]);   // inside contoso: no approval needed
  const { credential } = await host.call("pkm.credentials", "oauth.connect", { name: "Teams", provider: "microsoft", scopes: ["Chat.ReadWrite"],
    scope: { domains: ["127.0.0.1"], requesters: ["plugin:example.teams"] } });
  await host.invoke("example.teams", "use-credential", { id: credential.id });
  // The connector's first use of the account: the user approves it once.
  const consent = await host.invoke("example.teams", "check");
  assert.equal(consent.state, "approval-required");
  await host.decide(consent.approval.id, "approve");
  assert.equal((await host.invoke("example.teams", "check")).state, "done");

  // The agent drafts two messages and asks to send both.
  const [inside, outside, sendInside, sendOutside, peek] = await host.invoke("example.runtime", "act", { grantId: grant.id, steps: [
    ["pkm.outbound", "draft", { provider: "example.teams", channel: "chat-1", to: "ada@contoso.com", content: "Running 5 min late." }],
    ["pkm.outbound", "draft", { provider: "example.teams", channel: "chat-2", to: "eve@partner.example", content: "Contract attached." }],
    ["pkm.outbound", "send", out => ({ id: out[0].message.id })],
    ["pkm.outbound", "send", out => ({ id: out[1].message.id })],
    ["pkm.credentials", "fill", { credential: credential.id, target: { kind: "http", url } }],
  ] });
  assert.equal(inside.message.actor, "agent:twin");
  assert.equal(sendInside.message.state, "sent", "inside the organisation: allowed by the user's kernel rule");
  assert.equal(sendOutside.message.state, "awaiting-approval", "outside: the policy provider requires the user's approval");
  assert.match(peek.error, /token does not allow pkm.credentials/, "the grant's allow list keeps the agent away from the credential broker");
  assert.equal(graph.length, 2, "connect check + the inside message");

  await host.decide(sendOutside.approval.id, "approve");
  const delivered = (await host.call("pkm.outbound", "get", { id: outside.message.id })).message;
  assert.equal(delivered.state, "sent");
  assert.equal(graph.length, 3);
  assert.deepEqual([graph[2].method, graph[2].url, graph[2].auth], ["POST", "/v1.0/chats/chat-2/messages", "Bearer graph-access-token"]);
  assert.equal(JSON.parse(graph[2].body).body.content, "Contract attached.");

  // Audit across plugins, and the token never left the broker.
  const used = (await host.call("pkm.credentials", "audit", { credential: credential.id })).records.filter(r => r.action === "used");
  assert.deepEqual(used.map(r => [r.requester, r.via, r.status]), [["plugin:example.teams", "fill", 200], ["plugin:example.teams", "fill", 200], ["plugin:example.teams", "fill", 200]]);
  assert.deepEqual((await host.call("pkm.outbound", "audit", { message: outside.message.id })).records.map(r => r.action), ["sent", "sending", "awaiting-approval", "drafted"]);
  assert.ok((await host.call("pkm.policy.rules", "audit", {})).records.some(r => r.action === "decide" && r.decision === "require-approval" && r.rules.includes("outside")));
  assert.ok((await host.call("pkm.identity", "audit", {})).records.some(r => r.action === "token.issue" && r.agent === "agent:twin"));
  const everything = JSON.stringify([host.published, host.logs, ...["pkm.identity", "pkm.outbound", "pkm.policy", "pkm.credentials", "example.runtime", "example.teams"].map(p => host.storeOf(p)), teams.state.sends]);
  assert.ok(!everything.includes("graph-access-token") && !everything.includes("graph-refresh-token"));
});
