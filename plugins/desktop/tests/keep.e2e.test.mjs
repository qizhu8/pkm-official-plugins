// "Keep in Automation" on a real kernel with PKM's own Workflows: the task becomes a Recipe that passes its checks, and runs from what was proven,
// with one question to him and none to a model. The helper drives its fake desktop.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { nameFor, numberRead, recipeOf } from "../dist/index.js";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`, bin = needsPkm ? null : simHelper();
const skip = needsPkm || !bin && "the helper cannot be built here (no cargo)" || process.platform === "win32" && "Linux harness", GOAL = "In Notepad: write “Buy milk” and below it today's date";
const until = async (what, check, ms = 30_000) => { let last; for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 50))) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) throw new Error(`${what}: ${last ?? "never"}`); } };
const MODEL = `export default { capabilities: { "pkm.model": {
  describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
  models: () => ({ models: [{ id: "m", label: "m", size: "small", contextWindow: 128000, maxOutputTokens: 8000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
  chat: p => { if (JSON.stringify(p.messages).includes("You find the values")) return { model: "m", text: JSON.stringify({ template: "In Notepad: write “{first_line}” and below it today's date", values: { first_line: { value: "Buy milk", says: "First line" } } }), toolCalls: [], finishReason: "stop" };
    return { model: "m", text: JSON.stringify({ parts: [{ name: "Write both lines", do: "typing/type-text", text: ["Buy milk\\n{date}"] }] }), toolCalls: [], finishReason: "stop" }; } } } };`;

test("his words make a name and a Recipe", () => {
  assert.deepEqual(["In Paint: draw a red rectangle and below it a blue line", "用画图画一个红色长方形", "18 % of 2,450"].map(nameFor), ["paint_draw_red_rectangle_below_blue", "task_on_screen", "task_on_screen"]);
  const r = recipeOf(GOAL, "notepad.exe", "x_y");
  assert.deepEqual([r.card.inputs.properties.task.default, r.steps[0].with], [GOAL, { task: "$inputs.task", app: "notepad.exe" }]);
});
test("a number is read as it stands there, with all its digits and the comma of his system", () => {
  const is = (text, point) => { const r = numberRead(text, point); return r && [r.value, ...(r.unit ? [r.unit] : [])]; };
  assert.deepEqual([is("66758.84388878314 mm³", "."), is("66.76 ml", ","), is("2,450", "."), is("2,450", ","), is("1.250,5", "."), is("1,234,567.89", ","), is("−3", "."), is("0,125", "."), is("12 of 14", "."), is("", "."), is("about 5", ".")], [[66758.84388878314, "mm3"], [66.76, "ml"], [2450], [2.45], [1250.5], [1234567.89], [-3], [0.125], null, null, null]);
});
test("with places for other values it takes them by name and brings what was read, and a file by its kind", () => {
  const words = "In FreeCAD: a disc 120 mm wide, saved as C:\\Parts\\disc.FCStd; how large is it?", named = { template: "In FreeCAD: a disc {diameter} mm wide, saved as {file_name}; how large is it?", values: [{ name: "diameter", value: 120, unit: "mm", of: "diameter", says: "Width" }, { name: "file_name", value: "C:\\Parts\\disc.FCStd" }], brings: { name: "volume", of: "volume", says: "Volume" } };
  const { card, steps, result } = recipeOf(words, "freecad.exe", "a_disc", named, "118883.6 mm³");
  assert.deepEqual(steps[0].with, { task: "In FreeCAD: a disc {diameter} mm wide, saved as {file}; how large is it?", app: "freecad.exe", values: { diameter: "$inputs.diameter" }, file: "$inputs.file_name" });
  assert.deepEqual([card.inputs.properties.diameter.default, card.inputs.properties.diameter.unit, card.inputs.properties.file_name.kind, card.output.properties.volume.unit, card.output.properties.file.kind], [120, "mm", "part", "mm3", "part"]);
  assert.deepEqual(result, { summary: "$steps.do.output.summary", volume: "$steps.do.output.value", file: "$steps.do.output.file" });
  // Nothing was read: it does not promise a number.
  assert.deepEqual(Object.keys(recipeOf(words, undefined, "a_disc", named).card.output.properties), ["summary", "file"]);
});
test("a task that was done is kept, and runs again from Automation without a model", { skip, timeout: 120_000 }, async t => {
  const h = await kernelHelpers(), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "keep-e2e-"))), root = path.join(dir, "root"), desktop = path.join(dir, "desktop"), fake = path.join(dir, "model");
  let k;
  atEnd(t, () => removeScratch(dir));
  atEnd(t, () => k?.stop());
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(desktop, part), { recursive: true });
  fs.mkdirSync(path.join(desktop, "bin", platform), { recursive: true });
  // On a desktop where Notepad is there and nothing of his is open.
  fs.copyFileSync(bin, path.join(desktop, "bin", platform, "real"));
  fs.writeFileSync(path.join(desktop, "bin", platform, "pkm-desktop-helper"), `#!/bin/sh\n(echo '{"id":"scene","op":"sim.scene","show":"basics","note":true,"alone":true}'; exec cat) | "$(dirname "$0")/real" "$@"\n`, { mode: 0o755 });
  const file = path.join(desktop, "pkm-plugin.json"), m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  for (const a of m.contributes.automations) delete a.card.runs.platforms;
  fs.writeFileSync(file, JSON.stringify(m));
  execFileSync(process.execPath, [h.pin, "pin", desktop, "dist", "bin", "ui"]);
  fs.mkdirSync(fake); fs.writeFileSync(path.join(fake, "index.mjs"), MODEL);
  fs.writeFileSync(path.join(fake, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.fake-vision", name: "Fake model", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", files: {}, provides: { capabilities: { "pkm.model": { major: 1, multi: true } } } }));
  k = h.startKernel(root, ["--test-mode"]);
  const install = await h.firstParty(k, dir);
  execFileSync(process.execPath, [h.pin, "pin", fake, "index.mjs"]);
  for (const p of ["settings", "workflows"]) await install(path.join(pkmRepo, "plugins", p));
  await install(fake);
  await k.call("plugins.install", { path: desktop, bundled: true });
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, userAction: true, deadlineMs: 60_000 }), au = (method, params) => cap("pkm.workflows", `automations.${method}`, params), now = async () => (await cap("pkm.desktop", "tasks.list")).tasks[0];
  await until("the Action is known", async () => (await au("cards", { names: ["do_in_program"] }))?.cards?.some(c => c?.card?.name === "do_in_program"));
  // The manual as exploring made it.
  const data = await until("the plugin's folder", async () => { await cap("pkm.desktop", "learn.get"); return [path.join(root, ".pkm/plugins/data/pkm.desktop"), ...fs.readdirSync(root, { recursive: true }).filter(p => /pkm\.desktop$/.test(p)).map(p => path.join(root, p))].find(p => fs.existsSync(p) && fs.statSync(p).isDirectory()); });
  fs.mkdirSync(path.join(data, "user-manuals/notepad/_data"), { recursive: true });
  fs.copyFileSync(new URL("./fixtures/notepad-explored.json", import.meta.url), path.join(data, "user-manuals/notepad/_data/desktop.json"));
  const allow = async id => { const x = await until("the card", async () => { const x = await now(); return x?.state === "needs-grant" && !x.thinks && x.id !== id && x; }); await cap("pkm.desktop", "user.grant", { taskId: x.id, decision: "allow" }); return x.id; };
  const over = id => until("it is over", async () => { const x = await now(); return x.id === id && ["done", "failed", "stopped"].includes(x.state) && x; });

  await cap("pkm.desktop", "user.start", { goal: GOAL });
  const first = await over(await allow());
  assert.deepEqual([first.state, first.keeps, first.usage.calls], ["done", true, 1], JSON.stringify([first.result?.summary, first.trail, JSON.parse((await cap("pkm.desktop", "loop.copy").catch(e => ({ text: JSON.stringify(e.message) }))).text)]).slice(0, 2500));
  const { name } = await cap("pkm.desktop", "task.keep", { taskId: first.id });
  assert.equal((await cap("pkm.desktop", "task.keep", { taskId: first.id })).name, name, "once");
  const kept = await au("read", { name });
  assert.deepEqual([name, kept.draft, kept.problems], ["notepad_write_buy_milk_below_todays", null, []], JSON.stringify(kept.problems));
  // With a PKM that knows how, the words have a place for another first line.
  if (await cap("pkm.workflows", "automations.values", { words: GOAL }).then(() => true, () => false)) assert.deepEqual([kept.automation.card.inputs.properties.first_line?.default, kept.automation.steps[0].with], ["Buy milk", { task: "In Notepad: write “{first_line}” and below it today's date", values: { first_line: "$inputs.first_line" } }]);
  await au("allow", { name: "do_in_program", fingerprint: (await au("read", { name: "do_in_program" })).fingerprint, always: true }).catch(() => undefined);
  const { run } = await au("call", { name, inputs: {}, wait: 0 });
  const id = await allow(first.id).catch(async e => { throw new Error(`${e.message} ${JSON.stringify(await au("get", { run })).slice(0, 1200)}`); }), again = await over(id), r = await au("wait", { run, seconds: 20 });
  assert.deepEqual([again.state, r.status, r.output?.summary, again.usage.calls], ["done", "done", "Done.", 0], JSON.stringify(r).slice(0, 900));
});
