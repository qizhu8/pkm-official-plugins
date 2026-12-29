// The user uses the computer while PKM works on it: PKM waits and goes on by itself, looks again before it does, and does
// an allowed step at most once. Real helper on the fake desktop, scripted model.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const wastes = () => act("Wait a moment", [{ type: "wait", ms: 150 }]);
const done = () => ({ name: "done", arguments: { status: "done", summary: "Finished." } });
const outlook = () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]);
const send = m => act("Send the draft", [{ type: "click", element: elementId(m, "Send") }]);
const user = (env, kind, more = {}) => env.helper().request("sim.physical", { kind, ...more });
const state = env => env.helper().request("sim.state");
const sent = async env => (await state(env)).log.filter(l => l === "sent").length;
const card = async (env, id) => { for (let i = 0; i < 250; i++, await wait(20)) { const c = (await state(env)).overlay.card; if (c && c.card === id) return c; } throw new Error(`no card ${id}`); };

/** A task that is allowed and works. */
async function works(t, script, options = {}) {
  const env = await setup(t, script, options);
  const { taskId } = await env.start("Look after the mail");
  const grant = await card(env, "grant");
  await env.click("grant", "allow");
  const until = (pred, ms) => env.until(taskId, pred, ms);
  await until(x => x.state === "running" && x.steps.length);
  return { ...env, taskId, grant, until, now: () => env.task(taskId), control: op => env.host.call("pkm.desktop", "user.control", { taskId, op }), all: () => env.model.state.sent.map(p => JSON.stringify(p.messages)).join("\n") };
}
const busy = x => x.state === "paused" && x.banner?.auto === true;
const forever = Array(200).fill(wastes);

// Each has a helper, a fake desktop and a host of its own, and mostly waits: sixteen run side by side.
describe("the user uses the computer meanwhile", { concurrency: 16 }, () => {
test("the card says it in one line; PKM waits while the mouse moves and goes on by itself", { skip }, async t => {
  const env = await works(t, forever);
  assert.ok(env.grant.rows.some(r => r.text === "Move the mouse and PKM waits; leave it alone and PKM goes on. Esc twice stops."));
  await user(env, "mouse");
  const x = await env.until(busy), at = Date.now();
  assert.equal(x.banner.text, "PKM waits while you use the mouse or keyboard");
  await wait(500);
  await user(env, "mouse");
  const n = (await env.now()).steps.length;
  await env.until(x => x.state === "running" && x.steps.length > n);
  assert.ok(Date.now() - at >= 1400, "a second after the last movement");
  await env.control("stop");
});

test("as long as the pointer rests on the task list it waits; Pause stays until Resume", { skip }, async t => {
  const env = await works(t, forever);
  await user(env, "mouse", { own: true });
  await env.until(busy);
  await wait(2500);
  assert.ok(busy(await env.now()), "the pointer is on the list");
  assert.equal((await env.now()).banner.text, "The mouse is on a window of PKM. Move it away and PKM goes on");
  await env.click("status", "pause");
  await env.until(x => x.state === "paused" && x.banner.kind === "user");
  await user(env, "mouse");
  await wait(2500);
  assert.equal((await env.now()).state, "paused", "Pause is for good");
  await env.click("status", "resume");
  await env.until(x => x.state === "running");
  await env.control("stop");
});

test("an allowed step that did not run yet is done once, after a look, without asking the model or the user again", { skip }, async t => {
  // The user clicks "Do it now", and the hand is still on the mouse.
  const env = await works(t, [outlook, send, done]);
  const c = (await env.until(x => x.state === "confirm")).confirm;
  await env.click(c.confirmId, "proceed");
  for (let i = 0; i < 4; i++) { await user(env, "mouse"); await wait(250); }
  assert.equal(await sent(env), 0, "not under their hand");
  const calls = env.model.state.sent.length;
  await env.until(x => x.steps[1].status === "completed");
  assert.equal(env.model.state.sent.length, calls, "no new plan: everything is as it was");
  assert.equal((await env.until(x => x.state === "done")).steps.filter(s => s.review).length, 1);
  assert.equal(await sent(env), 1);
});

test("a send nobody answers is never sent: called at once, once, with a notification that goes with the answer; then a safe stop", { skip }, async t => {
  const env = await works(t, [outlook, send, done], { approveTimeoutMs: 3000, timing: { thereMs: 0 } });
  const x = await env.until(x => x.state === "confirm"), mine = async () => (await env.helper().request("sim.state")).overlay.notes.filter(n => n.note === x.confirm.confirmId);
  // The state is known a moment before the notification is out.
  for (let i = 0; i < 100 && !(await mine()).length; i++) await wait(20);
  assert.match((await mine())[0]?.text ?? "", /Send/);
  // Also in Needs You, where only this computer can say yes.
  const listed = env.host.attention?.() ?? [];
  if (listed.length) assert.match(JSON.stringify(listed), /pkm\.desktop\/request/);
  await user(env, "mouse");
  await wait(300);
  assert.equal((await env.until(x => x.state)).state, "confirm", "the question stays while they use the mouse");
  const end = await env.until(x => x.state === "paused");
  assert.equal(end.reason, "no decision");
  assert.equal(await sent(env), 0);
  assert.equal((await mine()).length, 1, "called once");
  assert.equal((await env.helper().request("sim.state")).overlay.note, null);
});

test("the screen is not as it was when it goes on: nothing is sent, the model plans again, the user is asked again", { skip }, async t => {
  const env = await works(t, [outlook, send, outlook, send, done]);
  const c = (await env.until(x => x.state === "confirm")).confirm;
  await env.click(c.confirmId, "proceed");
  await user(env, "mouse");
  await env.helper().request("sim.scene", { show: "browser" });
  const x = await env.until(x => x.steps[1].status === "interrupted");
  assert.match(x.steps[1].error, /not as it was\. NOTHING WAS SENT; what they allowed was for the screen before/);
  assert.equal(await sent(env), 0);
  const again = await env.until(x => x.state === "confirm");
  assert.notEqual(again.confirm.confirmId, c.confirmId);
  await env.click(again.confirm.confirmId, "proceed");
  await env.until(x => x.state === "done");
  assert.equal(await sent(env), 1);
});

test("whether it was sent is not known: never again, and the model is told", { skip }, async t => {
  let acts = 0;
  const wrap = link => { const request = link.request; link.request = async (op, p, ms) => {
    const r = await request(op, p, ms);
    if (op === "act" && p.actions[0].type === "click") { acts++; throw new Error("the helper did not answer in time"); }
    return r;
  }; return link; };
  const env = await works(t, [outlook, send, done], { wrap });
  await env.click((await env.until(x => x.confirm)).confirm.confirmId, "proceed");
  await env.until(x => x.state === "done", 12_000);
  assert.deepEqual([acts, await sent(env)], [1, 1]);
  assert.match(env.all(), /did not answer in time\. IT MAY HAVE BEEN SENT: never do it again; look whether it happened/);
});

test("interrupted in the middle of a step: the model hears what was done and what was not", { skip }, async t => {
  const type = m => act("Write the reply", [{ type: "click", element: elementId(m, "Message body") }, { type: "type", text: "x".repeat(400) }, { type: "keypress", keys: ["CTRL", "S"] }]);
  const env = await works(t, [outlook, type, done]);
  await env.until(x => x.steps[1]?.status === "running");
  await wait(1500);
  await user(env, "mouse");
  const x = await env.until(x => x.state === "done");
  assert.match(x.steps[1].error, /in the middle of this step\. Done: click .*\. MAY HAVE BEEN SENT: type 400 characters\. Not begun: .*\. Look, and plan again$/);
});

test("who keeps interrupting has the computer until they are away or click Resume", { skip }, async t => {
  const env = await works(t, forever);
  for (let i = 0; i < 4; i++) { await user(env, "mouse"); await env.until(busy); await env.until(x => x.state === "running"); }
  await user(env, "mouse");
  const x = await env.until(busy);
  assert.equal(x.banner.text, "You are using the computer. PKM goes on when you leave it alone for 10 seconds, or click Resume");
  await wait(2500);
  assert.ok(busy(await env.now()), "it does not fight for the mouse");
  await env.control("resume");
  await env.until(x => x.state === "running");
  await env.control("stop");
});

test("they work in the window PKM uses: asked once whether they take over", { skip }, async t => {
  const env = await works(t, [outlook, m => act("Write", [{ type: "click", element: elementId(m, "Message body") }]), ...forever]);
  await env.until(x => x.steps.length > 3);
  await user(env, "key", { in: "notepad.exe" });
  await env.until(busy);
  assert.equal((await state(env)).overlay.card, null, "another window");
  await env.until(x => x.state === "running");
  await user(env, "key", { in: "outlook.exe" });
  const c = await card(env, "yours");
  assert.deepEqual([c.title, c.buttons.map(b => b.label)], ["Do you want to take over?", ["PKM goes on", "I take over"]]);
  await env.click("yours", "take");
  await env.until(x => x.state === "paused" && x.banner.kind === "user");
  await wait(2500);
  assert.equal((await env.now()).state, "paused");
  await env.control("resume");
  await env.until(x => x.state === "running");
  await user(env, "key", { in: "outlook.exe" });
  await wait(300);
  assert.equal((await state(env)).overlay.card, null, "only once");
  await env.control("stop");
});

test("\"Continue by itself\" off: it goes on only after Resume", { skip }, async t => {
  const env = await works(t, forever, { continueByItself: false });
  assert.ok(env.grant.rows.some(r => /pauses until you click Resume/.test(r.text)));
  await user(env, "mouse");
  await env.until(x => x.state === "paused" && !x.banner.auto);
  await wait(2500);
  assert.equal((await env.now()).state, "paused");
  await env.control("resume");
  assert.equal((await env.now()).state, "running");
  await env.control("stop");
});
});
