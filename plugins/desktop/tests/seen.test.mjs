// "What it saw": what is kept of the pictures a model got, who may look at them, and how they go away.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setup, skip } from "./support/session.mjs";

const look = (seen, what = "window") => () => ({ name: "look", arguments: { what, why: "two programs", ...(seen ? { seen } : {}) } }), finish = () => ({ name: "done", arguments: { status: "done", summary: "1. It is 40 mm wide." } });
const step = (intent, seen) => () => ({ name: "act", arguments: { intent, seen, look: "window", actions: [{ type: "wait", ms: 1 }] } });
const GOAL = "Look at the part. 1. Its width. 2. The number of its parts.";
const agent = session => ({ caller: null, actor: "mcp:external/copilot:1", client: { session } });
/** A task of the agent `a1`; `shared`: he ticks on the card that it may see the pictures. */
async function run(t, { shared = false, script, env = null, ...options } = {}) {
  env ??= await setup(t, script ?? [look(), step("Press Measure", "1: 40 mm wide"), look("2: 12 parts"), finish], options);
  const { taskId } = await env.definition.tools.desktop_task({ goal: GOAL }, null, agent("a1"));
  if (shared) await env.click("grant", "option:shows");
  await env.click("grant", "allow");
  await env.until(taskId, x => x.state === "done");
  const page = (method, args = {}) => env.host.call("pkm.desktop", `seen.${method}`, { taskId, ...args });
  return { env, taskId, page, seen: (args = {}, who = agent("a1")) => env.definition.tools.desktop_task_seen({ taskId, ...args }, null, who), folder: path.join(env.host.dataDir("pkm.desktop"), "seen") };
}

test("each picture with the step before it and what was read there; the same picture is stored once; only the user may read it", { skip }, async t => {
  const { page, env, taskId, folder } = await run(t), { looks, checks, summary } = await page("list");
  assert.deepEqual(checks.map(c => c.text), ["Its width.", "The number of its parts."]);
  assert.equal(summary, "1. It is 40 mm wide.");
  const read = looks.filter(l => l.read);
  assert.deepEqual(read.map(l => [l.read, l.check]), [["40 mm wide", 1], ["12 parts", 2]]);
  assert.equal(looks.at(-1).step, "Press Measure");
  const pictures = looks.filter(l => l.picture), files = fs.readdirSync(path.join(folder, taskId)).filter(f => f.endsWith(".jpg"));
  assert.ok(pictures.length >= 3 && files.length === pictures.filter(l => !l.same).length && files.length < pictures.length, JSON.stringify([files, pictures.map(l => [l.n, l.same])]));
  assert.ok((await page("picture", { n: pictures.find(l => l.same).n })).data.length > 100);
  assert.ok(looks.every(l => l.text === undefined));
  // Made private at once: no other user of this computer, and nothing outside the plugin's folder.
  if (process.platform !== "win32") assert.deepEqual([fs.statSync(path.join(folder, taskId)).mode & 0o777, fs.statSync(path.join(folder, taskId, files[0])).mode & 0o777, fs.statSync(path.join(folder, taskId, "run.json")).mode & 0o777], [0o700, 0o600, 0o600]);
  const own = env.definition.capabilities["pkm.desktop"];
  for (const who of [agent("a1"), { caller: "pkm.chat", actor: "agent:chat" }, { caller: "pkm.portal-network", actor: "plugin:pkm.portal-network", client: { peer: "h1" } }, { caller: "some.plugin", actor: "plugin:some.plugin", origin: "user:local" }, { caller: null, actor: "program:x" }]) for (const method of ["seen.runs", "seen.list", "seen.picture", "seen.page", "seen.copy", "seen.delete", "seen.undo", "seen.keep", "seen.share", "manuals.list", "manuals.page", "hands.run", "hands.picture", "manuals.forget", "hands.forget"])
    await assert.rejects(async () => own[method]({ taskId, n: 1 }, null, who), /only the user looks at this/, `${method} ${JSON.stringify(who)}`);
});

test("the agent that asked sees them only when the user ticked it on the card; no other agent, and never the whole screen", { skip }, async t => {
  const no = await run(t);
  // The call itself is the question, once; the answer is given at the pictures.
  assert.equal((await no.seen()).asked, true);
  assert.equal((await no.env.definition.tools.desktop_task_status({ taskId: no.taskId, seen: true }, null, agent("a1"))).asked, true);
  const listed = async () => (await no.page("runs")).runs[0];
  assert.ok((await listed()).asks && (await listed()).askerName && !(await listed()).asker);
  await no.page("share", { on: true });
  assert.ok((await no.seen()).looks.length && !(await listed()).asks);
  await no.page("share", { on: false });
  await assert.rejects(no.seen(), /does not want you to see/);
  const { seen } = await run(t, { shared: true, script: [look(), step("Press Measure", "1: 40 mm wide"), look("", "screen"), look("", "screen"), finish] });
  const list = await seen();
  assert.equal(list.result.summary, "1. It is 40 mm wide.");
  assert.ok(!JSON.stringify(list).includes("base64") && list.looks.some(l => l.read === "40 mm wide" && l.check === 1));
  const { content } = await seen({ n: list.looks.find(l => l.picture === "yes").n });
  assert.deepEqual([content[1].type, content[1].mimeType, [...Buffer.from(content[1].data, "base64").subarray(0, 2)]], ["image", "image/jpeg", [0xff, 0xd8]]);
  const whole = list.looks.find(l => /whole screen/.test(l.picture));
  assert.ok(whole, JSON.stringify(list.looks));
  await assert.rejects(seen({ n: whole.n }), /only the user can look at it/);
  for (const who of [agent("a2"), { caller: null, actor: "mcp:external/copilot:1" }, { caller: "pkm.portal-network", actor: "plugin:pkm.portal-network", client: { peer: "a1" } }]) await assert.rejects(seen({}, who), /no pictures of a task .* that you started/);
});

test("deleted pictures and tasks are back with one click for ten seconds; what is copied is one picture", { skip }, async t => {
  const { env, taskId, page, folder } = await run(t), first = (await page("list")).looks.find(l => l.picture && !l.same);
  const copied = await page("copy", { n: [first.n, first.n] });
  assert.deepEqual([copied.copied, copied.width, copied.height], [2, first.picture.width, first.picture.height * 2 + 4]);
  const gone = await page("delete", { n: [first.n] });
  const after = (await page("list")).looks;
  assert.ok(after.filter(l => l.picture).every(l => l.n !== first.n && l.same !== first.n) && after.some(l => l.n === first.n), "the text of the step stays");
  await page("undo", { undo: gone.undo });
  assert.ok((await page("list")).looks.find(l => l.n === first.n).picture);
  // All that was kept of it: the task itself stays in the list.
  const all = await page("delete", { what: "pictures", tasks: [taskId] }), tasks = async () => (await env.host.call("pkm.desktop", "tasks.list")).tasks.map(x => x.id);
  assert.deepEqual([(await page("runs")).runs, await tasks()], [[], [taskId]]);
  await page("undo", { undo: all.undo });
  const whole = await page("delete", { what: "run", tasks: [taskId] });
  assert.deepEqual([(await page("runs")).runs, await tasks()], [[], []]);
  await page("undo", { undo: whole.undo });
  assert.deepEqual([(await page("runs")).runs.map(r => r.task), await tasks()], [[taskId], [taskId]]);
  await assert.rejects(page("undo", { undo: whole.undo }), /too late/);
  assert.deepEqual(fs.readdirSync(path.join(folder, ".bin")), []);
});

test("not older and not more than the settings say, the oldest first; what he keeps and what works now stays", { skip }, async t => {
  const env = await setup(t, [finish, look(), () => new Promise(r => setTimeout(() => r(finish()), 1500))], { seenDays: 2, seenMegabytes: 10 }), folder = path.join(env.host.dataDir("pkm.desktop"), "seen"), day = 86_400_000;
  const put = (task, days, bytes, more = {}) => { fs.mkdirSync(path.join(folder, task), { recursive: true }); fs.writeFileSync(path.join(folder, task, "run.json"), JSON.stringify({ task, title: task, goal: task, at: Date.now() - days * day, ...more })); fs.writeFileSync(path.join(folder, task, "0001.jpg"), Buffer.alloc(bytes)); };
  put("old-kept-", 30, 4e6, { keep: true }); put("too-old-1", 3, 10); put("second---", 1.5, 4e6); put("newest---", 1, 4e6);
  await run(t, { env });
  const names = async want => { for (let i = 0; i < 60; i++) { const now = fs.readdirSync(folder).filter(n => /^(old|too|second|newest)/.test(n)).sort(); if (JSON.stringify(now) === JSON.stringify(want)) return; await new Promise(r => setTimeout(r, 50)); } assert.deepEqual(fs.readdirSync(folder), want); };
  await names(["newest---", "old-kept-"]);
  const { taskId } = await env.definition.tools.desktop_task({ goal: GOAL }, null, agent("a1"));
  await env.click("grant", "allow");
  for (let i = 0; i < 100 && !(await env.host.call("pkm.desktop", "seen.runs", {})).runs.some(r => r.task === taskId); i++) await new Promise(r => setTimeout(r, 30));
  await assert.rejects(env.host.call("pkm.desktop", "seen.delete", { what: "run", tasks: [taskId] }), /the task still works/);
  await env.until(taskId, x => x.state === "done");
});
