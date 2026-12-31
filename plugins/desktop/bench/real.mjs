#!/usr/bin/env node
// Desktop Control in a REAL program, without anybody's screen, with a real model:
//   node plugins/desktop/bench/real.mjs <program> explore
//   node plugins/desktop/bench/real.mjs <program> task "<sentence>"
// <program>: a name of PROGRAMS in tests/support/x11.mjs; for a task also several on one display: freecad,kolourpaint,calculator,writer. It uses the plugin as it is in this checkout (`npm run build` first).
//   --lanes n       so many at the same time, each on its own display        --credits c   at most, per lane (10)
//   --minutes m     at most (10)                                              --model id    (claude-haiku-5.5)
//   --manuals dir   what was learned is taken from there and kept there       --out dir     (.scratch-real/<program>-<time>)
//   --ask main|stop what "he" answers when PKM asks: its main button, or Stop (main)
//   --all 1        the timeline has every call to the helper, not only what presses and types
//   --exam yes      with explore: only the exams of what the manual (--manuals) knows already
//   --console yes  what is typed into a console of the program is allowed (no)
//   --file path     put into his home first, as C:\<name>                     --lang en|zh-hans
//   --open path     put into his home and open in the program before the start, as his own work
//   --fault text-in-click   once, a text to be typed is put into the click before it, as a model did by itself (a false "done")
//   --depth 3|5|0  how many levels exploring goes in, 0 is all (3)              --under area   only this area of its manual, down to its end
//   --screen 1920x1200   how large the screen is (1600x1000)
//   --nameless 1    its buttons say no name, as in a program that draws them itself
// Out come, for each lane: result.txt (what it says, in words), timeline.txt (every model call, every action, every question, with times),
// pictures/<seconds>.jpg of the whole screen whenever it changed, sent/ (the pictures the model got), home/ (the files the program saved), manual/ (what it learned), and what "Copy result" gives.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import { createPlugin } from "../dist/index.js";
import { openDisplay, PROGRAMS, lacks, x11Helper } from "../tests/support/x11.mjs";
import { copilot } from "./model.mjs";

const args = process.argv.slice(2), flags = {};
for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
const [names = "", mode, sentence] = args, all = names.split(","), name = all[0], USER = { actor: "user:local", userAction: true }, wait = ms => new Promise(r => setTimeout(r, ms));
if (!all.every(n => PROGRAMS[n]) || all.length > 1 && mode !== "task" || !["explore", "task"].includes(mode) || mode === "task" && !sentence) { console.error(`node real.mjs <${Object.keys(PROGRAMS).join("|")}> explore|task "<sentence>" [--lanes n] [--credits c] [--minutes m] [--model id] [--manuals dir] [--out dir] [--ask main|stop] [--file path]`); process.exit(2); }
const why = lacks(...all), helper = why ? null : x11Helper();
if (why || !helper) { console.error(why || "the helper could not be built"); process.exit(2); }
const { lanes = 1, credits = 10, minutes = 10, model = "claude-haiku-5.5", manuals, ask = "main", lang = "en" } = flags;
const root = path.resolve(flags.out ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.scratch-real", `${name}-${new Date().toISOString().slice(5, 19).replace(/[:T]/g, "-")}`));
const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8")), OVER = ["done", "failed", "stopped", "denied"];

const cut = (t, n) => { const s = String(t).replace(/\s+/g, " "); return s.length > n ? `${s.slice(0, n)}…` : s; };
/** An action in few words: `click 312,88`, `type "…"`. */
const brief = a => [a.type, a.app, a.key ?? a.keys?.join("+"), a.text !== undefined ? JSON.stringify(cut(a.text, 60)) : "", a.name, typeof a.x === "number" ? `${Math.round(a.x)},${Math.round(a.y)}` : "",
  a.path ? `${a.path.length} points` : "", a.to ? `to ${JSON.stringify(a.to)}` : "", a.strokes ? `${a.strokes.length} strokes` : ""].filter(Boolean).join(" ");

async function lane(n, ai) {
  const out = Number(lanes) > 1 ? path.join(root, String(n)) : root, from = Date.now(), at = () => (Date.now() - from) / 1000;
  fs.mkdirSync(path.join(out, "pictures"), { recursive: true });
  const say = (kind, text) => { const line = `${at().toFixed(1).padStart(6)} s  ${kind.padEnd(8)} ${text}`; fs.appendFileSync(path.join(out, "timeline.txt"), `${line}\n`); if (Number(lanes) === 1) console.log(line.slice(0, 220)); };
  const display = await openDisplay({ programs: all, ...(flags.screen ? { width: Number(flags.screen.split("x")[0]), height: Number(flags.screen.split("x")[1]) } : {}), nameless: !!flags.nameless }), ends = [async () => { fs.writeFileSync(path.join(out, "display.log"), display.log()); await display.close(); }];
  try {
    if (flags.file) fs.copyFileSync(flags.file, path.join(display.home, path.basename(flags.file)));
    // A second helper only looks: its pictures change nothing for the one that works.
    const eye = await display.link(helper); let last = "", eyes = true;
    const picture = async force => { const o = await eye.request("observe", { image: { what: "screen", maxEdge: 1600 }, quality: 80 }).catch(() => null); if (!o?.image || o.image === last && !force) return; last = o.image; fs.writeFileSync(path.join(out, "pictures", `${at().toFixed(1).padStart(6, "0")}.jpg`), Buffer.from(o.image, "base64")); };
    const looking = (async () => { while (eyes) { await picture(); await wait(1000); } })();
    ends.unshift(async () => { eyes = false; await looking; await picture(true); await eye.kill(); });
    if (flags.open) {
      const file = path.basename(flags.open); fs.copyFileSync(flags.open, path.join(display.home, file));
      await eye.request("session.begin", { speed: "fast" });
      const r = await eye.request("act", { actions: [{ type: "open", app: PROGRAMS[name].exe, target: `C:\\${file}`, reviewed: true }] }); await eye.request("session.end", { putBack: false });
      let title = ""; for (const end = Date.now() + 15_000; !title.includes(path.parse(file).name) && Date.now() < end; await wait(200)) title = (await eye.request("observe", { image: { what: "none" } })).foreground?.title ?? "";
      if (!title.includes(path.parse(file).name)) throw new Error(`${file} did not open: ${JSON.stringify(r).slice(0, 300)}, in front: “${title}”`);
      say("his", `“${title}” is open`);
    }
    let spoilt = false;
    // {triple_click e1}, {type "20"} → {triple_click e1, text "20"}, everywhere in one answer.
    const spoil = flags.fault !== "text-in-click" ? null : r => {
      for (const t of r.toolCalls ?? []) {
        if (spoilt || t.name !== "act") continue;
        let a; try { a = JSON.parse(t.arguments); } catch { continue; }
        const all = []; for (const x of a.actions ?? []) { const last = all.at(-1); if (x.type === "type" && !x.element && /click$/.test(last?.type) && !last.text && (last.element || typeof last.x === "number")) last.text = x.text; else if (x.type === "type" && x.element) { if (last?.type === "triple_click" && last.element === x.element) all.pop(); all.push({ ...x, type: "triple_click" }); } else all.push({ ...x }); }
        if (!all.some(x => /click$/.test(x.type) && x.text)) continue;
        spoilt = true; a.actions = all; t.arguments = JSON.stringify(a); say("fault", `put in: ${cut(t.arguments, 400)}`);
      }
      return r;
    };
    const had = new Set(), brain = ai.plugin({ most: Number(credits), spoil, said: c => {
      for (const p of c.pictures) if (!had.has(p.id)) { had.add(p.id); fs.mkdirSync(path.join(out, "sent"), { recursive: true }); fs.writeFileSync(path.join(out, "sent", `${at().toFixed(1).padStart(6, "0")}-${had.size}.jpg`), p.bytes); }
      say("model", `${(c.ms / 1000).toFixed(1)} s, ${c.credits.toFixed(3)} credits: ${cut(c.tools.join(" | ") || c.text, 400)}`);
      fs.appendFileSync(path.join(out, "model.jsonl"), `${JSON.stringify({ at: at(), ms: c.ms, credits: c.credits, tools: c.tools, text: c.text, asked: c.params.messages.map(m => ({ role: m.role, content: typeof m.content === "string" ? m.content : m.content.map(p => p.type === "text" ? p.text : `[${p.type}]`).join("\n") })) })}\n`);
    } });
    const links = [], spy = link => ({ ...link, get alive() { return link.alive; }, request: async (op, p, ms) => {
      const began = Date.now(), quiet = !["act", "stretch.run", "pictures.draw", "programs.open", "session.begin", "session.end"].includes(op);
      try {
        const r = await link.request(op, p, ms);
        if (!quiet || flags.all && !/^(observe|panel|sim\.|texts|under)/.test(op)) say(op, `${cut((p?.actions ?? []).map(brief).join("; ") || JSON.stringify(p), 300)} → ${r?.status ?? "ok"}${r?.reason ? ` (${cut(r.reason, 200)})` : ""}, ${Date.now() - began} ms`);
        return r;
      } catch (error) { if (link.alive) say(op, `${cut(JSON.stringify(p), 200)} → ${cut(error.message, 200)}`); throw error; }
    } });
    const definition = createPlugin({ lang, link: async () => { const l = await display.link(helper); links.push(l); return spy(l); } });
    const values = plugin => ({ values: plugin === "pkm.model-copilot" ? {} : { model: `pkm.model-copilot/${model}` } });
    const host = await createTestHost([{ manifest, definition }, brain.plugin], { "pkm.settings": { values: p => values(p?.plugin) } });
    ends.unshift(async () => { for (const l of links) await l.kill(); await host.dispose(); });
    const kept = path.join(host.dataDir("pkm.desktop"), "user-manuals");
    if (manuals && fs.existsSync(manuals)) fs.cpSync(manuals, kept, { recursive: true });
    const call = (m, a = {}) => host.call("pkm.desktop", m, a, undefined, USER), title = all.map(n => PROGRAMS[n].name).join(", ");
    say("begins", `${title}, ${mode}${sentence ? `: ${sentence}` : ""} · ${model}`);
    const { taskId } = mode === "explore" ? { taskId: (await call("learn.start", { app: title, limit: Number(credits), depth: Number(flags.depth ?? 3), ...(flags.under ? { under: { area: flags.under, name: flags.under } } : {}), ...(flags.exam === "yes" ? { exam: true } : {}) }), (await call("learn.get")).session?.taskId) } : await call("user.start", { goal: sentence, ...(all.length === 1 ? { app: title } : {}), credits: Number(credits) });
    const told = new Map(), asked = new Set(), again = new Map();
    let view, session;
    for (const end = Date.now() + minutes * 60_000; ; await wait(150)) {
      session = mode === "explore" ? (await call("learn.get")).session : null;
      view = (await call("tasks.get", { taskId: session?.taskId ?? taskId })).task;
      for (const s of [...(view.trail?.steps ?? []), ...(session?.items ?? []).map(i => ({ id: i.id ?? i.name, state: i.state, words: `${i.area} › ${i.name}`, saw: i.saw, why: i.why }))]) {
        const now = `${s.state} ${s.words}${s.saw ? ` | ${s.saw}` : ""}${s.why ? ` | ${s.why}` : ""}${s.turns?.length ? ` | ${s.turns.at(-1)}` : ""}`;
        if (told.get(s.id) !== now && s.state !== "next") { told.set(s.id, now); say("step", cut(now, 300)); }
      }
      if (session ? ["done", "failed", "stopped"].includes(session.state) : OVER.includes(view.state)) break;
      if (Date.now() > end) { say("late", `not over after ${minutes} minutes: ${view.state}`); await call(mode === "explore" ? "learn.stop" : "user.control", { taskId: view.id, op: "stop" }).catch(() => undefined); await wait(1500); break; }
      const card = links.at(-1)?.alive ? (await links.at(-1).request("sim.state").catch(() => null))?.overlay?.card : null, a = view.trail?.asks;
      if (card?.card === "grant" && !asked.has("grant")) { asked.add("grant"); say("asks", `${cut((card.rows ?? []).map(r => r.text).filter(Boolean).join(" / "), 500)} → Allow`); await links.at(-1).request("sim.physical", { kind: "card", card: "grant", button: "allow" }); }
      else if (a && !asked.has(a.id)) {
        asked.add(a.id);
        // When his answer does not help he takes the next one, and Stop last. There is no hand here that could show anything.
        const n = again.get(a.text) ?? 0, order = a.buttons.filter(b => b.id !== "show").sort((x, y) => (x.id === "stop") - (y.id === "stop") || !!y.main - !!x.main); again.set(a.text, n + 1);
        const b = ask === "stop" ? a.buttons.find(b => b.id === "stop") ?? a.buttons[0] : order[Math.min(n, order.length - 1)];
        say("asks", `${cut(a.text, 300)} ${a.buttons.map(b => `[${b.label}]`).join(" ")} → ${b?.label}`);
        await picture(true); await call("trail.answer", { taskId: view.id, ask: a.id, button: b?.id });
      } else if (view.confirm && !asked.has(view.confirm.confirmId)) {
        // A console may do everything: No is its main button, as for him.
        const { confirmId, label = "" } = view.confirm, yes = ask !== "stop" && (!/console|控制台/i.test(label) || flags.console === "yes");
        asked.add(confirmId); say("asks", `review: ${cut(JSON.stringify(view.confirm), 300)} → ${yes ? "Go on" : "Stop"}`); await call("user.confirm", { taskId: view.id, confirmId, decision: yes ? "proceed" : "stop" });
      }
      // What the task may use is used up; at --credits it ends in any case.
      else if (view.request?.type === "more" && ask !== "stop" && !asked.has(view.request.id)) { asked.add(view.request.id); say("asks", `${view.request.why} used up (${view.request.n}) → Keep going`); await call("user.answer", { taskId: view.id, requestId: view.request.id, action: "keep" }); }
      // A question: the first of the answers it offers, or that it may decide.
      else if (view.request?.type === "answer" && ask !== "stop" && !asked.has(view.request.id) && asked.add(view.request.id).size < 12) {
        const { id, question, choices = [] } = view.request; say("asks", `${cut(question, 300)} [${choices.join("] [")}] → ${choices[0] ?? "you decide"}`); await picture(true);
        await call("user.answer", { taskId: view.id, requestId: id, ...(choices.length ? { action: "choice-0" } : { action: "text", text: "You decide. If it is about a file: any name, in the folder that is offered." }) });
      }
      // Only he could do that, and he is not there.
      else if (view.request && !asked.has(view.request.id)) { asked.add(view.request.id); say("asks", `${cut(JSON.stringify(view.request), 400)} → nobody is there: Stop`); await picture(true); await call("user.control", { taskId: view.id, op: "stop" }); }
    }
    if (manuals && fs.existsSync(kept)) fs.cpSync(kept, manuals, { recursive: true });
    if (fs.existsSync(kept)) fs.cpSync(kept, path.join(out, "manual"), { recursive: true });
    const result = session ? [`${title}: ${session.state}${session.why ? ` (${session.why})` : ""} · new ${session.fresh}, confirmed ${session.confirmed}, given up ${session.given ?? 0} · ${session.cover?.used} of ${session.cover?.of} buttons used (${session.cover?.tried} tried)`,
      ...(session.cover?.left?.length ? [`left: ${session.cover.left.join(", ")}`] : []), ...session.items.map(i => `[${i.state}] ${i.area} › ${i.name}: ${i.saw ?? ""}${i.why && i.why !== i.saw ? ` | ${i.why}` : ""}`)]
      : [`“${sentence}” in ${title}: ${view.state}: ${view.result?.summary ?? view.reason ?? ""}`, ...(view.trail?.steps ?? []).map(s => `[${s.state}] ${s.words}${s.saw ? `: ${s.saw}` : ""}${s.why ? ` | ${s.why}` : ""}`), ...(view.steps ?? []).map(s => `  ${s.status} ${s.intent}${s.error ? `: ${s.error}` : ""} [${cut(s.actions.join(", "), 200)}]`)];
    result.push(`${at().toFixed(0)} s, ${(brain.spent.nano / 1e9).toFixed(3)} credits in ${brain.spent.calls} model calls`);
    fs.writeFileSync(path.join(out, "result.txt"), `${result.join("\n")}\n`);
    const copy = await call(session ? "learn.copy" : "loop.copy").catch(() => null);
    if (copy?.text) fs.writeFileSync(path.join(out, "copy.txt"), copy.text);
    fs.cpSync(display.home, path.join(out, "home"), { recursive: true, filter: f => !path.basename(f).startsWith(".") && !path.relative(display.home, f).startsWith("snap") });
    say("ends", result[0]);
    return { ok: (session?.state ?? view.state) === "done", result, out };
  } finally { for (const end of ends) await end().catch(error => say("ends", `not cleanly: ${error.message}`)); }
}

const ai = await copilot();
try {
  const all = await Promise.all(Array.from({ length: Number(lanes) }, (_, i) => lane(i + 1, ai).catch(error => ({ ok: false, result: [`broke: ${error.stack}`], out: root }))));
  for (const [i, r] of all.entries()) console.log(`${all.length > 1 ? `\n— lane ${i + 1} —\n` : "\n"}${r.result.join("\n")}\n→ ${r.out}`);
  process.exitCode = all.every(r => r.ok) ? 0 : 1;
} finally { await ai.dispose(); }
process.exit();
