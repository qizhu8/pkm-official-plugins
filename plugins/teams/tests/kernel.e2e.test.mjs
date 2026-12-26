// The built plugin on a real PKM kernel with `pkm.needs` (PKM_REPO: a built checkout that has it), in its sandbox, with a
// fake flow that watches the folder: the plugin sees the OneDrive folder only after the user allowed it; requests of
// another plugin become card files; taps decide the real approval and answer the real question once; what only the
// computer may allow has no button, and a forged answer for it is refused by PKM. Takes about a minute (cards wait 30 s).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { fakeFlow, OTHER } from "./support/flow.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = needsPkm || (!fs.existsSync(path.join(pkmRepo, "framework/kernel/src/needs.rs")) && "needs a PKM with pkm.needs") || (!fs.existsSync(path.join(here, "dist/index.js")) && "build the plugin first");
const until = async (what, check, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 200)); } };

function asker(dir, h) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.test-asker", name: "Asker", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs",
    privileges: ["approvals"], provides: { capabilities: { "pkm.attention.owner": { major: 1, multi: true } } }, requires: { capabilities: { "pkm.attention": 1, "pkm.approvals": 1 } },
    contributes: { commands: ["approval", "question", "answers"].map(id => ({ id, title: id })), views: [{ id: "main", title: "Main", location: "main", entry: "index.mjs" }] }, files: {} }, null, 2));
  fs.writeFileSync(path.join(dir, "index.mjs"), `
    const got = [];
    export default { capabilities: { "pkm.attention.owner": { respond: a => { got.push([a.action, a.text, a.from.name]); return { state: "done" }; } } }, commands: { answers: () => got,
      approval: (p, context) => context.call("pkm.approvals", "request", p),
      question: (p, context) => context.call("pkm.attention", "raise", { item: { key: "pkm.test-asker/q", view: "pkm.test-asker/main", severity: "warn", reason: "Waiting", requiresAction: true, ask: { kind: "question", title: "Which folder?",
        essence: "Which folder?", from: { name: "Asker" }, actions: [{ id: "answer", label: "Answer", style: "plain", remote: "tap", input: { kind: "text", label: "Your answer", required: true } }] } } }) } };`);
  execFileSync(process.execPath, [h.pin, "pin", dir, "."]);
  return dir;
}

test("cards and answers through a folder, on a real kernel and in its sandbox", { skip, timeout: 240_000 }, async t => {
  const h = await kernelHelpers(), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "kernel-"))), folder = path.join(scratch, "OneDrive - Contoso/PKM cards");
  fs.mkdirSync(folder, { recursive: true });
  t.after(() => removeScratch(scratch));
  const k = await h.startSocketKernel(path.join(scratch, "root"));
  t.after(() => k.stop());
  const install = await h.firstParty(k, scratch);
  await install(path.join(pkmRepo, "plugins/settings"));
  await install(asker(path.join(scratch, "asker"), h));
  await install(here);
  const teams = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.teams", method, params, deadlineMs: 60_000 });
  const run = (command, args = {}) => k.call("commands.invoke", { plugin: "pkm.test-asker", command, args });
  const ask = more => run("approval", { title: "Send the report", action: "outbound.send", detail: { kind: "send", to: "team@example.com" }, ...more });
  const flow = fakeFlow(folder), card = words => flow.poll().chat.find(c => flow.words(c).includes(words));

  const asked = await teams("prepare", { folder, email: "yuwang8@contoso.com" });
  assert.equal(asked.ready, false);
  assert.deepEqual(fs.readdirSync(folder), [], "nothing happens in the folder before the user allows it");
  await k.call("approvals.decide", { id: asked.approval, decision: "approve" });
  assert.equal((await teams("prepare", { folder, email: "yuwang8@contoso.com" })).ready, true);
  await teams("test");
  flow.tap(flow.poll().chat[0], "It works");
  await until("pairing", async () => (await teams("state")).status === "on");

  const [open, here_, lasting] = [await ask({ allowRemote: true }), await ask({ title: "Only here" }), await ask({ title: "Lasting", action: "permissions.network", allowRemote: true })];
  await run("question");
  await until("cards", () => flow.poll().chat.length === 5);
  assert.ok(flow.words(card("team@example.com")).includes("Allow once"));
  for (const words of ["Only here", "Lasting"]) assert.deepEqual([card(words).card.actions, flow.words(card(words)).includes("in PKM on your computer")], [undefined, true]);

  const forged = c => flow.output({ pkmCard: c.name.slice(0, 32), pkmChoice: "approve" });
  flow.write(forged(card("Only here")));
  flow.write(forged(card("Lasting")));
  flow.write(flow.output({ pkmCard: card("team@example.com").name.slice(0, 32), pkmChoice: "approve" }, OTHER));
  await until("the end of the forged answers", () => !flow.files("Answers").length);
  const states = async () => Promise.all([open, here_, lasting].map(async a => (await k.call("approvals.get", { id: a.id })).state));
  assert.deepEqual(await states(), ["pending", "pending", "pending"]);

  flow.tap(card("team@example.com"), "Allow once");
  flow.tap(card("Which folder?"), "Answer", { text: "notes" });
  await until("the decision", async () => (await states())[0] === "approved" && (await run("answers")).length);
  assert.deepEqual([await states(), await run("answers"), (await k.call("approvals.get", { id: open.id })).decidedByName], [["approved", "pending", "pending"], [["answer", "notes", "Teams"]], "Teams"]);
  await k.call("approvals.decide", { id: here_.id, decision: "deny" });
  await k.call("approvals.decide", { id: lasting.id, decision: "deny" });
  await until("clean folders", () => !flow.files("Requests").length && !flow.files("Answers").length);
  assert.equal(flow.poll().chat.length, 5, "no second card for anything");
});
