// His other computer listens and speaks: two of PKM's Voice, with a pretend Portal between them (kernel.e2e.test.mjs has a real one).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import plugin, { connect, Far, fromAdpcm, Lend, Owner, toAdpcm } from "../dist/index.js";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-far-")), wait = ms => new Promise(r => setTimeout(r, ms));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const until = async (what, check, ms = 4000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await wait(5); } };
const tone = (ms, rate = 16_000) => { const pcm = Buffer.alloc(rate * ms / 1000 * 2); for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 6) * 6000), i * 2); return pcm; };
let count = 0;
/** One computer that lends, one that asks; `net` is what lies between them. */
async function pair(t, { key, times } = {}) {
  const dir = path.join(scratch, String(++count)), net = { down: false, delay: 0, seen: [], hang: false }, heard = [], wrote = [], woken = [], hushed = [], changes = [];
  const there = { text: "把 PKM 的 debug 端口改成 8123。", ms: 5, say: async (_text, on) => { for (let i = 0; i < 5; i++) { await wait(5); on(tone(200, 24_000), 24_000); } return null; } };
  const lend = new Lend(dir, {
    allowed: () => there.off !== true, can: async () => ({ ear: true, tidy: true, voice: { name: "Mia", languages: ["zh", "en"] }, card: true }),
    better: () => ({ ...(there.engine ? { engine: there.engine } : {}), start: () => woken.push("ear"), read: async (pcm, first, ms, terms) => { heard.push({ pcm, first, ms, terms }); await wait(there.ms); return there.text ? { ...first, text: there.text, sure: 0 } : null; } }),
    tidy: () => ({ start: () => woken.push("tidy"), clean: async (text, _ms, _terms, wishes) => { wrote.push({ text, wishes }); return text; } }),
    wakeVoice: () => woken.push("voice"), awake: () => woken.push("awake"), asleep: () => woken.push("asleep"), speak: (text, how, _group, on) => { there.how = how; return there.say(text, on); }, hush: g => hushed.push(g),
  });
  const ctx = { log: { warn() {}, info() {} }, call: async (_c, method, p) => {
    assert.equal(method, "plugin.call"); assert.equal(p.tool, "voice_far");
    net.seen.push(p.arguments);
    if (net.hang) await new Promise(() => {});
    if (net.down) throw new Error("PEER_UNAVAILABLE");
    if (net.delay) await wait(net.delay);
    const r = await lend.answer("pc", JSON.parse(JSON.stringify(p.arguments)));
    return { result: { content: [{ type: "text", text: JSON.stringify(r) }] } };
  } };
  const far = new Far({ hostId: "server", alias: "A6000", key: key ?? new Owner(dir).public, voice: true }, ctx, () => changes.push(far.up), { answer: 300, again: 60, keep: 100, sound: 1900, ...times });
  t.after(() => far.close());
  return { far, net, there, heard, wrote, woken, hushed, changes, dir };
}

test("a finished sentence is read again there, with the names and wishes of here; in between nobody can read it", async t => {
  const w = await pair(t);
  w.far.need(1); await until("it", () => w.far.up); await until("its models", () => w.woken.includes("tidy"));
  assert.ok(!w.woken.includes("voice"), "a dictation needs no voice");
  const pcm = tone(2000), r = await w.far.read(pcm, { text: "把 PPM 的 dbu 端口", lang: "zh", sure: 1 }, ["Tone study"], "No full stop.", 1500);
  assert.deepEqual(r, { text: "把 PKM 的 debug 端口改成 8123。", lang: "zh", sure: 0 });
  assert.equal(w.heard[0].pcm.length, pcm.length); assert.deepEqual(w.heard[0].pcm, fromAdpcm(toAdpcm(pcm)));
  assert.ok(w.heard[0].terms.all.includes("Tone study")); assert.equal(w.wrote[0].wishes, "No full stop.");
  assert.doesNotMatch(JSON.stringify(w.net.seen), /PPM 的|Tone study|full stop/, "all of it is sealed");
  assert.equal(fs.statSync(path.join(w.dir, "far.key")).mode & 0o077, 0);
  w.far.need(-1); await until("the end there", () => w.woken.includes("asleep"));
});

test("a long sentence goes in parts that Portal takes", async t => {
  const w = await pair(t);
  await w.far.look();
  const r = await w.far.read(tone(50_000), { text: "long" }, [], "", 1500);
  assert.equal(r.text, w.there.text); assert.equal(w.heard.length, 1); assert.equal(w.heard[0].pcm.length, 50 * 32_000);
  assert.ok(w.net.seen.length > 3 && w.net.seen.every(a => JSON.stringify(a).length < 200_000));
});

test("no answer, or gone in the middle: this computer's text counts, the next sentence does not wait, and it comes back by itself", async t => {
  const w = await pair(t);
  w.far.need(1); await until("it", () => w.far.up);
  w.net.hang = true;
  let from = Date.now();
  assert.equal(await w.far.read(tone(500), { text: "one" }, [], "", 400), null);
  assert.ok(Date.now() - from < 700); assert.equal(w.far.up, false);
  from = Date.now(); assert.equal(await w.far.read(tone(500), { text: "two" }, [], "", 1500), null); assert.ok(Date.now() - from < 50, "at once");
  w.net.hang = false;
  await until("it again", () => w.far.up);
  assert.equal((await w.far.read(tone(500), { text: "three" }, [], "", 1500)).text, w.there.text);
  assert.deepEqual(w.changes.filter((up, i) => up !== w.changes[i - 1]), [true, false, true]);
  w.there.off = true; await until("the switch there", () => !w.far.up);
});

test("how long he waits before the first sentence: as that computer says, or about as long as usual when it is an older PKM", async t => {
  const w = await pair(t, { times: { over: 80, rest: 200, keep: 10_000 } });
  w.there.engine = { left: 2500 };
  await w.far.soonHeard();
  assert.ok(w.far.left > 2000 && w.far.left <= 2500, String(w.far.left));
  w.there.engine.left = 0; await w.far.wake();
  assert.equal(w.far.left, 0);
  // An older one does not say it.
  const old = await pair(t, { times: { over: 80, rest: 200, keep: 10_000 } });
  old.far.need(1); await until("it is woken", () => old.far.left > 6000);
  assert.ok((await old.far.hear(tone(1000), "", [], "", 1500, { live: false, answer: false })).text);
  assert.equal(old.far.left, 0, "it has just read one");
  old.far.need(-1); await wait(20); old.far.need(1); await wait(40);
  assert.equal(old.far.left, 0, "its models are still there");
  old.far.need(-1); await wait(120); old.far.need(1);
  await until("they load again", () => old.far.left > 6000);
});

test("another key than at his click: nothing is sent", async t => {
  const w = await pair(t, { key: connect(new Owner(path.join(scratch, "other")).public).asker });
  await w.far.look();
  assert.deepEqual([w.far.up, w.far.changed], [false, true]);
  assert.equal(await w.far.read(tone(500), { text: "secret" }, [], "", 300), null);
  await w.far.wake();
  assert.ok(w.net.seen.every(a => a.op === "look"));
});

test("its voice comes in pieces, is stopped at once, and what is missing is said here", async t => {
  const w = await pair(t), parts = [], on = (pcm, rate) => parts.push({ pcm, rate });
  await w.far.look();
  assert.ok(w.far.speaks("zh") && !w.far.speaks("ko"));
  assert.equal(await w.far.stream("好的，我看一下。", "g", { speed: 1.2, lang: "zh" }, on), null);
  assert.equal(parts.reduce((n, p) => n + p.pcm.length, 0), 5 * 9600); assert.equal(parts[0].rate, 24_000); assert.equal(w.there.how.speed, 1.2);
  // Busy there: this computer's voice.
  w.there.say = async text => ({ text, why: "busy" });
  assert.deepEqual(await w.far.stream("Hello there.", "g", { speed: 1, lang: "en" }, on), { text: "Hello there.", why: "busy" });
  // The connection breaks in the middle.
  w.there.say = async (_t, on) => { on(tone(3500, 24_000), 24_000); await wait(200); return null; };
  const left = await w.far.stream("The report is ready, and the three open questions are at the end of it, with the names.", "g", { speed: 1, lang: "en" }, () => { w.net.down = true; });
  assert.equal(left.away, true); assert.ok(left.text.length > 10 && left.text.length < 80, left.text); assert.equal(w.far.up, false);
  w.net.down = false; await w.far.look();
  w.there.say = () => new Promise(() => {});
  const stopped = w.far.stream("A long one.", "g", { speed: 1, lang: "en" }, on);
  await wait(30); w.far.hush("g");
  assert.equal(await stopped, null); await until("the end there", () => w.hushed.length);
});

test("only PKM on his own machines gets in, through Portal", async () => {
  for (const [args, actor] of [[{ op: "look" }, "mcp:external"], [{ op: "look", portalPeer: { hostId: "x", ownership: "mine" } }, "plugin:other"], [{ op: "look", portalPeer: { hostId: "x", ownership: "other" } }, "plugin:pkm.portal-network"]]) {
    const r = await plugin.tools.voice_far(args, {}, { actor });
    assert.equal(r.isError, true); assert.match(r.content[0].text, /refused/);
  }
});
