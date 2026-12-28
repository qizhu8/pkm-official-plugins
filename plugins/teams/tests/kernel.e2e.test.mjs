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
  assert.deepEqual([s.phase, s.browser, s.own.map(b => b.name), s.canCheck], ["off", "ok", ["Teams"], false]);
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
  for (const fact of [/without a window: list, /, /memory now: \d+ MB/, /^chats without system ones and deleted ones: 60$/m, /^with a ready title \(chatTitle\.shortTitle\): 5\d$/m, /^whose last message has text: 59$/m,
    /^lines that carry a chat id: 20$/m, /^visible: true$/m, /Teams:conversation-manager:react-web-client:\?/, /conversations: 64 records, key id, 1 indexes/, /^chatTitle\.shortTitle: in \d+ of/m,
    /^messageMap\.\*\.content: in 12 of 12: text 12/m, /^lastMessage\.imdisplayname: in \d+ of \d+: text/m, /^chats: chat id 19:…@thread\.tacv2 \/ /m, /^chat-list-item ×20$/m]) assert.ok(fact.test(text), `${fact} is not in the check:\n${text}`);
  assert.equal(teams.log.some(l => l.includes("/opened")), false, "no chat was opened");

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
