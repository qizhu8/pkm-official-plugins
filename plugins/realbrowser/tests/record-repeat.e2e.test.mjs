// The user's steps recorded once and done again on another day, with other values and without a model (replay.ts), on pages that imitate
// big portals. More days of the same: tests/perf/record-seeds.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { once, options, PASSWORD, setup } from "./support/recording.mjs";

/** Everything a recording left on the disk, and everything the plugin says about it. */
const all = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) all(f, out); else if (e.isFile()) out.push(f); } return out; };
test("recorded once, done again on another day with other values: logs in frames of another site, a form with a question and a password, a query with its file", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const how = { zoom: [1.25, .8], size: [[1200, 760], [980, 700]] };
  for (const [flow, a, b] of [["log", 7, 12], ["item", 324, 548], ["data", 222, 305]]) {
    const x = await once(p, flow, a, b, how);
    assert.deepEqual([x.outcome.status, x.right], ["completed", true], JSON.stringify([flow, x.outcome, x.did]));
    const { rec } = x;
    assert.ok(rec.steps.every((s, i) => s.from > 1.7e12 && s.to >= s.from && (!i || s.from >= rec.steps[i - 1].from)), "times on one clock, in order");
    assert.ok(rec.steps.every(s => s.picture || s.noPicture), "a picture for each step, or why not");
    if (rec.steps.some(s => !s.picture)) console.log("no picture", flow, JSON.stringify(rec.steps.filter(s => !s.picture).map(s => [s.id, s.do.tool, s.do.action?.type, s.noPicture])));
    assert.ok(rec.steps.filter(s => s.do.tool === "act" && s.target && s.noPicture !== "secret").every(s => s.picture), "what he pressed is in a picture");
    if (flow === "item") {
      // Asked before it was saved, and the password was his own, both times.
      assert.deepEqual(x.stops, ["secret", "asks"]);
      const secret = rec.steps.find(s => s.do.action?.secret);
      assert.deepEqual([secret.target.name, secret.do.action], ["Access key", { type: "type", secret: true }]);
      const files = all(path.join(p.scratch, "root")).filter(f => fs.statSync(f).size < 5e6 && !/\/profile(-[^/]*)?\//.test(f));
      assert.ok(files.some(f => f.includes(x.id)));
      for (const f of files) assert.ok(!fs.readFileSync(f).includes(PASSWORD), `the password is in ${f}`);
      assert.ok(!JSON.stringify(rec).includes(PASSWORD) && !p.k.stderr().includes(PASSWORD));
    }
    if (flow === "log") assert.ok(rec.steps.some(s => s.frame?.length === 2), "a frame inside a frame");
    assert.match(rec.tabs[0].url, flow === "log" ? /\/ws\/\{\{ws\}\}\/home$/ : /\/data$/, "an id in the address is told as one that changes");
  }
});
