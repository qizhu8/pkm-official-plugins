// The test of mouse and keyboard: the plugin's side of it on the fake desktop (what it measures there: helper core/hands.rs), and that
// tasks use what was measured. On real Windows only the user starts it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bin, setup, skip } from "./support/session.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
/** `asked`: what the helper was told. */
async function env(t, change = (_op, p) => p, answer = r => r(), more = l => l) {
  const asked = [], e = await setup(t, [() => ({ name: "done", arguments: { status: "done", summary: "" } })], { timing: { handsAskMs: 0 }, wrap: l => { const { request } = l; l.request = (op, p, ms) => { asked.push([op, p]); return answer(() => request(op, change(op, p), ms), op); }; return more(l); } });
  const call = method => e.host.call("pkm.desktop", method, {});
  const over = async () => { for (let i = 0; i < 2400; i++, await wait(50)) { const s = await call("hands.get"); if (!s.running) return s; } throw new Error("the test does not end"); };
  return { ...e, asked, call, over };
}

// Each has a helper and a fake desktop of its own, and mostly waits.
describe("mouse and keyboard", { concurrency: true }, () => {
test("he starts it with one click, its table is kept, and the next task uses the pace that was measured", { skip, timeout: 180_000 }, async t => {
  const e = await env(t);
  assert.deepEqual([(await e.call("hands.get")).table, (await e.call("hands.get")).possible], [null, true]);
  await e.call("hands.test");
  assert.match((await e.call("hands.get")).running, /test window| of 10 · /i);
  await assert.rejects(e.start("Something else"), /tests mouse and keyboard just now/);
  const { table, failed } = await e.over();
  assert.equal(failed, null);
  assert.deepEqual([table.done, table.drawings.map(d => [d.name, d.lost]), table.kinds.wrong, table.text.wrong, table.down, table.screens[0].hits.within1], [true, [["basic", 0], ["signature", 0]], [], 0, [], 20], JSON.stringify(table));
  assert.ok(table.pops.hit <= table.pops.of && table.pops.stages.length >= 5 && table.packet.of === 3, JSON.stringify([table.pops, table.packet]));
  assert.equal(e.asked.some(([op]) => op === "observe" || op === "card"), false, "no picture, no question");
  assert.equal(e.model.state?.seen?.length ?? 0, 0, "no model");
  const { taskId } = await e.start("Look once");
  await e.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow" });
  await e.until(taskId, x => x.state === "done");
  assert.deepEqual(e.asked.findLast(([op]) => op === "session.begin")[1].pace, table.pace);
  // The next test begins with what is known and draws something else; the same number draws the same, and the rest of the table stays.
  await e.call("hands.test");
  const second = (await e.over()).table, known = e.asked.findLast(([op]) => op === "hands.test")[1].known;
  assert.deepEqual([known.point, known.character, typeof known.seconds.text, typeof known.even], [undefined, table.pace.characterUs, "number", "number"], "at full speed first, whatever was needed before");
  await e.host.call("pkm.desktop", "hands.test", { seed: table.seed });
  const third = (await e.over()).table;
  assert.deepEqual([third.seed, third.drawings.map(d => d.points), third.text], [table.seed, table.drawings.map(d => d.points), second.text]);
});

test("stopped in the middle it says so, and does not take the place of a whole one", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const e = await env(t);
  await e.call("hands.test");
  for (let i = 0; i < 200 && !e.asked.some(([op]) => op === "hands.test"); i++) await wait(20);
  await wait(300);
  await e.call("hands.stop");
  const s = await e.over();
  assert.match(s.failed, /The test stopped because you used/);
  assert.equal(s.table, null, "not a table to work with");
  assert.deepEqual([s.last.done, s.last.down], [false, []]);
});

// How one that prints rubbish, hangs or is only slow is told apart: helper core/apart.rs.
test("a test window that ends at once: he gets his numbers in the second way, and what is known of the first is in what he copies", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const script = "echo 'native error 0xC0000005 in user32.dll' >&2; exit 5", known = { step: "place", exitCode: 5, running: false, errors: ["native error 0xC0000005 in user32.dll"] };
  const e = await env(t, (op, p) => op === "hands.test" ? { ...p, pretend: script } : p);
  await e.call("hands.test");
  const { table, failed, last } = await e.over();
  assert.deepEqual([failed, last, table.done], [null, null, true]);
  for (const [k, v] of Object.entries(known)) assert.deepEqual(table.apart[k], v, k);
  assert.equal(table.about.screens[0].scale, 1);
});

test("when nothing works he reads what happened and what he can do, and the last whole table stays", { skip: skip || !bin, timeout: 180_000 }, async t => {
  let how = null;
  const e = await env(t, undefined, async (r, op) => op === "hands.test" && how ? how() : r());
  await e.call("hands.test");
  const whole = (await e.over()).table;
  for (const [result, said] of [[() => ({ done: false, code: "window", why: "window: it ended", at: 1, seconds: 0.3 }), /Windows closed its test window.*Try again.*Copy result/s], [() => { throw new Error("the desktop helper exited: code 0xC0000005"); }, /desktop program ended in the middle/]]) {
    how = result;
    await e.call("hands.test");
    const s = await e.over();
    assert.match(s.failed, said);
    assert.doesNotMatch(s.failed, /0x|exited|window: /);
    assert.deepEqual(s.table, whole);
    assert.match(s.last.why, /it ended|0xC0000005/);
  }
});

test("a picture he takes is drawn and gone: no model, no table, nothing of it kept; Stop ends it while he still chooses", { skip: skip || !bin, timeout: 120_000 }, async t => {
  let clicks = ["take", "way:outlines", "draw", "close"];
  const e = await env(t, (op, p) => op === "hands.test" ? { ...p, pretend: clicks } : p), draw = () => e.host.call("pkm.desktop", "hands.test", { picture: true });
  await draw();
  assert.match((await e.call("hands.get")).running, /test window|picture/i);
  const s = await e.over();
  assert.deepEqual([s.failed, s.table, s.last, e.model.state?.seen?.length ?? 0], [null, null, null, 0]);
  const asked = e.asked.filter(([op]) => op === "hands.test").at(-1)[1];
  assert.deepEqual([asked.picture, asked.words.picture.takeIt, e.asked.some(([op]) => op === "observe")], [true, "Take it", false]);
  clicks = ["take"];
  await draw();
  for (let i = 0; i < 400 && !/How should/.test((await e.call("hands.get")).running ?? ""); i++) await wait(20);
  await e.call("hands.stop");
  assert.equal((await e.over()).failed, null, "he ended it himself: no error");
});

test("the photo is sketched and its table kept; Take one yourself below it opens the board for his own picture", { skip: skip || !bin, timeout: 120_000 }, async t => {
  const tests = () => e.asked.filter(([op]) => op === "hands.test").map(([, p]) => !!p.picture);
  const e = await env(t, (op, p) => op === "hands.test" && p.picture ? { ...p, pretend: ["close"] } : p, r => r(), l => {
    const { onEvent } = l;
    l.onEvent = heard => onEvent.call(l, m => { if (m.event === "hands.end") m = { ...m, chosen: tests().length === 1 ? "own" : "close" }; heard(m); });
    return l;
  });
  await e.host.call("pkm.desktop", "hands.test", { everything: true });
  const photo = (await e.over()).table.drawings.find(d => d.name === "still");
  assert.deepEqual([photo.way, photo.ok, photo.planned, photo.seconds <= 25.5, photo.lines >= 70, photo.bright >= 80], ["sketch", true, 100, true, true, true], JSON.stringify(photo));
  for (let i = 0; i < 400 && tests().length < 2; i++) await wait(20);
  assert.deepEqual(tests(), [false, true]);
  assert.equal((await e.over()).table.drawings.length, 4, "his own picture leaves the table as it was");
});
});
