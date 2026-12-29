// Writing: exactly one message, every way to a chat, the own chat, read and unread. On a real kernel, the real Real Browser and a fake Teams: support/kernel.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { SECRETS } from "./support/fake-teams.mjs";
import { connected, mayWrite, nothingFor, skip, until } from "./support/kernel.mjs";

// Each has its own kernel, browser, fake and folder: they run side by side.
describe("write", { concurrency: true }, () => {
test("writing: a second yes, exactly one message, and nothing that is not certain is sent again", { skip, timeout: 280_000 }, async t => {
  const { teams, rb, tm, own, kernel } = await connected(t, {});
  const texts = () => teams.sent.map(m => `${m.to}: ${m.content.replace(/<[^>]*>/g, "")}`), result = async () => (await tm("state")).test?.result;
  const test = async how => { teams.how(how); await tm("test"); return result(); };
  // Without the second yes nothing can leave, whatever a script in the page does.
  teams.how({});
  let s = await tm("test");
  assert.deepEqual([s.write, s.test], ["asked", null]);
  const card = await until("the second question", async () => (await kernel().call("approvals.list", { state: "pending" })).approvals.find(a => a.action === "realbrowser.app.write"));
  assert.match(card.title, /^Teams \(pkm\.teams\) wants to send messages in Microsoft Teams as you$/);
  assert.equal(card.detail.lasts, "until-ended");
  await kernel().call("approvals.decide", { id: card.id, decision: "approve" });
  await until("the permission", async () => (await tm("state")).write === "allowed");

  assert.equal((await test({})).state, "sent");
  assert.equal(teams.sent.length, 1);
  assert.match(texts()[0], /^48:notes: PKM: test \d\d:\d\d:\d\d ✓$/);
  assert.equal(teams.sent.some(m => /Typing/.test(m.messagetype) || m.to === "48:drafts"), false, "nobody sees that PKM types, and no draft is synced");
  // Nothing is open afterwards.
  await until("the chat to be left", () => /quiet/.test(teams.log.filter(l => /\/(room|quiet)/.test(l)).at(-1)));

  assert.deepEqual([(await test({ slow: 2000, late: 1500 })).state, teams.sent.length], ["sent", 1]);
  let r = await test({ draft: "my own half sentence" });
  assert.deepEqual([r.state, r.why, teams.sent.length], ["not-sent", "draft", 0], "what the user has in the box stays");
  r = await test({ alter: true });
  assert.deepEqual([r.state, r.why, r.said, teams.sent.length], ["not-sent", "stopped", "another text", 0]);
  r = await test({ attach: true });
  assert.deepEqual([r.state, r.said, teams.sent.length], ["not-sent", "something is attached", 0]);
  assert.deepEqual([(await test({ twice: true })).state, teams.sent.length], ["sent", 1]);
  r = await test({ status: 403 });
  assert.deepEqual([r.state, r.why, teams.sent.length], ["not-sent", "failed", 1]);
  r = await test({ changed: true });
  assert.deepEqual([r.state, teams.sent[0]?.to, teams.sent.length], ["sent", "48:notes", 1], "without an id in the page: opened by its address, and Real Browser looks where it goes");
  r = await test({ hang: true });
  assert.deepEqual([r.state, teams.sent.length], ["unknown", 1]);
  await nothingFor(5);
  assert.equal(teams.sent.length, 1, "never again by itself");
  assert.match(String((await tm("state")).test.result.details), /^PKM Teams [\d.]+(-beta\.\d+)?, linux\n.* send \(own chat\): unknown;/);
  const { text } = await tm("check");
  assert.match(text, /^\d+ minutes ago, send \(own chat\): unknown; address: open .*let out 1, stopped 0, answer none, found 0$/m);
  for (const secret of [...SECRETS, "half sentence", "test 1"]) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `"${secret}" is in the check`);

  // Given back: nothing leaves, reading goes on.
  await kernel().call("plugins.disable", { id: "pkm.teams" }).catch(() => undefined);
  assert.equal((await rb("state")).identities.find(i => i.id === own.id).usedBy, "pkm.teams");
});

test("the own chat: pkm is answered there, and answers what waits, once and only what may be", { skip, timeout: 280_000 }, async t => {
  const { teams, tm, ask, phase, kernel, restart, scratch, arrived } = await connected(t, {});
  const plain = m => m.content.replace(/<br>|<\/(p|div)>/g, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
  const write = (html, more = {}) => teams.happens({ id: "48:notes", html: `<p>${html}</p>`, ...more });
  const said = async (n, what) => { await until(what, () => teams.sent.length >= n, 45_000); await nothingFor(0); assert.equal(teams.sent.length, n, JSON.stringify(teams.sent.map(plain))); assert.equal(teams.sent[n - 1].to, "48:notes"); return plain(teams.sent[n - 1]); };
  const approval = (more = {}) => ask("approval", { title: "Codex wants to run npm test", action: "tools.invoke", resource: "x/run", arguments: { n: Math.random() }, allowRemote: true, timeoutMs: 600_000,
    detail: { title: { en: "Codex wants to run npm test", "zh-hans": "Codex 想运行 npm test" }, action: "Run npm test", kind: "command", grant: "execute", arguments: { command: "npm test" }, askedBy: { kind: "agent", name: "Codex" } }, ...more });
  const run = await approval();
  await ask("approval", { title: "Codex wants to reach example.org", action: "permissions.network", resource: "pkm.asker", arguments: { a: 1 }, allowRemote: true, timeoutMs: 600_000, detail: { kind: "config", action: "x" } });
  await ask("approval", { title: "Codex wants to delete old files", action: "files.delete", resource: "y", arguments: { a: 2 }, allowRemote: true, timeoutMs: 600_000, detail: { kind: "delete", action: "Deletes" } });
  await ask("ask", { key: "pkm.asker/q", view: "pkm.asker/page", severity: "warn", requiresAction: true, reason: "A question", ask: { kind: "question", title: "Which colour?", essence: "Red or blue for the button", from: { name: "Codex" },
    actions: [{ id: "red", label: "Red", style: "plain", remote: "tap" }, { id: "blue", label: "Blue", style: "plain", remote: "tap" }, { id: "other", label: "Something else", style: "plain", remote: "tap", input: { kind: "text", label: "What?", required: true } }] } });

  write("pkm"); // before it is switched on
  await arrived();
  let s = await tm("own", { on: true });
  assert.deepEqual([s.ownChat, s.ownAsking], [false, true]);
  await mayWrite(kernel, tm);
  await until("the own chat", async () => (await tm("state")).ownChat);
  await nothingFor(6);
  assert.deepEqual(teams.sent, [], "what was written before does not count");

  // Notes, a message of somebody else, a quote and PKM's own answer are no commands.
  write("buy milk"); write("PKM: 3 wait for you"); write("pkm status", { mine: false }); teams.happens({ id: "48:notes", html: "<blockquote>pkm</blockquote><p>pkm</p>" });
  await arrived(); await nothingFor(6);
  assert.deepEqual(teams.sent, []);

  const began = Date.now();
  write("Pkm");
  let text = await said(1, "the first answer");
  assert.ok(Date.now() - began < 20_000, `${Date.now() - began} ms`);
  const number = title => Number(new RegExp(`^(\\d+) ${title}`, "m").exec(text)?.[1]);
  const [npm, net, del, colour] = ["Codex wants to run npm test", "Codex wants to reach", "Codex wants to delete", "Which colour"].map(number);
  assert.match(text, /^PKM: 4 wait for you\n/);
  assert.match(text, /run npm test \(Codex, .*npm test.* · yes \/ no/);
  assert.match(text, /reach … ?.*· at the computer|reach example\.org .*· at the computer/);
  assert.match(text, /delete old files .*· at the computer/);
  assert.match(text, /Which colour\? \(Codex, .*Red or blue for the button · a Red \/ b Blue \/ c Something else/);
  assert.match(text, /online, PKM/);

  const waits = async a => (await kernel().call("approvals.get", { id: a.id })).state;
  write(`pkm ${npm} yes`);
  assert.equal(await said(2, "the outcome"), `PKM: ${npm} answered: yes`);
  assert.equal(await waits(run), "approved");
  assert.equal((await kernel().call("approvals.list", { state: "pending" })).approvals.length, 2);
  write(`pkm ${npm} yes`); // again
  assert.equal(await said(3, "nothing twice"), `PKM: There is no number ${npm}. Write: pkm`);
  write(`pkm ${net} yes`);
  assert.equal(await said(4, "the refusal"), `PKM: ${net} is only possible at the computer`);
  write(`pkm ${del} yes`);
  assert.equal(await said(5, "the refusal"), `PKM: ${del} is only possible at the computer`);
  write(`pkm ${colour} c dark green, please`);
  assert.equal(await said(6, "the text"), `PKM: ${colour} answered: c`);
  assert.deepEqual((await ask("state")).answers, [{ action: "other", text: "dark green, please", from: "device" }]);

  // Too long for the list: all of it is shown before a yes counts. Meanwhile another version: that yes is for nothing.
  const long = "npm run build && ".repeat(14) + "echo ok", big = await approval({ title: "Codex wants to build", detail: { title: "Codex wants to build", action: "Build", kind: "command", arguments: { command: long } } });
  write("pkm");
  text = await said(7, "the list");
  const build = number("Codex wants to build");
  assert.match(text, new RegExp(`^${build} Codex wants to build .* · pkm ${build} shows it$`, "m"));
  write(`pkm ${build} yes`);
  text = await said(8, "all of it");
  assert.ok(text.includes(long) && text.endsWith(`write again: pkm ${build} yes`), text);
  assert.equal(await waits(big), "pending");
  write(`pkm ${build} no, not today`);
  assert.equal(await said(9, "the no"), `PKM: ${build} answered: no`);
  const refused = await kernel().call("approvals.get", { id: big.id });
  assert.deepEqual([refused.state, refused.note], ["denied", "not today"]);
  assert.match(refused.decidedByName ?? "", /Teams/);

  // Nothing of what was written there is kept, and no model was asked.
  const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? /^profile/.test(e.name) ? [] : files(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []);
  const kept = files(path.join(scratch, "root")).filter(f => !/identities\//.test(f)).map(f => fs.readFileSync(f, "latin1")).join("\n");
  assert.ok(!kept.includes("buy milk") && !kept.includes("not an own note"));
  assert.deepEqual((await ask("state")).prompts, []);

  await restart();
  await phase("on");
  await nothingFor(6);
  assert.equal(teams.sent.length, 9, "after a restart nothing is answered again");
  write("pkm 帮助");
  assert.match(await said(10, "help"), /^PKM: pkm：所有电脑和待处理事项/);
  await tm("own", { on: false });
  write("pkm");
  await arrived(); await nothingFor(6);
  assert.equal(teams.sent.length, 10);
});

for (const [name, options, way] of [["the bar's menu", { routes: false, chat: "menu" }, "more"], ["the name in another language", { routes: false, chat: "name" }, "label"], ["the whole page again", { routes: "load", chat: "none" }, "reload"]]) test(`every way to a chat works alone: ${name}`, { skip, timeout: 290_000 }, async t => {
  const { teams, tm, phase, kernel } = await connected(t, options);
  await tm("test");
  await mayWrite(kernel, tm);
  await tm("test");
  const s = await tm("state");
  assert.deepEqual([s.test.result.state, teams.sent.length], ["sent", 1], `${JSON.stringify(s.test)}\n${kernel().stderr().slice(-1500)}`);
  const { text } = await tm("check");
  assert.match(text, new RegExp(`^way to the own chat, ${way}: yes, `, "m"));
  assert.match(text, new RegExp(`send \\(own chat\\): sent;.*${way}: open`));
  // Not only to the chat that was open before.
  if (way !== "more") for (const kind of ["person", "group", "meeting"]) assert.match(text, new RegExp(`^opened, newest ${kind}: yes \\(${way} open\\)`, "m"));
});

test("read and unread: put back after sending, the user's own reading wins, and \u201cread\u201d ends where the summary ended", { skip, timeout: 280_000 }, async t => {
  const { teams, tm, ask, phase, kernel, looked, arrived } = await connected(t, {});
  const { chats } = await tm("chats"), [a, b] = ["Alice Zhang 1", "Alice Zhang 11"].map(n => chats.find(c => c.name === n));
  const asked = tm("listen", { id: a.id, mode: "draft" });
  await mayWrite(kernel, tm);
  await asked;
  await tm("listen", { id: b.id, mode: "draft" });
  await looked();
  const write = async (chat, how) => {
    teams.happens({ id: chat.id, html: "<p>Are you there?</p>", mine: false });
    const d = await until("a draft", async () => (await tm("drafts")).drafts.find(d => d.state === "ready" && d.name === chat.name), 90_000);
    teams.how(how);
    assert.equal((await tm("draft.send", { id: d.id, text: "Yes" })).result.state, "sent");
    return teams.marks;
  };
  const put = await write(a, { reads: true });
  assert.deepEqual([put.length, put[0]?.to, Object.keys(put[0] ?? {})[1]], [1, a.id, "consumptionHorizonBookmark"], `unread again ${kernel().stderr().slice(-1500)}`);
  assert.deepEqual(await write(b, { userReads: true }), [], "the user has read it: it stays so");
  assert.deepEqual((await tm("state")).unrestored, [], JSON.stringify([teams.marks, teams.sent]) + kernel().stderr().slice(-800));

  // A summary, a newer message, then "Mark as read".
  teams.happens({ id: b.id, html: "<p>First</p>", mine: false });
  await arrived();
  await ask("reply", { text: '{"points":[]}' });
  await tm("summarize", { id: b.id, span: "today" });
  const { id, blocks: [{ last: end }] } = (await until("a summary", async () => { const x = await tm("state"); return x.summaries.length && x; })).summaries[0], last = { [b.id]: end };
  await ask("reply", { text: "Hm" });
  teams.happens({ id: b.id, html: "<p>Second</p>", mine: false });
  await arrived();
  teams.how({});
  let s = await tm("mark", { summary: id, as: "read" });
  assert.deepEqual([s.marks, teams.marks.map(m => [m.to, m.consumptionhorizon?.split(";")[0]])], [{ marked: 1, failed: 0 }, [[b.id, String(last[b.id])]]]);
  const { heard } = await tm("state");
  await until("news of the newer one", async () => { const h = (await tm("state")).heard; return h.length > heard.length || h[0].at > last[b.id]; }, 60_000);
  s = await tm("mark", { id: b.id, as: "unread" });
  assert.deepEqual([s.marks.marked, teams.marks.length], [1, 2]);
  const { text } = await tm("check");
  assert.match(text, /^marks sent because the user asked: 2; unread put back: 1, not possible: 0$/m);
  assert.match(text, /^menu of a chat's line: entries, their ids: 3, chat-menu-pin chat-menu-mark-as-read chat-menu-mark-as-unread$/m);
});
});
