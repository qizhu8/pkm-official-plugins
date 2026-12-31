// Desktop Control as a doer of PKM's Jobs: the job (a stand-in for pkm.workflows) gives rows of its table, the tool is a made-up one in
// Chromium with a list of its own, Real Browser a stand-in, the model scripted, the kernel's permission counted.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setup, skip } from "./support/session.mjs";
import { LISTS, PARCELS, site } from "./support/sites.mjs";
import { SITE } from "./support/realbrowser.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const said = messages => messages.map(m => typeof m.content === "string" ? m.content : "").join("\n");
const id = (m, name) => [...said(m).matchAll(new RegExp(`^(?:[+~] )?(\\S+) \\S+ "${name}"`, "gm"))].at(-1)[1];
const web = (intent, steps) => ({ name: "web", arguments: { intent, steps } });
const FOLDER = "C:\\Lists", start = `https://${SITE}/`;
const rows = (...names) => names.map((name, i) => ({ key: `r${i + 1}`, values: { name, file: `${FOLDER}\\${name}.csv`, depot: ["D-114", "D-115", "D-116"][i % 3], drivers: String(2 + i) } }));
/** What the model does in the first row. */
const FIRST = [
  () => web("Open the list of the depot", [{ do: "click", name: "Options", in: "{depot}" }, { do: "click", name: "New list" }]),
  () => web("Give it the file and the drivers", [{ do: "upload", name: "List", file: "{file}" }, { do: "expect", text: "Lines read: 250" }, { do: "fill", name: "Drivers", with: "{drivers}" }]),
  m => web("Submit", [{ do: "submit", id: id(m, "Submit"), shows: [{ label: "Lines", after: "Lines read", is: "250" }] }]),
  m => ({ name: "done", arguments: { status: "done", summary: "Done.", proof: /The parcel list was taken over\. Order number: \d+/.exec(said(m))[0] } }),
];
const UPLOAD = { id: "upload", name: "Enter the lists", kind: "do", start, once: true, goal: "Enter each list for its depot", right: "250 lines read", gives: ["order"] };

async function begin(t, html, script = [], more = {}) {
  const browser = await site(t, html);
  const caller = id => ({ manifest: { schema: "pkm.plugin/v3", id, name: id, description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", requires: { capabilities: { "pkm.job.doer": 1 } }, files: {} }, definition: {} });
  const env = await setup(t, script, { stubs: more.screen === false ? {} : { "pkm.kernel": { plugins: () => ({ plugins: [{ id: "pkm.desktop", grantedPrivileges: ["approvals.screen"] }] }) } }, plugins: [browser.plugin, caller("pkm.workflows"), caller("test.other")], ...more, timing: { tabMs: 40, noticeMs: 0, thereMs: 0, ...more.timing } });
  const call = (method, params) => env.host.call("pkm.job.doer", method, params, "pkm.workflows");
  const until = async (run, so, ms = 25_000) => { for (const end = Date.now() + ms; ; await wait(20)) { const r = await call("get", { run }); if (so(r)) return r; if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(r).slice(0, 1500)}`); } };
  const over = r => ["done", "stopped", "failed", "gone"].includes(r.state), overlay = async () => (await env.helper().request("sim.state")).overlay;
  const screen = async () => { for (let i = 0; i < 200 && !env.helper(); i++) await wait(10); await env.helper().request("sim.scene", { show: "secure-off" }).catch(() => undefined); };
  return { ...env, browser, call, until, over, overlay, screen };
}
const yes = async (env, r, how = "rest") => { const c = (await env.host.call("pkm.desktop", "tasks.list", {})).tasks.find(x => x.confirm); await env.click(c.confirm.confirmId, how); };

describe("PKM's Jobs gives the work", { concurrency: 4 }, () => {
test("only PKM's Jobs gives work; the first way is looked through, the rest goes by itself; each number comes back", { skip, timeout: 90_000 }, async t => {
  const env = await begin(t, PARCELS, FIRST), p = { job: "j1", run: "j1.1", title: "Parcel lists", action: UPLOAD, rows: rows("north", "south", "west"), mode: "do" };
  await assert.rejects(env.host.call("pkm.job.doer", "start", p, "test.other"), /NOT_FOR_YOU/);
  assert.deepEqual(await env.call("start", p), { state: "working" });
  await env.call("start", p);
  await env.screen();
  const first = await env.until("j1.1", r => r.waits?.kind === "review" || env.over(r));
  assert.equal(first.state, "waiting", JSON.stringify(first));
  assert.deepEqual(env.browser.posted, [], "nothing before his yes");
  assert.equal((await env.overlay()).panel.title, "Parcel lists: 0 of 3 in this round");
  await yes(env, first);
  const end = await env.until("j1.1", env.over);
  assert.deepEqual([end.state, end.rows.map(r => [r.key, r.state, /^7\d{4}$/.test(r.values.order)])], ["done", [["r1", "done", true], ["r2", "done", true], ["r3", "done", true]]], JSON.stringify(end));
  assert.deepEqual(env.browser.posted.map(x => [x.file, x.depot, x.drivers]), [["north.csv", "D-114", "2"], ["south.csv", "D-115", "3"], ["west.csv", "D-116", "4"]], "once each, although it was started twice");
  assert.equal(env.model.state.calls, 4);
  assert.deepEqual([end.counts.who.model > 0, end.counts.who.rule > 5, end.counts.asked], [true, true, 0]);
  assert.ok(end.steps.every(s => p.rows.some(r => r.key === s.row) && s.node && s.name));

  // The way that came back is what the job keeps: given again, no model is needed and nothing is asked.
  const again = { ...p, run: "j1.2", action: { ...UPLOAD, way: end.way.tree }, rows: rows("hill", "bridge") };
  await env.call("start", again);
  // He said it for the rest of the job, and this is the same job.
  const two = await env.until("j1.2", env.over);
  assert.deepEqual([two.state, two.rows.map(r => r.state), env.model.state.calls, two.counts.who.model ?? 0], ["done", ["done", "done"], 4, 0], JSON.stringify(two));
});

test("what differs is told to the job at once with both values; his word there or on the card is the same; the others go on", { skip, timeout: 90_000 }, async t => {
  for (const [where, choice] of [["screen", "right"], ["job", "right"], ["screen", "leave"]]) {
    const env = await begin(t, PARCELS, FIRST), run = `d.${where === "job" ? 1 : choice === "right" ? 2 : 3}`;
    await env.call("start", { job: "d", run, title: "Lists", action: UPLOAD, rows: rows("north", "bad-south", "west"), mode: "do" });
    await env.screen();
    await yes(env, await env.until(run, r => r.waits?.kind === "review"));
    const odd = await env.until(run, r => r.rows.some(x => x.state === "differs"));
    assert.deepEqual(odd.rows.find(r => r.key === "r2").differs, { what: "Lines read", is: "190", wanted: "250" });
    if (where === "screen") {
      let q;
      for (let i = 0; i < 200 && !q; i++, await wait(10)) q = (await env.host.call("pkm.desktop", "tasks.list", {})).tasks.find(x => x.request)?.request;
      await env.click(q.id, choice === "right" ? "choice-0" : "choice-2");
    }
    else assert.deepEqual(await env.call("answered", { run, key: "r2", choice }), { taken: true });
    if (where === "screen" && choice === "leave") assert.deepEqual((await env.until(run, r => r.rows.find(x => x.key === "r2")?.said)).rows.find(x => x.key === "r2").said, { choice, is: "190", by: "user:screen" });
    if (where === "job") { await wait(300); assert.ok(!/bad-south/.test(JSON.stringify((await env.overlay()).card ?? "")) || (await env.call("get", { run })).waits?.kind === "review", "no card about what he answered already"); }
    // He sees it once more before it is sent: it is not what he said yes to.
    for (let r; !env.over(r = await env.until(run, x => env.over(x) || x.waits?.kind === "review")); ) { await yes(env, r, "proceed"); await env.until(run, x => x.waits?.kind !== "review"); }
    const end = await env.until(run, env.over);
    assert.deepEqual(end.rows.map(r => r.state), ["done", choice === "right" ? "done" : "differs", "done"], `${where} ${choice}: ${JSON.stringify(end.rows)}`);
    assert.deepEqual(env.browser.posted.map(x => x.file).sort(), choice === "right" ? ["bad-south.csv", "north.csv", "west.csv"] : ["north.csv", "west.csv"]);
    assert.equal(env.host.attention?.().length ?? 0, 0, "the job has the entry in Needs You, not this plugin");
  }
});

test("one row at a time: the next one begins when the job has heard of the one before; a job that does not ask any more gets no further row", { skip, timeout: 60_000 }, async t => {
  const env = await begin(t, PARCELS, FIRST, { timing: { unheardMs: 1200 } }), posted = async n => { for (let i = 0; i < 1000 && env.browser.posted.length < n; i++) await wait(10); assert.equal(env.browser.posted.length, n); };
  await env.call("start", { job: "o", run: "o.1", title: "Lists", action: UPLOAD, rows: rows("north", "south", "west"), mode: "do" });
  await env.screen();
  await yes(env, await env.until("o.1", r => r.waits?.kind === "review"));
  await posted(1);
  await wait(500);
  await posted(1);
  assert.deepEqual((await env.until("o.1", r => r.rows.length)).rows.map(r => [r.key, r.state]), [["r1", "done"]]);
  await posted(2);
  await wait(1800);
  const end = await env.call("get", { run: "o.1" });
  assert.deepEqual([end.state, end.rows.map(r => [r.key, r.state]), env.browser.posted.length], ["stopped", [["r1", "done"], ["r2", "done"]], 2]);
});

test("he takes over: a row he did himself is not done again; stopped, what was not sent stays open; a check for humans is his and goes on by itself", { skip, timeout: 90_000 }, async t => {
  const env = await begin(t, PARCELS, FIRST), asked = async () => { for (let i = 0; i < 300; i++, await wait(20)) { const x = (await env.host.call("pkm.desktop", "tasks.list", {})).tasks.find(x => x.request); if (x) return x.request; } throw new Error("not asked"); };
  let once = "";
  env.browser.before.upload = p => { const f = p.files[0].split("\\").pop(); if (once !== f && ["south.csv", "west.csv", "hill.csv"].includes(f)) { once = f; env.browser.state = f === "south.csv" ? "user" : f === "west.csv" ? "captcha" : "ok"; if (f === "hill.csv") return new Promise(r => setTimeout(r, 400)); } };
  await env.call("start", { job: "h", run: "h.1", title: "Lists", action: UPLOAD, rows: rows("north", "south", "west", "hill"), mode: "do" });
  await env.screen();
  await yes(env, await env.until("h.1", r => r.waits?.kind === "review"));
  const his = await env.until("h.1", r => r.waits?.kind === "busy");
  assert.match(his.waits.what, /You are using this tab/);
  const { id: taskId } = (await env.host.call("pkm.desktop", "tasks.list", {})).tasks.find(x => x.state === "paused");
  await env.host.call("pkm.desktop", "user.control", { taskId, op: "resume", userAction: true });
  const q = await asked();
  assert.match(q.question, /did you do this row yourself/);
  await env.click(q.id, "choice-0");
  const human = await env.until("h.1", r => r.state === "paused");
  assert.deepEqual([human.takeover.kind, human.rows.map(r => r.state)], ["check", ["done", "done"]]);
  env.browser.state = "ok";
  await env.until("h.1", r => r.now?.row === "r4" && once === "hill.csv");
  await env.call("stop", { job: "h", run: "h.1" });
  const end = await env.until("h.1", env.over);
  assert.deepEqual([end.state, end.rows.map(r => [r.key, r.state])], ["stopped", [["r1", "done"], ["r2", "done"], ["r3", "done"]]], JSON.stringify(end));
  assert.deepEqual(env.browser.posted.map(x => x.file), ["north.csv", "west.csv"]);
});

test("without the kernel's privilege the card does not offer what the job would ask again; after a while the row makes room, and only the job asks on", { skip, timeout: 60_000 }, async t => {
  const env = await begin(t, PARCELS, FIRST, { screen: false, timing: { laterMs: 700 } });
  await env.call("start", { job: "u", run: "u.1", title: "Lists", action: UPLOAD, rows: rows("north", "bad-south", "west"), mode: "do" });
  await env.screen();
  await yes(env, await env.until("u.1", r => r.waits?.kind === "review"));
  await env.until("u.1", r => r.waits?.kind === "answer");
  const { request } = (await env.host.call("pkm.desktop", "tasks.list", {})).tasks.find(x => x.request);
  assert.deepEqual([request.choices.length, request.choices.some(c => /Leave/.test(c))], [3, false]);
  const end = await env.until("u.1", env.over);
  assert.deepEqual([end.state, end.rows.map(r => r.state), end.rows[1].differs], ["done", ["done", "differs", "done"], { what: "Lines read", is: "190", wanted: "250" }]);
  // With a Real Browser that is too old a step that saves files is not begun, and it says so.
  await env.call("start", { job: "u", run: "u.2", title: "Lists", action: { ...UPLOAD, id: "download" }, rows: rows("north"), answers: { folder: "C:\\Out" }, mode: "do" });
  assert.match((await env.until("u.2", env.over)).error, /Real Browser cannot save files for a job yet/);
});

test("a look reads the tool's own list to its end: what is there with its number and how often, what is not, and never a guess", { skip, timeout: 60_000 }, async t => {
  const env = await begin(t, LISTS), run = async (n, action, names, more = {}) => {
    await env.call("start", { job: "l", run: `l.${n}`, title: "Lists", action: { id: "upload", name: "Upload", kind: "do", start, list: start, gives: ["task"], ...action }, rows: rows(...names), mode: "look", ...more });
    await env.screen();
    return env.until(`l.${n}`, env.over);
  };
  const r = await run(1, {}, ["north", "south", "north-2", "hill"]);
  assert.deepEqual(r.rows.map(x => [x.key, x.state, x.times, x.values?.task]), [["r1", "there", 1, "51001"], ["r2", "none", 0, undefined], ["r3", "there", 2, "51002"], ["r4", "there", 1, "51060"]], JSON.stringify(r.rows));
  assert.deepEqual(env.browser.posted, []);
  assert.equal(env.model.state.calls, 0);
  const ready = await run(2, { id: "wait", kind: "look", gives: ["ready"], way: { id: "x", name: "Ready", holds: [{ listed: "{name}", with: "100 %" }] } }, ["north", "hill"]);
  assert.deepEqual(ready.rows.map(x => [x.state, x.values?.ready]), [["done", "100 %"], ["none", undefined]]);
  const vague = await run(3, { id: "wait", kind: "look", gives: ["ready"] }, ["north"]);
  assert.deepEqual([vague.state, /does not say what it waits for/.test(vague.error)], ["failed", true], JSON.stringify(vague));
  // Pages it cannot turn: "not there" would be a guess, and he would upload it twice.
  const env2 = await begin(t, LISTS.replace(">Next<", ">…<"));
  await env2.call("start", { job: "l", run: "l.9", title: "Lists", action: { id: "upload", name: "Upload", kind: "do", start, list: start, gives: ["task"] }, rows: rows("north", "south"), mode: "look" });
  await env2.screen();
  assert.deepEqual((await env2.until("l.9", env2.over)).rows.map(x => x.state), ["there", "unsure"]);
});

test("the list is read as it is now, also when it has been open since before: what was entered meanwhile is not missing", { skip, timeout: 60_000 }, async t => {
  const env = await begin(t, LISTS);
  Object.assign(env.browser, { open: {}, features: ["open"] });
  // His tab shows the list of an hour ago.
  await env.browser.own.evaluate(() => { for (const r of document.querySelectorAll("tr")) if (/north|hill/.test(r.innerText)) r.remove(); });
  assert.doesNotMatch(await env.browser.own.evaluate(() => document.body.innerText), /north/);
  await env.call("start", { job: "l", run: "l.1", title: "Lists", action: { id: "upload", name: "Upload", kind: "do", start, list: start, gives: ["task"] }, rows: rows("north", "hill"), mode: "look" });
  await env.screen();
  const r = await env.until("l.1", env.over);
  assert.deepEqual(r.rows.map(x => [x.key, x.state, x.values?.task]), [["r1", "there", "51001"], ["r2", "there", "51060"]], JSON.stringify(r.rows));
});
test("a run nobody knows is gone; a row whose submit was begun comes back as not clear and is not begun again", { skip, timeout: 60_000 }, async t => {
  const env = await begin(t, PARCELS, FIRST), p = { job: "g", run: "g.1", title: "Lists", action: UPLOAD, rows: rows("north", "south"), mode: "do" };
  assert.deepEqual(await env.call("get", { run: "g.7" }), { state: "gone", rows: [] });
  const written = [];
  env.browser.before.do = async d => { if (d.reviewed) written.push(structuredClone(env.host.storeOf("pkm.desktop")["doer-begun:g.1"])); };
  await env.call("start", p);
  await env.screen();
  await yes(env, await env.until("g.1", r => r.waits?.kind === "review"));
  await env.until("g.1", env.over);
  assert.deepEqual(written.map(w => (w?.value ?? w).rows.map(r => [r.key, r.state])), [[["r1", "unsure"]], [["r1", "done"], ["r2", "unsure"]]], "each on the disk before its button is pressed");
});

test("the job's one permission: what the kernel is asked for, as counted lines; a way nobody looked through has no submit in it", async () => {
  const { Doer, stepsOf, treeOfSteps, rowIn } = await import("../dist/index.js"), asked = [], states = { a1: "pending" }, info = { caller: "pkm.workflows" };
  const doer = new Doer({ log: { warn() {} }, call: async (_c, method, p) => method === "get" ? { state: states[p.id], version: "v" } : (asked.push([method, p]), { state: "asked", approval: "a1" }) }, {});
  const ask = action => doer.allow({ job: "j1", title: "Parcel lists", actions: [action], rows: rows("north", "south") }, info), lines = () => asked.at(-1)[1].lines.map(l => [l.action, l.resource, l.with, l.times, l.askEach]);
  assert.deepEqual(await ask(UPLOAD), { state: "asked", approval: "a1" });
  assert.deepEqual(asked[0][1].session, { id: "j1", name: "Parcel lists" });
  assert.deepEqual(lines(), [["realbrowser.navigate", SITE, undefined, undefined, undefined], ["realbrowser.upload", SITE, { folder: FOLDER }, undefined, undefined]]);
  const steps = [{ do: "click", name: "New list", node: "n1", aim: "The form is open" }, { do: "expect", text: "Lines read: 250", node: "n1", aim: "The form is open" }, { do: "submit", name: "Submit", node: "n2", aim: "It is sent" }, { do: "expect", proof: true, text: "Order number: *", node: "n2", aim: "It is sent" }];
  const way = treeOfSteps(steps, UPLOAD, s => s.name ?? s.text);
  await ask({ ...UPLOAD, way });
  assert.deepEqual(lines().at(-1), ["realbrowser.submit", SITE, { kind: "submit", label: "Submit" }, 2, undefined]);
  await ask({ ...UPLOAD, way, review: ["Submit"] });
  assert.equal(lines().at(-1)[4], true, "he wants to see each");
  for (const [is, state] of [["pending", "asked"], ["approved", "allowed"], ["denied", "denied"]]) { states.a1 = is; assert.equal((await doer.allow({ job: "j1", approval: "a1" }, info)).state, state); }
  await assert.rejects(doer.allow({ job: "j1" }, { caller: "pkm.chat" }), /NOT_FOR_YOU/);

  // There and back: the same steps, the submit as the point of no return, and written by hand it works, too.
  assert.deepEqual(stepsOf(way).map(s => [s.do, s.name ?? s.text, s.aim]), steps.map(s => [s.do, s.name ?? s.text, s.aim]));
  assert.deepEqual(way.all.map(n => [n.name, n.all.map(l => !!l.final)]), [["The form is open", [false, false]], ["It is sent", [true, false]]]);
  assert.deepEqual(stepsOf({ id: "r", name: "Made", holds: [{ listed: "{name}" }, { proof: "Task *" }], all: [{ id: "f", name: "Form", any: [{ id: "m", name: "By menu", act: { do: "click", name: "New task" } }, { id: "b", name: "By button", act: { do: "click", name: "New" } }] }, { id: "c", name: "Create", final: true, act: { do: "submit", name: "Create task" } }] })
    .map(s => [s.do, s.name ?? s.text]), [["click", "New task"], ["submit", "Create task"], ["expect", "Task *"]]);
  assert.equal(stepsOf({ id: "r", name: "Only a purpose" }), null);

  assert.deepEqual(rowIn(["north-2 51002 40 %"], [], { name: "north" }).state, "none");
  assert.deepEqual(rowIn(["north 51001 12345"], [], { name: "north" }, "task").values, {}, "two numbers: none is guessed");
  assert.deepEqual(rowIn(["north Task 7 of 12345"], [{ listed: "{name}", id: "Task *" }], { name: "north" }, "task").values, { task: "7" });
});
});
