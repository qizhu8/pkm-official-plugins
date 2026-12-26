// L2 on real kernels (PKM_REPO: a built PKM checkout whose Portal has plugin.call) with a fake Bark server:
//
// 1. One kernel: the keys' one-time consent; the user's test; an agent (MCP actor) and a program (`pkm call --as ci`)
//    calling phone_notify as new sources (pending until allowed) with dedupe by request_id; an agent's critical alert
//    waits for the user's approval; PKM's sources fire on events (sync.failed, agent job status, a watched Chat's
//    result) and hold in quiet hours; the invite flow (the Bark app registers with the Bark server under PKM's
//    key); Activity never holds a key.
// 2. Two kernels as Mine peers: bind on linux, windows gets it (end to end sealed over the Portal) and pushes to the same
//    phone with "[windows]"; the same event on both machines is pushed once (the other records it held it); unbinding on linux removes it on windows.
//    Then windows becomes someone else's machine: it is a new source on linux (pending until allowed), may notify only
//    the people its source lists, and can be muted (Portal mcp_call with linux's grant).
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { fakeBark, scanWithBark } from "./support/fake.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEY = "AbCdEf1234567890xyzQ";
const until = async (check, ms = 20_000) => { const end = Date.now() + ms; for (;;) { const v = await check().catch(() => null); if (v) return v; if (Date.now() > end) return v; await new Promise(r => setTimeout(r, 100)); } };
const skip = needsPkm || (!fs.existsSync(path.join(here, "dist/index.js")) && "build the plugin first");

function scratchDir(t, name) {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(base, name)));
  t.after(() => removeScratch(dir));
  return dir;
}

/** A plugin that publishes the events other plugins would (here: GitHub Sync's). */
function eventsFixture(scratch, h) {
  const dir = path.join(scratch, "fake-sync");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.mjs"), "export default { commands: { publish: (a, ctx) => ctx.publish(a.topic, a.payload).then(() => ({ ok: true })) } };\n");
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "example.fake-sync", name: "Fake GitHub Sync events",
    description: "Test fixture: publishes the events GitHub Sync, Agent Bridge and PKM Chat would.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs",
    events: { publish: ["sync.*", "agent.*", "chat.*"] }, contributes: { commands: [{ id: "publish", title: "Publish" }] }, files: {} }, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "."]);
  return dir;
}

async function setUp(k, scratch, h, bark) {
  const install = await h.firstParty(k, scratch);
  await install(path.join(pkmRepo, "plugins/credentials"));
  await install(here);
  await k.call("permissions.grant", { plugin: "pkm.phone-notify", network: [`127.0.0.1:${bark.port}`] });
  const cap = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.phone-notify", method, params, deadlineMs: 30_000 });
  await cap("config.set", { patch: { timeZone: "UTC" } });
  assert.deepEqual(await cap("server.set", { server: bark.url }), { server: bark.url, granted: true });
  return cap;
}

/** The one-time consent to use the keys, as the user gives it in Activity › Approvals. */
async function consent(k, cap) {
  const locked = await cap("test");
  assert.deepEqual([locked.state, locked.reason], ["refused", "keys-locked"], JSON.stringify(locked));
  const approval = /approval (\S+),/.exec(locked.message)[1];
  const pending = (await k.call("approvals.list", { state: "pending" })).approvals.find(a => a.id === approval);
  assert.match(pending.title, /plugin:pkm\.phone-notify via pkm\.phone-notify wants to use the credential "Phone notifications"/);
  await k.call("approvals.decide", { id: approval, decision: "approve" });
  return until(async () => { const r = await cap("test"); return r.state === "delivered" && r; });
}

const parse = r => JSON.parse(r.content[0].text);

test("one kernel: consent, test, agents and programs as sources, critical approval, PKM sources and quiet hours, invite", { skip, timeout: 180_000 }, async t => {
  const h = await kernelHelpers();
  const scratch = scratchDir(t, "one-");
  const bark = await fakeBark();
  t.after(() => bark.close());
  const root = path.join(scratch, "root");
  const k = await h.startSocketKernel(root, ["--test-mode"]);
  t.after(() => k.stop());
  const cap = await setUp(k, scratch, h, bark);
  await k.call("plugins.install", { allowUnsigned: true, path: eventsFixture(scratch, h) });

  // Setup: starting the phone step is the user's turn, never "failed"; adding a device completes it.
  const setup = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.setup", provider: "pkm.phone-notify", method, params, userAction: true });
  const steps = async () => { const s = await setup("status"); return [s.state, ...s.steps.map(x => x.state)]; };
  assert.deepEqual(await steps(), ["needs-setup", "todo", "blocked", "blocked"]);
  await setup("run", { step: "phone" });
  assert.ok(await until(async () => (await setup("status")).steps[0].state !== "running" || undefined));
  assert.deepEqual(await steps(), ["needs-setup", "todo", "blocked", "blocked"]);
  const added = await cap("device.add", { kind: "mine", name: "iPhone", input: `${bark.url}/${KEY}/test` });
  assert.equal((await steps())[1], "done");
  assert.equal(added.name, "iPhone");
  const tested = await consent(k, cap);
  assert.equal(tested.devices[0].state, "delivered");
  assert.equal(bark.pushes.at(-1).device_key, KEY);
  assert.match(bark.pushes.at(-1).title, /PKM test notification$/);

  // An agent through the MCP decision point: a new source waits for the user (an approval), then its pushes go through;
  // a repeat of its request id is not sent again.
  const mcp = args => k.call("tools.call", { name: "pkm.phone-notify/phone_notify", arguments: args, actor: "mcp:external", policy: true, deadlineMs: 30_000 });
  const waiting = parse(await mcp({ title: "Build finished", body: "All 412 tests pass. Nothing to do.", request_id: "build-7" }));
  assert.deepEqual([waiting.state, waiting.reason], ["refused", "source-pending"], JSON.stringify(waiting));
  const ask = (await k.call("approvals.list", { state: "pending" })).approvals.find(a => a.id === waiting.approval);
  assert.match(ask.title, /The agent “mcp:external” wants to send notifications to your phone/);
  await k.call("approvals.decide", { id: waiting.approval, decision: "approve" });
  const first = await until(async () => { const r = parse(await mcp({ title: "Build finished", body: "All 412 tests pass. Nothing to do.", request_id: "build-7" })); return r.state === "delivered" && r; });
  assert.ok(first, "delivered once the user allowed the source");
  const again = parse(await mcp({ title: "Build finished", body: "All 412 tests pass. Nothing to do.", request_id: "build-7" }));
  assert.equal(again.duplicate, true);
  assert.equal(bark.pushes.filter(p => /Build finished/.test(p.title)).length, 1);
  assert.equal(bark.pushes.at(-1).group, "mcp:external");

  // A program on this machine: `pkm call phone_notify --as ci` (the documented CLI). It is a new source; the user allows
  // it on the Sources page (here: source.decide), then its call goes through.
  const pkmCall = () => new Promise(resolve => execFile(process.env.PKM_CALL_BIN ?? h.kernelBin, ["call", "phone_notify", "--json", JSON.stringify({ title: "Nightly import done", body: "3 new papers." }),
    "--request-id", "night-1", "--as", "ci", "--root", root], { timeout: 60_000 }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
  const pending = await pkmCall();
  assert.equal(pending.code, 1, pending.stdout + pending.stderr);
  assert.match(pending.stdout, /source-pending/);
  const listed = (await cap("state")).sources.find(x => x.id === "program:ci");
  assert.deepEqual([listed.kind, listed.state], ["program", "pending"]);
  await cap("source.decide", { id: "program:ci", state: "allowed" });
  const cli = await pkmCall();
  assert.equal(cli.code, 0, cli.stdout + cli.stderr);
  const viaCli = JSON.parse(cli.stdout);
  assert.equal(viaCli.ok, true);
  const receipt = viaCli.result.content ? parse(viaCli.result) : viaCli.result;
  assert.equal(receipt.state, "delivered", cli.stdout);
  assert.equal(receipt.requestId, "night-1", "--request-id fills the tool's request_id");
  const sourceStats = (await cap("state")).stats["program:ci"];
  assert.deepEqual([sourceStats.lastState, sourceStats.count], ["delivered", 2], "the Sources page shows its last activity");
  const history = (await cap("history", { limit: 20 })).entries;
  assert.ok(history.some(e => e.caller.startsWith("program:ci") && e.title === "Nightly import done"), JSON.stringify(history));

  // An agent's critical alert waits for the user; the approved call (same request id + approval) is sent.
  const asked = parse(await mcp({ title: "Prod is down", body: "Error rate 40%.", level: "critical", request_id: "inc-1" }));
  assert.deepEqual([asked.state, asked.reason], ["refused", "approval-required"], JSON.stringify(asked));
  const card = (await k.call("approvals.list", { state: "pending" })).approvals.find(a => a.id === asked.approval);
  assert.match(card.title, /wants to send a critical alert to your phone: “Prod is down”/);
  await k.call("approvals.decide", { id: asked.approval, decision: "approve" });
  const sent = parse(await mcp({ title: "Prod is down", body: "Error rate 40%.", level: "critical", request_id: "inc-1", approval: asked.approval }));
  assert.equal(sent.state, "delivered", JSON.stringify(sent));
  assert.deepEqual([bark.pushes.at(-1).level, bark.pushes.at(-1).volume], ["critical", 5]);

  // Rules: GitHub Sync failing reaches the phone (once); in the rule's quiet hours it is held.
  const publish = (topic, payload) => k.call("commands.invoke", { plugin: "example.fake-sync", command: "publish", args: { topic, payload } });
  await publish("sync.failed", { targetId: "notes", status: "error", detail: "push rejected by GitHub", errorCode: "PUSH_REJECTED", attempts: 1 });
  const pushed = await until(async () => bark.pushes.find(p => /GitHub Sync failed: notes/.test(p.title)));
  assert.ok(pushed, "the rule pushed it");
  assert.match(pushed.body, /Your files on this machine are unchanged/);
  assert.match(pushed.url, /^vscode:\/\/uone\.personal-knowledge\/open\?url=pkm%3A%2F%2Fphone%2Fopen%2Fpkm\.github-sync/);
  const resolved = await k.call("links.resolve", { url: "pkm://phone/open/pkm.github-sync%2Fsync" });
  assert.equal(resolved.target.view, "pkm.github-sync/sync", "the link opens GitHub Sync");
  const hh = new Date().getUTCHours();
  const hhmm = n => `${String((n + 24) % 24).padStart(2, "0")}:00`;
  await cap("rules.set", { id: "sync", patch: { quiet: { from: hhmm(hh - 1), to: hhmm(hh + 1) } } });
  await publish("sync.failed", { targetId: "papers", status: "error", detail: "no network", errorCode: "NETWORK", attempts: 1 });
  const held = await until(async () => (await cap("history", { limit: 5 })).entries.find(e => e.state === "held"));
  assert.match(held.title, /GitHub Sync failed: papers/);
  assert.ok(!bark.pushes.some(p => /papers/.test(p.title)), "held, not pushed");

  // Agent job status (Agent Bridge's agent.session.message): a failure reaches the phone; PKM Chat results only for a
  // Chat the user asked for (phone_watch from the Chat's agent).
  await publish("agent.session.message", { kind: "job-status", requestId: "aml-2", state: "queued", session: { uri: "s", title: "Train model" },
    sender: { kind: "local", actor: "program:aml" }, correlation: { system: "AML", job_id: "j-42" }, status: "job j-42 failed: out of memory" });
  assert.ok(await until(async () => bark.pushes.find(p => /Job AML j-42: job j-42 failed/.test(p.title))), "the agent job status source pushed it");
  const chatDone = { sessionId: "chat-7", workItemId: "w1", attempt: 1, outcome: "succeeded" };
  await publish("chat.turn.completed", chatDone);
  await new Promise(r => setTimeout(r, 1000));
  assert.ok(!bark.pushes.some(p => /PKM Chat task finished/.test(p.title)), "not for a Chat nobody asked about");
  const watch = await k.call("tools.call", { name: "pkm.phone-notify/phone_watch", arguments: { chat_id: "chat-7", title: "RAG survey" }, actor: "mcp:external", policy: true });
  assert.equal(parse(watch).watching, true);
  await publish("chat.turn.completed", { ...chatDone, workItemId: "w2" });
  assert.ok(await until(async () => bark.pushes.find(p => /PKM Chat task finished · RAG survey/.test(p.title))), "the watched Chat's result reached the phone");

  // PKM needs you: what waits on the Needs You page (the real pkm.attention) is paged, without what it is.
  await (await h.firstParty(k, scratch))(path.join(pkmRepo, "plugins/settings"));
  await cap("rules.set", { id: "needs", patch: { delayMinutes: 0 } });
  await k.call("capabilities.call", { capability: "pkm.attention", method: "raise", params: { item: { key: "pkm.phone-notify/test", view: "pkm.phone-notify/phone",
    reason: { en: "Publish the secret paper" }, severity: "warn", requiresAction: true } } });
  const paged = await until(async () => bark.pushes.find(p => p.title === "PKM needs you"));
  assert.ok(paged && /waiting for your answer/.test(paged.body) && !/secret|paper/i.test(JSON.stringify(paged)), JSON.stringify(paged));

  // Pairing: the Bark app opens the code's bark://addServer link and registers with the Bark server; PKM notices.
  const inv = await cap("invite.create", { kind: "person", name: "Ada", maxLevel: "timeSensitive" });
  const reg = await scanWithBark(inv.link, "0123456789abcdef");
  assert.equal(reg.code, 200, JSON.stringify(reg));
  const state = await until(async () => { const s = await cap("state"); return s.people.length === 1 && s; });
  assert.deepEqual(state.people.map(p => [p.name, p.maxLevel]), [["Ada", "timeSensitive"]]);
  await cap("source.update", { id: "mcp:external", patch: { people: [state.people[0].id] } });
  const ada = parse(await mcp({ title: "Your report is ready", body: "", recipient: "Ada" }));
  assert.equal(ada.state, "delivered", JSON.stringify(ada));
  assert.equal(bark.pushes.at(-1).device_key, reg.data.key);

  const all = JSON.stringify((await cap("history", { limit: 200 })).entries) + JSON.stringify(await cap("state"));
  assert.ok(!all.includes(KEY) && !all.includes(reg.data.key), "neither Activity nor the view's state holds a key");
  const logs = fs.readdirSync(path.join(root, ".pkm"), { recursive: true }).filter(f => /\.log$/.test(String(f)));
  for (const f of logs) assert.ok(!fs.readFileSync(path.join(root, ".pkm", String(f)), "utf8").includes(KEY), `no key in ${f}`);
});

test("two kernels as Mine peers: bind once, push from both, one push per shared event, unbind everywhere; a stranger's machine", { skip, timeout: 240_000 }, async t => {
  const h = await kernelHelpers();
  const scratch = scratchDir(t, "two-");
  const bark = await fakeBark();
  t.after(() => bark.close());
  const [linux, windows] = ["linux", "windows"].map(name => h.startKernel(path.join(scratch, name), ["--test-mode"]));
  t.after(() => Promise.all([linux.stop(), windows.stop()]));
  const info = (await linux.call("kernel.info")).sandbox;
  if (info.confined === "unavailable" || info.confined === "off") return t.skip("no sandbox in use here");
  const portal = (k, method, params = {}) => k.call("capabilities.call", { capability: "pkm.portal", method, params });
  const caps = {};
  for (const [name, k] of [["linux", linux], ["windows", windows]]) {
    const dir = path.join(scratch, `${name}-plugins`);
    const install = await h.firstParty(k, dir);
    await install(path.join(pkmRepo, "plugins/portal-network"));
    caps[name] = await setUp(k, dir, h, bark);
    await k.call("plugins.install", { allowUnsigned: true, path: eventsFixture(dir, h) });
    await portal(k, "rename", { alias: name });
  }
  const { code } = await portal(linux, "invite", { port: 0 });
  const port = Number(new URL(JSON.parse(Buffer.from(code.slice("pkmnet1.".length), "base64url").toString("utf8")).u).port);
  await windows.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await portal(windows, "join", { code });
  const ids = await until(async () => {
    const [a, b] = [await portal(linux, "nodes.list"), await portal(windows, "nodes.list")];
    return a.nodes[0]?.presence === "online" && b.nodes[0]?.presence === "online" && { linux: a.self.hostId, windows: b.self.hostId };
  });
  assert.ok(ids, "both kernels see each other");
  await portal(linux, "trust.set", { hostId: ids.windows, ownership: "mine" });
  await portal(windows, "trust.set", { hostId: ids.linux, ownership: "mine" });

  // Bind on linux (and consent there); share; windows has it, sealed for its own key, stored in its credential broker.
  const d = await caps.linux("device.add", { kind: "mine", name: "iPhone", input: `${bark.url}/${KEY}` });
  await consent(linux, caps.linux);
  const shared = await caps.linux("sync.now");
  assert.deepEqual(shared.results, [{ peer: "windows", ok: true }], JSON.stringify(shared));
  const onWindows = await caps.windows("state");
  assert.deepEqual(onWindows.devices.map(x => [x.id, x.name, x.addedOn]), [[d.id, "iPhone", "linux"]]);
  const fromWindows = await consent(windows, caps.windows);
  assert.equal(fromWindows.state, "delivered");
  assert.equal(bark.pushes.at(-1).device_key, KEY);
  assert.match(bark.pushes.at(-1).title, /^\[windows\] /, "the push says which machine sent it");

  // The same event seen on both machines: one push (claims over the Portal; the lower Host ID sends).
  const before = bark.pushes.length;
  const payload = { targetId: "shared-notes", status: "error", detail: "GitHub is unreachable", errorCode: "NETWORK" };
  await Promise.all([linux, windows].map(k => k.call("commands.invoke", { plugin: "example.fake-sync", command: "publish", args: { topic: "sync.failed", payload } })));
  await until(async () => bark.pushes.length > before);
  await new Promise(r => setTimeout(r, 3000));
  assert.equal(bark.pushes.length - before, 1, JSON.stringify(bark.pushes.slice(before).map(p => p.title)));
  // Whoever claimed it first pushes (on a tie the lower Host ID); the other machine records that it held it.
  const sender = /^\[(linux|windows)\] GitHub Sync failed: shared-notes/.exec(bark.pushes.at(-1).title)?.[1];
  assert.ok(sender, bark.pushes.at(-1).title);
  const other = sender === "linux" ? "windows" : "linux";
  const heldThere = await until(async () => (await caps[other]("history", { limit: 10 })).entries.find(e => e.state === "held" && /shared-notes/.test(e.title)));
  assert.equal(heldThere?.message, "another of your machines sent it");

  // Unbind on linux: gone on windows too.
  await new Promise(r => setTimeout(r, 5));
  await caps.linux("device.remove", { id: d.id });
  await caps.linux("sync.now");
  assert.deepEqual((await caps.windows("state")).devices, []);
  const none = await caps.windows("test");
  assert.equal(none.reason, "no-devices");

  // windows becomes someone else's machine. linux exposes only the person "Ada" to it; windows' agent uses Portal
  // mcp_call (linux's user granted phone_notify to windows); linux's own devices stay private.
  await caps.linux("device.add", { kind: "mine", name: "iPhone", input: `${bark.url}/${KEY}` });
  const ada = await caps.linux("device.add", { kind: "person", name: "Ada", input: `${bark.url}/Ada0123456789abcdEFGH`, maxLevel: "active" });
  await portal(linux, "trust.set", { hostId: ids.windows, ownership: "others" });
  await portal(windows, "permissions.set", { hostIds: [ids.linux], column: "controlIt", value: true });
  await portal(linux, "permissions.set", { hostIds: [ids.windows], column: "controlledBy", value: true });
  await portal(linux, "collab.grants.set", { hostId: ids.windows, kind: "mcp", minutes: 60, tools: ["pkm.phone-notify/phone_notify"] });
  await windows.call("policy.rules.set", { rules: [{ action: "portal.*", resource: "linux", decision: "allow" }] });
  const control = args => windows.call("tools.call", { name: "pkm.portal-network/portal_control", arguments: { host_id: "local", command_id: "c", context_id: "linux", ...args } })
    .then(r => JSON.parse(r.content[0].text));
  const settled = id => until(async () => { const r = await control({ operation: "get", request_id: id }); return ["completed", "failed", "declined"].includes(r.state) && r; }, 30_000);
  await control({ operation: "mcp_call", request_id: "n-1", tool: "pkm.phone-notify/phone_notify", arguments: { title: "Your build is ready", body: "From windows.", recipient: "Ada", request_id: "n-1" }, wait_seconds: 0 });
  let toAda = await settled("n-1");
  assert.equal(JSON.parse(toAda.result.content[0].text).reason, "source-pending", "windows is a new source on linux");
  await caps.linux("source.decide", { id: `peer:${ids.windows}`, state: "allowed" });
  await caps.linux("source.update", { id: `peer:${ids.windows}`, patch: { people: [ada.id] } });
  await control({ operation: "mcp_call", request_id: "n-1b", tool: "pkm.phone-notify/phone_notify", arguments: { title: "Your build is ready", body: "From windows.", recipient: "Ada", request_id: "n-1" }, wait_seconds: 0 });
  toAda = await settled("n-1b");
  assert.equal(toAda.state, "completed", JSON.stringify(toAda));
  assert.equal(JSON.parse(toAda.result.content[0].text).state, "delivered", JSON.stringify(toAda.result));
  assert.equal(bark.pushes.at(-1).device_key, "Ada0123456789abcdEFGH");
  await control({ operation: "mcp_call", request_id: "n-2", tool: "pkm.phone-notify/phone_notify", arguments: { title: "Hi owner", body: "", request_id: "n-2" }, wait_seconds: 0 });
  const toMe = await settled("n-2");
  assert.equal(JSON.parse(toMe.result.content[0].text).state, "delivered", "an allowed machine may notify you (Sources: limit it with devices, level, quiet hours)");
  await caps.linux("source.update", { id: `peer:${ids.windows}`, patch: { enabled: false } });
  await control({ operation: "mcp_call", request_id: "n-3", tool: "pkm.phone-notify/phone_notify", arguments: { title: "muted?", body: "", request_id: "n-3" }, wait_seconds: 0 });
  assert.equal(JSON.parse((await settled("n-3")).result.content[0].text).reason, "source-muted");
  const audit = (await caps.linux("history", { limit: 10 })).entries.find(e => e.title === "Your build is ready");
  assert.equal(audit.caller, "windows", "Activity names the calling machine");
});

const teamsPlugin = path.join(here, "../teams");
const noTeams = skip || (!fs.existsSync(path.join(pkmRepo, "framework/kernel/src/needs.rs")) && "needs a PKM with pkm.needs") || (!fs.existsSync(path.join(teamsPlugin, "dist/index.js")) && "build ../teams first");
test("with the Teams plugin, paired by a test card: one push whose tap opens the user's chat with the cards", { skip: noTeams, timeout: 180_000 }, async t => {
  const { CHAT, fakeFlow } = await import("../../teams/tests/support/flow.mjs");
  const h = await kernelHelpers(), scratch = scratchDir(t, "teams-"), bark = await fakeBark();
  t.after(() => bark.close());
  const k = await h.startSocketKernel(path.join(scratch, "root"));
  t.after(() => k.stop());
  const cap = await setUp(k, scratch, h, bark), install = await h.firstParty(k, scratch);
  await install(path.join(pkmRepo, "plugins/settings"));
  await install(teamsPlugin);
  const asker = path.join(scratch, "asker");
  fs.mkdirSync(asker);
  fs.writeFileSync(path.join(asker, "index.mjs"), "export default { commands: { ask: (p, context) => context.call('pkm.approvals', 'request', p) } };\n");
  fs.writeFileSync(path.join(asker, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.test-asker", name: "Asker", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", privileges: ["approvals"],
    requires: { capabilities: { "pkm.approvals": 1 } }, contributes: { commands: [{ id: "ask", title: "Ask" }] }, files: {} }, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", asker, "."]);
  await install(asker);
  await cap("device.add", { kind: "mine", name: "iPhone", input: `${bark.url}/${KEY}/test` });
  await consent(k, cap);

  const teams = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.teams", method, params, deadlineMs: 60_000 });
  const folder = path.join(scratch, "OneDrive - Contoso/PKM cards"), setup = () => teams("prepare", { folder, email: "yuwang8@contoso.com" });
  fs.mkdirSync(folder, { recursive: true });
  await k.call("approvals.decide", { id: (await setup()).approval, decision: "approve" });
  assert.equal((await setup()).ready, true);
  await teams("test");
  const flow = fakeFlow(folder);
  flow.tap(flow.poll().chat[0], "It works");
  assert.ok(await until(async () => (await teams("state")).status === "on", 40_000), "paired");

  await cap("rules.set", { id: "needs", patch: { delayMinutes: 0 } });
  const ask = more => k.call("commands.invoke", { plugin: "pkm.test-asker", command: "ask", args: { title: "Send the secret report", action: "outbound.send", detail: { kind: "send", to: "team@example.com" }, ...more } });
  await Promise.all([ask({ allowRemote: true }), ask({})]);
  const paged = () => bark.pushes.filter(p => /PKM needs you/.test(p.title));
  assert.ok(await until(async () => paged().length, 40_000), "pushed");
  assert.deepEqual([paged()[0].body, paged()[0].url], ["2 things are waiting for your answer. Tap to answer 1 in Teams (cards can take a few minutes), the rest at your computer.", `https://teams.microsoft.com/l/chat/${CHAT}/conversations`]);
  assert.ok(!/secret report|team@example/.test(JSON.stringify(paged())));
  assert.ok(await until(async () => flow.poll().chat.length === 3, 60_000), "the cards come later");
  await new Promise(r => setTimeout(r, 3000));
  assert.equal(paged().length, 1, "no second push when they do");
});
