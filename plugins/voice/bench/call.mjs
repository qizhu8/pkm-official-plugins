// Measures a call: a real kernel in its sandbox, the real recognizer, voice detector and voice (downloaded once), PKM's
// real Chat with a scripted model that answers at once, the call page in Chromium with recorded speech as its microphone.
// No loudspeaker anywhere. The model's own time is not in it: add what your model needs for its first words.
//   VOICE=qwen3-tts: with a natural voice. PROGRAM=<pkm-natural>: taken from there, as long as it is not published.
//   PKM_REPO=… PKM_KERNEL=… PKM_PLAYWRIGHT=… node bench/call.mjs <scratch folder> <clip.wav> [<clip.wav> …]     (16 kHz, mono, 16 bit)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs"), { chromium } = await import(process.env.PKM_PLAYWRIGHT), { bytesOf, fromWav, modelOf, partsOf, toWav } = await import("../dist/index.js");
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), scratch = path.resolve(process.argv[2]), clips = process.argv.slice(3), root = path.join(scratch, "root"), GAP = 7;
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, f, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(20); } };
// The microphone: a little room noise between the clips.
const noise = s => { const b = Buffer.alloc(s * 32_000); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(Math.round((Math.random() - 0.5) * 60), i); return b; };
fs.mkdirSync(scratch, { recursive: true });
const mic = path.join(scratch, "mic.wav"), sounds = clips.map(c => level(fromWav(fs.readFileSync(c)).pcm));
/** Recordings differ by a factor of a hundred in loudness; a person at a microphone does not. */
function level(pcm) {
  const parts = [];
  for (let i = 0; i + 1024 <= pcm.length; i += 1024) { let s = 0; for (let j = 0; j < 1024; j += 2) s += pcm.readInt16LE(i + j) ** 2; parts.push(Math.sqrt(s / 512)); }
  const gain = 2000 / parts.sort((a, b) => a - b)[Math.floor(parts.length * 0.8)], out = Buffer.alloc(pcm.length);
  for (let i = 0; i + 1 < pcm.length; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i) * gain))), i);
  return out;
}
fs.writeFileSync(mic, toWav({ rate: 16_000, pcm: Buffer.concat([noise(6), ...sounds.flatMap(s => [s, noise(GAP)])]) }));
const model = path.join(scratch, "model");
fs.cpSync(path.join(process.env.PKM_REPO, "plugins/chat/tests/fixtures/fake-model"), model, { recursive: true });
execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: model });
const k = await startKernel(root, ["--dev", "--http", "127.0.0.1:0", "--ui", uiShell]);
const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 120_000, ...more });
const engines = () => execFileSync("ps", ["-eo", "pid,rss,time,args"], { encoding: "utf8" }).split("\n").filter(l => /max-old-space-size=384.*engine\.js/.test(l) && !/bwrap|sandbox/.test(l)).map(l => l.trim().split(/\s+/)).map(([pid, rss, time]) => ({ pid, mb: Math.round(rss / 1024), cpu: time }));
let browser, opened = 0; const T0 = Date.now();
try {
  for (const p of ["settings", "chat"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  await k.call("plugins.install", { path: model, allowUnsigned: true });
  const chosen = process.env.VOICE ?? "matcha", rows = async () => (await cap("pkm.voice", "models")).models, have = new Set();
  if (process.env.PROGRAM && await rows()) { const p = partsOf(modelOf(chosen)).find(x => x.id === "natural"), dir = path.join(root, ".pkm/kernel/data/pkm.voice/voice", `natural-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(process.env.PROGRAM, path.join(dir, "pkm-natural")); fs.chmodSync(path.join(dir, "pkm-natural"), 0o755); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }
  for (const [step, choice] of [["voice", chosen], ["listen", "x-asr"]]) {
    const missing = partsOf(modelOf(choice)).filter(x => !have.has(x.id)); for (const x of missing) have.add(x.id);
    const of = async () => (await cap("pkm.setup", "status", {}, { provider: "pkm.voice" })).steps.find(s => s.id === step), began = Date.now();
    if ((await of()).state === "done") continue;
    await cap("pkm.setup", "run", { step, choice, confirmBytes: (await rows()).find(m => m.id === choice)?.bytes ?? bytesOf(missing) }, { provider: "pkm.voice", userAction: true });
    await until(step, async () => { const s = await of(); if (s.state === "failed") throw new Error(JSON.stringify(s)); return s.state === "done"; }, 600_000);
    console.log(`${step}: downloaded and checked in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  }
  const answers = ["The meeting is at three in the afternoon, in room seven.", "会议在下午三点，在七楼的会议室。", "好的，这个 plugin 的 test 已经跑完了。"];
  await k.call("commands.invoke", { plugin: "example.model", command: "script", args: { responses: clips.map((_, i) => ({ content: `${answers[i % 3]} ${i % 3 ? "还有别的问题吗？" : "Is there anything else?"}` })) } });
  const { chat } = await cap("pkm.chat", "create", { title: "Measure", model: { provider: "example.model", id: "fake-1" } });
  browser = await chromium.launch({ args: ["--disable-audio-output", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${mic}%noloop`] });
  const page = await browser.newPage(), timings = [], say = [];
  page.on("pageerror", e => console.log("page error:", e.message));
  page.on("websocket", ws => ws.on("framereceived", f => { if (typeof f.payload !== "string") return; const m = JSON.parse(f.payload); if (m.t === "timing") timings.push(m.timing); if (m.t === "line" && m.line.who === "you") { say.push(m.line.text); if (process.env.SHOW) console.log(((Date.now() - T0) / 1000).toFixed(1), m.line.text); } if (m.t === "problem" || m.t === "refused-call") console.log("problem:", m.text); }));
  await page.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, locale: "en" })).url);
  await page.exposeFunction("micOpened", () => { opened = Date.now(); });
  await page.evaluate(() => { const f = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async c => { const s = await f(c); void window.micOpened(); return s; }; });
  await page.getByRole("button", { name: "Start talking" }).click();
  if (process.env.HOLD) {
    // The button: down a little before each clip, up a little after it.
    await page.getByText("Hold the button and talk").waitFor();
    const began = opened;
    void (async () => { let at = 6000; for (const s of sounds) { const ms = s.length / 32; await wait(began + at - 700 - Date.now()); await page.keyboard.down("Space"); await wait(ms + 1500); await page.keyboard.up("Space"); at += ms + GAP * 1000; } })().catch(() => undefined);
  } else await page.locator("#free").check();
  await until("all clips", async () => say.length >= clips.length && timings.length >= clips.length || page.isClosed(), sounds.reduce((n, s) => n + s.length / 32, 0) + (GAP * clips.length + 40) * 1000).catch(e => console.log(e.message));
  console.table(timings.map((t, i) => ({ said: (say[i] ?? "").slice(0, 40), ...t })));
  const state = await cap("pkm.voice", "call.state");
  console.log(process.env.HOLD ? "ms from the button going up (and 160 ms after it) to the first sound" : "ms from the end of speech to the first sound", "- the model's own time is not included");
  console.table(state.active.delays);
  console.log("processes in the call:", engines());
  await page.getByRole("button", { name: "Hang up" }).click();
  if (process.env.IDLE) { const at = Date.now(); await until("their end", () => !engines().length, 200_000); console.log(`they ended ${Math.round((Date.now() - at) / 1000)} s after the call`); }
} catch (error) { console.log(error, k.stderr().slice(-2500)); } finally { await browser?.close(); await k.stop(); }
