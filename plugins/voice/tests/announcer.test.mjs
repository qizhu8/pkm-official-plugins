// When and where PKM speaks: joined, not in quiet hours or a call, never twice, stopped and silenced. No sound, no clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Announcer, Windows, within } from "../dist/index.js";

function clock() {
  let now = 1_000_000, next = 1;
  const due = new Map();
  const settle = async () => { for (let i = 0; i < 20; i++) await null; await new Promise(r => setImmediate(r)); };
  return { now: () => now, set: (work, ms) => { due.set(next, { at: now + ms, work }); return next++; }, clear: t => due.delete(t),
    async pass(ms) { const end = now + ms; for (;;) { const d = [...due].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!d) break; due.delete(d[0]); now = Math.max(now, d[1].at); d[1].work(); await settle(); } now = end; await settle(); } };
}
function setup({ manners = {}, outputs, inCall = false, minute = 12 * 60 } = {}) {
  const c = clock(), said = [], state = { manners: { on: true, silent: false, quiet: null, ...manners }, inCall, minute };
  const speaker = { id: "here", play: async (s, { at }) => { for (let i = 0; i < s.sentences.length; i++) { at(i); said.push(s.sentences[i]); } return "done"; } };
  const a = new Announcer({ manners: () => state.manners, outputs: () => outputs?.(said) ?? [speaker], inCall: async () => state.inCall, changed: () => {}, now: c.now, minutes: () => state.minute, timers: c });
  const item = (kind, name, more = {}) => ({ kind, key: `${kind}:${name}`, name, lang: "en", at: c.now(), ...more });
  return { a, c, said, state, item };
}

test("off until switched on; what comes together is one sentence; the same thing is said once", async () => {
  const { a, c, said, state, item } = setup({ manners: { on: false } });
  assert.equal(a.add(item("done", "A")), "off");
  state.manners.on = true;
  for (const n of ["A", "B", "C"]) assert.equal(a.add(item("done", n)), "queued");
  assert.equal(a.add(item("done", "A")), "known");
  await c.pass(1000);
  assert.deepEqual(said, [], "it waits a moment for others");
  await c.pass(1000);
  assert.deepEqual(said, ["Three tasks are finished."]);
  await c.pass(11 * 60_000);
  assert.equal(a.add(item("done", "A")), "queued");
});

test("quiet hours, Silence, and a question that was answered in time", async () => {
  assert.ok(within({ from: "22:00", to: "08:00" }, 23 * 60) && within({ from: "22:00", to: "08:00" }, 7 * 60) && !within({ from: "22:00", to: "08:00" }, 8 * 60) && within({ from: "12:00", to: "13:00" }, 720));
  const { a, c, said, state, item } = setup({ manners: { quiet: { from: "22:00", to: "08:00" } }, minute: 23 * 60 });
  assert.equal(a.add(item("needs", "N")), "quiet");
  state.minute = 9 * 60;
  await c.pass(60_000);
  assert.deepEqual(said, [], "nothing is said later");
  a.add(item("needs", "N2")); a.drop("needs:N2");
  await c.pass(3000);
  assert.deepEqual(said, []);
  a.add(item("done", "D")); a.silence(); state.manners.silent = true;
  await c.pass(3000);
  assert.deepEqual([said.length, a.add(item("done", "E"))], [0, "silent"]);
});

test("in a call it waits; what got old is dropped", async () => {
  const { a, c, said, state, item } = setup({ inCall: true });
  a.add(item("done", "A")); a.add(item("needs", "Q", { text: "Go on?" }));
  await c.pass(6 * 60_000);
  assert.deepEqual(said, []);
  state.inCall = false;
  await c.pass(20_000);
  assert.deepEqual(said, ["Q asks: Go on?"], "a finished task is no news after five minutes, a question still is");
});

test("never twice: the next way is tried only when nothing was heard", async () => {
  for (const [first, want] of [["not-here", ["second"]], ["unknown", []], ["done", []], [new Error("no voice"), ["second"]]]) {
    const { a, c, said, item } = setup({ outputs: said => [{ id: "one", play: async () => { if (first instanceof Error) throw first; return first; } }, { id: "two", play: async () => { said.push("second"); return "done"; } }] });
    a.add(item("done", "A"));
    await c.pass(3000);
    assert.deepEqual(said, want, String(first));
    assert.equal(a.problem, null);
  }
  const { a, c, item } = setup({ outputs: () => [] });
  a.add(item("done", "A"));
  await c.pass(3000);
  assert.equal(a.problem, "nowhere");
});

test("reading: at once, in quiet hours too, over an announcement; Stop ends it", async () => {
  const { a, state } = setup({ manners: { on: false, silent: true, quiet: { from: "00:00", to: "23:59" } }, outputs: said => [{ id: "here", play: (s, { signal }) => new Promise(r => { said.push(s.sentences[0]); signal.addEventListener("abort", () => r("stopped")); }) }] });
  void state;
  const first = a.read(["one"], "en"), second = a.read(["two"], "en");
  assert.equal(await first, "stopped");
  while (a.now?.text !== "two") await new Promise(r => setImmediate(r));
  a.stop();
  assert.equal(await second, "stopped");
  assert.equal(a.now, null);
});

test("windows: one gets the words, sound needs a click, a silent one is passed over", async () => {
  const sent = [], missing = [], w = new Windows((topic, p) => sent.push(p), { can: l => l === "zh" || l === "en", missing: l => missing.push(l), wav: async t => `wav:${t}`, speed: () => 1, volume: () => 1 }, { take: 60, start: 80, silent: 120 });
  const play = (sentences, more = {}) => { const abort = new AbortController(), at = []; let gate = null; return { at, abort, gate: g => { gate = g; }, ended: w.play({ id: "s1", sentences, lang: "en", kind: "announcement", keys: [], ...more }, { signal: abort.signal, at: i => at.push(i), paused: () => gate }) }; };
  // Nobody there.
  assert.equal(await play(["Hello."]).ended, "not-here");
  // Two windows: only the first gets it, and hears the end.
  let p = play(["Hello.", "你好。"]);
  assert.deepEqual(w.take("s1", "a", { audio: true, langs: [] }), { taken: true });
  assert.deepEqual(w.take("s1", "b", { audio: true, langs: [] }), { taken: false, why: "gone" });
  assert.equal(await w.piece("s1", "b", 0), null);
  assert.deepEqual(await w.piece("s1", "a", 1), { index: 1, text: "你好。", lang: "zh", speed: 1, volume: 1, wav: "wav:你好。", last: true });
  for (const [s, i] of [["started", 0], ["done", 0], ["started", 1], ["done", 1]]) w.report("s1", "a", s, i);
  assert.equal(await p.ended, "done");
  assert.deepEqual(p.at, [0, 1]);
  // No click yet, no voice of its own: refused, and the page can say why.
  p = play(["Hello."]);
  assert.equal(w.take("s1", "a", { audio: false, langs: ["fr-FR"] }).why, "click");
  assert.equal(await p.ended, "not-here");
  assert.equal(w.needsClick, true);
  // Its own voice speaks the language: words, no sound.
  p = play(["Hello."]);
  assert.equal(w.take("s1", "a", { audio: false, langs: ["en-US"] }).taken, true);
  assert.equal((await w.piece("s1", "a", 0)).wav, undefined);
  // A sentence nobody there can read is left out and told; the rest is said. An older PKM window has its own voices only for
  // Chinese and English: for French it could take one that sends the text away.
  const other = play(["Hello.", "La réunion est à trois heures.", "你好。"]);
  assert.equal(w.take("s1", "a", { audio: true, langs: ["fr-FR"] }).taken, true);
  assert.deepEqual([(await w.piece("s1", "a", 1)).text, (await w.piece("s1", "a", 1)).last, missing], ["你好。", true, ["fr"]]);
  for (const i of [0, 1]) { w.report("s1", "a", "started", i); w.report("s1", "a", "done", i); }
  assert.deepEqual([await other.ended, other.at], ["done", [0, 2]]);
  const french = play(["La réunion est à trois heures."]);
  assert.equal(w.take("s1", "a", { audio: true, langs: ["fr-FR"], any: true }).taken, true);
  assert.deepEqual([(await w.piece("s1", "a", 0)).lang, (await w.piece("s1", "a", 0)).wav], ["fr", undefined]);
  french.abort.abort(); await french.ended;
  p = play(["Hello."]);
  w.take("s1", "a", { audio: false, langs: ["en-US"] });
  // It never starts: another way may try. It started and went away: nobody repeats it.
  assert.equal(await p.ended, "not-here");
  p = play(["Hello."]);
  w.take("s1", "a", { audio: true, langs: [] }); w.report("s1", "a", "started", 0);
  assert.equal(await p.ended, "unknown");
  assert.equal(w.take("s1", "late", { audio: true, langs: [] }).taken, false);
  // Stop reaches the window.
  p = play(["Hello."]);
  w.take("s1", "a", { audio: true, langs: [] }); w.report("s1", "a", "started", 0);
  p.abort.abort();
  assert.equal(await p.ended, "stopped");
  assert.equal(sent.at(-1).op, "stop");
});
