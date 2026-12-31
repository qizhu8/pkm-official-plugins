// A task from the permission to its end: one permission for this task, how it goes on when its work or tokens are used up,
// what the model is told and what that costs, where things are with two screens, how programs are opened, and the case of
// the second test on the real PC. Real helper on the fake desktop, scripted model.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { act, fakeNeeds, setup, skip } from "./support/session.mjs";
import { grantCard } from "../dist/index.js";
import { elementId } from "./support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const call = (name, args) => () => ({ name, arguments: args });
const finish = call("done", { status: "done", summary: "Finished." });
const small = (intent = "Wait a moment") => () => act(intent, [{ type: "wait", ms: 1 }]);
const state = env => env.helper().request("sim.state");
const card = async (env, id) => { for (let i = 0; i < 250; i++, await wait(20)) { const c = (await state(env)).overlay.card; if (c && (!id || c.card === id || c.kind === id)) return c; } throw new Error(`no card ${id}`); };
const texts = c => [c.caption, c.title, ...(c.rows ?? []).map(r => [r.text, ...(r.items ?? []).map(i => i.label)].join(" ")), ...c.buttons.map(b => b.label)].join("\n");
const status = (env, taskId) => env.host.callTool("pkm.desktop", "desktop_task_status", { taskId });

/** A task that is allowed. */
async function begin(t, script, { goal = "Collect the invoices", scene, ready, ...options } = {}) {
  const env = await setup(t, script, options);
  ready?.(env);
  const { taskId } = await env.start(goal, options.args);
  for (const s of [scene ?? []].flat()) await env.helper().request("sim.scene", s);
  await card(env, "grant");
  await env.click("grant", "allow");
  return { ...env, taskId, ended: ms => env.until(taskId, x => ["done", "failed", "stopped", "denied"].includes(x.state), ms), all: () => env.model.state.sent.map(p => JSON.stringify(p.messages)) };
}

test("what he types on the page is a task like any other: only his click starts it, and it asks him first", { skip, timeout: 60_000 }, async t => {
  const env = await setup(t, [finish]), start = (goal, by) => env.host.call("pkm.desktop", "user.start", { goal }, ...(by ? [by] : []));
  await assert.rejects(start("Sort my downloads", "test.model"), /only you can do this/);
  await assert.rejects(start("  "), /goal is required/);
  const { taskId } = await start("Sort my downloads");
  const c = await card(env, "grant");
  assert.match(texts(c), /Sort my downloads/);
  assert.doesNotMatch(texts(c), /Asked by|undefined/);
  assert.equal((await env.host.call("pkm.desktop", "tasks.list", {})).tasks[0].state, "needs-grant");
  await env.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow" });
  assert.equal((await env.until(taskId, x => x.state === "done")).state, "done");
  assert.deepEqual(await env.host.call("pkm.desktop", "page", {}), { possible: true, windows: [] });
});

// Each has a helper, a fake desktop and a host of its own, and mostly waits: sixteen run side by side.
describe("a task to its end", { concurrency: 16 }, () => {
// ---- the permission -------------------------------------------------------------------------------------------------

test("the card of a task: the whole task, who asks, apps, model, limits; no minutes to choose; two plain buttons", { skip }, async t => {
  const env = await setup(t, [finish], { maxTokens: 150_000 });
  const goal = `Open the page C:\\Users\\me\\test.html ${"and read every line of it ".repeat(20)}to the very end`;
  await env.start(goal);
  const c = await card(env, "grant");
  assert.equal(c.title, "Let PKM do this on your computer?");
  assert.equal(c.rows.find(r => r.style === "task").text, goal, "the whole task; the card scrolls it");
  assert.deepEqual(c.buttons.map(b => [b.id, b.label]), [["allow", "Allow"], ["deny", "Don't allow"]]);
  assert.match(texts(c), /The model Fake vision .*gets pictures/);
  assert.match(texts(c), /ends when the task is done\. After 30 minutes of work, 40 pictures or 150,000 tokens, PKM asks you/);
  assert.ok(!c.rows.some(r => r.id === "screen" || r.id === "minutes" || r.id === "next"), "one screen, no time, nobody known to allow more for");
  assert.equal(c.copy, "Copy");
});

test("a task in time and tokens is never interrupted; what came of it is said on the screen and to the caller", { skip }, async t => {
  const env = await begin(t, [small("Read the first page"), finish], { timing: { noticeMs: 400 } });
  const end = await env.ended();
  assert.deepEqual([end.state, end.grant, typeof end.allowed.at], ["done", undefined, "number"]);
  const c = await card(env, "ended");
  assert.match(texts(c), /^Desktop Control\nDone: Finished\.\nAbout [\d,]+ tokens · Fake, Fake vision/);
  for (let i = 0; i < 100 && (await state(env)).overlay.card; i++) await wait(20);
  assert.equal((await state(env)).overlay.card, null, "gone after some seconds");
});

test("a task that was not done stays on the screen with its reason until he clicks OK", { skip }, async t => {
  const env = await begin(t, [small("Read the first page"), () => ({ name: "done", arguments: { status: "failed", summary: "The page needs another program." } })], { timing: { noticeMs: 100 } });
  assert.equal((await env.ended()).state, "failed");
  assert.match(texts(await card(env, "ended")), /Not done: .*The page needs another program/);
  await wait(600);
  assert.equal((await state(env)).overlay.card?.card, "ended", "still there, long after the usual seconds");
  await env.click("ended", "ok");
  for (let i = 0; i < 100 && (await state(env)).overlay.card; i++) await wait(20);
  assert.equal((await state(env)).overlay.card, null);
});

// ---- the limits -----------------------------------------------------------------------------------------------------

const usage = tokens => () => ({ inputTokens: tokens - 10, outputTokens: 10, cachedInputTokens: Math.round(tokens / 2) });

test("the tokens are used up: it stops acting and asks; Keep going gives the same again; Stop ends it with what was done", { skip }, async t => {
  const env = await begin(t, [small("Open the list"), small("Read the list"), small("Write the sum"), small("Check the sum"), small("Tidy up"), small("Again"), small("And again"), finish], { usage: usage(8000), maxTokens: 11_000 });
  const c = await card(env, "more");
  assert.equal(c.title, "Not finished yet. Keep going?");
  assert.match(texts(c), /^PKM has used what one task may use \(13,200 tokens\)\.\n.*\nDone: Open the list; Read the list; Write the sum\nStill to do: the rest of the task\n[\s\S]*Keep going\nStop$/);
  assert.equal(env.model.state.calls, 3, "what came from the cache counts a tenth");
  assert.ok(!env.model.state.seen.some(s => /80 %/.test(s)), "a model that hears of a limit gives up, though he would only be asked");
  const s = await status(env, env.taskId);
  assert.deepEqual([s.state, s.request.type, s.request.why, s.usage.tokens, s.usage.cachedInputTokens, s.usage.estimated, s.usage.mostTokens], ["paused", "keep-going", "tokens", 24_000, 12_000, false, 11_000]);
  await assert.rejects(env.host.callTool("pkm.desktop", "desktop_task_steer", { taskId: env.taskId, message: "x" }).then(r => { if (r.state === "paused") throw new Error("still paused"); }), /still paused/, "an agent cannot make it go on");
  await env.click(c.card, "keep");
  await env.until(env.taskId, x => x.request && x.usage.input + x.usage.output >= 44_000);
  assert.equal(env.model.state.calls, 6, "the same amount again, not more");
  assert.match(env.model.state.seen[3], /The user said: keep going/);
  await env.click((await card(env, "more")).card, "stop");
  const end = await env.ended();
  assert.equal(end.state, "stopped");
  assert.match(end.result.summary, /^PKM has used what one task may use \(26,400 tokens\)\. Done: .*Tidy up.* Still to do: the rest of the task$/);
});

test("the working time is used up: asked in Needs You too; nobody answers, so it ends with what was done", { skip }, async t => {
  const needs = fakeNeeds();
  const slow = intent => () => ({ name: "act", arguments: { intent, next: "Write the total", actions: [{ type: "wait", ms: 150 }] } });
  const env = await begin(t, Array.from({ length: 30 }, (_, i) => slow(`Read page ${i + 1}`)), { needs, workMinutes: 5, timing: { minuteMs: 100, waitMs: 700 } });
  const task = await env.until(env.taskId, x => x.request?.type === "more");
  assert.equal(task.request.why, "time");
  for (let i = 0; i < 50 && !needs.first(); i++) await wait(20);
  assert.deepEqual(needs.first().ask.actions.map(a => [a.id, a.label.en, a.remote]), [["keep", "Keep going", "computer"], ["stop", "Stop the task", "tap"]]);
  const calls = env.model.state.calls;
  const end = await env.ended();
  assert.deepEqual([end.state, end.reason, env.model.state.calls], ["stopped", "not finished; nobody said whether to keep going", calls]);
  assert.match(end.result.summary, /Done: Read page .* Still to do: Write the total$/);
});

test("the time in which it waits for the user does not count as work", { skip }, async t => {
  const env = await begin(t, [call("ask_user", { question: "Which month?", choices: ["May"], about: "other" }), small("Read May"), finish], { needs: fakeNeeds(), workMinutes: 5, timing: { minuteMs: 1000, waitMs: 20_000 } });
  const { request } = await env.until(env.taskId, x => x.request);
  await wait(5100);
  await env.click(request.id, "choice-0");
  assert.equal((await env.until(env.taskId, x => x.endedAt || x.request && x.request.id !== request.id)).state, "done", "5.1 s of waiting are not 5 s of work");
});

test("as many steps as allowed, then the same question", { skip }, async t => {
  const env = await begin(t, Array.from({ length: 9 }, () => small()), { maxSteps: 5 });
  assert.match(texts(await card(env, "more")), /^PKM has done 5 steps\./);
  await env.host.call("pkm.desktop", "user.control", { taskId: env.taskId, op: "resume" });
  assert.equal((await env.ended()).step, 9, "Resume in PKM Chat means the same as Keep going");
});

// ---- a session of an agent that works step by step ----------------------------------------------------------------------

const open = (env, more = {}) => env.host.call("pkm.computer", "session.open", { environment: "local-desktop", executionId: "x", title: "Look around", ...more });

test("without a goal it is a session: allowed until a time the user chooses, told before the end, longer with one click", { skip }, async t => {
  const env = await setup(t, [], { timing: { minuteMs: 300 }, grantMinutes: 30 });
  const opening = open(env);
  while (!env.helper()) await wait(10);
  const c = await card(env, "grant");
  assert.match(c.title, /^Let .+ use this computer until \d\d:\d\d\?$/);
  const times = c.rows.find(r => r.id === "minutes");
  assert.deepEqual([times.value, times.items.map(i => i.id), times.items.every(i => /^\d\d:\d\d$/.test(i.label))], ["30", ["15", "30", "60", "120"], true]);
  await env.click("grant", "option:minutes:15");
  await env.click("grant", "allow");
  const { sessionId, expiresAt } = await opening;
  assert.ok(expiresAt - Date.now() > 3000 && expiresAt - Date.now() <= 4500, "15 (short) minutes");
  const soon = await card(env, "soon");
  assert.ok(expiresAt - Date.now() > 0 && expiresAt - Date.now() <= 610, "two minutes before");
  assert.match(texts(soon), /stops using this computer at \d\d:\d\d\nUntil \d\d:\d\d\nLet it end$/);
  await env.click("soon", "more");
  await wait(expiresAt - Date.now() + 200);
  assert.equal((await env.host.call("pkm.computer", "control", { sessionId, op: "speed", value: "fast" })).state, "running", "it would be over without the click");
  await env.click((await card(env, "soon")).card, "end");
  const now = async () => (await env.host.call("pkm.computer", "control", { sessionId, op: "speed", value: "fast" })).state;
  for (let i = 0; i < 100 && await now() !== "stopped"; i++) await wait(50);
  assert.equal(await now(), "stopped", "it ends at its time");
});

test("a session with a goal is a task: no time is asked, and it ends when the caller closes it", { skip }, async t => {
  const env = await setup(t, []);
  const opening = open(env, { goal: "Rename the three files" });
  while (!env.helper()) await wait(10);
  const c = await card(env, "grant");
  assert.deepEqual([c.title, c.rows[0].text, c.rows.some(r => r.id === "minutes")], ["Let PKM do this on your computer?", "Rename the three files", false]);
  await env.click("grant", "allow");
  const { sessionId, expiresAt } = await opening;
  assert.equal(expiresAt, null);
  assert.deepEqual(await env.host.call("pkm.computer", "session.close", { sessionId }), { closed: true });
});

// ---- what the model is told, and what it costs ----------------------------------------------------------------------------

test("the goal, the context, the app limit and what the user said are in every call, also after many steps", { skip }, async t => {
  const ask = call("ask_user", { question: "Which month?", choices: ["May"], about: "other" });
  const env = await begin(t, [small("Open the list"), ask, ...Array.from({ length: 30 }, (_, i) => small(`Read row ${i + 1}`)), finish],
    { goal: "Write the total of the invoices into the note", args: { context: "The note is called Totals", apps: ["OUTLOOK.EXE", "notepad.exe"] }, needs: fakeNeeds() });
  await env.click((await env.until(env.taskId, x => x.request)).request.id, "choice-0");
  assert.equal((await env.ended(20_000)).state, "done");
  const calls = env.all();
  // Nothing was written: it is asked once more before that is the end.
  assert.equal(calls.length, 34);
  for (const [i, sent] of calls.entries()) {
    for (const part of ["Write the total of the invoices into the note", "The note is called Totals", "outlook.exe, notepad.exe"]) assert.ok(sent.includes(part), `call ${i + 1}: ${part}`);
    if (i > 1) assert.ok(sent.includes("Which month?") && sent.includes("“May”"), `call ${i + 1}: the answer`);
    if (i > 1) assert.ok(sent.includes("Open the list") || /\(\d+ earlier steps\)/.test(sent), `call ${i + 1}: what was done`);
  }
  assert.ok(Math.max(...calls.map(c => c.length)) < 30_000, "and they do not grow without end");
});

test("each call begins as the one before: what is new comes last, so that the provider's cache works", { skip }, async t => {
  const env = await begin(t, [small("One"), small("Two"), small("Three"), finish]);
  await env.ended();
  const texts = env.model.state.sent.map(p => p.messages.map(m => JSON.stringify([m.role, typeof m.content === "string" ? m.content : m.content.find(c => c.type === "text").text, m.toolCalls])).join("\n"));
  for (let i = 1; i < texts.length; i++) assert.ok(texts[i].startsWith(texts[i - 1]), `call ${i + 1}`);
  assert.deepEqual(new Set(env.model.state.sent.map(p => JSON.stringify(p.tools))).size, 1);
});

test("a picture at the first look, then only when it is needed; what each step used is in its record", { skip }, async t => {
  const env = await begin(t, [
    m => act("Write the reply", [{ type: "click", element: elementId(m, "Message body") }, { type: "type", text: "Hi" }]),
    m => act("Look at the list", [{ type: "click", element: elementId(m, "GitHub — CI passed") }]),
    call("look", { what: "window" }),
    m => act("Point at it", [{ type: "move", element: elementId(m, "Reply") }]),
    () => act("Click what is gone", [{ type: "click", element: "e99" }]),
    m => act("Send the reply to Anna", [{ type: "click", element: elementId(m, "Send") }]),
    finish,
  ]);
  await env.click((await env.until(env.taskId, x => x.confirm)).confirm.confirmId, "proceed");
  const end = await env.ended();
  const pictures = env.model.state.sent.map(p => Array.isArray(p.messages.at(-1).content));
  // First; two of text; asked for; and since it was asked for in this window, with the next ones at once: so the send needs no
  // second call for its picture.
  // Sent, and nothing in the window shows it: that is said in words.
  assert.deepEqual(pictures, [true, false, false, true, true, true, false]);
  assert.deepEqual(end.steps.map(s => [s.intent, s.usage.picture]), [["Write the reply", true], ["Look at the list", false], ["Point at it", true], ["Send the reply to Anna", true]]);
  assert.equal(end.steps.reduce((n, s) => n + s.usage.tokens, 0) < end.usage.input + end.usage.output, true);
  assert.deepEqual([end.usage.pictures, end.usage.calls, end.usage.about], [4, 7, true]);
  assert.ok((await state(env)).log.includes("sent"));
});

test("a window without readable elements is worked on by pictures; an element-only answer with coordinates gets one first", { skip }, async t => {
  const env = await begin(t, [
    () => act("Bring Notepad up", [{ type: "focus_app", app: "notepad" }]),
    () => act("Click into it", [{ type: "click", x: 960, y: 600 }]), finish,
  ], { scene: { show: "tree", app: "notepad.exe", elements: 0 } });
  await env.ended();
  const { sent } = env.model.state;
  assert.ok(Array.isArray(sent.at(-2).messages.at(-1).content), "Notepad tells nothing about itself, so a look has a picture");
  assert.ok(!Array.isArray(sent.at(-1).messages.at(-1).content), "but not after a click that changed nothing");
  assert.match(env.model.state.seen.at(-1), /Nothing happened \(clicked at 960, 600 of the screen/);
  assert.match(env.model.state.seen.join("\n"), /notepad\.exe[^]*tells nothing about its elements/);
});

test("the numbers a provider reports are kept as they are; without them they are estimated and called about", { skip }, async t => {
  const exact = await begin(t, [small(), finish], { usage: () => ({ inputTokens: 1000, outputTokens: 50, cachedInputTokens: 700, copilotNanoAiu: 5e8 }) });
  assert.deepEqual((await exact.ended()).usage, { calls: 2, pictures: 1, input: 2000, cached: 1400, output: 100, about: false, copilotNanoAiu: 1e9, creditCalls: 2 });
  const { usage } = await status(exact, exact.taskId);
  assert.equal(usage.text, "1 credit · Fake, Fake vision");
  assert.deepEqual([usage.tokens, usage.inputTokens, usage.cachedInputTokens, usage.copilotCredits, usage.creditsReportedFor, usage.answeredBy], [2100, 2000, 1400, 1, 2, ["Fake vision"]]);
  assert.deepEqual(usage.details.slice(0, 3), ["The credits are what GitHub Copilot reported for all 2 model calls.", "Steps: 1. Model calls: 2, 1 of them with a picture.", "Tokens: 2,000 in (1,400 of them cached), 100 out."]);
  const { task } = await exact.host.call("pkm.desktop", "tasks.get", { taskId: exact.taskId });
  assert.equal(task.used.en.line, usage.text);
  assert.match(task.used["zh-hans"].line, /^1 credit · Fake，Fake vision$/);
});

// ---- opening things, and a window PKM never touches ------------------------------------------------------------------------

const PAGE = "C:\\Users\\someone\\Local\\pkm-desktop-test.html";

test("the second test on the real PC as it was: allowed in PKM, so VS Code is in front; the page is opened, nobody is asked for anything", { skip }, async t => {
  const env = await setup(t, [
    () => ({ name: "act", arguments: { intent: "Open the local test page in a new Microsoft Edge window.", actions: [{ type: "open", app: "Microsoft Edge", target: PAGE, newWindow: true }] } }),
    m => act("Write the name", [{ type: "click", element: elementId(m, "Name") }, { type: "type", text: "Anna" }]), finish]);
  const { taskId } = await env.start(`Open ${PAGE} in Edge and write the name`);
  await env.helper().request("sim.scene", { show: "vscode" });
  // The user clicks Allow in PKM Chat, inside VS Code.
  await env.host.call("pkm.desktop", "user.grant", { taskId, decision: "allow" });
  const end = await env.until(taskId, x => ["done", "failed", "stopped", "handoff"].includes(x.state));
  assert.deepEqual([end.state, end.steps.map(s => s.status)], ["done", ["completed", "completed"]], JSON.stringify(end.steps));
  const { log, asked } = await state(env);
  assert.ok(!asked.some(w => /Visual Studio Code/.test(w)), `asked what is in them: ${asked}`);
  assert.ok(!log.some(l => / in Code\.exe$/.test(l)), "nothing was typed or clicked in VS Code");
  assert.ok(log.includes("text in msedge.exe"));
  const first = JSON.stringify(env.model.state.sent[0].messages);
  assert.ok(!Array.isArray(env.model.state.sent[0].messages.at(-1).content) && !first.includes("Terminal"), "and nothing of what is in VS Code went to the model");
  assert.match(first, /Code\.exe.*PKM does nothing in this window/);
});

test("only windows of the task are asked what is in them: other programs notice it (VS Code then believes a screen reader is running)", { skip }, async t => {
  const settings = { blockedApps: [] }, scene = [{ show: "vscode" }], code = asked => asked.filter(w => /Visual Studio Code/.test(w));
  // In front when it begins, and again in the middle, because the user looks at PKM Chat there.
  let helper;
  const env = await begin(t, [
    () => act("Open the editor", [{ type: "focus_app", app: "notepad.exe" }]),
    async m => { await helper().request("sim.scene", { show: "vscode" }); return act("Write a line", [{ type: "focus_app", app: "notepad.exe" }, { type: "click", element: elementId(m, "Text editor") }, { type: "type", text: "Hello" }]); },
    finish], { ...settings, scene, ready: e => { helper = e.helper; } });
  const end = await env.ended();
  assert.equal(end.state, "done", JSON.stringify(end.steps));
  assert.match(JSON.stringify(env.model.state.sent[0].messages), /Code\.exe.*PKM did not read what is in it.*focus_app/);
  assert.ok(!Array.isArray(env.model.state.sent[0].messages.at(-1).content), "no picture of it either");
  assert.ok(!env.model.state.sent.some(p => JSON.stringify(p.messages).includes("Terminal")));
  const { asked, log } = await state(env);
  assert.deepEqual(code(asked), [], `asked: ${asked}`);
  assert.ok(asked.some(w => /Notepad/.test(w)) && log.includes("text in notepad.exe"));
  // The task is about it: then it is read.
  const other = await begin(t, [() => act("Go to the editor", [{ type: "focus_app", app: "Code.exe" }]), finish], { ...settings, scene });
  await other.ended();
  assert.equal(code((await state(other)).asked).length, 1);
  assert.match(other.all()[1], /Terminal/);
  const said = apps => JSON.stringify(grantCard("en", { goal: "Look", model: "m", settings: { grantMinutes: 30, workMinutes: 30, maxTokens: 200_000 }, apps }).rows);
  const via = direct => JSON.stringify(grantCard("en", { goal: "Look", model: "m", direct, settings: { grantMinutes: 30, workMinutes: 30, maxTokens: 200_000 } }).rows);
  assert.ok(/through VS Code here.*Settings › Accounts/.test(via(true)) && !/VS Code/.test(via(undefined)));
  assert.match(said(["Code.exe"]), /reads what is in Code\.exe[^"]*screen reader[^"]*editor\.accessibilitySupport/);
  assert.doesNotMatch(said(["notepad.exe"]), /screen reader/);
});

test("keys in a blocked window are refused and never handed to the user; if the agent only ever tries there, it ends and says why", { skip }, async t => {
  const type = () => act("Start Edge from the keyboard", [{ type: "type", text: "msedge" }]);
  const env = await begin(t, [type, type, type, type, type, type], { scene: { show: "vscode" } });
  const end = await env.ended();
  assert.deepEqual([end.state, end.steps.map(s => s.status)], ["failed", Array(5).fill("denied")]);
  assert.match(end.result.summary, /Visual Studio Code is blocked/);
});

test("a program that is not installed as usual starts only after Allow this time; a blocked or odd one never", { skip }, async t => {
  const setupExe = "C:\\Users\\me\\Downloads\\setup.exe";
  const start = (intent, more) => () => act(intent, [{ type: "open", ...more }]);
  const env = await begin(t, [start("Open the settings script", { target: "C:\\a\\b.ps1" }), start("Run the downloaded program", { target: setupExe }), start("Open the editor", { app: "code" }), start("Open the share", { target: "\\\\server\\x\\a.txt" }), finish], { approveTimeoutMs: 6000 });
  let c = await card(env, "approve");
  assert.match(texts(c), /Open C:\\a\\b\.ps1\?\n.*can run a program\nAllow this time\nDon't allow$/);
  await env.click(c.card, "stop");
  await env.until(env.taskId, x => x.state === "paused");
  await env.host.call("pkm.desktop", "user.control", { taskId: env.taskId, op: "resume" });
  c = await env.until(env.taskId, x => x.state === "confirm" && x.confirm).then(() => card(env, "approve"));
  assert.match(c.title, /setup\.exe/);
  await env.click(c.card, "proceed");
  const end = await env.ended(12_000);
  assert.deepEqual(end.steps.map(s => s.status), ["paused", "completed", "failed", "failed"]);
  assert.deepEqual((await state(env)).log.filter(l => l.startsWith("start ")), ["start setup.exe"]);
});

test("a step PKM cannot describe is not handed over: the model must say what to do, or the task ends honestly", { skip }, async t => {
  const env = await begin(t, [call("handoff", { kind: "other", app: "Outlook", steps: [] }), call("handoff", { kind: "blocked-app", app: "Bitwarden", steps: ["Copy the note “Router” into the clipboard"] }), finish]);
  const c = await card(env, "do");
  assert.ok(env.model.state.seen.some(s => /not handed over: say in steps exactly what the user must do/.test(s)));
  assert.match(texts(c), /Do this step in Bitwarden yourself\.\nThe agent wrote:\nCopy the note “Router” into the clipboard\nThen click “Done, continue”\. PKM looks at the screen and goes on with the task\.\nBitwarden is on the list of apps PKM never touches\./);
  await env.click(c.card, "done");
  assert.equal((await env.ended()).state, "done");
});

test("after an answer in VS Code the window the task works in comes back", { skip }, async t => {
  const env = await begin(t, [call("ask_user", { question: "Which month?", choices: ["May"], about: "other" }), () => act("Write it down", [{ type: "keypress", keys: ["CTRL", "S"] }]), finish], { needs: fakeNeeds() });
  await env.until(env.taskId, x => x.request);
  await card(env, "answer");
  await env.helper().request("sim.scene", { show: "vscode" });
  await env.host.call("pkm.attention", "respond", { key: env.needs.first().key, action: "choice-0" });
  const end = await env.ended();
  assert.deepEqual([end.state, end.steps[0].status], ["done", "completed"]);
  assert.ok((await state(env)).log.includes("key in OUTLOOK.EXE"));
  assert.match(env.model.state.seen[1], /the user answered: “May”\nChanges:\n\(no element changed\)/, "it does not look at the window he answered in");
});

// ---- several screens ------------------------------------------------------------------------------------------------------

/** A second screen at 150 %, left of the first one; Notepad is there. */
const TWO = [{ show: "screens", screens: [{ name: "DISPLAY1", x: 0, y: 0, width: 1280, height: 800 }, { name: "DISPLAY2", x: -1920, y: -200, width: 1920, height: 1080, scale: 1.5 }] }, { show: "window", app: "notepad.exe", x: -1500, y: 0 }];
const on = (r, x, y, width, height) => r[0] >= x && r[1] >= y && r[0] + r[2] <= x + width && r[1] + r[3] <= y + height;
const left = r => on(r, -1920, -200, 1920, 1080), right = r => on(r, 0, 0, 1280, 800);
/** The helper has the screens before the task is asked for. */
const screens = scenes => ({ wrap: link => { const ready = link.ready; Object.defineProperty(link, "ready", { value: ready.then(async () => { for (const s of scenes) await link.request("sim.scene", s); }) }); return link; } });

/** Which of the two screens a picture was of: wholly on it. */
const screenOf = r => r.x >= 0 ? 1 : r.x + r.width <= 0 ? 2 : "both";

test("two screens: the card is where the mouse is, and the task works where Allow was clicked; the other screen has the emergency key", { skip }, async t => {
  const env = await setup(t, [() => act("Bring Notepad up", [{ type: "focus_app", app: "notepad" }]), m => act("Write", [{ type: "click", element: elementId(m, "Text editor") }, { type: "type", text: "Hi" }]), call("look", { what: "screen", screen: 1, why: "the other window" }), call("look", { what: "screen", screen: 7, why: "the other window" }), finish],
    { ...screens([...TWO, { show: "pointer", x: -900, y: 300 }]), timing: { noticeMs: 0 } });
  const { taskId } = await env.start("Write into Notepad");
  const c = await card(env, "grant");
  assert.deepEqual(c.rows.find(r => r.id === "screen").items.map(i => i.label), ["where you click Allow", "1 (right)", "2 (left)"]);
  let w = (await state(env)).overlay.where;
  assert.ok(left(w.card), JSON.stringify(w));
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps.length === 2 && x.steps[1].status === "completed");
  const s = await state(env); w = s.overlay.where;
  assert.ok(left(w.edge) && right(w.panel) && w.look === "List" && w.pointer[0] < 0, JSON.stringify(w));
  assert.deepEqual(w.away.map(a => [a.screen, a.text]), [[2, "PKM is working here · Press Esc twice to stop"]], "the steps are on the other screen, the emergency key also here");
  assert.ok(left(w.away[0].at));
  const end = await env.until(taskId, x => x.state === "done");
  const seen = env.model.state.seen.join("\n");
  assert.match(seen, /Screens:\n1 \(right\) 1280×800: OUTLOOK\.EXE — .*\n2 \(left\) 1920×1080, you work here: notepad\.exe — Untitled - Notepad/);
  assert.match(seen, /1 \(right\) 1280×800, you work here/, "it asked to look there");
  assert.match(seen, /there is no screen 7/, "told, not ended");
  // Only ever one whole screen: the task's, then the one it asked for.
  const { captured } = await state(env);
  assert.deepEqual([...new Set(captured.map(screenOf))], [2, 1]);
  assert.equal(captured.at(-1).x, 0);
  assert.equal(end.state, "done");
});

/** The browser opens its windows on the left screen; the user allows on the right one. */
const LEFT = { show: "opens", x: -1700, y: 40 };
const OPEN = call("act", { intent: "Open the test page in the browser", actions: [{ type: "open", target: "C:\\Users\\someone\\Local\\pkm-desktop-test.html" }] });
const place = async (env, app) => { const s = await env.helper().request("sim.state"); return s.windows.find(w => w.app.toLowerCase() === app)?.at; };
const listed = s => s.overlay.panel.steps.map(x => x.text).join("\n");

test("the test of 2026-12-28: the browser opens on the other screen; PKM brings it to its own before it looks, says so, and the user need not touch it", { skip }, async t => {
  const env = await setup(t, [OPEN, m => act("Type the name", [{ type: "click", element: elementId(m, "Name") }, { type: "type", text: "Yu" }]), small("Think"), finish], { ...screens([...TWO, LEFT]), timing: { noticeMs: 0 } });
  const { taskId } = await env.start("Open the test page and write the name");
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps[1]?.status === "completed");
  const s = await state(env), w = s.overlay.where;
  assert.ok(right(await place(env, "msedge.exe")) && right(w.edge) && w.pointer[0] >= 0, JSON.stringify(w));
  assert.match(listed(s), /^Open the test page in the browser · moved the window to this screen$/m);
  const end = await env.until(taskId, x => x.state === "done");
  assert.ok(end.steps.every(x => x.status === "completed"));
  const after = await state(env);
  assert.deepEqual([...new Set(after.captured.map(screenOf))], [1], "never looked at the other screen");
  assert.ok(right(await place(env, "msedge.exe")), "a new window stays");
  assert.deepEqual(await place(env, "notepad.exe"), [-1500, 0, 520, 330], "a window it does not use is not moved");
  // Moved first, then in front: it is never worked in where it opened.
  assert.ok(after.log.findIndex(l => l.startsWith("bring msedge.exe")) < after.log.findIndex(l => l.startsWith("focus pkm-desktop-test")), JSON.stringify(after.log));
});

test("a window of the user's that the task needs comes over and goes back when the task is done; not when they moved it, or pressed Esc twice", { skip }, async t => {
  for (const how of ["done", "moved", "esc"]) {
    const env = await setup(t, [() => act("Bring Notepad up", [{ type: "focus_app", app: "notepad" }]), ...(how === "esc" ? Array(30).fill(small("Think")) : [small("Think")]), () => act("Wait", [{ type: "wait", ms: 300 }]), finish], { ...screens(TWO), timing: { noticeMs: 2000 } });
    const { taskId } = await env.start("Write into Notepad");
    await card(env, "grant");
    await env.click("grant", "allow");
    await env.until(taskId, x => x.steps[1]);
    assert.ok(right(await place(env, "notepad.exe")), how);
    if (how === "moved") await env.helper().request("sim.scene", { show: "window", app: "notepad.exe", x: 300, y: 200 });
    if (how === "esc") await env.helper().request("sim.physical", { kind: "esc" });
    const end = await env.until(taskId, x => ["done", "stopped"].includes(x.state));
    assert.equal(end.state, how === "esc" ? "stopped" : "done");
    const c = await card(env, "ended"), at = await place(env, "notepad.exe");
    if (how === "done") assert.deepEqual(at, [-1500, 0, 520, 330]);
    else assert.ok(right(at), `${how}: ${at}`);
    assert.equal(/Your windows are back where they were\./.test(texts(c)), how === "done", how);
  }
});

test("a window that cannot be moved: PKM goes along with it, as before", { skip }, async t => {
  const env = await setup(t, [OPEN, small("Think"), finish], { ...screens([...TWO, LEFT, { show: "fixed", app: "msedge.exe" }]), timing: { noticeMs: 0 } });
  const { taskId } = await env.start("Open the page");
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps[1]);
  const { overlay } = await state(env);
  assert.ok(left(overlay.where.edge), JSON.stringify(overlay.where));
  assert.deepEqual(overlay.where.away.map(a => a.text), ["PKM is working here · Press Esc twice to stop"]);
  assert.ok(right(overlay.where.panel), "the list changed over, too");
  assert.equal((await env.until(taskId, x => x.state === "done")).steps[0].status, "completed");
});

test("the user drags the task's window to the other screen: PKM goes on there by itself", { skip }, async t => {
  const env = await setup(t, [OPEN, ...Array.from({ length: 80 }, () => () => act("Wait", [{ type: "wait", ms: 200 }]))], { ...screens(TWO), timing: { noticeMs: 0 } });
  const { taskId } = await env.start("Open the page");
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps[1]);
  await env.helper().request("sim.physical", { kind: "window", app: "msedge.exe", x: -1600, y: 60 });
  const { steps } = await env.until(taskId, x => x.state === "paused");
  await env.until(taskId, x => x.state === "running" && x.steps.length > steps.length);
  const s = await state(env);
  assert.ok(left(s.overlay.where.edge), "the task is on that screen now");
  assert.deepEqual(await place(env, "msedge.exe"), [-1600, 60, 900, 560], "and PKM leaves the window where they put it");
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "stop" });
});

test("a chosen screen: the windows of the task are brought there, the others stay, and no other screen is looked at", { skip }, async t => {
  const env = await setup(t, [() => act("Bring Notepad up", [{ type: "focus_app", app: "notepad" }]), m => act("Write", [{ type: "click", element: elementId(m, "Text editor") }, { type: "type", text: "Hi" }]), call("look", { what: "screen", screen: 2, why: "the other window" }), finish], screens(TWO));
  const { taskId } = await env.start("Write into Notepad");
  await card(env, "grant");
  await env.click("grant", "option:screen:1");
  await env.click("grant", "allow");
  assert.equal((await env.until(taskId, x => x.state === "done")).steps.every(s => s.status === "completed"), true);
  const { log, captured, overlay } = await state(env);
  assert.ok(log.some(l => /^bring notepad\.exe to \d+,\d+$/.test(l)) && !log.some(l => l.startsWith("bring OUTLOOK")), JSON.stringify(log));
  assert.deepEqual([...new Set(captured.map(screenOf))], [1], "only screen 1");
  assert.match(env.model.state.seen.join("\n"), /the user chose screen 1 for this task; screen 2 is not looked at/);
  assert.ok(overlay);
});

test("the chosen screen is unplugged: PKM pauses, and goes on where the window is once the user says so", { skip }, async t => {
  const env = await setup(t, [() => act("Bring Notepad up", [{ type: "focus_app", app: "notepad" }]), small("Think"), finish], screens(TWO));
  const { taskId } = await env.start("Write into Notepad");
  await card(env, "grant");
  await env.click("grant", "option:screen:2");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps.length >= 1 && x.steps[0].status === "completed");
  await env.helper().request("sim.scene", { show: "unplug", number: 2 });
  const paused = await env.until(taskId, x => x.state === "paused" || x.state === "done");
  if (paused.state === "done") return; // The script was faster than the plug.
  assert.match(paused.banner.text, /The screen PKM worked on is gone/);
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume" });
  assert.equal((await env.until(taskId, x => x.state === "done")).state, "done");
});

test("the user drags the task list: no pause, it stays there, and the next task with these screens finds it there", { skip }, async t => {
  const env = await setup(t, [() => act("Wait", [{ type: "wait", ms: 400 }]), finish, () => act("Wait", [{ type: "wait", ms: 600 }]), finish], screens(TWO));
  const { taskId } = await env.start("One");
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.steps.length === 1);
  await env.helper().request("sim.physical", { kind: "drag", what: "list", x: -1900, y: 300 });
  assert.equal((await env.task(taskId)).state, "running", "dragging is not taking over");
  let w = (await state(env)).overlay.where;
  assert.equal(left(w.panel), true);
  const put = w.panel.slice(0, 2);
  await env.until(taskId, x => x.state === "done");
  await wait(100);
  const next = await env.start("Two");
  await card(env, "grant");
  await env.click("grant", "allow");
  await env.until(next.taskId, x => x.steps.length === 1);
  w = (await state(env)).overlay.where;
  // Its height differs with what it says; the place in the screen is the same.
  assert.ok(w.panel[0] === put[0] && Math.abs(w.panel[1] - put[1]) < 40, `${w.panel} and ${put}`);
});

// ---- who asks, and one question only -----------------------------------------------------------------------------------------

/** pkm.chat or pkm.portal-network as the kernel would show them: they call the tool, and know who that is for. */
const between = (id, capability, method, answer) => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { [capability]: 1 } }, files: {} },
  definition: { capabilities: { [capability]: { [method]: answer } } } });
const ask = (env, id, args, client) => env.definition.tools.desktop_task(args, null, { caller: id, actor: `plugin:${id}`, client });

test("from another machine: the card names it, and it is the only question", { skip }, async t => {
  const portal = between("pkm.portal-network", "pkm.portal", "nodes.card", ({ node }) => { if (node !== "h1") throw new Error("NOT_A_MEMBER"); return { identity: { hostId: "h1", alias: "Linux", machine: "A6000-CG2" } }; });
  const env = await setup(t, [finish], { plugins: [portal] });
  await ask(env, "pkm.portal-network", { goal: "Tidy up" }, { peer: "h1", by: "pkm.portal-network" });
  const c = await card(env, "grant");
  assert.equal(c.caption, "Asked by Linux (A6000-CG2)");
  assert.equal(c.rows.find(r => r.id === "next").text.replace(/\d\d:\d\d/, "T"), "Also allow the next tasks of Linux (A6000-CG2) until T");
  assert.equal(env.host.approvals("pending").length, 1, "one approval, the same as the card");
  await env.click("grant", "deny");
  await wait(100);
  await assert.rejects(ask(env, "pkm.portal-network", { goal: "Tidy up, please" }, { peer: "h1" }), /REFUSED_RECENTLY: .*Linux \(A6000-CG2\).* 10 min/, "a no is a no for a while");
  await ask(env, "pkm.portal-network", { goal: "Other" }, { peer: "h2" });
  assert.equal((await card(env, "grant")).caption, "Asked by an agent on another computer", "a name nobody vouches for is not shown");
  await env.click("grant", "deny");
});

test("the next tasks of the same Chat are allowed only if the user said so on the card, only for it, and until they stop something", { skip }, async t => {
  let chat = { id: "c1", title: "Invoices" };
  const env = await setup(t, Array(8).fill(finish), { plugins: [between("pkm.chat", "pkm.chat", "desktop.asker", ({ executionId }) => ({ chat: executionId === "turn-1" ? chat : null }))] });
  const task = async (goal, options = {}) => { const { taskId } = await ask(env, "pkm.chat", { goal, ...options }, { execution: { id: "turn-1", owner: "pkm.chat" } }); await wait(60); return { taskId, asked: (await state(env)).overlay.card?.card === "grant" }; };
  const over = id => env.until(id, x => ["done", "stopped", "denied"].includes(x.state)).then(async x => { await wait(60); return x; });
  let r = await task("One");
  assert.equal((await card(env, "grant")).caption, "Asked by the Chat “Invoices”");
  assert.equal((await card(env, "grant")).rows.find(x => x.id === "next").value, false, "off by default");
  await env.click("grant", "allow");
  await over(r.taskId);
  r = await task("Two");
  assert.ok(r.asked, "a permission is for one task");
  await env.click("grant", "option:next");
  await env.click("grant", "allow");
  await over(r.taskId);
  r = await task("Three");
  assert.ok(!r.asked);
  const third = await over(r.taskId);
  assert.ok(third.state === "done" && third.allowed.by === "user:earlier" && third.allowed.until > Date.now());
  chat = { id: "c2", title: "Other" };
  r = await task("Four");
  assert.ok(r.asked, "another Chat");
  await env.click("grant", "deny");
  await over(r.taskId);
  chat = { id: "c1", title: "Invoices" };
  r = await task("Five");
  assert.ok(r.asked, "the user said no to something: asked again");
  await env.click("grant", "deny");
});
});
