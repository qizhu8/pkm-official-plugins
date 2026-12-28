// On a real PKM kernel with the real Real Browser plugin and a real (hidden) Chromium: connect, sign-in, the check, what
// others may not do. Teams is a fake (support/fake-teams.mjs). Its "window" has no screen
// here: PKM thinks there is one, and a small script starts that browser without.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { fakeTeams, SECRETS } from "./support/fake-teams.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), browserDir = path.join(here, "../realbrowser");
const base = path.join(here, "tests/.scratch");
const { cachedEngine } = await import("../../realbrowser/tests/support/engine.mjs");
const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs");
const { startProxy } = await import("../../realbrowser/tests/support/proxy.mjs");
const engine = needsPkm || process.platform !== "linux" ? { executable: null, reason: needsPkm || "Linux harness" } : await cachedEngine();
const skip = !engine.executable && engine.reason;
const until = async (what, check, ms = 30_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 250)); } };

async function setup(t, options) {
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "k-"))), teams = await fakeTeams(scratch, options);
  const proxy = await startProxy({ hosts: teams.hosts });
  const exe = path.join(scratch, "chrome");
  fs.writeFileSync(exe, `#!/bin/sh\ncase " $* " in *" --headless"*) exec "${engine.executable}" --ignore-certificate-errors "$@";; *) exec "${engine.executable}" --ignore-certificate-errors --headless=new "$@";; esac\n`);
  fs.chmodSync(exe, 0o755);
  const before = process.env.DISPLAY;
  process.env.DISPLAY = ":99";
  t.after(() => { if (before === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = before; });
  const root = path.join(scratch, "root");
  let k = await startKernel(root);
  t.after(async () => { await k.stop().catch(() => undefined); await proxy.close(); await teams.close(); removeScratch(scratch); });
  await k.call("plugins.install", { path: path.join(pkmRepo, "plugins/settings"), bundled: true });
  await k.call("plugins.install", { path: browserDir, bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  const call = capability => (method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 120_000 });
  const rb = call("pkm.realbrowser"), tm = call("pkm.teams");
  // The test's browser reaches the fake hosts through a proxy, which a browser of the user's may have.
  const own = await rb("identities.create", { name: "Teams", engine: "system", systemBrowser: exe });
  await rb("proxy.set", { id: own.id, url: `http://127.0.0.1:${proxy.httpPort}` });
  const allow = async (decision = "approve") => {
    const a = await until("the question", async () => (await k.call("approvals.list", { state: "pending" })).approvals.find(x => x.action === "realbrowser.app"));
    await k.call("approvals.decide", { id: a.id, decision });
    return a;
  };
  const phase = async (want, ms) => {
    let s;
    try { return await until(want, async () => { s = await tm("state"); return s.phase === want && s; }, ms); }
    catch (error) { throw new Error(`${error.message}: ${JSON.stringify(s)}\n${teams.log.slice(-8).join("\n")}\n${(await k.call("logs.list", {}).catch(() => ({ entries: [] }))).entries?.slice(-10).map(l => l.message).join("\n")}\n${k.stderr().slice(-1500)}`); }
  };
  return { teams, rb, tm, own, allow, phase, scratch, kernel: () => k, restart: async () => { await k.stop(); k = await startKernel(root); } };
}

test("connect, check, and nobody else gets in", { skip, timeout: 240_000 }, async t => {
  const { teams, rb, tm, own, allow, phase, kernel, restart } = await setup(t, { signIn: "redirect" });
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

  const { text } = await tm("check");
  if (process.env.PKM_SHOW_CHECK) console.log(text);
  for (const secret of SECRETS) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `"${secret}" is in the check:\n${text}`);
  for (const fact of [/without a window: list, /, /^chats without system ones and deleted ones: 64$/m, /^with a ready title \(chatTitle\.shortTitle\): 5\d$/m, /^whose last message has text: 59$/m, /^the list as PKM makes it: ok$/m, /^names from person: 1$/m, /^names from none: 1$/m, /^person: chats, without a name, unread: \d+, 0, \d+$/m,
    /^visible: false$/m, /^chat headers: 0$/m, /^a chat that Teams opened by itself: left$/m, /^read marks Teams wanted to send, stopped by PKM: 3$/m, /^now, 0 minutes after the start: \d+ MB private/m, /Teams:conversation-manager:react-web-client:\?/, /conversations: 68 records, key id, 1 indexes/, /replychains-#: 12 records/, /^displayName: in 4 of 4: text 4/m, /its keys are person id 8:orgid/, /^chatTitle\.shortTitle: in \d+ of/m,
    /^messageMap\.\*\.content: in 12 of 12: text 12/m, /^lastMessage\.imdisplayname: in \d+ of \d+: text/m, /^chats: chat id 19:…@thread\.tacv2 \/ /m]) assert.ok(fact.test(text), `${fact} is not in the check:\n${text}`);
  // Teams opened a chat by itself: on a hidden page, left at once for the page Calls; and nobody was told that it was read.
  // The check itself shows the own chat in the hidden page, and leaves it too. It writes nothing.
  assert.deepEqual(teams.log.filter(l => /\/(opened|quiet|clicked|room)/.test(l)), ["POST teams.cloud.microsoft/opened?visible=hidden", "POST teams.cloud.microsoft/quiet?20c3", "POST teams.cloud.microsoft/room", "POST teams.cloud.microsoft/quiet?20c3"]);
  for (const fact of [/^writing: the own chat opened: yes$/m, /^writing: boxes, Send buttons, message panes: 1, 1, 1$/m, /^writing: chat headers, with this chat's id: 1, yes$/m, /^writing: the box: empty$/m, /^permission: off, /m]) assert.ok(fact.test(text), `${fact} is not in the check:\n${text}`);
  assert.deepEqual(teams.sent, []);
  assert.deepEqual(teams.log.filter(l => /consumptionhorizon/.test(l)), []);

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

test("choose chats, and be told what is new in them", { skip, timeout: 240_000 }, async t => {
  const { teams, tm, own, allow, phase, kernel, restart, scratch } = await setup(t, {});
  await tm("connect", { browser: own.id });
  await allow();
  await phase("on");
  const { chats } = await tm("chats"), by = name => chats.find(c => c.name === name);
  assert.equal(chats.length, 63, "all but the system's and the deleted one");
  assert.deepEqual(chats.map(c => c.at), chats.map(c => c.at).toSorted((a, b) => b - a), "recent first");
  assert.deepEqual([by("Orion › General").kind, by("Orion › Launch").kind, by("Kim Falcon").kind, by("Alice Zhang 5").kind, by("Contoso merger 7").kind], ["channel", "channel", "person", "meeting", "channel"]);
  assert.deepEqual([by("Orion › General").at, chats.filter(c => !c.name).map(c => c.id)], [0, ["19:nameless@thread.v2"]]);
  let s = await tm("state");
  assert.deepEqual([s.chosen, s.heard], [[], []], "all off");
  const group = by("Alice Zhang 3") ?? chats.find(c => c.id.startsWith("19:a1b2c33@")), person = by("Alice Zhang 1"), other = by("Alice Zhang 2");
  await tm("listen", { id: group.id, mode: "tell" });
  s = await tm("listen", { id: person.id, mode: "tell" });
  assert.deepEqual(s.chosen.map(c => c.name).sort(), [group.name, person.name].sort());
  await assert.rejects(tm("listen", { id: "19:invented@thread.v2", mode: "tell" }), /does not have this chat/);
  await new Promise(r => setTimeout(r, 4000));
  // In a chosen one; in one that is off; one's own; one that was read elsewhere at once.
  teams.happens({ id: group.id, from: "Wei Zhang" });
  teams.happens({ id: other.id, from: "Wei Zhang" });
  teams.happens({ id: person.id, from: "Alice Zhang", mine: true });
  s = await until("the news", async () => { const x = await tm("state"); return x.heard.length && x; }, 60_000);
  assert.deepEqual(s.heard.map(({ at, ...h }) => h), [{ name: group.name, kind: group.kind, from: "Wei Zhang" }]);
  teams.happens({ id: person.id, from: "Alice Zhang", read: true });
  const items = async () => (await kernel().call("capabilities.call", { capability: "pkm.attention", method: "list", params: {} })).items.filter(i => i.key.startsWith("pkm.teams/"));
  assert.deepEqual((await items()).map(i => [i.key, i.count]), [["pkm.teams/new", 1]]);
  assert.doesNotMatch(JSON.stringify(await items()), /Zhang|merger/, "others see a number, no names");
  // Kept: the chosen ones and who wrote when. No text, and nothing of the chats that are off, anywhere in PKM.
  const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? e.name === "profile" || e.name === "profile-edge" ? [] : files(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []);
  const kept = files(path.join(scratch, "root")).filter(f => !/identities\//.test(f)).map(f => fs.readFileSync(f, "latin1")).join("\n");
  assert.ok(kept.includes(group.name));
  for (const name of [other.name, "Kim Falcon", "Orion", "salary"]) assert.ok(!kept.includes(name), `“${name}” is stored`);
  // Agents and other callers: nothing.
  await assert.rejects(kernel().call("capabilities.call", { capability: "pkm.teams", method: "chats", params: {}, actor: "mcp:external/x" }).then(r => { throw new Error(`answered ${Object.keys(r)}`); }), e => !/answered/.test(e.message));

  await restart();
  s = await phase("on");
  assert.deepEqual([s.chosen.length, s.heard.length], [2, 1], "after a restart too, and told once");
  // Teams changes how it stores things: said, not guessed.
  teams.happens({ id: group.id, from: "Wei", break: true });
  await until("a refusal to guess", () => tm("chats").then(() => false, e => /stores its chats differently/.test(e.message)));
  s = await tm("forget");
  assert.deepEqual(s.heard, []);
  s = await tm("disconnect");
  assert.deepEqual([s.chosen, s.heard], [[], []]);
});

test("writing: a second yes, exactly one message, and nothing that is not certain is sent again", { skip, timeout: 280_000 }, async t => {
  const { teams, rb, tm, own, allow, phase, kernel } = await setup(t, {});
  await tm("connect", { browser: own.id });
  await allow();
  await phase("on");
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
  assert.match(teams.log.filter(l => /\/(room|quiet)/.test(l)).at(-1), /quiet/);

  assert.deepEqual([(await test({ slow: 4000, late: 3000 })).state, teams.sent.length], ["sent", 1]);
  let r = await test({ draft: "my own half sentence" });
  assert.deepEqual([r.state, r.why, teams.sent.length], ["not-sent", "draft", 0], "what the user has in the box stays");
  r = await test({ alter: true });
  assert.deepEqual([r.state, r.why, r.part, teams.sent.length], ["not-sent", "stopped", "another text", 0]);
  r = await test({ attach: true });
  assert.deepEqual([r.state, r.part, teams.sent.length], ["not-sent", "something is attached", 0]);
  assert.deepEqual([(await test({ twice: true })).state, teams.sent.length], ["sent", 1]);
  r = await test({ status: 403 });
  assert.deepEqual([r.state, r.why, teams.sent.length], ["not-sent", "failed", 1]);
  r = await test({ changed: true });
  assert.deepEqual([r.state, r.why, r.part, teams.sent.length], ["not-sent", "changed", "the chat's id", 0]);
  r = await test({ hang: true });
  assert.deepEqual([r.state, teams.sent.length], ["unknown", 1]);
  await new Promise(x => setTimeout(x, 5000));
  assert.equal(teams.sent.length, 1, "never again by itself");
  const { text } = await tm("check");
  assert.match(text, /^own chat: unknown; list \d+\.\d s, open .*let out 1, stopped 0, answer none, found in the data 0/m);
  for (const secret of [...SECRETS, "half sentence", "test 1"]) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `"${secret}" is in the check`);

  // Given back: nothing leaves, reading goes on.
  await kernel().call("plugins.disable", { id: "pkm.teams" }).catch(() => undefined);
  assert.equal((await rb("state")).identities.find(i => i.id === own.id).usedBy, "pkm.teams");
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
