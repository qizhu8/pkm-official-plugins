// A kernel with this plugin, a browser on a screen without a monitor, the imitated portals, and the user in front of them.
import fs from "node:fs";
import path from "node:path";
import { atEnd } from "../../../../test-support/end.mjs";
import { cachedEngine } from "./engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./kernel.mjs";
import { person, portal, random } from "./portal.mjs";
import { screen, tapBrowser, until } from "./tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
export const options = { skip: !engine.executable && engine.reason, timeout: 120_000 };
export { random, until };

export async function setup(t, { headless = false } = {}) {
  const display = headless ? null : await screen(t);
  if (!headless && !display) { t.skip("no Xvfb"); return null; }
  const scratch = scratchDir("pkm-rb-rec-");
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  const site = await portal(t), home = path.join(scratch, "home");
  fs.mkdirSync(home, { recursive: true });
  const k = await startKernel(path.join(scratch, "root"), [], { HOME: home, ...(display ? { DISPLAY: display } : {}) });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path });
  const w = await rb("launch", { identity: id, headless, url: "about:blank" }), eyes = await tap.connect(), me = person(eyes, until);
  me.tab = (await rb("state")).windows[0].tabs[0].targetId;
  const open = url => rb("view.navigate", { window: w.windowId, tab: me.tab, url });
  /** Runs steps again until they are over, or something is asked. */
  const run = async (p, ms = 110_000) => { const { run } = await rb("record.replay", { window: w.windowId, ...p }); return { run, ...await until(async () => { const s = await rb("record.run", { run, waitMs: 5000 }); return s.state !== "running" && s; }, "the steps to be over", ms) }; };
  /** As he sets it in the browser's own menu. */
  const zoom = async factor => {
    const worker = (await eyes.targets()).find(x => x.type === "service_worker" && x.url.startsWith("chrome-extension://"));
    await eyes.evaluate(worker.targetId, `chrome.tabs.query({}).then(l => Promise.all(l.map(t => chrome.tabs.setZoom(t.id, ${factor}))))`);
    me.zoom = factor;
  };
  const size = async (width, height) => { const { windowId } = await eyes.send("Browser.getWindowForTarget", { targetId: me.tab }); await eyes.send("Browser.setWindowBounds", { windowId, bounds: { width, height } }); };
  return { k, rb, id, w, eyes, me, site, scratch, home, display, open, run, zoom, size, fixture: name => fixture(k, scratch, name) };
}

/** What he shows PKM in the studio: from the list to the log of one job. */
export async function showLog({ me }, job, { search = true } = {}) {
  await me.click("Jobs");
  if (search) await me.enter("filter", job);
  await me.click(`job ${job}`);
  await me.click("Outputs + logs");
  await me.click("user_logs");
  await me.click("std_log.txt");
  const list = await me.where("lines");
  await me.press(list);
  await me.key("ArrowDown", "ArrowDown", 40);
  await me.key("Enter", "Enter", 13);
  await me.click("wrap");
}
