// The kernel's permission for a whole job (kernel 0.4.0): one request with its lines, a review before each submit that Needs You
// shows too, and the user's click on this plugin's own card as the answer. With an older kernel there is nothing to test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, removeScratch } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [major, minor] = (() => { try { return execFileSync(process.env.PKM_KERNEL ?? "", ["--version"], { encoding: "utf8" }).match(/\d+/g).map(Number); } catch { return [0, 0]; } })();
const bin = needsPkm ? null : simHelper();
const skip = needsPkm || (!bin && "no cargo") || (process.platform === "win32" && "Linux harness") || (major === 0 && minor < 4 && "needs kernel 0.4.0 (PKM_KERNEL)");
const platform = `${process.platform}-${process.arch}`;

/** The fake desktop's helper, and a user in front of it who clicks: `answers` in order, on each card that asks. */
const helper = answers => `#!${process.execPath}
import { spawn } from "node:child_process";
import * as rl from "node:readline";
const answers = ${JSON.stringify(answers)};
const h = spawn(${JSON.stringify(bin)}, ["--backend", "sim"], { stdio: ["pipe", "pipe", "inherit"] });
let n = 0;
rl.createInterface({ input: process.stdin }).on("line", l => {
  h.stdin.write(l + "\\n");
  const m = JSON.parse(l);
  if (m.op === "card" && ["grant", "approve"].includes(m.kind)) { const button = answers.shift(); if (button) setTimeout(() => h.stdin.write(JSON.stringify({ id: "user" + ++n, op: "sim.physical", kind: "card", card: m.card, button }) + "\\n"), 150); }
}).on("close", () => h.stdin.end());
rl.createInterface({ input: h.stdout }).on("line", l => { if (!/"id":"user/.test(l)) process.stdout.write(l + "\\n"); });
h.on("exit", c => process.exit(c ?? 0));
`;
const BROWSER = uses => `
let asker; let value = "", said = "ready"; const sent = [], used = [];
export default { capabilities: { "pkm.realbrowser.job": {
  windows: () => ({ windows: [{ window: "w", browser: "Work", title: "Tool", pid: 1, tabs: [{ tab: "a", url: "https://tool.example/", title: "Tool" }] }] }),
  begin: async (p, ctx) => { asker = (await ctx.call("pkm.permissions", "task.asker", {})).asker; return {}; }, allow: () => ({}), renew: () => ({ tabs: [{ tab: "t", state: "ok" }] }), resume: () => ({}), end: () => ({}), blind: () => ({ windows: [] }), wait: () => ({ status: "ok", changed: true }),
  open: () => { value = ""; return { status: "ok", tab: "t" }; },
  see: () => ({ status: "ok", url: "https://tool.example/", title: "Tool", text: said, elements: [{ ref: "n", role: "textbox", name: "Name", value }, { ref: "s", role: "button", name: "Submit" }] }),
  do: async (p, ctx) => { if (p.reviewed && ${uses}) used.push((await ctx.call("pkm.authorize", "check", { action: "realbrowser.submit", resource: "tool.example", arguments: { url: "https://tool.example/", actions: [{ kind: "submit", label: "Submit" }], values: p.reviewed.shown }, asker, approval: p.reviewed.approval })).decision); const a = p.actions[0]; if (a.type === "fill") value = a.text; else { sent.push(value); said = "sent " + value; } return { status: "ok", results: [{ status: "done", sent: "yes" }] }; } },
  "pkm.test-sent": { sent: () => ({ sent, used }) } } };`;

// `uses`: Real Browser uses up each yes, as it should. If it does not, a yes to one must not count for the next all the same.
for (const [where, uses] of [["in PKM", true], ["in PKM", false], ["on the screen", true]]) test(`a job with its lines, allowed ${where}${uses ? "" : " (Real Browser does not use up the yes)"}; each review is a request of the kernel, answered by the click on the card; the rest needs no question`, { skip, timeout: 60_000 }, async t => {
  const h = await kernelHelpers(), scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-desktop-consent-")));
  t.after(() => removeScratch(scratch));
  const k = h.startKernel(path.join(scratch, "root"), ["--test-mode"]);
  t.after(() => k.stop());
  const dir = path.join(scratch, "desktop"), browser = path.join(scratch, "browser");
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(dir, part), { recursive: true });
  fs.mkdirSync(path.join(dir, "bin", platform), { recursive: true });
  fs.writeFileSync(path.join(dir, "bin", platform, "pkm-desktop-helper"), helper([where === "on the screen" ? "allow" : null, "proceed", "no", "rest"]), { mode: 0o755 });
  const m = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  // Declared with the PKM that knows it.
  m.privileges = [...new Set([...m.privileges, "approvals.screen"])];
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify(m, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "dist", "bin", "ui"]);
  fs.mkdirSync(browser);
  fs.writeFileSync(path.join(browser, "index.mjs"), BROWSER(uses));
  fs.writeFileSync(path.join(browser, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.realbrowser", name: "Real Browser", description: "stand-in", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", provides: { capabilities: { "pkm.realbrowser.job": 1, "pkm.test-sent": 1 } }, requires: { capabilities: { "pkm.permissions": 1, "pkm.authorize": 1 } }, files: {} }));
  execFileSync(process.execPath, [h.pin, "pin", browser, "."]);
  for (const d of [browser, dir]) await k.call("plugins.install", { path: d, bundled: true });

  const names = ["a", "b", "c", "d", "e"], agent = "mcp:external/copilot:s1";
  const started = await k.call("tools.call", { name: "pkm.desktop/desktop_task", actor: agent, arguments: { goal: "Send the names", web: { url: "https://tool.example/" }, job: { title: "Names", rows: names.map(name => ({ name })),
    steps: [{ do: "open", url: "https://tool.example/" }, { do: "fill", name: "Name", with: "{name}" }, { do: "submit", name: "Submit", then: "sent {name}", shows: [{ label: "Name", name: "Name", is: "{name}" }] }] } } });
  const { taskId } = started.structuredContent ?? (started.content ? JSON.parse(started.content[0].text) : started);
  if (where === "in PKM") {
    let ask;
    for (let i = 0; i < 100 && !ask; i++, await new Promise(r => setTimeout(r, 50))) ask = (await k.call("approvals.list", { state: "pending" })).approvals.find(a => a.owner === "pkm.desktop");
    await k.call("approvals.decide", { id: ask.id, version: ask.version, decision: "approve", grant: "job" });
  }
  let task;
  for (const end = Date.now() + 40_000; ; await new Promise(r => setTimeout(r, 100))) {
    ({ task } = await k.call("capabilities.call", { capability: "pkm.desktop", method: "tasks.get", params: { taskId } }));
    if (["done", "failed", "stopped", "denied"].includes(task.state) || Date.now() > end) break;
  }
  assert.equal(task.state, "done", JSON.stringify([task.reason, task.steps.at(-1)]));
  assert.deepEqual(task.job.items.map(i => i.state), ["done", "failed", "done", "done", "done"], JSON.stringify([task.job.items, task.steps.filter(s => s.review)]));
  const { sent, used } = await k.call("capabilities.call", { capability: "pkm.test-sent", method: "sent", params: {} });
  assert.deepEqual(sent, ["a", "c", "d", "e"]);
  const { approvals } = await k.call("approvals.list", {});
  const mine = approvals.filter(a => a.owner === "pkm.desktop").sort((a, b) => a.createdAt - b.createdAt);
  const states = mine.map(a => [a.detail.kind === "review" ? "review" : "job", a.state, a.decidedBy?.split(":")[0]]);
  if (uses) assert.deepEqual(states.slice(1, 3), [["review", "approved", "screen"], ["review", "denied", "screen"]]);
  assert.deepEqual(mine[1].detail.values, [{ label: "Name", value: "a" }]);
  // Allowed in PKM the kernel holds the job: it counts the submits, and nothing is asked for the rest. (An early 0.4.0 does not take that answer from a card.)
  if (states[0][1] === "approved" && uses) assert.deepEqual([states[0].slice(0, 2), states.length, states[3], used, mine[1].consumed], [["job", "approved"], 4, ["review", "approved", "screen"], ["allow", "allow", "allow", "allow"], true]);
});
