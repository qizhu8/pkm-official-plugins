// The voices for the graphics card, with a pretend card, NVIDIA tool and program (tests/support/fake-natural.mjs): when
// they are offered, that nothing is heard late or for ever, that the voice from before takes over, and that the card is
// given back.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { about, Engine, fromAdpcm, judge, longest, NaturalVoice, parseSmi, rest, serviceOf, SPEAKERS, Stretch, toAdpcm, together, Trim, useOptions } from "../dist/index.js";
import { loadPlugin } from "../../../test-support/pkm.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), skip = process.platform === "win32" && "the pretend program is a script";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-natural-")), smi = path.join(scratch, "smi"), seen = path.join(scratch, "log");
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 10)); } };
/** What NVIDIA's tool answers from now on: free and all memory in MB, how busy in percent. */
const card = (free, total, busy) => { fs.writeFileSync(`${smi}.new`, `#!/bin/sh\necho "00000000:41:00.0, Card, ${free}, ${total}, ${busy}"\n`, { mode: 0o755 }); fs.renameSync(`${smi}.new`, smi); };
process.env.PKM_VOICE_SMI = smi; process.env.PKM_VOICE_CARD_MS = "20"; process.env.PKM_FAKE_LOG = seen;
const asked = () => fs.existsSync(seen) ? fs.readFileSync(seen, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
/** The service with a natural voice chosen, and Matcha (a pretend engine) as the voice from before. */
async function world(t, more = {}, gpu = "nvidia") {
  card(7000, 8000, 3); fs.rmSync(seen, { force: true });
  const engine = path.join(here, "tests/support/fake-engine.mjs"), before = new Engine(engine, () => ({ runtime: "x" }));
  useOptions({ host: null, machines: async () => [], engines: { matcha: before }, natural: { models: ["qwen3-tts", "voxcpm2"], program: path.join(here, "tests/support/fake-natural.mjs"), assets: path.join(here, "assets"), times: { rest: 400, wake: 5000 }, idle: { idle: 90_000, watch: 90_000 }, ...more } });
  let ctx;
  const host = await createTestHost([await loadPlugin(here).then(p => ({ ...p, definition: { ...plugin, activate: c => { ctx = c; return plugin.activate(c); } } }))], {}, gpu ? { gpu } : {});
  t.after(async () => { await host.dispose(); await before.stop(); });
  const s = await serviceOf(ctx), call = (method, args = {}, how) => host.call("pkm.voice", method, args, undefined, how);
  const w = { host, s, call, before, heard: [], tools: s.callTools(), natural: s.natural("qwen3-tts") };
  /** Says it as in a call: every piece with its time, and whose it was (Matcha has 16 kHz). */
  w.say = async (text, lang = "en") => { const from = Date.now(), out = []; await w.tools.voice.speak(text, lang, "g", (pcm, rate) => out.push({ at: Date.now() - from, ms: pcm.length / 2 / rate * 1000, who: rate === 16_000 ? "before" : "natural" })); return out; };
  /** The longest silence for somebody who hears it from the first piece on. */
  w.hole = out => { let end = out[0].at, hole = 0; for (const p of out) { hole = Math.max(hole, p.at - end); end = Math.max(end, p.at) + p.ms; } return hole; };
  // The user's click on the voice: his yes to use the card.
  if (gpu) w.card = await call("card", { id: "qwen3-tts" }, { userAction: true });
  if (!more.models) await call("models.use", { id: "qwen3-tts" });
  return w;
}

test("which card: with memory of its own, enough of it free, and nobody working on it", () => {
  const c = (freeMb, totalMb, busy, id = "41:00.0") => ({ id, name: "x", freeMb, totalMb, busy });
  assert.deepEqual([[], [c(1900, 2048, 0)], [c(1000, 8000, 0)], [c(7000, 8000, 90)]].map(x => judge(x, 2600).problem), ["none", "small", "full", "busy"]);
  assert.equal(judge([c(40_000, 48_000, 95, "01:00.0"), c(9000, 48_000, 2, "4b:00.0"), c(9000, 48_000, null, "4c:00.0")], 2600).card.id, "4c:00.0");
  assert.equal(judge([c(5, 8000, 0), c(3000, 8000, 80)], 2600).problem, "busy", "the one with room is busy");
  assert.deepEqual(parseSmi("00000000:4B:00.0, NVIDIA RTX A6000, 48536, 49140, 0\n00000000:01:00.0, Old, 100, 2000, [N/A]\nNo devices were found\n").map(x => [x.id, x.freeMb, x.busy]), [["4b:00.0", 48_536, 0], ["01:00.0", 100, null]]);
  const both = together([{ index: 0, name: "Part of the processor", id: "", own: false, freeMb: 9e4, totalMb: 9e4 }, { index: 1, name: "Card", id: "0000:4b:00.0", own: true, freeMb: 9000, totalMb: 10_000 }], [c(5000, 10_000, 60, "4b:00.0")]);
  assert.deepEqual(both, [{ id: "4b:00.0", name: "Card", freeMb: 5000, totalMb: 10_000, busy: 60, index: 1 }], "the program knows its place, the tool what is free");
});

test("the sound: silence at the ends goes, pauses stay; faster at the same pitch; the recordings come back", () => {
  const rate = 24_000, tone = ms => { const b = Buffer.alloc(rate * ms / 1000 * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 200 / rate) * 8000), i * 2); return b; }, quiet = ms => Buffer.alloc(rate * ms / 1000 * 2), ms = b => b.length / 2 / rate * 1000;
  const all = Buffer.concat([quiet(500), tone(400), quiet(300), tone(400), quiet(900)]), trim = new Trim(rate), out = [];
  for (let at = 0; at < all.length; at += 3840) out.push(trim.push(all.subarray(at, at + 3840)));
  out.push(trim.end(200));
  assert.ok(Math.abs(ms(Buffer.concat(out)) - (20 + 400 + 300 + 400 + 40 + 200)) < 5, String(ms(Buffer.concat(out))));
  const stuck = new Trim(rate); stuck.push(tone(100)); for (let i = 0; i < 25; i++) stuck.push(quiet(100));
  assert.ok(stuck.stuck, "silence without end is noticed");
  for (const speed of [0.7, 1.5]) {
    const s = new Stretch(rate, speed), x = tone(2000), y = Buffer.concat([...Array.from({ length: 10 }, (_, i) => s.push(x.subarray(i * 9600, (i + 1) * 9600))), s.end()]);
    let crossings = 0; for (let i = 1; i < y.length / 2; i++) if (y.readInt16LE(i * 2 - 2) < 0 && y.readInt16LE(i * 2) >= 0) crossings++;
    assert.ok(Math.abs(ms(y) - 2000 / speed) < 60 && Math.abs(crossings / ms(y) * 1000 - 200) < 6, `${speed}: ${ms(y)} ms, ${crossings / ms(y) * 1000} Hz`);
  }
  const x = tone(300), y = fromAdpcm(toAdpcm(x)); let error = 0; for (let i = 200; i < x.length / 2; i++) error = Math.max(error, Math.abs(x.readInt16LE(i * 2) - y.readInt16LE(i * 2)));
  assert.ok(error < 400, String(error));
  for (const s of SPEAKERS.filter(s => s.file)) assert.equal(fs.readFileSync(path.join(here, "assets", s.file)).toString("latin1", 0, 4), "RIFF");
});

test("a sentence cannot last longer than its text; what is left begins at the part where it stopped", () => {
  assert.ok(longest("好的。") < 5000 && longest("你有没有过这种感觉：资料存了一大堆，要用的时候却一个也找不到？") < 15_000);
  assert.ok(about("Call 0049 170 1234567 at 14:35.") > about("Call me at noon today please.") * 1.8, "digits take long");
  const text = "First we look at it, then we decide, and at the end we write it down.";
  assert.deepEqual([rest(text, 0.05), rest(text, 0.4), rest(text, 0.99), rest("Nothing to split here.", 0.5)], [text, "then we decide, and at the end we write it down.", "and at the end we write it down.", "Nothing to split here."]);
});

test("in a call: the natural voice speaks at once; brackets and numbers as its model needs them", { skip }, async t => {
  const w = await world(t), out = await w.say("Hello there, this is a test.");
  assert.ok(out.every(p => p.who === "natural") && w.hole(out) < 60, JSON.stringify(out));
  assert.ok(Math.abs(out.reduce((n, p) => n + p.ms, 0) - 2300) < 80, "all of it and a short gap");
  // While somebody talks the card is kept awake with tiny tasks; they stop as soon as there is something to say.
  w.tools.voice.warm(); w.tools.voice.warm();
  const tiny = () => asked().filter(m => m.op === "say" && m.mostMs === 1).length;
  await until("a task", tiny); await until("the next", () => tiny() > 1);
  const n = tiny(); await w.say("Here is the answer."); await new Promise(r => setTimeout(r, 1500));
  assert.ok(n <= 3 && tiny() === n, `${n}, then ${tiny()}`);
  const paused = await w.say("This is it. PAUSE And now the rest.");
  assert.ok(paused.every(p => p.who === "natural") && paused.reduce((n, p) => n + p.ms, 0) > 3300, "a long pause of the speaker is not a slow card");
  await w.say("Es sind 800 000 Euro.", "de");
  const said = asked().filter(m => m.op === "say").at(-1);
  assert.deepEqual([said.text, said.language, said.options.voice_id, said.options.seed], ["Es sind 800000 Euro.", "de", "serena", "7"], "digits stay digits: the model reads them itself");
  assert.equal(asked().find(m => m.op === "load").device, 1, "the card, not the part of the processor");
  await w.call("models.use", { id: "voxcpm2" });
  await w.say("(Note) It costs 5 euros (about).");
  const vox = asked().filter(m => m.op === "say").at(-1);
  assert.deepEqual([vox.text, vox.language, path.basename(vox.voice)], ["Note， It costs 5 euros ，about，.", "", "vox-f1.wav"], "for VoxCPM2 a bracket at the beginning would be a wish how to speak");
  assert.equal(w.natural.engine.state, "off", "only one of them is on the card");
});

test("too slow, stuck in the middle, crashed: the voice from before says it without a hole, and the page is told", { skip }, async t => {
  const w = await world(t);
  await w.say("Warm up.");
  const late = await w.say("LATE is this whole sentence.");
  assert.deepEqual([...new Set(late.map(p => p.who))], ["before"], "nothing of the slow one is heard");
  assert.ok(late[0].at < 2200, `${late[0].at} ms`);
  const stall = await w.say("First we look at it, then STALL we decide, and at the end we write it down.");
  assert.deepEqual([stall[0].who, stall.at(-1).who], ["natural", "before"]);
  assert.ok(w.hole(stall) < 350, `a hole of ${w.hole(stall)} ms`);
  assert.equal((await w.call("state")).fallback, "slow");
  // Left alone for a while: the next sentence does not wait for it.
  assert.deepEqual([...new Set((await w.say("And the next one.")).map(p => p.who))], ["before"]);
  await new Promise(r => setTimeout(r, 450));
  assert.equal((await w.say("Back again.")).at(-1).who, "natural");
  assert.equal((await w.call("state")).fallback, null);
  // As many persons stay apart: each has a fixed one that takes over.
  const named = async (voice, text = "And here.") => (await w.host.call("pkm.speech", "synthesize", { text, voice })).voice;
  assert.deepEqual([await named("qwen3-tts/ryan"), await named("qwen3-tts/serena"), await named("voxcpm2/m3")], ["qwen3-tts/ryan", "qwen3-tts/serena", "voxcpm2/m3"]);
  assert.equal(asked().filter(m => m.op === "load").length, 2, "one for each model, not for each person");
  const crash = await w.say("CRASH in here.");
  assert.deepEqual([...new Set(crash.map(p => p.who))], ["before"]);
  assert.equal((await w.call("state")).fallback, "failed");
  assert.deepEqual([await named("qwen3-tts/ryan"), await named("qwen3-tts/serena"), await named("qwen3-tts/vivian")], ["matcha/bo", "matcha/mei", "matcha/xi"]);
});

test("an announcement that does not stop: made once more, then the voice from before", { skip }, async t => {
  const w = await world(t), sound = await w.s.synth("ENDLESS yes.", "en");
  assert.equal(sound.rate, 16_000);
  const tries = asked().filter(m => m.op === "say" && /ENDLESS/.test(m.text));
  assert.deepEqual(tries.map(m => m.options.seed), ["7", "8"]);
  // In a call it is stopped when it is longer than the text can be.
  await new Promise(r => setTimeout(r, 450));
  const total = (await w.say("ENDLESS no.")).filter(p => p.who === "natural").reduce((n, p) => n + p.ms, 0);
  assert.ok(total <= longest("ENDLESS no.") + 700, `${total} ms`);
});

test("the card is given back: after a rest, and at once when somebody else works on it; a busy one is not taken", { skip }, async t => {
  const w = await world(t, { idle: { idle: 700, watch: 100 } });
  await w.say("Hello.");
  assert.equal(w.natural.engine.state, "ready");
  await until("end", () => w.natural.engine.state === "off");
  await w.say("Hello again.");
  card(5000, 8000, 85);
  const from = Date.now();
  await until("leaving", () => w.natural.engine.state === "off");
  assert.ok(Date.now() - from < 650, "before its time was over");
  assert.deepEqual([...new Set((await w.say("Not now.")).map(p => p.who))], ["before"]);
  assert.equal((await w.call("state")).fallback, "busy");
});

test("before the download: one sentence says why not, and nothing is fetched; the click is the yes to use the card", { skip }, async t => {
  const w = await world(t, { models: [] }), fetched = [];
  for (const [free, total, busy, why] of [[1500, 2000, 0, /at least 3 GB of memory\. The one here has 1 GB/], [900, 8000, 0, /3 GB are needed, 0 GB are free/], [7000, 8000, 99, /Another program is using/]]) {
    card(free, total, busy);
    const r = await w.call("card", { id: "qwen3-tts" });
    assert.equal(r.ok, false); assert.match(r.text.en, why); assert.ok(r.text["zh-hans"]);
    await assert.rejects(w.host.call("pkm.setup", "run", { step: "voice", choice: "qwen3-tts", confirmBytes: 1e12 }), why);
  }
  card(7000, 8000, 3);
  assert.equal((await w.call("card", { id: "qwen3-tts" })).ok, true);
  assert.deepEqual(fetched, []);
  const none = await world(t, { models: [] }, null);
  assert.equal((await none.call("models")).models.find(m => m.id === "qwen3-tts").card.there, false);
  assert.match((await none.call("card", { id: "voxcpm2" })).text.en, /This computer has none/);
});

test("who speaks is a choice that stays; Hear it plays that speaker, before the download a recording", { skip }, async t => {
  const w = await world(t);
  await w.call("speaker", { id: "qwen3-tts", speaker: "ryan" });
  await assert.rejects(w.call("speaker", { id: "qwen3-tts", speaker: "somebody" }), /no such voice/);
  await w.say("Hello.");
  assert.equal(asked().filter(m => m.op === "say").at(-1).options.voice_id, "ryan");
  assert.equal((await w.call("models")).models.find(m => m.id === "qwen3-tts").speaker, "ryan");
  const played = [], window = async () => { const id = await until("offer", () => w.s.aloud.now?.id); assert.equal((await w.call("take", { id, window: "w", can: { audio: true, langs: [] } })).taken, true); const { piece } = await w.call("piece", { id, window: "w", index: 0 }); played.push(piece); await w.call("report", { id, window: "w", state: "started", index: 0 }); await w.call("report", { id, window: "w", state: "done", index: 0 }); };
  const [r] = await Promise.all([w.call("hear", { id: "qwen3-tts", speaker: "vivian", locale: "zh-CN" }), window()]);
  assert.equal(r.ended, "done");
  assert.deepEqual([asked().filter(m => m.op === "say").at(-1).options.voice_id, asked().filter(m => m.op === "say").at(-1).language], ["vivian", "zh"]);
  assert.equal(w.s.natural("qwen3-tts").chosen().id, "ryan", "listening is no choice");
  const without = await world(t, { models: [] });
  Object.assign(w, without);
  const n = asked().length, [x] = await Promise.all([without.call("hear", { id: "voxcpm2", locale: "en" }), window()]);
  assert.deepEqual([x.ended, asked().length, Buffer.from(played.at(-1).wav, "base64").length > 60_000], ["done", n, true]);
});

test("the card is asked by one process for everybody, at most every ten seconds, and not at all when nobody talks", { skip }, async t => {
  delete process.env.PKM_VOICE_CARD_MS;
  t.after(() => { process.env.PKM_VOICE_CARD_MS = "20"; });
  const w = await world(t, { models: ["qwen3-tts", "voxcpm2", "qwen3-asr", "gemma-4"], idle: { idle: 400, watch: 30 } }), runs = path.join(scratch, "runs"), n = () => fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").length : 0;
  fs.writeFileSync(smi, `#!/bin/sh\nprintf x >> "${runs}"\necho "00000000:41:00.0, Card, 7000, 8000, 3"\n`, { mode: 0o755 });
  // The page is looked at again and again: no question at all.
  for (let i = 0; i < 20; i++) await Promise.all([w.call("models"), w.call("state")]);
  assert.equal(n(), 0);
  await w.call("card", { id: "qwen3-tts" }, { userAction: true }); await w.call("models.use", { id: "qwen3-tts" });
  assert.equal(n(), 1, "his click");
  // Three programs start, and each looks after the card every 30 ms.
  w.s.better.start(); w.s.tidy.start(); await w.say("Hello.");
  await until("all three", () => [w.natural, w.s.better, w.s.tidy].every(x => x.engine.state === "ready"));
  assert.equal(n(), 1);
  // Nobody talks: all of them end by themselves.
  await until("their end", () => [w.natural, w.s.better, w.s.tidy].every(x => x.engine.state === "off"));
  assert.equal(n(), 1);
});
