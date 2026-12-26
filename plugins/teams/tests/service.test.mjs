// The whole plugin on the SDK test host with a fake flow that watches the folder: set-up, pairing, one tap, restart, a
// second computer that sends through the first, and what never works.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { useOptions } from "../dist/index.js";
import { CHAT, fakeFlow, OTHER, YU } from "./support/flow.mjs";
import { approval, question, world } from "./support/world.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ID = "pkm.teams";
const manifest = JSON.parse(fs.readFileSync(path.join(here, "pkm-plugin.json"), "utf8"));

/** PKM's Portal as this computer sees it: it calls the tool for another computer and stamps which one. */
const PORTAL = { manifest: { ...manifest, id: "pkm.portal-network", name: "Portal", files: {}, provides: {}, events: {}, requires: { capabilities: { "pkm.tools": 1 } }, privileges: ["tools.invoke"], contributes: { commands: [{ id: "in", title: "In" }] } },
  definition: { commands: { in: ({ tool, args, from }, ctx) => ctx.call("pkm.tools", "invoke", { tool, arguments: { ...args, portalPeer: { hostId: from, alias: from, ownership: "mine" } } }) } } };

async function computer(t, { stubs = {}, plugins = [], name = "DESK" } = {}) {
  fs.mkdirSync(path.join(here, "tests/.scratch"), { recursive: true });
  const base = fs.mkdtempSync(path.join(here, "tests/.scratch/service-")), folder = path.join(base, "OneDrive - Contoso/PKM cards");
  fs.mkdirSync(folder, { recursive: true });
  const w = world(), clock = { now: Date.now() };
  useOptions({ now: () => clock.now, computer: name });
  const host = await createTestHost([{ manifest: { ...manifest, files: {} }, definition: plugin }, PORTAL, ...plugins], { "pkm.needs": w.needs, ...stubs });
  // The helper runs from the built plugin.
  t.after(async () => { await host.dispose(); fs.rmSync(base, { recursive: true, force: true }); });
  const call = (method, params = {}) => host.call("pkm.teams", method, params);
  const me = { host, w, folder, clock, call, flow: fakeFlow(folder),     // Something changed in Needs You; turned off, PKM sets no timer.
    look: async () => { await host.emit("attention.changed", {}, "pkm.settings"); await host.fireTimer(ID, "look").catch(e => { if (!/has no timer/.test(e.message)) throw e; }); },
    async prepare(email = "yuwang8@contoso.com") {
      const asked = await call("prepare", { folder, email });
      if (asked.ready) return;
      await host.decideApproval(asked.approval, "approve");
      assert.equal((await call("prepare", { folder, email })).ready, true);
    },
    /** One round of the flow and PKM. */
    async round(ms = 60_000) { clock.now += ms; await me.look(); me.flow.poll(); },
    async on() { await me.prepare(); await call("test"); me.flow.tap(me.flow.poll().chat[0], "It works"); await me.look(); assert.equal((await call("state")).status, "on"); },
    card: words => me.flow.chat.findLast(c => me.flow.words(c).includes(words)),
  };
  return me;
}

test("set-up: permission for one folder, the package, a test card; the answer to it says who answers", async t => {
  const c = await computer(t);
  await assert.rejects(c.call("prepare", { folder: "/tmp/x", email: "a@b.com" }), e => e.reason === "folder");
  await assert.rejects(c.call("prepare", { folder: c.folder, email: "me" }), e => e.reason === "email");
  await c.prepare();
  assert.deepEqual(c.host.permissions(ID)[0].filesystem.map(f => f.access), ["rw"]);
  assert.deepEqual(fs.readdirSync(c.folder).sort(), ["Answers", "PKM cards flow.zip", "PKM sender.json", "Requests"]);
  c.w.approvals = [approval("early")];
  assert.equal((await c.call("test")).state.status, "test");
  await c.round();
  assert.deepEqual([c.flow.chat.length, c.w.asked], [1, 0], "before that nothing but the test card is sent");
  c.flow.tap(c.flow.chat[0], "It works");
  await c.look();
  const s = await c.call("state");
  assert.deepEqual([s.status, s.owner], ["on", { name: "Yu Wang", address: "yu.wang8@contoso.com" }]);
  assert.deepEqual([c.flow.files("Answers"), c.flow.files("Requests").length], [[], 1], "the test's files are gone; the waiting request follows");
});

test("somebody with another address answers the test card: the user decides who that is", async t => {
  const c = await computer(t);
  await c.prepare();
  await c.call("test");
  c.flow.tap(c.flow.poll().chat[0], "It works", { who: OTHER });
  await c.look();
  assert.deepEqual([(await c.call("state")).status, (await c.call("state")).by.address], ["confirm", "yuwang9@contoso.com"]);
  assert.equal((await c.call("confirm", { yes: false })).state.status, "off");
});

test("one card, one tap, one answer; then the files are gone", async t => {
  const c = await computer(t);
  await c.on();
  c.w.approvals = [approval("a")];
  c.w.items = [question("q")];
  await c.round();
  await c.round();
  assert.equal(c.flow.chat.length, 3);
  assert.match(c.flow.words(c.card("Run a program")), /Fix|pkm\.chat · DESK/);
  c.flow.tap(c.card("Run a program"), "Allow once");
  c.flow.tap(c.card("Which folder?"), "Answer", { text: "the notes folder" });
  await c.round();
  assert.deepEqual(c.w.decided.map(d => [d.key, d.action, d.text]).sort(), [["approval:a", "approve", undefined], ["pkm.chat/q", "answer", "the notes folder"]]);
  assert.deepEqual([c.flow.files("Requests"), c.flow.files("Answers")], [[], []]);
  assert.ok(!JSON.stringify(c.host.storeOf(ID)).includes("notes folder"), "the text is not kept");
});

test("forged, foreign, repeated, late and broken answers change nothing", async t => {
  const c = await computer(t);
  await c.on();
  c.w.approvals = [approval("a"), approval("b", { level: "computer", title: "Change a permission" })];
  await c.round();
  const card = c.card("Run a program"), id = card.name.slice(0, 32), tap = (more, who) => c.flow.write(c.flow.output({ pkmCard: id, pkmChoice: "approve", ...more }, who));
  assert.match(c.flow.words(c.card("Change a permission")), /in PKM on your computer/);
  tap({}, OTHER);
  tap({ pkmCard: "f".repeat(32) });
  tap({ pkmChoice: "always" });
  tap({ pkmCard: c.card("Change a permission").name.slice(0, 32) });
  await c.round();
  assert.deepEqual([c.w.decided, c.flow.files("Answers")], [[], []]);
  c.flow.write("{ half", "half.json");
  await c.round();
  assert.deepEqual(c.flow.files("Answers"), ["half.json"], "perhaps still being written");
  fs.utimesSync(path.join(c.folder, "Answers/half.json"), new Date(0), new Date(0));
  await c.round();
  assert.deepEqual(c.flow.files("Answers"), []);
  c.w.end("approval:a", { reason: "answered", decision: "denied", answeredFrom: { place: "computer" } });
  c.flow.tap(card, "Allow once");
  tap({});
  await c.round();
  assert.deepEqual([c.w.decided, c.flow.files("Answers")], [[], []]);
});

test("answered at the computer before the flow looked: no card at all", async t => {
  const c = await computer(t);
  await c.on();
  c.w.approvals = [approval("a")];
  c.clock.now += 60_000;
  await c.look();
  assert.equal(c.flow.files("Requests").length, 1);
  c.w.end("approval:a", { reason: "answered", decision: "approved", answeredFrom: { place: "computer" } });
  await c.look();
  assert.deepEqual([c.flow.files("Requests"), c.flow.poll().chat.length], [[], 1]);
});

test("a restart or a week of sleep: no second card, no lost answer, and a dead card is replaced", async t => {
  const c = await computer(t);
  await c.on();
  c.w.approvals = [approval("a"), approval("b", { title: "Second" })];
  await c.round();
  await c.host.restartPlugin(ID);
  await c.round();
  assert.equal(c.flow.chat.length, 3);
  // Tapped while the computer sleeps; read when it wakes up.
  c.flow.tap(c.card("Run a program"), "Don't allow");
  await c.round(8 * 3_600_000);
  assert.deepEqual(c.w.decided.map(d => [d.key, d.action]), [["approval:a", "deny"]]);
  // The flow stopped waiting for this card: the request, still open, gets a new one.
  await c.round(7 * 86_400_000);
  assert.deepEqual(c.flow.chat.filter(x => c.flow.words(x).includes("Second")).length, 2);
  c.flow.tap(c.card("Second"), "Allow once");
  await c.round();
  assert.deepEqual(c.w.decided.at(-1).key, "approval:b");
});

test("turn off: what is on its way is taken back and later taps do nothing; turn on starts again", async t => {
  const c = await computer(t);
  await c.on();
  c.w.approvals = [approval("a")];
  await c.round();
  const card = c.card("Run a program");
  assert.equal((await c.call("turn", { on: false })).state.status, "paused");
  assert.deepEqual(c.flow.files("Requests"), []);
  c.flow.tap(card, "Allow once");
  await c.round();
  assert.deepEqual([c.w.decided, c.flow.chat.length], [[], 2]);
  await c.call("turn", { on: true });
  await c.round();
  assert.deepEqual([c.w.decided, c.flow.chat.length], [[], 3], "the old tap stays without effect; the request has a new card");
});

test("another computer took over the folder, or the folder is gone: it says so and goes on afterwards", async t => {
  const c = await computer(t);
  await c.on();
  const marker = path.join(c.folder, "PKM sender.json");
  fs.writeFileSync(marker, JSON.stringify({ id: "x", name: "LAPTOP" }));
  c.w.approvals = [approval("a")];
  await c.round();
  assert.deepEqual([(await c.call("state")).problem, c.flow.chat.length], [{ reason: "other-computer", text: "LAPTOP" }, 1]);
  assert.equal((await c.call("take")).state.problem, null);
  await c.round();
  assert.equal(c.flow.chat.length, 2);
});

test("only the user at this computer sets it up; the relay tool only answers the user's own computers", async t => {
  const c = await computer(t);
  await c.on();
  for (const caller of ["pkm.settings"]) await assert.rejects(c.host.call("pkm.teams", "turn", { on: false }, caller));
  assert.match(JSON.stringify(await c.host.callTool(ID, "teams_relay", { op: "answers", portalPeer: { hostId: "h", ownership: "mine" } })), /only for PKM on your own computers/);
});

test("for a notification: the chat from the test card, which requests have a button there, and nothing when Teams is off or away", async t => {
  const c = await computer(t), shows = keys => c.call("shows", { keys }), url = `https://teams.microsoft.com/l/chat/${CHAT}/conversations`;
  assert.deepEqual(await shows(["approval:a"]), { on: false });
  await c.on();
  c.w.approvals = [approval("a"), approval("b", { level: "computer" })];
  c.w.items = [question("q")];
  assert.deepEqual(await shows(["approval:a", "approval:b", "pkm.chat/q", "gone/x"]), { on: true, url, answerable: ["approval:a", "pkm.chat/q"] });
  assert.ok(!JSON.stringify(await c.call("state")).includes("unq.gbl"));
  await assert.rejects(c.host.call("pkm.teams", "shows", { keys: [] }, "pkm.portal-network"));
  fs.renameSync(c.folder, `${c.folder}-away`);
  assert.deepEqual(await shows(["approval:a"]), { on: false });
  fs.renameSync(`${c.folder}-away`, c.folder);
  assert.equal((await shows([])).on, true);
  await c.call("turn", { on: false });
  assert.deepEqual(await shows(["approval:a"]), { on: false });
});

test("paired before the chat was known: the app's link, until the first answer brings the chat; a forged one does not", async t => {
  const c = await computer(t);
  c.flow.link = "https://...";
  await c.on();
  assert.equal((await c.call("shows", { keys: [] })).url, "msteams://");
  c.w.approvals = [approval("a"), approval("b", { title: "Second" })];
  await c.round();
  c.flow.link = `https://teams.microsoft.com/l/message/${CHAT.replace(YU.objectId, OTHER.objectId)}/1`;
  c.flow.tap(c.card("Second"), "Allow once");
  await c.round();
  assert.equal((await c.call("shows", { keys: [] })).url, "msteams://");
  c.flow.link = `https://teams.microsoft.com/l/message/${CHAT}/1`;
  c.flow.tap(c.card("Run a program"), "Allow once");
  await c.round();
  assert.match((await c.call("shows", { keys: [] })).url, /^https:\/\/teams\.microsoft\.com\/l\/chat\/19:/);
});

test("no Desktop Control, an old one, or a busy one: it says why, and nothing is half on", async t => {
  const start = async (stubs, ...plugins) => { const c = await computer(t, { stubs, plugins }); await c.prepare(); const r = await c.call("desktop.start"); assert.deepEqual([r.state.status, r.state.task, r.state.ready], ["off", null, true]); return [r.started, r.why, r.text]; };
  assert.deepEqual(await start({}), [false, "missing", undefined]);
  assert.deepEqual(await start({}, { manifest: { ...PORTAL.manifest, id: "pkm.desktop", name: "Desktop Control 0.4.0", provides: { capabilities: { "pkm.desktop": 1 } }, contributes: {} }, definition: { capabilities: { "pkm.desktop": { status: () => ({}) } } } }), [false, "old", undefined]);
  assert.deepEqual(await start({ "pkm.desktop": { "tasks.start": () => { throw new Error("another desktop task is running (x); stop it first"); } } }), [false, "busy", undefined]);
  assert.deepEqual(await start({ "pkm.desktop": { "tasks.start": () => { throw new Error("no model that can see images is available"); } } }), [false, "other", "no model that can see images is available"]);
});

test("a test card nobody taps does not wait for ever", async t => {
  const c = await computer(t);
  await c.prepare();
  await c.call("test");
  await c.round(25 * 3_600_000);
  assert.deepEqual([(await c.call("state")).status, c.flow.files("Requests")], ["off", []]);
});

test("a second computer sends through the first: its own requests, its own answers, one owner", async t => {
  const windows = await computer(t);
  await windows.on();
  let up = true;
  const portal = {
    "nodes.list": () => ({ nodes: [{ hostId: "win", alias: "DESK", presence: "online" }, { hostId: "hers", alias: "Ann", presence: "online" }] }), "trust.list": () => ({ peerTrust: { win: { ownership: "mine" }, hers: { ownership: "others" } } }),
    "plugin.call": async p => { if (!up) throw new Error("offline"); return { result: await windows.host.invoke("pkm.portal-network", "in", { tool: `${ID}/${p.tool}`, args: p.arguments, from: "linux" }) }; },
  };
  const linux = await computer(t, { stubs: { "pkm.portal": portal }, name: "LINUX" });
  assert.deepEqual((await linux.call("computers")).computers, [{ hostId: "win", alias: "DESK" }]);
  assert.equal((await linux.call("use", { hostId: "win", alias: "DESK" })).state.status, "on");
  linux.w.approvals = [approval("l")];
  linux.clock.now += 60_000;
  await linux.look();
  windows.flow.poll();
  const card = windows.card("LINUX");
  assert.deepEqual(await linux.call("shows", { keys: ["approval:l", "x"] }), { on: true, url: `https://teams.microsoft.com/l/chat/${CHAT}/conversations`, answerable: ["approval:l"] }, "the same chat");
  up = false;
  assert.deepEqual(await linux.call("shows", { keys: ["approval:l"] }), { on: false });
  windows.flow.tap(card, "Allow once");
  await windows.round();
  assert.deepEqual([windows.w.decided, windows.flow.files("Answers")], [[], []]);
  await linux.look();
  assert.equal((await linux.call("state")).problem.reason, "failed");
  up = true;
  await linux.look();
  await linux.look();
  assert.deepEqual([linux.w.decided.map(d => [d.key, d.action]), windows.flow.files("Requests")], [[["approval:l", "approve"]], []]);
  await windows.call("turn", { on: false });
  await linux.look();
  assert.match((await linux.call("state")).problem.text, /turned off on DESK/);
});
