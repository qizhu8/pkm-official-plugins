// A job: one task for a list of items, with one permission, one progress, one Stop (src/job.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const state = env => env.helper().request("sim.state");
const card = async (env, id) => { for (let i = 0; i < 250; i++, await wait(20)) { const c = (await state(env)).overlay.card; if (c && (c.card === id || c.kind === id)) return c; } throw new Error(`no card ${id}`); };
const done = (status, summary = "") => () => ({ name: "done", arguments: { status, summary } });
const step = intent => () => act(intent, [{ type: "wait", ms: 1 }]);
const status = (env, taskId) => env.host.callTool("pkm.desktop", "desktop_task_status", { taskId });
const over = (env, id) => env.until(id, x => ["done", "failed", "stopped"].includes(x.state));

test("three items: one permission that names them all, one after the other; each begins afresh and hears how the last one went", { skip }, async t => {
  const env = await setup(t, [step("Open the dialog for a"), done("done"), step("Open the dialog for b"), done("check", "the page closed after Submit"), step("Open the dialog for c"), done("done")]);
  const { taskId } = await env.start("Upload {item} to the tool", { job: { title: "Upload the files", items: ["a.tsv", "b.tsv", "c.tsv"] } });
  const c = await card(env, "grant");
  assert.match(c.rows.find(r => r.style === "task").text, /^Upload \[each item\] to the tool — 3 items, one after the other: a\.tsv · b\.tsv · c\.tsv$/);
  await env.click("grant", "allow");
  const end = await over(env, taskId);
  assert.deepEqual(end.job.items.map(i => [i.name, i.state]), [["a.tsv", "done"], ["b.tsv", "check"], ["c.tsv", "done"]]);
  assert.match(end.result.summary, /^2 of 3 done\. Please check: b\.tsv \(the page closed after Submit\)\.$/);
  const s = await status(env, taskId);
  assert.equal(s.job.progress, "3 of 3, 1 to check");
  const first = i => env.model.state.sent[i].messages.map(m => typeof m.content === "string" ? m.content : m.content.map(p => p.text ?? "").join("")).join("\n");
  assert.match(first(2), /Goal: Upload b\.tsv to the tool/);
  assert.match(first(2), /item 2 of 3 of the job “Upload the files”[\s\S]*How it went for the item before[\s\S]*- Open the dialog for a/);
  assert.equal(first(4).includes("Open the dialog for b"), false, "only what went well is an example");
  assert.equal(env.model.state.sent[2].messages.length, env.model.state.sent[0].messages.length, "a new conversation: the last item costs what the first did");
});

test("the screen shows the progress of the job, the item and its step", { skip }, async t => {
  const env = await setup(t, [done("done"), done("failed", "no such row"), step("Open the dialog"), () => ({ name: "ask_user", arguments: { question: "Submit it?", choices: ["Yes", "No"], about: "other" } })]);
  const { taskId } = await env.start("Upload", { job: { title: "Upload the files", items: ["a.tsv", "b.tsv", "c.tsv", "d.tsv"] } });
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.request);
  // The list is told at most five times a second.
  let { panel } = (await state(env)).overlay;
  for (let i = 0; i < 50 && !panel.steps.some(s => s.text === "Open the dialog"); i++) { await wait(20); ({ panel } = (await state(env)).overlay); }
  assert.equal(panel.title, "Upload the files: 2 of 4, 1 not done");
  assert.deepEqual(panel.steps.map(s => s.text).slice(0, 4), ["a.tsv", "b.tsv: no such row", "c.tsv", "Open the dialog"]);
  // Stop is for the whole job; what was begun is told, and nothing else starts.
  await env.host.callTool("pkm.desktop", "desktop_task_stop", { taskId });
  const end = await over(env, taskId);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "failed", "check", "open"]);
  const calls = env.model.state.calls;
  await wait(100);
  assert.equal(env.model.state.calls, calls);
});

test("an agent that waits hears of the end and of what needs somebody, not of each step", { skip }, async t => {
  const env = await setup(t, [step("One"), step("Two"), step("Three"), () => ({ name: "ask_user", arguments: { question: "Which one?", choices: ["A", "B"], about: "other" } }), step("Four"), done("done")]);
  const { taskId } = await env.start("Upload {item}", { job: { title: "Files", items: ["a.tsv"] } });
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "running");
  const waits = () => env.host.callTool("pkm.desktop", "desktop_task_status", { taskId, waitSeconds: 30 }), asks = await waits();
  assert.equal(asks.request?.question, "Which one?");
  await env.click((await env.until(taskId, x => x.request)).request.id, "choice-0");
  assert.equal((await waits()).state, "done");
});

test("a submit of an item needs proof before the item is done: the model's word alone is not enough", { skip }, async t => {
  const send = m => act("Send the reply", [{ type: "click", element: elementId(m, "Send") }]), claim = proof => () => ({ name: "done", arguments: { status: "done", summary: "Sent.", ...(proof ? { proof } : {}) } });
  const env = await setup(t, [send, claim("Message M-101 was sent"), send, claim(), claim("Anna was sent"), claim("Send")], {});
  const { taskId } = await env.start("Answer {item}", { job: { title: "Answers", items: ["Ben", "Anna"] } });
  await card(env, "grant");
  await env.helper().request("sim.scene", { show: "answers" });
  await env.click("grant", "allow");
  const asked = new Set();
  for (let i = 0; i < 2; i++) { const x = await env.until(taskId, x => x.confirm && !asked.has(x.confirm.confirmId) || x.endedAt); if (x.endedAt) break; asked.add(x.confirm.confirmId); await env.click(x.confirm.confirmId, "proceed"); }
  const end = await over(env, taskId);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "check"], JSON.stringify([end.job.items, end.steps.map(s => [s.intent, s.status, s.error])]));
});

test("several items in a row that do not work end the job; what was sent is never called failed", { skip }, async t => {
  const send = m => act("Send the reply to Anna", [{ type: "click", element: elementId(m, "Send") }]);
  const env = await setup(t, [send, done("failed", "no message that it went out"), ...["a", "b", "c", "d"].map(() => done("failed", "not found"))], {});
  const { taskId } = await env.start("Answer {item}", { job: { title: "Answers", items: ["1", "2", "3", "4", "5"] } });
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.click((await env.until(taskId, x => x.confirm)).confirm.confirmId, "proceed");
  const end = await over(env, taskId);
  assert.deepEqual([end.state, end.job.items.map(i => i.state)], ["failed", ["check", "failed", "failed", "failed", "open"]]);
  assert.match(end.result.summary, /^Stopped: 3 items in a row did not work\. 0 of 5 done\. Please check: 1 /);
});

test("an agent that starts the items itself: each is asked, and the progress is kept", { skip }, async t => {
  const env = await setup(t, [done("done"), done("done")]);
  const items = ["a.tsv", "b.tsv"];
  for (const [i, item] of items.entries()) {
    const { taskId } = await env.start(`Upload ${item}`, { job: { title: "Files", items, item } });
    assert.equal((await card(env, "grant")).rows.find(r => r.style === "task").text, `Upload ${item}`);
    await env.click("grant", "allow");
    await over(env, taskId);
    assert.equal((await status(env, taskId)).job.progress, `${i + 1} of 2`);
    for (let k = 0; k < 100 && (await env.host.call("pkm.desktop", "status", {})).task; k++) await wait(20);
  }
  for (const job of [{ title: "x", items: [] }, { title: "", items: ["a"] }, { title: "x", items: ["a", "a"] }, { title: "x", items: ["a"], item: "b" }]) await assert.rejects(env.start("Upload", { job }), /job\./);
});

test("a page that is open already comes to the front instead of being opened again", { skip }, async t => {
  const open = () => act("Open the tool", [{ type: "open", target: "https://tool.contoso.com/tasks" }]);
  const env = await setup(t, [open, done("done")]);
  const { taskId } = await env.start("Look at the tool");
  await card(env, "grant");
  await env.helper().request("sim.scene", { show: "browser", app: "msedge.exe" });
  await env.helper().request("sim.scene", { show: "page", page: "https://tool.contoso.com/tasks", title: "Task manager", active: true });
  await env.click("grant", "allow");
  const end = await over(env, taskId);
  assert.equal(end.steps[0].status, "completed", end.steps[0].error);
  const { log } = await state(env);
  assert.ok(log.includes("tab Task manager") && !log.some(l => l.startsWith("start ")), log.join("; "));
});
