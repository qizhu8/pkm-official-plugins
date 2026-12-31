// A table and a goal, no steps: the model does the first row in the page, the others are done as it did them, and where a page is
// different the model looks again. Six made-up tools (sites.mjs) in Chromium, Real Browser as a stand-in, the model scripted.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setup, skip } from "./support/session.mjs";
import { pidOf } from "./support/sim.mjs";
import { NOTES, PARCELS, ROOMS, SHIRTS, site, TICKETS, TRAVEL } from "./support/sites.mjs";
import { SITE } from "./support/realbrowser.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
/** The id of an element in what the model was told, the newest first. */
const id = (messages, name, role = "\\S+") => {
  const all = messages.filter(m => m.role === "user").map(m => typeof m.content === "string" ? m.content : m.content.map(p => p.text ?? "").join("")).join("\n");
  const found = [...all.matchAll(new RegExp(`^(?:[+~] )?(\\S+) (?:${role}) "${name}"`, "gm"))].at(-1)?.[1];
  if (!found) throw new Error(`no ${role} "${name}" in:\n${all.slice(-2500)}`);
  return found;
};
const web = (intent, steps, more = {}) => ({ name: "web", arguments: { intent, steps, ...more } });
const done = proof => ({ name: "done", arguments: { status: "done", summary: "Done.", ...(proof ? { proof } : {}) } });
const said = messages => messages.map(m => typeof m.content === "string" ? m.content : "").join("\n");

async function job(t, html, rows, script, { page = true, scene, right, title = "The list", ...more } = {}) {
  const browser = await site(t, html), env = await setup(t, script, { plugins: [browser.plugin], ...more, timing: { tabMs: 40, noticeMs: 0, ...more.timing } });
  const state = () => env.helper().request("sim.state");
  const start = async (r = rows) => {
    const { taskId } = await env.start("Enter each row of the table", { ...(page ? { web: { url: `https://${SITE}/` } } : {}), job: { title, rows: r, ...(right ? { right } : {}) } });
    await env.until(taskId, x => x.approvalId !== undefined || x.state === "needs-grant");
    for (let i = 0; i < 200 && (await state()).overlay.card?.card !== "grant"; i++) await wait(10);
    asked = (await state()).overlay.card;
    await env.helper().request("sim.scene", { show: page ? "secure-off" : "answers" }).catch(() => undefined);
    if (scene) await env.helper().request("sim.scene", typeof scene === "string" ? { show: scene } : scene);
    await env.click("grant", "allow");
    return taskId;
  };
  const answered = new Set();
  let asked;
  /** The next review, or the end. */
  const next = async taskId => env.until(taskId, x => x.state === "confirm" && x.confirm && !answered.has(x.confirm.confirmId) || x.request || x.endedAt, 25_000);
  const yes = async (x, how = "rest") => { assert.ok(x.confirm, JSON.stringify([x.state, x.reason, x.request, x.steps])); answered.add(x.confirm.confirmId); await env.click(x.confirm.confirmId, how); };
  return { ...env, asked: () => asked, browser, start, next, yes, lines: x => { assert.ok(x.confirm, JSON.stringify([x.state, x.reason, x.request, x.job?.items, x.steps.at(-1)])); return x.confirm.lines.map(l => [l.label, l.value]); } };
}
const FOLDER = "C:\\Lists";

describe("a table and a goal", { concurrency: 6 }, () => {
test("a form that is a table, with a file: the values of each row, one review, the page's own number for each", { skip, timeout: 60_000 }, async t => {
  const rows = ["north", "south", "west", "north-2", "south-2"].map((n, i) => ({ name: n, file: `${FOLDER}\\${n}.csv`, depot: ["D-114", "D-115", "D-116"][i % 3], drivers: 2 + i % 3 }));
  const j = await job(t, PARCELS, rows, [
    m => web("Open the list of D-114", [{ do: "click", name: "Options", in: "D-114" }, { do: "click", name: "New list" }]),
    m => web("Give it the file", [{ do: "upload", id: id(m, "List", "file"), file: "{file}" }, { do: "expect", after: "Lines read", value: "250" }]),
    m => web("The title and the drivers", [{ do: "fill", id: id(m, "Title"), with: "{name}-A" }, { do: "fill", id: id(m, "Drivers"), with: "2" }]),
    // It wrote a number that is in the table.
    m => { assert.match(said(m), /“2” is also in the table: write \{drivers\}/); return web("The drivers", [{ do: "fill", id: id(m, "Drivers"), with: "{drivers}" }]); },
    m => web("Submit", [{ do: "submit", id: id(m, "Submit"), shows: [{ label: "Depot", id: id(m, "Depot"), is: "D-114" }, { label: "Lines", after: "Lines read", is: "250" }] }]),
    m => done("The parcel list was taken over. Order number: 1"),
    m => { assert.match(said(m), /not accepted/); return done(/The parcel list was taken over\. Order number: \d+/.exec(said(m))[0]); },
  ], { right: "250 lines read, the right depot" });
  const taskId = await j.start(), first = await j.next(taskId);
  assert.match(JSON.stringify(j.asked()), /PKM's model does the first row[\s\S]*Before each submit|Before each submit[\s\S]*PKM's model does the first row/);
  assert.deepEqual(j.lines(first), [["Depot", "D-114"], ["Lines", "250"], ["List", "north.csv"], ["Title", "north-A"], ["Drivers", "2"]]);
  assert.deepEqual(j.browser.posted, []);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  assert.deepEqual(j.browser.posted, rows.map(r => ({ depot: r.depot, file: `${r.name}.csv`, title: `${r.name}-A`, drivers: String(r.drivers), speed: "50" })));
  assert.equal(j.model.state.calls, 7, "only the first row needed the model");
  assert.equal(end.job.result, "Order number");
  assert.ok(end.job.items.every(i => i.state === "done" && /^7\d{4}$/.test(i.got)));
});

test("labels, a list, a date and a tick; the answer comes into the same page; kept and used again without a model", { skip, timeout: 60_000 }, async t => {
  const rows = [["Ann", "Blue", "2027-01-04"], ["Bo", "Red", "2027-01-05"], ["Cy", "Green", "2027-01-05"]].map(([name, room, day]) => ({ name, room, day }));
  const j = await job(t, ROOMS, rows.slice(0, 2), [
    m => web("Fill in the request", [{ do: "fill", id: id(m, "Who"), with: "{name}" }, { do: "choose", id: id(m, "Room"), option: "{room}" }, { do: "fill", id: id(m, "Day"), with: "{day}" }, { do: "check", id: id(m, "Tea and coffee"), on: true }]),
    m => web("Send it", [{ do: "submit", id: id(m, "Send request") }]),
    () => done("Request received for Ann"),
  ]);
  const one = await j.start(), first = await j.next(one);
  assert.deepEqual(j.lines(first), [["Who", "Ann"], ["Room", "Blue"], ["Day", "2027-01-04"], ["Tea and coffee", "true"]]);
  await j.yes(first);
  assert.equal((await j.next(one)).state, "done");
  // Later, with another row: the way is known, and its first submit is reviewed.
  const two = await j.start(rows), again = await j.next(two);
  assert.deepEqual(j.lines(again)[0], ["Who", "Cy"]);
  await j.yes(again, "proceed");
  assert.equal((await j.next(two)).state, "done");
  assert.equal(j.model.state.calls, 3);
  assert.deepEqual(j.browser.posted, rows.map(r => ({ who: r.name, room: r.room, day: r.day, tea: true })));
});

test("drop-downs of the page's own", { skip, timeout: 60_000 }, async t => {
  const rows = [["Team A", "Navy", "M"], ["Team B", "Olive", "XL"], ["Team C", "White", "S"]].map(([name, colour, size]) => ({ name, colour, size }));
  const j = await job(t, SHIRTS, rows, [
    m => web("Open the colours", [{ do: "click", id: id(m, '[^"]*" beside "Colour', "clickable") }]),
    m => web("Navy", [{ do: "click", name: "{colour}", role: "option" }]),
    m => web("The size", [{ do: "click", name: "Choose…", id: id(m, '[^"]*" beside "Size') }, { do: "click", name: "{size}", role: "option" }, { do: "fill", name: "Printed text", with: "{name}" }]),
    m => web("Order", [{ do: "submit", id: id(m, "Order", "button"), shows: [{ label: "Colour", after: "Colour", is: "{colour}" }, { label: "Size", after: "Size", is: "{size}" }] }]),
    m => done(/Your order SH-\d+ is on its way/.exec(said(m))[0]),
  ]);
  const taskId = await j.start(), first = await j.next(taskId);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  assert.deepEqual(j.browser.posted, rows.map(r => ({ colour: r.colour, size: r.size, text: r.name })));
  assert.equal(j.model.state.calls, 5);
});

test("a wizard over several pages: what was entered on an earlier page is still in the review", { skip, timeout: 60_000 }, async t => {
  const rows = [["4711", "80", "Train"], ["4712", "120.50", "Hotel"], ["4713", "9", "Bus"]].map(([name, euro, reason]) => ({ name, euro, reason }));
  const j = await job(t, TRAVEL, rows, [
    m => web("The person", [{ do: "fill", id: id(m, "Staff number"), with: "{name}" }, { do: "click", id: id(m, "Next") }]),
    m => web("The amount", [{ do: "fill", id: id(m, "Amount in euro"), with: "{euro}" }, { do: "fill", id: id(m, "Reason"), with: "{reason}" }, { do: "click", id: id(m, "Next") }]),
    m => web("Hand it in", [{ do: "submit", id: id(m, "Submit claim"), shows: [{ label: "Amount shown", after: "Amount", is: "{euro} euro" }] }]),
    m => done(/Claim TC\d+ was handed in/.exec(said(m))[0]),
  ]);
  const taskId = await j.start(), first = await j.next(taskId);
  assert.deepEqual(j.lines(first), [["Amount shown", "80 euro"], ["Staff number", "4711"], ["Amount in euro", "80"], ["Reason", "Train"]]);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  assert.deepEqual(j.browser.posted, rows.map(r => ({ no: r.name, eur: r.euro, why: r.reason })));
  assert.equal(j.browser.calls.find(([m]) => m === "do")[1].actions[0].type, "fill", "its Next is not taken for the next page of a list");
});

test("an app that draws everything anew all the time", { skip, timeout: 60_000 }, async t => {
  const rows = [["Ida Holm", "ida@example.org"], ["Jon Reed", "jon@example.org"], ["Kim Sato", "kim@example.org"]].map(([name, mail]) => ({ name, mail }));
  const j = await job(t, NOTES, rows, [
    () => web("A new contact", [{ do: "click", name: "Add contact", role: "button" }, { do: "fill", name: "Full name", with: "{name}" }, { do: "fill", name: "E-mail", with: "{mail}" }, { do: "check", name: "Important", on: true }]),
    () => web("Save it", [{ do: "submit", name: "Save" }]),
    () => done("Ida Holm was saved"),
  ]);
  const taskId = await j.start();
  // “Save” sends: Real Browser is not asked for a review by its words, the model said that it submits.
  const first = await j.next(taskId);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  // Never done without a record at the server, whatever else happens.
  for (const i of end.job.items) if (i.state === "done") assert.ok(j.browser.posted.some(p => p.name === i.name), `${i.name} is said to be done, but the server never got it: ${JSON.stringify(end.job.items)}`);
  assert.deepEqual(j.browser.posted, rows.map(r => ({ name: r.name, mail: r.mail, vip: true })));
});

test("a page that changes in the middle: a message in the way, other words, another button, another default; the user is asked only about what is sent", { skip, timeout: 90_000 }, async t => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ name: `Printer ${i + 1} is out of paper`, urgency: i % 2 ? "High" : "Low" })), seen = [];
  const note = m => { seen.push(/DID NOT WORK: (.*)/.exec(said(m))?.[1]); return Number(/PKM stopped at step (\d+)/.exec(said(m))[1]); };
  const j = await job(t, TICKETS, rows, [
    m => web("Describe it", [{ do: "fill", id: id(m, "Subject"), with: "{name}" }, { do: "choose", id: id(m, "Urgency"), option: "{urgency}" }]),
    m => web("Submit", [{ do: "submit", id: id(m, "Submit") }]),
    m => done(/Ticket #\d+ created/.exec(said(m))[0]),
    // Row 2: a message is in the way. Row 3: the field has other words. Row 4: the message again (known now), and the button has another name.
    m => web("Close the message", [{ do: "click", id: id(m, "Got it") }], { resume: note(m) }),
    m => web("The description", [{ do: "fill", id: id(m, "Short description"), with: "{name}" }], { resume: note(m) + 1 }),
    m => { note(m); return web("Create it", [{ do: "submit", id: id(m, "Create ticket") }]); },
    m => done(/Ticket #\d+ created/.exec(said(m))[0]),
  ]);
  const taskId = await j.start(), reviews = [];
  for (let x = await j.next(taskId); !x.endedAt; x = await j.next(taskId)) {
    assert.equal(x.state, "confirm", JSON.stringify([x.reason, x.request, x.steps.at(-1)]));
    reviews.push([x.job.items.findIndex(i => i.state === "working") + 1, x.confirm.label, ...j.lines(x).slice(2).map(l => l.join(": "))]);
    await j.yes(x);
  }
  const end = await j.task(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.steps.at(-1)]));
  assert.deepEqual(j.browser.posted.map(p => [p.subject, p.urgency]), rows.map(r => [r.name, r.urgency]));
  assert.equal(seen.length, 3, JSON.stringify(seen));
  // The first one; the one with another button; and the one where the page had put in another team by itself.
  assert.deepEqual(reviews.map(r => r[0]), [1, 4, 5], JSON.stringify(reviews));
  assert.match(reviews[2].join(), /in the first row: “Day shift”/);
  assert.equal(new Set(end.job.items.map(i => i.got)).size, 7);
});

test("a submit whose result the page does not say is to check, and never pressed again", { skip, timeout: 60_000 }, async t => {
  const html = ROOMS.replace("later(80,", "if (o.who !== \"Bo\") later(80,"), rows = ["Ann", "Bo", "Cy"].map(name => ({ name }));
  const j = await job(t, html, rows, [
    m => web("Fill in", [{ do: "fill", id: id(m, "Who"), with: "{name}" }]), m => web("Send it", [{ do: "submit", id: id(m, "Send request") }]), () => done("Request received for Ann"),
    m => { assert.match(said(m), /submit was pressed already, once and for all/); return web("Try again", [{ do: "submit", id: id(m, "Send request") }]); },
    m => { assert.match(said(m), /never pressed again/); return { name: "done", arguments: { status: "check", summary: "The page says nothing" } }; },
  ], { timing: { afterSubmitS: 1 } });
  const taskId = await j.start();
  await j.yes(await j.next(taskId));
  const end = await j.next(taskId);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "check", "done"]);
  assert.deepEqual(j.browser.posted.map(p => p.who), ["Ann", "Bo", "Cy"]);
});

const on = (m, name, role = "\\S+") => id(m, name, role);
const step = (intent, actions, more = {}) => ({ name: "act", arguments: { intent, actions, ...more } });

test("a table in a program, without any page: the same way through its elements", { skip, timeout: 60_000 }, async t => {
  const rows = ["Anna", "Ben", "Cleo"].map((name, i) => ({ name, text: `Hello ${name}, your number is ${i + 7}00` }));
  const j = await job(t, ROOMS, rows, [
    () => step("Open the mail program", [{ type: "focus_app", app: "outlook" }]),
    m => step("Write the answer", [{ type: "click", element: on(m, "Reply") }, { type: "click", element: on(m, "Message body") }, { type: "keypress", keys: ["CTRL", "A"] }, { type: "type", text: "{text}" }]),
    m => step("Send it", [{ type: "submit", element: on(m, "Send") }]),
    () => done("Message M-101 was sent"),
  ], { page: false });
  const taskId = await j.start(), first = await j.next(taskId);
  assert.deepEqual(j.lines(first), [["Message body", rows[0].text]]);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  const { log } = await j.helper().request("sim.state");
  assert.equal(log.filter(l => l === "sent").length, 3, JSON.stringify([end.job.items, end.steps.map(s => [s.intent, s.status, s.error])]));
  assert.deepEqual(end.job.items.map(i => i.got), ["M-101", "M-102", "M-103"]);
  assert.equal(j.model.state.calls, 4);
});

test("one row in both: a page, then a window of Windows, then the page again; recorded and repeated", { skip, timeout: 60_000 }, async t => {
  const rows = [["Ann", "Blue"], ["Bo", "Red"], ["Cy", "Green"]].map(([name, room]) => ({ name, room, file: `${FOLDER}\\${name}.txt` }));
  const j = await job(t, ROOMS, rows, [
    m => web("Who it is for", [{ do: "fill", id: id(m, "Who"), with: "{name}" }]),
    () => ({ name: "look", arguments: { what: "window" } }),
    () => step("The window for the file", [{ type: "focus_app", app: "Save As" }]),
    m => step("Give the file's name", [{ type: "type", element: on(m, "File name"), text: "{file}" }]),
    () => ({ name: "web", arguments: { intent: "Back to the page" } }),
    m => web("The room", [{ do: "choose", id: id(m, "Room"), option: "{room}" }, { do: "submit", id: id(m, "Send request") }]),
    () => done("Request received for Ann"),
  ], { scene: "file-dialogs" });
  const taskId = await j.start(), first = await j.next(taskId);
  assert.deepEqual(j.lines(first), [["Who", "Ann"], ["File name", rows[0].file], ["Room", "Blue"]]);
  await j.yes(first);
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.steps.at(-1)]));
  assert.deepEqual(j.browser.posted.map(p => [p.who, p.room]), rows.map(r => [r.name, r.room]));
  assert.equal((await j.helper().request("sim.state")).log.filter(l => l === "text in Save As" || /Save As/.test(l)).length > 2, true);
  assert.equal(j.model.state.calls, 7);
  assert.deepEqual([...new Set(end.steps.filter(s => s.item === 1).map(s => s.way ?? "screen"))], ["browser", "screen"]);
});

/** The first row of the parcel lists, as a model does it. */
const PARCEL = [
  () => web("Open the list", [{ do: "click", name: "Options", in: "{depot}" }, { do: "click", name: "New list" }, { do: "upload", name: "List", file: "{file}" }, { do: "expect", text: "Lines read: 250" }, { do: "fill", name: "Drivers", with: "{drivers}" }]),
  m => web("Submit", [{ do: "submit", id: id(m, "Submit"), shows: [{ label: "Lines", after: "Lines read", is: "250" }] }]),
  m => done(/The parcel list was taken over\. Order number: \d+/.exec(said(m))[0]),
];
const parcels = (...names) => names.map((name, i) => ({ name, file: `${FOLDER}\\${name}.csv`, depot: ["D-114", "D-115", "D-116"][i % 3], drivers: 2 + i }));

test("another value than expected is said at once with both values and shown in the page; the user says it is right, for this row, and sees it again before it is sent", { skip, timeout: 60_000 }, async t => {
  const j = await job(t, PARCELS, parcels("a", "bad-b", "c"), PARCEL), taskId = await j.start();
  await j.yes(await j.next(taskId));
  const from = Date.now(), q = await j.next(taskId);
  assert.equal(q.request?.seen, "Lines read: 190, expected 250", JSON.stringify([q.state, q.request, q.steps.at(-1)]));
  assert.ok(Date.now() - from < 5000, "not after the whole time it might wait");
  assert.deepEqual(q.request.choices, ["“190” is right, go on", "Stop here, I look", "Leave this one out", "Stop"]);
  const point = j.browser.calls.filter(([m]) => m === "point").at(-1)[1];
  assert.deepEqual([point.kind, point.say], ["different", ["Lines read: 190", "expected 250"]]);
  assert.ok(j.browser.calls.some(([m, p]) => m === "show" && p.by === "task:problem"));
  // The list is drawn a moment after the question is there.
  let steps, said = false;
  for (let i = 0; i < 100 && !said; i++, await wait(20)) said = (steps = (await j.helper().request("sim.state")).overlay.panel.steps).some(l => l.state === "failed" && /Lines read: 190, expected 250/.test(l.text));
  assert.ok(said, JSON.stringify(steps));
  await j.click(q.request.id, "choice-0");
  const again = await j.next(taskId);
  assert.deepEqual(j.lines(again)[0], ["Lines (planned: 250)", "190"], "OK for the rest does not cover it");
  await j.yes(again, "proceed");
  const end = await j.next(taskId);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "done", "done"], JSON.stringify([end.reason, end.request, end.confirm]));
  assert.deepEqual(end.job.items[1].sent[0], { label: "Lines (planned: 250)", value: "190" });
  assert.equal(j.model.state.calls, 3);
});

test("a row nobody answers about does not hold up the others: it comes again at the end; what was left out is listed, and done again with one click", { skip, timeout: 60_000 }, async t => {
  const j = await job(t, PARCELS, parcels("a", "bad-b", "c", "d"), PARCEL, { timing: { laterMs: 300, noticeMs: 50 } }), taskId = await j.start();
  await j.yes(await j.next(taskId));
  const x = await j.until(taskId, y => y.job.items.filter(i => i.state === "done").length === 3 && y.request, 20_000);
  assert.match(x.request.question, /^bad-b:/);
  assert.deepEqual(j.browser.posted.map(p => p.file), ["a.csv", "c.csv", "d.csv"]);
  await j.click(x.request.id, "choice-2");
  const end = await j.until(taskId, y => y.endedAt);
  assert.equal(end.job.items[1].note, "Lines read: 190, expected 250");
  let card, list;
  for (let i = 0; i < 200 && !list?.copy; i++, await wait(10)) list = (await j.helper().request("sim.state")).overlay.panel;
  // The list stays, with what came of each row: what was left out first.
  assert.deepEqual([list.stop, list.steps[0], list.steps.length], ["4 of 4, 1 not done", { state: "failed", text: "bad-b: Lines read: 190, expected 250" }, 4]);
  assert.deepEqual(list.tools.map(b => b.label), ["Do these again", "Copy"]);
  assert.match(list.copy.split("\n")[1], /^a\t7\d{4}\t250\ta\.csv\t2$/, "each row with its number and what was sent");
  await wait(300);
  assert.equal((await j.helper().request("sim.state")).overlay.status.state, "ended", "until it is closed");
  await j.click("status", "tool:again");
  for (let i = 0; i < 300; i++, await wait(20)) { const { tasks } = await j.host.call("pkm.desktop", "tasks.list", {}); if (tasks.length > 1) { card = tasks.find(x => x.id !== taskId); break; } }
  assert.deepEqual(card.job.items.map(i => i.state), ["done", "open", "done", "done"]);
  assert.equal(card.state, "needs-grant", "asked on the screen first");
});

test("a job can be watched: its page in a window of its own, each step shown before it is done, slower, step by step, and a small picture when it is covered", { skip, timeout: 60_000 }, async t => {
  const j = await job(t, PARCELS, parcels("a", "b", "c", "d"), PARCEL, { timing: { pace: { follow: 120, fast: 5 } } }), taskId = await j.start();
  const first = await j.next(taskId), calls = n => j.browser.calls.filter(([m]) => m === n).map(([, p]) => p);
  assert.equal(calls("open")[0].where, "window");
  assert.ok(calls("open")[0].place.width > 500);
  assert.deepEqual([...new Set(calls("point").filter(p => p.ms).map(p => p.ms))], [120], "the first row can be followed");
  assert.equal(calls("point").at(-1).kind, "review", "what is about to be sent is framed");
  for (let i = 0; i < 100 && !calls("show").length; i++) await wait(10);
  assert.ok(calls("show").some(p => p.by === "task:review"));
  const list = async () => (await j.helper().request("sim.state")).overlay;
  // The fake desktop knows no such window: it is not in sight, so the list has the picture.
  for (let i = 0; i < 200 && !(await list()).picture; i++) await wait(20);
  assert.deepEqual((await list()).picture, [1100, 760]);
  assert.deepEqual((await list()).panel.tools.map(x => x.label), ["Show the page", "Faster", "Step by step"]);
  await j.click("status", "tool:step");
  await j.yes(first);
  const waits = async () => { for (let i = 0; i < 300; i++, await wait(10)) { const p = (await list()).panel, now = p.steps.find(x => x.state === "waits"); if (/^Next: /.test(now?.text ?? "")) return [now.text, p.tools.map(x => x.label)]; } throw new Error("it does not wait"); };
  assert.deepEqual(await waits(), ["Next: Click “Options”. Click “Next step”", ["Show the page", "Next step", "Go on by itself"]]);
  await wait(200);
  assert.equal((await j.task(taskId)).steps.at(-1).intent, "Click “Options”", "nothing is done before the click");
  await j.click("status", "tool:next");
  for (let i = 0; i < 200 && !/New list/.test((await waits())[0]); i++) await wait(10);
  await j.click("status", "tool:show");
  await j.click("status", "tool:auto");
  assert.equal((await j.next(taskId)).state, "done");
  assert.ok(calls("show").some(p => p.by === "user:screen"));
  assert.ok(calls("point").some(p => p.ms === 5), "the others go fast");
});

test("\"Stop here, I look\" stays at the row as long as the user needs; a row they did themselves is not done again, and what they used the tab for is asked", { skip, timeout: 60_000 }, async t => {
  const j = await job(t, PARCELS, parcels("a", "bad-b", "c", "d"), PARCEL, { timing: { laterMs: 200 } }), taskId = await j.start();
  await j.yes(await j.next(taskId));
  const q = await j.next(taskId);
  await j.click(q.request.id, "choice-1");
  const rests = await j.until(taskId, x => x.reason === "user:looks");
  assert.equal(rests.banner.text, "bad-b: stopped for you. Take the time you need, then click Resume");
  await wait(600);
  assert.equal((await j.task(taskId)).state, "paused", "no other row goes on meanwhile");
  assert.equal(j.browser.posted.length, 1);
  await j.click("status", "resume");
  const mine = await j.until(taskId, x => x.request);
  assert.deepEqual([mine.request.question, mine.request.choices], ["bad-b: did you do this row yourself?", ["Yes, next row", "No, go on"]]);
  j.browser.before.upload = p => { if (/c\.csv$/.test(p.files[0]) && !j.browser.once) Object.assign(j.browser, { once: true, state: "user", pressed: { label: "Submit", kind: "submit" } }); };
  await j.click(mine.request.id, "choice-0");
  // In the next row he clicks in the job's tab, on Submit.
  await j.until(taskId, x => x.banner?.kind === "tab");
  await j.click("status", "resume");
  const again = await j.until(taskId, x => x.request);
  assert.deepEqual([again.request.question, again.request.seen], ["c: did you do this row yourself?", "In the page you clicked “Submit”"]);
  await j.click(again.request.id, "choice-0");
  const end = await j.next(taskId);
  assert.deepEqual(end.job.items.map(i => [i.state, i.note === "done by you"]), [["done", false], ["done", true], ["done", true], ["done", false]], JSON.stringify([end.reason, end.request, end.confirm]));
  assert.deepEqual(j.browser.posted.map(p => p.file), ["a.csv", "d.csv"]);
});

test("the list is open from the first moment, beside the page or on the other screen, for a job of an agent on another computer too; where it is can be read afterwards", { skip, timeout: 90_000 }, async t => {
  const one = [{ name: "a", x: 0, y: 0, width: 1920, height: 1080, scale: 1 }], two = [...one, { name: "b", x: 1920, y: 0, width: 2560, height: 1440, scale: 1.5 }];
  for (const [name, screens] of [["one screen", one], ["two screens, another scale", two]]) {
    const j = await job(t, PARCELS, parcels("a", "b", "c"), PARCEL, { timing: { listMs: 30 }, actor: "mcp:portal/linux-box/agent", scene: { show: "screens", screens } }), taskId = await j.start(), first = await j.next(taskId);
    const see = async () => (await j.helper().request("sim.state")).overlay;
    const inside = (r, m) => r[0] >= m.x && r[1] >= m.y && r[0] + r[2] <= m.x + m.width && r[1] + r[3] <= m.y + m.height;
    let s = await see();
    for (let i = 0; i < 100 && !s.panel.steps.some(l => l.state === "waits"); i++, s = await see()) await wait(10);
    assert.equal(s.where.look, "List", `${name}: ${JSON.stringify(s.where)}`);
    assert.ok(screens.some(m => inside(s.where.panel, m)), `${name}: ${JSON.stringify(s.where)}`);
    assert.ok(s.panel.steps.some(l => l.state === "row" && l.text === "a") && s.panel.steps.some(l => l.state === "waits" && l.text === "Waiting for your OK") && s.panel.steps.some(l => l.inner && /Fill in “Drivers”: 2/.test(l.text)), JSON.stringify(s.panel.steps));
    assert.deepEqual([s.panel.title, s.panel.short], ["The list: 0 of 3", "0 of 3 · a"]);
    // Folded by the user it is a bar that says how far it is; what waits for them opens it.
    await j.yes(first, "proceed");
    const second = await j.next(taskId);
    for (let i = 0; i < 100 && (await see()).status.state !== "confirm"; i++) await wait(10);
    await j.click("status", "fold");
    assert.equal((await see()).where.look, "Line", name);
    await j.until(taskId, x => /folded by the user/.test(x.list ?? ""));
    await j.yes(second, "proceed");
    const third = await j.next(taskId);
    for (let i = 0; i < 100 && (await see()).where.look !== "List"; i++) await wait(10);
    assert.equal((await see()).where.look, "List", `${name}: a question waits`);
    assert.match((await j.until(taskId, x => /^shown on screen \d$/.test(x.list ?? ""))).list, /^shown on screen/);
    await j.yes(third, "proceed");
    assert.equal((await j.next(taskId)).state, "done");
  }
});

test("the open tab of the page is used first, as the card says; the pointer goes to each place in it, and says what it does there", { skip, timeout: 90_000 }, async t => {
  const at = { x: 40, y: 20, width: 1100, height: 840 }, scene = { show: "job-page", title: "Task groups", ...at };
  const make = async (more = {}) => {
    const j = await job(t, PARCELS, parcels("a", "b"), PARCEL, { scene, timing: { pace: { follow: 20, fast: 5 } } });
    Object.assign(j.browser, { features: ["draw", "places", "pages", "open"], pid: pidOf("browser.exe"), open: {} }, more);
    return j;
  };
  const j = await make(), taskId = await j.start(), first = await j.next(taskId), calls = n => j.browser.calls.filter(([m]) => m === n).map(([, p]) => p);
  assert.match(JSON.stringify(j.asked()), /Works in your open tab “Task groups”/);
  assert.deepEqual(j.asked().rows.find(r => r.id === "page").items.map(i => i.label), ["in my open tab", "in a new window"]);
  assert.deepEqual([calls("open")[0].where, calls("open")[0].else, calls("show")[0].by], ["open", "window", "user:card"]);
  const o = (await j.helper().request("sim.state")).overlay;
  assert.deepEqual(o.acts.map(a => a[0]), ["click", "click", "file", "type"], JSON.stringify(o.acts));
  assert.deepEqual(o.acts.slice(2).map(a => a[1]), ["a.csv", "2"]);
  assert.ok(o.where.mark && o.where.pointer[1] >= at.y + 80 && o.where.pointer[0] > at.x, JSON.stringify(o.where));
  assert.ok(calls("point").filter(p => typeof p.ref === "string").every(p => p.draw === false), "one drawing only");
  await j.yes(first);
  assert.equal((await j.next(taskId)).state, "done");
  assert.equal((await j.helper().request("sim.state")).overlay.acts.at(-1)[0], "click", "Submit");

  // Something typed in it: it stays as it is, the card says why, and the job has a window of its own.
  const k = await make({ open: { why: "unsaved" } }), second = await k.start();
  await k.next(second);
  assert.match(JSON.stringify(k.asked()), /in a page of its own[^"]*Your page “Task groups” stays as it is: there is unsaved input/);
  assert.equal(k.asked().rows.some(r => r.id === "page"), false);
  assert.equal(k.browser.calls.find(([m]) => m === "open")[1].where, "window");
});

test("how a job is done is kept as a tree of purposes: a repair is another form of the same purpose; it can be read and deleted, and counts what needed a model", { skip, timeout: 60_000 }, async t => {
  const named = [m => { const c = PARCEL[0](m); return { ...c, arguments: { ...c.arguments, intent: "Open the list of D-114 and give it a.csv" } }; }, ...PARCEL.slice(1)];
  const j = await job(t, PARCELS, parcels("a", "b", "c"), named), taskId = await j.start();
  await j.yes(await j.next(taskId));
  const end = await j.next(taskId);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request]));
  assert.ok(end.job.items[0].calls > 0);
  assert.deepEqual(end.job.items.slice(1).map(i => i.calls), [0, 0]);
  const user = { userAction: true }, list = async () => (await j.host.call("pkm.desktop", "ways.list", user)).jobs;
  let jobs = [];
  for (let i = 0; i < 100 && !jobs.length; i++, await wait(20)) jobs = await list();
  assert.equal(jobs.length, 1);
  assert.ok(jobs[0].steps.length > 1 && jobs[0].steps.every(s => s.purpose && s.ways === 1), JSON.stringify(jobs));
  assert.ok(!/D-11[456]|a\.csv/.test(JSON.stringify(jobs)), `nothing of the table: ${JSON.stringify(jobs)}`);
  // Loading the page for the row, and PKM's own look at the list at the end, belong to no purpose.
  assert.ok(end.steps.filter(s => s.item === 2).every(s => s.node || String(s.actions) === "open"), "each step says what it is for");
  await j.host.call("pkm.desktop", "ways.forget", user);
  assert.deepEqual(await list(), []);
});

test("a sign-in or a check for humans in the page is theirs: said at once, once, in Needs You and by a notification that leads there; PKM sees by itself when it is done", { skip, timeout: 60_000 }, async t => {
  for (const state of ["login", "captcha"]) {
    const j = await job(t, PARCELS, parcels("a", "b"), PARCEL, { timing: { thereMs: 0 } });
    let once = false;
    j.browser.before.upload = p => { if (/b\.csv$/.test(p.files[0]) && !once) { once = true; j.browser.state = state; } };
    const taskId = await j.start();
    await j.yes(await j.next(taskId));
    const x = await j.until(taskId, y => y.request);
    let overlay;
    for (let i = 0; i < 100 && !overlay?.notes.some(n => n.note === x.request.id); i++, await wait(10)) ({ overlay } = await j.helper().request("sim.state"));
    assert.deepEqual([x.state, x.request.type, x.request.attempt], ["handoff", "do", 1]);
    const mine = overlay.notes.filter(n => n.note === x.request.id);
    assert.equal(mine.length, 1, JSON.stringify(overlay.notes));
    assert.match(mine[0].text, state === "login" ? /sign in/ : /captcha/);
    assert.equal(overlay.status.state, "handoff");
    await j.helper().request("sim.physical", { kind: "notify", note: x.request.id });
    for (let i = 0; i < 100 && !j.browser.calls.some(([m, p]) => m === "show" && p.by === "user:notification"); i++) await wait(10);
    assert.ok(j.browser.calls.some(([m, p]) => m === "show" && p.by === "user:notification"));
    const posted = j.browser.posted.length;
    await wait(200);
    assert.equal(j.browser.posted.length, posted, "nothing goes on meanwhile");
    j.browser.state = "ok";
    const end = await j.until(taskId, y => y.endedAt, 20_000);
    assert.equal(end.state, "done", JSON.stringify([end.reason, end.request]));
    assert.deepEqual(j.browser.posted.map(p => p.file), ["a.csv", "b.csv"]);
    assert.equal((await j.helper().request("sim.state")).overlay.note ?? null, null, "answered: it is gone");
  }
});

test("in Chinese the list has every step in Chinese; only what the page calls its buttons stays as it is there", { skip, timeout: 60_000 }, async t => {
  const j = await job(t, PARCELS, parcels("a", "b"), PARCEL, { lang: "zh-hans" }), taskId = await j.start(), first = await j.next(taskId);
  let steps = [];
  for (let i = 0; i < 100 && steps.length < 5; i++, await wait(20)) steps = (await j.helper().request("sim.state")).overlay.panel.steps.filter(s => s.inner && s.state === "done").map(s => s.text);
  assert.ok(steps.length >= 5, JSON.stringify(steps));
  for (const s of steps) assert.match(s, /^(点击|把|检查|填写|打开|选择|在|勾选|按|第一行)/, s);
  await j.yes(first);
  assert.equal((await j.next(taskId)).state, "done");
});
});
