// The service with a fake Bark server and a fake plugin context: delivery, dedupe by request_id, rate limits,
// redaction, critical gating, quiet hours, recipients and who may notify them, the keys' one-time consent, rules
// (severity, quiet hours, once per event), the invite flow (a phone registers with the Bark server under the key in the code), and My
// devices between two Mine machines (bind on one, push from the other, one push per shared event, unbind everywhere).
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fakeBark, fakeContext, fakeCredentials, scanWithBark } from "./support/fake.mjs";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(path.join(dir, "dist/index.js")).href);
const { internals } = mod;
const definition = mod.default;
const { Phone } = internals;
const KEY = "AbCdEf1234567890xyzQ", KEY2 = "ZyXwVu0987654321abcD";
const agent = { kind: "agent", id: "mcp:external", label: "mcp:external/copilot" };
const user = { kind: "user", id: "user:local", label: "you" };

async function world(t, { approve = true, authorize, portal, hostId = null, alias = "linux", newSources = "allow" } = {}) {
  const bark = await fakeBark({ fail: { [KEY2]: { status: 400, message: "failed to get [{key}] device token from database" } } });
  const creds = fakeCredentials({ approve });
  const secrets = new Map();
  const authCalls = [];
  const approvals = new Map();
  const ctx = fakeContext({
    "pkm.credentials": creds.methods,
    "pkm.secrets": { get: p => ({ value: secrets.get(p.key) ?? null }), set: p => { secrets.set(p.key, p.value); return {}; } },
    "pkm.settings": { get: () => ({ value: "auto" }) },
    "pkm.authorize": { check: p => { authCalls.push(p); return authorize ? authorize(p) : { decision: "allow", reasons: ["allowed by the user's setting"] }; } },
    "pkm.permissions": { request: () => ({ granted: true }) },
    "pkm.approvals": {
      get: p => approvals.get(p.id) ?? { id: p.id, state: "pending", title: "Install PKM 5.1.23" },
      request: p => { const a = { id: `ap-${approvals.size + 1}`, state: "pending", owner: "pkm.phone-notify", ...p }; approvals.set(a.id, a); return a; },
      cancel: p => { const a = approvals.get(p.id); if (a) a.state = "cancelled"; return a; },
    },
    ...(portal ? { "pkm.portal": portal } : { "pkm.portal": { "nodes.list": () => ({ self: { hostId, alias }, nodes: [] }), "trust.list": () => ({ peerTrust: {} }) } }),
  });
  let now = Date.UTC(2026, 11, 24, 12, 0);
  const phone = new Phone(ctx, (...a) => fetch(...a), () => now);
  internals.usePhone(ctx, phone);
  await phone.model.setConfig({ server: bark.url, timeZone: "UTC", newSources });
  t.after(async () => { phone.stopPairing(); await ctx.cleanup(); await bark.close(); });
  return { bark, creds, ctx, phone, authCalls, secrets, approvals, advance: ms => { now += ms; }, now: () => now };
}

test("a pasted device gets pushes; the key stays in the credential broker, never in the store or Activity", async t => {
  const w = await world(t);
  const d = await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}/hello`);
  assert.equal(d.server, w.bark.url);
  const r = await w.phone.send({ title: "Build finished", body: "All tests pass.", source: "phone_notify" }, agent);
  assert.equal(r.state, "delivered", JSON.stringify(r));
  assert.deepEqual(r.devices.map(x => [x.name, x.state]), [["iPhone", "delivered"]]);
  const p = w.bark.pushes.at(-1);
  assert.deepEqual([p.device_key, p.title, p.body, p.level, p.group], [KEY, "[linux] Build finished", "All tests pass.", "active", "mcp:external/copilot"], "grouped by its source");
  assert.ok(!JSON.stringify([...w.ctx.data]).includes(KEY), "no key in the plugin's store");
  assert.ok([...w.creds.creds.values()][0].secret.token.includes(KEY), "the key is in the credential");
  assert.deepEqual([...w.creds.creds.values()][0].scope, { domains: ["127.0.0.1"], requesters: ["plugin:pkm.phone-notify via pkm.phone-notify"] });
  const h = await w.phone.model.history();
  assert.deepEqual([h[0].state, h[0].source, h[0].caller, h[0].title], ["delivered", "phone_notify", "mcp:external/copilot", "Build finished"]);
});

test("dedupe by request_id per caller; rate limit per caller; Bark's error with the key is redacted", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const first = await w.phone.send({ title: "Once", body: "", requestId: "job-1", source: "phone_notify" }, agent);
  const again = await w.phone.send({ title: "Once", body: "", requestId: "job-1", source: "phone_notify" }, agent);
  assert.equal(first.state, "delivered");
  assert.equal(again.duplicate, true);
  assert.equal(w.bark.pushes.length, 1, "sent once");
  const other = await w.phone.send({ title: "Once", body: "", requestId: "job-1", source: "phone_notify" }, { kind: "program", id: "program:ci", label: "program:ci" });
  assert.equal(other.duplicate, undefined, "request ids are per caller");
  const results = [];
  for (let i = 0; i < 6; i++) results.push(await w.phone.send({ title: `n${i}`, body: "", source: "phone_notify" }, agent));
  assert.deepEqual(results.map(r => r.state), ["delivered", "delivered", "delivered", "delivered", "refused", "refused"], "burst 5 per caller (one used above)");
  assert.equal(results[4].reason, "rate-limited");
  assert.ok(results[4].retryAfterMs > 0);
  w.advance(60_000);
  assert.equal((await w.phone.send({ title: "later", body: "", source: "phone_notify" }, agent)).state, "delivered");

  await w.phone.addByInput("mine", "Old iPad", `${w.bark.url}/${KEY2}`);
  const bad = await w.phone.send({ title: "x", body: "", device: "Old iPad", source: "bark_push", ownOnly: true }, user);
  assert.equal(bad.state, "failed");
  assert.match(bad.devices[0].message, /\[\[redacted\]\]/);
  assert.ok(!JSON.stringify(bad).includes(KEY2));
  assert.ok(!JSON.stringify(await w.phone.model.history(50)).includes(KEY2), "Activity never holds a key");
});

test("critical: the user may; agents ask (approval), never or allow per setting; quiet hours make others silent", async t => {
  let decision = "approval-required";
  const w = await world(t, { authorize: p => p.action === "phone.notify.critical" && !p.userGrant ? (p.approval === "ap-1" && decision === "approved" ? { decision: "allow", reasons: ["approved by receipt"] } : { decision: "approval-required", reasons: [], approval: { id: "ap-1", state: "pending" } }) : { decision: "allow", reasons: [] } });
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  assert.equal((await w.phone.send({ title: "Fire", body: "", level: "critical", source: "bark_push", ownOnly: true }, user)).state, "delivered");
  const asked = await w.phone.send({ title: "Server down", body: "prod", level: "critical", requestId: "c1", source: "phone_notify" }, agent);
  assert.deepEqual([asked.state, asked.reason, asked.approval], ["refused", "approval-required", "ap-1"]);
  const req = w.authCalls.find(c => c.request);
  assert.equal(req.action, "phone.notify.critical");
  assert.match(req.request.title, /critical alert/);
  decision = "approved";
  const approved = await w.phone.send({ title: "Server down", body: "prod", level: "critical", requestId: "c1", approval: "ap-1", source: "phone_notify" }, agent);
  assert.equal(approved.state, "delivered", "the same request id after the approval");
  await w.phone.model.setConfig({ criticalFromCallers: "never" });
  assert.equal((await w.phone.send({ title: "x", body: "", level: "critical", source: "phone_notify" }, agent)).reason, "critical-not-allowed");
  await w.phone.model.setConfig({ criticalFromCallers: "allow" });
  assert.equal((await w.phone.send({ title: "x", body: "", level: "critical", source: "phone_notify" }, agent)).state, "delivered");
  assert.ok(w.authCalls.at(-1).userGrant, "allowed by the user's setting (audited by the kernel)");
  assert.equal((await w.phone.send({ title: "x", body: "", level: "loud", source: "phone_notify" }, user)).reason, "invalid");

  const [d] = await w.phone.model.targets("mine");
  await w.phone.updateTarget(d.id, { quiet: { from: "11:00", to: "13:00" } });
  const quiet = await w.phone.send({ title: "q", body: "", level: "timeSensitive", source: "phone_notify" }, user);
  assert.equal(quiet.devices[0].level, "passive");
  assert.equal(w.bark.pushes.at(-1).level, "passive");
  await w.phone.send({ title: "q2", body: "", level: "critical", source: "phone_notify" }, user);
  assert.equal(w.bark.pushes.at(-1).level, "critical", "critical rings in quiet hours");
});

test("sources: a new caller waits for the user, then is allowed, muted, limited or revoked; people only through a source", async t => {
  const w = await world(t, { newSources: "ask" });
  const d = await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  await w.phone.addByInput("mine", "iPad", `${w.bark.url}/iPad0123456789abcdEF`);
  const server = { kind: "program", id: "program:myserver", label: "program:myserver" };
  const first = await w.phone.send({ title: "Disk 91% full", body: "", requestId: "disk-1", source: "phone_notify" }, server);
  assert.deepEqual([first.state, first.reason, first.approval], ["refused", "source-pending", "ap-1"], JSON.stringify(first));
  assert.equal(w.bark.pushes.length, 0, "nothing sent before the user allows it");
  assert.match(w.approvals.get("ap-1").title, /The program “program:myserver” wants to send notifications to your phone/);
  assert.equal((await w.phone.model.source("program:myserver")).state, "pending");
  assert.equal((await w.phone.send({ title: "again", body: "", source: "phone_notify" }, server)).approval, "ap-1", "asked once");
  // The user approves in Activity › Approvals; the next call (same request id) goes through.
  w.approvals.get("ap-1").state = "approved";
  const allowed = await w.phone.send({ title: "Disk 91% full", body: "", requestId: "disk-1", group: "ops", source: "phone_notify" }, server);
  assert.equal(allowed.state, "delivered", JSON.stringify(allowed));
  assert.equal(w.bark.pushes.at(-1).group, "ops", "the caller's group unless the source sets one");
  assert.equal((await w.phone.model.source("program:myserver")).state, "allowed");
  // Configure it: one device, its own group, highest level; mute; revoke.
  await w.phone.model.putSource({ ...(await w.phone.model.source("program:myserver")), devices: [d.id], group: "My server", maxLevel: "timeSensitive" });
  const one = await w.phone.send({ title: "x", body: "", source: "phone_notify" }, server);
  assert.deepEqual(one.devices.map(x => x.name), ["iPhone"]);
  assert.equal(w.bark.pushes.at(-1).group, "My server");
  assert.equal((await w.phone.send({ title: "x", body: "", level: "critical", source: "phone_notify" }, server)).reason, "level-not-allowed");
  await w.phone.model.putSource({ ...(await w.phone.model.source("program:myserver")), enabled: false });
  assert.equal((await w.phone.send({ title: "x", body: "", source: "phone_notify" }, server)).reason, "source-muted");
  await w.phone.model.putSource({ ...(await w.phone.model.source("program:myserver")), enabled: true, quiet: { from: "11:00", to: "13:00" } });
  assert.equal((await w.phone.send({ title: "x", body: "", source: "phone_notify" }, server)).reason, "quiet-hours");
  const stats = (await w.phone.model.stats())["program:myserver"];
  assert.ok(stats.count >= 6 && stats.lastState === "refused", JSON.stringify(stats));
  await w.phone.model.dropSource("program:myserver");
  assert.equal((await w.phone.send({ title: "x", body: "", source: "phone_notify" }, server)).reason, "source-pending", "revoked: asks again");
  await w.phone.decideSource("program:myserver", "blocked");
  assert.equal((await w.phone.send({ title: "x", body: "", source: "phone_notify" }, server)).reason, "source-blocked");

  // People: only through a source that lists them; their highest level; a stranger's machine only what is exposed to it.
  const ada = await w.phone.addByInput("person", "Ada", `${w.bark.url}/Ada0123456789abcdEFGH`, { maxLevel: "timeSensitive" });
  await w.phone.decideSource((await w.phone.sourceFor(agent, await w.phone.model.config())).id, "allowed");
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", source: "phone_notify" }, agent)).reason, "unknown-recipient");
  await w.phone.model.putSource({ ...(await w.phone.model.source("mcp:external")), people: [ada.id] });
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "ada", source: "phone_notify" }, agent)).state, "delivered");
  assert.equal(w.bark.pushes.at(-1).device_key, "Ada0123456789abcdEFGH");
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", level: "critical", source: "phone_notify" }, agent)).reason, "level-not-allowed");
  const stranger = { kind: "peer", id: "peer:33333333-3333-4333-8333-333333333333", label: "windows", peer: { hostId: "33333333-3333-4333-8333-333333333333", alias: "windows", mine: false } };
  assert.equal((await w.phone.send({ title: "hi", body: "", source: "phone_notify" }, stranger)).reason, "source-pending", "someone else's machine waits for the user");
  const mine = { kind: "peer", id: "peer:44444444-4444-4444-8444-444444444444", label: "desktop", peer: { hostId: "44444444-4444-4444-8444-444444444444", alias: "desktop", mine: true } };
  assert.equal((await w.phone.send({ title: "hi", body: "", source: "phone_notify" }, mine)).state, "delivered", "your own (Mine) machine is allowed at once");
  assert.deepEqual((await w.phone.model.sources()).map(x => [x.id, x.state]).sort(), [["mcp:external", "allowed"], ["peer:33333333-3333-4333-8333-333333333333", "pending"],
    ["peer:44444444-4444-4444-8444-444444444444", "allowed"], ["program:myserver", "blocked"]]);
});

test("the keys need the user's consent once; until then nothing is sent", async t => {
  const w = await world(t, { approve: false });
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  w.phone.vault.reset();
  const locked = await w.phone.send({ title: "x", body: "", source: "phone_notify" }, user);
  assert.deepEqual([locked.state, locked.reason], ["refused", "keys-locked"]);
  assert.match(locked.message, /approval ap-keys/);
  assert.deepEqual(await w.phone.vault.state(), { state: "locked", approval: "ap-keys" });
  w.creds.consent();
  assert.equal((await w.phone.send({ title: "x", body: "", source: "phone_notify" }, user)).state, "delivered");
});

test("rules: severity, quiet hours (held), once per event, the machine name, a link that opens PKM", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const failed = internals.rules.syncAlert("sync.failed", { targetId: "notes", detail: "push rejected", errorCode: "PUSH_REJECTED" });
  const r = await w.phone.alert(failed);
  assert.equal(r.state, "delivered");
  const p = w.bark.pushes.at(-1);
  assert.equal(p.title, "[linux] GitHub Sync failed: notes");
  assert.equal(p.group, "PKM GitHub Sync");
  assert.equal(p.url, `vscode://uone.personal-knowledge/open?url=${encodeURIComponent("pkm://phone/open/pkm.github-sync%2Fsync")}`);
  assert.equal(p.id, "sync-notes");
  assert.equal(await w.phone.alert(failed), null, "the same event once");
  assert.equal(await w.phone.alert(internals.rules.actionAlert({ runId: "r1", actionId: "nightly", state: "succeeded" })), null, "info is below the default (warn)");
  await w.phone.model.setRule("jobs", { ...(await w.phone.model.rules()).jobs, minSeverity: "info" });
  assert.equal((await w.phone.alert(internals.rules.actionAlert({ runId: "r2", actionId: "nightly", state: "succeeded" }))).state, "delivered");
  await w.phone.model.setRule("sync", { ...(await w.phone.model.rules()).sync, quiet: { from: "11:00", to: "13:00" } });
  assert.equal(await w.phone.alert(internals.rules.syncAlert("sync.conflict", { targetId: "notes", conflictId: "c9", choiceRequired: 2 })), null);
  assert.equal((await w.phone.model.history(1))[0].state, "held");
  assert.equal(await w.phone.alert(internals.rules.approvalAlert({ id: "a1", state: "pending", title: "x" })), null, "approvals are an optional source, off by default");
  await w.phone.model.setRule("plugins", { ...(await w.phone.model.rules()).plugins, level: "critical" });
  await w.phone.model.setConfig({ criticalFromPkm: false, language: "zh" });
  await w.phone.alert(internals.rules.pluginAlert("$kernel.plugin.crashed", { plugin: "pkm.chat", pid: 7, reason: "exit 1" }, "pkm.phone-notify"));
  assert.equal(w.bark.pushes.at(-1).level, "timeSensitive", "PKM's critical alerts off: time-sensitive instead");
  assert.match(w.bark.pushes.at(-1).title, /PKM 插件意外停止/);
});

test("PKM Chat results only for Chats you ask for (once or always); agent job status from Agent Bridge events", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const done = { sessionId: "chat-7", workItemId: "w1", attempt: 1, outcome: "succeeded" };
  await definition.events["chat.turn.completed"]({ kind: "event", payload: done }, w.ctx);
  assert.equal(w.bark.pushes.length, 0, "off for every Chat by default");
  const watched = JSON.parse((await definition.tools.phone_watch({ chat_id: "chat-7", title: "Survey of RAG papers" }, w.ctx, { caller: null, actor: "mcp:external" })).content[0].text);
  assert.deepEqual([watched.watching, watched.once], [true, true]);
  await definition.events["chat.turn.completed"]({ kind: "event", payload: { ...done, workItemId: "w2" } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).title, /PKM Chat task finished · Survey of RAG papers/);
  assert.equal(await w.phone.model.watch("chat-7"), null, "once: off after the result");
  await definition.events["chat.turn.completed"]({ kind: "event", payload: { ...done, workItemId: "w3" } }, w.ctx);
  assert.equal(w.bark.pushes.length, 1);
  assert.deepEqual((await w.phone.model.recentChats()).map(c => c.chat), ["chat-7"], "the Sources page lists recent Chats");
  await w.phone.model.setRule("chat", { ...(await w.phone.model.rules()).chat, scope: "all" });
  await w.phone.model.setRule("needs", { ...(await w.phone.model.rules()).needs, enabled: false });
  await definition.events["chat.turn.completed"]({ kind: "event", payload: { ...done, sessionId: "chat-8", outcome: "blocked", blocker: { reason: "needs your login" } } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).body, /needs your login/);

  const job = status => ({ kind: "job-status", requestId: `aml-${status}`, state: "queued", session: { uri: "s", title: "Train model" }, sender: { kind: "local", actor: "program:aml" },
    correlation: { system: "AML", job_id: "j-42" }, status });
  await definition.events["agent.session.message"]({ kind: "event", payload: job("job j-42 running (step 3/10)") }, w.ctx);
  const before = w.bark.pushes.length;
  assert.equal(before, 2, "progress is below the default (warn)");
  await definition.events["agent.session.message"]({ kind: "event", payload: job("job j-42 failed: out of memory") }, w.ctx);
  const p = w.bark.pushes.at(-1);
  assert.equal(p.title, "[linux] Job AML j-42: job j-42 failed: out of memory");
  assert.match(p.body, /program:aml reported it to the agent session “Train model”/);
  assert.equal(p.id, "job-AML-j-42");
  await definition.events["agent.session.message"]({ kind: "event", payload: { ...job("x failed"), kind: "message" } }, w.ctx);
  assert.equal(w.bark.pushes.length, before + 1, "plain messages are not job status");
  const stats = await w.phone.model.stats();
  assert.equal(stats["rule:agentjobs"].lastState, "delivered");
});

test("events reach the rules through the plugin's subscriptions (approvals after a delay)", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const conflict = { kind: "event", topic: "sync.conflict", payload: { targetId: "papers", conflictId: "k0", choiceRequired: 1 } };
  await definition.events["sync.conflict"](conflict, w.ctx);
  assert.equal(w.bark.pushes.length, 0, "part of PKM needs you");
  await w.phone.model.setRule("needs", { ...(await w.phone.model.rules()).needs, enabled: false });
  await definition.events["sync.conflict"]({ kind: "event", topic: "sync.conflict", payload: { targetId: "papers", conflictId: "k1", choiceRequired: 1 } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).title, /conflict in papers/);
  await w.phone.model.setRule("approvals", { ...(await w.phone.model.rules()).approvals, enabled: true, delayMinutes: 0 });
  await definition.events["pkm.approval.changed"]({ kind: "event", payload: { id: "ap9", state: "pending", title: "Run git push", owner: "pkm.chat" } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).title, /Waiting for your approval: Run git push/);
  assert.equal(w.bark.pushes.at(-1).level, "timeSensitive");
});

test("pairing: one scan registers the phone with the Bark server under PKM's key; PKM sees it and sends a first push", async t => {
  const w = await world(t);
  const inv = await w.phone.createInvite("person", "Bob", { maxLevel: "active" });
  assert.match(inv.qr, /^<svg/);
  assert.ok(decodeURIComponent(inv.link).startsWith(`bark://addServer?address=${w.bark.url}?device_key=`), "the phone only talks to the Bark server");
  const { app } = await w.phone.snapshot();
  assert.equal(app.url, "https://apps.apple.com/app/bark-custom-notifications/id1403753865", "the App Store has several apps called Bark");
  await w.phone.checkPairing();
  assert.equal((await w.phone.model.targets("person")).length, 0, "nobody scanned yet");
  const reg = await scanWithBark(inv.link);
  await w.phone.checkPairing();
  await w.phone.checkPairing();
  assert.deepEqual((await w.phone.model.targets("person")).map(p => [p.name, p.maxLevel]), [["Bob", "active"]]);
  assert.deepEqual(w.bark.pushes.map(p => [p.device_key, /PKM is connected/.test(p.title)]), [[reg.data.key, true]]);
  assert.ok(!JSON.stringify([...w.ctx.data]).includes(reg.data.key), "no key in the plugin's store");

  // Expired and cancelled codes add nothing.
  const late = await w.phone.createInvite("mine", "iPad"), off = await w.phone.createInvite("mine", "iPad 2");
  await w.phone.cancelInvite(off.id);
  await scanWithBark(late.link); await scanWithBark(off.link);
  w.advance(31 * 60_000);
  await w.phone.checkPairing();
  assert.equal((await w.phone.model.targets("mine")).length, 0);
});

test("pairing before the user allowed the keys: the first push goes out once they do", async t => {
  const w = await world(t, { approve: false });
  const inv = await w.phone.createInvite("mine", "iPhone");
  await scanWithBark(inv.link);
  await w.phone.checkPairing();
  assert.equal((await w.phone.model.targets("mine")).length, 1);
  assert.equal(w.bark.pushes.length, 0);
  w.creds.consent();
  await w.phone.welcome();
  assert.equal(w.bark.pushes.length, 1);
  assert.ok((await w.phone.model.config()).testDeliveredAt, "that push was the setup's test");
});

test("My devices between two Mine machines: bind on one, push from the other, one push per shared event, unbind everywhere", async t => {
  const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
  const worlds = {};
  const portalFor = (self, alias, other, otherAlias) => ({
    "nodes.list": () => ({ self: { hostId: self, alias }, nodes: [{ identity: { hostId: other, alias: otherAlias }, presence: "online" }] }),
    "trust.list": () => ({ peerTrust: { [other]: { ownership: "mine" } } }),
    // Portal: run the same plugin's tool on the other machine, stamped with this machine (plugin.call).
    "plugin.call": async p => {
      const target = worlds[p.node === other ? other : p.node];
      const result = await definition.tools[p.tool]({ ...p.arguments, portalPeer: { hostId: self, alias, ownership: "mine" } }, target.ctx, { caller: null, actor: "plugin:pkm.portal-network" });
      if (result.isError) throw new Error(JSON.parse(result.content[0].text).error);
      return { node: otherAlias, hostId: other, result };
    },
  });
  const a = await world(t, { portal: portalFor(A, "linux", B, "windows") });
  const b = await world(t, { portal: portalFor(B, "windows", A, "linux") });
  worlds[A] = a; worlds[B] = b;
  b.bark.close();
  await b.phone.model.setConfig({ server: a.bark.url });

  const d = await a.phone.addByInput("mine", "iPhone", `${a.bark.url}/${KEY}`);
  const synced = await a.phone.syncPeers();
  assert.deepEqual(synced, [{ peer: "windows", ok: true }]);
  const onB = await b.phone.model.targets("mine");
  assert.deepEqual(onB.map(x => [x.id, x.name, x.addedOn]), [[d.id, "iPhone", "linux"]]);
  assert.ok([...b.creds.creds.values()][0].secret.token.includes(KEY), "windows stored the key in its own credential broker");
  const fromB = await b.phone.send({ title: "GitHub Sync failed", body: "x", source: "phone_notify" }, user);
  assert.equal(fromB.state, "delivered");
  assert.equal(a.bark.pushes.at(-1).title, "[windows] GitHub Sync failed", "the push says which machine sent it");
  assert.equal(a.bark.pushes.at(-1).device_key, KEY);

  // An event both machines see (a third machine offline): one push.
  const before = a.bark.pushes.length;
  await a.phone.model.setRule("portal", { ...(await a.phone.model.rules()).portal, enabled: true });
  await b.phone.model.setRule("portal", { ...(await b.phone.model.rules()).portal, enabled: true });
  const alert = internals.rules.peerOfflineAlert({ hostId: "33333333-3333-4333-8333-333333333333", alias: "mac" }, 1000, 12);
  const [ra, rb] = await Promise.all([a.phone.alert(alert), b.phone.alert(alert)]);
  assert.equal(a.bark.pushes.length - before, 1, JSON.stringify([ra, rb]));
  assert.equal(ra?.state, "delivered", "the lower Host ID pushes");
  assert.equal(rb, null);
  assert.equal((await b.phone.model.history(1))[0].message, "another of your machines sent it");

  // A change on windows comes back to linux; then unbinding on linux removes it on windows (and its key).
  a.advance(1000); b.advance(1000);
  await b.phone.updateTarget(d.id, { name: "My iPhone" });
  await b.phone.syncPeers();
  assert.equal((await a.phone.model.target(d.id)).name, "My iPhone");
  a.advance(1000); b.advance(1000);
  await a.phone.removeTarget(d.id);
  await a.phone.syncPeers();
  assert.deepEqual(await b.phone.model.targets("mine"), []);
  assert.ok(![...b.creds.creds.values()][0].secret.token.includes(KEY), "the key is gone on windows too");
  // A stale copy from before the removal does not bring it back.
  await b.phone.syncPeers();
  assert.deepEqual(await a.phone.model.targets("mine"), []);

  // Only Portal (stamped Mine) may call phone_sync.
  const forged = await definition.tools.phone_sync({ op: "hello", portalPeer: { hostId: A, ownership: "mine" } }, b.ctx, { caller: null, actor: "mcp:external" });
  assert.equal(forged.isError, true);
});

test("a machine that refuses My devices is not asked again on every Portal change, only when it comes back or later", async t => {
  const B = "22222222-2222-4222-8222-222222222222";
  let calls = 0, presence = "online";
  const w = await world(t, { portal: {
    "nodes.list": () => ({ self: { hostId: "11111111-1111-4111-8111-111111111111", alias: "linux" }, nodes: [{ identity: { hostId: B, alias: "windows" }, presence }] }),
    "trust.list": () => ({ peerTrust: { [B]: { ownership: "mine" } } }),
    "plugin.call": () => { calls++; throw new Error("no plugin pkm.phone-notify there"); },
  } });
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(calls, 1);
  await w.phone.checkOnline();
  const first = calls;
  for (let i = 0; i < 5; i++) await w.phone.checkOnline();
  assert.equal(calls, first, "the same machine still online: nothing new to try");
  await w.phone.syncPeers({ auto: true });
  assert.equal(calls, first, "backing off");
  w.advance(11 * 60_000);
  await w.phone.syncPeers({ auto: true });
  assert.equal(calls, first + 1);
  presence = "offline"; await w.phone.checkOnline();
  presence = "online"; await w.phone.checkOnline();
  assert.equal(calls, first + 2, "it came back online");
  assert.equal((await w.phone.syncPeers())[0].ok, false, "Share now always tries");
  assert.equal(calls, first + 3);
});

test("PKM needs you: one push for everything that still waits after the delay, without any content; again only for something new", async t => {
  let items = [];
  const w = await world(t);
  const call = w.ctx.call;
  w.ctx.call = (cap, method, ...rest) => cap === "pkm.attention" ? Promise.resolve({ items }) : call.call(w.ctx, cap, method, ...rest);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const look = () => internals.lookAtNeeds(w.ctx, w.phone), sent = () => w.bark.pushes.filter(p => /PKM needs you/.test(p.title));
  items = [{ key: "pkm.chat/goal:c1", ref: "r1", requiresAction: true, reason: { en: "Secret project: confirm the goal" } }, { key: "x/dot", ref: "r9" }];
  await look();
  w.advance(60_000); await look();
  assert.equal(sent().length, 0, "you may still be at the computer");
  const approval = state => definition.events["pkm.approval.changed"]({ kind: "event", payload: { id: "ap1", state, owner: "pkm.chat", title: "Run rm -rf" } }, w.ctx);
  await approval("pending");
  w.advance(61_000); await look();
  assert.equal(sent().length, 1);
  const p = sent()[0];
  assert.deepEqual([p.title, p.body, p.badge, p.url, p.level], ["PKM needs you", "2 things are waiting for your answer. Open PKM › Needs You.", 2, undefined, "timeSensitive"]);
  assert.ok(!/Secret|rm -rf|linux|c1/.test(JSON.stringify(p)), JSON.stringify(p));
  for (let i = 0; i < 5; i++) { w.advance(10 * 60_000); await look(); }
  assert.equal(sent().length, 1, "the same things are not repeated");
  items = [...items, { key: "pkm.chat/question:c2", ref: "r2", requiresAction: true }]; await look();
  items = items.filter(i => i.ref !== "r2"); w.advance(3 * 60_000); await look();
  assert.equal(sent().length, 1, "answered within the delay");
  items = [{ key: "pkm.chat/goal:c1", ref: "r3", requiresAction: true }]; await approval("approved"); await look();
  w.advance(3 * 60_000); await look();
  assert.equal(sent().length, 2, "a new question of the same Chat");
  await w.phone.model.setRule("needs", { ...(await w.phone.model.rules()).needs, enabled: false });
  items = [{ key: "pkm.chat/goal:c3", ref: "r4", requiresAction: true }]; w.advance(3 * 60_000); await look(); w.advance(3 * 60_000); await look();
  assert.equal(sent().length, 2);
});

test("PKM needs you with Teams on: one push, a tap opens the chat; the text promises no card, and says what only the computer can do", async t => {
  const url = "https://teams.microsoft.com/l/chat/19:a_b@unq.gbl.spaces/conversations";
  let items = [], teams = { on: true, url, answerable: [] };
  const w = await world(t), asked = [], call = w.ctx.call;
  w.ctx.call = (cap, method, p, ...rest) => cap === "pkm.attention" ? Promise.resolve({ items })
    : cap === "pkm.teams" ? (asked.push(p.keys), teams ? Promise.resolve(teams) : Promise.reject(new Error("no enabled plugin provides capability pkm.teams"))) : call.call(w.ctx, cap, method, p, ...rest);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const sent = () => w.bark.pushes.filter(p => /PKM needs you/.test(p.title));
  let n = 0, pushes = 0;
  /** `keys` begin to wait; the push that says so. */
  const push = async (keys, answer) => {
    teams = answer; items = keys.map(key => ({ key, ref: `r${++n}`, requiresAction: true, reason: "Secret" }));
    await internals.lookAtNeeds(w.ctx, w.phone); w.advance(10 * 60_000); await internals.lookAtNeeds(w.ctx, w.phone); await internals.lookAtNeeds(w.ctx, w.phone);
    assert.equal(sent().length, ++pushes, "one push");
    const { body, url } = sent().at(-1); return [body, url];
  };
  assert.deepEqual(await push(["pkm.chat/q#1"], { on: true, url, answerable: ["pkm.chat/q#1"] }), ["Something is waiting for your answer. Tap to answer in Teams. The card can take a few minutes.", url]);
  assert.deepEqual(asked, [["pkm.chat/q#1"]], "asked at the push, with the key alone");
  assert.deepEqual(await push(["a/1", "a/2", "a/3"], { on: true, url, answerable: ["a/1", "a/3"] }), ["3 things are waiting for your answer. Tap to answer 2 in Teams (cards can take a few minutes), the rest at your computer.", url]);
  assert.deepEqual(await push(["a/1"], { on: true, url: "msteams://", answerable: ["a/1"] }), ["Something is waiting for your answer. Tap to answer in Teams. The card can take a few minutes.", "msteams://"]);
  assert.deepEqual(await push(["a/1"], { on: true, url, answerable: [] }), ["Something is waiting for your answer. You can answer only at your computer.", undefined]);
  const plain = ["Something is waiting for your answer. Open PKM › Needs You.", undefined];
  for (const off of [{ on: false }, null, { on: true, url: "https://evil.example/", answerable: ["a/1"] }, { on: true, url: "javascript:x", answerable: ["a/1"] }, {}]) assert.deepEqual(await push(["a/1"], off), plain, JSON.stringify(off));
  assert.ok(!/Secret/.test(JSON.stringify(sent())));
});

test("an approval pushed by itself: the same link, or none; Desktop Control's waiting is not told twice", async t => {
  const w = await world(t), call = w.ctx.call, url = "https://teams.microsoft.com/l/chat/x/conversations";
  let teams = { on: true, url, answerable: ["approval:a1"] };
  w.ctx.call = (cap, ...rest) => cap === "pkm.teams" ? Promise.resolve(teams) : cap === "pkm.attention" ? Promise.resolve({ items: [] }) : call.call(w.ctx, cap, ...rest);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  await w.phone.model.setRule("approvals", { ...(await w.phone.model.rules()).approvals, enabled: true, delayMinutes: 0 });
  const push = async id => { await definition.events["pkm.approval.changed"]({ kind: "event", payload: { id, state: "pending", title: "Run git push", owner: "pkm.chat" } }, w.ctx); const p = w.bark.pushes.at(-1); return [p.body, p.url]; };
  assert.deepEqual(await push("a1"), ["pkm.chat asks. Nothing happens until you decide. Tap to answer in Teams. The card can take a few minutes.", url]);
  assert.deepEqual(await push("a2"), ["pkm.chat asks. Nothing happens until you decide. You can answer only at your computer.", undefined]);
  teams = { on: false };
  assert.deepEqual(await push("a3"), ["pkm.chat asks. Nothing happens until you decide. Open PKM › Needs You to approve or deny.", undefined]);
  const before = w.bark.pushes.length, desktop = state => definition.events["desktop.task.changed"]({ kind: "event", topic: "desktop.task.changed", payload: { taskId: "t", state, step: 1 } }, w.ctx);
  await desktop("needs-grant"); await desktop("handoff");
  assert.equal(w.bark.pushes.length, before);
  await desktop("confirm");
  assert.equal(w.bark.pushes.length, before + 1, "a review is not in Needs You");
  await w.phone.model.setRule("needs", { ...(await w.phone.model.rules()).needs, enabled: false });
  await desktop("handoff");
  assert.equal(w.bark.pushes.length, before + 2);
});
