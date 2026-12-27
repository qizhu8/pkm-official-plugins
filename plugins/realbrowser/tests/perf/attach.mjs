// What a DevTools connection costs a browser window: the busy page in a real (headed) window, with one difference at a
// time. Talks to the engine directly (no PKM). Needs a display: DISPLAY=:0, or an Xvfb.
//   node tests/perf/attach.mjs [seconds per run = 10] [runs = 3] [CPU list for the browser, e.g. 0,1 (taskset)]
import { spawn } from "node:child_process";
import fs from "node:fs";
import { cachedEngine } from "../support/engine.mjs";
import { scratchDir } from "../support/kernel.mjs";
import { load } from "../support/load.mjs";
import { startBusySite } from "./busy-site.mjs";
import { family, median, ticks } from "./cpu.mjs";

const seconds = Number(process.argv[2]) || 10, runs = Number(process.argv[3]) || 3, cpus = process.argv[4];
const { Cdp } = await load("cdp");
const engine = await cachedEngine();
const site = await startBusySite();
const VARIANTS = [
  ["nothing attached", {}],
  ["attached, no domains, no pause", { attach: true }],
  ["attached + pause every worker and frame", { attach: true, wait: true }],
  ["attached + Page", { attach: true, domains: ["Page"] }],
  ["attached + Network", { attach: true, domains: ["Network"] }],
  ["attached + Runtime", { attach: true, domains: ["Runtime"] }],
  ["as 0.7.2, workers resumed", { attach: true, wait: true, domains: ["Page", "Network", "Runtime", "WebAudio"] }],
  ["as 0.7.2 + screencast", { attach: true, wait: true, domains: ["Page", "Network", "Runtime", "WebAudio"], cast: true }],
  ["screencast only", { attach: true, domains: ["Page"], cast: true }],
  ["size override only", { attach: true, fit: true }],
];

const ARGS = profile => ["--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--password-store=basic", "--window-size=1400,900", "about:blank"];

async function run(o) {
  const profile = scratchDir("perf-");
  const child = spawn(...(cpus ? ["taskset", ["-c", cpus, engine.executable, ...ARGS(profile)]] : [engine.executable, ARGS(profile)]), { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  for (const pipe of [child.stdio[3], child.stdio[4]]) pipe.on("error", () => { /* closed with the browser */ });
  let bytes = 0, events = 0;
  const cdp = new Cdp(text => new Promise(r => child.stdio[3].write(text, r)));
  child.stdio[4].on("data", d => { bytes += d.length; cdp.feed(d); });
  const setup = ({ sessionId, targetInfo, waitingForDebugger }) => {
    const send = (m, p = {}) => void cdp.send(m, p, sessionId, 10_000).catch(() => undefined);
    if (targetInfo.type === "page") {
      for (const d of o.domains ?? []) send(`${d}.enable`);
      if (o.wait) send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
      if (o.fit) send("Emulation.setDeviceMetricsOverride", { width: 526, height: 468, deviceScaleFactor: 1.25, mobile: false, screenWidth: 1920, screenHeight: 1080 });
      if (o.cast) send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 2400, maxHeight: 1600, everyNthFrame: 1 });
    }
    if (waitingForDebugger) send("Runtime.runIfWaitingForDebugger");
  };
  cdp.on(e => {
    events++;
    if (e.method === "Target.attachedToTarget" && o.attach) setup(e.params);
    if (e.method === "Page.screencastFrame") void cdp.send("Page.screencastFrameAck", { sessionId: e.params.sessionId }, e.sessionId).catch(() => undefined);
  });
  try {
    await cdp.send("Browser.getVersion", {}, undefined, 20_000);
    if (o.attach) await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: !!o.wait, flatten: true, filter: [{ type: "page" }, { type: "service_worker" }, { type: "shared_worker" }, { exclude: true }] });
    let tab;
    while (!tab) tab = (await cdp.send("Target.getTargets")).targetInfos.find(t => t.type === "page");
    const report = site.report;
    // The same tab for every variant: navigated through a short attachment, gone before anything is measured.
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: tab.targetId, flatten: true });
    await cdp.send("Page.navigate", { url: site.url(`/busy.html?post=${seconds}`) }, sessionId);
    await cdp.send("Target.detachFromTarget", { sessionId });
    await new Promise(r => setTimeout(r, 2000));
    const c0 = ticks(family(child.pid)), b0 = bytes, e0 = events, t0 = Date.now();
    const r = await report, s = (Date.now() - t0) / 1000;
    return { ...r, slowest: r.workers.length < 4 ? NaN : Math.max(...r.workers), cpu: Math.round((ticks(family(child.pid)) - c0) / s), kBs: Math.round((bytes - b0) / 1024 / s), events: Math.round((events - e0) / s) };
  } finally {
    child.kill("SIGKILL");
    await new Promise(r => child.once("exit", r));
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

console.log(`Medians of ${runs} runs of ${seconds} s${cpus ? `, browser on CPUs ${cpus}` : ""}.\n| variant | frames/s | frame p95 ms | long tasks ms | load ms | slowest worker ms | browser CPU % | pipe kB/s | events/s |\n|---|---|---|---|---|---|---|---|---|`);
for (const [name, o] of VARIANTS) {
  const all = [];
  for (let i = 0; i < runs; i++) all.push(await run(o));
  const m = k => median(all.map(r => r[k]));
  console.log(`| ${name} | ${m("fps")} | ${m("p95")} | ${m("longMs")} | ${m("load")} | ${m("slowest")} | ${m("cpu")} | ${m("kBs")} | ${m("events")} |`);
}
site.close();
process.exit(0);
