// The drawing engine in a Recipe of PKM's own Workflows on a real kernel: get the picture, draw it in a program nobody knows, compare and mend. One
// permission for all of it; stopped and gone on; PKM killed in the middle. The program is made up (the fake desktop of the helper).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { landscape } from "./support/hills.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`, bin = needsPkm ? null : simHelper();
const skip = needsPkm || !bin && "the helper cannot be built here (no cargo)" || process.platform === "win32" && "Linux harness";
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, check, ms = 30_000) => { let last; for (const end = Date.now() + ms; ; await wait(50)) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) throw new Error(`${what}: ${last ?? "not so"}`); } };

test("a picture is drawn by a Recipe: found, drawn, compared and mended, stopped and gone on, and PKM killed in the middle", { skip, timeout: 240_000 }, async t => {
  const h = await kernelHelpers(), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "draw-e2e-"))), root = path.join(dir, "root"), desktop = path.join(dir, "desktop"), picture = path.join(dir, "hills.png");
  let k;
  atEnd(t, () => removeScratch(dir)); atEnd(t, () => k?.stop());
  fs.writeFileSync(picture, landscape(41).png);
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(desktop, part), { recursive: true });
  fs.mkdirSync(path.join(desktop, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(desktop, "bin", platform, "pkm-desktop-helper"));
  // The fake desktop begins with this program on it.
  fs.writeFileSync(path.join(desktop, "bin", platform, "scene.json"), JSON.stringify({ show: "atelier", seed: 41 }));
  const file = path.join(desktop, "pkm-plugin.json"), m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  for (const a of m.contributes.automations) delete a.card.runs.platforms;
  fs.writeFileSync(file, JSON.stringify(m));
  execFileSync(process.execPath, [h.pin, "pin", desktop, "dist", "bin", "ui"]);
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, userAction: true, deadlineMs: 60_000 }), au = (method, params) => cap("pkm.workflows", `automations.${method}`, params);
  const start = async () => {
    k = h.startKernel(root, ["--test-mode"]);
    const install = await h.firstParty(k, dir);
    for (const p of ["settings", "workflows"]) await install(path.join(pkmRepo, "plugins", p)).catch(error => { if (!/already|installed/.test(error.message)) throw error; });
    await k.call("plugins.install", { path: desktop, bundled: true });
    await until("the Actions are known", async () => (await au("cards", { names: ["check_drawing"] }))?.cards?.some(c => c?.card?.name === "check_drawing"));
  };
  const tasks = async () => (await cap("pkm.desktop", "tasks.list")).tasks;
  const allow = async () => { const x = await until("the card", async () => (await tasks()).find(x => x.state === "needs-grant")); await cap("pkm.desktop", "user.grant", { taskId: x.id, decision: "allow" }); return x; };
  await start();
  assert.deepEqual(await cap("pkm.desktop", "picture.recipe"), { name: "draw_picture_in_program" });
  assert.deepEqual(await cap("pkm.desktop", "picture.recipe"), { name: "draw_picture_in_program" }, "once more it is the same one");

  const inputs = { picture, program: "daub.exe", seconds: 6 }, run = (await au("call", { name: "draw_picture_in_program", inputs, wait: 0 })).run;
  const asked = await allow(), done = await au("wait", { run, seconds: 60 });
  assert.equal(done.status, "done", JSON.stringify(done));
  t.diagnostic(JSON.stringify(done.output));
  assert.deepEqual([done.output.good, done.output.file, done.output.like > 60], [true, picture, true]);
  assert.deepEqual((await tasks()).map(x => [x.id, x.state]), [[asked.id, "done"]], "he was asked once");

  // PKM is killed while it draws: it goes on where it was.
  const cut = (await au("call", { name: "draw_picture", inputs: { picture, program: "daub.exe", seconds: 15 }, wait: 0 })).run;
  await allow();
  await until("it draws", async () => (await au("get", { run: cut })).progress?.done >= 3);
  await k.kill?.("SIGKILL"); await wait(500); await start();
  await cap("pkm.desktop", "tasks.list");
  await until("it is known as cut off", async () => (await au("get", { run: cut })).status === "failed", 80_000);
  await au("resume", { run: cut }); await allow();
  const after = await au("wait", { run: cut, seconds: 40 });
  assert.deepEqual([after.status, after.output?.good], ["done", true], JSON.stringify(after));
});
