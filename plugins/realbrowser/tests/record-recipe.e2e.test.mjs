// What he showed once as a Recipe of PKM: private from its first moment, its inputs found by what he typed and chose, run by PKM's own Automation with other
// values, checked by what really happened in the page, without a model. It stops where something is his, and goes on there.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { corePluginDir, firstParty } from "./support/kernel.mjs";
import { addItem, options, PASSWORD, setup, showLog, until } from "./support/recording.mjs";

/** A PKM with Automation, and the user in front of his browser. */
async function begin(t) {
  const p = await setup(t);
  if (!p) return null;
  const install = await firstParty(p.k, p.scratch);
  for (const n of ["settings", "knowledge", "links", "data", "workflows"]) await install(corePluginDir(n));
  const au = (method, params = {}) => p.k.call("capabilities.call", { capability: "pkm.workflows", method: `automations.${method}`, params, userAction: true, deadlineMs: 60_000 });
  const over = run => until(async () => { const r = await au("wait", { run, seconds: 5 }); return !["waiting", "running"].includes(r.status) && r; }, "the Recipe ended", 110_000);
  return { ...p, au, over };
}
/** Private: in the browser's own folder and in his own automations, and nowhere else; gone with the browser. */
async function privately({ k, rb, id }, names, secret) {
  const files = fs.readdirSync(k.root, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)), shown = files.filter(f => f.endsWith("recording.json"));
  assert.equal(shown.length, 1);
  assert.ok(shown[0].includes(path.join("identities", id, "shown")));
  assert.equal((fs.statSync(shown[0]).mode & 0o777).toString(8), "600");
  assert.equal(JSON.parse(fs.readFileSync(shown[0], "utf8")).privacy, "private");
  const privacy = await k.call("capabilities.call", { capability: "pkm.knowledge", method: "privacy.get", params: {} });
  assert.deepEqual((privacy.shared?.automations ?? []).filter(n => names.includes(n)), []);
  if (secret) for (const f of files) if (fs.statSync(f).size < 5e6 && !/[\\/]profile[\\/]/.test(f)) assert.ok(!fs.readFileSync(f).includes(secret), `the password is in ${f}`);
  await until(async () => { await rb("identities.delete", { id }); return true; }, "deleted", 40_000); // (one that is just opening says so, and is asked again)
  assert.ok(!fs.existsSync(shown[0]), "gone with the browser");
}

describe("his steps as a Recipe", { concurrency: true }, () => {
test("one he only looks at: kept with its input, run by Automation with another value, stopped where something is not there, kept again as the next version", options, async t => {
  const p = await begin(t);
  if (!p) return;
  const { rb, k, site, w, au, over } = p;
  const [a, b] = [site.jobs[57].name, site.jobs[211].name];
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "Look at a log" });
  await showLog(p, a);
  await until(() => site.did.some(x => x.lines === "Last 100 lines" && x.wrap && x.job === a), "what he did himself");
  let { id } = await rb("record.stop"), rec = await rb("record.get", { id });
  const job = rec.params.find(x => x.example === a);
  assert.deepEqual([job.ask, rec.params.filter(x => x.ask).length >= 1, rec.params.some(x => x.from === "address" && x.ask)], [true, true, false]);
  // He calls it by his own word, says what stays the same, and writes why at a step.
  rec = await rb("record.input", { id, was: job.was, name: "Job" });
  for (const x of rec.params.filter(x => x.ask && x.key !== "Job")) rec = await rb("record.input", { id, was: x.was, ask: false });
  rec = await rb("record.note", { id, step: rec.steps[2].id, text: "$open the job you look for" });
  assert.ok(rec.steps.some(s => s.do.action?.text === "{{Job}}") && rec.steps.some(s => s.target?.row?.key === "{{Job}}" || s.target?.name === "{{Job}}"));
  const made = await rb("record.recipe", { id, says: rec.steps.map((_, i) => `Do ${i + 1}`) });
  assert.deepEqual([made.name, made.draft, made.inputs], ["look_at_a_log", false, { Job: "job" }], JSON.stringify(made.problems));
  const kept = await au("read", { name: made.name }), file = path.join(k.root, "automations", made.name, "automation.json"), step = kept.automation.steps[0];
  assert.deepEqual([kept.shared, kept.automation.card.effects, Object.keys(kept.automation.card.inputs.properties), step.with.values], [false, ["write-local"], ["job"], { job: "$inputs.job" }]);
  assert.match(step.with.steps[2].note, /open the job you look for$/);
  assert.ok(!fs.readFileSync(file, "utf8").includes(".jpg"), "no picture goes with it");

  site.seed = 9; site.did.length = 0;
  const first = await au("call", { wait: 0, name: made.name, inputs: { job: b } }), done = await over(first.run);
  assert.deepEqual([done.status, site.did.at(-1).job, site.did.at(-1).lines], ["done", b, "Last 100 lines"], JSON.stringify(done));
  assert.ok(done.output.address.startsWith(site.url) && done.output.seen, JSON.stringify(done.output));
  assert.equal(done.tokens ?? 0, 0, "no model");
  // Not there: it stops at that step and never says that it is done.
  const none = await over((await au("call", { wait: 0, name: made.name, inputs: { job: "nothing-like-it" } })).run);
  assert.deepEqual([none.status, none.failed.code], ["failed", "changed"], JSON.stringify(none));
  assert.match(none.failed.message, /^Step 3 of \d+, “Do 3”/);
  assert.deepEqual(none.next.map(x => [x.choice, x.with.from]), [["go-on", 3], ["did-it", 4]], "what he can do now");

  // By hand only it is his: not opened again behind his back, and said in words.
  await rb("byhand", { identity: p.id });
  const hand = await over((await au("call", { wait: 0, name: made.name, inputs: { job: b } })).run);
  assert.deepEqual([hand.status, hand.failed.code, !!(await rb("state")).identities[0].byHand], ["failed", "permission", true], JSON.stringify(hand));
  assert.match(hand.failed.message, /by hand only/);

  // Changed and kept again: the next version of the same one.
  await rb("record.step.remove", { id, step: rec.steps.at(-1).id });
  assert.equal((await rb("record.recipe", { id, says: [] })).name, made.name);
  assert.equal((await au("read", { name: made.name })).automation.card.version, "1.1");
  await privately(p, [made.name]);
});

test("one that saves, with a password among its fields: he enters it, it goes on there, and asks before it saves", options, async t => {
  const p = await begin(t);
  if (!p) return;
  const { rb, k, me, site, w, au, over } = p;
  await p.open(`${site.url}/data`);
  await rb("record.start", { window: w.windowId, title: "新建设备" });
  await addItem(p, { db: "People", container: "devices", id: "lamp-1", owner: site.items[1].owner, note: "first of many" });
  await until(() => site.did.some(d => d.saved?.id === "lamp-1"), "saved by him");
  const { id } = await rb("record.stop"), rec = await rb("record.get", { id });
  const item = await rb("record.recipe", { id, says: [] }), text = fs.readFileSync(path.join(k.root, "automations", item.name, "automation.json"), "utf8"), card = JSON.parse(text).card;
  assert.deepEqual([item.draft, card.title.en, card.effects.includes("send")], [false, "新建设备", true], JSON.stringify([item, card.effects]));
  assert.ok(!text.includes(PASSWORD));
  site.did.length = 0;
  const input = Object.entries(item.inputs), key = e => input.find(([name]) => rec.params.find(x => x.key === name).example === e)[1];
  const inputs = { ...card.examples[0].inputs, [key("lamp-1")]: "clock-2" }, run = await au("call", { wait: 0, name: item.name, inputs });
  const stop = await over(run.run);
  assert.deepEqual([stop.status, stop.failed.code], ["failed", "permission"], JSON.stringify(stop));
  assert.match(stop.failed.message, /password|yourself|enter/i);
  me.tab = (await rb("state")).windows[0].tabs.find(x => x.active).targetId; // it runs in a tab of its own, in front
  await me.enter("access key", "mine-now-22");
  await au("resume", { run: run.run, with: stop.next[0].with });
  // Before it saves he is asked, each time.
  const asked = await until(async () => (await k.call("approvals.list", { state: "pending" })).approvals?.find(x => /Save/.test(JSON.stringify(x))), "asked before it saves", 60_000);
  assert.equal(site.did.filter(d => d.saved).length, 0);
  await k.call("approvals.decide", { id: asked.id, decision: "approve" });
  const end = await over(run.run);
  assert.deepEqual([end.status, site.did.at(-1).saved?.id, site.did.at(-1).saved?.key], ["done", "clock-2", "mine-now-22"], JSON.stringify(end));
  await privately(p, [item.name], PASSWORD);
});
});
