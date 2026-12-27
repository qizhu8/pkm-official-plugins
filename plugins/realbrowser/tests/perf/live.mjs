// The live view as the user has it: the My browser page in the PKM shell showing a hidden window, measured in the view:
// frames drawn and bytes received per second, the time from a mouse press to the picture that shows its effect, the
// sharpness of the picture once the page is still, CPU of the plugin, the kernel and the engine.
//   node tests/perf/live.mjs [seconds per scene = 10] [plugin folder = this one] [device scale = 1.5]
import fs from "node:fs";
import path from "node:path";
import { cachedEngine } from "../support/engine.mjs";
import { firstParty, pluginDir, scratchDir, startKernel, uiShell } from "../support/kernel.mjs";
import { startBusySite } from "./busy-site.mjs";
import { command, family, median, ticks } from "./cpu.mjs";

const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright");
const seconds = Number(process.argv[2]) || 10, dir = path.resolve(process.argv[3] || pluginDir), scale = Number(process.argv[4]) || 1.5;
const engine = await cachedEngine(), site = await startBusySite(), scratch = scratchDir("l-"), root = path.join(scratch, "root");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const k = await startKernel(root, ["--http", "127.0.0.1:0", "--ui", uiShell]);
let browser;
try {
  await (await firstParty(k, scratch))(dir);
  const web = await k.web();
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const { id } = await rb("identities.create", { name: "Perf", engine: "system", systemBrowser: engine.executable });
  const w = await rb("launch", { identity: id, headless: true, url: "about:blank" });
  const all = family(k.child.pid), engineTop = all.find(p => command(p).startsWith(engine.executable));
  const plugin = all.slice(1).filter(p => /plugin-host\/dist\/main\.js/.test(command(p))).at(-1);
  browser = await chromium.launch({ executablePath: engine.executable, args: [`--force-device-scale-factor=${scale}`, "--window-size=1700,1400"] });
  const page = await browser.newPage({ viewport: null });
  await page.goto(`${web.url}#token=${web.token}`);
  await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`);
  await page.reload();
  const view = page.frameLocator('iframe[data-plugin="pkm.realbrowser"]');
  await view.locator("#list .pkm-tree-item").first().click();
  await view.locator('#parts [data-value="live"]').click();
  await view.locator("#liveView canvas[data-frames]").waitFor();
  // The same room for the page in every version: without the Inspector.
  if (await view.locator("#inspectorSide").isVisible()) await view.locator("#inspectToggle").click();
  await sleep(1000);
  const frame = await (await page.locator('iframe[data-plugin="pkm.realbrowser"]').elementHandle()).contentFrame();
  await frame.evaluate(() => {
    window.perf = { bytes: 0, replies: 0, last: 0 };
    addEventListener("message", e => { const f = e.data?.type === "pkm.reply" && e.data.result?.frame; if (f?.data) { perf.replies++; perf.bytes += f.data.length; perf.last = f.width; } });
    window.press = () => new Promise(done => {
      const c = document.querySelector("#liveView canvas"), g = c.getContext("2d", { willReadFrequently: true }), box = c.getBoundingClientRect(), dpr = devicePixelRatio;
      const isBlue = () => { const d = g.getImageData(20 * dpr, 20 * dpr, 1, 1).data; return d[2] > d[0]; };
      const was = isBlue(), t0 = performance.now(), at = { clientX: box.left + 300, clientY: box.top + 300, bubbles: true, cancelable: true, button: 0, detail: 1 };
      c.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 })); dispatchEvent(new MouseEvent("mouseup", { ...at, buttons: 0 }));
      (function poll() { if (isBlue() !== was) return done(performance.now() - t0); if (performance.now() - t0 > 5000) return done(5000); requestAnimationFrame(poll); })();
    });
  });
  console.log(`${JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8")).version}, pane ${await frame.evaluate(() => { const b = document.querySelector("#liveView").getBoundingClientRect(); return `${Math.round(b.width)}×${Math.round(b.height)} at ${devicePixelRatio}`; })}\n| scene | frames/s | kB/frame | MB/s | press → picture ms (median, worst) | picture width when still | CPU plugin | kernel | engine |\n|---|---|---|---|---|---|---|---|---|`);
  const scene = async (name, url, during, presses = 12) => {
    await rb("view.navigate", { window: w.windowId, url: site.url(url) });
    await sleep(2500);
    const read = async () => ({ ...(await frame.evaluate(() => ({ ...perf, frames: Number(document.querySelector("#liveView canvas").dataset.frames) }))), t: Date.now(), plugin: ticks(plugin), kernel: ticks(k.child.pid), engine: ticks(family(engineTop)) });
    const a = await read(), end = Date.now() + seconds * 1000;
    await during(end);
    const b = await read(), s = (b.t - a.t) / 1000, pct = key => `${((b[key] - a[key]) / s).toFixed(0)} %`, n = b.replies - a.replies;
    const times = [];
    for (let i = 0; i < presses; i++) { times.push(await frame.evaluate(() => press())); await sleep(150 + 37 * i % 200); }
    await sleep(2500);
    const still = /still/.test(url) ? (await read()).last : "–";
    console.log(`| ${name} | ${((b.frames - a.frames) / s).toFixed(1)} | ${n ? Math.round((b.bytes - a.bytes) / n / 1024) : 0} | ${((b.bytes - a.bytes) / s / 1e6).toFixed(2)} | ${Math.round(median(times))}, ${Math.round(Math.max(...times))} | ${still} | ${pct("plugin")} | ${pct("kernel")} | ${pct("engine")} |`);
  };
  const wait = async end => sleep(end - Date.now());
  await scene("still page", "/busy.html?quiet=1&still=1", wait);
  await scene("animated page", "/busy.html?quiet=1", wait);
  await scene("scrolling", "/busy.html?quiet=1&still=1", async end => {
    const box = await view.locator("#liveView").boundingBox();
    await page.mouse.move(box.x + 400, box.y + 400);
    for (let i = 0; Date.now() < end; i++) { await page.mouse.wheel(0, Math.floor(i / 60) % 2 ? -60 : 60); await sleep(16); }
  });
  await rb("close", { window: w.windowId });
} finally { await browser?.close(); await k.stop(); site.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
process.exit(0);
