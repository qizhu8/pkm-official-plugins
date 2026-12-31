// A table job in Real Browser: the user's 43 uploads on a made-up work tool. The page is real (Chromium), Real Browser is a stand-in with
// the agreed interface, the helper is the real one on the fake desktop, and no model is asked anything.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setup, skip } from "./support/session.mjs";
import { fakeRealBrowser, SITE } from "./support/realbrowser.mjs";
import { uploads } from "./support/upload-tool.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const state = env => env.helper().request("sim.state");
const FOLDER = "C:\\Users\\me\\Lists";
const { rows: ROWS, steps: STEPS, web } = uploads(`https://${SITE}/groups`, FOLDER);

/** A job that is asked for; `go` presses Allow. */
async function begin(t, rows, { steps = STEPS, title = "Office uploads", before, ...more } = {}) {
  const browser = await fakeRealBrowser(t), env = await setup(t, [], { plugins: [browser.plugin], timing: { tabMs: 40, noticeMs: 0 }, ...more });
  before?.(browser);
  const start = async (r = rows, t = title) => (await env.start("Upload the files to Office, each to the task group of its language", { web, job: { title: t, rows: r, steps } })).taskId;
  const card = async kind => { for (let i = 0; i < 400; i++, await wait(10)) { const c = (await state(env)).overlay.card; if (c && c.kind === kind) return c; } throw new Error(`no card ${kind}: ${JSON.stringify((await state(env)).overlay.card)}`); };
  const review = async not => { for (let i = 0; i < 400; i++, await wait(10)) { const c = (await state(env)).overlay.card; if (c?.kind === "approve" && c.card !== not) return c; } throw new Error(`no review: ${JSON.stringify((await state(env)).overlay.card?.rows?.slice(0, 4))}`); };
  const over = id => env.until(id, x => ["done", "failed", "stopped", "denied"].includes(x.state), 90_000);
  return { ...env, browser, begin: start, card, review, over, allow: async () => { const c = await card("grant"); await env.click("grant", "allow"); return c; } };
}
const texts = c => c.rows.map(r => r.text ?? "").join("\n");

describe("a table of rows", { concurrency: 4 }, () => {
test("43 uploads: one permission with the whole table, one review, OK for the rest, each submitted once and with the right values", { skip, timeout: 120_000 }, async t => {
  const job = await begin(t, ROWS);
  const id = await job.begin();
  const c = await job.allow();
  const table = c.rows.find(r => r.style === "table");
  assert.deepEqual([table.columns, table.rows.length, table.rows[0]], [["43 rows", "file", "group", "readers"], 43, ["North_English", `${FOLDER}\\North_English.tsv`, "510747", "3"]]);
  assert.match(texts(c), /in Real Browser “Office”, in a page of its own, on tasks\.example[\s\S]*only from C:\\Users\\me\\Lists[\s\S]*No model decides/);
  const r = await job.review();
  assert.deepEqual(r.rows.filter(x => x.style === "pair").map(x => [x.text, x.value]), [["Task group", "Address List EN - Default (510747)"], ["File", "North_English.tsv"], ["Task name", "North_English-1k"], ["Records", "1000"], ["Readers", "3"]]);
  assert.deepEqual(r.buttons.map(b => b.label), ["OK, Submit", "Not this one", "OK for the rest of this job"]);
  assert.deepEqual(await job.browser.sent(), [], "nothing before the yes");
  await job.click(r.card, "rest");
  const end = await job.over(id);
  assert.equal(end.state, "done", end.reason);
  // Every page load is a new document: the stand-in's calls tell what was submitted.
  const submits = job.browser.calls.filter(([m, p]) => m === "do" && p.reviewed), values = p => p.reviewed.values.map(v => v.value);
  assert.equal(submits.length, 43);
  assert.deepEqual(submits.map(([, p]) => values(p)), ROWS.map((x, i) => [values(submits[i][1])[0], `${x.name}.tsv`, `${x.name}-1k`, String(x.readers)]));
  assert.deepEqual([end.usage.calls, job.model.state.calls, (await state(job)).looks], [0, 0, 0], "no model and no picture");
  assert.match(end.result.summary, /^43 of 43 done\. Sent, but not verified in a list/);
  for (let i = 0; i < 100 && job.browser.jobs.size; i++) await wait(20);
  assert.equal(job.browser.jobs.size, 0, "Real Browser is let go");
  assert.equal(await job.browser.own.evaluate(() => document.title), "Task groups");
  // The same job again, e.g. after PKM was restarted in the middle: nothing is submitted a second time.
  await assert.rejects(job.begin(), /done or submitted before/);
});

test("who asks is known to Real Browser from the agent's own call; it is asked nothing itself, and gets access only after Allow", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 1));
  const id = await job.begin();
  const [, begun, origin] = job.browser.calls.find(([m]) => m === "begin");
  assert.deepEqual([begun.sites, begun.folders, begun.windows, typeof origin], [[SITE], [FOLDER], ["w-office"], "string"]);
  assert.ok(!job.browser.calls.some(([m]) => m === "allow" || m === "open"));
  await job.allow();
  await job.click((await job.review()).card, "proceed");
  assert.equal((await job.over(id)).state, "done");
  assert.equal(job.browser.calls.find(([m]) => m === "allow")[1].by, "user:screen");
  assert.deepEqual((await job.browser.sent()), [{ id: "510747", file: "North_English.tsv", task: "North_English-1k", readers: "3" }]);
});

test("the first difference stops the row before anything is sent; the user leaves it out, and the job goes on", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 3), { steps: STEPS.map(s => s.do === "expect" ? { ...s, seconds: 1 } : s) });
  const id = await job.begin();
  await job.allow();
  let r = await job.review();
  await job.browser.page.context().addInitScript(() => document.addEventListener("DOMContentLoaded", () => { window.odd["South_English.tsv"] = "998"; }));
  await job.click(r.card, "proceed");
  const q = await job.card("answer");
  assert.match(q.title, /^South_English: the page is different here\.$/);
  assert.match(texts(q), /Records loaded: 998, expected 1000/);
  assert.deepEqual((await job.browser.sent()).map(s => s.file), ["North_English.tsv"]);
  await job.click(q.card, "choice-2");
  r = await job.review(r.card);
  await job.click(r.card, "proceed");
  const end = await job.over(id);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "failed", "done"]);
});

test("“Not this one” is not submitted and not asked again; a value that changed makes a yes void", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 2));
  const id = await job.begin();
  await job.allow();
  let r = await job.review();
  await job.click(r.card, "no");
  const second = await job.review(r.card);
  // After the yes, directly before the click, somebody changes a value: Real Browser reads them again and does not click.
  job.browser.before.do = async p => { if (p.reviewed) { job.browser.before.do = null; await job.browser.page.evaluate(() => { document.querySelector("#readers").value = "4"; }); } };
  await job.click(second.card, "proceed");
  const q = await job.card("answer");
  assert.match(texts(q), /Readers: 4, expected 3/);
  assert.deepEqual(await job.browser.sent(), []);
  await job.click(q.card, "choice-2");
  const end = await job.over(id);
  assert.deepEqual(end.job.items.map(i => [i.state, i.note]).slice(0, 1), [["failed", "you said: not this one"]]);
});

test("what the page shows changes while the question is open: that question is over, and the new one shows what is there now", { skip }, async t => {
  const steps = STEPS.map(s => s.do === "submit" ? { ...s, shows: s.shows.map(({ is: _, ...x }) => x) } : s), job = await begin(t, ROWS.slice(0, 1), { steps });
  const id = await job.begin();
  await job.allow();
  const r = await job.review();
  await job.browser.page.evaluate(() => { document.querySelector("#readers").value = "7"; });
  const now = await job.review(r.card);
  assert.equal(now.rows.find(x => x.text === "Readers").value, "7");
  await job.click(r.card, "proceed");
  assert.equal((await job.task(id)).state, "confirm", "the old card's button is no answer");
  await job.click(now.card, "proceed");
  await job.over(id);
  assert.equal((await job.browser.sent())[0].readers, "7");
});

test("a submit whose result nobody can see is never repeated, neither now nor when the job is started again", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 2), { before: b => { b.refuse = async press => { b.refuse = null; await press(); throw new Error("the connection broke"); }; } });
  const id = await job.begin();
  await job.allow();
  const r = await job.review();
  await job.click(r.card, "proceed");
  const q = await job.card("answer");
  assert.match(q.title, /^North_English: it was submitted, but PKM cannot see whether it worked/);
  assert.deepEqual(q.buttons.map(b => b.label).slice(0, 2), ["Go on with the next", "Stop"], "no “Try again”");
  await job.click(q.card, "choice-1");
  const end = await job.over(id);
  assert.deepEqual(end.job.items.map(i => i.state), ["check", "open"]);
  const again = await job.begin(), c = await job.allow();
  assert.match(texts(c), /1 of them were done in an earlier run/);
  const next = await job.review();
  assert.match(next.caption, /South_English/);
  await job.click(next.card, "proceed");
  const second = await job.over(again);
  assert.deepEqual(second.job.items.map(i => i.state), ["check", "done"]);
});

test("moving the mouse and Esc twice interrupt nothing; Pause and Stop hold before the next call", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 2));
  const id = await job.begin();
  assert.match(texts(await job.allow()), /click Stop in the task list or in PKM Chat; Esc does not stop it/);
  await job.helper().request("sim.physical", { kind: "mouse", dx: 300 });
  const r = await job.review();
  await job.helper().request("sim.physical", { kind: "key", in: "notepad.exe" });
  await job.helper().request("sim.physical", { kind: "esc" });
  await wait(250);
  assert.equal((await job.task(id)).state, "confirm");
  assert.equal((await state(job)).overlay.panel.stop, "Only Stop ends this, not Esc");
  assert.equal((await state(job)).overlay.where.edge, null, "no frame: the screen is the user's");
  await job.helper().request("sim.physical", { kind: "card", card: "status", button: "pause" });
  await job.until(id, x => x.state === "paused");
  // It may still look; it does nothing any more.
  const acts = () => job.browser.calls.filter(([m]) => ["open", "do", "upload"].includes(m)).length, n = acts();
  await wait(300);
  assert.equal(acts(), n);
  await job.helper().request("sim.physical", { kind: "card", card: "status", button: "stop" });
  const end = await job.over(id);
  assert.deepEqual([end.state, end.job.items.map(i => i.state)], ["stopped", ["open", "open"]]);
  assert.deepEqual(await job.browser.sent(), []);
  assert.ok(r);
});

test("stopped in the middle of a row: neither PKM's question nor the half filled dialog in the page stays; what the user has in the tab does", { skip }, async t => {
  const dialogs = job => job.browser.page.locator("[role=dialog]").count(), ended = async job => { for (let i = 0; i < 200 && job.browser.jobs.size; i++) await wait(20); assert.equal(job.browser.jobs.size, 0); };
  const stop = (job, id) => job.host.callTool("pkm.desktop", "desktop_task_stop", { taskId: id });
  // While it is asked, and in the moment before the question is there.
  for (const early of [false, true]) {
    const job = await begin(t, ROWS.slice(0, 2)), id = await job.begin();
    let stopping;
    if (early) job.browser.before.point = async p => { if (p.kind === "review") stopping ??= stop(job, id); await stopping; };
    await job.allow();
    if (!early) { await job.review(); assert.equal(await dialogs(job), 1); stopping = stop(job, id); }
    assert.equal((await job.over(id)).state, "stopped");
    await stopping;
    await ended(job);
    await wait(200);
    assert.notEqual((await state(job)).overlay.card?.kind, "approve");
    assert.equal(await dialogs(job), 0, "no half dialog");
    assert.deepEqual(await job.browser.sent(), []);
  }
  const job = await begin(t, ROWS.slice(0, 1)), id = await job.begin();
  await job.allow();
  await job.review();
  job.browser.state = "user";
  await stop(job, id);
  await ended(job);
  assert.equal(await dialogs(job), 1, "it is theirs now");
});

test("the user works in the job's tab: it pauses at that step until Resume, reads the page again and goes on; a hidden tab waits by itself", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 1));
  let used = false;
  job.browser.before.upload = async () => { if (!used) { used = true; job.browser.state = "user"; } };
  const id = await job.begin();
  await job.allow();
  const p = await job.until(id, x => x.state === "paused");
  assert.equal(p.banner.text, "You are using this tab. Click Resume when PKM may go on.");
  await wait(250);
  const { panel } = (await state(job)).overlay;
  assert.equal(panel.steps.find(s => s.state === "now").text, p.banner.text);
  // Meanwhile the user closed the dialog and opened it again: what PKM knew of the page is worth nothing.
  await job.browser.page.evaluate(() => { document.querySelector("#no").click(); });
  await wait(120);
  assert.equal((await job.task(id)).state, "paused", "not by itself");
  await job.browser.page.evaluate(() => dialog("510747", "Normal"));
  await job.helper().request("sim.physical", { kind: "card", card: "status", button: "resume" });
  // They had the tab: whether they did the row is asked first.
  const mine = await job.card("answer");
  assert.match(mine.title, /did you do this row yourself\?/);
  await job.click(mine.card, "choice-1");
  const r = await job.review();
  assert.equal(r.rows.find(x => x.text === "File").value, "North_English.tsv");
  // They say yes, and hide the tab in the same moment: nothing is pressed; it goes on when the tab is shown, with the same yes.
  job.browser.before.do = async q => { if (q.reviewed && !job.browser.once) { job.browser.once = true; job.browser.state = "hidden"; } };
  await job.click(r.card, "proceed");
  const h = await job.until(id, x => x.state === "paused");
  assert.equal(h.banner.text, "You hid this tab. PKM goes on when you show it again.");
  await wait(150);
  assert.deepEqual([await job.browser.sent(), (await job.task(id)).state], [[], "paused"]);
  job.browser.state = "ok";
  assert.equal((await job.over(id)).state, "done");
  assert.equal((await job.browser.sent()).length, 1);
});

test("steps are checked before anybody is asked", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 1));
  for (const [steps, why] of [[[{ do: "click" }], /needs name/], [[{ do: "fill", name: "x", with: "{nope}" }], /\{nope\} is no column/], [[{ do: "submit", name: "Submit" }], /needs then/], [[{ do: "run" }], /do must be one of/], [[{ do: "press", keys: ["CTRL", "S"] }], /one key/]])
    await assert.rejects(job.start("x", { web, job: { title: "x", rows: ROWS.slice(0, 1), steps } }), why);
  await assert.rejects(job.start("x", { web: { ...web, browser: "Work" }, job: { title: "x", rows: ROWS.slice(0, 1), steps: STEPS } }), /name the browser in web\.browser: “Office”/);
  await assert.rejects(job.start("x", { web, job: { title: "x", rows: [{ name: "a", file: "C:\\a", group: "" }], steps: STEPS } }), /every row needs the same columns/);
});
});
