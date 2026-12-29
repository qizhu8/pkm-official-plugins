// An update from an older package with its models installed: nothing is fetched again, nothing is lost.
//   PKM_REPO=… PKM_KERNEL=… node bench/update.mjs <scratch folder> <older package.tgz> <folder for pictures>
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs"), { chromium } = await import(process.env.PKM_PLAYWRIGHT);
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [scratch, old, shots] = process.argv.slice(2).map(p => path.resolve(p)), root = path.join(scratch, "root"), before = path.join(scratch, "old");
fs.mkdirSync(before, { recursive: true }); execFileSync("tar", ["xzf", old, "-C", before]);
const dir = fs.existsSync(path.join(before, "pkm-plugin.json")) ? before : path.join(before, fs.readdirSync(before)[0]);
const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]), wait = ms => new Promise(r => setTimeout(r, ms));
const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, provider: "pkm.voice", deadlineMs: 120_000, ...more });
const files = () => execFileSync("find", [path.join(root, ".pkm/kernel/data/pkm.voice/voice"), "-type", "f", "-printf", "%P %s %i %T@\n"], { encoding: "utf8" }).split("\n").sort().join("\n");
let browser;
try {
  await k.call("plugins.install", { path: dir, bundled: true });
  for (const step of ["voice", "listen"]) {
    let s = await cap("pkm.setup", "run", { step, confirmBytes: 1 }, { userAction: true }).catch(e => /downloads (\d+)/.exec(e.message)[1]);
    await cap("pkm.setup", "run", { step, confirmBytes: +s }, { userAction: true });
    do { await wait(300); s = (await cap("pkm.setup", "status")).steps.find(x => x.id === step); } while (s.state === "running");
    console.log("old version,", step, s.state);
  }
  await cap("pkm.voice", "set", { on: true, voice: "local", speed: 1.3 });
  const had = files(), connections = () => (k.stderr().match(/allow connect/g) ?? []).length, fetched = connections();
  await k.call("plugins.install", { path: here, bundled: true });
  const m = await cap("pkm.voice", "models"), state = await cap("pkm.voice", "state");
  console.log("same files:", files() === had, "| in use:", m.models.filter(x => x.inUse).map(x => x.id), "| to fetch:", m.models.filter(x => x.installed).map(x => x.bytes), "| settings:", state.settings.voice, state.settings.speed, state.settings.on);
  const r = await cap("pkm.speech", "synthesize", { text: "周报已经写完了。The report is finished." });
  console.log("speaks:", r.ms, "ms of sound", "| connections to the outside since the update:", connections() - fetched);
  // PKM's own Set up page shows the choices too.
  browser = await chromium.launch({ args: ["--disable-audio-output"] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 1300 } }), { url, token } = await k.web();
  await page.goto(`${url}#token=${token}&preview=1`);
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  await page.evaluate(() => { location.hash = "#view=shell/setup&surface=pkm.voice"; location.reload(); });
  await wait(4000);
  await page.screenshot({ path: path.join(shots, "pkm-setup.png") });
} catch (error) { console.log(error, k.stderr().slice(-1500)); } finally { await browser?.close(); await k.stop(); }
