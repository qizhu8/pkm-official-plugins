// The service with a fake Bark server and a fake plugin context: delivery, dedupe by request_id, rate limits,
// redaction, critical gating, quiet hours, recipients and who may notify them, the keys' one-time consent, rules
// (severity, quiet hours, once per event), the invite flow (a phone registers through PKM's invite address), and My
// devices between two Mine machines (bind on one, push from the other, one push per shared event, unbind everywhere).
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fakeBark, fakeContext, fakeCredentials } from "./support/fake.mjs";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(path.join(dir, "dist/index.js")).href);
const { internals } = mod;
const definition = mod.default;
const { Phone } = internals;
const KEY = "AbCdEf1234567890xyzQ", KEY2 = "ZyXwVu0987654321abcD";
const agent = { kind: "agent", id: "mcp:external", label: "mcp:external/copilot" };
const user = { kind: "user", id: "user:local", label: "you" };

async function world(t, { approve = true, authorize, portal, hostId = null, alias = "linux" } = {}) {
  const bark = await fakeBark({ fail: { [KEY2]: { status: 400, message: "failed to get [{key}] device token from database" } } });
  const creds = fakeCredentials({ approve });
  const secrets = new Map();
  const authCalls = [];
  const ctx = fakeContext({
    "pkm.credentials": creds.methods,
    "pkm.secrets": { get: p => ({ value: secrets.get(p.key) ?? null }), set: p => { secrets.set(p.key, p.value); return {}; } },
    "pkm.settings": { get: () => ({ value: "auto" }) },
    "pkm.authorize": { check: p => { authCalls.push(p); return authorize ? authorize(p) : { decision: "allow", reasons: ["allowed by the user's setting"] }; } },
    "pkm.permissions": { request: () => ({ granted: true }) },
    "pkm.approvals": { get: p => ({ id: p.id, state: "pending", title: "Install PKM 5.1.23" }) },
    ...(portal ? { "pkm.portal": portal } : { "pkm.portal": { "nodes.list": () => ({ self: { hostId, alias }, nodes: [] }), "trust.list": () => ({ peerTrust: {} }) } }),
  });
  let now = Date.UTC(2026, 11, 24, 12, 0);
  const phone = new Phone(ctx, (...a) => fetch(...a), () => now);
  internals.usePhone(ctx, phone);
  await phone.model.setConfig({ server: bark.url, timeZone: "UTC" });
  t.after(async () => { await phone.relay.stop(); await ctx.cleanup(); await bark.close(); });
  return { bark, creds, ctx, phone, authCalls, secrets, advance: ms => { now += ms; }, now: () => now };
}

test("a pasted device gets pushes; the key stays in the credential broker, never in the store or Activity", async t => {
  const w = await world(t);
  const d = await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}/hello`);
  assert.equal(d.server, w.bark.url);
  const r = await w.phone.send({ title: "Build finished", body: "All tests pass.", source: "phone_notify" }, agent);
  assert.equal(r.state, "delivered", JSON.stringify(r));
  assert.deepEqual(r.devices.map(x => [x.name, x.state]), [["iPhone", "delivered"]]);
  const p = w.bark.pushes.at(-1);
  assert.deepEqual([p.device_key, p.title, p.body, p.level, p.group], [KEY, "[linux] Build finished", "All tests pass.", "active", "PKM"]);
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

test("people: who may notify them, their highest level; strangers see no recipient", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  const ada = await w.phone.addByInput("person", "Ada", `${w.bark.url}/Ada0123456789abcdEFGH`, { maxLevel: "timeSensitive", callers: [] });
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", source: "phone_notify" }, agent)).reason, "unknown-recipient");
  await w.phone.updateTarget(ada.id, { callers: ["agents"] });
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "ada", source: "phone_notify" }, agent)).state, "delivered");
  assert.equal(w.bark.pushes.at(-1).device_key, "Ada0123456789abcdEFGH");
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", level: "critical", source: "phone_notify" }, agent)).reason, "level-not-allowed");
  const peer = { kind: "peer", id: "peer:p1", label: "windows", peer: { hostId: "33333333-3333-4333-8333-333333333333", alias: "windows", mine: false } };
  assert.equal((await w.phone.send({ title: "hi", body: "", source: "phone_notify" }, peer)).reason, "not-allowed", "someone else's machine may not notify me by default");
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", source: "phone_notify" }, peer)).reason, "unknown-recipient");
  await w.phone.updateTarget(ada.id, { callers: ["agents", `peer:${peer.peer.hostId}`] });
  assert.equal((await w.phone.send({ title: "hi", body: "", recipient: "Ada", source: "phone_notify" }, peer)).state, "delivered", "exposed to that machine");
  await w.phone.model.setConfig({ localCallers: false });
  assert.equal((await w.phone.send({ title: "hi", body: "", source: "phone_notify" }, agent)).reason, "not-allowed");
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
  assert.equal(await w.phone.alert(internals.rules.approvalAlert({ id: "a1", state: "pending", title: "x" })), null, "approvals are opt-in");
  await w.phone.model.setRule("plugins", { ...(await w.phone.model.rules()).plugins, level: "critical" });
  await w.phone.model.setConfig({ criticalFromPkm: false, language: "zh" });
  await w.phone.alert(internals.rules.pluginAlert("$kernel.plugin.crashed", { plugin: "pkm.chat", pid: 7, reason: "exit 1" }, "pkm.phone-notify"));
  assert.equal(w.bark.pushes.at(-1).level, "timeSensitive", "PKM's critical alerts off: time-sensitive instead");
  assert.match(w.bark.pushes.at(-1).title, /PKM 插件意外停止/);
});

test("events reach the rules through the plugin's subscriptions (approvals after a delay)", async t => {
  const w = await world(t);
  await w.phone.addByInput("mine", "iPhone", `${w.bark.url}/${KEY}`);
  await definition.events["sync.conflict"]({ kind: "event", topic: "sync.conflict", payload: { targetId: "papers", conflictId: "k1", choiceRequired: 1 } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).title, /conflict in papers/);
  await w.phone.model.setRule("approvals", { ...(await w.phone.model.rules()).approvals, enabled: true, delayMinutes: 0 });
  await definition.events["pkm.approval.changed"]({ kind: "event", payload: { id: "ap9", state: "pending", title: "Run git push", owner: "pkm.chat" } }, w.ctx);
  assert.match(w.bark.pushes.at(-1).title, /Waiting for your approval: Run git push/);
  assert.equal(w.bark.pushes.at(-1).level, "timeSensitive");
});

test("invite: the phone opens bark://addServer with PKM's address, registers through it, and is added", async t => {
  const w = await world(t);
  const inv = await w.phone.createInvite("person", "Bob", false, { maxLevel: "active", callers: ["agents"] });
  assert.match(inv.link, /^bark:\/\/addServer\?address=http%3A%2F%2F127\.0\.0\.1%3A\d+%2Fi%2F/);
  assert.match(inv.qr, /^<svg/);
  const address = decodeURIComponent(inv.link.split("address=")[1]);
  assert.equal((await (await fetch(`${address}/ping`)).json()).message, "pong");
  // What the Bark app does after addServer: register with its device token (empty key the first time).
  const reg = await (await fetch(`${address}/register?devicetoken=abcdef0123456789&key=&device_type=ios`)).json();
  assert.equal(reg.code, 200);
  const key = reg.data.key;
  assert.deepEqual(w.bark.registers[0], { token: "abcdef0123456789", key: "" });
  const people = await w.phone.model.targets("person");
  assert.deepEqual(people.map(p => [p.name, p.maxLevel, p.callers]), [["Bob", "active", ["agents"]]]);
  await new Promise(r => setTimeout(r, 100));
  assert.ok(w.bark.pushes.some(p => p.device_key === key && /PKM is connected/.test(p.title)), "a first push says it works");
  // The app registers again later (a new device token): only with its own key.
  assert.equal((await (await fetch(`${address}/register?devicetoken=feed0123&key=${key}`)).json()).code, 200);
  assert.equal((await fetch(`${address}/register?devicetoken=feed0123&key=SomeoneElse123456`)).status, 403);
  assert.equal((await w.phone.model.targets("person")).length, 1);
  // Unknown and expired invites.
  assert.equal((await fetch(`${address.replace(/\/i\/.*/, "/i/")}${"x".repeat(24)}/register?devicetoken=ab12`)).status, 404);
  const late = await w.phone.createInvite("mine", "iPad", false);
  w.advance(31 * 60_000);
  assert.equal((await fetch(`${decodeURIComponent(late.link.split("address=")[1])}/register?devicetoken=ab12`)).status, 404);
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
