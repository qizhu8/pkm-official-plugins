// The core on a real PKM kernel with `pkm.needs` (PKM_REPO: a built checkout that has it): requests of another plugin
// become cards, a tap decides the real approval and answers the real question once, and what the user did on the computer
// is found out. Only the way to Teams is missing: the cards are kept in memory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = needsPkm || (!fs.existsSync(path.join(pkmRepo, "framework/kernel/src/needs.rs")) && "needs a PKM with pkm.needs")
  || (!fs.existsSync(path.join(here, "dist/core.js")) && "build the plugin first");
const ME = { tenantId: "t-1", objectId: "o-1" };

function plugin(dir, h, manifest, code) {
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(here, "dist/core.js"), path.join(dir, "core.js"));
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", ...manifest, files: {} }, null, 2));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "index.js"), code);
  execFileSync(process.execPath, [h.pin, "pin", dir, "."]);
  return dir;
}

test("requests become cards and taps decide them, on a real kernel", { skip, timeout: 120_000 }, async t => {
  const h = await kernelHelpers(), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "kernel-")));
  t.after(() => removeScratch(scratch));
  const k = await h.startSocketKernel(path.join(scratch, "root"));
  t.after(() => k.stop());
  const install = await h.firstParty(k, scratch);
  await install(path.join(pkmRepo, "plugins/settings"));
  await install(plugin(path.join(scratch, "asker"), h, { id: "pkm.test-asker", name: "Asker", privileges: ["approvals"], provides: { capabilities: { "pkm.attention.owner": { major: 1, multi: true } } },
    requires: { capabilities: { "pkm.attention": 1, "pkm.approvals": 1 } }, contributes: { commands: ["approval", "question", "answers"].map(id => ({ id, title: id })), views: [{ id: "main", title: "Main", location: "main", entry: "index.js" }] } }, `
    const got = [];
    export default { capabilities: { "pkm.attention.owner": { respond: a => { got.push([a.action, a.text, a.from.name]); return { state: "done" }; } } }, commands: { answers: () => got,
      approval: (p, context) => context.call("pkm.approvals", "request", p),
      question: (p, context) => context.call("pkm.attention", "raise", { item: { key: "pkm.test-asker/q", view: "pkm.test-asker/main", severity: "warn", reason: "Waiting", requiresAction: true, ask: { kind: "question", title: "Which folder?",
        essence: "Which folder?", from: { name: "Asker" }, actions: [{ id: "answer", label: "Answer", style: "plain", remote: "tap", input: { kind: "text", label: "Your answer", required: true } }] } } }) } };`));
  await install(plugin(path.join(scratch, "teams"), h, { id: "pkm.test-teams", name: "Teams", privileges: ["needs.answer"], requires: { capabilities: { "pkm.needs": 1 } },
    contributes: { commands: ["sync", "tap"].map(id => ({ id, title: id })) } }, `
    import { AsyncLocalStorage } from "node:async_hooks";
    import { Answers, cardOf } from "./core.js";
    const outside = AsyncLocalStorage.snapshot(), cards = {};
    let answers;
    const of = context => answers ??= new Answers({ store: context.store, owner: async () => (${JSON.stringify(ME)}),
      needs: { list: p => context.call("pkm.needs", "list", p), answer: p => context.call("pkm.needs", "answer", p) },
      cards: { post: async (id, request) => { cards[id] = { key: request.key, card: cardOf(id, request) }; }, close: async (id, result) => { cards[id].result = result.text; } } });
    export default { commands: { sync: (_p, context) => outside(() => of(context).sync()).then(() => cards), tap: (p, context) => outside(() => of(context).answer(p)) } };`));
  const run = (plugin, command, args = {}) => k.call("commands.invoke", { plugin: `pkm.test-${plugin}`, command, args });
  const ask = more => run("asker", "approval", { title: "Send the report", action: "outbound.send", detail: { kind: "send", to: "team@example.com" }, ...more });

  const [first, second, here_] = [await ask({ allowRemote: true }), await ask({ allowRemote: true }), await ask({})];
  await run("asker", "question");
  let cards = Object.entries(await run("teams", "sync"));
  const cardFor = key => cards.find(([, c]) => c.key === key);
  assert.equal(cards.length, 4);
  assert.deepEqual(cardFor(`approval:${first.id}`)[1].card.actions.map(a => a.title), ["Allow once", "Don't allow", "Don't allow, and say why"]);
  assert.equal(cardFor(`approval:${here_.id}`)[1].card.actions, undefined, "for the computer only");

  const tap = (key, choice, text) => run("teams", "tap", { card: cardFor(key)[0], choice, text, by: ME });
  assert.deepEqual((await run("teams", "tap", { card: cardFor(`approval:${first.id}`)[0], choice: "approve", by: { ...ME, objectId: "someone" } })), { applied: false });
  assert.equal((await tap(`approval:${first.id}`, "approve")).applied, true);
  assert.equal((await tap(`approval:${first.id}`, "deny")).applied, false);
  assert.equal((await tap("pkm.test-asker/q", "answer", "notes")).result.text, "Answered");
  assert.deepEqual(await run("asker", "answers"), [["answer", "notes", "Teams"]]);
  const decided = await k.call("approvals.get", { id: first.id });
  assert.deepEqual([decided.state, decided.decidedByName], ["approved", "Teams"]);

  await k.call("approvals.decide", { id: second.id, decision: "deny" });
  assert.equal((await tap(`approval:${second.id}`, "approve")).result.text, "Already answered on your computer: not allowed");
  assert.equal((await k.call("approvals.get", { id: second.id })).state, "denied");
  await k.call("approvals.decide", { id: here_.id, decision: "approve" });
  cards = Object.entries(await run("teams", "sync"));
  assert.equal(cards.length, 4, "no second card for anything");
  assert.equal(cardFor(`approval:${here_.id}`)[1].result, "Already answered on your computer: allowed");
});
