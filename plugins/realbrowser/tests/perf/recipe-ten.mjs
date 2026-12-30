// One Recipe made of what was shown once, run by Automation for ten other jobs on other days: `node --test tests/perf/recipe-ten.mjs` (COUNT). Right is what the
// page itself says was opened, not what the Recipe says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { corePluginDir, firstParty } from "../support/kernel.mjs";
import { options, setup, showLog, until } from "../support/recording.mjs";

test("shown once, right for ten others", { ...options, timeout: 900_000 }, async t => {
  const p = await setup(t), { rb, k, site, w } = p, install = await firstParty(k, p.scratch), count = Number(process.env.COUNT ?? 10);
  for (const n of ["settings", "knowledge", "links", "data", "workflows"]) await install(corePluginDir(n));
  const au = (method, params) => k.call("capabilities.call", { capability: "pkm.workflows", method: `automations.${method}`, params, userAction: true, deadlineMs: 120_000 });
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "Look at a log" });
  await showLog(p, site.jobs[3].name);
  await until(() => site.did.some(x => x.lines === "Last 100 lines" && x.wrap), "what he did himself");
  const { id } = await rb("record.stop"), made = await rb("record.recipe", { id, says: [] }), shown = (await au("read", { name: made.name })).automation.card.examples[0].inputs, [job] = Object.entries(shown).find(([, v]) => v === site.jobs[3].name);
  let right = 0;
  for (let n = 0; n < count; n++) {
    const name = site.jobs[(17 + n * 41) % site.jobs.length].name, at = Date.now();
    site.seed = 100 + n; site.did.length = 0;
    const r = await au("call", { name: made.name, inputs: { ...shown, [job]: name }, wait: 90 }), last = site.did.at(-1), ok = r.status === "done" && last?.job === name && last.lines === "Last 100 lines" && last.wrap === true;
    if (ok) right++;
    console.log(JSON.stringify({ name, status: r.status, right: ok, tokens: r.tokens ?? 0, ms: Date.now() - at, ...(ok ? {} : { failed: r.failed, last }) }));
    assert.ok(ok || r.status !== "done", "never done when it is not");
  }
  console.log(`right: ${right} of ${count}`);
});
