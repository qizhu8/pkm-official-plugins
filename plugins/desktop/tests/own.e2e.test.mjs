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

test("an Action that does many steps: progress, stop, going on, a no, and PKM killed in the middle", { skip, timeout: 180_000 }, async t => {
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
    await until("the Action is known", async () => (await au("library"))?.automations.some(a => a.name === "run_stretch"));
  };
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, userAction: true, deadlineMs: 60_000 });
  const au = (method, params) => cap("pkm.workflows", `automations.${method}`, params), now = async () => (await cap("pkm.desktop", "tasks.list")).tasks[0];
  const allow = async (decision = "allow") => { const x = await until("the card", async () => { const x = await now(); return x?.state === "needs-grant" && x; }); await cap("pkm.desktop", "user.grant", { taskId: x.id, decision }); };
  const parts = ["a", "b", "c"].map(id => ({ id, steps: [{ set: "Text editor", to: `piece ${id}` }, ...Array.from({ length: 8 }, () => ({ wait: 400 }))] }));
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

  // PKM is killed after the first piece: only the others are done then.
  const cut = (await call()).run;
  await allow();
  await until("the first piece is done", async () => (await au("get", { run: cut })).progress?.done > 11);
  await k.kill?.("SIGKILL");
  await wait(500);
  await start();
  // It says itself that it was cut off, and begins again; or he clicks Go on.
  const state = await until("the run is known", async () => { const v = await au("get", { run: cut }); return (v.resumed > 0 || !["running", "waiting"].includes(v.status)) && v; });
  if (!state.resumed) await au("resume", { run: cut });
  await allow().catch(async error => { throw new Error(`${error.message}: was ${state.status}, ${JSON.stringify([await au("get", { run: cut }), await now()])}`); });
  const after = await au("wait", { run: cut, seconds: 40 });
  assert.deepEqual([after.status, after.output?.left], ["done", 0], JSON.stringify(after));
  const steps = (await now()).steps.map(s => s.intent).join(" ");
  assert.match(steps, /27\/27/);
});
