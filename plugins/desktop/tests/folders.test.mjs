// What a task opened to look into is closed again when it is over: done, failed or stopped. The user's own folder windows stay, and so does the one he asked to see.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";

const opens = () => act("Open File Explorer", [{ type: "open", app: "explorer" }]);
const folders = async env => (await env.helper().request("sim.state")).windows.filter(w => w.app.toLowerCase() === "explorer.exe").length;
async function run(t, goal, script, { during, state }) {
  const env = await setup(t, script);
  const { taskId } = await env.start(goal);
  await env.click("grant", "allow");
  const before = await folders(env);
  assert.equal(before, 1, "one of his own");
  if (during) await during(env, taskId);
  await env.until(taskId, x => x.state === state);
  for (const end = Date.now() + 2000; Date.now() < end && !(await env.helper().request("sim.state")).log.some(l => /^close /.test(l));) await new Promise(r => setTimeout(r, 40));
  const { log } = await env.helper().request("sim.state");
  return { env, log, started: log.filter(l => /^start .*explorer/i.test(l)).length, left: await folders(env) };
}
const done = status => () => ({ name: "done", arguments: { status, summary: status === "done" ? "The file is in the other folder." : "The file is not there." } });

describe("folders a task opened", { concurrency: 4 }, () => {
  for (const status of ["done", "failed"]) test(`${status}: they are closed, his own stays`, { skip }, async t => {
    const r = await run(t, "Find the invoice of March and tell me what is in it", [opens, done(status), done(status), done(status), done(status)], { state: status });
    assert.deepEqual([r.started, r.left], [1, 1], r.log.join("\n"));
  });
  test("stopped by the user: they are closed too", { skip }, async t => {
    const r = await run(t, "Look for the invoice of March", [opens, () => ({ name: "ask_user", arguments: { question: "Which March?" } })], { state: "stopped",
      during: async (env, id) => { await env.until(id, x => x.state === "paused" && x.steps.length > 0); await env.host.call("pkm.desktop", "tasks.stop", { taskId: id }); } });
    assert.deepEqual([r.started, r.left], [1, 1], r.log.join("\n"));
  });
  test("he asked to see it: it stays", { skip }, async t => {
    const r = await run(t, "Open File Explorer", [opens, done("done"), done("done")], { state: "done" });
    assert.deepEqual([r.started, r.left], [1, 2], r.log.join("\n"));
  });
});
