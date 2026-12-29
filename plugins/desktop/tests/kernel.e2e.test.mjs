// L2 on a real kernel: the kernel starts the pinned helper (here the Linux build of the same helper, whose default is
// the fake desktop) outside the sandbox because pkm.desktop holds the `desktop` privilege; the plugin talks to it
// through pkm.process; frames reach the model as memory-only blobs and nothing lands in the kernel's blob store.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = needsPkm ? null : simHelper();
const skip = needsPkm || (!bin && "the helper cannot be built here (no cargo)") || (process.platform === "win32" && "Linux harness");
const platform = `${process.platform}-${process.arch}`;

const fakeModel = script => `
const memory = { images: 0, notMemory: 0, calls: 0 };
const id = (messages, name) => {
  const text = messages.filter(m => m.role === "user").map(m => typeof m.content === "string" ? m.content : m.content.find(p => p.type === "text").text).join("\\n");
  return /e\\d+/.exec(text.split("\\n").findLast(l => l.includes('"' + name + '"')))[0];
};
const script = [${script}
  () => ({ name: "done", arguments: { status: "done", summary: "Finished." } }),
];
export default {
  capabilities: {
    "pkm.model": {
      describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
      models: () => ({ models: [{ id: "fake-vision", label: "Fake vision", contextWindow: 128000, maxOutputTokens: 4000, status: "active",
        capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
      chat: async (params, context) => {
        const last = params.messages[params.messages.length - 1];
        for (const p of Array.isArray(last.content) ? last.content : []) if (p.type === "image") {
          memory.images++;
          if (!(await context.blobs.stat(p.image)).memory) memory.notMemory++;
          await context.blobs.bytes(p.image);
        }
        const step = script[memory.calls++] ?? script.at(-1);
        const call = step(params.messages);
        return { model: "fake-vision", text: "", toolCalls: [{ id: "c" + memory.calls, name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls" };
      },
    },
    "pkm.fake-vision": { seen: () => memory },
  },
};`;

function stage(scratch, h, script) {
  const dir = path.join(scratch, "desktop");
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(dir, part), { recursive: true });
  fs.mkdirSync(path.join(dir, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(dir, "bin", platform, "pkm-desktop-helper"));
  fs.chmodSync(path.join(dir, "bin", platform, "pkm-desktop-helper"), 0o755);
  const file = path.join(dir, "pkm-plugin.json");
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  fs.writeFileSync(file, JSON.stringify(m, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "dist", "bin", "ui"]);
  const model = path.join(scratch, "fake-vision");
  fs.mkdirSync(model, { recursive: true });
  fs.writeFileSync(path.join(model, "index.mjs"), fakeModel(script));
  fs.writeFileSync(path.join(model, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.fake-vision", name: "Fake vision model",
    description: "Test fixture: a scripted model that sees images.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs",
    provides: { capabilities: { "pkm.model": { major: 1, multi: true }, "pkm.fake-vision": 1 } }, files: {} }, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", model, "."]);
  return { dir, model };
}

const SEND = `
  () => ({ name: "act", arguments: { intent: "Open Outlook", actions: [{ type: "focus_app", app: "outlook" }] } }),
  m => ({ name: "act", arguments: { intent: "Send the reply to Anna", actions: [{ type: "click", element: id(m, "Send") }] } }),
  m => ({ name: "act", arguments: { intent: "Send the reply to Anna", actions: [{ type: "click", element: id(m, "Send") }] } }),`;
const ASK = `
  () => ({ name: "ask_user", arguments: { question: "Which account?", seen: "someone@example.com", choices: ["someone@example.com", "Another one"], about: "account" } }),
  () => ({ name: "handoff", arguments: { kind: "captcha", app: "contoso.com", steps: ["Solve the puzzle"] } }),`;

const files = dir => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { recursive: true }).filter(f => fs.statSync(path.join(dir, String(f))).isFile());

// Each has a kernel of its own, and mostly waits: they run side by side.
describe("on a real kernel", { concurrency: true }, () => {
test("the kernel runs the pinned helper unconfined for pkm.desktop; a granted task sends after the user's yes; frames stay in memory", { skip, timeout: 120_000 }, async t => {
  const h = await kernelHelpers();
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-desktop-e2e-")));
  atEnd(t, () => removeScratch(scratch));
  const root = path.join(scratch, "root");
  const k = h.startKernel(root, ["--test-mode"]);
  atEnd(t, () => k.stop());
  const { dir, model } = stage(scratch, h, SEND);
  await k.call("plugins.install", { path: model, bundled: true });
  await k.call("plugins.install", { path: dir, bundled: true });
  const listed = (await k.call("plugins.list")).plugins.find(p => p.id === "pkm.desktop");
  assert.deepEqual(listed.grantedPrivileges.sort(), ["approvals", "desktop", "process"]);

  const call = (method, params) => k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 30_000 });
  const started = await k.call("tools.call", { name: "pkm.desktop/desktop_task", arguments: { goal: "Reply to Anna" } });
  const taskId = (started.structuredContent ?? (started.content ? JSON.parse(started.content[0].text) : started)).taskId;
  assert.ok(taskId, JSON.stringify(started));
  // The user (a local client, as PKM's UI) allows it.
  await call("user.grant", { taskId, decision: "allow" });
  let task;
  for (const end = Date.now() + 60_000; ; await new Promise(r => setTimeout(r, 100))) {
    task = (await call("tasks.get", { taskId })).task;
    if (task.state === "confirm" && task.confirm) await call("user.confirm", { taskId, confirmId: task.confirm.confirmId, decision: "proceed" }).catch(() => undefined);
    if (["done", "failed", "stopped", "denied"].includes(task.state) || Date.now() > end) break;
  }
  assert.equal(task.state, "done", JSON.stringify({ state: task.state, reason: task.reason, steps: task.steps }));
  assert.equal(task.allowed.by, "user:local");
  const send = task.steps.find(s => s.intent === "Send the reply to Anna");
  assert.deepEqual([send.status, send.review.level, send.review.decided], ["completed", "approve", "proceed"]);
  const seen = await k.call("capabilities.call", { capability: "pkm.fake-vision", method: "seen", params: {} });
  assert.ok(seen.images >= 2 && seen.notMemory === 0, JSON.stringify(seen));
  assert.deepEqual(files(path.join(root, ".pkm/kernel/blobs/data")), [], "no frame was written to the blob store");
});

test("a question and a step of the user's in the real Needs You: PKM takes both, an answer there closes the card, the step must be done here", { skip, timeout: 120_000 }, async t => {
  const h = await kernelHelpers();
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-desktop-ask-")));
  atEnd(t, () => removeScratch(scratch));
  const k = h.startKernel(path.join(scratch, "root"), ["--test-mode"]);
  atEnd(t, () => k.stop());
  const { dir, model } = stage(scratch, h, ASK);
  await (await h.firstParty(k, scratch))(path.join(pkmRepo, "plugins/settings"));
  await k.call("plugins.install", { path: model, bundled: true });
  await k.call("plugins.install", { path: dir, bundled: true });
  const desktop = (method, params) => k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 30_000 });
  const attention = (method, params, more = {}) => k.call("capabilities.call", { capability: "pkm.attention", method, params, ...more });
  const started = await k.call("tools.call", { name: "pkm.desktop/desktop_task", arguments: { goal: "Collect the invoices" } });
  const { taskId } = started.structuredContent ?? (started.content ? JSON.parse(started.content[0].text) : started);
  await desktop("user.grant", { taskId, decision: "allow" });
  const item = async kind => {
    for (const end = Date.now() + 30_000; Date.now() < end; await new Promise(r => setTimeout(r, 100))) {
      const found = (await attention("list", { asks: true })).items.find(i => i.owner === "pkm.desktop" && i.ask?.kind === kind);
      if (found) return found;
    }
    assert.fail(`no ${kind} in Needs You: ${JSON.stringify((await desktop("tasks.get", { taskId })).task)}`);
  };
  const respond = (i, action) => attention("respond", { key: i.key, version: i.ask.version, action, requestId: `test-${action}-1` }, { userAction: true });

  const question = await item("question");
  assert.deepEqual([question.requiresAction, question.waiting, question.ask.actions.length], [true, true, 4]);
  assert.equal((await respond(question, "choice-0")).state, "done");
  const step = await item("continue");
  assert.equal(step.ask.actions.find(a => a.id === "done").remote, "computer");
  assert.equal((await respond(step, "done")).state, "done");
  for (const end = Date.now() + 30_000; Date.now() < end && (await desktop("tasks.get", { taskId })).task.state !== "done"; ) await new Promise(r => setTimeout(r, 100));
  assert.equal((await desktop("tasks.get", { taskId })).task.state, "done");
  assert.deepEqual((await attention("list", {})).items.filter(i => i.owner === "pkm.desktop"), []);
});

test("another plugin's task: the kernel's own record of its permission decides; an older PKM knows none, so there nobody may", { skip, timeout: 120_000 }, async t => {
  const h = await kernelHelpers();
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-desktop-asker-")));
  atEnd(t, () => removeScratch(scratch));
  const k = h.startKernel(path.join(scratch, "root"), ["--test-mode"]);
  atEnd(t, () => k.stop());
  const { dir, model } = stage(scratch, h, "");
  await k.call("plugins.install", { path: model, bundled: true });
  await k.call("plugins.install", { path: dir, bundled: true });
  const asker = async (name, privileges) => {
    const plugin = path.join(scratch, name);
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, "index.mjs"), `export default { commands: { call: (p, context) => context.call("pkm.desktop", p.method, p.params).then(value => ({ value }), e => ({ reason: e.reason ?? e.message })) } };`);
    fs.writeFileSync(path.join(plugin, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: `pkm.${name}`, name, description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", privileges,
      requires: { capabilities: { "pkm.desktop": 1 } }, contributes: { commands: [{ id: "call", title: "C" }] }, files: {} }, null, 2));
    execFileSync(process.execPath, [h.pin, "pin", plugin, "."]);
    await k.call("plugins.install", { path: plugin, bundled: true });
    return (method, params = {}) => k.call("commands.invoke", { plugin: `pkm.${name}`, command: "call", args: { method, params } });
  };
  const without = await asker("test-broad", ["tools.invoke", "process"]);
  assert.equal((await without("tasks.start", { goal: "Look" })).reason, "privilege-required");
  const known = await asker("test-asker", ["desktop.tasks"]).catch(error => { assert.match(error.message, /privilege "desktop\.tasks"/); return null; });
  if (!known) return;
  const { taskId } = (await known("tasks.start", { goal: "Look" })).value;
  assert.equal((await without("tasks.get", { taskId })).reason, "not-yours");
  assert.equal((await known("tasks.get", { taskId })).value.task.state, "needs-grant");
  assert.equal((await known("tasks.stop", { taskId })).value.task.state, "stopped");
});
});
