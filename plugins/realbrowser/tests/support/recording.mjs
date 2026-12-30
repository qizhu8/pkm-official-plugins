// A kernel with this plugin, a browser on a screen without a monitor, the imitated portals, and the user in front of them.
import fs from "node:fs";
import path from "node:path";
import { atEnd } from "../../../../test-support/end.mjs";
import { cachedEngine } from "./engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel, uiShell } from "./kernel.mjs";
import { person, portal, random } from "./portal.mjs";
import { screen, tapBrowser, until } from "./tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
export const options = { skip: !engine.executable && engine.reason, timeout: 120_000 };
export { random, until };

export async function setup(t, { headless = false, ui = false, args = "" } = {}) {
  const display = headless ? null : await screen(t);
  if (!headless && !display) { t.skip("no Xvfb"); return null; }
  const scratch = scratchDir("pkm-rb-rec-");
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  const site = await portal(t), home = path.join(scratch, "home");
  fs.mkdirSync(home, { recursive: true });
  const k = await startKernel(path.join(scratch, "root"), ui ? ["--http", "127.0.0.1:0", "--ui", uiShell] : [], { HOME: home, ...(display ? { DISPLAY: display } : {}) });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable, "tap", args), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path });
  const w = await rb("launch", { identity: id, headless, url: "about:blank" }), eyes = await tap.connect(), me = person(eyes, until);
  me.tab = (await rb("state")).windows[0].tabs[0].targetId;
  const open = url => rb("view.navigate", { window: w.windowId, tab: me.tab, url });
  /** Runs steps again until they are over, or something is asked. */
  const run = async (p, ms = 110_000) => { const { run } = await rb("record.replay", { window: w.windowId, ...p }); return { run, ...await until(async () => { const s = await rb("record.run", { run, waitMs: 5000 }); return s.state !== "running" && s; }, "the steps to be over", ms) }; };
  /** As he sets it in the browser's own menu. */
  const zoom = async factor => {
    const worker = (await eyes.targets()).find(x => x.type === "service_worker" && x.url.startsWith("chrome-extension://"));
    await eyes.evaluate(worker.targetId, `chrome.tabs.query({}).then(l => Promise.all(l.map(t => chrome.tabs.setZoom(t.id, ${factor}))))`);
  };
  const size = async (width, height) => { const { windowId } = await eyes.send("Browser.getWindowForTarget", { targetId: me.tab }); await eyes.send("Browser.setWindowBounds", { windowId, bounds: { width, height } }); };
  /** My browser, in PKM's own window. */
  const mine = async lang => {
    const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright"), web = await k.web(), browser = await chromium.launch({ executablePath: engine.executable });
    atEnd(t, () => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1180, height: 900 }, locale: lang })).newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(`${web.url}#token=${web.token}`);
    await page.goto(`${web.url}#preview=1&view=${encodeURIComponent("pkm.realbrowser/browser")}`); await page.reload();
    return { page, errors, web, view: page.frameLocator('iframe[data-plugin="pkm.realbrowser"]') };
  };
  /** The frame and the bar as the browser itself has them: the page has no way to them. */
  const bar = async () => { const s = await eyes.session(me.tab), { root } = await eyes.send("DOM.getDocument", { depth: -1, pierce: true }, s), find = n => n.localName === "pkm-record" ? n : [...n.children ?? []].map(find).find(Boolean), host = find(root);
    if (!host) return null;
    const [edge] = host.shadowRoots[0].children, bar = host.shadowRoots[0].children.at(-1), text = n => n.nodeType === 3 ? n.nodeValue : [...n.children ?? []].map(text).join(" "), style = n => n.attributes[n.attributes.indexOf("style") + 1], keys = bar.children.at(-1).children;
    return { frame: style(edge), text: text(bar), press: async word => { const q = (await eyes.send("DOM.getBoxModel", { nodeId: keys.find(x => text(x).trim() === word).nodeId }, s)).model.border; await me.press({ x: (q[0] + q[2]) / 2, y: (q[1] + q[5]) / 2 }, { bar: true }); } }; };
  return { bar, mine, k, rb, id, w, eyes, me, site, scratch, home, display, open, run, zoom, size, fixture: name => fixture(k, scratch, name) };
}

/** What he shows PKM in the studio: from the list to the log of one job. */
export async function showLog({ me }, job, { search = true } = {}) {
  await me.click("Jobs");
  if (search) await me.enter("filter", job);
  // Without it he looks through the list with the wheel.
  else {
    await me.where("scroller");
    const there = async () => await me.there(`job ${job}`) && (await new Promise(r => setTimeout(r, 200)), await me.there(`job ${job}`));
    for (let n = 0, step = 140; !await there(); n++) { if (n === 110) step = -140; if (n > 220) throw new Error("he does not find the job in the list"); await me.wheel("scroller", step); await new Promise(r => setTimeout(r, 90)); }
  }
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

export const PASSWORD = "Tr0ub4dor-seventeen";
/** In the data explorer: a new item with a password among its fields. */
export async function addItem({ me }, v) {
  await me.click(`db ${v.db}`);
  await me.click(`container ${v.container}`);
  await me.click("New item");
  await me.enter("item id", v.id);
  await me.click("owner");
  await me.click(`owner ${v.owner}`);
  await me.enter("note", v.note);
  await me.enter("access key", PASSWORD);
  await me.press(await me.where("size"));
  await me.key("ArrowDown", "ArrowDown", 40);
  await me.key("Enter", "Enter", 13);
  await me.click("Save");
}
/** A question in the editor, then one of the answers by its menu into a tab of its own, and its file. */
export async function askData(p, v) {
  const { me } = p;
  await me.click(`db ${v.db}`);
  await me.click(`container ${v.container}`);
  await me.click("editor");
  await me.type(`SELECT * WHERE owner = '${v.who}'`);
  await me.click("Run query");
  await until(() => p.site.did.some(d => d.query), "the answer");
  await me.click(`item ${v.item}`, { button: "right" });
  const tabs = new Set((await p.eyes.targets()).map(t => t.targetId));
  await me.click("menu Open in new tab");
  me.tab = await until(async () => (await p.eyes.targets()).find(t => t.type === "page" && !tabs.has(t.targetId))?.targetId, "the new tab");
  await me.click("Download");
}
const keyOf = (rec, example) => rec.params.find(p => p.example === example)?.key;

/** One flow recorded on one day and done again on another. Says what became of it and what really happened. */
export async function once(p, flow, a, b, { zoom = [1, 1], size = [[1100, 760], [1100, 760]], change = () => {}, waitMs } = {}) {
  const { rb, w, me, site, eyes } = p, first = me.tab, pick = (seed, l) => l[Math.floor(random(seed * 31 + flow.length)() * l.length)];
  site.seed = a; site.change = {}; site.login = false;
  const alone = async () => { for (const t of (await eyes.targets()).filter(t => t.type === "page" && t.targetId !== first)) await eyes.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {}); await eyes.send("Target.activateTarget", { targetId: first }); me.tab = first; };
  await alone();
  await p.size(...size[0]);
  let start, act, values, want, acted;
  const shown = pick(a, site.jobs).name, other = pick(b + 1, site.jobs.filter(j => j.name !== shown)).name, items = site.items, i = a % items.length, j = (i + 1 + b % (items.length - 1)) % items.length;
  if (flow === "log") {
    acted = d => d.some(x => x.lines === "Last 100 lines" && x.wrap && x.job === shown);
    start = site.home; act = () => showLog(p, shown, { search: a % 3 > 0 });
    values = rec => ({ [keyOf(rec, shown)]: other });
    want = d => { const l = d.at(-1); return l?.job === other && l.file === "std_log.txt" && l.lines === "Last 100 lines" && l.wrap === true; };
  } else if (flow === "item") {
    const v = { db: "People", container: "devices", id: `lamp-${a}`, owner: items[i].owner, note: "first of many" }, n = { id: `clock-${b}`, owner: items[j].owner, note: "Second, with ümlauts" };
    acted = d => d.some(x => x.saved?.id === v.id && x.saved.owner === v.owner && x.saved.key === PASSWORD);
    start = `${site.url}/data`; act = () => addItem(p, v);
    values = rec => ({ [keyOf(rec, v.id)]: n.id, [keyOf(rec, v.owner)]: n.owner, [keyOf(rec, v.note)]: n.note });
    want = d => { const s = d.at(-1)?.saved; return !!s && s.id === n.id && s.owner === n.owner && s.note === n.note && s.size === "Medium" && s.c === "devices" && s.key === "mine-now-22"; };
  } else {
    const v = { db: "Orders", container: "orders-live", who: items[i].owner, item: items[i].id }, n = { who: items[j].owner, item: items[j].id };
    acted = d => d.some(x => x.menu === "Open in new tab" && x.item === v.item);
    start = `${site.url}/data`; act = () => askData(p, v);
    values = rec => ({ [keyOf(rec, `SELECT * WHERE owner = '${v.who}'`)]: `SELECT * WHERE owner = '${n.who}'`, [keyOf(rec, v.item)]: n.item });
    want = (d, r) => d.some(x => x.menu === "Open in new tab" && x.item === n.item) && r.downloads.includes(`${n.item}.json`);
  }
  // The browser keeps a zoom for each site.
  await p.open(start);
  await p.zoom(zoom[0]);
  site.did.length = 0;
  await rb("record.start", { window: w.windowId, title: flow });
  await act();
  const flowed = Date.now();
  await until(() => acted(site.did), "what he did himself");
  const { id } = await rb("record.stop"), rec = await rb("record.get", { id });
  // Another day: other layout, zoom, window; and the first tab again.
  await alone();
  site.seed = b; change(site, { shown, other }); site.did.length = 0;
  await p.size(...size[1]); await p.zoom(zoom[1]);
  const files = new Set((await rb("state")).windows[0].downloads?.map(d => d.guid) ?? []);
  let r = await p.run({ id, tab: first, values: values(rec), ...(waitMs ? { waitMs } : {}) }), stops = [];
  for (let n = 0; n < 6 && !(r.state === "over" && r.outcome.status === "completed"); n++) {
    if (r.state === "asks") { stops.push("asks"); await p.k.call("approvals.decide", { id: r.approvalId, decision: "approve" }); r = { run: r.run, ...await until(async () => { const s = await rb("record.run", { run: r.run, waitMs: 3000 }); return s.state !== "running" && !(s.state === "asks" && s.approvalId === r.approvalId) && s; }, "on after the yes", 60_000) }; continue; }
    if (r.outcome.status === "yours" && r.outcome.why === "secret") { stops.push("secret"); await me.enter("access key", "mine-now-22"); r = await p.run({ again: r.run, from: r.outcome.index }); continue; }
    break;
  }
  if (flow === "data" && r.outcome.status === "completed") await until(() => want(site.did, { downloads: fs.readdirSync(path.join(p.home, "Downloads")) }), "the file in his folder", 5000).catch(() => {});
  const downloads = fs.existsSync(path.join(p.home, "Downloads")) ? fs.readdirSync(path.join(p.home, "Downloads")) : [];
  return { flow, a, b, rec, id, run: r.run, outcome: r.outcome, stops, right: want(site.did, { downloads }), did: site.did.slice(-2), shown, other, flowed };
}
