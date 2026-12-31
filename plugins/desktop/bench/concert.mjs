#!/usr/bin/env node
// The concert piece: a goal that takes several Actions in several REAL programs on one display, from a score (concert/<name>.json):
//   node plugins/desktop/bench/concert.mjs flange [--with '{"holes":8,"diameter":120}'] [--credits 20] [--manuals dir] [--out dir] [--only id,id] [--home dir]
// The score says of each step what it needs and what it brings; values and files go from step to step by name. The player knows no program. The ear looks at
// what is there (the file, the number), never at "done". For each step: reported (it says so) and verified (it was looked at). play.json has all of it.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../dist/index.js";
import { openDisplay, PROGRAMS, x11Helper } from "../tests/support/x11.mjs";
import { copilot } from "./model.mjs";

const args = process.argv.slice(2), flags = {}, here = path.dirname(fileURLToPath(import.meta.url));
for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
const piece = args[0] ?? "flange", score = JSON.parse(fs.readFileSync(path.join(here, "concert", `${piece}.json`), "utf8")), ears = fs.existsSync(path.join(here, "concert", `${piece}.mjs`)) ? await import(`./concert/${piece}.mjs`) : {};
const USER = { actor: "user:local", userAction: true }, wait = ms => new Promise(r => setTimeout(r, ms)), OVER = ["done", "failed", "stopped", "denied"];
const root = path.resolve(flags.out ?? path.join(here, "../.scratch-real", `concert-${new Date().toISOString().slice(5, 19).replace(/[:T]/g, "-")}`)), from = Date.now(), at = () => (Date.now() - from) / 1000;
fs.mkdirSync(path.join(root, "pictures"), { recursive: true });
const cut = (t, n) => { const s = String(t).replace(/\s+/g, " "); return s.length > n ? `${s.slice(0, n)}…` : s; };
const say = (kind, text) => { const l = `${at().toFixed(1).padStart(6)} s  ${kind.padEnd(9)} ${text}`; fs.appendFileSync(path.join(root, "timeline.txt"), `${l}\n`); console.log(l.slice(0, 260)); };
const inputs = { ...score.inputs, ...(flags.with ? JSON.parse(flags.with) : {}), date: new Date().toISOString().slice(0, 10) }, given = { ...inputs };
// In a sentence a file is called by its name; an Action gets the whole path.
const put = (s, whole) => s.replace(/\{(\w+)\}/g, (all, k) => given[k] === undefined ? all : whole ? /^C:/.test(given[k]) ? path.join(display.home, given[k].slice(3).replace(/\\/g, "/")) : given[k] : String(given[k]).replace(/^C:\\(?:.*\\)?/, ""));
const ai = await copilot(), names = [...new Set(score.steps.map(s => s.app))];
const display = await openDisplay({ programs: names, width: 1920, height: 1200 }), helper = x11Helper(), links = [];
// Goes on with what an earlier play made.
if (flags.home) { fs.cpSync(flags.home, display.home, { recursive: true }); const p = JSON.parse(fs.readFileSync(path.join(flags.home, "piece.json"), "utf8")); for (const k of ["part", "picture", "drawing", "sheet"]) if (p[k]) given[k] = `C:\\${p[k]}`; for (const k of ["volume", "weight"]) if (p[k]) given[k] = p[k].value; }
const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8"));
const brain = ai.plugin({ most: Number(flags.credits ?? 20), said: c => { say("model", `${(c.ms / 1000).toFixed(1)} s, ${c.credits.toFixed(3)} credits: ${cut(c.tools.join(" | ") || c.text, 300)}`); fs.appendFileSync(path.join(root, "model.jsonl"), `${JSON.stringify({ at: at(), ms: c.ms, credits: c.credits, tools: c.tools, text: c.text })}\n`); } });
const spy = link => ({ ...link, get alive() { return link.alive; }, request: async (op, p, ms) => {
  const r = await link.request(op, p, ms);
  if (["act", "programs.open", "pictures.draw"].includes(op)) say(op, `${cut(JSON.stringify(p.actions ?? p), 260)} → ${r?.status ?? "ok"}${r?.reason ? ` (${cut(r.reason, 160)})` : ""}`);
  return r;
} });
const host = await createTestHost([{ manifest, definition: createPlugin({ lang: "en", link: async () => { const l = await display.link(helper); links.push(l); return spy(l); } }) }, brain.plugin],
  { "pkm.settings": { values: p => ({ values: p?.plugin === "pkm.model-copilot" ? {} : { model: `pkm.model-copilot/${flags.model ?? "claude-haiku-5.5"}` } }) } });
const data = host.dataDir("pkm.desktop"), keeps = ["user-manuals", "ways.json"];
if (flags.manuals) for (const k of keeps) if (fs.existsSync(path.join(flags.manuals, k))) fs.cpSync(path.join(flags.manuals, k), path.join(data, k), { recursive: true });
const call = (m, a = {}) => host.call("pkm.desktop", m, a, undefined, USER), eye = await display.link(helper);
const picture = async name => { const o = await eye.request("observe", { image: { what: "screen", maxEdge: 1600 }, quality: 80 }).catch(() => null); if (o?.image) fs.writeFileSync(path.join(root, "pictures", `${name}.jpg`), Buffer.from(o.image, "base64")); };

/** He answers what is asked: yes to the start, his first offer to a question, "keep going" at a limit. */
async function attend(taskId, minutes) {
  const asked = new Set();
  for (const end = Date.now() + minutes * 60_000; ; await wait(150)) {
    const view = (await call("tasks.get", { taskId })).task;
    if (OVER.includes(view.state)) return view;
    if (Date.now() > end) { await call("user.control", { taskId, op: "stop" }).catch(() => undefined); await wait(1500); return { ...view, state: "late", reason: `not over after ${minutes} minutes` }; }
    const card = links.at(-1)?.alive ? (await links.at(-1).request("sim.state").catch(() => null))?.overlay?.card : null, a = view.trail?.asks, r = view.request, c = view.confirm;
    if (card?.card === "grant" && !asked.has("grant")) { asked.add("grant"); await links.at(-1).request("sim.physical", { kind: "card", card: "grant", button: "allow" }); }
    else if (a && !asked.has(a.id)) { asked.add(a.id); const b = a.buttons.find(b => b.main && b.id !== "show") ?? a.buttons.find(b => b.id !== "stop" && b.id !== "show") ?? a.buttons[0]; say("asks", `${cut(a.text, 200)} → ${b.label}`); await call("trail.answer", { taskId, ask: a.id, button: b.id }); }
    else if (c && !asked.has(c.confirmId)) { asked.add(c.confirmId); say("asks", `review: ${cut(c.label, 200)} → yes`); await call("user.confirm", { taskId, confirmId: c.confirmId, decision: "proceed" }); }
    else if (r && !asked.has(r.id)) {
      asked.add(r.id); say("asks", cut(`${r.type}: ${r.question ?? r.why ?? ""}`, 200));
      if (r.type === "more") await call("user.answer", { taskId, requestId: r.id, action: "keep" });
      else if (r.type === "answer" && asked.size < 12) await call("user.answer", { taskId, requestId: r.id, ...(r.choices?.length ? { action: "choice-0" } : { action: "text", text: "You decide." }) });
      else await call("user.control", { taskId, op: "stop" });
    }
  }
}
const nano = () => brain.spent.nano / 1e9, task = async (goal, app, minutes = 8) => attend((await call("user.start", { goal, app, credits: 8 })).taskId, minutes);
const number = (text, of) => { const all = [...String(text).matchAll(/-?\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g)].map(m => Number(m[0].replace(/[ ,]/g, ""))); return ears.pick?.(of, all, given) ?? all.at(-1) ?? null; };
const play = { piece, inputs, steps: [] }, only = flags.only?.split(",");
for (const s of score.steps) {
  if (only && !only.includes(s.id)) continue;
  const at0 = Date.now(), n0 = nano(), line = { id: s.id, instrument: s.instrument, state: "waiting" };
  play.steps.push(line);
  const missing = s.needs.filter(n => given[n] === undefined);
  if (missing.length) { Object.assign(line, { state: "blocked", why: `needs ${missing.join(", ")}` }); say("step", `${s.id}: blocked, ${line.why}`); continue; }
  say("step", `${s.id}: ${s.instrument}`); line.state = "running";
  try {
    let said = "";
    if (s.call) {
      const own = attendOwn(), r = await host.call("pkm.desktop", s.call.method, Object.fromEntries(Object.entries(s.call.with).map(([k, v]) => [k, typeof v === "string" ? put(v, true) : v])), undefined, USER).finally(() => own.stop());
      line.output = r; said = JSON.stringify(r);
      if (r?.$failed) throw new Error(`${s.call.tool}: ${r.$failed.message}`);
    }
    const goal = s.do ?? s.then;
    if (goal) { const v = await task(put(goal), PROGRAMS[s.app].name); line.values = v.values; said = v.result?.summary ?? v.reason ?? ""; line.said = said; if (v.state !== "done") line.not = `${v.state}: ${v.reason ?? ""}`; }
    line.state = line.not ? "failed" : "reported";
    if (s.brings.file) { const f = path.join(display.home, s.brings.file), there = fs.existsSync(f) ? f : find(s.brings.file); if (there) { given[s.id] = `C:\\${path.relative(display.home, there)}`; line.file = given[s.id]; } else line.why = `${s.brings.file} is not there`; }
    if (s.brings.number) { const v = number(Object.values(line.values ?? {}).at(-1) ?? said, s.id); if (v === null) line.why = "no number in what it said"; else { given[s.id] = v; line.number = v; } }
    const heard = line.why ? { ok: false, why: line.why } : await (ears.hears?.[s.id]?.({ given, file: line.file && path.join(display.home, line.file.slice(3).replace(/\\/g, "/")), number: line.number, sh: (c, a) => execFileSync(c, a, { encoding: "utf8", timeout: 120_000 }) }) ?? { ok: null, why: "nobody listens to this step" });
    if (heard.ok) line.state = "verified"; else if (heard.ok === false) line.state = "wrong";
    line.heard = heard.why ?? heard.saw;
  } catch (error) { Object.assign(line, { state: "failed", why: cut(error.message, 400) }); }
  Object.assign(line, { s: Math.round((Date.now() - at0) / 100) / 10, credits: Math.round((nano() - n0) * 1000) / 1000 });
  await picture(s.id); say("step", `${s.id}: ${line.state} · ${cut(line.heard ?? line.why ?? "", 220)} · ${line.s} s · ${line.credits} credits`);
}
/** What an Action asks for while it works in a session of its own. */
function attendOwn() { let on = true; (async () => { while (on) { const card = links.at(-1)?.alive ? (await links.at(-1).request("sim.state").catch(() => null))?.overlay?.card : null; if (card?.card === "grant") await links.at(-1).request("sim.physical", { kind: "card", card: "grant", button: "allow" }).catch(() => undefined); await wait(200); } })(); return { stop() { on = false; } }; }
/** Another name than was asked for: the newest file of that kind. */
function find(name) { const all = []; const go = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (!e.name.startsWith(".")) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== "snap") go(f); } else if (path.extname(f).toLowerCase() === path.extname(name).toLowerCase()) all.push(f); } }; go(display.home); return all.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]; }
play.whole = only ? null : await (ears.whole?.({ given, home: display.home, steps: play.steps, sh: (c, a) => execFileSync(c, a, { encoding: "utf8", timeout: 120_000 }) }) ?? null);
Object.assign(play, { s: Math.round(at()), credits: Math.round(nano() * 1000) / 1000 });
fs.writeFileSync(path.join(root, "play.json"), JSON.stringify(play, null, 1));
// For the piece's own ear (concert/ear.sh): the files beside it, the numbers with their units.
const base = f => f && path.basename(f.replace(/\\/g, "/")), { density, date, ...sizes } = inputs;
fs.writeFileSync(path.join(root, "home.piece.json"), JSON.stringify({ goal: score.title, inputs: sizes, density: density * 1000, date, log: "../timeline.txt", part: base(given.part), picture: base(given.picture), drawing: base(given.drawing), sheet: base(given.sheet), ...(given.volume ? { volume: { value: given.volume, unit: "mm3" } } : {}), ...(given.weight ? { weight: { value: given.weight, unit: "g" } } : {}) }, null, 1));
fs.cpSync(display.home, path.join(root, "home"), { recursive: true, filter: f => !path.basename(f).startsWith(".") && !path.relative(display.home, f).startsWith("snap") });
fs.renameSync(path.join(root, "home.piece.json"), path.join(root, "home", "piece.json"));
if (flags.manuals) { fs.mkdirSync(flags.manuals, { recursive: true }); for (const k of keeps) if (fs.existsSync(path.join(data, k))) fs.cpSync(path.join(data, k), path.join(flags.manuals, k), { recursive: true }); }
console.log(`\n${play.steps.map(l => `${l.state.padEnd(9)} ${l.id.padEnd(8)} ${String(l.s ?? "").padStart(6)} s ${String(l.credits ?? "").padStart(6)}  ${cut(l.heard ?? l.why ?? l.not ?? "", 160)}`).join("\n")}\nwhole: ${JSON.stringify(play.whole)}\n${play.s} s, ${play.credits} credits → ${root}`);
await eye.kill(); for (const l of links) await l.kill(); await host.dispose(); await display.close(); await ai.dispose(); process.exit();
