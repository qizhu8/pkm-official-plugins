// A table and a goal with the real Real Browser (PKM_REALBROWSER: its built plugin folder) in a real Chromium on a real kernel: the
// model (scripted) does the first row, the others go without it, in the tab the user has open. Its stand-in in lesson.test.mjs must
// not promise more than it does.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { needsPkm } from "../../../test-support/pkm.mjs";
import { setup, skip as noSim } from "./support/session.mjs";
import { ROOMS, PARCELS } from "./support/sites.mjs";

const real = process.env.PKM_REALBROWSER, support = name => import(pathToFileURL(path.join(real, "tests/support", `${name}.mjs`)).href);
const engine = real && !needsPkm ? await (await support("engine")).cachedEngine() : null;
const skip = noSim || needsPkm || !real && "needs Real Browser: set PKM_REALBROWSER to its built folder" || !engine.executable && engine.reason;
const wait = ms => new Promise(r => setTimeout(r, ms));
const said = m => m.map(x => typeof x.content === "string" ? x.content : x.content.map(p => p.text ?? "").join("")).join("\n");
const id = (m, name) => [...said(m).matchAll(new RegExp(`^(?:[+~] )?(\\S+) \\S+ "${name}"`, "gm"))].at(-1)[1];
const web = (intent, steps) => ({ name: "web", arguments: { intent, steps } }), done = proof => ({ name: "done", arguments: { status: "done", summary: "Done.", proof } });

async function begin(t, html, script) {
  const { startKernel, firstParty, fixture, scratchDir } = await support("kernel"), scratch = fs.realpathSync(scratchDir("pkm-lesson-")), posted = [];
  const server = http.createServer((q, r) => {
    if (q.method !== "POST") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(html); return; }
    let body = "";
    q.on("data", d => { body += d; }).on("end", () => { posted.push(JSON.parse(body)); r.setHeader("content-type", "application/json"); r.end("{}"); });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const k = await startKernel(path.join(scratch, "root"));
  // A task still says goodbye to Real Browser while the kernel stops already: that is no fault of the test.
  let over = false;
  atEnd(t, async () => { over = true; await k.stop().catch(() => undefined); server.closeAllConnections(); server.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  await (await firstParty(k, scratch))(real);
  await fixture(k, scratch, "desktop");
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 }), url = `http://127.0.0.1:${server.address().port}/`;
  const identity = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: engine.executable }), { windowId } = await rb("launch", { identity: identity.id, headless: true, url });
  // Desktop Control runs beside the kernel with a simulated screen; what it asks of Real Browser goes to the real one.
  const calls = [], methods = ["windows", "pages", "begin", "allow", "renew", "resume", "end", "open", "allowSite", "see", "point", "places", "picture", "show", "value", "watch", "do", "upload", "wait", "blind"];
  const forward = Object.fromEntries(methods.map(method => [method, async params => { if (over) throw new Error("the kernel is stopped"); calls.push([method, params]); return k.call("capabilities.call", { capability: "pkm.desktop", method: "job", params: { method, params }, deadlineMs: 90_000 }); }]));
  const plugin = { manifest: { schema: "pkm.plugin/v3", id: "pkm.realbrowser", name: "Real Browser", description: "the real one", version: "0.9.2", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.realbrowser.job": 1 } }, files: {} }, definition: { capabilities: { "pkm.realbrowser.job": forward } } };
  const env = await setup(t, script, { plugins: [plugin], timing: { noticeMs: 0 } });
  const run = async (rows, more = {}) => {
    const { taskId } = await env.start("Enter each row of the table", { web: { url }, job: { title: "The list", rows, ...more } });
    for (let i = 0; i < 300 && (await env.helper().request("sim.state")).overlay.card?.card !== "grant"; i++) await wait(10);
    const card = (await env.helper().request("sim.state")).overlay.card;
    await env.helper().request("sim.scene", { show: "secure-off" }).catch(() => undefined);
    await env.click("grant", "allow");
    return { taskId, card };
  };
  return { ...env, posted, calls, run, scratch, tabs: async () => (await rb("state")).windows.find(w => (w.id ?? w.windowId) === windowId).tabs };
}
const next = (env, taskId) => env.until(taskId, x => x.state === "confirm" && x.confirm || x.request || x.endedAt, 40_000);

test("a file for each row in the user's open tab: the model does the first, the others need none, each with the page's own number", { skip, timeout: 120_000 }, async t => {
  const env = await begin(t, PARCELS, [
    () => web("Open the list of the depot", [{ do: "click", name: "Options", in: "{depot}" }, { do: "click", name: "New list" }]),
    () => web("Give it the file and the drivers", [{ do: "upload", name: "List", file: "{file}" }, { do: "expect", text: "Lines read: 250" }, { do: "fill", name: "Drivers", with: "{drivers}" }]),
    m => web("Submit", [{ do: "submit", id: id(m, "Submit"), shows: [{ label: "Lines", after: "Lines read", is: "250" }] }]),
    m => done(/The parcel list was taken over\. Order number: \d+/.exec(said(m))[0]),
  ]);
  const rows = ["north", "south", "west", "north-2"].map((name, i) => ({ name, file: path.join(env.scratch, `${name}.csv`), depot: ["D-114", "D-115", "D-116"][i % 3], drivers: 2 + i }));
  for (const r of rows) fs.writeFileSync(r.file, "a,b\n");
  const before = (await env.tabs()).length, { taskId, card } = await env.run(rows), first = await next(env, taskId);
  assert.match(JSON.stringify(card), /Works in your open tab “Parcels”/);
  assert.equal(first.state, "confirm", JSON.stringify([first.reason, first.request, first.steps.at(-1)]));
  assert.deepEqual(env.posted, []);
  await env.click(first.confirm.confirmId, "rest");
  const from = Date.now(), end = await env.until(taskId, x => x.endedAt || x.request, 60_000);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.job.items, end.steps.at(-1)]));
  assert.deepEqual(env.posted.map(p => [p.depot, p.file, p.drivers]), rows.map(r => [r.depot, `${r.name}.csv`, String(r.drivers)]));
  assert.deepEqual([env.model.state.calls, end.job.items.slice(1).map(i => i.calls), end.job.items.every(i => /^7\d{4}$/.test(i.got))], [4, [0, 0, 0], true]);
  assert.equal((await env.tabs()).length, before, "no other tab");
  t.diagnostic(`${Math.round((Date.now() - from) / 3)} ms a row`);
});

test("labels, a list, a date and a tick with the real one", { skip, timeout: 120_000 }, async t => {
  const env = await begin(t, ROOMS, [
    m => web("Fill in the request", [{ do: "fill", id: id(m, "Who"), with: "{name}" }, { do: "choose", id: id(m, "Room"), option: "{room}" }, { do: "fill", id: id(m, "Day"), with: "{day}" }, { do: "check", id: id(m, "Tea and coffee"), on: true }]),
    m => web("Send it", [{ do: "submit", id: id(m, "Send request") }]),
    () => done("Request received for Ann"),
  ]);
  const { taskId } = await env.run([["Ann", "Blue", "2027-01-04"], ["Bo", "Red", "2027-01-05"]].map(([name, room, day]) => ({ name, room, day }))), first = await next(env, taskId);
  assert.equal(first.state, "confirm", JSON.stringify([first.reason, first.request, first.steps.at(-1)]));
  await env.click(first.confirm.confirmId, "rest");
  const end = await env.until(taskId, x => x.endedAt || x.request, 60_000);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.steps.at(-1)]));
  assert.deepEqual(env.posted.map(p => [p.who, p.room, p.day, p.tea]), [["Ann", "Blue", "2027-01-04", true], ["Bo", "Red", "2027-01-05", true]]);
});
