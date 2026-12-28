// A table job in Real Browser: the user's 43 uploads on a page like TOOL. The page is real (Chromium), Real Browser is a stand-in with
// the agreed interface, the helper is the real one on the fake desktop, and no model is asked anything.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, skip } from "./support/session.mjs";
import { fakeRealBrowser, SITE } from "./support/realbrowser.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const state = env => env.helper().request("sim.state");
const FOLDER = "C:\\Users\\me\\TOOL\\First1k";
const LANGS = { English: ["219747", 3], German: ["220729", 3], Spanish: ["220730", 3], French: ["220764", 3], Italian: ["220731", 2], Dutch: ["220732", 2], Portuguese: ["220733", 2], Japanese: ["220734", 2], Chinese: ["220735", 2] };
const ROWS = Object.entries(LANGS).flatMap(([lang, [group, judges]]) => ["Callout", "Description", "Headline", "SLAB-Headline", "Smart"].map(kind => ({ name: `${kind}_${lang}`, file: `${FOLDER}\\${kind}_${lang}.tsv`, group, judges }))).slice(0, 43);
const STEPS = [
  { do: "open", url: `https://${SITE}/groups`, say: "Open the task groups" },
  { do: "click", name: "Actions", in: "{group}" },
  { do: "click", name: "Upload Task", in: "menu Actions of {group}" },
  { do: "click", name: "Normal" },
  { do: "expect", text: "({group})" },
  { do: "upload", name: "Choose File", file: "{file}" },
  { do: "expect", text: "Records loaded: 1,000" },
  { do: "expect", name: "Task name", value: "{name}" },
  { do: "fill", name: "Task name", with: "{name}-1k" },
  { do: "fill", name: "How many judges", with: "{judges}" },
  { do: "expect", text: "judged by {judges} judges" },
  { do: "submit", name: "Submit", in: "Upload Normal task", then: "{name}.tsv: the task will be processed in the background", shows: [{ label: "Task group", after: "Task group:", is: undefined }, { label: "File", name: "Choose File", is: "{name}.tsv" }, { label: "Task name", name: "Task name", is: "{name}-1k" }, { label: "Records", after: "Records loaded", is: "1000" }, { label: "Judges", name: "How many judges", is: "{judges}" }] },
];
const web = { url: `https://${SITE}/groups`, browser: "TOOL" };

/** A job that is asked for; `go` presses Allow. */
async function begin(t, rows, { steps = STEPS, title = "TOOL uploads", before, ...more } = {}) {
  const browser = await fakeRealBrowser(t), env = await setup(t, [], { plugins: [browser.plugin], timing: { tabMs: 40, noticeMs: 0 }, ...more });
  before?.(browser);
  const start = async (r = rows, t = title) => (await env.start("Upload the files to TOOL, each to the task group of its language", { web, job: { title: t, rows: r, steps } })).taskId;
  const card = async kind => { for (let i = 0; i < 400; i++, await wait(10)) { const c = (await state(env)).overlay.card; if (c && c.kind === kind) return c; } throw new Error(`no card ${kind}: ${JSON.stringify((await state(env)).overlay.card)}`); };
  const review = async not => { for (let i = 0; i < 400; i++, await wait(10)) { const c = (await state(env)).overlay.card; if (c?.kind === "approve" && c.card !== not) return c; } throw new Error("no review"); };
  const over = id => env.until(id, x => ["done", "failed", "stopped", "denied"].includes(x.state), 30_000);
  return { ...env, browser, begin: start, card, review, over, allow: async () => { const c = await card("grant"); await env.click("grant", "allow"); return c; } };
}
const texts = c => c.rows.map(r => r.text ?? "").join("\n");

test("43 uploads: one permission with the whole table, one review, OK for the rest, each submitted once and with the right values", { skip, timeout: 120_000 }, async t => {
  const job = await begin(t, ROWS);
  const id = await job.begin();
  const c = await job.allow();
  const table = c.rows.find(r => r.style === "table");
  assert.deepEqual([table.columns, table.rows.length, table.rows[0]], [["43 rows", "file", "group", "judges"], 43, ["Callout_English", `${FOLDER}\\Callout_English.tsv`, "219747", "3"]]);
  assert.match(texts(c), /in Real Browser “TOOL”, in a tab of its own, on tool\.example[\s\S]*only from C:\\Users\\me\\TOOL\\First1k[\s\S]*No model decides/);
  const r = await job.review();
  assert.deepEqual(r.rows.filter(x => x.style === "pair").map(x => [x.text, x.value]), [["Task group", "Textual Asset EN - Default (219747)"], ["File", "Callout_English.tsv"], ["Task name", "Callout_English-1k"], ["Records", "1,000"], ["Judges", "3"]]);
  assert.deepEqual(r.buttons.map(b => b.label), ["OK, Submit", "Not this one", "OK for the rest of this job"]);
  assert.deepEqual(await job.browser.sent(), [], "nothing before the yes");
  await job.click(r.card, "rest");
  const end = await job.over(id);
  assert.equal(end.state, "done", end.reason);
  // Every page load is a new document: the stand-in's calls tell what was submitted.
  const submits = job.browser.calls.filter(([m, p]) => m === "do" && p.reviewed), values = p => p.reviewed.values.map(v => v.value);
  assert.equal(submits.length, 43);
  assert.deepEqual(submits.map(([, p]) => values(p)), ROWS.map(x => [`${x.name}.tsv`, `${x.name}-1k`, String(x.judges)]));
  assert.deepEqual([end.usage.calls, job.model.state.calls, (await state(job)).looks], [0, 0, 0], "no model and no picture");
  assert.match(end.result.summary, /^43 of 43 done\.$/);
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
  assert.deepEqual([begun.sites, begun.folders, begun.windows, typeof origin], [[SITE], [FOLDER], ["w-tool"], "string"]);
  assert.ok(!job.browser.calls.some(([m]) => m === "allow" || m === "open"));
  await job.allow();
  await job.click((await job.review()).card, "proceed");
  assert.equal((await job.over(id)).state, "done");
  assert.equal(job.browser.calls.find(([m]) => m === "allow")[1].by, "user:screen");
  assert.deepEqual((await job.browser.sent()), [{ id: "219747", file: "Callout_English.tsv", task: "Callout_English-1k", judges: "3" }]);
});

test("the first difference stops the row before anything is sent; the user leaves it out, and the job goes on", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 3), { steps: STEPS.map(s => s.do === "expect" ? { ...s, seconds: 1 } : s) });
  const id = await job.begin();
  await job.allow();
  let r = await job.review();
  await job.browser.page.context().addInitScript(() => document.addEventListener("DOMContentLoaded", () => { window.odd["Description_English.tsv"] = "998"; }));
  await job.click(r.card, "proceed");
  const q = await job.card("answer");
  assert.match(q.title, /^Description_English: the page is different here\.$/);
  assert.match(texts(q), /“Records loaded: 1,000” is not there/);
  assert.ok(!(await job.browser.sent()).length);
  await job.click(q.card, "choice-1");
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
  job.browser.before.do = async p => { if (p.reviewed) { job.browser.before.do = null; await job.browser.page.evaluate(() => { document.querySelector("#judges").value = "4"; }); } };
  await job.click(second.card, "proceed");
  const q = await job.card("answer");
  assert.match(texts(q), /Judges is “4” and should be “3”/);
  assert.deepEqual(await job.browser.sent(), []);
  await job.click(q.card, "choice-1");
  const end = await job.over(id);
  assert.deepEqual(end.job.items.map(i => [i.state, i.note]).slice(0, 1), [["failed", "you said: not this one"]]);
});

test("what the page shows changes while the question is open: that question is over, and the new one shows what is there now", { skip }, async t => {
  const steps = STEPS.map(s => s.do === "submit" ? { ...s, shows: s.shows.map(({ is: _, ...x }) => x) } : s), job = await begin(t, ROWS.slice(0, 1), { steps });
  const id = await job.begin();
  await job.allow();
  const r = await job.review();
  await job.browser.page.evaluate(() => { document.querySelector("#judges").value = "7"; });
  const now = await job.review(r.card);
  assert.equal(now.rows.find(x => x.text === "Judges").value, "7");
  await job.click(r.card, "proceed");
  assert.equal((await job.task(id)).state, "confirm", "the old card's button is no answer");
  await job.click(now.card, "proceed");
  await job.over(id);
  assert.equal((await job.browser.sent())[0].judges, "7");
});

test("a submit whose result nobody can see is never repeated, neither now nor when the job is started again", { skip }, async t => {
  const job = await begin(t, ROWS.slice(0, 2), { before: b => { b.refuse = async press => { b.refuse = null; await press(); throw new Error("the connection broke"); }; } });
  const id = await job.begin();
  await job.allow();
  const r = await job.review();
  await job.click(r.card, "proceed");
  const q = await job.card("answer");
  assert.match(q.title, /^Callout_English: it was submitted, but PKM cannot see whether it worked/);
  assert.deepEqual(q.buttons.map(b => b.label).slice(0, 2), ["Go on with the next", "Stop"], "no “Try again”");
  await job.click(q.card, "choice-1");
  const end = await job.over(id);
  assert.deepEqual(end.job.items.map(i => i.state), ["check", "open"]);
  const again = await job.begin(), c = await job.allow();
  assert.match(texts(c), /1 of them were done in an earlier run/);
  const next = await job.review();
  assert.match(next.caption, /Description_English/);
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
  const n = job.browser.calls.filter(([m]) => m !== "renew").length;
  await wait(150);
  assert.equal(job.browser.calls.filter(([m]) => m !== "renew").length <= n + 4, true);
  await job.helper().request("sim.physical", { kind: "card", card: "status", button: "stop" });
  const end = await job.over(id);
  assert.deepEqual([end.state, end.job.items.map(i => i.state)], ["stopped", ["open", "open"]]);
  assert.deepEqual(await job.browser.sent(), []);
  assert.ok(r);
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
  await job.browser.page.evaluate(() => dialog("219747", "Normal"));
  await job.helper().request("sim.physical", { kind: "card", card: "status", button: "resume" });
  const r = await job.review();
  assert.equal(r.rows.find(x => x.text === "File").value, "Callout_English.tsv");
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
  await assert.rejects(job.start("x", { web: { ...web, browser: "Work" }, job: { title: "x", rows: ROWS.slice(0, 1), steps: STEPS } }), /name the browser in web\.browser: “TOOL”/);
  await assert.rejects(job.start("x", { web, job: { title: "x", rows: [{ name: "a", file: "C:\\a", group: "" }], steps: STEPS } }), /every row needs the same columns/);
});
