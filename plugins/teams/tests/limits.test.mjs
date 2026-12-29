// The fixed rule: the user is always told of an automatic answer, and every permission for one has an end that only their click moves.
// These tests try to get around it: calls by agents, old and strange stored values, the clock, a restart at the worst moment.
import assert from "node:assert/strict";
import { test } from "node:test";
import plugin, { connectionOf, DAYS, lasts, termOf, useOptions, Writer } from "../dist/index.js";
import { AUTO, CHAT, desk, MINUTE, NOON, send } from "./support/desk.mjs";
import { LIST, world } from "./support/world.mjs";

const DAY = 24 * 60 * MINUTE, KIM = { name: "Kim", kind: "person" };
/** A chat where the user has just let PKM answer. */
async function answering(store = {}) {
  const w = desk({ store, chosen: true });
  w.text = send("Got it.");
  await w.d.quiet("00:00", "00:00");
  await w.l.put(CHAT, KIM, { mode: "auto", auto: AUTO });
  w.until = () => w.store.listen.chosen[CHAT].term?.until;
  /** Somebody writes, the user wrote before that; what became of it. */
  w.ask = async () => { w.list.push({ id: w.now, mine: true, text: "Hi" }); await w.pass(5); w.come(); const [d] = await w.pass(110); return d ? d.asked?.en ?? d.state : `sent ${w.out.length}`; };
  return w;
}
const OVER = "the time you gave PKM for this chat is over";
/** The plugin itself, as the kernel calls it. */
async function installed(store = {}) {
  const w = world({ store });
  useOptions({ now: () => w.now, manual: true, platform: "win32", sleep: async ms => { w.now += ms; } });
  w.c = connectionOf(w.ctx);
  w.as = (who, method, params) => plugin.capabilities["pkm.teams"][method](params, w.ctx, { caller: null, ...who });
  w.list = LIST();
  w.chats = [{ id: CHAT, ...KIM, at: 1, unread: false }];
  await plugin.activate(w.ctx);
  return w;
}
const OTHERS = [{ actor: "mcp:external/x" }, { actor: "mcp:chat" }, { actor: "user:remote" }, { actor: "user:browser", device: { full: true } }, { actor: "user:local", caller: "pkm.workflows" }, { actor: "plugin:pkm.x", caller: "pkm.x" }];

test("being told cannot be switched off: not by an agent, a plugin, a phone, nor by the user's own page", async () => {
  const w = await installed();
  for (const who of OTHERS) for (const tell of ["off", "day"]) await assert.rejects(w.as(who, "auto", { tell }), e => e.reason === "user-only" || /only for you/.test(e.message), JSON.stringify(who));
  for (const tell of ["off", "never", "", null, false, 0, ["now"], { now: 1 }]) await assert.rejects(w.as({}, "auto", { tell }), /always tells you/, JSON.stringify(tell));
  // Together with something allowed: then none of it.
  await assert.rejects(w.as({}, "auto", { stop: true, tell: "off" }), /always tells you/);
  const s = await w.as({}, "state");
  assert.deepEqual([s.tell, s.stopped], ["now", false]);
  assert.equal((await w.as({}, "auto", { tell: "hour" })).tell, "hour");
});

test("a stored \u201cnever\u201d is lifted, also when it is put back, and the user is told so once", async () => {
  for (const tell of ["off", "never", false, 0, null, {}]) {
    const w = await answering({ drafts: { drafts: [], tell, untold: [] } });
    assert.deepEqual([(await w.d.state()).tell, await w.d.lifted(), w.store.drafts.tell], ["now", true, "now"], JSON.stringify(tell));
    assert.equal(await w.ask(), "sent 1");
    assert.deepEqual([w.pushes, w.marks.some(m => m[0] === "raise" && m[1] === "pkm.teams/answered")], [["PKM answered Kim for you."], true]);
  }
  const w = await installed({ form: 4, drafts: { drafts: [], tell: "off", agreed: true } }), about = () => w.raised.filter(r => r.key === "pkm.teams/rules");
  assert.deepEqual([about().length, about()[0].reason.en], [1, "PKM now always tells you when it answered for you; this can no longer be switched off."]);
  assert.equal((await w.as({}, "state")).notice.told, true);
  await assert.rejects(w.as({ actor: "mcp:external/x" }, "noted", {}));
  assert.deepEqual((await w.as({}, "noted", {})).notice, { told: false, ends: false });
  w.fresh(); w.raised.length = 0;
  await w.c.start();
  assert.deepEqual([about(), (await w.c.state()).notice.told, (await w.c.state()).tell], [[], false, "now"], "once");
});

test("PKM ends right after an answer: the user is told after the next start; once a day is a day, and clearing the list tells first", async () => {
  const w = await answering();
  w.pushing = () => { throw new Error("PKM ends here"); };
  await assert.rejects(w.ask());
  assert.equal(w.out.length, 1);
  delete w.pushing; w.pushes.length = 0; w.marks.length = 0;
  w.start();
  await w.d.wake();
  assert.ok(w.marks.some(m => m[0] === "raise" && m[1] === "pkm.teams/answered"));
  await w.d.due(); await w.d.due();
  assert.deepEqual(w.pushes, ["PKM answered Kim for you."]);
  // No daily summary is set: then after a day at the latest.
  await w.d.tellBy("day");
  assert.equal(await w.ask(), "sent 2");
  w.now += 23 * 60 * MINUTE; await w.d.due();
  assert.equal(w.pushes.length, 1);
  w.now += 60 * MINUTE; await w.d.due();
  assert.equal(w.pushes.length, 2);
  await w.ask(); await w.d.forget();
  assert.equal(w.pushes.length, 3);
});

test("three days, then drafts; nothing but the user's click gives more, and never more than a week", async () => {
  const w = await answering();
  assert.equal(w.until() - NOON, DAYS * DAY);
  assert.equal(await w.ask(), "sent 1");
  const end = w.until();
  // Settings, the same choice again and invented fields are no more time.
  await w.l.put(CHAT, KIM, { auto: { ...AUTO, waitSec: 30 } });
  await w.l.put(CHAT, KIM, { mode: "auto", mention: false });
  assert.equal(w.until(), end);
  w.now = end - 60 * MINUTE;
  assert.equal(await w.ask(), "sent 2");
  w.now = end;
  assert.deepEqual([await w.ask(), w.out.length], [OVER, 2]);
  assert.equal((await w.d.state()).missed[0].why.en, OVER);
  assert.deepEqual([await w.l.ends(), await w.l.ends()], [["Kim"], []], "said once");
  // A restart is no new permission.
  w.start();
  assert.deepEqual([await w.ask(), w.out.length], [OVER, 2]);
  await w.l.extend(CHAT, 3);
  assert.equal(await w.ask(), "sent 3");
  for (const [days, most] of [[1000, 7], [Infinity, 7], [-5, 1], [NaN, 3], [0, 3]]) { await w.l.extend(CHAT, days); assert.equal(w.until() - w.now, most * DAY, String(days)); }
  // Only where the user chose it.
  await w.l.put(CHAT, KIM, { mode: "draft" });
  assert.deepEqual([await w.l.extend(CHAT, 3), w.until()], [false, undefined]);
});

test("over between the decision and Send, or while the chat opens: nothing goes out", async () => {
  const w = await answering();
  w.now = w.until() - 60_000;
  w.come(); // decided before the end, due after it
  let [d] = await w.pass(35);
  assert.equal(d.state, "due");
  [d] = await w.pass(90);
  assert.deepEqual([d.asked.en, w.out], [OVER, []]);
  for (const [happens, why] of [[() => { w.now = w.until(); }, OVER], [() => w.d.stop(true), "automatic answers are stopped"], [() => w.l.put(CHAT, KIM, { mode: "draft" }), "you stopped it"]]) {
    await w.d.stop(false); await w.l.put(CHAT, KIM, { mode: "draft" }); await w.l.put(CHAT, KIM, { mode: "auto", auto: AUTO });
    w.now = w.until() - 5 * MINUTE;
    w.before = happens;
    assert.deepEqual([await w.ask(), w.out], [why, []]);
    delete w.before;
  }
  // It was due when PKM ended, and the end passed meanwhile.
  await w.d.stop(false); await w.l.put(CHAT, KIM, { mode: "auto", auto: AUTO });
  w.list.push({ id: w.now, mine: true, text: "Hi" }); await w.pass(5); w.come(); [d] = await w.pass(35);
  assert.equal(d.state, "due");
  w.now = w.until() + MINUTE; w.start(); await w.pass(120);
  assert.deepEqual(w.out, []);
});

test("the writer itself asks once more, with the text in the box and before Send is pressed; then it takes its text back", async () => {
  for (const [may, state, why, pressed] of [[() => false, "not-sent", "held", 0], [() => true, "sent", undefined, 1]]) {
    let now = NOON, box = "empty", presses = 0, sent = false, asked = [];
    const page = { chatApp: 1, lines: 1, line: 1, headers: 1, whose: "this", boxes: 1, sends: 1, sendOn: true, panes: 1, post: false, replies: 0 };
    const w = new Writer({ now: () => now, sleep: async ms => { now += ms; }, ctx: { log: { warn() {} }, store: { get: async () => ({ value: null }), commit: async () => undefined } },
      browser: async method => { if (method === "write.type") box = "ours"; if (method === "write.clear") box = "empty"; return method === "write.start" ? { id: "w" } : { passed: sent ? 1 : 0, stopped: 0, why: null, status: sent ? 201 : null, message: sent ? now : null }; },
      run: async (fn, [q] = []) => { if (fn.name === "messages") return { ok: true, newest: null, list: sent ? [{ id: now }] : [] }; if (fn.name !== "parts") return null; if (q.act === "send") { presses++; sent = true; } return { ...page, box, did: true }; } });
    const r = await w.send(CHAT, "Got it.", { may: async () => { asked.push(box); return may(); } });
    assert.deepEqual([r.state, r.why, presses, asked, box], [state, why, pressed, ["ours"], pressed ? "ours" : "empty"]);
  }
});

test("the clock set back, or a stored end that nobody could give, is no permission", async () => {
  const w = await answering(), real = w.now;
  w.now = w.until() + DAY;
  await w.l.ends();
  w.now = real - 30 * DAY;
  assert.deepEqual([await w.ask(), w.out], [OVER, []]);
  const now = NOON;
  assert.equal(lasts(termOf(now), now), true);
  for (const t of [undefined, null, {}, { from: now, until: Infinity }, { from: now, until: "2099" }, { from: now, until: 9e15 }, { until: now + DAY }, { from: now - 300 * DAY, until: now + DAY }, { from: now + DAY, until: now + 2 * DAY }, { from: now - DAY, until: now }]) {
    assert.equal(lasts(t, now), false, JSON.stringify(t));
    const x = desk({ chosen: true, store: { terms: { since: 1 }, listen: { chosen: { [CHAT]: { ...KIM, since: 1, mode: "auto", mention: false, auto: AUTO, last: 1, term: t } }, heard: [], seen: 0, sends: true } } });
    assert.deepEqual([(await x.l.at(CHAT)).how.mode, (await x.l.at(CHAT)).how.ended], ["draft", true]);
  }
});

test("permissions from before get an end once, which the user sees; an old record that comes back later gets none", async () => {
  const old = () => ({ chosen: { [CHAT]: { ...KIM, since: 1, mode: "auto", mention: false, all: false, scope: "all", last: 5, auto: AUTO }, "19:g@thread.v2": { name: "Launch", kind: "group", since: 1, mode: "tell" } }, heard: [], seen: 0, sends: true });
  const w = await installed({ form: 4, listen: old(), connection: { on: true, since: 1, starts: [] } });
  let s = await w.as({}, "state");
  assert.deepEqual([s.chosen.map(c => [c.name, c.mode, c.until]), s.notice], [[["Kim", "auto", w.now + DAYS * DAY], ["Launch", "tell", undefined]], { told: false, ends: true }]);
  assert.match(w.raised.find(r => r.key === "pkm.teams/rules").reason.en, /now end by themselves/);
  // Not by an agent, in no way.
  for (const who of OTHERS) for (const [method, p] of [["extend", { id: CHAT, days: 7 }], ["listen", { id: CHAT, mode: "auto", confirm: true, auto: { term: { from: 0, until: 9e15 } } }], ["begin", { id: CHAT, yes: true }], ["section", { id: "s", mode: "draft" }]]) await assert.rejects(w.as(who, method, p), `${JSON.stringify(who)} ${method}`);
  // Nor by a field that the page does not have.
  await w.as({}, "listen", { id: CHAT, until: 9e15, term: { from: 0, until: 9e15 }, auto: { until: 9e15, term: { from: 0, until: 9e15 }, waitSec: 30 } });
  s = await w.as({}, "state");
  assert.deepEqual([s.chosen[0].until, s.chosen[0].auto.waitSec], [w.store.terms.since + DAYS * DAY, 30]);
  assert.equal((await w.as({}, "extend", { id: CHAT, days: 7 })).chosen[0].until, w.now + 7 * DAY);
  // The old record again, from a copy or an older version: it had its time.
  w.store.listen = old();
  await w.fresh().start();
  s = await w.c.state();
  assert.deepEqual([s.chosen[0].mode, s.chosen[0].ended, s.chosen[0].until, s.notice.ends], ["draft", true, null, false]);
  // Over: told in Needs You and on the phone, also while Teams itself is away.
  await w.run(1); await w.run(5);
  assert.equal(w.pushes.filter(p => /no longer answers by itself in Kim/.test(p.body)).length, 1);
  assert.equal(w.raised.filter(r => r.key === "pkm.teams/ended").length, 1);
});

test("a rule for a section never answers by itself, whoever asks", async () => {
  const w = await installed();
  await w.connected();
  await w.run(60);
  w.groups = [{ id: "s", name: "Area", pinned: false, ids: [CHAT] }];
  for (const mode of ["auto", undefined, "AUTO", ["auto"]]) await assert.rejects(w.as({}, "section", { id: "s", mode }), /only in single chats/);
  const s = await w.as({}, "section", { id: "s", mode: "draft" });
  assert.deepEqual(s.chosen.map(c => [c.name, c.mode, c.section, c.until]), [["Kim", "draft", "s", undefined]]);
});
