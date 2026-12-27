// What an open browser window costs through PKM (a real kernel, the plugin, the engine) while nobody looks at it: CPU of
// the plugin, the kernel and the browser, the plugin's memory over time, the memory of the whole browser tree.
//   node tests/perf/window.mjs [seconds = 60] [plugin folder = this one] [headless]
// An own (headed) window needs a display: DISPLAY=:0, or an Xvfb.
import fs from "node:fs";
import path from "node:path";
import { cachedEngine } from "../support/engine.mjs";
import { firstParty, pluginDir, scratchDir, startKernel } from "../support/kernel.mjs";
import { startBusySite } from "./busy-site.mjs";
import { command, family, pss, rss, ticks } from "./cpu.mjs";

const seconds = Number(process.argv[2]) || 60, dir = path.resolve(process.argv[3] || pluginDir), headless = process.argv[4] === "headless";
const engine = await cachedEngine(), site = await startBusySite(), scratch = scratchDir("w-"), root = path.join(scratch, "root");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const k = await startKernel(root);
try {
  await (await firstParty(k, scratch))(dir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const { id } = await rb("identities.create", { name: "Perf", engine: "system", systemBrowser: engine.executable });
  const w = await rb("launch", { identity: id, headless, windowSize: { width: 1400, height: 900 } });
  await sleep(5000);
  const all = family(k.child.pid), browser = family(all.find(p => command(p).startsWith(engine.executable)) ?? 0);
  const plugin = all.slice(1).filter(p => /plugin-host\/dist\/main\.js/.test(command(p))).at(-1); // the innermost: not a sandbox wrapper
  const mb = n => `${Math.round(n / 1024)} MB`;
  console.log(`${JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")).version}, ${headless ? "headless" : "own window"}: empty page: browser tree ${mb(pss(browser))} (${browser.length} processes), plugin ${mb(rss(plugin))}`);
  await rb("view.navigate", { window: w.windowId, url: site.url(`/busy.html?post=${seconds}`) });
  await sleep(2000);
  const now = () => ({ plugin: ticks(plugin), kernel: ticks(k.child.pid), browser: ticks(family(browser[0])) });
  const report = site.report, a = now(), t0 = Date.now();
  const timer = setInterval(() => console.log(`  ${Math.round((Date.now() - t0) / 1000)} s: plugin ${mb(rss(plugin))}, browser tree ${mb(pss(family(browser[0])))}`), Math.max(10_000, seconds * 100));
  const page = await report;
  clearInterval(timer);
  const b = now(), s = (Date.now() - t0) / 1000, cpu = key => `${((b[key] - a[key]) / s).toFixed(1)} %`;
  console.log(`  busy page, ${Math.round(s)} s: CPU plugin ${cpu("plugin")}, kernel ${cpu("kernel")}, browser ${cpu("browser")}; plugin ${mb(rss(plugin))}, browser tree ${mb(pss(family(browser[0])))}`);
  console.log(`  the page: ${JSON.stringify(page)}`);
  await rb("close", { window: w.windowId });
} finally { await k.stop(); site.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
process.exit(0);
