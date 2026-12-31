// A computer with no recognizer, and his other one with the real models: what is heard through dictation, spoken in real time, and how long it takes.
//   PKM_REPO=… PKM_KERNEL=… node bench/alone.mjs <scratch> <folder of ready parts> <clips manifest> <clips folder> [folder of the plugin of the other computer] [clips] [round trip in ms]
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs"), here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [scratch, parts, manifest, dir, there = here, count = "12", trip = "0"] = process.argv.slice(2);
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, check, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await check().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(100); } };
const proxy = port => new Promise(resolve => { const s = net.createServer(a => { const b = net.connect(port, "127.0.0.1"); for (const [x, y] of [[a, b], [b, a]]) { x.on("data", d => setTimeout(() => y.write(d), trip / 2)); x.on("error", () => {}); x.on("close", () => y.destroy()); } }); s.listen(0, "127.0.0.1", () => resolve(s.address().port)); });
const start = async (name, plugin, all) => {
  const root = path.join(path.resolve(scratch), name), data = path.join(root, ".pkm/kernel/data/pkm.voice/voice");
  fs.mkdirSync(data, { recursive: true });
  if (all) for (const n of fs.readdirSync(parts)) if (!/tts|voxcpm|qwen4/i.test(n)) fs.cpSync(path.join(parts, n), path.join(data, n), { recursive: true });
  const k = await startKernel(root, ["--dev", "--test-mode"]), cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 300_000, ...more });
  for (const p of ["settings", "portal-network"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: path.resolve(plugin), bundled: true });
  await cap("pkm.portal", "rename", { alias: name });
  return { k, cap };
};
const server = await start("A6000", there, true), pc = await start("PC", here, false);
try {
  const { code } = await server.cap("pkm.portal", "invite", { port: 0 }), inside = JSON.parse(Buffer.from(code.slice(8), "base64url").toString("utf8")), url = new URL(inside.u), port = await proxy(Number(url.port));
  url.port = String(port); inside.u = url.href;
  await pc.k.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await pc.cap("pkm.portal", "join", { code: `pkmnet1.${Buffer.from(JSON.stringify(inside)).toString("base64url")}` });
  const ids = await until("both", async () => { const [a, b] = [await server.cap("pkm.portal", "nodes.list"), await pc.cap("pkm.portal", "nodes.list")]; return a.nodes[0]?.presence === "online" && b.nodes[0]?.presence === "online" && { server: a.self.hostId, pc: b.self.hostId }; });
  await server.cap("pkm.portal", "trust.set", { hostId: ids.pc, ownership: "mine" }); await pc.cap("pkm.portal", "trust.set", { hostId: ids.server, ownership: "mine" });
  for (const id of ["gemma-4", "qwen3-asr"]) if ((await server.cap("pkm.voice", "models")).models.find(m => m.id === id)?.installed) { console.log(id, JSON.stringify(await server.cap("pkm.voice", "card", { id }, { userAction: true }))); await server.cap("pkm.voice", "models.use", { id }); }
  console.log("status", JSON.stringify(await until("the offer", async () => { const s = await pc.cap("pkm.speech", "status"); return s.offer && s; })));
  await pc.cap("pkm.voice", "far", { hostId: ids.server });
  const list = JSON.parse(fs.readFileSync(manifest, "utf8")), step = Math.max(1, Math.floor(list.length / count)), ends = [], begins = [];
  const one = async (c, n, note = "") => {
    const b = fs.readFileSync(path.join(dir, c.wav)), at = b.indexOf("data") + 8, rate = b.readUInt32LE(24), raw = b.subarray(at);
    const voice = Buffer.alloc(Math.floor(raw.length / 2 * 16_000 / rate) * 2); for (let j = 0; j < voice.length / 2; j++) voice.writeInt16LE(raw.readInt16LE(Math.min(raw.length / 2 - 1, Math.floor(j * rate / 16_000)) * 2), j * 2);
    const sound = Buffer.concat([Buffer.alloc(16_000), voice, Buffer.alloc(96_000)]), { id } = await pc.cap("pkm.voice", "dictate.open"), t0 = Date.now(), end = 500 + voice.length / 32;
    let first = null, last = null, text = "";
    for (let q = 0, o = 0; o < sound.length; q++, o += 6400) {
      for (const w of (await pc.cap("pkm.voice", "dictate.push", { id, n: q, pcm: sound.subarray(o, o + 6400).toString("base64") })).words) { if (w.text && first === null) first = Date.now() - t0; if (w.ev === "final") { last = Date.now() - t0; text += w.text; } }
      await wait(Math.max(0, t0 + (q + 1) * 200 - Date.now()));
    }
    for (const w of (await pc.cap("pkm.voice", "dictate.close", { id })).words) if (w.ev === "final") { text += w.text; last = Date.now() - t0; }
    if (n > 0) { ends.push(last - end); begins.push(first - 500); }
    console.log(`${n > 0 ? "" : `(${note || "the very first"}) `}${(voice.length / 32_000).toFixed(1)} s | first words ${first - 500} ms | text ${Math.round(last - end)} ms after the end | ${text}\n      said: ${c.text ?? c.say ?? c.ref ?? ""}`);
  };
  for (let i = 0, n = 0; i < list.length && n < Number(count); i += step, n++) await one(list[i], n);
  // The models end after a while. Then: at once, and with a page that was opened five seconds before.
  await wait(100_000); await one(list[0], 0, "after a rest");
  await wait(100_000); await pc.cap("pkm.speech", "warm"); await wait(5000); await one(list[0], 0, "after a rest, the page opened 5 s before");
  const half = (a, q = 0.5) => Math.round(a.sort((x, y) => x - y)[Math.floor(a.length * q)]);
  console.log("first words p50/p90", half(begins), half(begins, .9), "| after the end p50/p90", half(ends), half(ends, .9), JSON.stringify((await pc.cap("pkm.voice", "dictate.state")).where));
} catch (e) { console.log(e.stack, server.k.stderr().slice(-1500), pc.k.stderr().slice(-1500)); process.exitCode = 1; } finally { await Promise.all([server.k.stop(), pc.k.stop()]); process.exit(); }
