// A repeat that finds something different stops by itself, says what, and never says that it is done.
import assert from "node:assert/strict";
import { test } from "node:test";
import { once, options, PASSWORD, setup, until } from "./support/recording.mjs";

test("a repeat stops by itself when something is different, and says what", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const stops = async (what, change, why, more = () => {}) => {
    const x = await once(p, "log", 7, 10, { change, waitMs: 4000 });
    assert.deepEqual([x.outcome.status, x.outcome.why, x.right], ["stopped", why, false], `${what}: ${JSON.stringify(x.outcome)}`);
    assert.ok(x.outcome.reason && x.outcome.choices.includes("stop") && x.outcome.choices.length > 1, JSON.stringify(x.outcome));
    more(x);
  };
  await stops("the job is gone", (site, { other }) => { site.change = { jobs: site.jobs.filter(j => j.name !== other) }; }, "not-found", x => assert.ok(x.outcome.choices.includes("values")));
  await stops("two of the same name", (site, { other }) => { site.change = { jobs: [...site.jobs, { ...site.jobs.find(j => j.name === other), id: "job_twin" }] }; }, "several");
  await stops("a part is called otherwise now", site => { site.change = { tabs: ["Overview", "Metrics", "Artifacts", "Code"] }; }, "not-found", x => assert.match(x.outcome.reason, /Outputs \+ logs/));
  // The sign-in ran out meanwhile: his own matter, and nothing is typed there.
  const x = await once(p, "log", 7, 10, { change: site => { site.login = true; } });
  assert.deepEqual([x.outcome.status, x.outcome.why], ["yours", "sign-in"], JSON.stringify(x.outcome));
  await p.me.enter("user", "ada"); await p.me.enter("password", PASSWORD); await p.me.click("Sign in");
  await until(async () => /\/home/.test(await p.eyes.evaluate(p.me.tab, "location.pathname")), "signed in");
  const on = await p.run({ again: x.run, from: x.outcome.index });
  assert.deepEqual([on.outcome.status, p.site.did.at(-1)?.job], ["completed", x.other], JSON.stringify(on.outcome));
});
