// The test of mouse and keyboard: the plugin's side of it on the fake desktop (what it measures there: helper core/hands.rs), and that
// tasks use what was measured. On real Windows only the user starts it.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bin, setup, skip } from "./support/session.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
/** `asked`: what the helper was told. */
async function env(t, change = (_op, p) => p, answer = r => r()) {
  const asked = [], e = await setup(t, [() => ({ name: "done", arguments: { status: "done", summary: "" } })], { timing: { handsAskMs: 0 }, wrap: l => { const { request } = l; l.request = (op, p, ms) => { asked.push([op, p]); return answer(() => request(op, change(op, p), ms), op); }; return l; } });
  const call = method => e.host.call("pkm.desktop", method, {});
  const over = async () => { for (let i = 0; i < 1200; i++, await wait(50)) { const s = await call("hands.get"); if (!s.running) return s; } throw new Error("the test does not end"); };
  return { ...e, asked, call, over };
}

// Each has a helper and a fake desktop of its own, and mostly waits.
describe("mouse and keyboard", { concurrency: true }, () => {
test("he starts it with one click, its table is kept, and the next task uses the pace that was measured", { skip, timeout: 90_000 }, async t => {
  const e = await env(t);
  assert.deepEqual([(await e.call("hands.get")).table, (await e.call("hands.get")).possible], [null, true]);
  await e.call("hands.test");
  assert.match((await e.call("hands.get")).running, /test window|leave them alone|line|Clicks/i);
  await assert.rejects(e.start("Something else"), /tests mouse and keyboard just now/);
  const { table, failed } = await e.over();
  assert.equal(failed, null);
  assert.deepEqual([table.done, table.long.lost, table.long.whole, table.kinds.wrong, table.text.wrong, table.down, table.screens[0].hits.within1], [true, 0, true, [], 0, [], 40], JSON.stringify(table));
  assert.equal(e.asked.some(([op]) => op === "observe" || op === "card"), false, "no picture, no question");
  assert.equal(e.model.state?.seen?.length ?? 0, 0, "no model");
  const { taskId } = await e.start("Look once");
  await e.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow" });
  await e.until(taskId, x => x.state === "done");
  assert.deepEqual(e.asked.findLast(([op]) => op === "session.begin")[1].pace, table.pace);
});

test("stopped in the middle it says so, and does not take the place of a whole one", { skip: skip || !bin, timeout: 60_000 }, async t => {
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
test("a test window that ends at once: he gets his numbers in the second way, and what is known of the first is in what he copies", { skip: skip || !bin, timeout: 60_000 }, async t => {
  const script = "echo 'native error 0xC0000005 in user32.dll' >&2; exit 5", known = { step: "place", exitCode: 5, running: false, errors: ["native error 0xC0000005 in user32.dll"] };
  const e = await env(t, (op, p) => op === "hands.test" ? { ...p, pretend: script } : p);
  await e.call("hands.test");
  const { table, failed, last } = await e.over();
  assert.deepEqual([failed, last, table.done], [null, null, true]);
  for (const [k, v] of Object.entries(known)) assert.deepEqual(table.apart[k], v, k);
  assert.equal(table.about.screens[0].scale, 1);
});

test("when nothing works he reads what happened and what he can do, and the last whole table stays", { skip: skip || !bin, timeout: 90_000 }, async t => {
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
});
