// The gate before both are published: the 43 uploads with the real Real Browser (PKM_REALBROWSER: its built plugin folder) in a real
// Chromium on a real kernel, files from the disk. Its stand-in in the other tests must not promise more than it does.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { kernelHelpers, needsPkm } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";
import { formUploads } from "./support/form.mjs";
import { uploads } from "./support/tool.mjs";

const real = process.env.PKM_REALBROWSER, here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`;
const provides = real && JSON.parse(fs.readFileSync(path.join(real, "pkm-plugin.json"), "utf8")).provides.capabilities["pkm.realbrowser.job"];
const support = name => import(pathToFileURL(path.join(real, "tests/support", `${name}.mjs`)).href);
const engine = provides ? await (await support("engine")).cachedEngine() : null;
const bin = needsPkm || !provides ? null : simHelper();
const skip = needsPkm || !real && "needs Real Browser: set PKM_REALBROWSER to its built folder" || !provides && "this Real Browser has no pkm.realbrowser.job" || !engine.executable && engine.reason || !bin && "no cargo";
const wait = ms => new Promise(r => setTimeout(r, ms));

/** A kernel with both plugins and a browser "TOOL" whose own tab shows the page. */
async function begin(t, form = false) {
  const { startKernel, firstParty, scratchDir } = await support("kernel"), h = await kernelHelpers();
  const scratch = fs.realpathSync(scratchDir("pkm-desktop-real-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }));
  const html = fs.readFileSync(path.join(here, form ? "tests/support/tool-form.html" : "tests/support/tool.html"), "utf8").replace("window.sent.push({ id, file,", "navigator.sendBeacon(\"/sent\", JSON.stringify({ id, file, task: $(\"#task\").value, judges: $(\"#judges\").value })); window.sent.push({ id, file,");
  const sent = [], server = http.createServer((q, r) => {
    if (q.url !== "/sent") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(html); return; }
    let body = "";
    q.on("data", d => { body += d; }).on("end", () => { sent.push(JSON.parse(body)); r.end(); });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/groups`, folder = path.join(scratch, "First1k"), job = (form ? formUploads : uploads)(url, folder, path.posix);
  fs.mkdirSync(folder);
  for (const r of job.rows) fs.writeFileSync(r.file, "a\tb\n");
  const k = await startKernel(path.join(scratch, "root"));
  t.after(() => k.stop());
  const install = await firstParty(k, scratch), dir = path.join(scratch, "desktop");
  await install(real);
  for (const part of ["dist", "bin", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(dir, part), { recursive: true });
  fs.mkdirSync(path.join(dir, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(dir, "bin", platform, "pkm-desktop-helper"));
  const m = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify(m, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "dist", "bin"]);
  await k.call("plugins.install", { path: dir, bundled: true });
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 90_000 });
  const desktop = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 30_000 });
  const identity = await rb("identities.create", { name: "TOOL", engine: "system", systemBrowser: engine.executable });
  const { windowId } = await rb("launch", { identity: identity.id, headless: true, url });
  const task = async id => (await desktop("tasks.get", { taskId: id })).task;
  const until = async (id, so, ms = 90_000) => { for (const end = Date.now() + ms; ; await wait(60)) { const x = await task(id); if (so(x)) return x; if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify([x.state, x.reason, x.banner, x.steps.at(-1)])}`); } };
  const start = async rows => {
    const r = await k.call("tools.call", { name: "pkm.desktop/desktop_task", actor: "mcp:external/copilot:s1", arguments: { goal: "Upload the files", web: job.web, job: { title: "TOOL uploads", rows, steps: job.steps } } });
    const { taskId } = r.structuredContent ?? (r.content ? JSON.parse(r.content[0].text) : r);
    await desktop("user.grant", { taskId, decision: "allow" });
    return taskId;
  };
  return { k, rb, desktop, windowId, job, sent, task, until, start, tabs: async () => (await rb("state")).windows.find(w => w.id === windowId || w.windowId === windowId).tabs };
}

test("43 uploads in the real Real Browser: one permission, one review, each once with its own values; the user's tab stays in front", { skip, timeout: 170_000 }, async t => {
  const env = await begin(t), before = await env.tabs(), from = Date.now();
  const id = await env.start(env.job.rows), first = await env.until(id, x => x.state === "confirm" || x.endedAt);
  assert.equal(first.state, "confirm", JSON.stringify([first.reason, first.steps.at(-1)]));
  assert.deepEqual(first.confirm.lines.map(l => l.value), ["Textual Asset EN - Default (219747)", "Callout_English.tsv", "Callout_English-1k", "1,000", "3"]);
  assert.deepEqual(env.sent, [], "nothing before the yes");
  await env.desktop("user.confirm", { taskId: id, confirmId: first.confirm.confirmId, decision: "rest" });
  const end = await env.until(id, x => x.endedAt || x.request, 150_000);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.steps.at(-1)]));
  assert.deepEqual(env.sent, env.job.rows.map(r => ({ id: r.group, file: `${r.name}.tsv`, task: `${r.name}-1k`, judges: String(r.judges) })));
  assert.equal(end.usage.calls, 0);
  const own = (await env.tabs()).find(x => x.active);
  assert.equal(own?.targetId ?? own?.tabId, before[0].targetId ?? before[0].tabId, "the tab in front is still his");
  assert.deepEqual((await env.k.call("approvals.list", {})).approvals.filter(a => a.owner === "pkm.realbrowser"), [], "Real Browser asked nothing itself");
  console.log(`43 rows in ${Math.round((Date.now() - from) / 100) / 10} s`);
});

test("a form that is a table, its words not tied to the fields, links in a menu bar, values in cells of their own, another page after the submit", { skip, timeout: 170_000 }, async t => {
  const env = await begin(t, true), id = await env.start(env.job.rows.slice(0, 12)), first = await env.until(id, x => x.state === "confirm" && x.confirm || x.endedAt || x.request);
  assert.equal(first.state, "confirm", JSON.stringify([first.reason, first.request, first.steps.at(-1)]));
  assert.deepEqual(first.confirm.lines.map(l => l.value), ["Textual Asset EN - Default (219747)", "Callout_English.tsv", "Callout_English-1k", "1000", "3"]);
  await env.desktop("user.confirm", { taskId: id, confirmId: first.confirm.confirmId, decision: "rest" });
  const end = await env.until(id, x => x.endedAt || x.request, 150_000);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.steps.at(-1)]));
  assert.deepEqual(env.sent, env.job.rows.slice(0, 12).map(r => ({ id: r.group, file: `${r.name}.tsv`, task: `${r.name}-1k`, judges: String(r.judges) })));
  assert.ok(end.job.items.every(i => /Task ID: \d+/.test(i.note)), "what the page said about each");
});

test("one yes is for one row: the next one is asked about, and “Not this one” is not sent", { skip, timeout: 100_000 }, async t => {
  const env = await begin(t), id = await env.start(env.job.rows.slice(0, 3)), answers = ["proceed", "stop", "proceed"], asked = [];
  for (const decision of answers) {
    const x = await env.until(id, x => x.state === "confirm" && !asked.includes(x.confirm.confirmId) || x.endedAt);
    assert.equal(x.state, "confirm", JSON.stringify([x.reason, x.steps.at(-1)]));
    asked.push(x.confirm.confirmId);
    await env.desktop("user.confirm", { taskId: id, confirmId: x.confirm.confirmId, decision });
  }
  const end = await env.until(id, x => x.endedAt);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "failed", "done"]);
  assert.deepEqual(env.sent.map(s => s.file), ["Callout_English.tsv", "Headline_English.tsv"]);
});

test("the user hides the job's tab with his yes: nothing is pressed until he shows it again", { skip, timeout: 100_000 }, async t => {
  const env = await begin(t), before = (await env.tabs()).map(x => x.targetId ?? x.tabId), id = await env.start(env.job.rows.slice(0, 1));
  const x = await env.until(id, x => x.state === "confirm" || x.endedAt), tab = (await env.tabs()).map(x => x.targetId ?? x.tabId).find(i => !before.includes(i));
  await env.rb("tab.hide", { window: env.windowId, tab, on: true });
  await env.desktop("user.confirm", { taskId: id, confirmId: x.confirm.confirmId, decision: "proceed" });
  const p = await env.until(id, x => x.state === "paused" || x.endedAt);
  assert.equal(p.banner?.kind, "hidden", JSON.stringify([p.state, p.reason, p.banner]));
  assert.deepEqual(env.sent, []);
  await env.rb("tab.hide", { window: env.windowId, tab, on: false });
  assert.equal((await env.until(id, x => x.endedAt)).state, "done");
  assert.equal(env.sent.length, 1);
});
