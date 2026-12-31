// "Learn a program" on the fake desktop with a real model: node tests/explore-real.mjs <model> <program> [credits]
// Over the sign-in Copilot has on this computer, and its answers come word by word as in PKM (bench/model.mjs); with PKM_SOCKET=<kernel.sock> over that PKM, each answer as a whole.
// Says: done, credits, time. It stops by itself at the credits; the functions the fake program really has are known (TRUE), so a false "proven" is seen.
import fs from "node:fs"; import net from "node:net";
import { createTestHost } from "@pkm/sdk/testing"; import { createPlugin } from "../dist/index.js"; import { simHelper, stdioLink } from "./support/sim.mjs";
import { copilot } from "../bench/model.mjs"; import { fakeWeb } from "./support/web.mjs";

const rpc = (method, params) => new Promise((ok, no) => { const s = net.connect(process.env.PKM_SOCKET); let b = ""; s.on("data", d => { b += d; if (b.endsWith("\n")) { s.end(); const r = JSON.parse(b); r.error ? no(new Error(r.error.message)) : ok(r.result); } }); s.on("error", no); s.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`); });
const [MODEL = "claude-haiku-5.5", app = "Paint", most = "10"] = process.argv.slice(2), bin = simHelper(), manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url))), links = [], USER = { actor: "user:local", userAction: true }; let nano = 0;
const ai = process.env.PKM_SOCKET ? null : await copilot(), brain = ai?.plugin({ most: Number(most) }), spent = () => brain ? brain.spent.nano : nano;
const model = brain ? brain.plugin : { manifest: { schema: "pkm.plugin/v3", id: "test.model", name: "Real", description: "real", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, requires: { capabilities: { "pkm.desktop": 1 } }, files: {} },
  definition: { capabilities: { "pkm.model": { describe: () => ({ kind: "copilot", label: "Real", configured: true, auth: "ok", embeddings: false }), models: () => ({ models: [{ id: MODEL, label: MODEL, contextWindow: 128000, maxOutputTokens: 8000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
    chat: async p => { if (nano > Number(most) * 1e9) throw new Error("the credits of this test are used up"); const r = await rpc("capabilities.call", { capability: "pkm.model", provider: "pkm.model-copilot", method: "chat", params: { ...p, model: MODEL } }), v = r.value ?? r.result ?? r; nano += v.usage?.copilotNanoAiu ?? 0; return v; } } } } };
// WEB=<file>: { Program: [{ url, title, text }] }, pages it finds and reads; they are not part of this repository.
const web = process.env.WEB ? [fakeWeb({ pages: JSON.parse(fs.readFileSync(process.env.WEB, "utf8"))[app] ?? [] }).plugin] : [];
const host = await createTestHost([...web, { manifest, definition: createPlugin({ lang: "en", timing: { grantTimeoutMs: 5000, noticeMs: 0 }, link: async () => { const l = stdioLink(bin); links.push(l); await l.ready; return l; } }) }, model], { "pkm.settings": { values: () => ({ values: { model: `${brain ? "pkm.model-copilot" : "test.model"}/${MODEL}` } }) } });
const call = (m, a = {}) => host.call("pkm.desktop", m, a, undefined, USER), from = Date.now();
// RUNS: so many in a row, each goes on where the one before ended.
for (let n = 1; n <= Number(process.env.RUNS ?? 1); n++) {
  const at = Date.now(), was = spent();
  await call("learn.start", { app, limit: Number(process.env.LIMIT ?? 100) }); await links.at(-1).request("sim.scene", { show: "basics", real: process.env.REAL === "1", gallery: process.env.REAL === "1", calc: true, sci: process.env.SCI === "1", note: true, alone: true }); await links.at(-1).request("sim.physical", { kind: "card", card: "grant", button: "allow" });
  let s; do { await new Promise(r => setTimeout(r, 200)); s = (await call("learn.get")).session; } while (!["done", "failed", "stopped"].includes(s.state) && Date.now() - at < Number(process.env.MOST_S ?? 1200) * 1000);
  console.log(`${MODEL}, ${app}, run ${n}: ${s.state}${s.why ? ` (${s.why})` : ""}: new ${s.fresh}, confirmed ${s.confirmed}, before ${s.before}, given up ${s.given ?? 0}, ${s.cover?.used} of ${s.cover?.of} buttons used (${s.cover?.tried} tried) · ${((spent() - was) / 1e9).toFixed(3)} credits, ${s.calls} calls · ${((Date.now() - at) / 1000).toFixed(1)} s${s.next?.length ? ` · nothing tried yet in: ${s.next.join(", ")}` : ""}`);
  if (s.cover?.left.length) console.log(`  left: ${s.cover.left.join(", ")}`); if (s.example) console.log(`  try: ${s.example.en} / ${s.example.zh}`);
  for (const i of s.items) console.log(`  [${i.state}] ${i.area} › ${i.name}${i.zh ? ` (${i.zh})` : ""}: ${i.saw ?? ""}${i.why && i.why !== i.saw ? ` | ${i.why}` : ""}`);
  if (process.env.COPY) fs.writeFileSync(process.env.COPY.replace(/(\.\w+)?$/, `-${n}$1`), (await call("learn.copy")).text);
}
for (const l of links) await l.kill(); await ai?.dispose(); process.exit();
