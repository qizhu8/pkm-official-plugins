// No page is lost when a window opens again: `CHROME=<path> EDGE=<path> [SLOW=<library that slows the disk>] [SIZES=[[1,1],[5,1],…]] node --test tests/perf/pages-matrix.mjs`.
// With a startup-page policy: the same inside `unshare -rm`, with the policy files in /etc/opt (see README).
import { test } from "node:test";
import { cachedEngine } from "../support/engine.mjs";
import { setup } from "../support/again.mjs";

const programs = { chrome: process.env.CHROME, edge: process.env.EDGE, ...(process.env.CHROME || process.env.EDGE ? {} : { testing: (await cachedEngine()).executable }) };
for (const [name, exe] of Object.entries(programs)) if (exe) test(name, { timeout: 3_600_000 }, async t => {
  const p = await setup(t, exe, { preload: process.env.SLOW ?? "", args: process.env.ARGS ?? "" });
  let total = 0, gone = 0;
  for (const [tabs, windows] of JSON.parse(process.env.SIZES ?? "[[1,1],[5,1],[20,1],[1,2],[5,2],[20,2]]")) {
    const b = await p.open(`${tabs}x${windows}`, tabs, windows), said = [];
    for (const way of ["control", "hand", "control", "hand"]) { const at = Date.now(), r = await b[way](); total += b.all.length; gone += r.lost.length; said.push(`→ ${way}: ${b.all.length - r.lost.length} of ${b.all.length}${r.extra ? ` (+${r.extra})` : ""} ${((Date.now() - at) / 1000).toFixed(1)} s`); }
    console.log(name, `${tabs} × ${windows}`, said.join(" | "), (await b.me()).pages ?? "");
    await p.rb("close", { identity: b.id });
  }
  console.log(name, "lost", gone, "of", total, p.stderr().split("\n").filter(l => /did not come back/.test(l)).length, "times opened by address");
});
