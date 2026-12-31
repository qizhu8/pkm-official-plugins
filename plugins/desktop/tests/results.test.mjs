// `desktop_results`: what came of everything, to be read from elsewhere: each kind in the list, of one the text of its Copy result, starts that failed, and
// nothing of what is his. (Which computer may read it: Portal, plugins/portal-network/tests/one-tool.test.mjs in the core repository.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { copyOfTask, linkOf, readLink, results } from "../dist/index.js";
import { learn, key, text, DRAG } from "./support/learn.mjs";
import { act, manifest, setup, skip } from "./support/session.mjs";
import { show } from "./support/show.mjs";

const AGENT = { actor: "mcp:external/copilot:1" }, USER = { actor: "user:local", userAction: true };
const read = async (host, args = {}) => { const r = await host.callTool("pkm.desktop", "desktop_results", args, AGENT); return r.content ? JSON.parse(r.content[0].text) : r; };

test("a learning run, a task and a Showroom run: each in the list, and one of them as its Copy result", { skip, timeout: 90_000 }, async t => {
  const env = await learn(t, "Paint", [m => text([{ name: "Draw a line", area: "Draw", expect: "Draws.", steps: [{ press: key(m, "Pencil") }, DRAG], check: { ink: "line" } }])(), act("write", [{ type: "type", text: "my secret plan" }]), { name: "done", arguments: { status: "done", summary: "written" } }].map((a, i) => i ? m => /pressed or set in at least one of them|take ANOTHER way/.test(m.map(x => x.content).join("")) ? Promise.reject(new Error("it is in the list")) : typeof a === "function" ? a(m) : a : a));
  const [run] = (await read(env.host)).results;
  assert.deepEqual([run.id, run.kind, run.program, run.version], [`learn:${env.s.id}`, "learn", "Paint", manifest.version]);
  assert.match(run.result, /^done · 1 of 1 proven, 1 tried/);
  assert.equal((await read(env.host, { id: run.id })).text, (await env.call("tried.copy", { id: run.id })).text, "exactly what he copies");

  const { taskId } = await env.start("Write “my secret plan” for ann@mail.example", { apps: ["Notepad"] });
  await env.click("grant", "allow");
  await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state));
  const all = (await read(env.host, { since: run.at })).results;
  assert.deepEqual(all.map(r => [r.id, r.kind]), [[`task:${taskId}`, "task"]], "only what is new");
  const one = await read(env.host, { id: `task:${taskId}` });
  assert.match(one.text, /^PKM Desktop Control \S+: task Write “‹text›” for ‹mail›/);
  assert.doesNotMatch(one.text + JSON.stringify(all), /secret plan|ann@/);

  await env.call("hands.test", { tests: ["basic"] });
  for (let i = 0; i < 600 && (await env.call("hands.get")).running; i++) await new Promise(r => setTimeout(r, 50));
  const [room] = (await read(env.host)).results;
  assert.deepEqual([room.kind, room.result], ["showroom", "done · 1 of 1 right"]);
  assert.match((await read(env.host, { id: room.id })).text, /Showroom[\s\S]*✓ basic/);
  await assert.rejects(read(env.host, { id: "learn:../x" }), /no such/);
});

test("what he showed is there with its Copy result, without what he typed", { skip, timeout: 60_000 }, async t => {
  const e = await show(t);
  await e.begin({ lang: "en" });
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250); await e.h("click", { name: "Add barcode" }); await e.wait(700);
  const id = await e.stop(), [r] = (await read(e.host)).results, { text } = await read(e.host, { id: r.id });
  assert.deepEqual([r.id, r.kind], [`rec:${id}`, "shown"]);
  assert.equal(text, (await e.rec("copy", { id, lang: "en" })).text, "exactly what he copies");
  assert.doesNotMatch(text + JSON.stringify(r), /6901234|sample\.lbl/);
});

test("a start that fails leaves a line that says why, once; one that ended with PKM before anything was written, too", { skip, timeout: 60_000 }, async t => {
  const env = await setup(t, [], { wrap: l => { void l.kill(); throw new Error("the helper of C:\\Users\\ann\\pkm.exe did not start"); } }), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  await assert.rejects(call("learn.start", { app: "Calculator", limit: 5 }), /did not start/);
  const { results: [s, ...more] } = await read(env.host);
  assert.deepEqual([s.kind, s.program, more.length], ["start", "Calculator", 0]);
  assert.match(s.result, /did not start \(learn\) · .*‹path›/);
  assert.match((await read(env.host, { id: s.id })).text, /did not start \(learn\): Calculator\n.*‹path›/);
  const left = { id: "x1", what: "learn", program: "Paint", at: Date.now() + 5, version: "0.7.0" };
  const list = results({ attempts: [], sessions: [], tasks: [], runs: [], recorded: [], starts: [left] });
  assert.equal(list[0].result, "did not start (learn) · PKM ended before anything was written");
});

test("nothing of his is in a task's text: what was typed (also inside the model's answer), accounts, paths, files, and what was read is only counted", async () => {
  const r = { id: "t1", kind: "task", goal: "Put “Dear Ann” into the letter", apps: ["winword.exe"], state: "failed", reason: "“Dear Ann, 12 Main Street” is not in C:\\Users\\ann\\letter.docx", createdAt: 1000, step: 1, usage: {}, found: [{ step: 1, text: "account 4711" }],
    job: { items: [{ values: { Street: "12 Main Street" } }] }, steps: [{ n: 1, at: 1500, intent: "Type 12 Main Street", actions: ["type 14 characters"], status: "failed", error: "Signed in as ann@mail.example" }] };
  const log = [{ t: 1, what: "model", said: JSON.stringify({ steps: [{ text: "Greetings \"from\" Oslo" }] }) }, { t: 2, what: "tried", steps: [{ text: "Greetings \"from\" Oslo" }], saw: "Greetings \"from\" Oslo stands there" }];
  const text = await copyOfTask({ manifest, dataDir: "." }, r, log);
  assert.doesNotMatch(text, /Ann\b|Main Street|Oslo|4711|letter\.docx|ann@/i);
  assert.match(text, /"read":1/);
  assert.match(text, /- 1 \[failed\] Type ‹text›: type 14 characters \| Signed in as ‹name›/);
});

test("a link names the computer and nothing of him; here it opens, from elsewhere it is read on its own computer, and never passed on to a third", { skip, timeout: 60_000 }, async t => {
  const seen = [], cards = { me: { identity: { alias: "PC" } }, far: { identity: { alias: "A6000" } } };
  const env = await learn(t, "Paint", [m => text([{ name: "Draw a line", area: "Draw", expect: "Draws.", steps: [{ press: key(m, "Pencil") }, DRAG], check: { ink: "line" } }])()], { more: { stubs: { "pkm.portal": {
    "nodes.list": () => ({ self: { hostId: "me" }, nodes: [] }), "nodes.card": ({ node }) => { if (!cards[node]) throw new Error("NOT_A_MEMBER"); return cards[node]; },
    "plugin.call": a => { seen.push(a); return { node: "A6000", result: { id: a.arguments.id, text: "from there" } }; } } } } });
  const { url } = await env.call("link.of", { id: `learn:${env.s.id}` }), open = async u => (await env.host.links.resolve(u));
  assert.equal(url, `pkm://desktop/me/learn/${env.s.id}`);
  assert.deepEqual((await open(url)).target.params, { open: `learn:${env.s.id}` });
  assert.equal((await read(env.host, { id: url })).text, (await env.call("tried.copy", { id: `learn:${env.s.id}` })).text, "a pasted link is enough");
  // A program and a function: not even the name of the program.
  const { trees: [root] } = await env.call("known.list"), fn = root.children[0].children[0], { url: page } = await env.call("link.of", { id: fn.id }), { url: whole } = await env.call("link.of", { id: root.id });
  assert.match(page + whole, /^pkm:\/\/desktop\/me\/manual\/[0-9a-f]{16}pkm:\/\/desktop\/me\/manual\/[0-9a-f]{16}$/);
  assert.deepEqual([(await open(page)).target.params, (await open(whole)).target.params], [{ open: fn.id }, { open: root.id }]);
  assert.match((await read(env.host, { id: page })).text, /^User manual Paint.*Draw a line[\s\S]*Draw a line/);
  assert.match((await read(env.host, { id: whole })).text, /^User manual Paint[^:]*\n[\s\S]*Press \*\*Pencil/);

  const far = linkOf("far", `learn:${env.s.id}`);
  assert.deepEqual((await open(far)).target.params, { far, name: "A6000" });
  assert.deepEqual([(await env.call("link.read", { url: far })).text, seen[0].node, seen[0].tool, seen[0].arguments], ["from there", "far", "desktop_results", { id: far }]);
  await assert.rejects(read(env.host, { id: far, portalPeer: { may: "read" } }), /ask that one/);
  await assert.rejects(read(env.host, { portalPeer: { may: "none" } }), /read nothing here/);
  assert.equal(seen.length, 1);
  await assert.rejects(read(env.host, { id: linkOf("gone", "learn:abcdefgh") }), /not in your PKM network/);
  assert.equal((await open("pkm://desktop/me/learn/abcdefgh")).exists, false);
  for (const bad of ["pkm://desktop/me", "pkm://desktop/me/learn/../x", "pkm://desktop/me/manual/paint", "https://x", "pkm://notes/a/b"]) assert.equal(readLink(bad), null, bad);
});
