#!/usr/bin/env node
// A goal in one sentence, played by PKM's own conductor in a real kernel, with REAL programs on one display and a real small model:
//   PKM_REPO=<core with automations.goal, built> node plugins/desktop/bench/goal.mjs "<sentence>" ["<next sentence>" …] [--programs freecad,kolourpaint] [--credits 25]
//     [--root dir] (kept and used again: what it learned, made and kept) [--out dir] [--minutes 20] [--with '{"6":8}' (what was 6 is 8; the last sentence: the known piece is called with these values, no model reads anything)]
// For each sentence: piece.json (what the conductor did), runs.json (each step with its state, verified or only reported), times, credits, home/ (all files).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { kernelHelpers, pkmRepo } from "../../../test-support/pkm.mjs";
import { openDisplay, x11Helper } from "../tests/support/x11.mjs";
import { copilot } from "./model.mjs";

const args = process.argv.slice(2), flags = {}, here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), platform = `${process.platform}-${process.arch}`;
for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
if (!args.length || !pkmRepo) { console.error("PKM_REPO=… node goal.mjs \"<sentence>\" …"); process.exit(2); }
const out = path.resolve(flags.out ?? path.join(here, ".scratch-real", `goal-${new Date().toISOString().slice(5, 19).replace(/[:T]/g, "-")}`)), from = Date.now(), at = () => (Date.now() - from) / 1000, wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(path.join(out, "pictures"), { recursive: true });
const cut = (t, n) => { const s = String(t).replace(/\s+/g, " "); return s.length > n ? `${s.slice(0, n)}…` : s; };
const say = (kind, text) => { const l = `${at().toFixed(1).padStart(6)} s  ${kind.padEnd(8)} ${text}`; fs.appendFileSync(path.join(out, "timeline.txt"), `${l}\n`); console.log(l.slice(0, 300)); };

// ---- the model: PKM's own provider with this computer's sign-in runs here; the kernel gets a plugin that hands every question on ----
const ai = await copilot(), brain = ai.plugin({ most: Number(flags.credits ?? 25), said: c => { say("model", `${(c.ms / 1000).toFixed(1)} s, ${c.credits.toFixed(3)} credits: ${cut(c.tools.join(" | ") || c.text, 320)}`); fs.appendFileSync(path.join(out, "model.jsonl"), `${JSON.stringify({ at: at(), ms: c.ms, credits: c.credits, tools: c.tools, text: c.text, asked: c.params.messages.map(m => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : `[${p.type}]`).join("\n") })) })}\n`); } });
const provider = brain.plugin.definition.capabilities["pkm.model"];
const context = pictures => ({ id: "pkm.model-copilot", dataDir: path.join(out, "model"), manifest: { contributes: {} }, log: { info() {}, warn() {}, error() {} }, signal: new AbortController().signal, blobs: { bytes: async ref => Buffer.from(pictures[ref.$blob], "base64") }, call: async () => ({ values: {} }), providers: async () => ({ providers: [] }), publish: async () => ({}), store: { get: async () => ({ value: undefined }), commit: async () => ({}) } });
const server = http.createServer((req, res) => { let b = ""; req.on("data", d => { b += d; }); req.on("end", async () => { try { const { method, params, pictures } = JSON.parse(b); res.end(JSON.stringify({ ok: await provider[method](params, context(pictures ?? {}), { caller: "bench", signal: new AbortController().signal, emit: async () => undefined, stream: false }) })); } catch (e) { res.end(JSON.stringify({ error: e.message })); } }); });
await new Promise(r => server.listen(0, "127.0.0.1", r));

const names = (flags.programs ?? "freecad,kolourpaint").split(","), display = await openDisplay({ programs: names, width: 1920, height: 1200 }), eye = await display.link(x11Helper());
const h = await kernelHelpers(), root = path.resolve(flags.root ?? path.join(out, "root")), dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-")), desktop = path.join(dir, "desktop"), model = path.join(dir, "model"), ends = [];
const picture = async name => { const o = await eye.request("observe", { image: { what: "screen", maxEdge: 1600 }, quality: 80 }).catch(() => null); if (o?.image) fs.writeFileSync(path.join(out, "pictures", `${name}.jpg`), Buffer.from(o.image, "base64")); };
let k;
try {
  // The plugin as it is in this checkout, its helper on the display. What it notes of its actions goes to a file.
  for (const part of ["dist", "bin", "ui", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(here, part), path.join(desktop, part), { recursive: true });
  fs.mkdirSync(path.join(desktop, "bin", platform), { recursive: true });
  const listed = await display.listed(), quote = v => `'${String(v).replace(/'/g, `'\\''`)}'`;
  fs.writeFileSync(path.join(desktop, "bin", platform, "pkm-desktop-helper"), `#!/bin/sh\n${Object.entries({ ...display.env, PKM_DESKTOP_X11_PROGRAMS: JSON.stringify(listed) }).map(([n, v]) => `export ${n}=${quote(v)}`).join("\n")}\nexec ${quote(x11Helper())} --backend x11 "$@"\n`, { mode: 0o755 });
  const file = path.join(desktop, "pkm-plugin.json"), m = JSON.parse(fs.readFileSync(file, "utf8"));
  m.version = `99.0.${Math.floor(from / 1000)}`; m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  for (const a of m.contributes.automations) delete a.card.runs.platforms;
  fs.writeFileSync(file, JSON.stringify(m)); execFileSync(process.execPath, [h.pin, "pin", desktop, "dist", "bin", "ui"]);
  fs.mkdirSync(model);
  fs.writeFileSync(path.join(model, "index.mjs"), `const ask = async (method, params, context) => {
  const pictures = {}; for (const m of params?.messages ?? []) if (Array.isArray(m.content)) for (const p of m.content) if (p.type === "image" && p.image?.$blob) pictures[p.image.$blob] = Buffer.from(await context.blobs.bytes(p.image)).toString("base64");
  const r = await (await fetch("http://127.0.0.1:${server.address().port}/", { method: "POST", body: JSON.stringify({ method, params, pictures }) })).json(); if (r.error) throw new Error(r.error); return r.ok; };
export default { capabilities: { "pkm.model": { describe: () => ({ kind: "copilot", label: "GitHub Copilot", configured: true, auth: "ok", embeddings: false }), models: (p, c) => ask("models", p, c), chat: (p, c) => ask("chat", p, c) } } };\n`);
  fs.writeFileSync(path.join(model, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "pkm.model-copilot", name: "GitHub Copilot", description: "The bench's model.", version: `1.0.${Math.floor(from / 1000)}`, apiVersion: 3, runtime: "node", entry: "index.mjs", files: {}, permissions: { network: { allow: [`127.0.0.1:${server.address().port}`] } }, provides: { capabilities: { "pkm.model": { major: 1, multi: true, effects: { describe: "read", models: "read", chat: "external-write" } } } } }));
  execFileSync(process.execPath, [h.pin, "pin", model, "index.mjs"]);
  // His home is that of the display: what a program saves and what an Action reads is the same folder.
  k = h.startKernel(root, ["--test-mode"], { HOME: display.home, PKM_AUTOMATION_CHOOSE_MS: "20000", ...(process.env.PKM_FREECAD ? { PKM_FREECAD: process.env.PKM_FREECAD } : {}) });
  ends.push(() => k.stop());
  const install = await h.firstParty(k, dir);
  for (const p of ["settings", "action-host", "workflows"]) await install(path.join(pkmRepo, "plugins", p));
  await install(model); await k.call("plugins.install", { path: desktop, bundled: true });
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, userAction: true, deadlineMs: 120_000 }), au = (method, params = {}) => cap("pkm.workflows", `automations.${method}`, params);
  const until = async (what, so, ms = 60_000) => { let last; for (const end = Date.now() + ms; ; await wait(200)) { const v = await so().catch(e => { last = e.message; }); if (v) return v; if (Date.now() > end) throw new Error(`${what}: ${last ?? "never"}`); } };
  await until("the Actions", async () => (await au("cards", { names: ["do_in_program", "measure_part", "make_sheet"] }))?.cards?.filter(c => c?.card).length === 3);
  // He allowed each Action once and for always, as with "Allow, and stop asking".
  for (const name of ["do_in_program", "make_plate", "make_part_on_screen", "make_document_on_screen", "make_image_on_screen", "draw_picture", "check_drawing", "read_picture", "measure_part", "picture_of_part", "make_sheet"]) { const a = await au("read", { name }).catch(() => null); if (a?.fingerprint) await au("allow", { name, fingerprint: a.fingerprint, always: true }).catch(e => say("allow", `${name}: ${e.message}`)); }
  say("ready", `${names.join(", ")} · ${root}`);

  /** He says yes to what the desktop asks; his first offer answers a question. */
  const asked = new Set(); let on = true;
  const him = (async () => { while (on) {
    await wait(300);
    const t = (await cap("pkm.desktop", "tasks.list").catch(() => null))?.tasks?.find(t => !["done", "failed", "stopped", "denied"].includes(t.state)); if (!t) continue;
    const once = (id, f) => asked.has(id) ? null : (asked.add(id), f());
    if (t.state === "needs-grant" && !t.thinks) await once(`g:${t.id}`, () => cap("pkm.desktop", "user.grant", { taskId: t.id, decision: "allow" }).catch(e => { asked.delete(`g:${t.id}`); say("him", e.message); }));
    else if (t.confirm) await once(t.confirm.confirmId, () => { say("him", `yes to: ${cut(t.confirm.label, 160)}`); return cap("pkm.desktop", "user.confirm", { taskId: t.id, confirmId: t.confirm.confirmId, decision: "proceed" }); });
    else if (t.trail?.asks) await once(t.trail.asks.id, () => { const b = t.trail.asks.buttons.find(b => b.main && b.id !== "show") ?? t.trail.asks.buttons[0]; say("him", `${cut(t.trail.asks.text, 160)} → ${b.label}`); return cap("pkm.desktop", "trail.answer", { taskId: t.id, ask: t.trail.asks.id, button: b.id }); });
    else if (t.request) await once(t.request.id, () => { say("him", cut(`${t.request.type}: ${t.request.question ?? t.request.why ?? ""}`, 200)); return cap("pkm.desktop", "user.answer", { taskId: t.id, requestId: t.request.id, ...(t.request.type === "more" ? { action: "keep" } : t.request.choices?.length ? { action: "choice-0" } : { action: "text", text: "You decide." }) }); });
  } })().catch(e => say("him", e.message));

  /** What the ear (bench/concert) judges: the values that were asked for, and what each step handed over. Both from the run, nothing from a sentence. */
  const forEar = async (goal, run) => {
    const all = (r, out = []) => { if (r) { out.push(r); for (const s of r.steps) all(s.of, out); } return out; }, runs = all(run), last = f => runs.map(f).filter(v => v !== undefined && v !== null).at(-1), rel = f => f && path.relative(display.home, f);
    const maker = runs.find(r => r.output?.part && r.steps.length && r !== run) ?? runs.find(r => r.output?.part && !r.steps.length); if (!maker) return null;
    const card = (await au("read", { name: maker.name })).automation.card, inputs = {};
    for (const line of card.proof ?? []) { const m = /^\$output\.(\w+) ~= \$inputs\.(\w+)$/.exec(line); if (m) inputs[{ x: "diameter", y: "diameter", z: "thickness" }[m[1]] ?? m[1]] = maker.inputs?.[m[2]] ?? card.inputs.properties[m[2]].default; }
    // A program that chose the sizes he did not say tells them; what he said stands above it.
    if (!card.proof?.some(l => /~= \$inputs/.test(l))) for (const k of ["diameter", "bore", "holes", "thickness", "circle", "hole"]) inputs[k] = maker.inputs?.[k] ?? Math.round(maker.output[k] * 1e6) / 1e6;
    const file = path.join(display.home, `piece-${all.name && path.basename(path.dirname(maker.output.part))}.json`.replace(/[^\w./ -]/g, ""));
    fs.writeFileSync(file, JSON.stringify({ goal, inputs, density: last(r => r.inputs?.density), date: last(r => r.output?.date), part: rel(maker.output.part), picture: rel(last(r => r.output?.picture)), volume: { value: last(r => r.output?.volume), unit: "mm3" }, weight: { value: last(r => r.output?.weight), unit: "g" }, sheet: rel(last(r => r.output?.sheet)), drawing: rel(last(r => r.output?.drawing)) ?? false }, null, 1));
    return `"${path.join(out, "home", path.basename(file))}"`;
  };
  const all = [];
  // His files: --put a.png,b.csv lie in his home; {home} in a sentence is that folder.
  for (const f of (flags.put ?? "").split(",").filter(Boolean)) fs.copyFileSync(f, path.join(display.home, path.basename(f)));
  for (const [i, said] of args.entries()) {
    const goal = said.replaceAll("{home}", display.home);
    const began = Date.now(), n0 = brain.spent.nano, c0 = brain.spent.calls, dirOf = path.join(out, String(i + 1)); fs.mkdirSync(dirOf, { recursive: true });
    say("goal", goal);
    // --compose 6: only how often the score comes out right, nothing is played.
    if (flags.compose) { let ok = 0; for (let n = 0; n < Number(flags.compose); n++) { const c = await au("compose", { goal }).catch(e => ({ problems: [e.message] })), right = !!c.recipe && !c.gaps.length && !c.asks.length; ok += right ? 1 : 0; say("score", right ? c.recipe.steps.map(s => `${s.use}(${Object.keys(s.with).join(",")})`).join(" → ") : `NOT: ${JSON.stringify([c.problems, c.gaps, c.asks]).slice(0, 400)}`); } say("scores", `${ok} of ${flags.compose}: ${goal}`); continue; }
    let p; const fixed = flags.with && i === args.length - 1 && i > 0;
    if (fixed) {
      // As with a click in Automation: the piece that was kept, other values, and nobody reads a sentence.
      const name = all.findLast(l => l.piece.recipe)?.piece.recipe; if (!name) break;
      // {"6": 8}: the input that was 6 is 8 now, whatever it is called.
      const known = Object.entries((await au("read", { name })).automation.card.inputs.properties), inputs = Object.fromEntries(Object.entries(JSON.parse(flags.with)).map(([k, v]) => [known.find(([n, f]) => n === k || String(f.default) === k)?.[0] ?? k, v])), r0 = await au("call", { name, inputs, begin: "verified" }); let r = r0;
      for (const end = Date.now() + Number(flags.minutes ?? 20) * 60_000; !["done", "failed", "cancelled", "unknown"].includes(r.status) && Date.now() < end;) { r = await au("wait", { run: r0.run, seconds: 20 }); await wait(300); }
      p = { goal, state: r.status, recipe: name, inputs, run: r0.run, output: r.output, verified: r.verified, why: r.failed?.message, asked: 0, known: true, lines: [] };
    } else {
      p = await au("goal", { goal }); let told = 0;
      for (const end = Date.now() + Number(flags.minutes ?? 20) * 60_000; Date.now() < end; await wait(500)) { p = await au("goal.get", { id: p.id }); for (; told < p.lines.length; told++) say("piece", p.lines[told].what); if (!["looking", "making", "playing"].includes(p.state)) break; }
    }
    const steps = async id => { const r = await au("get", { run: id }).catch(() => null); if (!r) return null; const s = r.steps ?? r.record?.steps ?? []; return { name: r.name, state: r.state ?? r.status, verified: r.verified, failed: r.failed?.message, inputs: r.inputs ?? r.record?.inputs, output: r.output, seconds: r.seconds, steps: await Promise.all(s.map(async x => ({ id: x.id, state: x.state, verified: x.verified, reused: x.reused, ...(x.run ? { of: await steps(x.run) } : {}) }))) }; };
    const line = { goal, state: p.state, verified: p.verified, why: p.why, s: Math.round((Date.now() - began) / 1000), credits: Math.round((brain.spent.nano - n0) / 1e6) / 1000, calls: brain.spent.calls - c0, piece: p };
    all.push(line);
    fs.writeFileSync(path.join(dirOf, "piece.json"), JSON.stringify(p, null, 1));
    if (p.recipe) fs.writeFileSync(path.join(dirOf, "recipe.json"), JSON.stringify(await au("read", { name: p.recipe }).catch(e => e.message), null, 1));
    const run = p.run ? await steps(p.run) : null;
    if (run) { fs.writeFileSync(path.join(dirOf, "runs.json"), JSON.stringify(run, null, 1)); const f = await forEar(goal, run); if (f) say("ear", `bash bench/concert/ear.sh ${f}`); }
    await picture(`end-${i + 1}`);
    say("ends", `${p.state}${p.verified ? ", verified" : ""}${p.why ? `: ${cut(p.why, 300)}` : ""} · ${line.s} s · ${line.credits} credits in ${line.calls} calls · ${cut(JSON.stringify(p.output ?? {}), 500)}`);
  }
  on = false; await him;
  fs.writeFileSync(path.join(out, "all.json"), JSON.stringify(all, null, 1));
  fs.cpSync(display.home, path.join(out, "home"), { recursive: true, filter: f => !path.basename(f).startsWith(".") && !path.relative(display.home, f).startsWith("snap") });
  console.log(`\n${all.map(l => `${l.state}${l.verified ? " (verified)" : ""}  ${l.s} s  ${l.credits} credits  ${l.calls} calls  ${cut(l.goal, 80)}${l.why ? `\n    ${cut(l.why, 300)}` : ""}`).join("\n")}\n→ ${out}`);
} catch (error) { say("broke", error.stack); process.exitCode = 1; } finally {
  if (k) fs.writeFileSync(path.join(out, "kernel.log"), typeof k.stderr === "function" ? k.stderr() : String(k.stderr ?? ""));
  for (const end of ends) await end()?.catch?.(() => undefined);
  await eye.kill().catch(() => undefined); await display.close(); server.close(); await ai.dispose(); fs.rmSync(dir, { recursive: true, force: true });
}
process.exit();
