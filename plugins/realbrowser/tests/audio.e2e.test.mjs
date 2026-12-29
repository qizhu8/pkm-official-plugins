// L2: agent audio in a headless window opened with the user's audio grant. Output: a tab playing a 440 Hz tone is
// recorded (tab capture → WAV blob) and the recording holds 440 Hz, not 880 Hz; it is listed for the user. Input: the
// agent microphone is live — audio injected before the page opens the microphone is heard when it does, audio injected
// while it listens is heard at once and in order, and text-to-speech (a pkm.speech provider) goes the same way.
// Without the audio grant nothing is captured. No fixed sleeps: every step waits for what the page or recording shows,
// so a loaded machine makes the test slower, not flaky.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel, startMcp } from "./support/kernel.mjs";
import { load } from "./support/load.mjs";
import { startSite } from "./support/site.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const json = r => { assert.ok(!r.isError, r.content?.[0]?.text); return JSON.parse(r.content[0].text); };
// The SDK's CLI (pins the fixture plugin's files), wherever npm installed @pkm/sdk.
const pinTool = (() => {
  const main = createRequire(import.meta.url).resolve("@pkm/sdk");
  return path.join(main.slice(0, main.lastIndexOf(`${path.sep}dist${path.sep}`)), "bin/pkm-plugin.mjs");
})();

test("agent audio: tab capture of a tone, live microphone and text-to-speech, grant required, recordings listed", { skip: !engine.executable && engine.reason, timeout: 240_000 }, async t => {
  const audio = await load("audio");
  const scratch = scratchDir("pkm-rb-audio-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const site = await startSite();
  atEnd(t, () => site.close());
  const root = path.join(scratch, "root");
  const k = await startKernel(root);
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 90_000 });
  const id = (await rb("identities.create", { name: "Audio", engine: "system", systemBrowser: engine.executable })).id;
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 10 });

  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  const call = (name, args) => mcp.call("tools/call", { name: `pkm_realbrowser__${name}`, arguments: args });
  const refused = await call("open_window", { identity: id, audio: true, headless: true });
  assert.equal(JSON.parse(refused.content[0].text).code, "ACCESS_REQUIRED", "audio needs its own grant");
  await rb("grants.grant", { identityId: id, kinds: ["control", "audio"], minutes: 10, sites: "any" });
  // The user opens it (test-only autoplay flag, which only the user may pass).
  const w = await rb("launch", { identity: id, headless: true, agentAudio: true, extraArgs: ["--autoplay-policy=no-user-gesture-required"] });
  const tool = (name, args) => call(name, { window: w.windowId, ...args });
  const text = async selector => json(await tool("read", { what: "text", selector })).text;
  const until = async (what, check, ms = 60_000) => {
    for (const end = Date.now() + ms; ;) {
      const value = await what();
      if (check(value)) return value;
      if (Date.now() > end) assert.fail(`timed out; last: ${JSON.stringify(value)}`);
      await new Promise(r => setTimeout(r, 100));
    }
  };

  // Output: record the tab playing 440 Hz until a full second of the tone has been captured. A fresh browser's first
  // audio output takes a moment to start flowing, on a busy machine several seconds: begin a new recording then, since
  // that leading silence would make it too long for one result (1 MB, about 8 s).
  await tool("navigate", { url: site.url("/tone.html") });
  assert.ok(json(await tool("wait", { text: "running", timeoutMs: 30_000 })).found, "the tone plays");
  let started, toned;
  for (const end = Date.now() + 60_000; ;) {
    started = json(await tool("audio_capture", { action: "start", format: "wav" }));
    assert.equal((await rb("state")).windows[0].recording, true, "the window shows it is being recorded");
    toned = 0;
    for (const soon = Date.now() + 4000; toned < 1 && Date.now() < soon;) {
      const chunk = await tool("audio_capture", { action: "read", captureId: started.captureId });
      assert.ok(json(chunk).bytes >= 44);
      const { data, sampleRate } = audio.parseWav(Buffer.from(chunk.content.find(c => c.type === "audio").data, "base64"));
      if (data.length && audio.toneStrength(data, sampleRate, 440) > 0.25) toned += data.length / 2 / sampleRate;
      await new Promise(r => setTimeout(r, 100));
    }
    if (toned >= 1) break;
    assert.ok(Date.now() < end, `no second of the tone in time; last: ${toned} s`);
    const { recording } = json(await tool("audio_capture", { action: "stop", captureId: started.captureId }));
    await rb("recordings.delete", { id: recording.id });
  }
  const stopped = await tool("audio_capture", { action: "stop", captureId: started.captureId });
  const result = json(stopped);
  const wav = Buffer.from(stopped.content.find(c => c.type === "audio").data, "base64");
  const { data, sampleRate } = audio.parseWav(wav);
  assert.ok(data.length > sampleRate * 2, `at least a second recorded (${data.length} bytes)`);
  // Per 0.1 s window (a long Goertzel window is thrown off by the tiny gaps between captured chunks); silence skipped.
  const windows = [];
  for (let o = 0, step = Math.round(sampleRate / 10) * 2; o + step <= data.length; o += step) {
    const part = data.subarray(o, o + step);
    let peak = 0;
    for (let i = 0; i < part.length; i += 2) peak = Math.max(peak, Math.abs(part.readInt16LE(i)));
    if (peak > 1000) windows.push(part);
  }
  // One second of tone was waited for: 10 windows, less one at each end that may start or stop inside a window.
  assert.ok(windows.length >= 8, `${windows.length} windows with sound`);
  const mean = hz => windows.reduce((sum, part) => sum + audio.toneStrength(part, sampleRate, hz), 0) / windows.length;
  const at440 = mean(440), at880 = mean(880);
  assert.ok(at440 > 0.25 && at880 < at440 / 100, `440 Hz: ${at440}, 880 Hz: ${at880}, ${data.length} bytes at ${sampleRate} Hz`);
  const recordings = (await rb("recordings.list")).recordings;
  assert.deepEqual(recordings.map(r => [r.id, r.format]), [[result.recording.id, "wav"]]);
  assert.equal((await rb("state")).windows[0].recording, false);

  // Input, queued: injected before the page opens the microphone, heard when it does.
  await tool("navigate", { url: site.url("/mic.html") });
  const queued = json(await tool("audio_inject", { base64: audio.toneWav(660, 2).toString("base64") }));
  assert.deepEqual([queued.listening, queued.seconds, queued.queuedSeconds], [false, 2, 2]);
  json(await tool("act", { actions: [{ type: "click", selector: "#rec" }] }));
  await until(() => text("#freq"), v => v === "freq 660");
  // Live: while the page listens, a new tone is heard at once, after what was queued before it.
  const live = json(await tool("audio_inject", { base64: audio.toneWav(440, 2).toString("base64") }));
  assert.equal(live.listening, true);
  await until(() => text("#freq"), v => v === "freq 440");
  assert.ok(Number(await text("#heard")) >= 2, "the queued tone played in full before the live one");

  // Text-to-speech: without a provider a clear error; with one, the speech goes to the microphone.
  const noVoice = await tool("audio_say", { text: "hello" });
  assert.equal(noVoice.isError, true);
  assert.equal(JSON.parse(noVoice.content[0].text).code, "NO_SPEECH_PROVIDER", noVoice.content[0].text);
  const speech = path.join(scratch, "speech");
  fs.cpSync(path.join(pluginDir, "tests/fixtures/speech"), speech, { recursive: true });
  execFileSync(process.execPath, [pinTool, "pin", speech, "."]);
  await k.call("plugins.install", { path: speech, consent: true });
  const said = json(await tool("audio_say", { text: "hello there" }));
  assert.deepEqual([said.listening, said.seconds], [true, 1.1]);
  await until(() => text("#freq"), v => v === "freq 880");

  // Hiding the tab ends a recording of it.
  const last = json(await tool("audio_capture", { action: "start" })), hide = on => rb("tab.hide", { window: w.windowId, tab: w.tabs[0].targetId, on });
  await hide(true);
  assert.equal((await rb("state")).windows[0].recording, false);
  for (const [name, args] of [["audio_capture", { action: "stop", captureId: last.captureId }], ["audio_inject", { base64: audio.toneWav(440, 1).toString("base64") }]])
    assert.equal(JSON.parse((await tool(name, args)).content[0].text).code, "TAB_HIDDEN");
  await hide(false);
  assert.match((await tool("audio_capture", { action: "read", captureId: last.captureId })).content[0].text, /no capture/);
  await rb("recordings.delete", { id: last.captureId });

  // Revoking audio stops it.
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 10 });
  assert.equal(JSON.parse((await tool("audio_capture", { action: "start" })).content[0].text).code, "ACCESS_REQUIRED");
  assert.equal(JSON.parse((await tool("audio_inject", { base64: audio.toneWav(440, 1).toString("base64") })).content[0].text).code, "ACCESS_REQUIRED");
  await rb("recordings.delete", { id: result.recording.id });
  assert.deepEqual((await rb("recordings.list")).recordings, []);
  await rb("close", { window: w.windowId });
});

