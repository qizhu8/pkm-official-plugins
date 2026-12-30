import { test } from "node:test"; import fs from "node:fs";
import { options, setup, showLog, until } from "./support/recording.mjs";
test("dev", options, async t => {
  const p = await setup(t), { rb, w, me, site, run } = p;
  site.seed = Number(process.env.SEED ?? 1);
  await p.open(site.home);
  console.log("START", JSON.stringify(await rb("record.start", { window: w.windowId, title: "Look at a log" })));
  const job = site.jobs[57].name;
  try { await showLog(p, job); } catch (e) { console.log("USER", e.message); }
  await new Promise(r => setTimeout(r, 900));
  const png = await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(me.tab)); fs.writeFileSync(process.env.OUT + "/bar.png", Buffer.from(png.data, "base64"));
  const { id } = await rb("record.stop"); const rec = await rb("record.get", { id });
  fs.writeFileSync(process.env.OUT + "/rec.json", JSON.stringify(rec, null, 1));
  for (const s of rec.steps) console.log(s.id, s.to - s.from, JSON.stringify(s.do), JSON.stringify(s.target && { r: s.target.role, n: s.target.name, row: s.target.row?.key, col: s.target.row?.column, near: s.target.near, sc: s.target.score, of: s.target.of }), "fr", s.frame?.map(f => f.title ?? f.name ?? f.path).join(">"), "after", JSON.stringify(s.after), s.weak ?? "", s.noPicture ?? "");
  console.log("PARAMS", JSON.stringify(rec.params), JSON.stringify(rec.tabs));
  console.log("DID", JSON.stringify(site.did.at(-1))); site.did.length = 0;
  site.seed = Number(process.env.SEED2 ?? 2); const other = site.jobs[211].name, key = rec.params.find(x => x.example === job)?.key;
  const r = await run({ id, values: { [key]: other } });
  console.log("RUN", JSON.stringify(r.outcome, null, 0)); console.log("DID", JSON.stringify(site.did.at(-1)), "want", other);
  console.log(p.k.stderr().split("\n").filter(l => /realbrowser|error/i.test(l)).slice(-5).join("\n"));
});
