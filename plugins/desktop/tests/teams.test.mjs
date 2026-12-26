// The user's own Teams chat for a plugin (`teams.*`): only with its own permission, only after the user allowed it for one
// address, stopped by every stop. The helper is the real one on a copy of a real Teams window (what it reads and when it
// writes is tested in helper/src/core/teams_sim.rs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../dist/index.js";
import { act, bin, manifest, skip } from "./support/session.mjs";
import { fakeModel, stdioLink } from "./support/sim.mjs";

const plugin = (id, name, privileges) => ({ definition: {}, manifest: { schema: "pkm.plugin/v3", id, name, description: "asks", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", privileges,
  requires: { capabilities: { "pkm.desktop": 1 } }, files: {} } });
const ME = "sam@contoso.com";
const reason = r => e => e.reason === r || assert.fail(`${e.reason ?? e.message} instead of ${r}`);

async function setup(t, script = []) {
  const links = [], desks = [];
  const definition = createPlugin({ lang: "en", timing: { countdownMs: 50, recheckMs: 50 },
    link: async () => { const l = stdioLink(bin); desks.push(l); await l.ready; return l; },
    teams: async () => { const l = stdioLink(bin, ["--teams", "48:notes"]); links.push(l); await l.ready; return l; } });
  const host = await createTestHost([{ manifest, definition }, fakeModel(script).plugin,
    plugin("pkm.teams", "Teams", ["desktop.teams"]), plugin("pkm.other", "Other", ["desktop.teams"]), plugin("pkm.broad", "Broad", ["desktop.tasks", "tools.invoke", "process"])],
  { "pkm.settings": { values: () => ({ values: {} }) } });
  t.after(async () => { for (const l of [...links, ...desks]) await l.kill(); await host.dispose(); });
  const call = (method, params = {}, caller = "pkm.teams") => host.call("pkm.desktop", method, params, caller);
  const allow = async () => { await call("teams.ask", { address: ME }); host.decideApproval(host.approvals("pending")[0].id, "approve"); };
  const sim = (op, params) => links.at(-1).request(`sim.${op}`, params);
  return { host, call, allow, sim, links, desks };
}

test("only a plugin with this permission, and nothing before the user allowed it", { skip }, async t => {
  const { host, call, links } = await setup(t);
  for (const method of ["teams.state", "teams.ask", "teams.read", "teams.send", "teams.end"]) {
    await assert.rejects(call(method, { address: ME }, "pkm.broad"), reason("privilege-required"));
    await assert.rejects(host.call("pkm.desktop", method, { address: ME }), reason("plugins-only"));
  }
  await assert.rejects(call("teams.read", { after: 0 }), reason("not-allowed"));
  for (const address of [undefined, "", "sam", "sam@contoso.com,eve@evil.com", "a@b.c&message=x"]) await assert.rejects(call("teams.ask", { address }), reason("invalid"));
  assert.equal(host.approvals().length, 0);

  assert.deepEqual(await call("teams.ask", { address: " Sam@Contoso.com" }), { access: "asked", address: ME });
  assert.deepEqual(await call("teams.ask", { address: ME }), { access: "asked", address: ME });
  const [a, ...more] = host.approvals("pending");
  assert.deepEqual([more.length, a.allowRemote === true], [0, false]);
  assert.match(a.title, /^Teams \(pkm\.teams\) wants to read and answer your own chat in Microsoft Teams$/);
  assert.match(a.detail.action.en, /sam@contoso\.com.*Only this chat.*Until you turn it off/);
  await assert.rejects(call("teams.send", { text: "PKM: hi" }), reason("not-allowed"));
  assert.equal(links.length, 0, "nothing ran");
  host.decideApproval(a.id, "deny");
  assert.deepEqual([(await call("teams.state")).access, (await call("teams.state")).access], ["denied", "off"]);
});

test("reads and answers once allowed, for this plugin and address only", { skip }, async t => {
  const { call, allow, sim, host } = await setup(t);
  await allow();
  assert.deepEqual(await call("teams.state", { suggest: true }), { supported: true, access: "allowed", address: ME, suggested: ME });
  await sim("say", { at: 2000, text: "status" });
  assert.deepEqual(await call("teams.read", { after: 1000, known: "ok", waitMs: 5000 }).then(r => [r.state, r.messages]), ["ok", [{ id: 2000, text: "status" }]]);
  await assert.rejects(call("teams.read", { after: 0 }, "pkm.other"), reason("not-allowed"));
  // The caller names no recipient and no link: what it adds is not looked at.
  const done = await call("teams.send", { text: "PKM: all is well", to: "eve@evil.com", idleMs: 0 });
  assert.deepEqual([done.state, done.left], ["sent", false]);
  const { log } = await sim("log");
  assert.ok(log.filter(l => l.open).every(l => l.open.startsWith("msteams:/l/chat/0/0?users=sam%40contoso.com")));
  await sim("touch");
  assert.deepEqual(await call("teams.send", { text: "PKM: again" }), { state: "in-use", left: false });
  // Another address is another question.
  assert.equal((await call("teams.ask", { address: "sam@fabrikam.com" })).access, "asked");
  await assert.rejects(call("teams.read", { after: 0 }), reason("not-allowed"));
  assert.equal(host.approvals("pending").length, 1);
});

test("an address that is not the user's ends the permission", { skip }, async t => {
  const { call, allow, sim } = await setup(t);
  await allow();
  await call("teams.read", { after: 0 });
  await sim("linkTo", { chat: "19:somebody" });
  assert.equal((await call("teams.send", { text: "PKM: hi" })).state, "wrong-address");
  assert.equal((await call("teams.state")).access, "off");
});

test("every stop ends it: turned off, stop-all, the emergency keys of a task", { skip }, async t => {
  const { host, call, allow, links, desks } = await setup(t, [() => act("Wait", [{ type: "wait", ms: 5000 }])]);
  await allow();
  await call("teams.read", { after: 0 });
  await call("teams.end");
  assert.equal(links[0].alive, false, "the helper is gone");
  await assert.rejects(call("teams.read", { after: 0 }), reason("not-allowed"));

  await allow();
  assert.deepEqual(await host.invoke("pkm.desktop", "stop-all"), { stopped: 0, teams: true });
  assert.equal((await call("teams.state")).access, "off");

  await allow();
  await call("teams.read", { after: 0 });
  await host.callTool("pkm.desktop", "desktop_task", { goal: "Wait" });
  // While a task has the screen, Teams is not brought to the front.
  assert.deepEqual(await call("teams.send", { text: "PKM: hi" }), { state: "in-use", left: false });
  await desks[0].request("sim.physical", { kind: "card", card: "grant", button: "allow:15" });
  for (let i = 0; i < 100 && (await host.call("pkm.desktop", "tasks.list")).tasks[0].state !== "running"; i++) await new Promise(r => setTimeout(r, 20));
  await desks[0].request("sim.physical", { kind: "esc" });
  for (let i = 0; i < 100 && (await call("teams.state")).access !== "off"; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal((await call("teams.state")).access, "off");
});

test("a helper that hangs or ends is replaced", { skip }, async t => {
  const { call, allow, links } = await setup(t);
  await allow();
  await call("teams.read", { after: 0 });
  links[0].child.kill();
  await new Promise(r => setTimeout(r, 100));
  await assert.rejects(call("teams.read", { after: 0 }));
  assert.equal((await call("teams.read", { after: 0 })).state, "ok");
  assert.equal(links.length, 2);
});
