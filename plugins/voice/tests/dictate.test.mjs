// Dictation without sound: no sentence is lost however slow the recognizer is, the end needs no pause, the language changes on the way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Dictation, Gain, Listener, WINDOW } from "../dist/index.js";

const wait = ms => new Promise(r => setTimeout(r, ms));
const windows = (value, seconds) => Array.from({ length: Math.round(seconds * 16_000 / WINDOW) }, () => new Float32Array(WINDOW).fill(value));

test("a paragraph with three pauses of two seconds, read by a slow recognizer in one go: every sentence once, in order; the last one without a pause", async () => {
  const out = [], heard = new Listener({ voice: w => w[0] > 0, on: e => out.push(e), recognize: async s => { const n = s[Math.floor(s.length / 2)]; await wait(15); return { text: `Sentence number ${Math.round(n * 10)} is here.` }; } });
  for (const [i, value] of [0.1, 0.2, 0.3, 0.4].entries()) for (const w of [...windows(value, 2), ...i < 3 ? windows(0, 2) : []]) heard.push(w);
  await heard.flush();
  assert.deepEqual(out.filter(e => e.ev === "final").map(e => e.text), [1, 2, 3, 4].map(n => `Sentence number ${n} is here.`));
  let open = 0;
  for (const e of out) { if (e.ev === "start") assert.equal(open++, 0, "a sentence begins after the one before has its text"); if (e.ev === "final") open--; }
  await heard.flush();
  assert.equal(out.filter(e => e.ev === "final").length, 4, "the end of silence is nothing");
});

/** A pretend recognizer process. `load`: how long it takes to be there. */
function ear({ load = 0, fails = false } = {}) {
  const w = { got: [], langs: [], closed: 0 };
  w.tool = { start: async () => { await wait(load); if (fails) throw new Error("no memory"); }, listen: on => { w.on = on; return { push: p => w.got.push(p.length), language: l => w.langs.push(l), flush: () => setTimeout(() => { on({ ev: "final", text: "the last words" }); on({ ev: "flushed" }); }, 5), close: () => w.closed++ }; } };
  return w;
}

test("sound from before the model was there is read; pieces in order; of a growing sentence the last state; the end gives the last words", async () => {
  const w = ear({ load: 30 }), ended = [], d = new Dictation(w.tool, "zh", () => ended.push(1));
  d.push(0, Buffer.alloc(2)); d.push(1, Buffer.alloc(4)); d.push(5, Buffer.alloc(18));
  assert.equal(d.listening, false);
  await wait(60);
  assert.equal(d.listening, true);
  d.push(2, Buffer.alloc(6));
  assert.deepEqual([w.got, w.langs], [[2, 4, 6], ["zh"]]);
  w.on({ ev: "start" }); w.on({ ev: "partial", text: "a" }); w.on({ ev: "partial", text: "a b" });
  assert.deepEqual(d.push(3, Buffer.alloc(0)), [{ ev: "speech" }, { ev: "partial", text: "a b" }]);
  w.on({ ev: "partial", text: "a b c" }); w.on({ ev: "final", text: "A b c." }); w.on({ ev: "partial", text: "d" });
  d.expect("en");
  assert.deepEqual(d.push(4, Buffer.alloc(0)), [{ ev: "final", text: "A b c." }, { ev: "partial", text: "d" }]);
  assert.deepEqual(await d.close(), [{ ev: "final", text: "the last words" }]);
  assert.deepEqual([w.langs, w.closed, ended.length], [["zh", "en", "auto"], 1, 1]);
  assert.deepEqual(await d.close(), []);
});

test("a model that does not start says so; a page that is gone ends it", async () => {
  const lines = [], bad = new Dictation(ear({ fails: true }).tool, "auto", () => {}, l => lines.push(l));
  await wait(10);
  assert.deepEqual(bad.push(0, Buffer.alloc(2)), [{ ev: "problem", reason: "engine" }]);
  assert.match(lines[0], /no memory/);
  bad.end();
  const w = ear(), left = new Dictation(w.tool, "auto", () => {}, () => {}, 30);
  await wait(80);
  assert.deepEqual([left.over, w.closed], [true, 1]);
});

test("a quiet voice is made louder, a normal one and the empty room are not, and a sudden loud one is not cut", () => {
  const tone = db => { const b = Buffer.alloc(2400), a = 10 ** (db / 20) * 32768 * Math.SQRT2; for (let i = 0; i < 1200; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(a * Math.sin(i / 3)))), i * 2); return b; };
  const level = b => { let s = 0; for (let i = 0; i < b.length; i += 2) s += b.readInt16LE(i) ** 2; return 10 * Math.log10(s / (b.length / 2) / 32768 ** 2); };
  const run = (g, db, seconds) => { let last; for (let i = 0; i < seconds * 13; i++) last = level(g.apply(tone(db))); return Math.round(last); };
  const g = new Gain();
  const empty = run(g, -75, 5);
  assert.ok(empty < -55, `the room stays quiet: ${empty}`);
  assert.ok(run(g, -58, 3) > -32);
  assert.ok(run(g, -12, 0.2) <= -11, "loud: at once without gain");
  assert.equal(run(new Gain(), -20, 1), -20);
});
