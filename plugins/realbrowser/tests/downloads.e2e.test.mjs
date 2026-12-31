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
  <a href="/file/empty.csv">Empty</a> <a href="/file/login.csv">Login</a> <a href="/file/setup.exe">Setup</a> <a href="http://localhost:PORT/file/result.csv">Storage</a> <a href="/file/slow.csv">Slow</a> <a href="/file/never.csv">Never</a>`;

async function open(t, env = {}, headless = true) {
  const scratch = scratchDir("pkm-rb-down-"), open = new Set(), server = http.createServer((q, r) => {
    const name = /^\/file\/(.*)/.exec(q.url)?.[1];
    r.setHeader("content-type", name ? "application/octet-stream" : "text/html; charset=utf-8");
    if (q.url.startsWith("/tasks")) return r.end(TASKS);
    if (q.url === "/plain.csv") { r.setHeader("content-type", "text/csv"); return r.end(CSV); }
    if (name === "never.csv") { open.asked = true; return; }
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
  // A server that does not answer keeps the page from answering, too: once the file is given up, the page is free at once.
  const never = await job("expect", { tab, folder, name: "never" }), pressed = p.press(tab, "Never").catch(() => undefined);
  await until(() => p.open.asked, "it was asked for");
  await job("drop", { expect: never.expect });
  const from = Date.now();
  assert.equal((await job("see", { tab })).status, "ok"); assert.ok(Date.now() - from < 5000, `${Date.now() - from} ms`);
  await pressed;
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

const TASKS = `<!doctype html><title>Tasks</title><a href="/file/result.csv">Get</a>
  <a id="named" href="/plain.csv" download="named.csv">Named</a> <a id="made" download="made.txt">Made</a> <a id="slow" href="/file/slow.csv" download>Slow</a>
  <iframe id="frame" srcdoc="<a href='/file/framed.csv' download style='position:fixed;inset:0'>Framed</a>" width="200" height="40"></iframe>
  <form action="/tasks"><label>Search tasks <input name="q"></label><button>Search</button></form>
  <form action="/tasks" id="other"><input name="note"><button>Go on</button></form>
  <select id="boat"><option>Choose…</option><option>Ferry</option><option>Delete boat</option></select>
  <button id="more" aria-haspopup="menu" onclick="m.hidden = !m.hidden">Actions</button>
  <div role="menu" id="m" hidden><button role="menuitem">Rename</button><button role="menuitem">Delete task</button></div><p id="out"></p>
  <div style="height:3000px"></div><section style="content-visibility:auto"><p>Far below</p><form id="far"><input name="x"><button type="button" onclick="document.title='SENT'">Send it</button></form></section>
  <script>made.href = URL.createObjectURL(new Blob(["made here"])); boat.onchange = () => out.textContent = "boat " + boat.value; for (const b of m.children) b.onclick = () => { out.textContent = b.textContent; m.hidden = true; };</script>`;
test("an agent's click that becomes a file goes on at once and gives the file; a search is not sent; a menu's entry by its words", options, async t => {
  const p = await open(t), call = async (name, args) => { const r = await p.k.call("tools.call", { name: `pkm.realbrowser/${name}`, actor: "mcp:external/copilot:1a2b", arguments: { window: p.w.windowId, ...args }, deadlineMs: 30_000 }); return { ...JSON.parse(r.content[0].text), whole: r }; };
  await p.rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  await call("navigate", { url: `${p.url}tasks` });
  const act = (...actions) => call("act", { actions }), out = async () => (await call("read", { what: "text", selector: "#out" })).text;
  const at = Date.now(), got = await act({ type: "click", selector: "a" });
  assert.ok(Date.now() - at < 5000, `${Date.now() - at} ms`);
  assert.deepEqual([got.status, got.downloads?.map(d => d.name)], ["completed", ["result.csv"]], JSON.stringify(got));
  const guid = got.downloads[0].guid, file = await until(async () => { const f = await call("downloads", { guid }); return f.state === "completed" && f; }, "the file");
  assert.equal(file.whole.structuredContent.blob.size, CSV.length, "a value of its own, not only a text");
  // Links that say themselves that they are a file: no page is even begun. One that is made in the page, and one inside a frame.
  const since = Date.now(), three = await act({ type: "click", selector: "#named" }, { type: "click", selector: "#made" }, { type: "click", selector: "#frame" });
  assert.ok(Date.now() - since < 5000, `${Date.now() - since} ms for three`);
  assert.deepEqual(three.downloads?.map(d => d.name), ["named.csv", "made.txt", "framed.csv"], JSON.stringify(three));
  // Still coming: said so, without a file; asked again, it is there.
  const [slow] = (await act({ type: "click", selector: "#slow" })).downloads, early = await call("downloads", { guid: slow.guid });
  assert.deepEqual([slow.state, early.state, early.blob, early.whole.structuredContent], ["inProgress", "inProgress", undefined, undefined]);
  for (const r of p.open) r.end("x".repeat(1_999_000));
  assert.equal((await until(async () => { const f = await call("downloads", { guid: slow.guid }); return f.state === "completed" && f; }, "the slow file")).blob.size, 2_000_000);
  assert.deepEqual((r => [r.url, r.downloads?.length])(await call("navigate", { url: `${p.url}file/result.csv` })), [`${p.url}tasks`, 1], "an address that is a file");

  assert.equal((await act({ type: "type", selector: "[name=q]", text: "a" }, { type: "click", selector: "form button" })).url, `${p.url}tasks?q=a`);
  assert.equal((await act({ type: "type", selector: "[name=q]", text: "b\n" })).url, `${p.url}tasks?q=b`);
  assert.equal((await act({ type: "click", selector: "#other button" })).status, "approval-required", "any other form is asked about");
  assert.equal((await act({ type: "click", selector: "#far button" })).status, "approval-required", "also one that is not drawn yet");
  assert.match((await call("read", { what: "text" })).text, /Far below/);

  await act({ type: "choose", selector: "#boat", option: "ferry" });
  assert.equal(await out(), "boat Ferry");
  assert.match((await act({ type: "choose", selector: "#boat", option: "Canoe" })).results[0].error, /there are: Choose… \| Ferry \| Delete boat/);
  await act({ type: "choose", selector: "#more", option: "Rename" });
  assert.equal(await out(), "Rename");
  // What the entry does is known only when the menu is open: asked then, and not pressed.
  const ask = await act({ type: "choose", selector: "#more", option: "Delete task" });
  assert.deepEqual([ask.status, await out()], ["approval-required", "Rename"]);
  await p.k.call("approvals.decide", { id: ask.approvalId, decision: "approve" });
  assert.equal((await call("act", { actions: [{ type: "choose", selector: "#more", option: "Delete task" }], approval: ask.approvalId })).status, "completed");
  assert.equal(await out(), "Delete task");
  // A list can act as soon as something is chosen: asked before.
  const remove = { type: "choose", selector: "#boat", option: "Delete boat" }, first = await act(remove);
  assert.deepEqual([first.status, await out()], ["approval-required", "Delete task"]);
  await p.k.call("approvals.decide", { id: first.approvalId, decision: "approve" });
  assert.equal((await call("act", { actions: [remove], approval: first.approvalId })).status, "completed");
  assert.equal(await out(), "boat Delete boat");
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
