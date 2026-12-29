// Dictation with the real recognizer: PKM's real shell and Chat in Chromium, recorded sentences with pauses of two seconds between them as
// the microphone. Prints when the first words were there and the text in the field.
//   PKM_REPO=… PKM_KERNEL=… PKM_PLAYWRIGHT=… node bench/dictate.mjs <scratch folder> <models folder> <x-asr|sense-voice|nemotron> <clip.wav> […]     (16 kHz, mono, 16 bit)
// <models folder>: runtime, vad, x-asr, sensevoice, nemotron with the files that Get it fetches.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs"), { chromium } = await import(process.env.PKM_PLAYWRIGHT), { catalog, fromWav, toWav } = await import("../dist/index.js");
const here = path.resolve(import.meta.dirname, ".."), [scratch, models, which, ...clips] = process.argv.slice(2).map((v, i) => i === 2 ? v : path.resolve(v));
fs.rmSync(scratch, { recursive: true, force: true }); fs.mkdirSync(scratch, { recursive: true });
const root = path.join(scratch, "root"), model = path.join(scratch, "model"), data = path.join(root, ".pkm/kernel/data/pkm.voice/voice"), wav = path.join(scratch, "mic.wav");
fs.cpSync(path.join(process.env.PKM_REPO, "plugins/chat/tests/fixtures/fake-model"), model, { recursive: true });
execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: model });
const quiet = s => Buffer.alloc(Math.round(s * 16_000) * 2), sounds = clips.map(c => fromWav(fs.readFileSync(c)).pcm);
fs.writeFileSync(wav, toWav({ rate: 16_000, pcm: Buffer.concat([quiet(1), ...sounds.flatMap(s => [s, quiet(2)]), quiet(600)]) }));
const k = await startKernel(root, ["--dev", "--http", "127.0.0.1:0", "--ui", path.join(process.env.PKM_REPO, "framework/ui-shell")]);
let browser;
try {
  for (const p of ["settings", "outbound", "chat"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  await k.call("plugins.install", { path: model, allowUnsigned: true });
  for (const p of catalog()) {
    const from = path.join(models, { runtime: "runtime", vad: "vad", asr: "x-asr", sensevoice: "sensevoice", nemotron: "nemotron" }[p.id] ?? "-");
    if (!fs.existsSync(from) || p.id === "asr" && which !== "x-asr" || p.id === "sensevoice" && which !== "sense-voice" || p.id === "nemotron" && which !== "nemotron") continue;
    const dir = path.join(data, `${p.id}-${p.version}`);
    fs.mkdirSync(dir, { recursive: true });
    // Links are followed: PKM's sandbox does not see what is outside.
    for (const f of fs.readdirSync(from)) if (fs.statSync(path.join(from, f)).isFile()) fs.copyFileSync(path.join(from, f), path.join(dir, f));
    fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version }));
  }
  await k.call("capabilities.call", { capability: "pkm.chat", method: "create", params: { title: "Dictation", model: { provider: "example.model", id: "fake-1" } } });
  const { url, token } = await k.web();
  browser = await chromium.launch({ ...(process.env.PKM_CHROME ? { executablePath: process.env.PKM_CHROME } : {}), args: ["--disable-audio-output", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`] });
  const page = await browser.newPage({ viewport: { width: 1500, height: 760 } });
  await page.addInitScript(() => { if (window === top) localStorage.setItem("pkm.shell.ui.sidePanel", JSON.stringify({ width: 900 })); });
  page.on("pageerror", e => console.log("page:", e.message)); page.on("console", m => /error|warning/.test(m.type()) && console.log("console:", m.text()));
  if (process.env.WORDS) { await page.addInitScript(() => addEventListener("message", e => { if (e.data?.type === "pkm.speech" && e.data.ev && e.data.ev !== "level") console.log(`${(performance.now() / 1000).toFixed(1)} ${JSON.stringify(e.data)}`); })); page.on("console", m => m.type() === "log" && /pkm.speech/.test(m.text()) && console.log("  ", m.text().slice(0, 230))); }
  await page.goto(`${url}#token=${token}`);
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  await page.locator("#open-pkm-chat-button[aria-pressed]").waitFor();
  if (await page.locator("#open-pkm-chat-button").getAttribute("aria-pressed") !== "true") await page.locator("#open-pkm-chat-button").click();
  const view = page.frameLocator("iframe[title='PKM Chat']"), field = view.locator("#prompt"), mic = view.locator("#talk");
  await mic.waitFor({ timeout: 30_000 }).catch(async error => { await page.screenshot({ path: path.join(scratch, "failed.png") }); console.log(page.frames().map(f => f.url().slice(-90))); throw error; });
  await mic.click();
  const t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1);
  if (process.env.WATCH) setInterval(() => view.locator("body").evaluate(() => [document.getElementById("talk").dataset.listening, getComputedStyle(document.getElementById("talk")).getPropertyValue("--pkm-level"), document.querySelector(".pkm-dictate")?.innerText].join(" · ")).then(x => console.log("   ", x), () => {}), 1500).unref();
  let last = "", shots = 0;
  const seconds = 1 + sounds.reduce((n, s) => n + s.length / 32_000 + 2, 0) + 3;
  while (Date.now() - t0 < seconds * 1000) {
    const text = await field.inputValue();
    if (text !== last) { console.log(at(), JSON.stringify(text.slice(-90)), await view.locator(".pkm-veil .soft").count() ? "grey" : "final"); last = text; if (shots < 1 && text.length > 60) { shots++; await page.screenshot({ path: path.join(scratch, "while.png") }); } }
    if (process.env.SWITCH && !process.env.done && Number(at()) > Number(process.env.SWITCH)) { process.env.done = "1"; await view.locator('.pkm-dictate [data-value="en"]').click(); console.log(at(), "→ EN"); }
    await page.waitForTimeout(60);
  }
  await page.keyboard.press("Escape");
  await view.locator('#talk[data-listening="idle"]').waitFor();
  console.log(at(), "stopped");
  console.log(await field.inputValue());
  await page.screenshot({ path: path.join(scratch, "after.png") });
} finally { if (process.env.WATCH) console.log(JSON.stringify(await k.call("kernel.logs", { plugin: "pkm.voice" }).catch(e => e.message)).slice(-1500)); await browser?.close(); await k.stop().catch(() => undefined); }
