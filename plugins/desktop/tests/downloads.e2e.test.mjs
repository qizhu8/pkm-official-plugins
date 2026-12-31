// Files a table job saves, with the real Real Browser (PKM_REALBROWSER) in a real Chromium on a real kernel: a list of finished tasks,
// a menu with dangerous entries, a dialog with options, and downloads as they come in life (support/upload-tool.mjs).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";
import { FINISHED, finishedTool, saveSteps } from "./support/upload-tool.mjs";

const real = process.env.PKM_REALBROWSER, here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`;
const support = name => import(pathToFileURL(path.join(real, "tests/support", `${name}.mjs`)).href), engine = real ? await (await support("engine")).cachedEngine() : null, bin = needsPkm || !real ? null : simHelper();
const skip = needsPkm || !real && "needs Real Browser: set PKM_REALBROWSER to its built folder" || !engine.executable && engine.reason || !bin && "no cargo";
const wait = ms => new Promise(r => setTimeout(r, ms));
const day = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());

/** As a model does it that would also mark the task: it is told that this is not done here. */
const MODEL = `
const web = (intent, steps) => ({ name: "web", arguments: { intent, steps } });
export default { capabilities: { "pkm.model": {
  describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
  models: () => ({ models: [{ id: "m", label: "Fake", contextWindow: 128000, maxOutputTokens: 4000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
  chat: p => {
    const n = p.messages.filter(m => m.role === "assistant").length, call = [web("Open the menu", [{ do: "click", name: "Actions", in: "{task}" }]), web("Mark it", [{ do: "click", name: "Mark as completed" }]),
      web("Open the options", [{ do: "click", name: "Download results - Advanced" }, { do: "expect", text: "{name}" }]), web("Save the file", [{ do: "download", name: "Download", in: "dialog Download results", after: "Lines in the file:" }])][Math.min(n, 3)];
    return { model: "m", text: "", toolCalls: [{ id: "c" + Math.random(), name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls" };
  } } } };`;

async function begin(t, tasks, more) {
  const { startKernel, firstParty, scratchDir } = await support("kernel"), h = await kernelHelpers(), scratch = fs.realpathSync(scratchDir("dl-"));
  let tool, k;
  atEnd(t, async () => { await k?.stop().catch(() => undefined); tool?.server.closeAllConnections(); tool?.server.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  tool = await finishedTool(http.createServer, tasks, more);
  const url = `http://127.0.0.1:${tool.port}/finished`, out = path.join(scratch, "Out"), dir = path.join(scratch, "desktop");
  k = await startKernel(path.join(scratch, "root"));
  const install = await firstParty(k, scratch);
  await install(real);
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(dir, part), { recursive: true });
  fs.mkdirSync(path.join(dir, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(dir, "bin", platform, "pkm-desktop-helper"));
  const m = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify(m, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "dist", "bin", "ui"]);
  await k.call("plugins.install", { path: dir, bundled: true });
  const fake = path.join(scratch, "model");
  fs.mkdirSync(fake);
  fs.writeFileSync(path.join(fake, "index.mjs"), MODEL);
  fs.writeFileSync(path.join(fake, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.fake-vision", name: "Fake model", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", files: {}, provides: { capabilities: { "pkm.model": { major: 1, multi: true } } } }));
  execFileSync(process.execPath, [h.pin, "pin", fake, "."]);
  await install(fake);
  const call = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 90_000 }), desktop = (method, params) => call("pkm.desktop", method, params);
  const identity = await call("pkm.realbrowser", "identities.create", { name: "Office", engine: "system", systemBrowser: engine.executable });
  await call("pkm.realbrowser", "launch", { identity: identity.id, headless: true, url });
  const task = async id => (await desktop("tasks.get", { taskId: id })).task, seen = new Set();
  const until = async (id, so, ms = 90_000) => { for (const end = Date.now() + ms; ; await wait(60)) { const x = await task(id); if (so(x)) return x; if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify([x.state, x.reason, x.request, x.waiting, x.job?.items, x.steps.at(-1)])}`); } };
  const fresh = x => x.request && !seen.has(x.request.id) || x.state === "confirm" && x.confirm && !seen.has(x.confirm.confirmId);
  return { tool, url, out, tasks, task, until, desktop,
    start: async (rows = tasks.map(x => ({ name: x.name, task: x.id })), save = { folder: out, names: "{name}_{date}.tsv" }, steps = saveSteps(url)) => {
      const r = await k.call("tools.call", { name: "pkm.desktop/desktop_task", actor: "mcp:external/copilot:s1", arguments: { goal: "Save the results", web: { url, browser: "Office" }, job: { title: "March results", rows, ...(steps ? { steps } : {}), save } } });
      const { taskId } = r.structuredContent ?? (r.content ? JSON.parse(r.content[0].text) : r);
      assert.ok(taskId, JSON.stringify(r));
      await desktop("user.grant", { taskId, decision: "allow" });
      return taskId;
    },
    /** It ended, or asks something new. */
    end: id => until(id, x => x.endedAt || fresh(x), 200_000),
    /** The next question, answered: a number is a choice, a text his own words. */
    asked: async (id, answer) => {
      const x = await until(id, x => x.endedAt || fresh(x));
      assert.ok(x.request, JSON.stringify([x.state, x.reason, x.result, x.confirm, x.steps.at(-1)]));
      seen.add(x.request.id);
      await desktop("user.answer", { taskId: id, requestId: x.request.id, ...(typeof answer === "number" ? { action: `choice-${answer}` } : { action: "text", text: answer }) });
      return x.request;
    },
    review: async (id, decision = "proceed") => {
      const x = await until(id, x => x.endedAt || fresh(x));
      assert.equal(x.state, "confirm", JSON.stringify([x.reason, x.request, x.result, x.steps.at(-1)]));
      seen.add(x.confirm.confirmId);
      await desktop("user.confirm", { taskId: id, confirmId: x.confirm.confirmId, decision });
      return x.confirm;
    },
    files: () => fs.existsSync(out) ? Object.fromEntries(fs.readdirSync(out).toSorted().map(n => [n, fs.readFileSync(path.join(out, n), "utf8").split("\n").length - 1])) : {} };
}

describe("files a job saves", { concurrency: 3 }, () => {
test("he is asked where and under which names, sees the first three and the options once; then each file is there, complete, and nothing in the tool is changed", { skip, timeout: 170_000 }, async t => {
  const env = await begin(t, [FINISHED[0], { ...FINISHED[1], how: "slow" }, { ...FINISHED[2], how: "flaky" }, { ...FINISHED[3], name: FINISHED[0].name }]), rows = env.tasks.map(x => ({ name: x.id, task: x.id, title: x.name })), id = await env.start(rows, { folder: env.out, names: "{title}_{date}.tsv" }, saveSteps(env.url, "{title}"));
  const where = await env.asked(id, "relative/folder");
  assert.match(where.question, /Where should the 4 files go/);
  assert.equal(where.choices[0], env.out);
  assert.match((await env.asked(id, 0)).lines[0], /cannot save into “relative\/folder”/);
  const names = await env.asked(id, "{town}.tsv");
  assert.deepEqual(names.lines.slice(0, 5), [`1. North - round 1_${day}.tsv`, `2. South - round 1_${day}.tsv`, `3. West - round 1_${day}.tsv`, "… and 1 more", "1 would have the same name as another one: they get (2), (3) …"]);
  assert.match((await env.asked(id, "{title}.tsv")).lines[0], /a column that is not in the table/);
  const again = await env.asked(id, 0);
  assert.deepEqual([again.choices[0], again.lines[0]], ["Like this: {title}.tsv", "1. North - round 1.tsv"]);
  assert.deepEqual(env.files(), {}, "nothing before the questions are answered");
  const c = await env.review(id);
  assert.deepEqual(c.lines.map(l => [l.label, l.value]), [["Format", "TSV"], ["With reader names", "on"], ["Mark as completed after the download", "off"], ["File name", "North - round 1.tsv"], ["Folder", env.out]]);
  assert.equal(c.rest, false, "one yes is for all with the same options");
  assert.deepEqual(env.tool.fetched, [], "nothing is fetched before the yes");
  const end = await env.end(id);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.job.items]));
  assert.deepEqual(end.job.items.map(i => [i.state, i.file?.name, i.file?.lines, i.file?.said]), [["done", "North - round 1.tsv", 251, 250], ["done", "South - round 1.tsv", 261, 260], ["done", "West - round 1.tsv", 241, 240], ["done", "North - round 1 (2).tsv", 256, 255]], JSON.stringify(end.job.items));
  assert.deepEqual(env.files(), { "North - round 1 (2).tsv": 256, "North - round 1.tsv": 251, "South - round 1.tsv": 261, "West - round 1.tsv": 241 });
  assert.match(end.job.items[0].note, /North - round 1\.tsv · \d+(\.\d)? KB · 251 lines/);
  assert.match(end.result.summary, /4 of 4 done.*4 files are complete in/);
  assert.deepEqual(env.tool.changed, []);
  assert.equal(end.usage.calls, 0);
});

test("a file that is empty, much smaller, a web page, of another length or the same as another one is to check; one that breaks off or opens in the page is not done; the others go on", { skip, timeout: 230_000 }, async t => {
  const T = (id, name, more = {}) => ({ id, name, lines: 250, ...more }), tasks = [T("1", "small", { how: "small", says: 3 }), T("2", "good"), T("11", "late", { how: "late" }), T("3", "empty", { how: "empty" }), T("4", "page", { how: "page" }), T("5", "short", { says: 400 }), T("6", "twin", { same: true }), T("7", "twin too", { same: true }), T("8", "broken", { how: "broken" }), T("9", "inline", { how: "inline" }), T("10", "last")];
  const env = await begin(t, tasks), id = await env.start(undefined, { folder: env.out, names: "{name}.tsv" }, saveSteps(env.url).map(s => s.do === "download" ? { ...s, seconds: 3 } : s));
  await env.asked(id, 0);
  await env.asked(id, 0);
  await env.review(id);
  const end = await env.end(id), of = Object.fromEntries(end.job.items.map(i => [i.name, i]));
  assert.ok(end.endedAt, JSON.stringify([end.request, end.confirm]));
  assert.deepEqual(Object.fromEntries(end.job.items.map(i => [i.name, i.state])), { small: "check", good: "done", late: "failed", empty: "check", page: "check", short: "check", twin: "done", "twin too": "check", broken: "failed", inline: "failed", last: "done" }, JSON.stringify(end.job.items));
  for (const [name, why] of Object.entries({ small: /much smaller than the other files/, late: /no file came/, empty: /empty/, page: /a web page came instead/, short: /has 251 lines, the page says 400/, "twin too": /the same content as the file of “twin”/, broken: /broke off/, inline: /opened in the page/ })) assert.match(of[name].note, why);
  assert.deepEqual(Object.keys(env.files()), ["good.tsv", "last.tsv", "short.tsv", "small.tsv", "twin too.tsv", "twin.tsv"]);
  for (const x of tasks.filter(x => !x.same && fs.existsSync(path.join(env.out, `${x.name}.tsv`)))) assert.match(fs.readFileSync(path.join(env.out, `${x.name}.tsv`), "utf8"), new RegExp(`^${x.id}\\t`), "each has its own file");
  // The browser itself tries more often.
  assert.equal(end.steps.filter(s => s.item === 8 && s.actions[0] === "download").length, 3, "a broken download is begun again twice");
  assert.deepEqual(env.tool.changed, []);
});

test("what is there is never overwritten; other options and those that change the tool are not taken over silently", { skip, timeout: 170_000 }, async t => {
  const env = await begin(t, [FINISHED[0], { ...FINISHED[1], format: "CSV" }, { ...FINISHED[2], marks: true }, FINISHED[3]]);
  fs.mkdirSync(env.out);
  fs.writeFileSync(path.join(env.out, "North - round 1.tsv"), "mine\n");
  const id = await env.start(undefined, { names: "{name}.tsv" });
  assert.doesNotMatch((await env.asked(id, env.out)).choices[0], /Out/);
  await env.asked(id, 0);
  assert.match((await env.asked(id, 1)).question, /1 of these files are in the folder already/);
  await env.review(id);
  // The second row has another format chosen: he is asked, and the file keeps its own ending.
  const other = await env.review(id);
  assert.deepEqual(other.lines[0], { label: "Format (in the first row: “TSV”)", value: "CSV" });
  const marks = await env.asked(id, 2);
  assert.match(marks.seen, /Mark as completed after the download.*only saves files/);
  // The first format again is not what he said yes to last.
  await env.review(id);
  const end = await env.end(id);
  assert.deepEqual(end.job.items.map(i => [i.state, i.file?.name]), [["done", "North - round 1 (2).tsv"], ["done", "South - round 1.csv"], ["failed", undefined], ["done", "Hill - round 1.tsv"]], JSON.stringify(end.job.items));
  assert.match(end.job.items[0].note, /“North - round 1\.tsv” was there already/);
  assert.match(end.job.items[1].note, /its own ending \.csv/);
  assert.equal(fs.readFileSync(path.join(env.out, "North - round 1.tsv"), "utf8"), "mine\n");
  assert.deepEqual(env.tool.changed, []);
});

test("a step that marks or deletes is refused in a job that saves files, and files that are there can be left out", { skip, timeout: 120_000 }, async t => {
  const env = await begin(t, FINISHED.slice(0, 2)), steps = saveSteps(env.url);
  fs.mkdirSync(env.out);
  fs.writeFileSync(path.join(env.out, "North - round 1.tsv"), "mine\n");
  const id = await env.start(undefined, { folder: env.out, names: "{name}.tsv" }, [...steps.slice(0, 2), { do: "click", name: "Mark as completed", role: "menuitem" }, ...steps.slice(2)]);
  await env.asked(id, 0);
  await env.asked(id, 0);
  await env.asked(id, 0);
  assert.match((await env.asked(id, 2)).seen, /“Mark as completed” would change something/);
  const end = await env.end(id);
  assert.deepEqual(end.job.items.map(i => i.state), ["done", "failed"]);
  assert.deepEqual([env.tool.changed, env.tool.fetched], [[], []]);
});

test("without steps the model does the first row, and what it learned saves the others; it cannot change the tool either", { skip, timeout: 120_000 }, async t => {
  const env = await begin(t, FINISHED), id = await env.start(undefined, undefined, null);
  await env.asked(id, 0);
  await env.asked(id, 0);
  assert.deepEqual((await env.review(id)).lines.map(l => l.value), ["TSV", "on", "off", `North - round 1_${day}.tsv`, env.out]);
  const end = await env.end(id);
  assert.equal(end.state, "done", JSON.stringify([end.reason, end.request, end.confirm, end.job.items, end.steps.at(-1)]));
  assert.deepEqual(end.job.items.map(i => [i.state, i.file?.lines]), [["done", 251], ["done", 261], ["done", 241], ["done", 256]]);
  assert.equal(end.usage.calls, 4, "the first row only");
  assert.ok(end.steps.some(s => /only saves files/.test(s.error ?? "")), "marking was refused");
  assert.deepEqual(env.tool.changed, []);
});
});
