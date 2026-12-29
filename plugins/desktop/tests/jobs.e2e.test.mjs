// A job of PKM's Jobs for real: the Workflows plugin and the kernel of a PKM checkout that has them (PKM_REPO), Desktop Control as the
// doer, Real Browser (PKM_REALBROWSER) with a real Chromium, and a tool whose server goes on when PKM is killed. Five rows, one differs, PKM is killed twice
// (once in the moment the tool has a row and PKM does not know it yet), the user answers, and the tool gets each row once.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { atEnd } from "../../../test-support/end.mjs";
import { kernelHelpers, needsPkm, pkmRepo } from "../../../test-support/pkm.mjs";
import { simHelper } from "./support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`, real = process.env.PKM_REALBROWSER;
const support = name => import(pathToFileURL(path.join(real, "tests/support", `${name}.mjs`)).href), jobs = pkmRepo && path.join(pkmRepo, "plugins/workflows");
const has = jobs && fs.existsSync(path.join(jobs, "dist/index.js")) && /pkm\.job\.doer/.test(fs.readFileSync(path.join(jobs, "pkm-plugin.json"), "utf8"));
const engine = real && has ? await (await support("engine")).cachedEngine() : null, bin = needsPkm || !engine?.executable ? null : simHelper();
const skip = needsPkm || !real && "needs Real Browser: set PKM_REALBROWSER to its built folder" || !has && "needs a PKM with Jobs (PKM_REPO)" || !engine.executable && engine.reason || !bin && "no cargo";
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, check, ms = 40_000) => { let last; for (const end = Date.now() + ms; ; await wait(40)) { const v = await check().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} ${last ?? ""}`); } };

/** Its list is the start page; a file named bad is read as 190 lines. */
const page = (rows, said) => `<!doctype html><meta charset="utf-8"><title>Lists</title><h1>Lists</h1><p id="said">${said}</p><button id="new">New list</button><table>${rows.map(r => `<tr><td>${r.name}</td><td>${r.order}</td></tr>`).join("")}</table><div id="here"></div><script>
  const $ = s => document.querySelector(s);
  $("#new").onclick = () => setTimeout(() => { $("#here").innerHTML = "<div role='dialog' aria-label='New list'><form><label>File <input type='file' name='f'></label><p>Lines read: <b id='n'></b></p><label>Drivers <input name='d' value='1'></label><button>Submit</button></form></div>";
    const f = $("form"); f.f.onchange = () => setTimeout(() => { $("#n").textContent = /bad/.test(f.f.files[0].name) ? "190" : "250"; }, 60);
    f.onsubmit = async e => { e.preventDefault(); const r = await fetch("/send", { method: "POST", body: JSON.stringify({ name: f.f.files[0].name.replace(/\\.csv$/, ""), drivers: f.d.value }) }); location.href = "/?n=" + await r.text(); }; }, 40);</script>`;
/** Does the first row, from what the page shows. */
const MODEL = `
const web = (intent, steps) => ({ name: "web", arguments: { intent, steps } });
export default { capabilities: { "pkm.model": {
  describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
  models: () => ({ models: [{ id: "m", label: "Fake", contextWindow: 128000, maxOutputTokens: 4000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
  chat: p => {
    const last = p.messages.at(-1).content, said = typeof last === "string" ? last : last.map(x => x.text ?? "").join(""), all = p.messages.filter(m => m.role === "assistant").length;
    const proof = /The list was taken over\\. Order number: \\d+/.exec(said)?.[0];
    const call = proof && all > 1 ? { name: "done", arguments: { status: "done", summary: "Done.", proof } } : all === 0 ? web("Open the form", [{ do: "click", name: "New list" }])
      : all === 1 ? web("Give it the file and the drivers", [{ do: "upload", name: "File", file: "{file}" }, { do: "expect", text: "Lines read: 250" }, { do: "fill", name: "Drivers", with: "{drivers}" }])
      : web("Submit it", [{ do: "submit", name: "Submit", shows: [{ label: "Lines", after: "Lines read", is: "250" }] }]);
    return { model: "m", text: "", toolCalls: [{ id: "c" + Math.random(), name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls" };
  } } } };`;

async function begin(t, screen) {
  const h = await kernelHelpers(), { scratchDir, startKernel } = await support("kernel"), dir = fs.realpathSync(scratchDir("dj-")), root = path.join(dir, "root"), w = { dir, sent: [], hold: null };
  let k, server;
  atEnd(t, async () => { await k?.stop().catch(() => undefined); server?.closeAllConnections(); server?.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=127.0.0.1", "-keyout", path.join(dir, "key"), "-out", path.join(dir, "cert")], { stdio: "ignore" });
  server = https.createServer({ key: fs.readFileSync(path.join(dir, "key")), cert: fs.readFileSync(path.join(dir, "cert")) }, (q, r) => {
    if (q.method !== "POST") { const n = new URL(q.url, "https://x").searchParams.get("n"); r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page(w.sent, n ? `The list was taken over. Order number: ${n}` : "")); return; }
    let body = "";
    q.on("data", d => { body += d; }).on("end", async () => { const row = { ...JSON.parse(body), order: 70101 + w.sent.length * 7 }; w.sent.push(row); await w.hold?.(row); r.end(String(row.order)); });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  w.url = `https://127.0.0.1:${server.address().port}/`;
  // The tool has a certificate of its own.
  const chrome = path.join(dir, "chrome");
  fs.writeFileSync(chrome, `#!/bin/sh\nexec "${engine.executable}" --ignore-certificate-errors "$@"\n`, { mode: 0o755 });
  const stage = (name, manifest, code) => { const d = path.join(dir, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "index.mjs"), code); fs.writeFileSync(path.join(d, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", description: "Test fixture.", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", files: {}, ...manifest })); execFileSync(process.execPath, [h.pin, "pin", d, "."]); return d; };
  const desktop = path.join(dir, "desktop");
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(desktop, part), { recursive: true });
  fs.mkdirSync(path.join(desktop, "bin", platform), { recursive: true });
  fs.copyFileSync(bin, path.join(desktop, "bin", platform, "pkm-desktop-helper"));
  const m = JSON.parse(fs.readFileSync(path.join(desktop, "pkm-plugin.json"), "utf8"));
  // Declared with the PKM that knows it: then the kernel shows the values itself, and his click on the card counts in the job.
  if (screen) m.privileges.push("approvals.screen");
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  fs.writeFileSync(path.join(desktop, "pkm-plugin.json"), JSON.stringify(m));
  execFileSync(process.execPath, [h.pin, "pin", desktop, "dist", "bin", "ui"]);
  const open = async () => { k = w.k = await startKernel(root, ["--dev"]); };
  await open();
  const { firstParty } = await support("kernel"), install = await firstParty(k, dir);
  for (const d of [path.join(pkmRepo, "plugins/settings"), jobs, stage("model", { id: "pkm.fake-vision", name: "Fake model", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } } }, MODEL), real, desktop]) await install(d);
  const call = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000, ...more });
  const identity = await call("pkm.realbrowser", "identities.create", { name: "Office", engine: "system", systemBrowser: chrome });
  return Object.assign(w, { call, asked: async () => (await call("pkm.desktop", "tasks.list")).tasks.reduce((n, x) => n + x.usage.calls, 0),
    /** He opens his browser on the tool. */
    browser: () => call("pkm.realbrowser", "launch", { identity: identity.id, headless: true, url: w.url }),
    /** As a power cut. */
    kill: async () => { const { child } = k; child.kill("SIGKILL"); await new Promise(r => child.exitCode !== null || child.signalCode ? r() : child.once("exit", r)); await open(); },
    job: async () => (await call("pkm.workflows", "jobs.get", { id: w.id })).job,
    give: async (choice, values) => { const { question } = await w.job(); const r = await call("pkm.workflows", "jobs.answer", { id: w.id, state: question.state, choice, values }); if (r.refused) throw new Error(`${question.kind}: ${r.refused.text}`); },
    needs: async () => (await call("pkm.attention", "list", { asks: true })).items.filter(i => /^pkm\.(workflows|desktop)\//.test(i.key) && i.ask),
    pending: async () => (await k.call("approvals.list", { state: "pending" })).approvals,
    decide: (a, grant) => k.call("approvals.decide", { id: a.id, version: a.version, decision: "approve", ...(grant ? { grant } : {}) }),
    task: async () => (await call("pkm.desktop", "tasks.list")).tasks.find(x => !x.endedAt) });
}

for (const screen of [false, true]) test(`five rows, one differs, PKM is killed twice, he answers: the tool gets each row once, and nobody asks twice${screen ? " (a click on the card counts in the kernel)" : ""}`, { skip, timeout: 240_000 }, async t => {
  const w = await begin(t, screen), names = ["north", "south", "west", "bad-east", "hill"], rows = names.map((name, i) => ({ name, file: path.join(w.dir, `${name}.csv`), drivers: String(2 + i) })), tell = async () => JSON.stringify([await w.job(), await w.task()]).slice(0, 3000);
  for (const r of rows) fs.writeFileSync(r.file, "a,b\n");
  await w.browser();
  const upload = { id: "upload", name: "Enter the lists", kind: "do", once: true, start: w.url, list: w.url, goal: "Enter each list with its drivers", right: "250 lines read", gives: ["order"], way: undefined };
  w.id = (await w.call("pkm.workflows", "jobs.start", { rows, definition: { schema: "pkm.job/v1", id: "lists", name: "Parcel lists", version: 1, columns: ["name", "file", "drivers"], actions: [upload, { id: "check", name: "Check", kind: "check", start: w.url, list: w.url, counts: [{ what: "listed" }, { what: "once", column: "order" }] }] } })).job.id;
  await until("the permission", async () => (await w.job()).question?.kind === "permission").catch(async e => { throw new Error(`${e.message} ${await tell()}`); });
  const [card, more] = await w.pending();
  assert.equal(more, undefined, "one card");
  await w.decide(card, "job");

  // The first row is looked through once; the rest goes by itself.
  const review = async lines => { const x = await until(`the review with ${lines}`, async () => { const x = await w.task(); return x?.confirm?.lines?.find(l => /Lines/.test(l.label))?.value === lines && x; }, 60_000).catch(async e => { throw new Error(`${e.message} ${await tell()}`); }); assert.equal((await w.pending()).length, 1, "the same question in PKM, once"); return how => w.call("pkm.desktop", "user.confirm", { taskId: x.id, confirmId: x.confirm.confirmId, decision: how }); };
  const first = await review("250");
  assert.deepEqual(w.sent, []);
  // 1. Killed when the tool has the second row and PKM waits for its answer.
  let held = false;
  w.hold = row => row.name === "south" ? (held = true, new Promise(() => undefined)) : undefined;
  await first("rest");
  await until("south at the tool", async () => held, 60_000).catch(async e => { throw new Error(`${e.message} ${await tell()}`); });
  await w.kill();
  w.hold = null;
  // His browser is gone, too: he is called, once, and then it goes on by itself.
  const yours = await until("the browser", async () => { const j = await w.job(); return j.question?.kind === "yours" && j; }).catch(async e => { throw new Error(`${e.message} ${await tell()}`); });
  assert.match(yours.question.title.en, /Open 127\.0\.0\.1:\d+ in a window of Real Browser/);
  assert.equal((await until("one entry", async () => { const n = await w.needs(); return n.length && n; })).length, 1);
  await w.browser();

  // The fourth differs: he is asked in the job, and the card beside the page asks the same.
  const odd = await until("differs", async () => { const j = await w.job(); return j.question?.kind === "differs" && j; }, 60_000).catch(async e => { throw new Error(`${e.message} ${await tell()}`); });
  assert.match(odd.question.title.en, /bad-east: Lines read is 190/);
  assert.deepEqual(odd.rows.map(r => [r.values.name, r.values.order]).slice(0, 3), [["north", "70101"], ["south", "70108"], ["west", "70115"]], "south was found in the tool's list");
  assert.deepEqual((await w.needs()).map(i => i.key.split("/")[0]), ["pkm.workflows"], "one entry in Needs You: the job's");
  const now = await until("the card", async () => { const x = await w.task(); return x?.request && x; });
  assert.deepEqual([now.request.choices.some(c => /Leave/.test(c)), now.request.choices.length], screen ? [true, 4] : [false, 3], "what the job would ask again is not asked here");
  // 2. Killed while it is asked.
  await w.kill();
  // One question at a time: first his browser, then the row that differs, as before.
  await until("the browser again", async () => (await w.job()).question?.kind === "yours");
  assert.deepEqual([(await w.task())?.request ?? null, (await w.pending()).length, (await w.needs()).length], [null, 0, 1], "what was asked before PKM ended is asked by nobody else");
  await w.browser();
  await until("asked again", async () => (await w.job()).question?.kind === "differs");
  await w.give("right");
  // Not what he said yes to in the first row: he sees it once more, with that value.
  await (await review("190"))("proceed");
  const end = await until("the end", async () => { const j = await w.job(); return j.state === "finished" && j; }, 90_000).catch(async e => { throw new Error(`${e.message} ${await tell()}`); });

  assert.deepEqual(w.sent.map(s => s.name).toSorted(), names.toSorted(), "each once");
  assert.deepEqual(w.sent.map(s => [s.name, s.drivers]).toSorted(), rows.map(r => [r.name, r.drivers]).toSorted());
  assert.deepEqual(end.rows.map(r => r.values.order), names.map(n => String(w.sent.find(s => s.name === n).order)));
  assert.deepEqual(end.checked.counts.map(c => [c.what, c.n, c.of]), [["listed", 5, 5], ["once", 5, 5]]);
  assert.equal(await w.asked(), 4, "the model did the first row only");
  assert.equal((await w.needs()).length, 0);
  t.diagnostic(`he was called ${end.called?.n} times`);
});
