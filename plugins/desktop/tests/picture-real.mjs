// A picture task given in words to desktop_task with a real model, in a drawing program nobody knows (fake desktop, another one each time):
//   PKM_SOCKET=<kernel.sock of a PKM with Copilot> node tests/picture-real.mjs <model> <credits in all> <tasks> [seed]
// Judged by what is on the paper, not by what the model says. PICTURE=0: a task without a file ("a house with a red roof").
import fs from "node:fs"; import net from "node:net"; import path from "node:path";
import { createTestHost } from "@pkm/sdk/testing"; import { createPlugin } from "../dist/index.js"; import { simHelper, stdioLink } from "./support/sim.mjs"; import { apart, landscape } from "./support/hills.mjs";
const rpc = (method, params) => new Promise((ok, no) => { const s = net.connect(process.env.PKM_SOCKET); let b = ""; s.on("data", d => { b += d; if (b.endsWith("\n")) { s.end(); const r = JSON.parse(b); r.error ? no(new Error(r.error.message)) : ok(r.result); } }); s.on("error", no); s.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`); });
const [MODEL = "claude-haiku-5.5", most = "5", tasks = "4", seed0 = "1"] = process.argv.slice(2), bin = simHelper(), manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url))), links = [], USER = { actor: "user:local", userAction: true }; let nano = 0, dearest = 0, calls = 0;
/** Pictures of the fake desktop for the model: only in that kernel's memory, for a minute. */
async function there(context, ref) {
  const bytes = await context.blobs.bytes(ref), { upload } = await rpc("blobs.create", { memory: true, ttlMs: 60_000 }); for (let i = 0; i < bytes.length; i += 512 * 1024) await rpc("blobs.append", { upload, base64: Buffer.from(bytes.subarray(i, i + 512 * 1024)).toString("base64") }); const r = await rpc("blobs.commit", { upload }); return { $blob: r.$blob ?? r.blob?.$blob ?? r.blob ?? r.id ?? r, size: bytes.length, memory: true };
}
const model = { manifest: { schema: "pkm.plugin/v3", id: "test.model", name: "Real", description: "real", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, requires: { capabilities: { "pkm.desktop": 1 } }, files: {} },
  definition: { capabilities: { "pkm.model": { describe: () => ({ kind: "copilot", label: "Real", configured: true, auth: "ok", embeddings: false }), models: () => ({ models: [{ id: MODEL, label: MODEL, contextWindow: 128000, maxOutputTokens: 8000, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
    chat: async (p, context) => {
      if (nano + dearest > Number(most) * 1e9) throw new Error("the credits of this test are used up");
      const messages = await Promise.all(p.messages.map(async m => ({ ...m, content: Array.isArray(m.content) ? await Promise.all(m.content.map(async c => c.type === "image" ? { ...c, image: await there(context, c.image) } : c)) : m.content })));
      const r = await rpc("capabilities.call", { capability: "pkm.model", provider: "pkm.model-copilot", method: "chat", params: { ...p, messages, model: MODEL } }), v = r.value ?? r.result ?? r, n = v.usage?.copilotNanoAiu ?? 0; nano += n; dearest = Math.max(dearest, n); calls++; return v; } } } } };
const host = await createTestHost([{ manifest, definition: createPlugin({ lang: "en", timing: { grantTimeoutMs: 5000, noticeMs: 0 }, link: async () => { const l = stdioLink(bin); links.push(l); await l.ready; return l; } }) }, model], { "pkm.settings": { values: () => ({ values: { model: `test.model/${MODEL}` } }) } });
const wait = ms => new Promise(r => setTimeout(r, ms)), dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? ".", "pkm-real-"));
for (let n = 0; n < Number(tasks); n++) {
  const seed = Number(seed0) + n, pic = landscape(seed), file = path.join(dir, `hills-${seed}.png`), was = nano, called = calls, from = Date.now();
  fs.writeFileSync(file, pic.png);
  const goal = process.env.PICTURE === "0" ? "Draw a house with a red roof in Daub, large, in the middle of the paper." : `Draw the picture ${file} in the program Daub. It may take 15 seconds.`;
  const r = await host.callTool("pkm.desktop", "desktop_task", { goal }), { taskId } = r.content ? JSON.parse(r.content[0].text) : r, l = links.at(-1);
  await l.request("sim.scene", { show: "atelier", seed });
  await l.request("sim.physical", { kind: "card", card: "grant", button: "allow" });
  let t; do { await wait(200); ({ task: t } = await host.call("pkm.desktop", "tasks.get", { taskId })); if (Date.now() - from > 240_000) break; } while (!["done", "failed", "stopped", "denied"].includes(t.state));
  const off = await apart(l, pic);
  console.log(`${MODEL} · seed ${seed}: ${t.state}${process.env.PICTURE === "0" ? "" : `, ${off.toFixed(0)} of 255 from the picture${off < 34 ? " ✓" : " ✗"}`} · ${((nano - was) / 1e9).toFixed(3)} credits, ${calls - called} calls · ${((Date.now() - from) / 1000).toFixed(0)} s | ${t.result?.summary ?? t.reason ?? ""}`);
  for (const s of t.steps) console.log(`   ${s.status} ${s.intent}${s.error ? `: ${s.error}` : ""} [${s.actions.join(", ").slice(0, 160)}]`);
  if (process.env.SHOW) fs.writeFileSync(`${process.env.SHOW}-${seed}.json`, JSON.stringify({ w: 160, h: 100, px: await l.request("sim.atelier", { across: 160, down: 100 }) }));
}
for (const l of links) await l.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit();
