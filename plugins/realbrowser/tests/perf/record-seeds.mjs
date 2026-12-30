// Steps recorded once and repeated on another day, over random seeds: `node --test tests/perf/record-seeds.mjs` with FROM, COUNT and
// OUT (a file for the results). Not part of `npm test`: record.e2e.test.mjs has a few of them.
import fs from "node:fs";
import { test } from "node:test";
import { once, options, random, setup } from "../support/recording.mjs";

const from = Number(process.env.FROM ?? 1), count = Number(process.env.COUNT ?? 10), flows = (process.env.FLOWS ?? "log,item,data").split(",");
test("over random seeds", { ...options, timeout: 3_600_000 }, async t => {
  const p = await setup(t), lines = [];
  for (let n = from; n < from + count; n++) {
    const r = random(n * 97), pick = l => l[Math.floor(r() * l.length)], how = { zoom: [pick([1, 1, .8, 1.25, 1.5]), pick([1, .8, .9, 1.1, 1.25, 1.5])], size: [[pick([950, 1100, 1270]), pick([620, 700, 780])], [pick([900, 1100, 1270]), pick([600, 700, 790])]] };
    const flow = flows[n % flows.length], a = Math.floor(r() * 1000), b = Math.floor(r() * 1000), at = Date.now();
    let x;
    try { x = await once(p, flow, a, b, how); } catch (error) { x = { flow, a, b, crash: error.message }; await p.rb("record.stop").catch(() => {}); }
    const o = x.outcome, line = { n, flow, a, b, ...how, status: x.crash ? "crash" : o.status, right: !!x.right, ms: Date.now() - at, ...(x.crash ? { crash: x.crash } : o.status !== "completed" || !x.right ? { why: o.why, reason: o.reason, step: o.step, seen: o.seen, did: x.did, steps: x.rec.steps.map(s => `${s.id} ${s.do.action?.type ?? s.do.tool} ${s.target?.role} ${s.target?.name}`) } : {}) };
    lines.push(line);
    console.log(JSON.stringify(line));
    if (process.env.OUT) fs.appendFileSync(process.env.OUT, JSON.stringify(line) + "\n");
  }
});
