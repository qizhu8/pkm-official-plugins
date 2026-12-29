// On a real PKM kernel in its sandbox with PKM's real shell in Chromium: the page, and a PKM window as the mouth. The
// voice is a pretend one (tests/support/fake-engine.mjs) and Chromium is muted: no sound anywhere.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { needsBrowser } from "../../../test-support/view.mjs";
import { catalog } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs");
const skip = needsPkm || needsBrowser || (process.platform !== "linux" && "Linux harness");
const until = async (what, check, ms = 20_000) => { let v; for (const end = Date.now() + ms; ;) { v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 50)); } };

test("the page switches it on; a PKM window speaks after one click, shows it, and stops", { skip, timeout: 180_000 }, async t => {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "k-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice");
  for (const f of ["dist", "ui", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: copy });
  const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]);
  let browser;
  t.after(async () => { await browser?.close(); await k.stop().catch(() => undefined); removeScratch(scratch); });
  await k.call("plugins.install", { path: path.join(pkmRepo, "plugins/settings"), bundled: true });
  await k.call("plugins.install", { path: copy, bundled: true });
  const cap = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.voice", method, params, deadlineMs: 60_000 });
  assert.equal((await cap("state")).settings.on, false);
  // The parts as if they were downloaded.
  const data = path.join(root, ".pkm/kernel/data/pkm.voice");
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const dir = path.join(data, "voice", `${p.id}-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }

  const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright"), { url, token } = await k.web();
  browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=user-gesture-required"] });
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } }), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(`${url}#token=${token}&preview=1`);
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  await page.evaluate(() => { location.hash = "#view=pkm.voice/voice"; location.reload(); });
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  const view = page.frameLocator('iframe[data-view="pkm.voice/voice"]');
  await view.locator("#on").check();
  await until("switch", async () => (await cap("state")).settings.on);
  await cap("set", { quiet: null });
  assert.match(await view.locator("#where").innerText(), /open PKM window/);

  if (!fs.existsSync(path.join(uiShell, "voice.js"))) return void t.diagnostic("this PKM's shell cannot speak yet (ui-shell/voice.js): only the page was tested");
  await view.locator("#try").click();
  await until("bar", () => page.locator("#voice-bar").count());
  await until("said", async () => /Said by a PKM window/.test(await view.locator("#said").innerText()));
  // A long one: seen in the bar, stopped there.
  await cap("read", { text: "One sentence. ".repeat(30), title: "Report" });
  await until("second sentence", async () => /Report: One sentence\.|2\/|3\//.test(await page.locator("#voice-bar").innerText().catch(() => "")));
  if (process.env.PKM_UI_SHOTS) await page.screenshot({ path: path.join(process.env.PKM_UI_SHOTS, "bar.png") });
  await page.locator('#voice-bar button[title="Pause"]').click();
  await until("pause", async () => (await cap("now")).now?.paused);
  await page.locator('#voice-bar button[title="Go on"]').click();
  await until("going on", async () => (await cap("now")).now?.paused === false);
  await page.locator('#voice-bar button[title="Stop speaking"]').click();
  await until("end", async () => !(await cap("now")).now);
  await until("no bar", async () => !await page.locator("#voice-bar").count());
  // A second window: still said once.
  const second = await browser.newPage();
  await second.goto(`${url}#token=${token}`);
  await second.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  await second.mouse.click(300, 300);
  const count = async p => p.evaluate(() => { window.started ??= 0; const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.started++; return start.apply(this, a); }; });
  await count(page); await count(second);
  await cap("announce", { text: "The report is finished.", key: "once" });
  await until("sentence", async () => (await cap("now")).now);
  await until("end", async () => !(await cap("now")).now);
  assert.equal(await page.evaluate(() => window.started) + await second.evaluate(() => window.started), 1, "one window said it");
  assert.deepEqual(errors, []);
});
