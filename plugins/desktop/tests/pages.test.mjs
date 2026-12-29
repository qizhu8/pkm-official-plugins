// A task a model works on, in a page of Real Browser and on the screen, in one list of steps (src/runner.ts, src/pages.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";
import { fakeRealBrowser, SITE } from "./support/realbrowser.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms));
const state = env => env.helper().request("sim.state");
const web = (intent, steps, more = {}) => () => ({ name: "web", arguments: { intent, ...(steps ? { steps } : {}), ...more } });
const done = () => ({ name: "done", arguments: { status: "done", summary: "Finished." } });
const card = async (env, kind) => { for (let i = 0; i < 400; i++, await wait(10)) { const c = (await state(env)).overlay.card; if (c?.kind === kind) return c; } throw new Error(`no card ${kind}`); };
const seen = env => env.model.state.sent.map(p => p.messages.map(m => typeof m.content === "string" ? m.content : m.content.map(c => c.text ?? "[picture]").join("")).join("\n"));

async function begin(t, script, goal, args = {}) {
  const browser = await fakeRealBrowser(t), env = await setup(t, script, { plugins: [browser.plugin], timing: { tabMs: 40, noticeMs: 0 } });
  const { taskId } = await env.start(goal, args);
  const c = await card(env, "grant");
  await env.click("grant", "allow");
  return { ...env, browser, taskId, grant: c, over: () => env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 20_000) };
}

test("one task in a page and on the screen: no pictures and no mouse in the page, one list of steps, the submit with its values", { skip }, async t => {
  const env = await begin(t, [
    web("Open the upload dialog of the German group", [{ do: "click", name: "Actions", in: "510729" }, { do: "click", name: "Upload Task" }, { do: "click", name: "Normal", role: "menuitem" }, { do: "expect", text: "(510729)" }]),
    web("Fill it in", [{ do: "upload", name: "Task file", file: "C:\\Data\\East_German.tsv" }, { do: "expect", text: "Records loaded" }, { do: "fill", name: "How many readers", with: "3" }], { next: "Submit" }),
    web("Submit the upload", [{ do: "submit", name: "Submit", then: "background", shows: [{ label: "Group", after: "Task group:" }, { label: "Readers", name: "How many readers" }] }]),
    () => ({ name: "look", arguments: { what: "window" } }),
    m => act("Write it down", [{ type: "click", element: elementId(m, "Message body") }, { type: "type", text: "uploaded" }]),
    web("Look at the page again", undefined, { read: true }),
    done,
  ], `On https://${SITE}/groups upload C:\\Data\\East_German.tsv for 510729 with 3 readers, then write “uploaded” into the mail`);
  assert.match(env.grant.rows.map(r => r.text).join("\n"), /in Real Browser “Office”, in a page of its own, on tasks\.example\.\nFiles it may upload: only from C:\\Data/, "found by the address in the goal");
  const c = await card(env, "approve");
  assert.deepEqual(c.rows.filter(r => r.style === "pair").map(r => [r.text, r.value]), [["Group", "Address List DE - Default (510729)"], ["Readers", "3"]]);
  assert.equal((await state(env)).looks, 0, "nothing on the screen was looked at until now");
  await env.click(c.card, "proceed");
  const end = await env.over();
  assert.equal(end.state, "done", end.reason);
  assert.deepEqual(await env.browser.sent(), [{ id: "510729", file: "East_German.tsv", task: "East_German", readers: "3" }]);
  const steps = end.steps.map(s => [s.intent, s.way ?? "screen"]);
  assert.deepEqual(steps[0], ["Open the upload dialog of the German group", "browser"]);
  assert.deepEqual(steps.at(-1), ["Write it down", "screen"]);
  const all = seen(env);
  assert.match(all[0], /Active window: Real Browser “Office” — “Task groups”[\s\S]*r\d+ button "Actions" in row "510729 Address List DE - Default de-de Actions"/);
  assert.match(all[1], /Changes:\n[+~-]/, "later only what changed");
  assert.match(all.at(-1), /Text of the page:\n[\s\S]*the task will be processed in the background/);
  const pictures = env.model.state.sent.map(p => Array.isArray(p.messages.at(-1).content));
  assert.deepEqual(pictures.slice(0, 4), [false, false, false, false]);
});

test("Esc twice stops as soon as the task is on the screen again, and not before", { skip }, async t => {
  const env = await begin(t, [web("Read", undefined, { read: true }), async () => { await env.helper().request("sim.physical", { kind: "esc" }); return { name: "look", arguments: { what: "window" } }; },
    async () => { await env.helper().request("sim.physical", { kind: "esc" }); return done(); }], "Look at the groups", { web: { url: `https://${SITE}/groups` } });
  assert.match(env.grant.rows.map(r => r.text).join("\n"), /Esc twice stops\.\nWhile it works in Real Browser[^\n]*only Stop ends it, not Esc/);
  const end = await env.over();
  assert.equal(end.state, "stopped");
  assert.match(end.reason, /esc-esc/);
  assert.equal(env.model.state.sent.length, 3, "the first one did nothing");
});

test("what goes wrong in the page is told; what sends is not pressed by an ordinary step; act does not reach into the page", { skip }, async t => {
  const env = await begin(t, [
    web("Open", [{ do: "click", name: "Actions" }]), web("Open", [{ do: "click", name: "Actions", in: "510747" }, { do: "click", name: "Upload Task" }, { do: "click", name: "Normal", role: "menuitem" }, { do: "click", name: "Submit" }]),
    () => act("Click", [{ type: "click", element: "r1" }]), web("x", [{ do: "fly" }]), done,
  ], "Look at the groups", { web: { url: `https://${SITE}/groups` } });
  await env.over();
  const said = env.model.state.sent.at(-1).messages.filter(m => m.role === "tool").map(m => m.content);
  assert.match(said[0], /“Actions” is there 10 times\. Done: 0 of 1 steps/);
  assert.match(said[1], /“Submit” sends something[\s\S]*Done: 3 of 4 steps/);
  assert.match(said[2], /act works on the screen; call look first/);
  assert.match(said[3], /do must be one of/);
  assert.deepEqual(await env.browser.sent(), []);
});

test("without a window that shows the site, and without Real Browser, a task is as before", { skip }, async t => {
  const env = await begin(t, [done], "Read https://other.example/page");
  await env.over();
  assert.ok(!env.browser.calls.some(([m]) => m === "begin") && !/Real Browser/.test(seen(env)[0]));
  const plain = await setup(t, [done]);
  assert.ok((await plain.start(`Read https://${SITE}/groups`)).taskId);
  await assert.rejects(plain.host.callTool("pkm.desktop", "desktop_task", { goal: "x", web: { url: `https://${SITE}/groups` } }), /needs Real Browser 0\.9\.2-beta\.4/);
});
