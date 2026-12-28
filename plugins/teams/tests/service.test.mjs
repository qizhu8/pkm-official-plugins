// The connection on a clock, with a browser plugin that the test plays: what PKM does when Teams does not do as expected.
// What works, with a real browser and kernel, is in kernel.e2e.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Connection, enough, leaks } from "../dist/index.js";

const MINUTE = 60_000, LIST = () => ({ page: true, lines: 3, chats: 3, account: "Sam", open: 0, left: "" });

function world({ store = {}, installed = true } = {}) {
  const w = { messages: () => ({ ok: true, newest: null, stored: 0, oldest: 0, kept: { n: 0, newest: 0, oldest: 0 }, created: 0, list: [], threads: [] }), now: 1_800_000_000_000, calls: [], timers: new Set(), store: structuredClone(store), b: { access: "off", browser: { id: "b", name: "Microsoft Teams" }, window: "closed", page: null }, list: { page: false, lines: 0, chats: 0, account: "", open: 0, left: "" }, looks: [], chats: [], report: null, memory: 0.7e9, cpu: 0, pushes: [], raised: [] };
  const browser = {
    state: ({ memory } = {}) => ({ ...w.b, ...(memory && w.b.window !== "closed" ? { memory: { bytes: w.memory, commit: null, rough: false, processes: [{ type: "renderer", bytes: w.memory }] }, cpuSeconds: w.cpu } : {}), ...(w.b.window === "closed" ? {} : { since: w.since }) }),
    browsers: () => ({ browsers: [{ id: "a", name: "Work" }, { id: "t", name: "My Teams" }] }),
    ask: () => { w.b.access = "asked"; return { access: "asked" }; },
    open: (p = {}) => { w.opened = p; if (w.b.window === "hidden" && w.b.page === "loading") { w.b.page = "app"; w.cpu += 18; w.memory = p.full ? 1.4e9 : 0.9e9; } if (w.b.window !== "hidden") { w.since = w.now; Object.assign(w.b, { window: w.broken ? "closed" : "hidden", page: w.lands ?? "app", forSignIn: false }); } },
    show: () => { if (w.noDisplay) throw Object.assign(new Error("no display"), { reason: "NO_DISPLAY" }); w.since = w.now; Object.assign(w.b, { window: "yours", page: "sign-in", forSignIn: true }); },
    end: () => { w.b = { access: "off", browser: null, window: "closed", page: null }; },
    rest: () => { w.b.page = "loading"; w.memory = 0.3e9; },
    "ask.write": () => ({ write: w.b.write = "allowed" }),
    run: ({ script, args }) => ({ result: /size of the page/.test(script) ? ["bar: not found"] : args[0]?.apps ? { chatApp: 0, lines: 0, line: 0, headers: 0, whose: "unknown", boxes: 0, sends: 0, panes: 0, replies: 0, box: "none", did: false, found: 0 } : args[0]?.mode && !("app" in args[0]) ? w.messages(args[0]) : /chat-header/.test(script) && /account/.test(script) && !/databases: \[/.test(script) ? w.list : /with a read mark/.test(script) ? w.report
      : w.odd ? { ok: false, why: w.odd } : { ok: true, total: 5, names: {}, chats: args[0] ? [] : w.chats, looks: w.looks.filter(l => args[0]?.includes(l.id)) } }),
  };
  const ctx = {
    id: "pkm.teams", dataDir: "/", log: { warn: m => w.calls.push(`log ${m}`) },
    providers: async () => ({ providers: installed ? [{}] : [] }),
    publish: async () => undefined,
    call: async (capability, method, params) => {
      if (capability === "pkm.attention") { if (method === "raise") w.raised.push(params.item); else if (method === "clear" && w.raised.length && w.raised.at(-1) !== "cleared") w.raised.push("cleared"); return {}; }
      if (capability === "pkm.notify.phone") { w.pushes.push(params); return { state: "delivered" }; }
      if (capability === "pkm.settings") return { value: "auto" };
      if (method !== "state" && method !== "run") w.calls.push(method); return browser[method](params); },
    timers: { set: async name => { w.timers.add(name); }, cancel: async name => { w.timers.delete(name); } },
    store: {
      get: async key => ({ value: structuredClone(w.store[key] ?? null) }),
      list: async () => ({ entries: Object.keys(w.store).map(key => ({ key })) }),
      commit: async ({ changes }) => { for (const { key, value } of changes) if (value === null) delete w.store[key]; else w.store[key] = structuredClone(value); },
    },
  };
  w.fresh = () => { w.c = new Connection(ctx, { now: () => w.now, manual: true, platform: "win32", sleep: async ms => { w.now += ms; } }); return w.c; };
  w.fresh();
  /** Seconds pass, with a look every second. */
  w.run = async seconds => { for (let i = 0; i < seconds; i++) { w.now += 1000; await w.c.step(); } return (await w.c.state()).phase; };
  w.count = name => w.calls.filter(c => c === name).length;
  w.connected = async () => { await w.c.connect(); w.b.access = "allowed"; await w.run(2); return w; };
  return w;
}

test("from 0.3.1: everything of the old way is gone, and nothing is connected", async () => {
  const w = world({ store: { form: 3, room: { on: true, since: 5 }, question: { id: 7 }, last: { id: 7 }, "waiting:a": { n: 1 }, numbers: {} } });
  w.timers.add("look");
  await w.c.migrate();
  await w.c.start();
  assert.deepEqual([w.store, [...w.timers], (await w.c.state()).phase, w.calls.filter(c => c !== "trust.list")], [{ form: 4 }, [], "off", ["browsers"]]);
  assert.deepEqual((await w.c.state()).own.map(b => b.name), ["My Teams"]);
});

test("an older Real Browser is noticed, a newer one is not", () => {
  assert.deepEqual([undefined, "0.9.1-beta.2", "0.9.2-beta.1", "0.9.2-beta.2", "0.9.2-beta.10", "0.9.2", "0.10.0-beta.1", "1.0.0"].map(v => enough(v)), [false, false, false, true, true, true, true, true]);
});

test("without the browser plugin it says so", async () => {
  assert.equal((await world({ installed: false }).c.state()).browser, "missing");
});

test("no chats within three minutes is said, and the check works then too", async () => {
  const w = await world().connected();
  assert.equal(await w.run(170), "starting");
  assert.equal(await w.run(15), "no-list");
  assert.equal((await w.c.state()).canCheck, true);
  assert.equal(w.store.connection.starts.at(-1).end, "no list");
  assert.equal(w.count("show"), 0, "no window for that");
  w.list = LIST();
  assert.equal(await w.run(8), "on");
  assert.equal((await w.c.state()).account, "Sam");
});

test("a sign-in page that passes by itself opens no window; one that stays opens one, once", async () => {
  const w = world();
  w.lands = "sign-in";
  await w.connected();
  await w.run(10);
  assert.equal(w.count("show"), 0);
  assert.equal(await w.run(10), "sign-in");
  assert.equal(w.count("show"), 1);
  // Not signed in yet; the user closes the window, and PKM does not open it again.
  await w.run(120);
  w.b.window = "closed";
  assert.equal(await w.run(60), "sign-in");
  assert.equal(w.count("show"), 1);
  // They press the button and sign in: it goes hidden after a moment in Teams, not at the first glimpse.
  await w.c.show(false);
  await w.run(5);
  w.b.page = "app";
  w.lands = "app";
  w.list = LIST();
  assert.equal(await w.run(5), "sign-in");
  assert.equal(await w.run(16), "on");
  assert.equal(w.b.window, "hidden");
});

test("later sign-outs wait for the user, without a window from nowhere", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  assert.equal(await w.run(12), "on");
  await w.run(20 * 60);
  w.b.page = "sign-in";
  assert.equal(await w.run(60), "sign-in");
  assert.equal(w.count("show"), 0);
});

test("changing the account: the window stays until the user closes it", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  await w.run(10);
  await w.c.show(true);
  w.b.page = "app";
  assert.equal(await w.run(120), "window");
  assert.equal((await w.c.state()).account, "");
  w.b.window = "closed";
  w.list.account = "Kim";
  assert.equal(await w.run(12), "on");
  assert.equal((await w.c.state()).account, "Kim");
});

test("a computer without a display says that it cannot show the sign-in", async () => {
  const w = world();
  Object.assign(w, { noDisplay: true, lands: "sign-in" });
  await w.connected();
  await w.run(30);
  const s = await w.c.state();
  assert.deepEqual([s.phase, s.why], ["sign-in", "no-window"]);
});

test("a browser that keeps closing is not started all the time, and a restart of PKM goes on", async () => {
  const w = world();
  w.broken = true;
  await w.connected();
  await w.run(10 * 60);
  assert.ok(w.count("open") >= 3 && w.count("open") <= 5, `${w.count("open")} starts in ten minutes`);
  w.broken = false;
  w.list = LIST();
  await w.fresh().start();
  assert.equal(await w.run(10), "on");
});

test("the permission taken back: it ends", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  await w.run(10);
  w.b.access = "off";
  assert.equal(await w.run(1), "off");
  assert.deepEqual([[...w.timers], w.store.connection.on, w.store.connection.account], [[], false, undefined]);
});

test("a result that holds something private is not shown", async () => {
  const plain = () => ({ page: { visible: true }, databases: ["Teams:conversation-manager:?"], stores: [], shapes: { conversations: ["id: in 3 of 3: person id 8:orgid 3", "x: chat id 19:meeting_…@thread.v2 2"] }, facts: { "chats: chat id 19:…@unq.gbl.spaces": 4 }, marks: ["chat-list-item ×20"] });
  assert.deepEqual(leaks(plain()), []);
  for (const bad of ["sam@contoso.com", "https://contoso.com", "19:abc123def4567890@thread.v2", "张伟", "eyJhbGci", "1700000000000", "8:orgid:0f5cc6f1-1111-4222-8333-000000000001x0f5cc6f111114222"]) assert.equal(leaks({ ...plain(), marks: [bad] }).length, 1, bad);
  const w = world();
  w.list = LIST();
  await w.connected();
  await w.run(10);
  w.report = { ...plain(), marks: ["sam@contoso.com"] };
  await assert.rejects(w.c.check(), error => error.reason === "not-plain" && !/contoso/.test(error.message));
  assert.ok(!w.calls.some(c => /contoso/.test(c)), "not in the log either");
  w.report = plain();
  assert.match((await w.c.check()).text, /chat-list-item ×20/);
});

// ---- the chosen chats ----------------------------------------------------------------------------------------------------------
const CHATS = [{ id: "19:g@thread.v2", kind: "group", name: "Launch", at: 1, unread: false }, { id: "19:p@unq.gbl.spaces", kind: "person", name: "Kim", at: 1, unread: false }];
async function listening(...chosen) {
  const w = world();
  w.list = LIST();
  w.chats = CHATS;
  await w.connected();
  await w.run(120);
  for (const c of chosen) await w.c.listen(c.id, { mode: "tell", mention: false, scope: "all" });
  w.looks = chosen.map(c => ({ id: c.id, at: w.now - 1000, read: 0, mine: false, from: "Ada" }));
  await w.run(30);
  /** A message now; `read` when the user read it at once elsewhere. */
  w.message = (c, more = {}) => { w.looks = w.looks.map(l => l.id === c.id ? { ...l, at: w.now, from: "Ada", mine: false, ...(more.readNow ? { read: w.now } : {}), ...more } : l); };
  w.heard = async () => (await w.c.state()).heard.map(h => `${h.from} ${h.name}`);
  return w;
}

test("what was there when a chat was switched on is not news; a new message is, once, on the phone without its text", async () => {
  const [group, person] = CHATS, w = await listening(group, person);
  assert.deepEqual([await w.heard(), w.pushes], [[], []]);
  w.message(group);
  await w.run(5);
  assert.deepEqual(await w.heard(), [], "whoever reads along is not told what they see");
  await w.run(40);
  assert.deepEqual([await w.heard(), w.pushes.map(p => [p.title, p.body])], [["Ada Launch"], [["Teams", "Ada wrote in “Launch”"]]]);
  assert.deepEqual([w.raised.at(-1).count, JSON.stringify(w.raised).includes("Ada"), JSON.stringify(w.raised).includes("Launch")], [1, false, false], "agents can read marks: no names there");
  assert.ok(!JSON.stringify(w.pushes).includes("19:"));
  await w.c.listener.seen();
  assert.equal(w.raised.at(-1), "cleared");
  w.message(person);
  await w.run(40);
  assert.equal(w.pushes.at(-1).body, "New message from Kim");
});

test("one's own message, one read elsewhere and one found late are no news; a busy chat rings once", async () => {
  const [group] = CHATS, w = await listening(group);
  w.message(group, { mine: true }); await w.run(40);
  w.message(group, { readNow: true }); await w.run(40);
  assert.deepEqual(await w.heard(), []);
  for (let i = 0; i < 6; i++) { w.message(group); await w.run(60); }
  assert.deepEqual([(await w.heard()).length, w.pushes.length], [6, 1]);
  // Read, then a new one: that rings again.
  w.message(group, { readNow: true }); await w.run(40);
  w.message(group); await w.run(40);
  assert.equal(w.pushes.length, 2);
  const before = (await w.heard()).length;
  w.message(group, { from: "Late" }); w.now += 13 * 60 * MINUTE; await w.run(40); // the computer slept
  assert.deepEqual([(await w.heard()).length, w.pushes.length], [before, 2]);
});

test("mentions and threads: only what the user wants to hear, from Teams' own marks", async () => {
  const channel = { id: "19:c@thread.tacv2", kind: "channel", name: "Orion › Launch", at: 1, unread: false }, group = CHATS[0], w = world();
  w.list = LIST();
  w.chats = [channel, group];
  let all = [];
  w.messages = ({ id, mode, after }) => {
    const [base, only] = id.split(";messageid="), mine = all.filter(m => m.chat === base && (!only || m.root === Number(only))), roots = [...new Set(mine.map(m => m.root))];
    const threads = roots.map(root => ({ root, title: `Thread ${root}`, at: 0, count: 1, mine: mine.some(m => m.root === root && (m.mine || m.me)) }));
    return { ok: true, newest: mine.length ? { id: mine.at(-1).id, mine: mine.at(-1).mine } : null, stored: 1, oldest: 1, kept: { n: mine.length, newest: mine.at(-1)?.id ?? 0, oldest: 1 }, created: 1, threads, list: mode === "threads" ? [] : mine.filter(m => m.id > after) };
  };
  await w.connected();
  await w.run(16 * 60); // the comparison of a beta is over
  /** Somebody writes; then a minute goes by. */
  const say = async (chat, root, more = {}) => { all.push({ chat, root, id: w.now, mine: false, from: "Ada", text: "", ...more }); w.looks = [...w.looks.filter(l => l.id !== chat), { id: chat, at: w.now, read: 0, mine: false, from: "Ada" }]; const before = (await w.c.state()).heard.length; await w.run(45); return (await w.c.state()).heard.length - before; };
  await say(channel.id, 1); await say(group.id, undefined);
  await w.c.listen(channel.id, { mode: "tell" });
  await w.c.listen(group.id, { mode: "tell" });
  let chosen = (await w.c.state()).chosen;
  assert.deepEqual(chosen.map(c => [c.mention, c.all, c.scope]), [[true, false, "mine"], [true, false, "mine"]], "in busy places only mentions, at first");
  await w.run(40);
  assert.deepEqual([await say(channel.id, 1), await say(channel.id, 1, { all: true }), await say(channel.id, 1, { me: true }), await say(group.id), await say(group.id, undefined, { me: true })], [0, 0, 1, 0, 1]);
  await w.c.listen(channel.id, { all: true });
  assert.equal(await say(channel.id, 5, { all: true }), 0, "a thread the user is not in");
  assert.equal(await say(channel.id, 1, { all: true }), 1);
  await w.c.listen(channel.id, { mention: false });
  assert.deepEqual([await say(channel.id, 5), await say(channel.id, 1)], [0, 1], "threads the user is in");
  await w.c.listen(channel.id, { scope: "all" });
  assert.equal(await say(channel.id, 5), 1);
  // One thread chosen by itself: heard once, also when the channel is off.
  await assert.rejects(w.c.listen(`${channel.id};messageid=9`, { mode: "tell" }), /does not have this thread/);
  await w.c.listen(`${channel.id};messageid=5`, { mode: "tell" });
  await w.run(40);
  assert.equal(await say(channel.id, 5), 1);
  await w.c.listen(channel.id, { mode: "off" });
  assert.deepEqual([await say(channel.id, 1), await say(channel.id, 5)], [0, 1]);
  assert.equal((await w.c.state()).chosen.find(c => c.thread).name, "Orion › Launch › Thread 5");
  // Who is mentioned cannot be read any more: told, after a while.
  w.messages = () => ({ ok: false, why: "no store of messages" });
  assert.equal(await say(group.id), 0);
  await w.run(180);
  assert.equal((await w.c.state()).heard.filter(h => h.name === "Launch").length, 2);
});

test("a chat switched off, seven days, and disconnecting delete what was kept", async () => {
  const [group, person] = CHATS, w = await listening(group, person);
  w.message(group); w.message(person); await w.run(60);
  assert.equal((await w.heard()).length, 2);
  await w.c.listen(group.id, { mode: "off" });
  assert.ok(!JSON.stringify(w.store).includes("Launch"));
  w.now += 8 * 24 * 60 * MINUTE;
  await w.run(40);
  assert.deepEqual(await w.heard(), []);
  await w.c.disconnect();
  assert.ok(!/Kim|19:/.test(JSON.stringify(w.store)));
});

test("Teams stores its data differently: said after three minutes, and over when it is as before", async () => {
  const w = await listening(CHATS[0]);
  w.odd = "no store of chats";
  assert.equal(await w.run(150), "on", "perhaps only a start");
  assert.equal(await w.run(60), "changed");
  assert.equal(w.raised.at(-1).key, "pkm.teams/changed");
  await assert.rejects(w.c.chats(), /not ready/);
  w.odd = "";
  assert.equal(await w.run(70), "on");
});

test("a chat that Teams opened is left, also later; one that cannot be left does not stop the rest", async () => {
  const w = world();
  w.list = { ...LIST(), open: 3, left: "20c3" };
  await w.connected();
  assert.equal(await w.run(3), "starting");
  w.list = LIST();
  assert.equal(await w.run(4), "starting", "another one may open");
  assert.equal(await w.run(5), "on");
  assert.equal(w.store.connection.quiet, "left");
  w.list = { ...LIST(), open: 3 };
  assert.equal(await w.run(40), "on");
  assert.equal(w.store.connection.quiet, "no way out");
});

test("PKM closed Teams for its memory: it stays closed until the user opens it", async () => {
  const w = await listening();
  const opens = w.count("open");
  Object.assign(w.b, { window: "closed", page: null, stopped: { at: w.now, bytes: 3.2e9 } });
  assert.equal(await w.run(600), "stopped");
  assert.deepEqual([w.count("open"), (await w.c.state()).needed], [opens, 3.2e9]);
  delete w.b.stopped;
  await w.c.reopen();
  assert.equal(await w.run(12), "on");
});

test("one check compares: with everything loaded, without, and opened only for a look", async () => {
  const w = world();
  w.list = LIST();
  w.memory = 1.4e9;
  await w.connected();
  await w.run(20 * 60);
  assert.deepEqual([w.opened.full, w.count("rest")], [false, 0], "nothing is measured, closed or opened again by itself");
  await w.c.measureMemory();
  assert.equal(w.opened.full, true, "begins with everything, for ten minutes");
  await w.run(14 * 60);
  const { full, rest } = w.store.connection;
  assert.deepEqual([full.map(n => Math.round(n.minute)), full.at(-1).bytes, w.opened.full, rest.bytes, rest.cpu, rest.ms < 10_000], [[1, 4, 10], 1.4e9, false, 0.3e9, 18, true]);
  assert.ok((await w.c.state()).wait > 50);
  await w.run(62 * 60);
  assert.deepEqual([w.store.connection.diary.notes.map(n => Math.round(n.minute)), (await w.c.state()).wait, w.count("rest")], [[1, 4, 10, 30, 60], 0, 2]);
  w.report = { page: {}, databases: [], stores: [], shapes: {}, facts: {}, marks: [] };
  const { text } = await w.c.check();
  assert.match(text, /^after 10 minutes: 900 MB private, processor 0\.\d % of one core .* \| with everything loaded: 1400 MB private/m);
  assert.match(text, /^stays open: 900 MB private, .*\(minute 60\)$/m);
  assert.match(text, /^opens for each look, every 5 minutes: 300 MB private between the looks, .* 18 s of processor time, so 216 s in an hour/m);
});

test("saves memory: open only for a look, but as long as something is under way or the user needs it", async () => {
  const [group] = CHATS, w = await listening(group);
  await w.c.runs(5);
  assert.equal(await w.run(100), "asleep");
  assert.equal((await w.c.state()).nextLook > w.now, true);
  const opens = w.count("open"), asleepAt = w.now;
  while ((await w.c.state()).phase === "asleep") await w.run(1);
  assert.ok(w.now - asleepAt < 5 * MINUTE && w.count("open") === opens + 1);
  assert.equal(await w.run(60), "asleep", "nothing new");
  // A message meanwhile is told at the next look, and once.
  w.message(group);
  await w.run(6 * 60);
  assert.deepEqual([await w.heard(), w.pushes.length], [["Ada Launch"], 1]);
  while ((await w.c.state()).phase !== "asleep") await w.run(1);
  // The user opens the page: it wakes for them, and sleeps again later.
  assert.equal((await w.c.chats()).chats.length, 2);
  assert.equal(await w.run(30), "on");
  assert.equal(await w.run(120), "asleep");
  await w.c.runs(0);
  await w.run(20);
  assert.equal(await w.run(20 * 60), "on");
  assert.equal(w.count("log"), 0);
});

test("chats set to answer before PKM could send wait for the user; then only what comes after counts", async () => {
  const w = world({ store: { form: 4, connection: { on: true, since: 1, starts: [] }, listen: { chosen: { "19:p@unq.gbl.spaces": { name: "Kim", kind: "person", since: 1, mode: "auto", mention: false, all: false, scope: "all", last: 5, auto: { instruction: "x", folders: [], sign: "", waitSec: 60, perHour: 5 } } }, heard: [], seen: 0 } } });
  let [c] = (await w.c.state()).chosen;
  assert.deepEqual([c.mode, c.paused, (await w.c.listener.at(c.id)).how.mode], ["auto", true, "tell"]);
  await w.c.begin(c.id, true);
  [c] = (await w.c.state()).chosen;
  assert.deepEqual([c.paused, (await w.c.listener.at(c.id)).how.mode, w.store.listen.chosen[c.id].last], [undefined, "auto", w.now]);
  await w.fresh().start();
  assert.equal((await w.c.state()).chosen[0].paused, undefined, "asked once");
});

test("Teams goes away for a while: what the user asked for waits, and one line in the log says why", async () => {
  const w = await listening(CHATS[0]);
  w.b.window = "closed";
  await w.run(1);
  assert.deepEqual([(await w.c.state()).phase, (await w.c.state()).known], ["starting", true]);
  assert.equal((await w.c.chats()).chats.length, 2, "the list is read once Teams is back");
  assert.equal(w.calls.filter(c => /^log Teams was away for \d+ s: the hidden browser had ended$/.test(c)).length, 1, JSON.stringify(w.calls.slice(-6)));
});
