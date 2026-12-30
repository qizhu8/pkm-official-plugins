// `run_stretch` as an Action on a real kernel with PKM's own Workflows plugin: how far it is, a stop at a safe point, going on there
// without doing anything twice, a no of the user, and PKM killed in the middle. The helper drives its fake desktop.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`;
const follows = !needsPkm && Number(JSON.parse(fs.readFileSync(path.join(pkmRepo, "framework/sdk/package.json"), "utf8")).version.split(".")[1]) >= 118;
const bin = needsPkm || !follows ? null : simHelper();
const skip = needsPkm || !follows && "needs a PKM whose plugins' functions follow their run (SDK 1.118)" || !bin && "the helper cannot be built here (no cargo)" || process.platform === "win32" && "Linux harness";
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, check, ms = 30_000) => { let last; for (const end = Date.now() + ms; ; await wait(50)) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) throw new Error(`${what}: ${last ?? "not so"}`); } };

test("an Action that does many steps: progress, stop, going on, a no, and PKM killed in the middle", { skip, timeout: 420_000 }, async t => {
  const h = await kernelHelpers(), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "own-e2e-"))), root = path.join(dir, "root");
  let k;
  atEnd(t, () => removeScratch(dir));
  atEnd(t, () => k?.stop());
  const desktop = path.join(dir, "desktop");
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(desktop, part), { recursive: true });
  fs.mkdirSync(path.join(desktop, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(desktop, "bin", platform, "pkm-desktop-helper"));
  const file = path.join(desktop, "pkm-plugin.json"), m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  delete m.contributes.automations[0].card.runs.platforms;
  fs.writeFileSync(file, JSON.stringify(m));
  execFileSync(process.execPath, [h.pin, "pin", desktop, "dist", "bin", "ui"]);
  const start = async () => {
    k = h.startKernel(root, ["--test-mode"]);
    const install = await h.firstParty(k, dir);
    for (const p of ["settings", "workflows"]) await install(path.join(pkmRepo, "plugins", p)).catch(error => { if (!/already|installed/.test(error.message)) throw error; });
    await k.call("plugins.install", { path: desktop, bundled: true });
    await until("the Action is known", async () => (await au("cards", { names: ["run_stretch"] }))?.cards?.some(c => c?.card?.name === "run_stretch"));
  };
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, userAction: true, deadlineMs: 60_000 });
  const au = (method, params) => cap("pkm.workflows", `automations.${method}`, params), now = async () => (await cap("pkm.desktop", "tasks.list")).tasks[0];
  const allow = async (decision = "allow") => { const x = await until("the card", async () => { const x = await now(); return x?.state === "needs-grant" && x; }); await cap("pkm.desktop", "user.grant", { taskId: x.id, decision }); };
  const parts = ["a", "b", "c"].map(id => ({ id, steps: [{ set: "Text editor", to: `piece ${id}` }, ...Array.from({ length: 8 }, () => ({ wait: 200 }))] }));
  const inputs = { find: { app: "notepad" }, title: "Write three pieces", parts };
  const call = (more = {}) => au("call", { name: "run_stretch", inputs: { ...inputs, ...more }, wait: 0 });
  await start();

  const run = (await call()).run;
  await allow().catch(async error => { throw new Error(`${error.message}: ${JSON.stringify(await au("get", { run }))}`); });
  const far = await until("it says how far it is", async () => { const v = await au("get", { run }); return v.progress?.done >= 2 && v; });
  assert.deepEqual([far.progress.of, far.progress.now], [27, "Write three pieces"]);
  await au("cancel", { run, words: "a moment" });
  const stopped = await au("wait", { run, seconds: 20 });
  assert.deepEqual([stopped.status, stopped.failed?.code, stopped.output.done + stopped.output.left, stopped.output.left > 0], ["cancelled", "stopped", 27, true], JSON.stringify(stopped));
  const kept = await now();
  assert.equal(kept.state, "running", "the permission holds: it is the same work");
  await au("resume", { run });
  const done = await au("wait", { run, seconds: 30 });
  assert.deepEqual([done.status, done.output.done, done.output.left], ["done", 27, 0], JSON.stringify(done));
  assert.equal((await now()).id, kept.id, "he was asked once");
  assert.equal((await until("it is over", async () => { const x = await now(); return x.state === "done" && x; })).state, "done");

  // He does not want it: the caller hears why.
  const no = (await call()).run;
  await allow("deny");
  const refused = await au("wait", { run: no, seconds: 20 });
  assert.deepEqual([refused.status, refused.failed.code], ["failed", "needs-ok"], JSON.stringify(refused));

  // Whoever begins it, a click on Send is his: an agent, and a schedule.
  const send = { find: { app: "OUTLOOK" }, title: "Answer", parts: [{ id: "mail", steps: [{ click: "Message body" }, { type: "Thank you" }, { wait: 1 }, { click: "Send" }] }] };
  const asked = async () => { await allow(); return until("he is asked about Send", async () => { const x = await now(); return x.state === "confirm" && x; }); };
  const byAgent = k.call("tools.call", { name: "pkm.workflows/automation_run", actor: "mcp:external/copilot:s1", arguments: { name: "run_stretch", inputs: send }, deadlineMs: 60_000 });
  // PKM itself may ask first whether this agent may run it.
  const letsIt = () => setInterval(() => void k.call("approvals.list", {}).then(async r => { for (const a of r.approvals ?? []) if (a.state === "pending" && a.owner !== "pkm.desktop") await k.call("approvals.decide", { id: a.id, decision: "approve" }); }).catch(() => undefined), 200);
  let letIt = letsIt();
  atEnd(t, () => clearInterval(letIt));
  const mail = await asked();
  assert.match(JSON.stringify(mail.confirm), /Send/);
  await cap("pkm.desktop", "user.confirm", { taskId: mail.id, confirmId: mail.confirm.confirmId, decision: "stop" });
  assert.equal((await au("wait", { run: JSON.parse((await byAgent).content[0].text).run, seconds: 20 })).failed.code, "needs-ok");
  await cap("pkm.desktop", "tasks.stop", { taskId: mail.id }).catch(() => undefined);
  clearInterval(letIt);

  // PKM is killed after the first piece: only the others are done then. Woken by anything, the plugin says at once that the run was cut off, and
  // he clicks Go on. Left alone, PKM begins it again itself after 90 seconds; that wakes the plugin, which must not call that run cut off (PKM_LONG_TESTS=1).
  for (const woken of process.env.PKM_LONG_TESTS ? [true, false] : [true]) {
    const cut = (await call()).run;
    await allow();
    await until("the first piece is done", async () => (await au("get", { run: cut })).progress?.done > 11);
    await k.kill?.("SIGKILL");
    await wait(500);
    await start();
    if (woken) await cap("pkm.desktop", "tasks.list");
    const how = await until("it goes on or is known as cut off", async () => {
      const o = await au("get", { run: cut });
      if (o.status === "failed") { assert.ok(o.seconds < 80, `it was begun again and called cut off: ${JSON.stringify(o)}`); return "cut off"; }
      return o.seconds > 90 && (await now())?.state === "needs-grant" && "again";
    }, 130_000);
    t.diagnostic(`woken ${woken}: ${how}`);
    if (how === "cut off") await au("resume", { run: cut });
    await allow();
    const after = await au("wait", { run: cut, seconds: 40 });
    assert.deepEqual([after.status, after.output?.left], ["done", 0], JSON.stringify(after));
    assert.match((await now()).steps.map(s => s.intent).join(" "), /27\/27/);
  }

  // Begun by a schedule, it asks about Send as well. Last, because it moves the clock of this PKM.
  letIt = letsIt();
  await au("schedules.save", { name: "run_stretch", every: { kind: "interval", minutes: 5 }, inputs: send, enabled: true });
  await k.call("kernel.test.advance", { ms: 6 * 60_000 });
  const later = await asked().catch(async error => { throw new Error(`${error.message}: ${JSON.stringify([await au("list", {}), await k.call("approvals.list", {})], null, 1).slice(0, 2500)}`); });
  await cap("pkm.desktop", "user.confirm", { taskId: later.id, confirmId: later.confirm.confirmId, decision: "stop" });
  await cap("pkm.desktop", "tasks.stop", { taskId: later.id }).catch(() => undefined);
});
