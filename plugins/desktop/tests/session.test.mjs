// The desktop task loop end to end on the fake desktop harness: the real helper (--backend sim) over stdio, the plugin
// on the SDK test host, a scripted vision model. Grant on the screen, a send under a countdown, user takeover,
// a review the intent does not explain, password handoff, Esc Esc, and who may decide.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../dist/index.js";
import { elementId, fakeModel, simHelper, stdioLink } from "./support/sim.mjs";

const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8"));
const bin = simHelper();
const skip = bin ? false : "the helper cannot be built here (no cargo)";

async function setup(t, script, { countdownMs = 400, approveTimeoutMs = 1500 } = {}) {
  const links = [];
  const definition = createPlugin({
    lang: "en",
    timing: { countdownMs, approveTimeoutMs, grantTimeoutMs: 5000 },
    link: async () => { const l = stdioLink(bin); links.push(l); await l.ready; return l; },
  });
  const model = fakeModel(script);
  const host = await createTestHost([{ manifest, definition }, model.plugin], {
    "pkm.settings": { values: () => ({ values: { countdownSeconds: 3 } }) },
  });
  t.after(async () => { for (const l of links) await l.kill(); await host.dispose(); });
  const helper = () => links[links.length - 1];
  const task = async id => (await host.call("pkm.desktop", "tasks.get", { taskId: id })).task;
  const until = async (id, pred, ms = 8000) => {
    const end = Date.now() + ms;
    for (;;) {
      const t = await task(id);
      if (pred(t)) return t;
      if (Date.now() > end) throw new Error(`timed out; task is ${JSON.stringify({ state: t.state, reason: t.reason, steps: t.steps })}`);
      await new Promise(r => setTimeout(r, 30));
    }
  };
  const start = async goal => {
    const out = await host.callTool("pkm.desktop", "desktop_task", { goal });
    return out.content ? JSON.parse(out.content[0].text) : out;
  };
  const click = async (card, button) => helper().request("sim.physical", { kind: "card", card, button });
  return { host, model, helper, task, until, start, click };
}

const act = (intent, actions) => ({ name: "act", arguments: { intent, actions } });

test("a granted task replies by mail; the send waits for the countdown; frames are memory-only and records are text", { skip }, async t => {
  const env = await setup(t, [
    () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]),
    m => act("Write the reply to Anna", [{ type: "click", element: elementId(m, "Message body") }, { type: "type", text: "Hi Anna, the total is €1,240." }]),
    m => act("Send the reply to Anna", [{ type: "click", element: elementId(m, "Send") }]),
    () => ({ name: "done", arguments: { status: "done", summary: "Replied to Anna with the total." } }),
  ]);
  const started = await env.start("Reply to Anna with the invoice total");
  assert.equal(started.state, "needs-grant");
  // The grant card is on the screen; only the user's click there (or in PKM) lets it start.
  const shown = await env.helper().request("sim.state");
  assert.equal(shown.overlay.card.card, "grant");
  await env.click("grant", "allow:30");
  const confirm = await env.until(started.taskId, t => t.state === "confirm");
  assert.equal(confirm.confirm.kind, "countdown");
  assert.equal(confirm.confirm.sensitive, "send");
  assert.ok(!(await env.helper().request("sim.state")).log.includes("sent"), "nothing is sent during the countdown");
  const done = await env.until(started.taskId, t => t.state === "done");
  assert.equal(done.result.summary, "Replied to Anna with the total.");
  const log = (await env.helper().request("sim.state")).log;
  assert.ok(log.includes("sent"), JSON.stringify(log));
  assert.ok(log.includes("typed 29 characters") || log.some(l => l.startsWith("typed")), JSON.stringify(log));
  // What PKM keeps: words, never pixels or typed text.
  const record = JSON.stringify(done);
  assert.ok(!/base64|\/9j\//.test(record) && !record.includes("€1,240"), record);
  assert.equal(done.steps.find(s => s.intent === "Send the reply to Anna").review.decided, "proceed");
  assert.ok(env.model.state.images.length >= 3 && env.model.state.memoryOnly, "every frame the model saw was a memory-only blob");
});

test("the grant is one global approval: allowed in Activity › Approvals the task starts; decided on the screen it is withdrawn", { skip }, async t => {
  const env = await setup(t, [() => ({ name: "done", arguments: { status: "done", summary: "Nothing to do." } })]);
  const started = await env.start("Tidy the desktop");
  let approval;
  for (let i = 0; i < 100 && !(approval = env.host.approvals("pending")[0]); i++) await new Promise(r => setTimeout(r, 30));
  assert.ok(approval, "the grant is in Activity › Approvals too");
  assert.match(approval.title, /^Desktop Control wants to control this computer for 30 min: Tidy the desktop/);
  assert.deepEqual([approval.action, approval.resource, approval.detail.kind, approval.detail.feature.en], ["desktop.grant", started.taskId, "command", "Desktop Control"]);
  assert.equal((await env.task(started.taskId)).approvalId, approval.id);
  await env.host.decideApproval(approval.id, "approve");
  const done = await env.until(started.taskId, t => t.state === "done");
  assert.match(done.grant.by, /^approval:/);
  assert.equal(done.approvalId, null);
  assert.equal((await env.helper().request("sim.state")).overlay.card, null, "the screen card went away");

  const second = await env.start("Tidy the desktop again");
  let asked;
  for (let i = 0; i < 100 && !(asked = env.host.approvals("pending")[0]); i++) await new Promise(r => setTimeout(r, 30));
  await env.click("grant", "deny");
  await env.until(second.taskId, t => t.state === "denied");
  assert.equal(env.host.approvals().find(a => a.id === asked.id).state, "cancelled", "decided on the screen: the approval is withdrawn");
});

test("moving the mouse during the countdown pauses the task; only the user resumes it", { skip }, async t => {
  const env = await setup(t, [
    () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]),
    m => act("Send the draft", [{ type: "click", element: elementId(m, "Send") }]),
  ], { countdownMs: 3000 });
  const { taskId } = await env.start("Send the draft");
  await env.click("grant", "allow:15");
  await env.until(taskId, t => t.state === "confirm");
  await env.helper().request("sim.physical", { kind: "mouse" });
  const paused = await env.until(taskId, t => t.state === "paused" && t.steps.at(-1)?.review?.by);
  assert.equal(paused.banner.kind, "takeover");
  assert.equal(paused.steps.at(-1).review.by, "user:takeover");
  assert.ok(!(await env.helper().request("sim.state")).log.includes("sent"));
  // An agent cannot resume; steering does not resume a pause the user made.
  await assert.rejects(env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" }, "test.model"), /only you can do this/);
  await env.host.callTool("pkm.desktop", "desktop_task_steer", { taskId, message: "go on" });
  assert.equal((await env.task(taskId)).state, "paused");
  // The user's click (a client call) resumes it.
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" });
  assert.equal((await env.task(taskId)).state, "running");
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "stop" });
});

test("a sensitive click the intent does not explain needs an approval and never runs by itself", { skip }, async t => {
  const env = await setup(t, [
    () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]),
    m => act("Look at the toolbar", [{ type: "click", element: elementId(m, "Send") }]),
  ]);
  const { taskId } = await env.start("Check the toolbar");
  await env.click("grant", "allow:30");
  const confirm = await env.until(taskId, t => t.state === "confirm");
  assert.equal(confirm.confirm.kind, "approve");
  const paused = await env.until(taskId, t => (t.state === "paused" || t.state === "stopped") && t.steps.at(-1)?.review?.decided);
  assert.equal(paused.steps.at(-1).review.decided, "timeout");
  assert.ok(!(await env.helper().request("sim.state")).log.includes("sent"));
});

test("an approval decided by the user in PKM runs the batch once", { skip }, async t => {
  const env = await setup(t, [
    () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]),
    m => act("Look at the toolbar", [{ type: "click", element: elementId(m, "Send") }]),
  ], { approveTimeoutMs: 8000 });
  const { taskId } = await env.start("Check the toolbar");
  await env.click("grant", "allow:30");
  const confirm = await env.until(taskId, t => t.state === "confirm");
  await assert.rejects(env.host.call("pkm.desktop", "user.confirm", { taskId, confirmId: confirm.confirm.confirmId, decision: "proceed" }, "test.model"),
    /only you can do this/, "the agent's model cannot approve");
  await env.host.call("pkm.desktop", "user.confirm", { taskId, confirmId: confirm.confirm.confirmId, decision: "proceed" });
  await env.until(taskId, t => t.state === "done");
  assert.ok((await env.helper().request("sim.state")).log.includes("sent"));
});

test("password fields go to the user; Esc twice stops; denying the grant does nothing", { skip }, async t => {
  const env = await setup(t, [
    () => act("Open the sign-in", [{ type: "focus_app", app: "Contoso" }]),
    m => act("Fill the password", [{ type: "click", element: elementId(m, "Password") }, { type: "type", text: "hunter2" }]),
  ]);
  const { taskId } = await env.start("Sign in to Contoso");
  await env.helper().request("sim.scene", { show: "password" });
  await env.click("grant", "allow:30");
  const handed = await env.until(taskId, t => t.state === "handoff" && t.steps.at(-1)?.status === "handoff");
  assert.equal(handed.steps.at(-1).status, "handoff");
  assert.match(handed.banner.text, /password/);
  await env.helper().request("sim.physical", { kind: "esc" });
  const stopped = await env.until(taskId, t => t.state === "stopped");
  assert.match(stopped.reason, /esc-esc/);

  const second = await env.start("Anything");
  await assert.rejects(env.host.call("pkm.desktop", "user.grant", { taskId: second.taskId, decision: "allow" }, "test.model"), /only you can do this/);
  await env.click("grant", "deny");
  const denied = await env.until(second.taskId, t => t.state === "denied");
  assert.equal(denied.steps.length, 0);
});

test("one desktop task at a time; status explains what it waits for", { skip }, async t => {
  const env = await setup(t, []);
  const first = await env.start("First");
  await assert.rejects(env.host.callTool("pkm.desktop", "desktop_task", { goal: "Second" }), /another desktop task is waiting for your permission/);
  const status = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId: first.taskId });
  assert.match(status.waiting, /allow it on their screen/);
  await env.host.callTool("pkm.desktop", "desktop_task_stop", { taskId: first.taskId });
  assert.equal((await env.task(first.taskId)).state, "stopped");
});

test("the helper: the hand that just clicked Allow does not take over; later movement does; Esc twice stops", { skip }, async t => {
  const link = stdioLink(bin);
  t.after(() => link.kill());
  await link.ready;
  const events = [];
  link.onEvent(e => events.push(e.event));
  await link.request("session.begin", { speed: "instant" });
  await link.request("sim.physical", { kind: "mouse", respectGrace: true });
  assert.deepEqual(events, [], "within 1.5 s of Allow");
  await link.request("sim.physical", { kind: "mouse" });
  assert.deepEqual(events, ["takeover"]);
  const paused = await link.request("act", { actions: [{ type: "click", x: 100, y: 100 }] });
  assert.equal(paused.status, "paused", "nothing runs while paused");
  await link.request("control", { action: "resume" });
  // The first Esc is a key like any other (it pauses); the second within 600 ms stops.
  await link.request("sim.physical", { kind: "esc" });
  assert.deepEqual(events, ["takeover", "takeover", "stop"]);
});
