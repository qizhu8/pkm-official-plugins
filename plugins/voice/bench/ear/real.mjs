// What PKM's listening really hears: a real kernel, the real plugin with its real files, WAV clips through `pkm.speech transcribe` or a hands-free ear.
// The clips were made by make.py: {id, wav, ref, terms, nums}[] as manifest.json. Writes {id: {text, ms}} for a scorer.
//   PKM_REPO=… PKM_KERNEL=… node bench/ear/real.mjs <scratch> <folder of ready parts, or - to download> <clips manifest> <clips folder> <out.json> <model> [light]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = await import("../../../realbrowser/tests/support/kernel.mjs"), here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), [scratch, parts, manifest, dir, out, model, light] = process.argv.slice(2), root = path.join(path.resolve(scratch), "root");
const data = path.join(root, ".pkm/kernel/data/pkm.voice/voice"), wait = ms => new Promise(r => setTimeout(r, ms));
if (parts !== "-") { fs.mkdirSync(data, { recursive: true }); for (const n of fs.readdirSync(parts)) fs.cpSync(path.join(parts, n), path.join(data, n), { recursive: true, dereference: false }); }
const k = await startKernel(root, ["--dev"]), cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 900_000 });
try {
  for (const p of ["settings", "chat"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  if (process.env.TIDY) { console.log("clean-up card:", JSON.stringify(await k.call("capabilities.call", { capability: "pkm.voice", method: "card", params: { id: "gemma-4" }, deadlineMs: 120_000, userAction: true }).catch(e => e.message))); await cap("pkm.voice", "models.use", { id: "gemma-4" }); } else fs.rmSync(data + "/gemma4-e4b-qat-2026-06", { recursive: true, force: true });
  if (light) await cap("pkm.voice", "models.use", { id: light });
  console.log("card:", JSON.stringify(await k.call("capabilities.call", { capability: "pkm.voice", method: "card", params: { id: model }, deadlineMs: 120_000, userAction: true }).catch(e => e.message)));
  await cap("pkm.voice", "models.use", { id: model });
  console.log("in use:", (await cap("pkm.voice", "models")).models.filter(m => m.use === "listen" && m.inUse).map(m => m.id));
  const res = {}, list = JSON.parse(fs.readFileSync(manifest, "utf8")), base64 = c => fs.readFileSync(path.join(dir, c.wav)).toString("base64");
  await cap("pkm.speech", "transcribe", { base64: base64(list[0]) }); await wait(12_000);
  for (const c of list) { const t = performance.now(), r = await cap("pkm.speech", "transcribe", { base64: base64(c) }); res[c.id] = { text: r.text, ms: Math.round(performance.now() - t) }; }
  if (process.env.LOG) console.log(k.stderr().split("\n").filter(l => /pkm.voice\]/.test(l) && !/gress/.test(l)).slice(-12).join("\n"));
  fs.writeFileSync(out, JSON.stringify({ name: model, out: res }));
  const ms = Object.values(res).map(r => r.ms).sort((a, b) => a - b);
  console.log(list.length, "clips, ms p50/p90", ms[ms.length >> 1], ms[Math.floor(ms.length * 0.9)]);
} catch (e) { console.log(e.message, k.stderr().slice(-1500)); process.exitCode = 1; } finally { await k.stop?.(); process.exit(); }
