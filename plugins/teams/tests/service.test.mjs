// The connection on a clock, with a browser plugin that the test plays: what PKM does when Teams does not do as expected.
// What works, with a real browser and kernel, is in kernel.e2e.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Connection, leaks } from "../dist/index.js";

const MINUTE = 60_000, LIST = () => ({ page: true, lines: 3, chats: 3, account: "Sam", open: 0, left: "" });

function world({ store = {}, installed = true } = {}) {
  const w = { now: 1_800_000_000_000, calls: [], timers: new Set(), store: structuredClone(store), b: { access: "off", browser: { id: "b", name: "Microsoft Teams" }, window: "closed", page: null }, list: { page: false, lines: 0, chats: 0, account: "", open: 0, left: "" }, looks: [], chats: [], report: null, memory: 0.7e9, cpu: 0 };
  const browser = {
    state: ({ memory } = {}) => ({ ...w.b, ...(memory && w.b.window !== "closed" ? { memory: { bytes: w.memory, commit: null, rough: false, processes: [{ type: "renderer", bytes: w.memory }] }, cpuSeconds: w.cpu } : {}), ...(w.b.window === "closed" ? {} : { since: w.since }) }),
    browsers: () => ({ browsers: [{ id: "a", name: "Work" }, { id: "t", name: "My Teams" }] }),
    ask: () => { w.b.access = "asked"; return { access: "asked" }; },
    open: () => { if (w.b.window !== "hidden") { w.since = w.now; Object.assign(w.b, { window: w.broken ? "closed" : "hidden", page: w.lands ?? "app", forSignIn: false }); } },
    show: () => { if (w.noDisplay) throw Object.assign(new Error("no display"), { reason: "NO_DISPLAY" }); w.since = w.now; Object.assign(w.b, { window: "yours", page: "sign-in", forSignIn: true }); },
    end: () => { w.b = { access: "off", browser: null, window: "closed", page: null }; },
    rest: () => { w.b.page = "loading"; },
    run: ({ script, args }) => ({ result: /chat-header/.test(script) && /account/.test(script) && !/databases: \[/.test(script) ? w.list : /consumptionHorizonBookmark|with a read mark/.test(script) ? w.report
      : w.odd ? { ok: false, why: w.odd } : { ok: true, total: 5, names: {}, chats: args[0] ? [] : w.chats, looks: w.looks.filter(l => args[0]?.includes(l.id)) } }),
  };
  const ctx = {
    id: "pkm.teams", dataDir: "/", log: { warn: m => w.calls.push(`log ${m}`) },
    providers: async () => ({ providers: installed ? [{}] : [] }),
    publish: async () => undefined,
    call: async (_c, method, params) => { if (method !== "state" && method !== "run") w.calls.push(method); return browser[method](params); },
    timers: { set: async name => { w.timers.add(name); }, cancel: async name => { w.timers.delete(name); } },
    store: {
      get: async key => ({ value: structuredClone(w.store[key] ?? null) }),
      list: async () => ({ entries: Object.keys(w.store).map(key => ({ key })) }),
      commit: async ({ changes }) => { for (const { key, value } of changes) if (value === null) delete w.store[key]; else w.store[key] = structuredClone(value); },
    },
  };
  w.fresh = () => { w.c = new Connection(ctx, { now: () => w.now, manual: true, platform: "win32" }); return w.c; };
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
  assert.deepEqual([w.store, [...w.timers], (await w.c.state()).phase, w.calls], [{ form: 4 }, [], "off", ["browsers"]]);
  assert.deepEqual((await w.c.state()).own.map(b => b.name), ["My Teams"]);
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
  assert.equal(await w.run(1), "on");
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
  assert.equal(await w.run(8), "on");
  assert.equal(w.b.window, "hidden");
});

test("later sign-outs wait for the user, without a window from nowhere", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  assert.equal(await w.run(5), "on");
  await w.run(20 * 60);
  w.b.page = "sign-in";
  assert.equal(await w.run(60), "sign-in");
  assert.equal(w.count("show"), 0);
});

test("changing the account: the window stays until the user closes it", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  await w.run(3);
  await w.c.show(true);
  w.b.page = "app";
  assert.equal(await w.run(120), "window");
  assert.equal((await w.c.state()).account, "");
  w.b.window = "closed";
  w.list.account = "Kim";
  assert.equal(await w.run(4), "on");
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
  assert.equal(await w.run(3), "on");
});

test("the permission taken back: it ends", async () => {
  const w = world();
  w.list = LIST();
  await w.connected();
  await w.run(3);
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
  await w.run(3);
  w.report = { ...plain(), marks: ["sam@contoso.com"] };
  await assert.rejects(w.c.check(), error => error.reason === "not-plain" && !/contoso/.test(error.message));
  assert.ok(!w.calls.some(c => /contoso/.test(c)), "not in the log either");
  w.report = plain();
  assert.match((await w.c.check()).text, /chat-list-item ×20/);
});
