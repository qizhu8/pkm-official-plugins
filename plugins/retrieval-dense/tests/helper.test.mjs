// A slow and a silent helper: 20 s of waiting for it, so in a file of its own. (Not beside another case in one process: the
// plugin keeps its state in its module.)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ID, importApproved, many, python3, setup, statusOf, tinyModel, until } from "./support/dense.mjs";

test("a slow batch is not 'did not answer' while it makes progress; a silent helper is stopped with the reason and the build resumes", { skip: !python3 && "python3 is not installed" }, async t => {
  const { host, scratch, models, backend } = await setup(t, { documents: many(600) });
  await importApproved(host, models, tinyModel(path.join(scratch, "tiny")), { id: "tiny" });
  // Each request of 32 texts takes 4 internal batches × 0.4 s = 1.6 s, longer than 1 s of allowed silence: progress
  // lines keep it alive.
  await models("configure", { python: "python3", hashInPython: true, checkpointMs: 0, helperDelayMs: 400, requestMs: 1_000 });
  await models("use", { id: "tiny" });
  let s = await until(async () => { const v = await statusOf(backend); return v.building?.done >= 96 ? v : null; }, 30_000);
  assert.ok(s, "it makes progress");
  assert.equal(s.speed.helperProblem, null);
  // Now the helper is silent longer than allowed: stopped, started again twice, then the build fails naming why.
  await models("configure", { helperDelayMs: 1_500 });
  s = await until(async () => { const v = await statusOf(backend); return !v.building && v.error ? v : null; }, 40_000);
  assert.match(s.error, /did not answer for 1 s while working on \d+ texts, so PKM stopped it/);
  const kept = s.paused?.done ?? JSON.parse(fs.readFileSync(path.join(host.dataDir(ID), "generations/staging/build.json"), "utf8")).done;
  assert.ok(kept >= 96, `progress kept: ${kept}`);
  // Fixed: it continues from the checkpoint, not from zero.
  await models("configure", { helperDelayMs: 0 });
  s = await until(async () => { const v = await statusOf(backend); return v.ready && !v.building ? v : null; }, 60_000);
  const first = s.generations.at(-1);
  assert.ok(first.resumed >= 96, `resumed ${first.resumed}`);
  assert.equal(first.resumed + first.embeddedNow, 600);
});
