// The desktop task loop end to end on the fake desktop harness: the real helper (--backend sim) over stdio, the plugin
// on the SDK test host, a scripted vision model. Grant on the screen, a send under a countdown, user takeover,
// a review the intent does not explain, password handoff, Esc Esc, and who may decide.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../dist/index.js";
import { elementId, fakeModel, simHelper, stdioLink } from "./support/sim.mjs";

const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8"));
const bin = simHelper();
const skip = bin ? false : "the helper cannot be built here (no cargo)";

async function setup(t, script, { countdownMs = 400, approveTimeoutMs = 1500, wrap = l => l, ...settings } = {}) {
  const links = [];
  const definition = createPlugin({
    lang: "en",
    timing: { countdownMs, approveTimeoutMs, grantTimeoutMs: 5000 },
    link: async () => { const l = wrap(stdioLink(bin)); links.push(l); await l.ready; return l; },
  });
  const model = fakeModel(script);
  const host = await createTestHost([{ manifest, definition }, model.plugin], {
    "pkm.settings": { values: () => ({ values: { countdownSeconds: 3, ...settings } }) },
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
  const start = async (goal, more = {}) => {
    const out = await host.callTool("pkm.desktop", "desktop_task", { goal, ...more });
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

test("the helper: input without a device (a precision touchpad) takes over and stops, but never lets the agent go on", { skip }, async t => {
  const link = stdioLink(bin);
  t.after(() => link.kill());
  await link.ready;
  const events = [];
  link.onEvent(e => events.push(e));
  const seen = () => events.splice(0).map(e => [e.event, e.reason ?? e.by, e.device]);
  await link.request("session.begin", {});
  await link.request("sim.physical", { kind: "mouse", device: false, dx: 1 });
  assert.deepEqual(seen(), [], "a nudge that keeps the PC awake");
  await link.request("sim.physical", { kind: "mouse", device: false });
  assert.deepEqual(seen(), [["takeover", "mouse", false]]);
  await link.request("sim.physical", { kind: "resume", device: false });
  assert.deepEqual(seen(), [], "software may not resume");
  await link.request("sim.physical", { kind: "resume" });
  assert.deepEqual(seen(), [["resume", "shortcut", undefined]]);
  await link.request("sim.physical", { kind: "esc", device: false });
  assert.deepEqual(seen(), [["stop", "esc-esc", undefined]], "it is still paused: Esc twice stops");
});

// ---- the app limit ("Apps: only …"): checked by the helper right before each input ---------------------------------

const focusNotepad = () => act("Open Notepad", [{ type: "focus_app", app: "notepad" }]);
const inEditor = { x: 960, y: 580 };
const inMail = { x: 500, y: 200 };
/** Run one scripted task limited to `apps`; `scene` is shown before it is allowed. */
async function limited(t, apps, script, scene = null, until = s => s.state === "done") {
  const env = await setup(t, script);
  const { taskId } = await env.start("Write a note", { apps });
  if (scene) await env.helper().request("sim.scene", scene);
  await env.click("grant", "allow:30");
  const task = await env.until(taskId, until);
  const log = (await env.helper().request("sim.state")).log;
  return { env, task, log, steps: task.steps.map(s => s.status), received: log.filter(l => /^(press|release|key|text|wheel .*) in /.test(l)).map(l => l.split(" in ")[1]) };
}

test("app limit: a click, typing or scrolling in another app does not happen; the model learns which app it was", { skip }, async t => {
  const { env, task, steps, received } = await limited(t, ["notepad.exe"], [
    focusNotepad,
    () => act("Write in Notepad", [{ type: "click", ...inEditor }, { type: "type", text: "hi" }, { type: "scroll", ...inEditor, dx: 0, dy: 100 }]),
    () => act("Look at the mail", [{ type: "click", ...inMail }, { type: "type", text: "never" }]),
    () => act("Scroll the mail", [{ type: "scroll", ...inMail, dx: 0, dy: 100 }]),
  ]);
  assert.deepEqual(steps, ["completed", "completed", "denied", "denied"]);
  assert.deepEqual([...new Set(received)], ["notepad.exe"]);
  assert.match(task.steps[2].error, /OUTLOOK\.EXE.*notepad\.exe/);
  assert.ok(env.model.state.seen.some(text => /denied: .*OUTLOOK\.EXE/.test(text)), "the refusal is in the model's next turn");
});

test("app limit: keys and focus changes outside the limit are refused, also through the taskbar and Alt+Tab", { skip }, async t => {
  for (const [actions, scene] of [
    [[{ type: "keypress", keys: ["CTRL", "A"] }]],
    [[{ type: "focus_app", app: "outlook" }]],
    [[{ type: "focus_app", app: "notepad.exe" }, { type: "keypress", keys: ["ALT", "TAB"] }]],
    [[{ type: "focus_app", app: "notepad.exe" }, { type: "key_down", key: "ALT" }, { type: "keypress", keys: ["TAB"] }]],
    [[{ type: "focus_app", app: "notepad.exe" }, { type: "keypress", keys: ["WIN", "R"] }]],
    [[{ type: "focus_app", app: "notepad.exe" }, { type: "keypress", keys: ["CTRL", "SHIFT", "ESC"] }]],
    [[{ type: "click", x: 620, y: 780 }], { show: "taskbar" }],
  ]) {
    const { steps, log } = await limited(t, ["notepad.exe", "explorer.exe"], [() => act("Go on", actions)], scene);
    assert.deepEqual(steps, ["denied"], JSON.stringify(actions));
    assert.ok(!log.some(l => /^press|^keys .*\+|focus Inbox/.test(l)), JSON.stringify(log));
  }
});

test("app limit: another app that comes to the front between the check and the action gets nothing", { skip }, async t => {
  // While the cursor travels to the editor; between two typed characters; over the end of a drag.
  for (const [show, after, actions, most] of [
    ["steal-focus", 3, [{ type: "click", ...inEditor }], 0],
    ["steal-focus", 2, [{ type: "type", text: "secret plans" }], 3],
    ["cover-corner", 35, [{ type: "drag", path: [inEditor, { x: 800, y: 500 }] }], 0],
  ]) {
    const env = await setup(t, [focusNotepad, () => act("Write", actions)]);
    const { taskId } = await env.start("Write a note", { apps: ["notepad.exe"] });
    await env.click("grant", "allow:30");
    await env.until(taskId, s => s.steps[0]?.status === "completed");
    await env.helper().request("sim.scene", { show, after });
    const task = await env.until(taskId, s => s.state === "done");
    const { log } = await env.helper().request("sim.state");
    assert.equal(task.steps[1].status, "denied", JSON.stringify([actions, log]));
    assert.match(task.steps[1].error, /chrome\.exe/);
    assert.ok(!log.some(l => l.endsWith("in chrome.exe")), JSON.stringify(log));
    assert.ok(log.filter(l => l.startsWith("text in")).length <= most, JSON.stringify(log));
  }
});

test("app limit: a window title that names the allowed app lets no other program through", { skip }, async t => {
  const { steps, received } = await limited(t, ["Notepad"], [() => act("Write", [{ type: "click", ...inEditor }]), () => act("Write", [{ type: "type", text: "x" }])],
    { show: "browser" });
  assert.deepEqual([steps, received], [["denied", "denied"], []]);
});

test("app limit: dialogs of the allowed app work, also the file dialog Windows shows for it; another app's does not", { skip }, async t => {
  const { steps, received } = await limited(t, ["notepad.exe"], [
    () => act("Name the file", [{ type: "click", x: 100, y: 625 }, { type: "type", text: "a" }]),
    () => act("Name the copy", [{ type: "click", x: 100, y: 695 }, { type: "type", text: "b" }]),
    () => act("Attach a file", [{ type: "click", x: 100, y: 760 }]),
  ], { show: "file-dialogs" });
  assert.deepEqual(steps, ["completed", "completed", "denied"]);
  assert.deepEqual([...new Set(received)], ["notepad.exe", "PickerHost.exe"]);
});

test("app limit: the block list wins over it, and without a limit every app that is not blocked works", { skip }, async t => {
  const script = () => [() => act("Focus", [{ type: "focus_app", app: "notepad" }]), () => act("Write", [{ type: "click", ...inEditor }]), () => act("Read", [{ type: "click", ...inMail }])];
  const free = await limited(t, undefined, script());
  assert.deepEqual(free.steps, ["completed", "completed", "completed"]);
  const env = await setup(t, [() => act("Write", [{ type: "click", ...inEditor }])], { blockedApps: ["notepad.exe"] });
  const { taskId } = await env.start("Write", { apps: ["notepad.exe"] });
  await env.click("grant", "allow:30");
  const task = await env.until(taskId, s => s.state === "handoff");
  assert.match(task.banner.text, /blocked/);
});

test("app limit: the third refusal hands the task to the user, who resumes it; the card names programs and says what is not limited", { skip }, async t => {
  const outside = () => act("Look at the mail", [{ type: "click", ...inMail }]);
  const env = await setup(t, [outside, outside, outside, outside]);
  const { taskId } = await env.start("Write a note", { apps: ["Word", "notepad.exe"] });
  const lines = (await env.helper().request("sim.state")).overlay.card.lines.join("\n");
  assert.match(lines, /only winword\.exe, notepad\.exe/);
  assert.match(lines, /still sees the whole screen; these may open other apps/);
  await env.click("grant", "allow:30");
  const handed = await env.until(taskId, s => s.state === "handoff");
  assert.deepEqual(handed.steps.map(s => s.status), ["denied", "denied", "handoff"]);
  assert.match(handed.banner.text, /OUTLOOK\.EXE/);
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" });
  const done = await env.until(taskId, s => s.state === "done");
  assert.equal(done.steps[3].status, "denied", "resuming does not lift the limit");
});

test("app limit: pkm.computer v2 sessions are limited by apps.allow; a limit that names no program is refused", { skip }, async t => {
  const env = await setup(t, []);
  const opening = env.host.call("pkm.computer", "session.open", { environment: "local-desktop", executionId: "x", title: "Note", apps: { allow: ["notepad.exe"] } });
  while (!(await env.helper()?.request("sim.state"))?.overlay?.card) await new Promise(r => setTimeout(r, 20));
  await env.click("grant", "allow:30");
  const { sessionId } = await opening;
  await env.host.call("pkm.computer", "observe", { sessionId });
  const r = await env.host.call("pkm.computer", "act", { sessionId, intent: "Read", actions: [{ type: "click", ...inMail }] });
  assert.equal(r.status, "denied");
  await env.host.call("pkm.computer", "session.close", { sessionId });
  await assert.rejects(env.start("Note", { apps: ["  "] }), /program/);
  await assert.rejects(env.host.call("pkm.computer", "session.open", { environment: "local-desktop", executionId: "x", title: "Note", apps: { allow: ["  "] } }), /program/);
});

test("app limit: a helper that does not confirm the limit never runs the task", { skip }, async t => {
  // As helper 0.1.0: it does not know `only`.
  const wrap = l => { const { request } = l; l.request = (op, { only: _, ...params } = {}, ms) => request(op, params, ms); return l; };
  const env = await setup(t, [focusNotepad], { wrap });
  const { taskId } = await env.start("Write a note", { apps: ["notepad.exe"] });
  await env.click("grant", "allow:30");
  const task = await env.until(taskId, s => s.state === "failed");
  assert.match(task.reason, /does not enforce the app limit/);
  assert.equal(task.steps.length, 0);
});

// ---- the helper ends, or cannot start ----------------------------------------------------------------------------

/** The plugin with its real process link (pkm.process) and a helper that fails in a chosen way. */
async function broken(t, how, { models = [fakeModel([() => act("Open the menu", [{ type: "wait", ms: 1 }])]).plugin] } = {}) {
  const marker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-desktop-stub-")), "marker");
  const stub = fileURLToPath(new URL("./support/stub-helper.mjs", import.meta.url));
  const definition = createPlugin({ lang: "en", timing: { grantTimeoutMs: 5000 }, helper: [process.execPath, stub, how, marker] });
  const host = await createTestHost([{ manifest, definition }, ...models], { "pkm.settings": { values: () => ({ values: {} }) } });
  t.after(async () => { await host.dispose(); fs.rmSync(path.dirname(marker), { recursive: true, force: true }); });
  const wait = async (what, read) => { for (let i = 0; i < 150; i++) { const v = await read(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } throw new Error(`timed out: ${what}`); };
  return { host, marker, wait, warnings: () => host.logs.filter(l => l.level === "warn").map(l => l.message),
    start: () => host.callTool("pkm.desktop", "desktop_task", { goal: "Tidy up" }),
    ended: id => wait("the task to end", async () => { const { task } = await host.call("pkm.desktop", "tasks.get", { taskId: id }); return task.state === "failed" ? task : null; }) };
}

const DIED = "code 9 — internal error: RefCell already borrowed at src/win.rs:885";

test("a helper that ends before the first answer: the call says how, where and why, PKM's log too, and nobody is asked", async t => {
  const env = await broken(t, "hello");
  await assert.rejects(env.start(), error => error.message.includes(`the desktop helper exited right after it started (hello): ${DIED}`));
  assert.ok(env.warnings().some(m => m.includes("exited right after it started (hello): code 9")), JSON.stringify(env.warnings()));
  assert.equal(env.host.approvals().length, 0);
});

test("a helper that ends while the grant card is shown ends the task with the reason", async t => {
  const env = await broken(t, "waiting");
  const { taskId } = await env.start();
  assert.equal((await env.ended(taskId)).reason, `the desktop helper exited while it waited (after overlay): ${DIED}`);
});

test("a helper that ends while acting: what it held down is released by a fresh one", async t => {
  const env = await broken(t, "act");
  const { taskId } = await env.start();
  await env.wait("the grant", async () => env.host.approvals("pending")[0]);
  await env.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow", minutes: 15 });
  assert.match((await env.ended(taskId)).reason, /exited while it used the mouse and keyboard \(act\): code 9/);
  await env.wait("the release", async () => fs.existsSync(env.marker));
});

test("a helper that runs but whose output ended is not called exited, and is stopped", async t => {
  const env = await broken(t, "mute");
  await assert.rejects(env.start(), /the desktop helper runs, but its output could not be read right after it started \(hello\): the pipe ended; it was stopped/);
  await env.wait("the helper to be gone", async () => env.host.processes().every(p => !p.running));
});

test("before asking the user: the card can be drawn and a model sees images, else each source says why not", async t => {
  const noCard = await broken(t, "no-card");
  await assert.rejects(noCard.start(), /cannot draw the permission card: Windows drew an empty card/);
  assert.equal(noCard.host.approvals().length, 0);

  const source = (id, about, models) => ({ manifest: { ...fakeModel([]).plugin.manifest, id }, definition: { capabilities: { "pkm.model": {
    describe: () => ({ kind: "other", configured: true, auth: "ok", embeddings: false, ...about }), models } } } });
  const text = { id: "m", label: "M", status: "active", capabilities: { tools: true, vision: false, reasoning: null } };
  const env = await broken(t, "none", { models: [source("test.a", { label: "Text only" }, () => ({ models: [text] })),
    source("test.b", { label: "Copilot", kind: "vscode-lm", auth: "missing" }, () => ({ models: [] })),
    source("test.c", { label: "Mine" }, () => { throw new Error("connection refused"); })] });
  const reason = /no model that can see images is available\. Copilot: you are not signed in there.*; Text only: its only model cannot see images; Mine: its models cannot be listed: .*connection refused/;
  await assert.rejects(env.start(), reason);
  assert.equal(env.host.processes().length, 0, "no helper was started");
  const status = await env.host.callTool("pkm.desktop", "desktop_status", {});
  assert.equal(status.ready, false);
  assert.match(status.reason, reason);
  assert.deepEqual(status.checks.helper, { ok: true, version: "stub" });
  assert.deepEqual(status.checks.model.sources.map(s => [s.source, s.ok]), [["Copilot", false], ["Text only", false], ["Mine", false]]);
});

test("the helper: an internal error is the answer to its request, not the end; ending a session releases held keys", { skip }, async t => {
  const link = stdioLink(bin);
  t.after(() => link.kill());
  await link.ready;
  await assert.rejects(link.request("sim.fault", { kind: "panic" }), /internal error in the desktop helper: a test asked for this at src\/main\.rs:\d+/);
  await link.request("session.begin", {});
  await link.request("act", { actions: [{ type: "focus_app", app: "notepad" }, { type: "key_down", key: "SHIFT" }] });
  const pressed = async () => (await link.request("sim.state")).log.includes("keys SHIFT");
  assert.equal(await pressed(), false, "still down between batches");
  await link.request("session.end");
  assert.equal(await pressed(), true, "let go");
});


for (const refuses of [false, true]) test(`panel session: ${refuses ? "older helper refuses" : "records latest intents"}`, { skip }, async t => {
  const panels = [];
  const env = await setup(t, [
    () => ({ name: "act", arguments: { intent: "Open Outlook", next: "Write the reply", actions: [{ type: "focus_app", app: "outlook" }] } }),
    () => ({ name: "ask_user", arguments: { question: "Which reply?" } }),
    () => ({ name: "act", arguments: { intent: "Write the reply", actions: [{ type: "type", text: "private-typed-value" }] } }),
    () => ({ name: "ask_user", arguments: { question: "Ready?" } }),
    () => ({ name: "done", arguments: { status: "done", summary: "Finished." } }),
  ], { wrap: link => {
    const request = link.request.bind(link);
    link.request = async (op, params, ...rest) => {
      if (op !== "panel") return request(op, params, ...rest);
      panels.push({ op, ...params });
      if (refuses) throw Error("unknown op panel");
      return {};
    };
    return link;
  } });
  const { taskId } = await env.start("Reply in Outlook");
  assert.equal(panels.length, 0);
  await env.click("grant", "allow:30");
  await env.until(taskId, t => t.state === "paused");
  await new Promise(r => setTimeout(r, 250));
  assert.equal(panels[0].stop, "Press Esc twice to stop at once");
  assert.ok(panels.at(-1).steps.some(s => s.state === "next" && s.text === "Write the reply"));
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" });
  await env.until(taskId, t => t.steps.length === 2 && t.state === "paused");
  await new Promise(r => setTimeout(r, 250));
  assert.ok(!panels.at(-1).steps.some(s => s.state === "next"));
  assert.ok(!JSON.stringify(panels).includes("private-typed-value"));
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" });
  await env.until(taskId, t => t.state === "done");
  const count = panels.length;
  await new Promise(r => setTimeout(r, 250));
  assert.equal(panels.length, count);
});
