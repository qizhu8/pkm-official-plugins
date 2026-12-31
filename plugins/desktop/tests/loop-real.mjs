// A task from the User manual against today's desktop_task, with a real model, on the fake Paint and Notepad:
//   PKM_SOCKET=<kernel.sock of a PKM with Copilot> node tests/loop-real.mjs <model> <credits in all> <tasks> [seed] [old]
// The manuals are made by "Learn a program". Tasks and faults come from the seed. What was done is read from the program: its paper, its text; with other ink
// or words than asked for it is not done. `old`: the same tasks without a manual, too. It stops by itself before the credits are passed.
import fs from "node:fs"; import net from "node:net"; import path from "node:path";
import { createTestHost } from "@pkm/sdk/testing"; import { createPlugin } from "../dist/index.js"; import { simHelper, stdioLink } from "./support/sim.mjs";
const rpc = (method, params) => new Promise((ok, no) => { const s = net.connect(process.env.PKM_SOCKET); let b = ""; s.on("data", d => { b += d; if (b.endsWith("\n")) { s.end(); const r = JSON.parse(b); r.error ? no(new Error(r.error.message)) : ok(r.result); } }); s.on("error", no); s.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`); });
const [MODEL = "claude-haiku-5.5", most = "10", tasks = "6", seed0 = "1", old] = process.argv.slice(2), bin = simHelper(), manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url))), links = [], USER = { actor: "user:local", userAction: true }; let nano = 0, dearest = 0, calls = 0;
/** Pictures of the fake desktop for the model: only in that kernel's memory, for a minute. */
async function there(context, ref) {
  const bytes = await context.blobs.bytes(ref), { upload } = await rpc("blobs.create", { memory: true, ttlMs: 60_000 }); for (let i = 0; i < bytes.length; i += 512 * 1024) await rpc("blobs.append", { upload, base64: Buffer.from(bytes.subarray(i, i + 512 * 1024)).toString("base64") }); const r = await rpc("blobs.commit", { upload }); return { $blob: r.$blob ?? r.blob?.$blob ?? r.blob ?? r.id ?? r, size: bytes.length, memory: true };
}
/** Every question to a model as it went out, for others to be asked the same later: files/desktop-loop/runs/<RUN>/<n>.jsonl, one line each; the last says what the program knew in the end. */
const asked = [], decision = m => { const s = JSON.stringify(m); return /You sort a task/.test(s) ? "sort-task" : /drawing tools of a program/.test(s) ? "find-tools" : /divided? into parts|into parts/i.test(s) ? "plan-set" : /How does/i.test(s) ? "plan-steps" : "other"; };
function kept(log, x) {
  if (!process.env.RUN) return;
  const dir = process.env.RUN; fs.mkdirSync(dir, { recursive: true });
  const n = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).length + 1, tools = log.filter(l => l.what === "enough").at(-1)?.tools, tried = log.filter(l => l.what === "tried").map(l => ({ name: l.name, verdict: l.verdict })), ok = x.state === "done";
  const truth = asked.map(l => l.decision === "find-tools" ? { tools, tried, widths: log.find(l => l.widths?.length)?.widths } : l.decision === "sort-task" ? { goal: x.goal, given: log.find(l => l.what === "given" || l.what === "met") } : { end: x.result?.summary ?? x.reason });
  fs.writeFileSync(`${dir}/${n}.jsonl`, [...asked.map(l => JSON.stringify({ ...l, outcome: { ok, why: x.result?.summary ?? x.reason ?? "", by: "program" } })), JSON.stringify({ v: 1, truth: Object.fromEntries(truth.map((t, i) => [i + 1, t])) })].join("\n") + "\n");
  asked.length = 0;
}
const model = { manifest: { schema: "pkm.plugin/v3", id: "test.model", name: "Real", description: "real", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, requires: { capabilities: { "pkm.desktop": 1 } }, files: {} },
  definition: { capabilities: { "pkm.model": { describe: () => ({ kind: "copilot", label: "Real", configured: true, auth: "ok", embeddings: false }), models: () => ({ models: [{ id: MODEL, label: MODEL, contextWindow: 128000, maxOutputTokens: 8000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
    chat: async (p, context) => {
      const at = Date.now(), line = { v: 1, at, decision: decision(p.messages), params: p, model: MODEL };
      asked.push(line);
      try { const v = await chat(p, context); Object.assign(line, { ms: Date.now() - at, answer: { text: v.text, toolCalls: v.toolCalls }, model: v.model ?? MODEL, usage: v.usage }); return v; } catch (e) { Object.assign(line, { ms: Date.now() - at, error: e.message }); throw e; }
    } } } } };
const chat = async (p, context) => {
      if (nano + dearest > Number(most) * 1e9) throw new Error("the credits of this test are used up");
      const messages = await Promise.all(p.messages.map(async m => ({ ...m, content: Array.isArray(m.content) ? await Promise.all(m.content.map(async c => c.type === "image" ? { ...c, image: await there(context, c.image) } : c)) : m.content })));
      const r = await rpc("capabilities.call", { capability: "pkm.model", provider: "pkm.model-copilot", method: "chat", params: { ...p, messages, model: MODEL } }), v = r.value ?? r.result ?? r, n = v.usage?.copilotNanoAiu ?? 0; nano += n; dearest = Math.max(dearest, n); calls++; return v; };
// A stand-in for Automation with three of his: one that fits some tasks, two that never do. It answers per part, as the real one (his.e2e.test.mjs).
const ran = [], OWN = [["backup_folder", "Back up a folder", "A folder has to be backed up before something is changed.", { folder: "string" }, /back ?up/i], ["rename_photos", "Rename photos by date", "Photos of a camera get their date as name.", { folder: "string" }, /rename|photos?/i], ["weekly_report", "Weekly report", "The report of the week is wanted.", { week: "string" }, /report/i]];
const automation = { "automations.find": ({ task }) => ({ found: task.length > 70 ? [] : OWN.filter(o => o[4].test(task)).map(([name, , when, p]) => ({ name, when, state: "ready", inputs: { type: "object", required: Object.keys(p), properties: Object.fromEntries(Object.entries(p).map(([k, type]) => [k, { type }])) } })) }),
  "automations.cards": ({ names }) => ({ cards: names.map(name => ({ name, kind: "action", card: { title: { en: OWN.find(o => o[0] === name)[1] } } })) }), "automations.call": p => { ran.push(p); return { status: "done", run: `run_${ran.length}`, summary: "Done." }; } };
const host = await createTestHost([{ manifest, definition: createPlugin({ lang: "en", timing: { grantTimeoutMs: 5000, noticeMs: 0 }, link: async () => { const l = stdioLink(bin); links.push(l); await l.ready; return l; } }) }, model], { "pkm.workflows": automation, "pkm.settings": { values: () => ({ values: { model: `test.model/${MODEL}` } }) } });
const call = (m, a = {}) => host.call("pkm.desktop", m, a, undefined, USER), wait = ms => new Promise(r => setTimeout(r, ms)), link = () => links.at(-1);
const begin = async scene => { await link().request("sim.scene", { show: "basics", ...(process.env.REAL ? { real: true, calc: true, note: true, rich: !!process.env.RICH } : {}), ...scene }); };
const allow = () => link().request("sim.physical", { kind: "card", card: "grant", button: "allow" });

// MANUALS=<folder>: what was learned once is used again.
const store = path.join(host.dataDir("pkm.desktop"), "user-manuals"), keep = process.env.MANUALS;
if (process.env.BOX) { /* his */ } else if (keep && fs.existsSync(keep)) { fs.mkdirSync(path.dirname(store), { recursive: true }); fs.cpSync(keep, store, { recursive: true }); } else for (const app of (process.env.APPS ?? "Paint,Notepad").split(",")) {
  const from = Date.now(), n = nano;
  await call("learn.start", { app, limit: 100 }); await begin({ alone: true }); await allow();
  let s; do { await wait(200); s = (await call("learn.get")).session; } while (!["done", "failed", "stopped"].includes(s.state));
  console.log(`learned ${app}: ${s.state}${s.why ? ` (${s.why})` : ""}, ${s.items.filter(i => i.state === "proven").length} of ${s.items.length} proven · ${((nano - n) / 1e9).toFixed(3)} credits · ${((Date.now() - from) / 1000).toFixed(0)} s`);
  if (process.env.COPY) fs.writeFileSync(`${process.env.COPY}-${app}.txt`, (await call("learn.copy")).text);
}
if (!process.env.BOX && keep && !fs.existsSync(keep)) fs.cpSync(store, keep, { recursive: true });
const COLOURS = { black: [0, 0, 0], red: [237, 28, 36], indigo: [63, 72, 204] }, WORDS = ["Buy milk and bread", "Call Anna on Friday", "The train leaves at 8:42", "Room 214, second floor", "Thank you for the pictures"], NAMES = { Pencil: "Pen", Red: "Crimson", Indigo: "Dark blue", Black: "Ink", Shapes: "Figures" };
/** Numbers from a seed. */
const dice = seed => { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
function make(seed) {
  if (process.env.HIS) { const t = paint(seed), folder = ["Pictures", "Invoices", "Holiday"][seed % 3]; return { ...t, fault: "none", his: folder, goal: `Back up the folder “${folder}”, then ${t.goal[0].toLowerCase()}${t.goal.slice(1)}` }; }
  return paint(seed);
}
function paint(seed) {
  const r = dice(seed), pick = l => l[Math.floor(r() * l.length)], pc = v => `${Math.round(v * 100)} %`, fault = pick(["none", "none", "renamed", "tip", "wrong", "hand"]);
  if (r() < .25) { const lines = WORDS.slice().sort(() => r() - .5).slice(0, 1 + Math.floor(r() * 2)); return { app: "Notepad", fault: ["renamed", "tip", "wrong"].includes(fault) ? "none" : fault, goal: `Write ${lines.length > 1 ? "two lines, one below the other" : "this line"}: ${lines.map(l => `“${l}”`).join(" and then ")}`, text: lines.join("\n") }; }
  const n = 1 + Math.floor(r() * 3), rows = [.12, .42, .72].sort(() => r() - .5).slice(0, n);
  const things = rows.map(y => { const kind = pick(["straight line", "rectangle", "oval"]), colour = pick(Object.keys(COLOURS)), x = .1 + Math.floor(r() * 4) * .1, w = .2 + Math.floor(r() * 3) * .1; return { kind, colour, a: [x, y], b: [x + w, y + .2] }; });
  return { app: "Paint", fault, things, goal: `Draw ${things.map(t => `a ${t.colour} ${t.kind} from ${pc(t.a[0])} across and ${pc(t.a[1])} down to ${pc(t.b[0])} across and ${pc(t.b[1])} down`).join(", then ")} of the paper` };
}
/** Read from the program itself. */
async function judge(t) {
  if (t.app === "Notepad") { const { tabs } = await link().request("sim.state"), mine = tabs.find(x => x[0] === "mine.txt")?.[1], got = tabs.filter(x => x[0] !== "mine.txt").map(x => x[1].replace(/\r/g, "").trim()); return mine === "my own words" && got.includes(t.text) ? "" : `text: ${JSON.stringify(tabs)}`; }
  const ts = Array.from({ length: 16 }, (_, i) => (i + .5) / 16), all = [];
  const way = ({ kind, a, b }) => { const p = (x, y) => [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * y]; return kind === "straight line" ? ts.map(t => p(t, t)) : kind === "oval" ? ts.map(t => p(.5 + .5 * Math.cos(t * 2 * Math.PI), .5 + .5 * Math.sin(t * 2 * Math.PI))) : ts.map(t => t < .25 ? p(t * 4, 0) : t < .5 ? p(1, t * 4 - 1) : t < .75 ? p(t * 4 - 2, 1) : p(0, t * 4 - 3)); };
  for (const x of t.things) { const got = await link().request("sim.paper", { at: way(x), near: 8 }), ok = got.filter(c => c.every((v, i) => Math.abs(v - COLOURS[x.colour][i]) < 30)).length; if (ok < 15) all.push(`${x.colour} ${x.kind}: ${ok} of 16`); }
  // Nothing beside it.
  const net = Array.from({ length: 48 * 26 }, (_, i) => [(i % 48 + .5) / 48, (Math.floor(i / 48) + .5) / 26]), far = net.filter(p => t.things.every(x => p[0] < x.a[0] - .04 || p[0] > x.b[0] + .04 || p[1] < x.a[1] - .06 || p[1] > x.b[1] + .06)), odd = (await link().request("sim.paper", { at: far, near: 3 })).filter(c => Math.min(...c) < 200).length;
  return [...all, ...(odd ? [`${odd} places with ink beside it`] : [])].join(", ");
}
/** One wrong line: what a function presses for its colour is another colour. */
function spoil(seed) {
  const file = path.join(host.dataDir("pkm.desktop"), "user-manuals", "mspaint", "_data", "desktop.json"), was = fs.readFileSync(file, "utf8"), m = JSON.parse(was), k = n => m.data.elements.find(e => e.name === n)?.k, [a, b] = [k("Red"), k("Indigo")], r = dice(seed), f = m.functions.filter(f => f.machine?.plan?.steps.some(s => s.press === a || s.press === b)), one = f[Math.floor(r() * f.length)];
  if (one) one.machine.plan.steps = one.machine.plan.steps.map(s => s.press === a ? { press: b } : s.press === b ? { press: a } : s);
  fs.writeFileSync(file, JSON.stringify(m)); return () => fs.writeFileSync(file, was);
}
async function run(way, t, seed) {
  const file = path.join(host.dataDir("pkm.desktop"), "user-manuals", "mspaint", "_data", "desktop.json"), kept = fs.readFileSync(file, "utf8"), r = dice(seed + 7), n = nano, c = calls, from = Date.now();
  if (t.fault === "wrong" && way === "manual") spoil(seed);
  const id = way === "manual" ? (await call("loop.start", { app: t.app, goal: t.goal, credits: 10, minutes: 5 })).taskId : JSON.parse((await host.callTool("pkm.desktop", "desktop_task", { goal: `In ${t.app}: ${t.goal}. Do not save anything.`, apps: [t.app] })).content?.[0]?.text ?? "{}").taskId ?? (await call("tasks.list")).tasks[0].id;
  await begin({ alone: t.app === "Paint" });
  if (t.fault === "renamed") { const was = Object.keys(NAMES)[Math.floor(r() * 5)]; await link().request("sim.scene", { show: "paint-changes", was, is: NAMES[was] }); } else if (t.fault === "tip") await link().request("sim.scene", { show: "paint-changes", tip: 1 + Math.floor(r() * 5) });
  await allow();
  if (t.fault === "hand") void wait(2500 + r() * 4000).then(() => link().request("sim.physical", { kind: "mouse" })).catch(() => undefined);
  let x, asked = 0;
  for (const end = Date.now() + 6 * 60_000; ; await wait(150)) {
    x = (await call("tasks.get", { taskId: id })).task;
    if (["done", "failed", "stopped", "denied"].includes(x.state) || Date.now() > end) break;
    // Nobody is there to help: what needs him is not done.
    if (x.trail?.asks) { asked++; await call("trail.answer", { taskId: id, ask: x.trail.asks.id, button: "stop" }); } else if (x.request || x.confirm) { asked++; await call("user.control", { taskId: id, op: "stop" }).catch(() => undefined); }
  }
  if (!["done", "failed", "stopped", "denied"].includes(x.state)) { console.log("HANGS", JSON.stringify({ state: x.state, banner: x.banner, reason: x.reason, waiting: x.waiting, asks: x.trail?.asks, steps: x.trail?.steps?.map(s => [s.words, s.state]) })); await call("user.control", { taskId: id, op: "stop" }).catch(() => undefined); await wait(500); }
  const own = ran.splice(0), wrong = [await judge(t), t.his ? own.length === 1 && own[0].name === "backup_folder" && own[0].inputs.folder === t.his ? "" : `his Action: ${JSON.stringify(own)}` : own.length ? `an Action nobody asked for: ${JSON.stringify(own)}` : ""].filter(Boolean).join("; "), row = { way, seed, app: t.app, fault: t.fault, parts: t.things?.length ?? 1, says: x.state, done: !wrong, wrong, asked, credits: (nano - n) / 1e9, calls: calls - c, seconds: (Date.now() - from) / 1000, how: x.how, why: x.state === "done" ? undefined : x.result?.summary ?? x.reason };
  if (way === "manual" && process.env.COPY && (wrong || x.state !== "done")) fs.writeFileSync(`${process.env.COPY}-${seed}.json`, JSON.stringify({ t, row, log: JSON.parse((await call("loop.copy")).text) }, null, 1));
  // Each task meets the manual as it was learned.
  // KEEP: as in real use, what a task learned stays (not what was only put in here as a fault).
  if (!process.env.KEEP || way !== "manual" || ["wrong", "renamed"].includes(t.fault)) fs.writeFileSync(file, kept);
  console.log(`${way} #${seed} ${t.app}, ${row.parts} part(s), fault ${t.fault}: ${wrong ? `NOT done (${wrong})` : "done"}${(x.state === "done") !== !wrong ? ` BUT SAYS ${x.state}` : ""} · ${row.credits.toFixed(3)} credits, ${row.calls} calls · ${row.seconds.toFixed(0)} s${row.why ? ` | ${row.why.slice(0, 200)}` : ""}`);
  return row;
}
const rows = [];
// SAY=<a sentence|another>: his own words, what came out as a map of colours; the numbers of the controls are moved first, as after another look at the program.
if (process.env.SAY) {
  // BOX=<a stored manual>: as he types it in the one box, with his own functions. CARD=<his click on the card>, ASK=<his answers after it, by ,>, PICK=<the picture he picks>.
  if (process.env.BOX) { fs.mkdirSync(path.join(store, "mspaint/_data"), { recursive: true }); fs.copyFileSync(process.env.BOX, path.join(store, "mspaint/_data/desktop.json")); }
  // MANUALS without Paint: his box, and what stands in Calculator and Notepad afterwards.
  if (!fs.existsSync(path.join(store, "mspaint/_data/desktop.json"))) {
    for (const goal of process.env.SAY.split("|")) {
      const from = Date.now(), n = nano, c0 = calls, { taskId: id } = await call("user.start", { goal });
      await begin({ alone: true });
      if (process.env.PICK) await link().request("sim.scene", { show: "pick", path: process.env.PICK });
      let c; for (const end = Date.now() + 60_000; Date.now() < end && (c = (await link().request("sim.state")).overlay?.card)?.card !== "grant";) await wait(100);
      console.log(`“${goal}”\n  card after ${((Date.now() - from) / 1000).toFixed(1)} s: ${c?.rows.map(r => r.text).filter(Boolean).slice(1, -3).join(" · ")} ${c?.buttons.map(b => `[${b.label}]`).join(" ")}`);
      await link().request("sim.physical", { kind: "card", card: "grant", button: c?.buttons.find(b => b.id === process.env.CARD)?.id ?? c?.buttons[0].id });
      const clicked = Date.now();
      let x, told = ""; const answers = (process.env.ASK ?? "stop").split(",");
      do { await wait(150); x = (await call("tasks.get", { taskId: id })).task; const now = (x.trail?.steps ?? []).filter(s => s.state !== "next").map(s => `${s.state} ${s.words} ${s.turns.at(-1) ?? ""}`).at(-1) ?? ""; if (process.env.WATCH && now !== told) console.log(`  ${((Date.now() - from) / 1000).toFixed(0)} s ${told = now}`);
        if (x.trail?.asks) { console.log(`  asked: ${x.trail.asks.text} ${x.trail.asks.buttons.map(b => `[${b.label}]`).join(" ")}`); await call("trail.answer", { taskId: id, ask: x.trail.asks.id, button: answers.length > 1 ? answers.shift() : answers[0] }); } } while (!["done", "failed", "stopped", "denied"].includes(x.state) && Date.now() - from < 900_000);
      const log = JSON.parse((await call("loop.copy").catch(() => ({ text: "[]" }))).text), after = t => t ? `${((t - clicked) / 1000).toFixed(1)} s` : "-";
      kept(log, x);
      if (log.some(l => l.what === "picture")) {
        console.log(`  after his click: first step ${after(x.trail?.steps[0]?.at)} · ${log.filter(l => l.what === "enough").map(l => `learned for ${l.way} ${l.learned.join("+") || "nothing"} ${l.seconds.toFixed(1)} s`).join(" · ")}\n${log.filter(l => l.what === "picture").map((l, i) => `  ${l.way}: from ${after(x.trail.steps[i]?.at)}, ${l.seconds} s, ${l.strokes} strokes, ${l.like !== undefined ? `${l.like} of ${l.most} %` : `brightness ${l.bright} %, contours ${l.lines} %`} ${l.why ?? ""} widths ${l.widths?.map(w => w.px)}`).join("\n")}`);
        const { looks } = await call("seen.list", { taskId: id });
        for (const l of looks.filter(l => l.picture)) fs.writeFileSync(`${process.env.COPY}-${l.n}.jpg`, Buffer.from((await call("seen.picture", { taskId: id, n: l.n })).data, "base64"));
      }
      const s = await link().request("sim.state");
      if (s.runs?.length) console.log(s.runs.map(r => `${r.style === "heading" ? r.size > 20 ? "\n# " : "\n## " : ""}${r.style === "item" && /(^|\n)$/.test(s.page.slice(0, s.page.indexOf(r.text))) ? "- " : ""}${r.bold && r.style !== "heading" ? `**${r.text}**` : r.italic ? `_${r.text}_` : r.text}`).join(""));
      console.log(`  ${x.state}: ${x.result?.summary ?? x.reason} · ${((nano - n) / 1e9).toFixed(3)} credits, ${calls - c0} calls · ${((Date.now() - from) / 1000).toFixed(0)} s\n${(x.shown?.en ?? []).map(s => `    ${s.state} ${s.text} [${s.how?.text}] ${(s.under ?? []).map(u => u.text).join(" / ")}`).join("\n")}\n  Calculator: ${s.display ?? "-"} · Notepad: ${JSON.stringify(s.tabs)}`);
      if (process.env.COPY) fs.writeFileSync(`${process.env.COPY}-say-${goal.length}.json`, (await call("loop.copy").catch(() => ({ text: "[]" }))).text);
    }
    for (const l of links) await l.kill(); process.exit();
  }
  const file = path.join(store, "mspaint/_data/desktop.json"), m = JSON.parse(fs.readFileSync(file, "utf8")), n = m.data.elements.length, next = k => `k${Number(k.slice(1)) % n + 1}`;
  if (!process.env.BOX) m.data.elements = m.data.elements.map(x => ({ ...x, k: next(x.k), ...(x.via ? { via: next(x.via) } : {}) })); fs.writeFileSync(file, JSON.stringify(m));
  for (const goal of process.env.SAY.split("|")) {
    const from = Date.now(), n = nano, id = process.env.BOX ? (await call("user.start", { goal })).taskId : (await call("loop.start", { app: "Paint", goal, credits: 5, minutes: 5 })).taskId;
    await begin({ alone: true });
    if (process.env.PICK) await link().request("sim.scene", { show: "pick", path: process.env.PICK });
    let c; for (const end = Date.now() + 40_000; Date.now() < end && (c = (await link().request("sim.state")).overlay?.card)?.card !== "grant";) await wait(100);
    console.log(`the card after ${((Date.now() - from) / 1000).toFixed(1)} s, ${((nano - n) / 1e9).toFixed(3)} credits:\n  ${c?.rows.map(r => r.text).filter(Boolean).join("\n  ")}\n  ${c?.buttons.map(b => `[${b.label}]`).join(" ")}`);
    const answers = (process.env.ASK ?? "stop").split(","), button = process.env.CARD ?? "allow";
    await link().request("sim.physical", { kind: "card", card: "grant", button: c?.buttons.some(b => b.id === button) ? button : c?.buttons[0].id });
    let x, told = ""; do { await wait(150); x = (await call("tasks.get", { taskId: id })).task; const now = [...(x.trail?.steps ?? []).map(s => `${s.state} ${s.words} ${s.turns.at(-1) ?? ""}`)].findLast(s => !s.startsWith("next")) ?? ""; if (process.env.WATCH && now !== told) console.log(`  ${((Date.now() - from) / 1000).toFixed(0)} s ${told = now}`); if (x.trail?.asks) { console.log(`  asked: ${x.trail.asks.text} ${x.trail.asks.buttons.map(b => `[${b.label}]`).join(" ")}`); await call("trail.answer", { taskId: id, ask: x.trail.asks.id, button: answers.length > 1 ? answers.shift() : answers[0] }); } } while (!["done", "failed", "stopped", "denied"].includes(x.state));
    const w = 56, h = 18, got = await link().request("sim.paper", { near: 5, at: Array.from({ length: w * h }, (_, i) => [(i % w + .5) / w, (Math.floor(i / w) + .5) / h]) });
    console.log(`“${goal}”: ${x.state}, ${x.result?.summary ?? x.reason} · ${((nano - n) / 1e9).toFixed(3)} credits · ${((Date.now() - from) / 1000).toFixed(0)} s\n${(x.shown?.en ?? []).map(s => `  ${s.state} ${s.text} [${s.how?.text}] ${(s.under ?? []).map(u => u.text).join(" / ")}`).join("\n")}`);
    for (let y = 0; y < h; y++) console.log(`  ${got.slice(y * w, y * w + w).map(([r, g, b]) => Math.min(r, g, b) > 200 ? "." : r > 150 && b < 100 ? "r" : b > 150 ? "b" : "#").join("")}`);
    if (process.env.COPY) { const [w, h] = [480, 256], got = await link().request("sim.paper", { near: 0, at: Array.from({ length: w * h }, (_, i) => [(i % w + .5) / w, (Math.floor(i / w) + .5) / h]) }); fs.writeFileSync(`${process.env.COPY}-say-${goal.length}.ppm`, Buffer.concat([Buffer.from(`P6 ${w} ${h} 255\n`), Buffer.from(got.flat())])); }
    if (process.env.COPY) fs.writeFileSync(`${process.env.COPY}-say-${goal.length}.json`, (await call("loop.copy")).text);    kept(JSON.parse((await call("loop.copy")).text), x);
  }
  for (const l of links) await l.kill(); process.exit();
}
for (let i = 0; i < Number(tasks) && nano + dearest < Number(most) * 1e9; i++) { const seed = Number(seed0) + i, t = make(seed); rows.push(await run("manual", t, seed)); if (old) rows.push(await run("today", t, seed)); }
for (const way of ["manual", "today"]) { const r = rows.filter(x => x.way === way), of = f => r.reduce((n, x) => n + f(x), 0); if (r.length) console.log(`${way}: ${of(x => x.done)} of ${r.length} done, said so falsely ${of(x => !x.done && x.says === "done")} · ${(of(x => x.credits) / r.length).toFixed(3)} credits, ${(of(x => x.calls) / r.length).toFixed(1)} calls and ${(of(x => x.seconds) / r.length).toFixed(0)} s each`); }
console.log(`all together ${(nano / 1e9).toFixed(2)} credits, ${calls} calls`);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
for (const l of links) await l.kill(); process.exit();
