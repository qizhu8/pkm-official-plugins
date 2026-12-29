// Files a job of Desktop Control downloads: into the folder the user chose, under the row's name, never over another file; what the
// page gives instead of the file is told; what the user downloads himself meanwhile goes where it always goes.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { screen, tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };
const CSV = "name,score\nada,1\n\neve,2\n";
const PAGE = `<!doctype html><title>Results</title><a href="/file/result.csv">Get</a> <button onclick="window.open('/file/result.csv')">Get in a tab</button>
  <button onclick="setTimeout(() => { const a = document.createElement('a'); a.href = window.URL.createObjectURL(new Blob(['a\\tb\\n1\\t2\\n'])); a.download = 'export.tsv'; a.click(); }, 700)">Export</button>
  <a href="/file/empty.csv">Empty</a> <a href="/file/login.csv">Login</a> <a href="/file/setup.exe">Setup</a> <a href="http://localhost:PORT/file/result.csv">Storage</a> <a href="/file/slow.csv">Slow</a>`;

async function open(t, env = {}, headless = true) {
  const scratch = scratchDir("pkm-rb-down-"), open = new Set(), server = http.createServer((q, r) => {
    const name = /^\/file\/(.*)/.exec(q.url)?.[1];
    r.setHeader("content-type", name ? "application/octet-stream" : "text/html");
    if (!name) return r.end(PAGE.replace("PORT", server.address().port));
    r.setHeader("content-disposition", `attachment; filename="${name}"`);
    if (name === "slow.csv") { r.setHeader("content-length", "2000000"); r.write("x".repeat(1000)); open.add(r); return; }
    r.end(name === "empty.csv" ? "" : name === "login.csv" ? "<!DOCTYPE html><title>Sign in</title>" : CSV);
  });
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  await new Promise(r => server.listen(0, r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const home = path.join(scratch, "home"), folder = path.join(home, "Results");
  fs.mkdirSync(folder, { recursive: true });
  const k = await startKernel(path.join(scratch, "root"), [], { HOME: home, ...env });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  await fixture(k, scratch, "desktop");
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path }), site = `127.0.0.1:${server.address().port}`, url = `http://${site}/`;
  const w = await rb("launch", { identity: id, headless, url: `${url}mine` }), eyes = await tap.connect(), own = (await rb("state")).windows[0].tabs[0].targetId;
  const job = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.desktop", method: "job", params: { method, params: { job: "j", ...params } }, deadlineMs: 30_000 });
  const begin = async (more = {}) => k.call("tools.call", { name: "pkm.desktop/begin", arguments: { job: "j", title: "Results", windows: [w.windowId], sites: [site], folders: [], ...more } });
  await begin();
  const start = async (saveTo = [folder]) => { await job("allow", { by: "user:click", saveTo }); return (await job("open", { window: w.windowId, url, where: "tab" })).tab; };
  const press = async (tab, name) => { const s = await job("see", { tab }); return job("do", { tab, actions: [{ type: "click", ref: s.elements.find(e => e.name === name).ref }] }); };
  return { k, rb, w, id, eyes, own, folder, home, open, url, job, begin, start, press, get: async (tab, link, name, more = {}) => { const e = await job("expect", { tab, folder, name, ...more }); assert.equal(e.status, "ok", JSON.stringify(e)); await press(tab, link); return { expect: e.expect, ...await job("got", { expect: e.expect, ms: 10_000 }) }; } };
}

test("each row's file is saved under its name, checked, and never over another; what is no file is told", options, async t => {
  const p = await open(t), { job, folder, get } = p, there = () => fs.readdirSync(folder).sort();
  fs.writeFileSync(path.join(folder, "old.csv"), "x\n");
  // For the card, before anything is allowed.
  assert.deepEqual((await job("files", { folder, names: ["old.csv", "new.csv", "a/b.csv", "con.txt"] })).files.map(f => [f.exists, !!f.bad]), [[true, false], [false, false], [false, true], [false, true]]);
  for (const saveTo of ["/etc", path.join(p.home, ".ssh"), "relative"]) await assert.rejects(job("allow", { by: "user:click", saveTo: [saveTo] }), /BAD_FOLDER/, saveTo);
  fs.symlinkSync("/etc", path.join(p.home, "link"));
  await assert.rejects(job("allow", { by: "user:click", saveTo: [path.join(p.home, "link")] }), /BAD_FOLDER/, "where a link leads counts");
  const tab = await p.start();
  assert.deepEqual(await job("expect", { tab, folder: p.home, name: "a.csv" }), { status: "folder", folder: p.home }, "only the folder he chose");

  const a = await get(tab, "Get", "ada – group 1");
  assert.deepEqual([a.state, a.name, a.size, a.lines], ["saved", "ada – group 1.csv", CSV.length, 3], JSON.stringify(a));
  assert.equal(fs.readFileSync(path.join(folder, a.name), "utf8"), CSV);
  const b = await get(tab, "Get in a tab", "eve.csv");
  assert.equal(b.name, "eve.csv", `started in a tab the page opened: ${JSON.stringify(b)}`);
  assert.deepEqual((r => [r.state, r.name, r.lines])(await get(tab, "Export", "made.tsv")), ["saved", "made.tsv", 2], "prepared by the page first");
  assert.deepEqual((await job("files", { folder, names: ["eve.csv", "made.tsv", "next.csv"], lines: true })).files.map(f => [f.exists, f.lines]), [[true, 3], [true, 2], [false, undefined]], "what a second run can leave out");

  // Never over another without his yes.
  assert.equal((await job("expect", { tab, folder, name: "old.csv" })).status, "exists");
  const late = await get(tab, "Get", "old");
  assert.deepEqual([late.state, late.kind], ["failed", "exists"]);
  assert.equal(fs.readFileSync(path.join(folder, "old.csv"), "utf8"), "x\n");
  assert.equal((await job("got", { expect: late.expect, name: "old 2", ms: 5000 })).name, "old 2.csv", "the file was kept meanwhile");
  assert.equal((await get(tab, "Get", "old.csv", { overwrite: true })).state, "saved");

  assert.deepEqual([(await get(tab, "Empty", "e")).kind, (await get(tab, "Login", "l")).kind, (await get(tab, "Setup", "s")).kind, (await get(tab, "Get", "t.pdf")).kind], ["empty", "web-page", "program", "type"]);
  assert.deepEqual((await p.press(tab, "Storage")).status, "site");
  assert.deepEqual(there(), ["ada – group 1.csv", "eve.csv", "made.tsv", "old 2.csv", "old.csv"], "and nothing half done");

  // No agent gets at them.
  await p.rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  const list = await p.k.call("tools.call", { name: "pkm.realbrowser/downloads", actor: "mcp:external/copilot:1a2b", arguments: { window: p.w.windowId } });
  assert.doesNotMatch(list.content[0].text, /result\.csv|export\.tsv/);
  // Hidden while it comes: it is not saved.
  const e = await job("expect", { tab, folder, name: "slow" });
  await p.press(tab, "Slow");
  await until(async () => (await job("got", { expect: e.expect, ms: 0 })).state === "running", "it comes");
  await p.rb("tab.hide", { window: p.w.windowId, tab });
  assert.equal((await job("got", { expect: e.expect, ms: 1000 })).status, "hidden");
  for (const r of p.open) r.destroy();
  assert.equal(there().length, 5);
});

test("a job that only looks gives, sends and saves nothing", options, async t => {
  const p = await open(t), { job, folder } = p;
  await p.begin({ look: true });
  await assert.rejects(job("allow", { by: "user:click", saveTo: [folder] }), /LOOK_ONLY/);
  const tab = await p.start([]);
  assert.equal((await job("see", { tab })).title, "Results");
  await assert.rejects(job("expect", { tab, folder, name: "a.csv" }), /LOOK_ONLY/);
  await assert.rejects(job("upload", { tab, ref: "x", files: [path.join(folder, "a")] }), /LOOK_ONLY/);
  await assert.rejects(job("do", { tab, actions: [{ type: "click", ref: "x" }], reviewed: { id: "1", label: "x", values: [] } }), /LOOK_ONLY/);
});

test("what the user downloads himself while a job waits for a file goes to his own folder", options, async t => {
  const display = await screen(t);
  if (!display) return t.skip("no Xvfb");
  const p = await open(t, { DISPLAY: display }, false), { job, folder } = p, tab = await p.start();
  const e = await job("expect", { tab, folder, name: "row" });
  await p.eyes.evaluate(p.own, "document.querySelector('a').click()");
  await until(() => fs.existsSync(path.join(p.home, "Downloads", "result.csv")), "his own file");
  assert.equal((await job("got", { expect: e.expect, ms: 0 })).state, "waiting", "it is not the row's");
  await p.press(tab, "Get");
  assert.equal((await job("got", { expect: e.expect, ms: 10_000 })).name, "row.csv");
  assert.deepEqual([fs.readdirSync(folder), fs.readdirSync(path.join(p.home, "Downloads"))], [["row.csv"], ["result.csv"]]);
  // One after another from the same page, also in a window of its own, where no real mouse presses.
  await job("end");
  await p.begin();
  await job("allow", { by: "user:click", saveTo: [folder] });
  const own = (await job("open", { window: p.w.windowId, url: p.url, where: "window" })).tab;
  for (const n of ["1", "2", "3"]) assert.equal((await p.get(own, n === "2" ? "Export" : "Get", n)).state, "saved", n);
});
