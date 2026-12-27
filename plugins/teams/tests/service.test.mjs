// The life of one question on one computer, row by row of DESIGN.md, and turning on and off. What happens in the window of
// Teams itself is in window.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unknown, world } from "./support/room.mjs";

const MINUTE = 60_000;

test("a question gets one answer; notes, old messages and PKM's own answers get none", async () => {
  const w = world();
  w.say("pkm status"); // before it was turned on
  await w.on();
  w.say("buy milk"); w.say("status"); w.messages.push({ id: ++w.now }); // a long note comes without its text
  await w.rounds(3);
  assert.deepEqual(w.sends, []);
  w.say("PKM Status");
  await w.rounds(6);
  assert.deepEqual(w.sends, ["PKM: nothing waits for you\nDESK: online, PKM 5.1.39, 1 task running"]);
  const { end, times, seenMs, totalMs } = w.last();
  assert.deepEqual([end, times.delivered, seenMs < 5000, totalMs < 10_000], ["sent", 2900, true, true]);
  // While PKM did not run for a while.
  w.say("pkm status"); w.now += 11 * MINUTE;
  await w.rounds(4);
  assert.equal(w.sends.length, 1);
});

test("the commands", async () => {
  const w = await world().on();
  w.lang = "zh-hans";
  for (const text of ["pkm help", "pkm desk", "pkm", "pkm reboot"]) { w.say(text); await w.rounds(3); }
  assert.deepEqual(w.sends.map(s => s.split("\n")[0]), ["PKM: pkm status: all computers", "PKM: DESK：在线，PKM 5.1.39，1 个任务运行中", "PKM: 没有事项等你处理", "PKM: 不认识。请写：pkm 帮助"]);
});

test("somebody is at the computer: the phone at once, without the names of what waits", async () => {
  const w = await world().on();
  await w.room.noteApproval({ id: "a1", state: "pending", version: "v", deadline: w.now + 3_600_000, title: "Run it", detail: { feature: { en: "Portal", "zh-hans": "连接" }, askedBy: { name: "Codex" } } });
  w.results = ["in-use"];
  const id = w.say("pkm status");
  await w.rounds(4);
  assert.deepEqual([w.sends.length, w.pushes.length, w.pushes[0].requestId, w.pushes[0].body], [1, 1, `teams-${id}`, "1 waits for you\nDESK: online, PKM 5.1.39, 1 task running"]);
  assert.match(w.sends[0], /^PKM: 1 waits for you\n1 Allow: Portal \(Codex, DESK\)\n/);
  assert.deepEqual([w.last().end, w.last().why], ["phone", "in-use"]);
});

test("without a phone it waits until nobody is there, at most ten minutes", async () => {
  const w = await world().on();
  w.phone = "none";
  w.results = ["in-use", "in-use", "sent"];
  w.say("pkm");
  await w.rounds(8);
  assert.deepEqual([w.sends.length, w.last().end], [3, "sent"]);
  w.results = ["in-use"];
  w.say("pkm");
  for (let i = 0; i < 300 && w.last().end !== "dropped"; i++) await w.room.round();
  assert.equal(w.last().end, "dropped");
  const tried = w.sends.length;
  await w.rounds(5);
  assert.equal(w.sends.length, tried);
});

test("something in the box: nothing is sent again; the phone gets it, settings say what blocks", async () => {
  for (const [result, end, left] of [["draft", "draft"], ["leftover, left", "leftover", true], ["twice, left", "twice", true], ["text-differs, left", "text-differs", true], ["in-use, left", "in-use", true], ["different", "different"], ["cannot-leave", "cannot-leave"], ["not-sent, left", "not-sent", true]]) {
    for (const phone of ["delivered", "none"]) {
      const w = await world().on();
      w.phone = phone;
      w.results = [result];
      w.say("pkm");
      await w.rounds(5);
      const l = w.last();
      assert.deepEqual([w.sends.length, l.end, l.why, l.left], phone === "none" ? [1, end, undefined, left] : [1, "phone", end, left], `${result} ${phone}`);
    }
  }
});

test("nothing got into the box: once more, then given up", async () => {
  const w = await world().on();
  w.phone = "none";
  w.results = ["not-filled", "sent"];
  w.say("pkm");
  await w.rounds(5);
  assert.deepEqual([w.sends.length, w.last().end], [2, "sent"]);
  w.results = ["not-opened"];
  w.say("pkm");
  await w.rounds(9);
  assert.deepEqual([w.sends.length, w.last().end], [4, "not-opened"]);
});

test("shown but not sent, not seen, or no word from Desktop Control: never a second time", async () => {
  for (const [result, end] of [["pending", "pending"], ["unconfirmed", "unconfirmed"], [unknown("the desktop helper did not answer send within 90 s"), "unconfirmed"]]) {
    const w = await world().on();
    w.results = [result];
    w.say("pkm");
    await w.rounds(6);
    assert.deepEqual([w.sends.length, w.pushes.length, w.last().end], [1, 0, end]);
    // Teams shows its sign later.
    w.delivered = true;
    w.chat = "ok";
    await w.rounds(2);
    assert.equal(w.last().end, "sent");
  }
});

test("a restart: a question that only waited goes on, one that was being answered does not", async () => {
  const w = await world().on();
  w.phone = "none";
  w.results = ["in-use"];
  const id = w.say("pkm");
  await w.rounds(3);
  assert.equal(w.data.get("question").phase, "waiting");
  const sent = w.sends.length;
  w.start();
  w.results = ["sent"];
  await w.rounds(3);
  assert.deepEqual([w.sends.length, w.last().end, w.last().id], [sent + 1, "sent", id]);

  // PKM ends in the middle of writing.
  w.results = [unknown("x")];
  const second = w.say("pkm");
  const commit = w.ctx.store.commit;
  w.ctx.store.commit = async p => { if (p.changes.some(c => c.key === "last")) throw new Error("killed"); return commit(p); };
  await assert.rejects(w.rounds(3), /killed/);
  w.ctx.store.commit = commit;
  const before = w.sends.length;
  w.start();
  w.results = ["sent"];
  await w.rounds(4);
  assert.deepEqual([w.sends.length, w.last().end, w.last().id], [before, "lost", second]);
});

test("several questions at once are one, and there is a limit", async () => {
  const w = await world().on();
  w.say("pkm help"); w.say("pkm"); w.say("pkm status");
  await w.rounds(4);
  assert.equal(w.sends.length, 1);
  for (let i = 0; i < 12; i++) { w.say("pkm"); await w.rounds(3); }
  assert.equal(w.sends.length, 6);
  w.now += 11 * MINUTE;
  w.say("pkm");
  await w.rounds(3);
  assert.equal(w.sends.length, 7);
});

test("two computers: both know each other's state, and only the one turned on last answers", async () => {
  const a = await world().on(), b = await world({ now: a.now + 5000 }).on();
  const other = (w, hostId, alias) => ({ hostId, alias, answer: async args => { await w.room.heard({ on: args.on, since: args.since }, alias === "DESK" ? "LAPTOP" : "DESK"); return { v: 1, ...await w.room.turnOf(), here: { name: alias, version: "5.1.39", tasks: 0, problems: [{ kind: "sync" }], waiting: [] } }; } });
  a.peers = [other(b, "host-b", "LAPTOP")];
  b.peers = [other(a, "host-a2", "DESK")];
  // Both saw the question. The first to look learns that it is the older one, and gives its permission back.
  a.now = b.now;
  a.say("pkm"); b.say("pkm");
  await a.rounds(3); await b.rounds(3);
  assert.deepEqual([a.sends.length, b.sends.length], [0, 1]);
  assert.match(b.sends[0], /\nDESK: online, PKM 5\.1\.39, sync fails$/);
  const s = await a.room.state();
  assert.deepEqual([s.on, s.off, s.other, a.ends.length], [false, "other-computer", "LAPTOP", 1]);
  // Also when the newer one asks first.
  const c = await world().on();
  assert.equal(await c.room.heard({ on: true, since: c.now + 1 }, "LAPTOP"), true);
  assert.equal(await c.room.round(), false);
});

test("the other computers: slow, off, without the plugin, not the user's", async () => {
  const w = await world().on();
  w.peers = [{ hostId: "h1", alias: "SLOW", answer: () => new Promise(() => {}) }, { hostId: "h2", alias: "OFF", presence: "offline" }, { hostId: "h3", alias: "PLAIN", answer: () => { throw new Error("TOOL_NOT_FOUND"); } },
    { hostId: "h4", alias: "FRIEND", ownership: "other", answer: () => assert.fail("asked") }, { hostId: "h5", alias: "ODD", answer: () => ({ v: 9 }) }];
  const began = Date.now();
  w.say("pkm");
  await w.rounds(3);
  assert.match(w.sends[0], /\nSLOW: no answer yet\nOFF: offline since .+\nPLAIN: online, PKM 5\.1\.38\nODD: online, PKM 5\.1\.38$/);
  assert.ok(Date.now() - began < 6000);
});

test("what waits keeps its number; problems and what must stay here", async () => {
  const w = await world().on(), approval = (id, more) => w.room.noteApproval({ id, state: "pending", version: "v1", deadline: w.now + 60 * MINUTE, title: "t", detail: { feature: "Portal", askedBy: { name: "Codex" } }, ...more });
  w.cards = [{ kind: "plugin", subject: "pkm.browser" }, { kind: "host", subject: "vscode/x" }, { kind: "kernel", subject: "kernel" }];
  w.targets = [{ state: "ok" }, { state: "failing" }];
  await approval("a1");
  w.items = [{ key: "pkm.chat/q", ref: "r1", requiresAction: true, reason: "x", ask: { kind: "question", version: "1", title: "Which secret folder?" } }, { key: "pkm.chat/local", requiresAction: true, localOnly: true, reason: "Local" },
    { key: "pkm.chat/info", reason: "Only news" }, { key: "shell/a1", requiresAction: true, approvalId: "a1", reason: "The same approval" }];
  const ask = async () => { w.say("pkm"); await w.rounds(3); return w.sends.at(-1).split("\n"); };
  assert.deepEqual(await ask(), ["PKM: 2 wait for you", "1 Allow: Portal (Codex, DESK)", "2 A question (PKM Chat, DESK)", "DESK: online, PKM 5.1.39, 1 task running, Browser does not work, PKM has a problem, sync fails"]);
  await approval("a1", { state: "approved" });
  await approval("a2");
  w.items = w.items.slice(0, 3);
  assert.deepEqual((await ask()).slice(1, 3), ["3 Allow: Portal (Codex, DESK)", "2 A question (PKM Chat, DESK)"]);
  // Changed: a new number. Past its time: gone.
  w.items[0].ask.version = "2";
  w.now += 61 * MINUTE;
  assert.deepEqual((await ask()).slice(0, 2), ["PKM: 1 waits for you", "4 A question (PKM Chat, DESK)"]);
});

test("the chat is not open: PKM opens it, not over and over", async () => {
  const w = await world().on();
  w.chat = "not-open";
  w.say("pkm");
  await w.rounds(4);
  assert.deepEqual([w.opened, w.sends.length], [1, 1]);
  w.openResult = "in-use"; w.chat = "not-open";
  await w.rounds(3);
  assert.equal(w.opened, 1, "a moment ago");
  w.now += 6 * MINUTE;
  await w.rounds(3);
  assert.equal(w.opened, 4, "asked again: nothing happens on the screen while somebody is there");
  w.openResult = "not-opened";
  await w.rounds(5);
  assert.equal(w.opened, 5);
});

test("Teams looks different: PKM stops and tells once, after ten minutes", async () => {
  const w = await world().on();
  w.chat = "different";
  await w.rounds(3);
  assert.equal(w.raised.size, 0);
  w.now += 10 * MINUTE;
  await w.rounds(3);
  assert.deepEqual([...w.raised.keys()], ["pkm.teams/different"]);
  assert.deepEqual([(await w.room.state()).window, w.sends.length], ["different", 0]);
  w.chat = "ok";
  await w.rounds(2);
  assert.equal(w.raised.size, 0);
});

test("on and off: asked once, refused, taken back, missing Desktop Control", async () => {
  const w = world();
  w.start();
  await w.room.migrate();
  assert.deepEqual([(await w.room.state()).on, await w.room.round()], [false, false]);
  await w.room.turn(true);
  assert.deepEqual([(await w.room.state()).asking, w.timers.has("look")], [true, true]);
  w.access = "denied";
  await w.room.noteApproval({ id: "x", action: "desktop.teams", state: "denied" });
  assert.deepEqual([(await w.room.state()).off, w.timers.size], ["denied", 0]);
  await w.room.turn(true); w.access = "allowed"; await w.room.check();
  assert.equal((await w.room.state()).on, true);
  // The emergency stop took it back.
  w.access = "off";
  assert.equal(await w.room.round(), false);
  assert.equal((await w.room.state()).off, "revoked");
  await w.room.turn(true); w.access = "allowed"; await w.room.check();
  await w.room.turn(false);
  assert.deepEqual([w.access, (await w.room.state()).off, w.timers.size, await w.room.round()], ["off", null, 0, false]);
  for (const [set, access] of [[{ windows: false }, "windows-only"], [{ desktop: false }, "no-desktop"], [{ desktop: true, windows: true, old: true }, "old-desktop"]]) {
    Object.assign(w, set);
    await assert.rejects(w.room.turn(true), e => e.reason === access);
    assert.deepEqual([(await w.room.state()).possible, (await w.room.state()).access], [false, access]);
  }
});

test("turned off while an answer is on its way: nothing follows", async () => {
  const w = await world().on(), send = w.ctx.call;
  w.ctx.call = async (cap, m, p) => { if (m === "teams.send") { await w.room.turn(false); throw unknown("the desktop helper was stopped"); } return send(cap, m, p); };
  w.say("pkm");
  assert.equal(await w.room.round(), true);
  assert.equal(await w.room.round(), false);
  assert.deepEqual([w.pushes.length, w.data.get("question"), (await w.room.state()).on], [0, undefined, false]);
});

test("reading fails for a while: it goes on afterwards", async () => {
  const w = await world().on();
  w.readError = "the desktop helper exited";
  await w.rounds(3);
  assert.equal((await w.room.state()).window, "failed");
  w.readError = null;
  w.say("pkm");
  await w.rounds(3);
  assert.equal(w.sends.length, 1);
  assert.equal(w.warned.length, 1);
});

test("from 0.2.0: off, its records and folder permission gone, the folder named once", async () => {
  const data = new Map([["config", { on: true, folder: "C:\\Users\\sam\\OneDrive - Contoso\\PKM cards", email: "sam@contoso.com", owner: { name: "Sam" } }], ["computer", "ab"], ["card:1", { title: "x" }], ["relayed:2", {}], ["test", {}]]);
  const w = world({ data });
  w.timers.set("look", {});
  w.start();
  await w.room.migrate();
  assert.deepEqual([[...data.keys()].sort(), w.revoked, w.timers.size], [["form", "oldFolder"], "revoke", 0]);
  const s = await w.room.state();
  assert.deepEqual([s.on, s.oldFolder], [false, "C:\\Users\\sam\\OneDrive - Contoso\\PKM cards"]);
  await w.room.forgetOldFolder();
  await w.room.turn(true); w.access = "allowed"; await w.room.check();
  // Only once: a later start leaves the new records alone.
  w.start(); w.revoked = null;
  await w.room.migrate();
  assert.deepEqual([(await w.room.config()).on, w.revoked, (await w.room.state()).oldFolder], [true, null, null]);
});
