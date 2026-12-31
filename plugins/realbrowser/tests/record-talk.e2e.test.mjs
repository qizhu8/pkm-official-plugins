// He talks beside his recording: the microphone of the browser he works in, on only from his click to his click; each sentence at the step he was at; the sound
// kept nowhere. Voice is a stand-in here that hears by loudness; with the real one and spoken sentences: tests/perf/talk-real.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fixture } from "./support/kernel.mjs";
import { options, setup, until } from "./support/recording.mjs";
import { pluginHost } from "./support/tap.mjs";

/** Sound as a microphone gives it: a little noise, and at these times (ms) something as loud as speech. */
function sound(file, spoken, ms) {
  const n = ms * 16, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16_000, 24); b.writeUInt32LE(32_000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const at = i / 16, loud = spoken.some(([from, to]) => at >= from && at < to); b.writeInt16LE(Math.round(loud ? 7000 * Math.sin(i * .11) * (.6 + .4 * Math.sin(i * .0021)) + 900 * Math.sin(i * .53) : (i * 7919 % 41) - 20), 44 + i * 2); }
  fs.writeFileSync(file, b);
}
const pages = async p => new Set((await p.eyes.targets()).filter(x => /mic\.html/.test(x.url)).map(x => x.url)).size;

describe("talking beside a recording", { concurrency: true }, () => {
test("the microphone is off until he turns it on, off again at his click and in a pause; every sentence lands at its step, with its time; no sound is kept", options, async t => {
  const dir = fs.mkdtempSync(path.join(process.env.PKM_TEST_SCRATCH ?? process.env.TMPDIR ?? ".", "pkm-rb-sound-")), wav = path.join(dir, "mic.wav"), spoken = [[1000, 2500], [5500, 7300], [9500, 10_700], [14_000, 14_700], [18_000, 19_500]];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sound(wav, spoken, 60_000);
  const p = await setup(t, { args: `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${wav}%noloop` });
  if (!p) return;
  const { k, rb, w, me, site } = p, state = async () => (await rb("record.state")).recording, shots = process.env.PKM_SCREENSHOTS, shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(me.tab))).data, "base64")); } };
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "Look at a log", lang: "en" });
  await until(async () => /Mic off/.test((await p.bar())?.text), "off by itself");
  assert.deepEqual([(await state()).mic, await pages(p)], ["off", 0]);
  // Without Voice: one line says so, and nothing listens.
  await (await p.bar()).press("Mic off");
  await until(async () => /To talk here, install Voice: Plugins › Voice/.test((await p.bar()).text), "it says what is missing");
  await shot("talk-without-voice");
  assert.deepEqual([(await state()).mic, (await state()).deaf, await pages(p)], ["off", "none", 0]);
  await fixture(k, p.scratch, "talker");
  // An agent cannot turn it on.
  await assert.rejects(k.call("capabilities.call", { capability: "pkm.realbrowser", method: "record.mic", params: { on: true }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);

  await (await p.bar()).press("Mic off");
  await until(async () => (await state()).mic === "on", "it listens", 15_000);
  const at = Date.now(), when = async ms => { const left = at + ms - Date.now(); if (left > 0) await new Promise(r => setTimeout(r, left)); };
  assert.equal(await pages(p), 1);
  await when(1700); await me.click("Jobs");
  await when(5900); await me.enter("filter", site.jobs[57].name);
  await when(8300); await me.click(`job ${site.jobs[57].name}`);
  await until(async () => /“.+”/.test((await p.bar()).text), "his words while he says them");
  await shot("talk-on");
  await when(12_300); await me.click("Outputs + logs");
  // "Undo", said alone, is the button.
  await until(async () => (await state()).steps === 3, "taken back by his word");
  await when(17_000);
  // In a pause it does not listen.
  await (await p.bar()).press("Pause");
  await until(async () => await pages(p) === 0, "the microphone is gone");
  assert.equal((await state()).mic, "off");
  await when(20_500);
  await (await p.bar()).press("Go on");
  await until(async () => /Mic on/.test((await p.bar()).text), "on again, as he had it", 15_000);
  await (await p.bar()).press("Mic on");
  await until(async () => await pages(p) === 0 && /Mic off/.test((await p.bar()).text), "off at his click");

  const { id } = await rb("record.stop");
  await until(async () => !(await rb("record.state")).writing, "all is understood", 15_000);
  const rec = await rb("record.get", { id }), step = n => rec.steps.find(s => s.id === n.step);
  assert.deepEqual(rec.notes.slice(0, 3).map(n => [n.text, step(n)?.target.name.replace(/\{\{.*\}\}/, "the job")]), [["先打开 Jobs 页面。", "Jobs"], ["Search for the job by its name.", "Search jobs by name"], ["点进去看 logs。", "the job"]], JSON.stringify([rec.notes, rec.steps.map(s => [s.id, s.from - at, s.to - at, s.target?.name]), at]));
  for (const [i, n] of rec.notes.slice(0, 3).entries()) assert.ok(Math.abs(n.from - at - spoken[i][0]) < 900 && Math.abs(n.to - at - spoken[i][1]) < 900, `sentence ${i + 1}: ${n.from - at} to ${n.to - at}`);
  assert.ok(!rec.notes.some(n => n.from - at > 16_900 && n.from - at < 20_400), "nothing of the pause");

  // "Jobs" was heard as "jokes"; the page has the name. It is marked, and one click takes back what was heard. His own words take the mark away.
  const [first] = rec.notes, change = async more => (await rb("record.note", { id, note: first.id, ...more })).notes.find(n => n.id === first.id);
  assert.deepEqual(first.fixed, [{ was: "jokes", now: "Jobs", at: 4 }]);
  assert.deepEqual(rec.notes.slice(1).filter(n => n.fixed).map(n => [n.text, n.fixed[0].was]), [["点进去看 logs。", "locks"]], "by the step he did after it");
  let back = await change({ heard: 4 });
  assert.deepEqual([back.text, back.fixed], ["先打开 jokes 页面。", undefined]);
  await assert.rejects(change({ heard: 4 }), /no such word/);
  // What stands on the page is only for Voice.
  await assert.rejects(k.call("capabilities.call", { capability: "pkm.realbrowser.record", method: "listening", params: {} }), /Voice/);

  // Nothing of the sound is anywhere, and his words only in his own recording.
  const files = fs.readdirSync(p.scratch, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)).filter(f => fs.statSync(f).size < 2e7);
  const some = fs.readFileSync(wav).subarray(44 + 1500 * 32, 44 + 1500 * 32 + 400), has = (f, what) => { try { return fs.readFileSync(f).includes(what); } catch { return false; } };
  assert.deepEqual(files.filter(f => has(f, some) || has(f, some.toString("base64").slice(4, 300))), [], "no sound");
  assert.deepEqual(files.filter(f => path.basename(f) !== "index.mjs" && has(f, "Search for the job by its name")).map(f => path.basename(f)), ["recording.json"]);
  assert.ok(!k.stderr().includes("Search for the job by its name"));
});

test("the microphone goes on a page for signing in and comes back after it; it ends by itself when PKM is silent, and with the recording", options, async t => {
  const dir = fs.mkdtempSync(path.join(process.env.PKM_TEST_SCRATCH ?? process.env.TMPDIR ?? ".", "pkm-rb-sound-")), wav = path.join(dir, "mic.wav");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sound(wav, [], 60_000);
  const p = await setup(t, { args: `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${wav}` });
  if (!p) return;
  const { k, rb, w, site } = p, state = async () => (await rb("record.state")).recording;
  await fixture(k, p.scratch, "talker");
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "x", lang: "zh" });
  await until(async () => /麦克风已关/.test((await p.bar())?.text), "off, in his language");
  await rb("record.mic", { on: true });
  await until(async () => (await state()).mic === "on" && await pages(p) === 1, "it listens", 15_000);
  await p.open(`${site.url}/login`);
  await until(async () => (await state()).why === "sign-in" && (await state()).mic === "off" && await pages(p) === 0, "not on a page for signing in");
  await p.open(site.home);
  await until(async () => (await state()).mic === "on" && await pages(p) === 1, "after it, as he had it", 15_000);
  // PKM hangs: nobody takes the sound, so nothing listens any more.
  const host = pluginHost(k);
  process.kill(host, "SIGSTOP");
  try { await until(async () => await pages(p) === 0, "gone by itself", 20_000); } finally { process.kill(host, "SIGCONT"); }
  await rb("record.mic", { on: false }); await rb("record.mic", { on: true });
  await until(async () => await pages(p) === 1, "on again at his click", 15_000);
  await rb("record.stop");
  await until(async () => await pages(p) === 0, "over with the recording");
});

test("no model here: he is asked once whether his other computer may listen, is told where his voice goes, and sees it all the time", options, async t => {
  const dir = fs.mkdtempSync(path.join(process.env.PKM_TEST_SCRATCH ?? process.env.TMPDIR ?? ".", "pkm-rb-sound-")), wav = path.join(dir, "mic.wav");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  sound(wav, [], 60_000);
  const p = await setup(t, { args: `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${wav}` });
  if (!p) return;
  const { k, rb, w, site } = p, state = async () => (await rb("record.state")).recording, shots = process.env.PKM_SCREENSHOTS, shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(p.me.tab))).data, "base64")); } };
  await fixture(k, p.scratch, "talker");
  await k.call("capabilities.call", { capability: "pkm.speech", method: "mode", params: { mode: "offer" } });
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "x", lang: "en" });
  await until(async () => /Mic off/.test((await p.bar())?.text), "off by itself");
  await (await p.bar()).press("Mic off");
  await until(async () => /goes from this computer to A6000-CG2, is written down there and not kept/.test((await p.bar()).text), "the question");
  await shot("talk-ask");
  assert.deepEqual([(await state()).mic, await pages(p)], ["off", 0], "nothing listens before his yes");
  await assert.rejects(k.call("capabilities.call", { capability: "pkm.realbrowser", method: "record.there", params: { yes: true }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  await (await p.bar()).press("No");
  await until(async () => /Mic off/.test((await p.bar()).text), "as before");
  await (await p.bar()).press("Mic off");
  await until(async () => /Use it/.test((await p.bar()).text), "the question again");
  await (await p.bar()).press("Use it");
  await until(async () => /Getting ready… \d s, then talk/.test((await p.bar()).text), "when he can talk", 20_000);
  await until(async () => /Mic on → A6000-CG2/.test((await p.bar()).text) && !/Getting ready/.test((await p.bar()).text), "the sign", 20_000);
  await shot("talk-there");
  assert.deepEqual([(await state()).mic, (await state()).place.name], ["on", "A6000-CG2"]);
  await rb("record.stop");
});

test("he tests his microphone in the bar: what to say, how loud, what was heard, or what is wrong; nothing of it is in the recording", options, async t => {
  const dir = fs.mkdtempSync(path.join(process.env.PKM_TEST_SCRATCH ?? process.env.TMPDIR ?? ".", "pkm-rb-sound-")), wav = path.join(dir, "mic.wav");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Speech at first, then nothing.
  sound(wav, [[1000, 9000]], 60_000);
  const p = await setup(t, { args: `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${wav}%noloop` });
  if (!p) return;
  const { k, rb, w, site } = p, state = async () => (await rb("record.state")).recording, text = async () => (await p.bar())?.text ?? "", shots = process.env.PKM_SCREENSHOTS, shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(p.me.tab))).data, "base64")); } };
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "x", lang: "en" });
  await until(async () => /Test/.test(await text()), "the button");
  await (await p.bar()).press("Test");
  await until(async () => /✗ To talk here, install Voice/.test(await text()), "without Voice it says so");
  await (await p.bar()).press("Done");
  await fixture(k, p.scratch, "talker");
  await (await p.bar()).press("Test");
  await until(async () => /Say: “I click Pencil and draw a line”/.test(await text()), "what to say");
  assert.equal(await pages(p), 1);
  await until(async () => /“I click Pencil”/.test(await text()), "what is heard, at once");
  await shot("mic-test");
  await until(async () => /✓ Heard you well · A6000-CG2 · 0\.6 s/.test(await text()), "the result");
  await until(async () => await pages(p) === 0, "the microphone is off again");
  await shot("mic-test-good");
  const known = (await state()).trying.microphones;
  assert.ok(known.names.length > 1 && known.names.includes(known.now), JSON.stringify(known));
  // Another one, and it stays the one for the recording.
  await (await p.bar()).press(`Other microphone (${known.names.indexOf(known.now) + 1} of ${known.names.length})`);
  await until(async () => { const m = (await state()).trying?.microphones; return m?.now && m.now !== known.now; }, "the other one", 15_000);
  await (await p.bar()).press("Cancel");
  await until(async () => /Mic off/.test(await text()) && await pages(p) === 0, "as before");
  assert.deepEqual([(await state()).notes, (await state()).steps, (await state()).mic], [0, 0, "off"]);
  await rb("record.stop");
});
});
