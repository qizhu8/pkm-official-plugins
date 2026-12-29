// Connecting, signing in, updating from older versions, what others may not do. On a real kernel, the real Real Browser and a fake Teams: support/kernel.mjs.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SECRETS } from "./support/fake-teams.mjs";
import { browserDir, connected, mayWrite, nothingFor, older, setup, skip, until } from "./support/kernel.mjs";

// Each has its own kernel, browser, fake and folder: they run side by side.
describe("connect", { concurrency: true }, () => {
test("connect, come back, and nobody else gets in, with the plugin as it ships", { skip, timeout: 240_000 }, async t => {
  const { teams, rb, tm, own, allow, phase, left, kernel, restart } = await setup(t, { signIn: "redirect", shipped: true });
  let s = await tm("state");
  assert.deepEqual([s.phase, s.browser, s.canCheck], ["off", "ok", false]);
  assert.equal((await tm("connect", { browser: own.id })).phase, "asked");
  assert.deepEqual(teams.log, [], "nothing is opened before the yes");
  const asked = await allow("deny");
  assert.match(asked.title, /^Teams \(pkm\.teams\) wants a browser of its own/);
  s = await phase("off");
  assert.equal(s.denied, true);

  await tm("connect", { browser: own.id });
  await allow();
  s = await phase("on");
  assert.equal(s.account, "Alice Zhang (You) · alice.zhang@example.com");
  assert.ok(s.listMs > 0 && s.memory > 1e8, JSON.stringify(s));

  // Teams opened a chat by itself: on a hidden page, left at once for the page Calls; and nobody was told that it was read.
  await left();
  const did = teams.log.filter(l => /\/(opened|quiet|clicked|room)/.test(l)).map(l => l.replace(/^POST teams\.cloud\.microsoft\//, ""));
  assert.deepEqual([did[0], [...new Set(did)].sort()], ["opened?visible=hidden", ["opened?visible=hidden", "quiet?20c3"]]);
  assert.equal(s.oldBrowser, false);

  // Agents and the user's older grants do not reach it; the user can.
  await assert.rejects(rb("grants.grant", { identityId: own.id, kinds: ["control"], minutes: 5 }), /only for the plugin pkm\.teams/);
  const program = (method, params) => kernel().call("capabilities.call", { capability: "pkm.realbrowser.app", method, params });
  await assert.rejects(program("state", {}), /for PKM's own plugins/);
  await assert.rejects(program("run", { script: "() => document.title" }), /for PKM's own plugins/);
  assert.equal((await rb("state")).identities.find(i => i.id === own.id).usedBy, "pkm.teams");

  // PKM restarts: it comes back by itself, without asking and without a sign-in by hand.
  await restart();
  s = await phase("on");
  assert.equal((await kernel().call("approvals.list", { state: "pending" })).approvals.length, 0);

  // Closed in "My browser": it comes back.
  const w = (await rb("state")).windows[0];
  await rb("close", { window: w.windowId });
  await until("another window", async () => (await rb("state")).windows.some(x => x.windowId !== w.windowId));
  await phase("on");

  s = await tm("disconnect");
  assert.deepEqual([s.phase, s.account], ["off", ""]);
  assert.deepEqual((await rb("state")).windows, []);
  assert.equal((await rb("state")).identities.find(i => i.id === own.id).usedBy, null);
});

test("the check: counts and field names, no name, text or address; it opens chats in the hidden page and writes nothing", { skip, timeout: 240_000 }, async t => {
  const { teams, tm } = await connected(t, { signIn: "redirect" });
  const { text } = await tm("check");
  if (process.env.PKM_SHOW_CHECK) console.log(text);
  for (const secret of SECRETS) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `"${secret}" is in the check:\n${text}`);
  for (const fact of [/without a window: list, /, /^chats without system ones and deleted ones: 64$/m, /^with a ready title \(chatTitle\.shortTitle\): 5\d$/m, /^whose last message has text: 59$/m, /^the list as PKM makes it: ok$/m, /^names from person: 1$/m, /^names from none: 1$/m, /^person: chats, without a name, unread: \d+, 0, \d+$/m,
    /^visible: false$/m, /^chat headers: 0$/m, /^a chat that Teams opened by itself: left$/m, /^read marks Teams wanted to send, stopped by PKM: 3$/m, /^now, \d+ minutes after the start: \d+ MB private/m, /Teams:conversation-manager:react-web-client:\?/, /conversations: 68 records, key id, 1 indexes/, /replychains-#: \d+ records/, /^displayName: in 4 of 4: text 4/m, /its keys are person id 8:orgid/, /^chatTitle\.shortTitle: in \d+ of/m,
    /^messageMap\.\*\.content: in \d+ of \d+: text \d+/m, /^lastMessage\.imdisplayname: in \d+ of \d+: text/m, /^chats: chat id 19:…@thread\.tacv2 \/ /m]) assert.ok(fact.test(text), `${fact} is not in the check:\n${text}`);
  // The check itself shows the own chat in the hidden page, and leaves it too. It writes nothing.
  const did = teams.log.filter(l => /\/(opened|quiet|clicked|room)/.test(l)).map(l => l.replace(/^POST teams\.cloud\.microsoft\//, ""));
  assert.deepEqual([did[0], did.at(-1), [...new Set(did)].sort()], ["opened?visible=hidden", "quiet?20c3", ["opened?visible=hidden", "quiet?20c3", "room"]], "opened, and left again each time; nothing is clicked in the user's name");
  for (const fact of [/^way to the own chat, address: yes, .*headers 1 \(this\), .*boxes 1, Send 1, box empty$/m, /^way to the own chat, more: no, chat-button/m, /^opened, newest channel: yes/m, /^opened, newest thread there: yes/m, /^menu of a chat's line: .*chat-menu-mark-as-unread/m, /^Real Browser: \d/m, /^permission: off, /m]) assert.ok(fact.test(text), `${fact} is not in the check:\n${text}`);
  assert.deepEqual(teams.sent, []);
  assert.deepEqual(teams.log.filter(l => /consumptionhorizon/.test(l)), []);
});

test("a sign-in opens a window once, which goes by itself; a refusal without a window is said", { skip, timeout: 240_000 }, async t => {
  const { teams, rb, tm, own, allow, phase } = await setup(t, { signIn: "ask" });
  await tm("connect", { browser: own.id });
  await allow();
  await phase("sign-in");
  const shown = await until("the window", async () => (await rb("state")).windows.find(w => !w.headless));
  // The user signs in there; Teams appears; the window goes and the hidden one is signed in.
  teams.signIn("redirect");
  await rb("view.navigate", { window: shown.windowId, action: "url", url: teams.url });
  await phase("on");
  const w = (await rb("state")).windows;
  assert.deepEqual(w.map(x => x.headless), [true]);

  // The user opens it as a window: the hidden one makes room, and comes back afterwards.
  const mine = await rb("launch", { identity: own.id });
  await phase("window");
  assert.deepEqual((await rb("state")).windows.map(x => x.windowId), [mine.windowId]);
  await rb("close", { window: mine.windowId });
  await phase("on");

  const { text } = await tm("check");
  assert.match(text, /^without a window: sign-in, /m);
  assert.match(text, /^as a window: list, /m);
  assert.match(text, /^without a window, after signing in: list, /m);

  // Teams lets nobody in without a window: no window again and again.
  teams.signIn("refuse");
  await rb("close", { window: (await rb("state")).windows[0].windowId });
  await phase("refused");
  assert.ok((await rb("state")).windows.every(x => x.headless));
});

test("the update from 0.5.0-beta.1: still connected, the same chats, nothing asked, nothing new switched on", { skip, timeout: 240_000 }, async t => {
  const { teams, tm, own, phase, kernel, plugin, looked } = await connected(t, { before: older(t, { browser: "pkm.realbrowser-0.9.1-beta.1.tgz", teams: "pkm.teams-0.5.0-beta.1.tgz" }) });
  const chat = (await tm("chats")).chats.find(c => c.name === "Alice Zhang 1");
  await tm("listen", { id: chat.id, on: true });
  await kernel().call("plugins.install", { path: browserDir, bundled: true });
  await kernel().call("plugins.install", { path: plugin, bundled: true });
  const s = await phase("on");
  assert.deepEqual(s.chosen, [{ id: chat.id, name: chat.name, kind: chat.kind, thread: false, mode: "tell", mention: false, all: false, scope: "all", fresh: s.chosen[0].fresh, unloaded: s.chosen[0].unloaded }]);
  assert.deepEqual([s.ownChat, s.write, s.drafts], [false, "off", []]);
  assert.equal((await kernel().call("approvals.list", { state: "pending" })).approvals.length, 0);
  await looked();
  teams.happens({ id: chat.id, html: "<p>hi</p>", mine: false });
  await until("news", async () => (await tm("state")).heard.length === 1, 60_000);
});

test("Chat under another id, as on the user's computer: 0.5.0-beta.2 finds no way, this version sends; and waits before it answers people", { skip, timeout: 280_000 }, async t => {
  const { teams, tm, own, allow, phase, kernel, plugin, looked } = await connected(t, { before: older(t, { browser: "pkm.realbrowser-0.9.1-beta.2.tgz", teams: "pkm.teams-0.5.0-beta.2.tgz" }) });
  const chat = (await tm("chats")).chats.find(c => c.name === "Alice Zhang 1");
  await tm("test");
  await mayWrite(kernel, tm);
  await tm("test");
  assert.deepEqual([(await tm("state")).test.result.why, (await tm("state")).test.result.part, teams.sent.length], ["changed", "the Chat button", 0], "the user's report, 2026-12-28");
  await tm("listen", { id: chat.id, mode: "auto", confirm: true, auto: { instruction: "Say that I got it.", waitSec: 10 } });
  await kernel().call("plugins.install", { path: browserDir, bundled: true });
  await kernel().call("plugins.install", { path: plugin, bundled: true });
  let s = await phase("on");
  assert.deepEqual([s.chosen[0].mode, s.chosen[0].paused], ["auto", true]);
  await tm("test");
  s = await tm("state");
  assert.deepEqual([s.test.result, teams.sent.length], [{ state: "sent" }, 1], JSON.stringify(s.test));
  assert.equal(teams.log.some(l => /\/(l|dl)\//.test(l)), false, "never the page that starts the user's own Teams");
  // Nothing goes out until the user starts it.
  teams.how({});
  await tm("auto", { from: "00:00", to: "00:00" });
  teams.happens({ id: chat.id, html: "<p>Did you get it?</p>", mine: false });
  await until("news", async () => (await tm("state")).heard.length === 1, 60_000);
  await nothingFor(45);
  s = await tm("state");
  assert.deepEqual([teams.sent.length, s.drafts, s.heard.length], [0, [], 1], "told, not answered");
  s = await tm("begin", { id: chat.id, yes: true });
  assert.equal(s.chosen[0].paused, undefined);
});

test("the update from 0.5.0-beta.3 as it ships: \u201cnever tell me\u201d is over, the endless permission has an end, the user sees both once, and no agent moves them", { skip, timeout: 280_000 }, async t => {
  const { tm, kernel, plugin, phase, restart } = await connected(t, { shipped: true, before: older(t, { browser: "pkm.realbrowser-0.9.2-beta.2.tgz", teams: "pkm.teams-0.5.0-beta.3.tgz" }) });
  const chat = (await tm("chats")).chats.find(c => c.name === "Alice Zhang 1");
  const asked = tm("listen", { id: chat.id, mode: "auto", confirm: true, auto: { instruction: "Say that I got it." } });
  await mayWrite(kernel, tm);
  await asked;
  assert.equal((await tm("auto", { tell: "off" })).tell, "off");
  await kernel().call("plugins.install", { path: browserDir, bundled: true });
  await kernel().call("plugins.install", { path: plugin, bundled: true });
  let s = await phase("on");
  const [c] = s.chosen, days = (c.until - Date.now()) / 86_400_000;
  assert.deepEqual([s.tell, s.notice, c.mode, days > 2.9 && days <= 3], ["now", { told: true, ends: true }, "auto", true]);
  const items = async () => (await kernel().call("capabilities.call", { capability: "pkm.attention", method: "list", params: {} })).items.filter(i => i.key === "pkm.teams/rules");
  assert.equal((await items()).length, 1);
  // An agent, as PKM's MCP server calls for it; and another plugin.
  const as = (method, params, actor = "mcp:external/x") => kernel().call("capabilities.call", { capability: "pkm.teams", method, params, actor });
  for (const [method, params] of [["auto", { tell: "off" }], ["auto", { stop: false }], ["extend", { id: chat.id, days: 7 }], ["listen", { id: chat.id, mode: "auto", confirm: true }], ["noted", {}], ["section", { id: "x", mode: "draft" }]]) await assert.rejects(as(method, params), method);
  await assert.rejects(tm("auto", { tell: "off" }), /always tells you/);
  await restart();
  s = await phase("on");
  assert.deepEqual([s.tell, s.notice, s.chosen[0].until], ["now", { told: true, ends: true }, c.until], "a restart is no new time");
  s = await tm("noted");
  assert.deepEqual([s.notice, (await items()).length], [{ told: false, ends: false }, 0]);
});
});
