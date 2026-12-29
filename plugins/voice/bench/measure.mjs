// Measures the real thing: a real kernel in its sandbox, the real download, the real local voice, a PKM window in
// Chromium with the autoplay rule of VS Code. No loudspeaker: Chromium is muted.
//   PKM_REPO=… PKM_KERNEL=… PKM_PLAYWRIGHT=… [PKM_UI_SHELL=…] node bench/measure.mjs <scratch folder> [idle]
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs");
const { chromium } = await import(process.env.PKM_PLAYWRIGHT);
const { modelOf, partsOf } = await import("../dist/index.js"), bytes = partsOf(modelOf("matcha")).flatMap(p => p.files).reduce((n, f) => n + f.bytes, 0);
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), scratch = path.resolve(process.argv[2]), root = path.join(scratch, "root");
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, f, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(10); } };
const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]);
const cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, provider: "pkm.voice", deadlineMs: 120_000, ...more });
const engines = () => execFileSync("ps", ["-eo", "pid,rss,time,args"], { encoding: "utf8" }).split("\n").filter(l => /max-old-space-size=384.*engine\.js/.test(l) && !/bwrap|sandbox/.test(l)).map(l => l.trim().split(/\s+/)).map(([pid, rss, time]) => ({ pid, mb: Math.round(rss / 1024), cpu: time }));
let browser;
try {
  await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins/settings"), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  const status = await cap("pkm.setup", "status"), step = status.steps[0];
  console.log("setup:", status.state, step.state, bytes);
  if (step.state !== "done") {
    const began = Date.now();
    await cap("pkm.setup", "run", { step: "voice", choice: "matcha", confirmBytes: bytes }, { userAction: true });
    await until("the voice", async () => { const s = (await cap("pkm.setup", "status")).steps[0]; if (s.state === "failed") throw new Error(JSON.stringify(s)); return s.state === "done"; }, 600_000);
    console.log("downloaded and checked in", ((Date.now() - began) / 1000).toFixed(1), "s");
  }
  await cap("pkm.voice", "set", { on: true, quiet: null });
  console.log("engine at rest:", engines().length, "processes");
  const { url, token } = await k.web();
  browser = await chromium.launch({ args: ["--mute-audio", "--autoplay-policy=user-gesture-required"] });
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.on("pageerror", e => console.log("page error:", e.message));
  await page.goto(`${url}#token=${token}`);
  await until("shell", () => page.evaluate(() => document.getElementById("connection")?.dataset.status === "connected"));
  await wait(1500);
  await page.mouse.click(500, 400);
  await wait(500);
  const rows = [];
  for (const [i, text] of ["The weekly report is finished.", "The backup failed.", "周报已经写完了。", "这个 plugin 的 test 已经跑完了。", "Tone study asks: Is this the goal?", "语气研究问：目标对吗？"].entries()) {
    const at = performance.now();
    await cap("pkm.voice", "announce", { text, key: `k${i}` });
    const now = await until("start", async () => { const n = (await cap("pkm.voice", "now")).now; return n?.where && n; });
    await until("end", async () => !(await cap("pkm.voice", "now")).now, 30_000);
    const s = await cap("pkm.voice", "state");
    rows.push({ text, where: now.where, firstSoundMs: s.firstSoundMs, problem: s.problem, wholeMs: Math.round(performance.now() - at) });
    if (i === 0) console.log("engine after the first sentence:", engines());
    await wait(300);
  }
  console.table(rows);
  for (const text of ["The weekly report is finished.", "周报已经写完了。", "今天下午三点你有一个会，在七楼的会议室。"]) { const t = performance.now(), r = await cap("pkm.speech", "synthesize", { text }); console.log(`synthesize ${Math.round(performance.now() - t)} ms for ${r.ms} ms of sound: ${text}`); }
  console.log("engine after all:", engines());
  if (process.argv[3]) { const at = Date.now(); await until("end of the engine", () => !engines().length, 150_000); console.log("engine ended after", Math.round((Date.now() - at) / 1000), "s without use"); }
} catch (error) { console.log(error, k.stderr().slice(-2500), JSON.stringify((await k.call("logs.list", {}).catch(() => ({}))).entries?.slice(-8))); } finally { await browser?.close(); await k.stop(); }
