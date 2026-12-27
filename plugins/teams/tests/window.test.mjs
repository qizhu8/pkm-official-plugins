// The control room with the real Desktop Control and its real helper on a copy of a real Teams window (`--backend sim`):
// every way a question can end, as far as it is decided in that window. Time in the window passes only while the helper waits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import teams, { roomOf, useOptions } from "../dist/index.js";
import { createPlugin } from "../../desktop/dist/index.js";
import { simHelper, stdioLink } from "../../desktop/tests/support/sim.mjs";
import fs from "node:fs";

const read = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));
const manifest = read("../pkm-plugin.json"), desktopManifest = read("../../desktop/pkm-plugin.json");
const bin = simHelper(), skip = bin ? false : "the helper cannot be built here (no cargo)";

async function setup(t) {
  const links = [], pushes = [];
  let phone = true, ctx;
  useOptions({ manual: true });
  const definition = { ...teams, activate: c => { ctx = c; return teams.activate(c); } };
  const host = await createTestHost([
    { manifest: desktopManifest, definition: createPlugin({ lang: "en", teams: async () => { const l = stdioLink(bin, ["--teams", "48:notes"]); links.push(l); await l.ready; return l; } }) },
    { manifest, definition }], {
    "pkm.settings": { values: () => ({ values: {} }), get: () => ({ value: "auto" }) },
    "pkm.notify.phone": { describe: () => ({ ready: phone }), send: p => { if (!phone) return { state: "refused", reason: "no-devices" }; pushes.push(p); return { state: "delivered" }; } } });
  t.after(async () => { for (const l of links) await l.kill(); await host.dispose(); });
  await host.call("pkm.teams", "turn", { on: true });
  await host.decideApproval(host.approvals("pending")[0].id, "approve");
  await host.settle?.();
  const room = roomOf(ctx);
  await room.check();
  assert.equal((await room.state()).on, true);
  await room.round();
  const sim = (op, params) => links.at(-1).request(`sim.${op}`, params);
  let n = 0;
  const ask = async (text = "pkm status") => { await sim("say", { at: Date.now() + ++n, text }); await room.round(); await room.round(); };
  return { host, room, sim, ask, pushes, links, last: async () => (await room.state()).last, noPhone: () => { phone = false; },
    log: async () => { const r = await sim("log"); return { opened: r.log.filter(l => l.open).length, pressed: r.log.filter(l => l.press).length, leaks: r.log.filter(l => l.leak).length, drafts: r.drafts, own: r.own, front: r.front, links: r.log.filter(l => l.open).map(l => l.open), pages: r.log.filter(l => l.page).map(l => l.page), wrong: r.log.filter(l => l.wrong).length }; } };
}

test("sent: put in by the link to the own chat, pressed once, seen with Teams' sign", { skip }, async t => {
  const w = await setup(t);
  await w.ask();
  const l = await w.last(), g = await w.log();
  assert.deepEqual([l.end, g.opened, g.pressed, g.drafts, g.front, w.pushes.length], ["sent", 1, 1, [""], 77, 0]);
  assert.deepEqual([g.pages, g.wrong], [["calendar"], 0], "never a link while the chat is open");
  assert.match(decodeURIComponent(g.links[0]), /^msteams:\/l\/chat\/48:notes\/conversations\?message=PKM: nothing waits for you\n.+: online, PKM/);
  assert.ok(l.times.filled >= 1500 && l.times.delivered < 5000, JSON.stringify(l.times));
  // Its own answer is not a question.
  await w.room.round(); await w.room.round();
  assert.equal((await w.log()).pressed, 1);
});

for (const [name, prepare, end, more] of [
  ["a draft of the user", w => w.sim("draft", { text: "buy milk" }), "draft", { pressed: 0, opened: 0, drafts: ["buy milk"] }],
  ["an old text of PKM", w => w.sim("draft", { text: "PKM: something else" }), "leftover", { pressed: 0, opened: 0 }],
  ["the text comes in twice", w => w.sim("again", { ms: 700 }), "twice", { pressed: 0, opened: 1 }],
  ["another text comes in", w => w.sim("fills", { text: "PKM: other" }), "text-differs", { pressed: 0, opened: 1 }],
  ["somebody is there", w => w.sim("touch"), "in-use", { pressed: 0, opened: 0 }],
  ["somebody comes", w => w.sim("then", { when: "filled", do: { op: "touch" } }), "in-use", { pressed: 0, opened: 1 }],
  ["no sure Send button", w => w.sim("break", { what: "no-send" }), "different", { pressed: 0, opened: 0 }],
  ["no way out of the chat", async w => { await w.sim("missing", { app: "calendar" }); await w.sim("missing", { app: "calls" }); }, "cannot-leave", { pressed: 0, opened: 0, own: "" }],
  ["Send refuses", w => w.sim("break", { what: "press" }), "not-sent", { pressed: 1, opened: 1 }],
]) test(`${name}: nothing is sent, the phone gets it`, { skip }, async t => {
  const w = await setup(t);
  await prepare(w);
  await w.ask();
  const l = await w.last(), g = await w.log();
  assert.deepEqual([l.end, l.why, w.pushes.length, g.wrong], ["phone", end, 1, 0]);
  for (const [k, v] of Object.entries(more)) assert.deepEqual(g[k], v, k);
  // It stays so: no second try, and no link that adds to what is there.
  await w.room.round();
  assert.deepEqual([(await w.log()).opened, w.pushes.length], [g.opened, 1]);
});

test("another chat is open: never read; the own one is opened for reading, then the answer goes there", { skip }, async t => {
  const w = await setup(t);
  await w.sim("show", { chat: "19:abc@thread.v2" });
  await w.room.round();
  assert.equal((await w.room.state()).window, "not-open");
  await w.ask();
  const g = await w.log();
  assert.deepEqual([(await w.last()).end, g.leaks, g.links[0]], ["sent", 0, "msteams:/l/chat/48:notes/conversations"]);
});

test("the user goes to another chat while it is being written: not sent", { skip }, async t => {
  const w = await setup(t);
  w.noPhone();
  await w.sim("then", { when: "filled", do: { op: "then", when: "texts", do: { op: "show", chat: "19:abc@thread.v2" } } });
  await w.ask();
  const g = await w.log();
  assert.deepEqual([g.pressed, g.leaks], [0, 0]);
});

test("one answer after the other: each time away and back, and the chat stays open for reading", { skip }, async t => {
  const w = await setup(t);
  for (let i = 1; i <= 3; i++) {
    await w.ask();
    const g = await w.log();
    assert.deepEqual([(await w.last()).end, g.pressed, g.opened, g.pages.length, g.wrong, (await w.room.state()).window], ["sent", i, i, i, 0, "ok"]);
  }
});

test("nobody there after a while: the waiting question is answered then", { skip }, async t => {
  const w = await setup(t);
  w.noPhone();
  await w.sim("touch");
  await w.ask();
  assert.equal((await w.room.state()).waiting, true);
  await w.sim("idle", { ms: 60_000 });
  await w.room.round();
  assert.deepEqual([(await w.last()).end, (await w.log()).pressed], ["sent", 1]);
});

test("locked: answered at once", { skip }, async t => {
  const w = await setup(t);
  await w.sim("touch"); await w.sim("lock");
  await w.ask();
  assert.deepEqual([(await w.last()).end, (await w.last()).locked], ["sent", true]);
});

test("shown without the sign: pending, told as sent once the sign comes, pressed once", { skip }, async t => {
  const w = await setup(t);
  await w.sim("delivery", { ms: 40_000 });
  await w.ask();
  assert.equal((await w.last()).end, "pending");
  await w.sim("idle", { ms: 60_000 });
  await w.room.round();
  assert.deepEqual([(await w.last()).end, (await w.log()).pressed, w.pushes.length], ["sent", 1, 0]);
});

test("not shown at all: unconfirmed, pressed once", { skip }, async t => {
  const w = await setup(t);
  await w.sim("break", { what: "lost" });
  await w.ask();
  await w.room.round();
  assert.deepEqual([(await w.last()).end, (await w.log()).pressed, w.pushes.length], ["unconfirmed", 1, 0]);
});

test("the helper is gone in the middle: never sent again", { skip }, async t => {
  const w = await setup(t);
  await w.sim("say", { at: Date.now(), text: "pkm" });
  await w.room.round();
  w.links.at(-1).child.kill();
  await new Promise(r => setTimeout(r, 100));
  await w.room.round();
  assert.equal((await w.last()).end, "unconfirmed");
});

test("turned off: the helper ends and the permission is gone", { skip }, async t => {
  const w = await setup(t);
  await w.host.call("pkm.teams", "turn", { on: false });
  assert.deepEqual([(await w.room.state()).on, w.links.at(-1).alive, await w.room.round()], [false, false, false]);
  await w.host.call("pkm.teams", "turn", { on: true });
  assert.equal(w.host.approvals("pending").length, 1, "asked again");
});
