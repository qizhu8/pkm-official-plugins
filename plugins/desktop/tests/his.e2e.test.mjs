// His own Actions in a task, against the real Automation of a PKM checkout (PKM_REPO): what is found and what comes back have the shape his.ts counts on.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { fitting, runHis } from "../dist/index.js";
import { atEnd } from "../../../test-support/end.mjs";
import { needsPkm, pkmRepo } from "../../../test-support/pkm.mjs";

const jobs = pkmRepo && path.join(pkmRepo, "plugins/workflows"), real = process.env.PKM_REALBROWSER;
const skip = needsPkm || !real && "needs the kernel support of Real Browser (PKM_REALBROWSER)" || !fs.existsSync(path.join(jobs, "dist/index.js")) && "needs built Workflows";
const AUTOMATION = { schema: "pkm.automation/v1", card: { name: "backup_folder", title: { en: "Back up a folder", "zh-hans": "备份文件夹" }, about: { en: "Counts a line for each backup.", "zh-hans": "每次备份写一行。" }, version: "1.0", when: "A folder has to be backed up before something is changed.", asks: ["Back up this folder"],
  inputs: { type: "object", additionalProperties: false, required: ["folder"], properties: { folder: { type: "string", description: "The folder" } } }, output: { type: "object", additionalProperties: false, required: ["folder"], properties: { folder: { type: "string" } } }, effects: ["read"], again: "safe", runs: { needs: [], longest: 60 } }, program: { run: ["python3", "main.py"], files: ["main.py"] } };
const PROGRAM = `import json, sys
i = json.load(sys.stdin)
bad = i["folder"] == "gone"
print(json.dumps({"ok": False, "failed": {"code": "internal", "message": "there is no such folder"}} if bad else {"ok": True, "output": {"folder": i["folder"]}}))
`;
test("what fits is found with its kind and title once he allowed it, runs under its key once, and a failure says why", { skip, timeout: 60_000 }, async t => {
  const { scratchDir, startKernel, firstParty } = await import(pathToFileURL(path.join(real, "tests/support/kernel.mjs")).href), dir = fs.realpathSync(scratchDir("dh-")), root = path.join(dir, "root"), k = await startKernel(root, ["--dev"]);
  atEnd(t, async () => { await k.stop().catch(() => undefined); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); });
  const at = path.join(root, "automations/backup_folder");
  fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, "main.py"), PROGRAM); fs.writeFileSync(path.join(at, "automation.json"), JSON.stringify(AUTOMATION));
  const install = await firstParty(k, dir);
  for (const d of [path.join(pkmRepo, "plugins/settings"), path.join(pkmRepo, "plugins/action-host"), jobs]) await install(d);
  const ctx = { call: (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000 }) }, ask = (m, p) => ctx.call("pkm.workflows", `automations.${m}`, p), goal = "back up this folder, then draw a line";
  let card; for (const end = Date.now() + 15_000; !card; await new Promise(r => setTimeout(r, 100))) card = await ask("read", { name: "backup_folder" }).catch(e => { if (Date.now() > end) throw e; });
  assert.equal(card.draft, null, JSON.stringify(card.problems));
  assert.deepEqual(await fitting(ctx, goal), [], `not before he allowed it: ${JSON.stringify(card).slice(0, 600)}`);
  await ask("allow", { name: "backup_folder", fingerprint: card.fingerprint, always: true });
  const his = await fitting(ctx, goal), runs = [];
  assert.deepEqual(his.map(({ inputs, ...h }) => [h, JSON.stringify(inputs).includes("folder")]), [[{ name: "backup_folder", title: "Back up a folder", kind: "action", when: AUTOMATION.card.when }, true]]);
  const go = (folder, key) => runHis(ctx, "backup_folder", { folder }, key, r => runs.push(r), () => undefined, () => false, Date.now() + 40_000);
  const [a, b] = [await go("Pictures", "desktop:t1:s1"), await go("Pictures", "desktop:t1:s1")];
  assert.deepEqual([a.status, b.status, new Set(runs).size, a.summary?.length > 0], ["done", "done", 1, true], JSON.stringify([a, b]).slice(0, 900));
  const bad = await go("gone", "desktop:t1:s2");
  assert.deepEqual([bad.status, bad.failed.message], ["failed", "there is no such folder"], JSON.stringify(bad).slice(0, 600));
});
