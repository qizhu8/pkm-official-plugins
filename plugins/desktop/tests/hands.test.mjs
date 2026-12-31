// The test of mouse and keyboard: the plugin's side of it on the fake desktop (what it measures there: helper core/hands.rs), and that
// tasks use what was measured. On real Windows only the user starts it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bin, setup, skip } from "./support/session.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
/** `asked`: what the helper was told. */
async function env(t, change = (_op, p) => p, answer = r => r(), more = l => l) {
  const asked = [], e = await setup(t, [() => ({ name: "done", arguments: { status: "done", summary: "" } })], { timing: { handsAskMs: 0 }, wrap: l => { const { request } = l; l.request = (op, p, ms) => { asked.push([op, p]); return answer(() => request(op, change(op, p), ms), op); }; return more(l); } });
  const call = (method, args = {}) => e.host.call("pkm.desktop", method, args);
  const over = async () => { for (let i = 0; i < 2400; i++, await wait(50)) { const s = await call("hands.get"); if (!s.running) return s; } throw new Error("the test does not end"); };
  return { ...e, asked, call, over };
}

/** Those that are quick on the fake desktop. */
const SOME = ["screens", "clicks", "basic"];

// Each has a helper and a fake desktop of its own, and mostly waits.
describe("mouse and keyboard", { concurrency: true }, () => {
test("he starts all of them with one click, the table is kept, and the next task uses the pace that was measured", { skip, timeout: 180_000 }, async t => {
  const e = await env(t), before = await e.call("hands.get");
  assert.deepEqual([before.table, before.possible, before.runs], [null, true, []]);
  await e.call("hands.test");
  assert.match((await e.call("hands.get")).running.text, /test window|Move and click/i);
  await assert.rejects(e.start("Something else"), /tests mouse and keyboard just now/);
  let most = {};
  for (let i = 0; i < 2400; i++, await wait(20)) { const { running } = await e.call("hands.get"); if (!running) break; if (running.n >= 3) most = running; }
  assert.ok(most.of >= 12 && Object.keys(most.ended).length >= 2 && most.table.screens[0].hits.of === 20, JSON.stringify(most).slice(0, 500));
  const { table, failed, runs: [run] } = await e.over();
  assert.equal(failed, null);
  assert.deepEqual([table.done, table.drawings.map(d => [d.name, d.lost ?? 0]), table.kinds.wrong, table.text.wrong, table.down, table.screens[0].hits.within1], [true, [["basic", 0], ["signature", 0], ["solids", 0], ["still", 0]], [], 0, [], 20], JSON.stringify(table));
  // One screen: nothing to drag to. All the others have a result, and drawings a small picture.
  assert.deepEqual([Object.keys(run.items).length, run.items.across, run.table, Object.keys(run.items).filter(i => run.items[i].shot).sort()], [12, undefined, undefined, ["basic", "signature", "solids", "still"]]);
  assert.equal((await e.call("hands.run", { id: run.id })).table.skipped.across, "one-screen");
  assert.match((await e.call("hands.picture", { id: run.id, test: "still" })).data, /^\/9j\//);
  await assert.rejects(e.call("hands.picture", { id: run.id, test: "../x" }), /no such test/);
  assert.equal(e.asked.some(([op]) => op === "observe" || op === "card"), false, "no question");
  assert.equal(e.model.state?.seen?.length ?? 0, 0, "no model");
  const { taskId } = await e.start("Look once");
  await e.call("user.grant", { taskId, decision: "allow" });
  await e.until(taskId, x => x.state === "done");
  assert.deepEqual(e.asked.findLast(([op]) => op === "session.begin")[1].pace, table.pace);
  // One alone: the others keep their results. The same number draws the same.
  await e.call("hands.test", { tests: ["basic"], seed: table.seed });
  const second = await e.over(), asked = e.asked.findLast(([op]) => op === "hands.test")[1], of = x => x.drawings.find(d => d.name === "basic").points;
  assert.deepEqual([asked.only, asked.known.character, typeof asked.known.seconds.text], [["basic"], table.pace.characterUs, "number"]);
  assert.deepEqual([of(second.table), second.table.text, second.table.drawings.length, second.table.items.basic.run, second.table.items.text.run], [of(table), table.text, 4, second.runs[0].id, run.id]);
  assert.equal(second.table.items.basic.best, Math.min(table.items.basic.value, second.table.items.basic.value));
  assert.deepEqual(second.runs.map(r => Object.keys(r.items).length), [1, 12]);
});

test("a run is deleted, and comes back within ten seconds; the newest results stay", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const e = await env(t);
  await e.call("hands.test", { tests: ["basic"] });
  const { runs: [run], table } = await e.over(), list = async () => (await e.call("hands.get")).runs.map(r => r.id);
  await e.call("hands.forget", { id: run.id });
  assert.deepEqual([await list(), (await e.call("hands.get")).table], [[], table]);
  await e.call("hands.back", { id: run.id });
  assert.deepEqual(await list(), [run.id]);
  assert.ok((await e.call("hands.picture", { id: run.id, test: "basic" })).data);
  await assert.rejects(e.call("hands.back", { id: run.id }), /too late/);
  await assert.rejects(e.call("hands.test", { tests: ["rm"] }), /no such test/);
});

test("what was measured before there were runs is the first of them; the last fifty stay, ten with pictures", { skip, timeout: 60_000 }, async () => {
  const { HandsTest } = await import("../dist/index.js"), fs = await import("node:fs"), path = await import("node:path");
  const kept = new Map(), dataDir = fs.mkdtempSync(path.join(import.meta.dirname, ".hands-"));
  const old = { at: 1e12, helper: "0.6.15", done: true, seed: 5, pace: { pointUs: 0, characterUs: 500, bursts: true }, seconds: 60, tests: { basic: 4, text: 3 }, text: { perSecond: 200, wrong: 0 }, drawings: [{ name: "basic", seconds: 3.1 }], screens: [], across: { lost: 0, whole: true }, list: [[true, "x", "1", "basic"], [true, "x", "1", "text"], [false, "x", "1", "screens"], [true, "x", "1", "stop"], [false, "x", "1", "esc"]] };
  kept.set("hands", old);
  const ctx = { dataDir, log: { warn() {} }, publish: async () => undefined, store: { get: async k => kept.has(k) ? { value: kept.get(k) } : null, list: async ({ prefix }) => ({ entries: [...kept].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value })) }), commit: async ({ changes }) => { for (const c of changes) if (c.value === null) kept.delete(c.key); else kept.set(c.key, structuredClone(c.value)); } } };
  try {
    const h = new HandsTest(() => ctx, () => { throw new Error("not here"); }, "en"), first = await h.state();
    assert.deepEqual(first.runs.map(r => [r.done, Object.entries(r.items).map(([k, v]) => [k, v.ok])]), [[true, [["basic", true], ["text", true], ["screens", false], ["stop", false], ["across", true]]]]);
    assert.deepEqual([first.table.items.basic.best, (await h.pace()).characterUs], [3.1, 500]);
    for (let i = 0; i < 60; i++) await h.keep({ id: `r${i}`, at: 2e12 + i, helper: "x", asked: ["basic"], done: true, items: i === 3 ? { own: { ok: true, shot: true } } : { [i === 20 ? "solids" : "basic"]: { ok: true, shot: true } }, table: {} }, { [i === 3 ? "own" : i === 20 ? "solids" : "basic"]: "/9j/" });
    const { runs } = await h.state();
    assert.deepEqual([runs.length, runs[0].id, [...kept.keys()].filter(k => k.startsWith("hands.run:")).length], [50, "r59", 50]);
    // r20 is still the newest of its test. The one with his own picture is older than fifty runs, and went with them.
    assert.deepEqual(fs.readdirSync(path.join(dataDir, "showroom")).sort(), ["r20", ...Array.from({ length: 10 }, (_, i) => `r${50 + i}`)]);
    assert.deepEqual(runs.filter(r => Object.values(r.items).some(i => i.shot)).length, 11);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("stopped at once there is nothing to keep, and he reads why", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const e = await env(t);
  await e.call("hands.test", { tests: ["slow"] });
  for (let i = 0; i < 200 && !e.asked.some(([op]) => op === "hands.test"); i++) await wait(20);
  await e.call("hands.stop");
  const s = await e.over();
  assert.match(s.failed, /The test stopped because you used/);
  assert.deepEqual([s.table, s.runs], [null, []], "not a table to work with");
});

// The same moment, before the helper has started and while it still waits for his hand: his Stop counts, whenever it comes.
test("a stop that comes before the test has begun is not lost", { skip: skip || !bin, timeout: 60_000 }, async t => {
  for (const ms of [0, 30, 80, 200]) {
    const e = await env(t);
    await e.call("hands.test", { tests: ["slow"] });
    await wait(ms);
    await e.call("hands.stop");
    const s = await e.over();
    assert.match(s.failed ?? "it went on to its end", /The test stopped because you used/, `after ${ms} ms`);
    assert.deepEqual([s.table, s.runs], [null, []]);
  }
});

// How one that prints rubbish, hangs or is only slow is told apart: helper core/apart.rs.
test("a test window that ends at once: he gets his numbers in the second way, and what is known of the first is in what he copies", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const script = "echo 'native error 0xC0000005 in user32.dll' >&2; exit 5", known = { step: "place", exitCode: 5, running: false, errors: ["native error 0xC0000005 in user32.dll"] };
  const e = await env(t, (op, p) => op === "hands.test" ? { ...p, pretend: script } : p);
  await e.call("hands.test", { tests: SOME });
  const { table, failed, runs } = await e.over();
  assert.deepEqual([failed, runs.length, table.done], [null, 1, true]);
  for (const [k, v] of Object.entries(known)) assert.deepEqual(table.apart[k], v, k);
  assert.equal(table.about.screens[0].scale, 1);
});

test("when nothing works he reads what happened and what he can do, and the last results stay", { skip: skip || !bin, timeout: 180_000 }, async t => {
  let how = null;
  const e = await env(t, undefined, async (r, op) => op === "hands.test" && how ? how() : r());
  await e.call("hands.test", { tests: SOME });
  const whole = (await e.over()).table;
  for (const [result, said] of [[() => ({ done: false, code: "window", why: "window: it ended", at: 1, seconds: 0.3 }), /Windows closed its test window.*Try again.*Copy result/s], [() => { throw new Error("the desktop helper exited: code 0xC0000005"); }, /desktop program ended in the middle/]]) {
    how = result;
    await e.call("hands.test");
    const s = await e.over();
    assert.match(s.failed, said);
    assert.doesNotMatch(s.failed, /0x|exited|window: /);
    assert.deepEqual(s.table, whole);
    assert.ok(s.runs.some(r => !r.done && /it ended|0xC0000005/.test(r.why)));
  }
});

test("a picture he takes is drawn and gone, only its figures stay; kept only when he says so; Stop ends it while he still chooses", { skip: skip || !bin, timeout: 120_000 }, async t => {
  let clicks = ["take", "way:outlines", "draw", "close"];
  const e = await env(t, (op, p) => op === "hands.test" ? { ...p, pretend: clicks } : p), draw = () => e.call("hands.test", { tests: ["own"] });
  await draw();
  assert.match((await e.call("hands.get")).running.text, /test window|picture/i);
  const s = await e.over();
  assert.deepEqual([s.failed, s.table.drawn[0].way, s.table.pace, s.runs[0].items.own, e.model.state?.seen?.length ?? 0], [null, "outlines", undefined, { ok: true }, 0]);
  await assert.rejects(e.call("hands.picture", { id: s.runs[0].id, test: "own" }));
  const asked = e.asked.filter(([op]) => op === "hands.test").at(-1)[1];
  assert.deepEqual([asked.picture, asked.words.picture.takeIt, e.asked.some(([op]) => op === "observe")], [true, "Take it", false]);
  clicks = ["take", "way:outlines", "draw", "keep", "close"];
  await draw();
  const { runs: [kept] } = await e.over();
  assert.equal(kept.items.own.shot, true);
  assert.match((await e.call("hands.picture", { id: kept.id, test: "own" })).data, /^\/9j\//);
  clicks = ["take"];
  await draw();
  for (let i = 0; i < 400 && !/How should/.test((await e.call("hands.get")).running?.text ?? ""); i++) await wait(20);
  await e.call("hands.stop");
  const over = await e.over();
  assert.deepEqual([over.failed, over.runs.length], [null, 2], "he ended it himself: no error");
});

test("the photo is sketched; Take one yourself below it opens the board for his own picture", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const tests = () => e.asked.filter(([op]) => op === "hands.test").map(([, p]) => !!p.picture);
  const e = await env(t, (op, p) => op === "hands.test" && p.picture ? { ...p, pretend: ["close"] } : p, r => r(), l => {
    const { onEvent } = l;
    l.onEvent = heard => onEvent.call(l, m => { if (m.event === "hands.end") m = { ...m, chosen: tests().length === 1 ? "own" : "close" }; heard(m); });
    return l;
  });
  await e.call("hands.test", { tests: ["still"] });
  const photo = (await e.over()).table.drawings.find(d => d.name === "still");
  assert.deepEqual([photo.way, photo.ok, photo.planned, photo.seconds <= 25.5, photo.lines >= 70, photo.bright >= 80], ["sketch", true, 100, true, true, true], JSON.stringify(photo));
  for (let i = 0; i < 400 && tests().length < 2; i++) await wait(20);
  assert.deepEqual(tests(), [false, true]);
  assert.equal((await e.over()).runs.length, 1, "he only closed it: nothing was drawn");
});
});
