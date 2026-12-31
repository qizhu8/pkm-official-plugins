// Are the functions that are called proven really proven? Asked of rules and of a second model, which sees only the function, its steps and the
// evidence, not what the first one thought. Its word is no truth either: "doubtful" means that somebody has to look.
import fs from "node:fs";
import path from "node:path";
import { createTestHost } from "@pkm/sdk/testing";
import { copilot } from "./model.mjs";

const MODEL = "claude-haiku-5.5", read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } }, plain = t => String(t ?? "").replace(/\s+/g, " ").trim();

/** The functions a run calls proven: from its result, the steps from the manual it wrote. */
export function provenOf(dir) {
  const steps = new Map(), look = o => { if (Array.isArray(o)) o.forEach(look); else if (o && typeof o === "object") { if (o.name && Array.isArray(o.steps)) steps.set(plain(o.name).toLowerCase(), { steps: o.steps, check: o.check }); Object.values(o).forEach(look); } }, manual = path.join(dir, "manual");
  if (fs.existsSync(manual)) for (const f of fs.readdirSync(manual, { recursive: true }).filter(f => f.endsWith(".json"))) try { look(JSON.parse(read(path.join(manual, f)))); } catch { /* not a list of functions */ }
  return read(path.join(dir, "result.txt")).split("\n").flatMap(l => { const m = /^\[proven\] (.*?) › (.*?): (.*)$/.exec(l); return m ? [{ name: plain(m[2]), saw: plain(m[3]), ...steps.get(plain(m[2]).toLowerCase()) }] : []; });
}

/** What needs no model: the same evidence for two functions cannot tell them apart. */
export function byRule(list) {
  const seen = new Map(); for (const f of list) seen.set(f.saw, [...seen.get(f.saw) ?? [], f.name]);
  return list.map((f, i) => { const same = seen.get(f.saw).filter(n => n !== f.name); return same.length ? { i, why: `the same evidence as “${same[0]}”` } : null; }).filter(Boolean);
}

const ASK = `You check a test report of a desktop program. Each line is a function, the steps that were done, and the evidence that was seen afterwards. "X is there" means: X was not there before the steps and is there now.
For each line: would this evidence also be there if the function had NOT worked, or does it show something else than what the function's name promises? Opening a dialog proves "open the dialog", not what is done in it: "Replace a word" is not proven by the dialog "Find and Replace".
But a function whose name is only the name of a menu, a group of commands, a tool, a mode or a window is proven when that opened, was listed or was switched on: "Smoothing" by new entries, "Measuring tool" by "is on".
Answer only JSON: {"doubtful":[{"i":<number>,"why":"<at most 12 words>"}]}. Leave out every line whose evidence is good enough. Do not guess: when only the steps are missing, that is no doubt.`;

/** For each run how many are called proven and which of them are doubtful. Kept in `file`: what was judged once is not paid again. */
export async function doubts(runs, file) {
  const kept = JSON.parse(read(file) || "{}"), lists = runs.map(r => ({ name: r.name, list: provenOf(r.dir) })), open = lists.filter(l => l.list.length && (kept[l.name]?.ask !== ASK || JSON.stringify(kept[l.name].of) !== JSON.stringify(l.list)));
  if (open.length) {
    const ai = await copilot(), brain = ai.plugin({ most: 1 }), host = await createTestHost([brain.plugin], { "pkm.settings": { values: () => ({ values: {} }) } });
    try {
      for (const { name, list } of open) {
        const before = brain.spent.nano, text = list.map((f, i) => `${i}. ${f.name} | steps: ${f.steps?.length ? f.steps.map(plain).join("; ").slice(0, 400) : "not known"} | evidence: ${f.saw}`).join("\n");
        const r = await host.call("pkm.model", "chat", { model: MODEL, messages: [{ role: "system", content: ASK }, { role: "user", content: text }], tools: [], maxOutputTokens: 2000 }, undefined, { actor: "user:local", userAction: true });
        const said = JSON.parse(/\{[\s\S]*\}/.exec(r.text)?.[0] ?? "null");
        if (!Array.isArray(said?.doubtful)) throw new Error(`the checking model gave no list for ${name}: ${plain(r.text).slice(0, 200)}`);
        const all = new Map([...said.doubtful.filter(d => list[d.i]), ...byRule(list)].map(d => [d.i, d.why]));
        kept[name] = { ask: ASK, of: list, doubtful: [...all].sort((a, b) => a[0] - b[0]).map(([i, why]) => ({ name: list[i].name, saw: list[i].saw, why })), credits: (brain.spent.nano - before) / 1e9 };
        fs.writeFileSync(file, `${JSON.stringify(kept, null, 1)}\n`);
      }
    } finally { await host.dispose(); await ai.dispose(); }
  }
  const all = lists.map(l => ({ name: l.name, proven: l.list.length, doubtful: kept[l.name]?.doubtful ?? [], credits: l.list.length ? kept[l.name]?.credits ?? 0 : 0 }));
  return { runs: all, credits: all.reduce((n, r) => n + r.credits, 0) };
}
