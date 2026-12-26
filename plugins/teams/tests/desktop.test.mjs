// Set up with the real Desktop Control plugin (../desktop) on its fake desktop: its helper with a scripted screen and a
// scripted model instead of a real one. The real permission card, questions and stop; no browser, no Power Automate.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import plugin from "../dist/index.js";
import { fakeFlow } from "./support/flow.mjs";
import { world } from "./support/world.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), desktop = path.join(here, "../desktop");
const built = fs.existsSync(path.join(desktop, "dist/index.js"));
const { setup, act, skip: noHelper } = built ? await import("../../desktop/tests/support/session.mjs") : { skip: "build ../desktop first" };
const skip = noHelper;
const manifest = { ...JSON.parse(fs.readFileSync(path.join(here, "pkm-plugin.json"), "utf8")), files: {} };
const EMAIL = "yuwang8@contoso.com";
const ask = (question, about, choices) => () => ({ name: "ask_user", arguments: { question, seen: EMAIL, choices, about } });
const SCRIPT = [
  () => act("Open the browser", [{ type: "focus_app", app: "chrome.exe" }]),
  ask("Is this you?", "account", ["Yes", "No, stop"]),
  ask("The cards go to this address. Is this your own address?", "person", ["Yes, save", "No, stop"]),
  () => ({ name: "done", arguments: { status: "done", summary: "The flow is on." } }),
];

async function start(t, script) {
  fs.mkdirSync(path.join(here, "tests/.scratch"), { recursive: true });
  const base = fs.mkdtempSync(path.join(here, "tests/.scratch/desktop-")), folder = path.join(base, "OneDrive - Contoso/PKM cards");
  fs.mkdirSync(folder, { recursive: true });
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const needs = { manifest: { ...manifest, id: "pkm.needs-stand-in", name: "Needs", privileges: [], provides: { capabilities: { "pkm.needs": 1 } }, requires: {}, events: {}, contributes: {} }, definition: { capabilities: { "pkm.needs": world().needs } } };
  const env = await setup(t, script, { plugins: [needs, { manifest, definition: plugin }] });
  const teams = (method, params = {}) => env.host.call("pkm.teams", method, params);
  const asked = await teams("prepare", { folder, email: EMAIL });
  await env.host.decideApproval(asked.approval, "approve");
  await teams("prepare", { folder, email: EMAIL });
  const began = await teams("desktop.start");
  assert.deepEqual([began.started, began.state.task.state], [true, "needs-grant"]);
  const id = began.state.task.id;
  /** The user answers the question on the screen. */
  const answer = async (words, button) => {
    const { request } = await env.until(id, x => x.request);
    assert.deepEqual([request.question, request.seen, request.userOnly], [words, EMAIL, true]);
    await waitFor({ teams }, "paused");
    await env.click(request.id, `choice-${request.choices.indexOf(button)}`);
    await env.until(id, x => x.request?.id !== request.id);
  };
  return { ...env, teams, id, answer, folder, flow: fakeFlow(folder), requests: () => fs.readdirSync(path.join(folder, "Requests")) };
}
/** Off as before: nothing waits, no card is on its way. */
const off = s => assert.deepEqual([s.status, s.owner, s.testedAt, s.problem], ["off", null, null, null]);

test("the user allows it, confirms the account and the address; then the test card comes and pairs", { skip }, async t => {
  const env = await start(t, SCRIPT);
  const card = (await env.helper().request("sim.state")).overlay.card;
  assert.deepEqual([card.lines[0], card.lines[2]], ["Asked by the plugin Teams (pkm.teams)", "Apps: only msedge.exe, chrome.exe"]);
  assert.match(card.lines[1], /^Task: Make one Power Automate flow called "PKM cards"/);
  await env.click("grant", "allow:30");
  await env.answer("Is this you?", "Yes");
  assert.deepEqual(env.requests(), [], "no test card before it is done");
  await env.answer("The cards go to this address. Is this your own address?", "Yes, save");
  await waitFor(env, "done");
  for (const end = Date.now() + 5000; !env.requests().length && Date.now() < end;) await new Promise(r => setTimeout(r, 40));
  env.flow.tap(env.flow.poll().chat[0], "It works");
  // The timer is set right after the card's file is written.
  for (const end = Date.now() + 5000; (await env.teams("state")).status !== "on" && Date.now() < end;) { await env.host.fireTimer("pkm.teams", "look").catch(() => undefined); await new Promise(r => setTimeout(r, 40)); }
  assert.equal(env.flow.poll().chat.length, 1, "one test card");
  assert.deepEqual([(await env.teams("state")).status, (await env.teams("state")).owner.name], ["on", "Yu Wang"]);
  // What the model was told: the fixed steps, as the plugin's words.
  assert.match(env.model.state.seen[0], /The plugin Teams \(pkm\.teams\) asked for this task[\s\S]*C\. CHECK EVERY VALUE BEFORE SAVE/);
});

test("the user refuses on the screen: nothing was done, and it can be tried again", { skip }, async t => {
  const env = await start(t, SCRIPT);
  await env.click("grant", "deny");
  off(await waitFor(env, "denied"));
  assert.deepEqual([env.requests(), env.model.state.calls], [[], 0]);
  assert.equal((await env.teams("desktop.start")).started, true);
});

test("\"No, stop\" at a question, Stop in the settings, Esc on the screen, or Desktop Control gone: off as before, no test card", { skip }, async t => {
  const no = await start(t, [...SCRIPT.slice(0, 2), () => ({ name: "done", arguments: { status: "failed", summary: "The user said no." } })]);
  await no.click("grant", "allow:30");
  await no.answer("Is this you?", "No, stop");
  off(await waitFor(no, "failed"));

  const settings = await start(t, SCRIPT);
  await settings.click("grant", "allow:30");
  await settings.until(settings.id, x => x.request);
  off((await settings.teams("desktop.stop")).state);
  assert.equal((await settings.task(settings.id)).state, "stopped");

  const esc = await start(t, SCRIPT);
  await esc.click("grant", "allow:30");
  await esc.until(esc.id, x => x.request);
  await esc.helper().request("sim.physical", { kind: "esc" });
  off(await waitFor(esc, "stopped"));

  const gone = await start(t, SCRIPT);
  await gone.click("grant", "allow:30");
  await gone.until(gone.id, x => x.request);
  await gone.helper().kill();
  off(await waitFor(gone, "failed"));
  for (const env of [no, settings, esc, gone]) assert.deepEqual(env.requests(), []);
});

async function waitFor(env, state) { for (const end = Date.now() + 8000; ;) { const s = await env.teams("state"); if (s.task?.state === state) return s; if (Date.now() > end) assert.fail(`task ${JSON.stringify(s.task)}, not ${state}`); await new Promise(r => setTimeout(r, 40)); } }
