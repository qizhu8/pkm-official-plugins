// Reading aloud what the user clicked: at once, never twice, paused and stopped. No sound, no clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Aloud, Windows } from "../dist/index.js";

test("never twice: the next way is tried only when nothing was heard", async () => {
  for (const [first, want] of [["not-here", ["second"]], ["unknown", []], ["done", []], [new Error("no voice"), ["second"]]]) {
    const said = [], a = new Aloud({ changed: () => {}, outputs: () => [{ id: "one", play: async () => { if (first instanceof Error) throw first; return first; } }, { id: "two", play: async () => { said.push("second"); return "done"; } }] });
    await a.read(["A."], "en");
    assert.deepEqual([said, a.problem], [want, null], String(first));
  }
  const a = new Aloud({ changed: () => {}, outputs: () => [] });
  assert.equal(await a.read(["A."], "en"), "nowhere"); assert.equal(a.problem, "nowhere");
});

test("at once, over the one before; Stop ends it", async () => {
  const a = new Aloud({ changed: () => {}, outputs: () => [{ id: "here", play: (_s, { signal }) => new Promise(r => signal.addEventListener("abort", () => r("stopped"))) }] });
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
