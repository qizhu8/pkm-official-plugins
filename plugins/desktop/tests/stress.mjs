#!/usr/bin/env node
// Is "done" ever said of a row the server does not have, and is a row ever sent twice? Many jobs at the same time in the real Real
// Browser, on a made-up tool whose submits go wrong in every way at random, compared with what its server got. By hand (minutes):
//   PKM_REPO=… PKM_REALBROWSER=… node tests/stress.mjs [--runs 300] [--workers 10] [--seed 1] [--fates ok,late] [--only 12,47: these runs, with everything]
import { fork } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { setup } from "./support/session.mjs";

const { values: o } = parseArgs({ options: { runs: { type: "string", default: "300" }, workers: { type: "string", default: "10" }, seed: { type: "string", default: "1" }, fates: { type: "string", default: "" }, only: { type: "string", default: "" }, worker: { type: "string" } } });
const wait = ms => new Promise(r => setTimeout(r, ms)), NAMES = ["ink", "paper", "pens", "tape", "glue"];
/** What becomes of one submit. `lost`: the page says it worked, and only the list tells; `late`: the answer comes in the next row. */
const FATES = ["ok", "ok", "ok", "slow", "ignored", "refused", "lost", "late", "asks", "asksAfter", "broken", "gone"];

/** The tool. Its form draws itself anew all the time in `anew`; `list`: it shows what it has; `style`: how it says that it worked. */
const page = ({ fates, list, anew, style }, db) => `<!doctype html><meta charset="utf-8"><title>Orders</title><h1>Orders</h1><div id="form"></div><p id="said"></p>${list ? `<table>${db.map(x => `<tr><td>${x.name}</td><td>no. ${x.no}</td></tr>`).join("")}</table>` : ""}<script>
  const $ = s => document.querySelector(s), FATES = ${JSON.stringify(fates)}, later = (ms, f) => setTimeout(f, ms), at = p => location.pathname + p;
  const draw = () => { const v = $("[name=item]")?.value ?? "", had = document.activeElement?.name === "item"; $("#form").innerHTML = "<form><label>Item <input name='item'></label> <button>Send order</button></form>"; $("[name=item]").value = v; if (had) $("[name=item]").focus(); };
  draw(); ${anew ? "let down = false; addEventListener('mousedown', () => { down = true; }, true); addEventListener('mouseup', () => later(0, () => { down = false; }), true); setInterval(() => { if (!down) draw(); }, 150);" : ""}
  const post = async (name, fate) => (await fetch(at("/send"), { method: "POST", body: JSON.stringify({ name, fate }) })).json();
  const says = (name, no) => $("#said").textContent = ${JSON.stringify(style)} === "name" ? name + " was ordered" : ${JSON.stringify(style)} === "number" ? "Order number: " + no : "Your order was sent";
  document.addEventListener("click", e => { if (e.target.tagName === "BUTTON") navigator.sendBeacon(at("/click"), $("[name=item]").value); }, true);
  document.addEventListener("submit", async e => { e.preventDefault(); const name = $("[name=item]").value, fate = FATES[name];
    if (fate === "ignored") return;
    if (fate === "asks" && !confirm("Really order it?")) return;
    if (fate === "lost") { post(name, fate); return says(name, 8000 + Math.floor(Math.random() * 999)); }
    const { no } = await post(name, fate);
    if (fate === "asksAfter") { $("[name=item]").value = ""; confirm("Print a receipt?"); }
    if (fate === "gone") { document.body.innerHTML = "<p>Please wait</p>"; return; }
    if (!no) { $("#said").textContent = name + " could not be saved"; return; }
    says(name, no); });
</script>`;

if (o.worker === undefined) {
  const t0 = Date.now(), all = [], only = o.only ? o.only.split(",").map(Number) : null, runs = only?.length ?? Number(o.runs), workers = Math.min(runs, Number(o.workers));
  let next = 0;
  await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ["--worker", String(i), "--seed", o.seed, "--fates", o.fates]);
    child.on("message", m => { if (m.run) { all.push(m.run); if (all.length % 25 === 0) console.log(`${all.length} runs, ${Math.round((Date.now() - t0) / 1000)} s`); } child.send(next < runs ? { n: only ? only[next++] : next++ } : { end: true }); });
    child.on("exit", code => code ? reject(new Error(`worker ${i} ended with ${code}`)) : resolve());
  })));
  if (only) console.log(JSON.stringify(all, null, 1));
  const rows = all.flatMap(r => r.rows.map(x => ({ ...x, run: r.n, kind: r.kind }))), count = f => rows.filter(f).length, table = {};
  for (const r of rows) { const line = table[r.fate] ??= {}; line[r.state] = (line[r.state] ?? 0) + 1; }
  const wrong = rows.filter(r => r.state === "done" && !r.has), twice = rows.filter(r => r.posts > 1 || r.clicks > 1 && r.fate !== "asks"), untold = rows.filter(r => ["failed", "open"].includes(r.state) && r.posts), errors = all.filter(r => r.error);
  const why = {};
  for (const r of rows.filter(r => r.state === "failed" || r.state === "open")) { const k = `${r.kind.split(",")[0]}${/anew/.test(r.kind) ? ", drawn anew" : ""}: ${r.state}, ${r.note ?? ""}`; why[k] = (why[k] ?? 0) + 1; }
  console.table(table);
  for (const [k, n] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`${n} × ${k}`);
  console.log(`${all.length} runs, ${rows.length} rows, ${count(r => r.has)} at the server, ${count(r => r.state === "done")} said to be done, in ${Math.round((Date.now() - t0) / 1000)} s with ${workers} at once`);
  for (const [what, list] of [["said to be done, but not at the server", wrong], ["sent twice", twice], ["sent, but said to be not done", untold], ["runs that did not end", errors]]) console.log(`${list.length ? "✗" : "✓"} ${what}: ${list.length}${list.length ? `\n${list.slice(0, 8).map(x => JSON.stringify(x)).join("\n")}` : ""}`);
  process.exit(wrong.length || twice.length || untold.length || errors.length ? 1 : 0);
}

const real = process.env.PKM_REALBROWSER, support = name => import(pathToFileURL(path.join(real, "tests/support", `${name}.mjs`)).href);
const { startKernel, firstParty, fixture, scratchDir } = await support("kernel"), engine = await (await support("engine")).cachedEngine(), scratch = fs.realpathSync(scratchDir("s-"));
const tools = new Map(), server = http.createServer((q, r) => {
  const [, id, what] = q.url.split("?")[0].split("/"), tool = tools.get(id);
  if (!tool) { r.statusCode = 404; r.end(); return; }
  if (q.method !== "POST") { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(page(tool, tool.db)); return; }
  let body = "";
  q.on("data", d => { body += d; }).on("end", async () => {
    if (what === "click") { tool.clicks.push(body); r.end(); return; }
    const { name, fate } = JSON.parse(body), no = 8100 + tool.posts.length;
    tool.posts.push(name);
    const kept = !["refused", "lost", "broken"].includes(fate);
    if (kept) tool.db.push({ name, no });
    await wait(fate === "slow" ? 900 : fate === "late" ? 3200 : 0);
    // In the middle of the answer: before it, the browser itself would send the same request again.
    if (fate === "broken") { r.writeHead(200, { "content-length": 99 }); r.write("{"); await wait(20); q.socket.destroy(); return; }
    r.setHeader("content-type", "application/json"); r.end(JSON.stringify(kept ? { no } : {}));
  });
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`, k = await startKernel(path.join(scratch, "root"));
await (await firstParty(k, scratch))(real);
await fixture(k, scratch, "desktop");
const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
const identity = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: engine.executable });
tools.set("own", { fates: {}, db: [], posts: [], clicks: [] });
await rb("launch", { identity: identity.id, headless: true, url: `${base}/own` });
const forward = Object.fromEntries(["windows", "pages", "begin", "allow", "renew", "resume", "end", "open", "allowSite", "see", "point", "places", "picture", "show", "value", "watch", "do", "upload", "wait", "blind"]
  .map(method => [method, params => k.call("capabilities.call", { capability: "pkm.desktop", method: "job", params: { method, params }, deadlineMs: 90_000 })]));
const plugin = { manifest: { schema: "pkm.plugin/v3", id: "pkm.realbrowser", name: "Real Browser", description: "the real one", version: "0.9.2", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.realbrowser.job": 1 } }, files: {} }, definition: { capabilities: { "pkm.realbrowser.job": forward } } };

/** A model that does the first row, and says of every other one that it worked, whatever the page says. */
const text = m => m.map(x => typeof x.content === "string" ? x.content : x.content.map(p => p.text ?? "").join("")).join("\n");
const claims = said => ({ name: "done", arguments: { status: "done", summary: "Done.", proof: said } });
const model = style => { let n = 0; return m => {
  const said = text(m);
  if (n++ === 0 || /Do with web what gets past/.test(said) && n % 2) return { name: "web", arguments: { intent: "Order it", steps: [{ do: "fill", name: "Item", with: "{name}" }, { do: "submit", name: "Send order" }] } };
  return claims([...said.matchAll(style === "name" ? /\w+ was ordered/g : style === "number" ? /Order number: \d+/g : /Your order was sent/g)].at(-1)?.[0] ?? "Your order was sent");
}; };

async function run(n) {
  let s = (n + 1) * 7919 + Number(o.seed) * 104729;
  const random = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }, pick = a => a[Math.floor(random() * a.length)];
  for (let i = 0; i < 5; i++) random();
  const list = random() < 0.5, style = pick(["name", "number", "general"]), steps = random() < 0.5, anew = random() < 0.25, known = o.fates ? o.fates.split(",") : FATES.filter(f => list || f !== "lost"), id = `r${n}`;
  const tool = { fates: Object.fromEntries(NAMES.map(x => [x, pick(known)])), list, style, anew, db: [], posts: [], clicks: [] }, ends = [], url = `${base}/${id}`, answered = new Set();
  // The way is learned from a row that works; a list that is empty is none.
  if (!steps) tool.fates.ink = "ok";
  tools.set(id, tool);
  const kind = `${steps ? "steps" : "model"}, ${style}${list ? ", list" : ""}${anew ? ", drawn anew" : ""}`, result = { n, kind, rows: [] };
  try {
    const env = await setup({ after: f => ends.push(f) }, Array(80).fill(model(style)), { plugins: [plugin], timing: { tabMs: 60, noticeMs: 0, afterSubmitS: 2, laterMs: 300, listS: 2 } });
    const { taskId } = await env.start("Order each thing", { web: { url }, job: { title: `Orders ${n}`, rows: NAMES.map(name => ({ name })), ...(steps ? { steps: [{ do: "open", url }, { do: "fill", name: "Item", with: "{name}" },
      { do: "submit", name: "Send order", seconds: 2, then: { name: "{name} was ordered", number: "Order number: *", general: "Your order was sent" }[style], shows: [{ label: "Item", name: "Item", is: "{name}" }] }] } : {}) } });
    for (let i = 0; i < 1500 && (await env.helper().request("sim.state")).overlay.card?.card !== "grant"; i++) await wait(20);
    await env.helper().request("sim.scene", { show: "secure-off" }).catch(() => undefined);
    await env.click("grant", "allow");
    for (;;) {
      const x = await env.until(taskId, y => y.endedAt || y.confirm && !answered.has(y.confirm.confirmId) || y.request && !answered.has(y.request.id), 120_000);
      if (x.endedAt) { result.checked = x.job.checked; result.summary = x.result?.summary; result.rows = x.job.items.map(i => ({ name: i.name, state: i.state, note: i.note, fate: tool.fates[i.name], has: tool.db.some(d => d.name === i.name), posts: tool.posts.filter(p => p === i.name).length, clicks: tool.clicks.filter(p => p === i.name).length })); break; }
      const q = x.confirm?.confirmId ?? x.request.id;
      answered.add(q);
      if (x.confirm) await env.click(q, pick(["rest", "proceed"]));
      // Whatever a user may click, except Stop and looking for themselves.
      else { const c = x.request.choices.map((text, i) => [text, i]).filter(([text]) => !/^Stop|look/i.test(text)); await env.click(q, `choice-${pick(c)[1]}`); }
    }
    // An answer that is still on its way belongs to the truth.
    if (tool.posts.length && Object.values(tool.fates).includes("late")) await wait(50);
  } catch (error) { result.error = String(error?.message ?? error).slice(0, 500); }
  for (const f of ends) await f();
  tools.delete(id);
  return result;
}
const send = m => new Promise(r => process.send(m, r));
process.on("message", async m => {
  if (m.end) { await k.stop().catch(() => undefined); server.closeAllConnections(); server.close(); fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); process.exit(0); }
  await send({ run: await run(m.n) });
});
await send({ ready: true });
