// What only the user can do ("Do this yourself") or answer ("Answer this"), end to end on the fake desktop: the card on
// the screen, the same request in Needs You, nothing looked at while the user works, the check afterwards, who may answer,
// and the end when nobody comes.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { clean, needsItem, readHandoff, readQuestion, requestCard, withoutTyped } from "../dist/index.js";
import { act, fakeNeeds, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const call = (name, args) => () => ({ name, arguments: args });
const fillPassword = m => act("Fill the password", [{ type: "click", element: elementId(m, "Password") }, { type: "type", text: "hunter2" }]);
const finish = call("done", { status: "done", summary: "Finished." });
const texts = card => [card.caption, card.title, ...card.rows.map(r => r.text), ...card.buttons.map(b => b.label)].join("\n");

/** A task on the fake desktop that is allowed; `state` reads the helper, `next(n)` waits for the n-th open request. */
async function begin(t, script, { scene, ...options } = {}) {
  const needs = fakeNeeds();
  const env = await setup(t, script, { needs, ...options });
  // A task about this program: else a browser that is only in front is not read.
  const { taskId } = await env.start("Collect the invoices", scene ? { apps: ["msedge.exe"] } : {});
  if (scene) await env.helper().request("sim.scene", { show: scene });
  await env.click("grant", "allow");
  const state = () => env.helper().request("sim.state");
  // Asked, and shown on the screen and in Needs You.
  const open = async (attempt = 1) => {
    const { request } = await env.until(taskId, x => x.request?.attempt === attempt);
    for (let i = 0; i < 100; i++, await wait(20)) {
      const s = await state();
      if (s.overlay.card?.card === request.id && (options.quiet || needs.first()?.ask.state.startsWith(request.id))) return { request, card: s.overlay.card, item: needs.first() };
    }
    throw new Error("the request was not shown");
  };
  const needsYou = (action, more = {}) => env.host.call("pkm.attention", "respond", { key: needs.first()?.key, action, ...more });
  return { ...env, needs, taskId, state, open, needsYou, done: () => env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state)) };
}

// Each has a helper, a fake desktop and a host of its own, and mostly waits: sixteen run side by side.
describe("what only the user can do", { concurrency: 16 }, () => {
test("a password field: the user types, nobody looks, and it goes on when the field is gone", { skip }, async t => {
  const env = await begin(t, [fillPassword, finish], { scene: "password" });
  const { request, card, item } = await env.open();
  assert.deepEqual([request.type, request.kind], ["do", "password"]);
  assert.match(texts(card), /Your turn · Microsoft Edge\nType your password in the window “Sign in to Contoso Billing” and press Enter\.\nThen click “Done, continue”\. PKM looks at the screen and goes on with the task\.[\s\S]*Done, continue\nStop/);
  assert.match(item.ask.essence.en, /^Do this at the computer\. .*Microsoft Edge/);
  assert.ok(!JSON.stringify(item).includes("Contoso"), "the window's title does not leave the screen");
  assert.deepEqual(item.ask.actions.map(a => [a.id, a.remote]), [["done", "computer"], ["stop", "tap"]]);

  // Their mouse and keys neither pause it nor are seen; no picture and no element is read, whoever asks.
  const { looks, log } = await env.state(), seen = env.model.state.calls;
  for (const kind of ["key", "mouse", "lock"]) await env.helper().request("sim.physical", { kind });
  await assert.rejects(env.helper().request("observe", {}), /handed-over/);
  await assert.rejects(env.helper().request("probe", { points: [] }), /handed-over/);
  assert.equal((await env.helper().request("act", { actions: [{ type: "type", text: "x" }] })).status, "paused");
  await wait(300);
  const during = await env.state();
  assert.deepEqual([during.looks, during.log, env.model.state.calls], [looks, log, seen]);
  assert.deepEqual([(await env.task(env.taskId)).state, during.overlay.status.state], ["handoff", "handoff"]);
  assert.equal(during.overlay.panel.steps.at(-1).text, "Your turn: type your password");

  await env.helper().request("sim.scene", { show: "done" });
  await env.click(request.id, "done");
  const end = await env.done();
  assert.deepEqual([end.state, end.steps.map(s => s.status), end.request], ["done", ["completed"], null]);
  assert.equal(env.needs.items.size, 0, "closed in Needs You too");
  assert.ok((await env.state()).looks > looks, "looked again only afterwards");
  assert.ok(env.model.state.seen.at(-1).includes("the user did this step themselves"));
  assert.ok(!JSON.stringify(end).includes("hunter2"));
});

test("not done yet: it says what is missing, asks twice more, then stops with the reason", { skip }, async t => {
  const env = await begin(t, [fillPassword], { scene: "password" });
  for (let attempt = 1; attempt <= 3; attempt++) {
    const { request, card, item } = await env.open(attempt);
    assert.equal(/Not done yet: the password field is still there/.test(texts(card)), attempt > 1);
    assert.equal(/Not done yet/.test(JSON.stringify(item)), attempt > 1);
    await env.click(request.id, "done");
  }
  const end = await env.done();
  assert.deepEqual([end.state, end.reason], ["failed", "asked you 3 times, but this step was not done: type your password"]);
  assert.equal(env.model.state.calls, 1, "the agent did nothing in between");
});

test("a step the agent leaves to the user: its words are marked as the agent's; asking again counts", { skip }, async t => {
  const handoff = call("handoff", { kind: "captcha", app: "contoso.com", steps: ["Solve the picture puzzle", "Click Verify"] });
  const env = await begin(t, [handoff, handoff, finish]);
  const first = await env.open();
  assert.match(texts(first.card), /Your turn · contoso\.com\nSolve the captcha in contoso\.com\.\nThe agent wrote:\nSolve the picture puzzle\nClick Verify\n/);
  await env.click(first.request.id, "done");
  const second = await env.open(2);
  assert.match(texts(second.card), /Not done yet, says the agent/);
  // PKM's own card (a relayed click) counts as the same answer.
  await env.host.call("pkm.desktop", "user.control", { taskId: env.taskId, op: "resume" });
  assert.equal((await env.done()).state, "done");
});

test("Windows' secure screen is handed over instead of ending the task", { skip }, async t => {
  const env = await begin(t, [finish], { scene: "secure" });
  const { request, card } = await env.open();
  assert.equal(request.kind, "secure-screen");
  assert.match(texts(card), /Answer the Windows prompt, or sign in to Windows\./);
  await env.click(request.id, "done");
  assert.equal((await env.open(2)).request.missing, "secure");
  await env.helper().request("sim.scene", { show: "done" });
  await env.click((await env.task(env.taskId)).request.id, "done");
  assert.equal((await env.done()).state, "done");
});

const account = call("ask_user", { question: "Which account should I use?", seen: "someone@example.com", choices: ["someone@example.com", "Another one"], about: "account" });

test("a question about an account: answered in Needs You it closes the card; no agent may answer it", { skip }, async t => {
  const env = await begin(t, [account, finish]);
  const { card, item } = await env.open();
  assert.match(texts(card), /A question from PKM\nWhich account should I use\?\n.*\nsomeone@example\.com[\s\S]*Another answer\? Write it in PKM/);
  assert.ok(card.buttons.every(b => !b.primary), "no answer is suggested");
  assert.deepEqual(item.ask.actions.map(a => a.id), ["choice-0", "choice-1", "text", "stop"]);

  const status = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId: env.taskId });
  assert.equal(status.request.youMayAnswer, false);
  await assert.rejects(env.host.callTool("pkm.desktop", "desktop_task_steer", { taskId: env.taskId, message: "The user says: the first" }), /only the user may answer/);
  await assert.rejects(env.host.call("pkm.desktop", "user.answer", { taskId: env.taskId, requestId: card.card, action: "choice-0" }, "test.model"), /only you can do this/);
  await assert.rejects(env.host.call("pkm.attention.owner", "respond", { key: item.key, action: "choice-0", state: item.ask.state, from: { place: "computer" } }), /only the user/);
  assert.equal((await env.needsYou("choice-0", { state: "old" })).state, "stale");
  assert.equal((await env.needsYou("choice-9")).state, "refused");
  assert.equal((await env.task(env.taskId)).state, "paused");

  assert.equal((await env.needsYou("choice-1")).state, "done");
  assert.equal((await env.done()).state, "done");
  assert.equal((await env.state()).overlay.card, null, "the card on the screen is gone");
  assert.ok(env.model.state.seen.at(-1).includes("the user answered: “Another one”"));
});

test("an ordinary question: the calling agent may answer, and the model is told that it was not the user", { skip }, async t => {
  const env = await begin(t, [call("ask_user", { question: "Which month?", choices: ["May", "June"], about: "other" }), call("ask_user", { question: "Which folder?", about: "other" }), finish]);
  await env.open();
  assert.equal((await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId: env.taskId })).request.youMayAnswer, true);
  await env.host.callTool("pkm.desktop", "desktop_task_steer", { taskId: env.taskId, message: "June" });
  await env.until(env.taskId, x => x.request?.question === "Which folder?");
  assert.ok(env.model.state.seen.at(-1).includes("answer from the agent that started this task (not from the user): “June”"));
  const { card } = await env.open();
  assert.match(texts(card), /Answer in PKM › Needs You\./);
  assert.equal((await env.needsYou("text", { text: "Invoices 2026" })).state, "done");
  await env.done();
  assert.ok(env.model.state.seen.at(-1).includes("the user answered: “Invoices 2026”"));
});

test("a click on the card answers and closes Needs You; a question for a password is never asked", { skip }, async t => {
  const env = await begin(t, [call("ask_user", { question: "What is your password?", about: "other" }), account, finish]);
  const { request } = await env.open();
  assert.equal(request.question, "Which account should I use?");
  assert.ok(env.model.state.seen.at(-1).includes("never ask the user to tell you a password or code"));
  await env.click(request.id, "choice-0");
  await env.done();
  assert.deepEqual([env.needs.items.size, env.needs.closed.at(-1).answeredFrom], [0, { place: "computer" }]);
  assert.ok(env.model.state.seen.at(-1).includes("the user answered: “someone@example.com”"));
});

test("nobody comes: reminded once, then the task ends and says what was not done", { skip }, async t => {
  const env = await begin(t, [fillPassword], { scene: "password", timing: { remindMs: 400, waitMs: 1500 } });
  const { item } = await env.open();
  await wait(700);
  const again = env.needs.first();
  assert.notEqual(again.ask.state, item.ask.state, "a new item, so that a phone rings again");
  assert.match((await env.state()).overlay.card.caption, /^Still waiting/);
  const end = await env.done();
  assert.deepEqual([end.state, end.reason], ["stopped", "nobody answered in time; not done: type your password"]);
  assert.match(end.result.summary, /still waiting for you: type your password/);
  await wait(50);
  assert.deepEqual([env.needs.items.size, (await env.state()).overlay.card, env.model.state.calls], [0, null, 1]);
});

test("a task PKM Chat started: Chat asks for the user's step in Needs You, so it is not there twice; a Chat that does not is stood in for", { skip }, async t => {
  for (const asks of [true, false]) {
    const needs = fakeNeeds(), env = await setup(t, [fillPassword], { needs, timing: { chatMs: 300 } });
    const { taskId } = await env.definition.tools.desktop_task({ goal: "Sign in", apps: ["msedge.exe"] }, null, { caller: null, actor: "plugin:pkm.chat" });
    await env.helper().request("sim.scene", { show: "password" });
    await env.click("grant", "allow");
    if (asks) needs.items.set(`pkm.chat/desktop:${taskId}`, { key: `pkm.chat/desktop:${taskId}` });
    await env.until(taskId, x => x.request);
    await wait(150);
    assert.ok(![...needs.items.keys()].some(k => k.startsWith("pkm.desktop/")), "Chat gets a moment");
    await wait(400);
    assert.equal([...needs.items.keys()].some(k => k.startsWith("pkm.desktop/")), !asks);
    await env.host.callTool("pkm.desktop", "desktop_task_stop", { taskId });
  }
});

test("stop: on the card, in Needs You, and Esc twice while the user types", { skip }, async t => {
  for (const stop of [(env, r) => env.click(r.id, "stop"), env => env.needsYou("stop"), env => env.helper().request("sim.physical", { kind: "esc" })]) {
    const env = await begin(t, [fillPassword], { scene: "password" });
    await stop(env, (await env.open()).request);
    assert.equal((await env.done()).state, "stopped");
    await wait(50);
    assert.deepEqual([env.needs.items.size, (await env.state()).overlay.card, env.model.state.calls], [0, null, 1]);
  }
});

test("a session of another agent: its act ends with handoff, and it neither sees nor acts until the user is done", { skip }, async t => {
  const env = await setup(t, []);
  const opening = env.host.call("pkm.computer", "session.open", { environment: "local-desktop", executionId: "x", title: "Sign in" });
  while (!(await env.helper()?.request("sim.state"))?.overlay?.card) await wait(20);
  await env.click("grant", "allow");
  const { sessionId } = await opening;
  await env.helper().request("sim.scene", { show: "password" });
  const { uiTree } = await env.host.call("pkm.computer", "observe", { sessionId });
  const field = uiTree.nodes.find(n => n.name === "Password").id;
  const r = await env.host.call("pkm.computer", "act", { sessionId, intent: "Fill it in", actions: [{ type: "click", element: field }, { type: "type", text: "x" }] });
  assert.equal(r.status, "handoff");
  for (const method of ["observe", "ui.tree"]) await assert.rejects(env.host.call("pkm.computer", method, { sessionId }), /handoff|does a step/);
  await env.helper().request("sim.scene", { show: "done" });
  await env.host.call("pkm.computer", "control", { sessionId, op: "resume" });
  for (let i = 0; i < 100 && (await env.host.call("pkm.computer", "control", { sessionId })).state !== "running"; i++) await wait(20);
  await env.host.call("pkm.computer", "observe", { sessionId });
});

test("what the model wrote is bounded plain text without secrets; doubt means only the user may answer", () => {
  assert.equal(clean("a\n\u202eb\u0007 c", 10), "a b c");
  assert.equal(clean("x".repeat(50), 10).length, 10);
  for (const [text, secret] of [["password: hunter2", "hunter2"], ["the code is 482 913", "482 913"], ["密码是 abc123", "abc123"], ["验证码 482913", "482913"], ["use ghp_abcdefghijklmnop1234", "ghp_"]])
    assert.ok(!clean(text, 200).includes(secret), clean(text, 200));
  assert.equal(clean("Order 12345 of 2026, password field", 200), "Order 12345 of 2026, password field");

  const h = readHandoff({ kind: "code", app: "x".repeat(200), steps: ["Type 482913", "Match 42", "", "c".repeat(500), "e"] });
  assert.deepEqual([h.steps.length, h.steps[0], h.steps[1], h.steps[2].length, h.app.length], [3, "Type ••••", "Match 42", 140, 60]);
  assert.deepEqual(readHandoff({ kind: "format-disk", steps: 5 }), { type: "do", kind: "other", steps: ["5"] });

  const userOnly = (question, more = {}) => readQuestion({ question, about: "other", ...more }).userOnly;
  assert.equal(userOnly("Which month?"), false);
  assert.equal(userOnly("Which month?", { about: undefined }), true);
  for (const q of ["Which account?", "Is this the right person?", "Send it to Anna Berg?", "May I allow this?", "用哪个账号？", "发给谁？"]) assert.equal(userOnly(q), true, q);
  assert.equal(userOnly("Which one?", { choices: ["a@b.com", "c@d.com"] }), true);
  for (const q of ["What is your PIN?", "Tell me the verification code", "请告诉我验证码"]) assert.ok(readQuestion({ question: q, about: "other" }).refused, q);
  assert.equal(readQuestion({ question: "Which?", about: "other", choices: ["a", "a", "b", "c", "d", "e"] }).choices.length, 4);
});

test("an intent does not repeat what is typed, except everyday words and addresses", () => {
  const typed = text => [{ type: "click" }, { type: "type", text }];
  assert.equal(withoutTyped("Type Hunter2! into the field", typed("Hunter2!")), "Type … into the field");
  assert.equal(withoutTyped("Write “Hi Anna, the total is €1,240.” as the reply", typed("Hi Anna, the total is €1,240.")), "Write “…” as the reply");
  assert.equal(withoutTyped("Search for invoices", typed("invoices")), "Search for invoices");
  assert.equal(withoutTyped("Address it to anna@contoso.com", typed("anna@contoso.com")), "Address it to anna@contoso.com");
});

test("the bar and the record leave out what is typed", { skip }, async t => {
  const env = await begin(t, [m => ({ name: "act", arguments: { intent: "Type Hunter2! into the body", next: "Then use Hunter2! again; password: abc", actions: [{ type: "click", element: elementId(m, "Message body") }, { type: "type", text: "Hunter2!" }] } }), account]);
  await env.open();
  await wait(300);   // the bar changes at most five times a second
  const { overlay } = await env.state();
  assert.deepEqual(overlay.panel.steps.map(s => s.text), ["Type … into the body", "Your turn: Which account should I use?", "Then use … again; password: ••••"]);
  assert.ok(!JSON.stringify(await env.task(env.taskId)).includes("Hunter2!"));
});

test("both kinds in both languages: every text is there and fits what Needs You takes", () => {
  const about = { id: "r1", attempt: 1, askedAt: 0, until: Date.now() + 60_000 };
  const requests = [...["sign-in", "password", "code", "captcha", "admin", "consent", "other", "secure-screen", "blocked-app", "app-limit"].map(kind => ({ type: "do", kind, window: { app: "msedge.exe", title: "Secret page" } })),
    { type: "answer", question: "Q".repeat(200), seen: "S".repeat(120), choices: ["A".repeat(60), "b", "c", "d"], userOnly: true }];
  for (const r of requests) for (const missing of [undefined, "password"]) {
    const request = { ...about, ...r, missing };
    for (const lang of ["en", "zh-hans"]) assert.ok(!/undefined|\{\w+\}/.test(JSON.stringify(requestCard(request, lang))), JSON.stringify(requestCard(request, lang)));
    const item = needsItem("t1", "Goal", request), ask = item.ask;
    assert.ok(!/undefined|\{\w+\}|Secret page/.test(JSON.stringify(item)), JSON.stringify(item));
    for (const v of [ask.title, item.reason]) for (const s of Object.values(v)) assert.ok([...s].length <= 200, s);
    assert.ok(ask.actions.length <= 6 && ask.actions.every(a => Object.values(typeof a.label === "string" ? [a.label] : a.label).every(s => s.length <= 80)));
  }
});
});
