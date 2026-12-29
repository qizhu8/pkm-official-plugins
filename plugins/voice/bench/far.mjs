// His other computer listens and speaks: two real kernels joined by the real Portal, the real models on the graphics card of one, only a light
// recognizer on the other. WAV clips through `pkm.speech transcribe` on both; the difference is what the way costs. A line of its own delays every
// byte by half of the round trip (`--trip`, ms). After that the line is cut in the middle: no sentence may be lost.
//   PKM_REPO=… PKM_KERNEL=… node bench/far.mjs <scratch> <folder of ready parts> <clips manifest> <clips folder> <out folder> --trip 0,20,50,100
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel } = await import("../../realbrowser/tests/support/kernel.mjs"), here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [scratch, parts, manifest, dir, out] = process.argv.slice(2), trips = (process.argv[process.argv.indexOf("--trip") + 1] ?? "0").split(",").map(Number);
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, check, ms = 30_000) => { for (const end = Date.now() + ms; ;) { const v = await check().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(100); } };
const line = { trip: 0, cut: false, sockets: new Set() };
const proxy = port => new Promise(resolve => { const s = net.createServer(a => {
  const b = net.connect(port, "127.0.0.1");
  for (const [x, y] of [[a, b], [b, a]]) { line.sockets.add(x); x.on("data", d => setTimeout(() => { if (!line.cut) y.write(d); }, line.trip / 2)); x.on("error", () => {}); x.on("close", () => { line.sockets.delete(x); y.destroy(); }); }
}); s.listen(0, "127.0.0.1", () => resolve(s.address().port)); });
const start = async (name, only) => {
  const root = path.join(path.resolve(scratch), name), data = path.join(root, ".pkm/kernel/data/pkm.voice/voice");
  fs.mkdirSync(data, { recursive: true });
  for (const n of fs.readdirSync(parts)) if (only(n)) fs.cpSync(path.join(parts, n), path.join(data, n), { recursive: true });
  const k = await startKernel(root, ["--dev", "--test-mode"]), cap = (capability, method, params = {}, more = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 300_000, ...more });
  for (const p of ["settings", "chat", "portal-network"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  await cap("pkm.portal", "rename", { alias: name });
  return { k, cap };
};
const light = /^(?:runtime|vad|asr-sense|sense|asr|tts|matcha)/, server = await start("A6000", () => true), pc = await start("PC", n => light.test(n) && !/qwen|gemma/i.test(n));
try {
  const { code } = await server.cap("pkm.portal", "invite", { port: 0 }), inside = JSON.parse(Buffer.from(code.slice(8), "base64url").toString("utf8")), url = new URL(inside.u), port = await proxy(Number(url.port));
  url.port = String(port); inside.u = url.href;
  await pc.k.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await pc.cap("pkm.portal", "join", { code: `pkmnet1.${Buffer.from(JSON.stringify(inside)).toString("base64url")}` });
  const ids = await until("both", async () => { const [a, b] = [await server.cap("pkm.portal", "nodes.list"), await pc.cap("pkm.portal", "nodes.list")]; return a.nodes[0]?.presence === "online" && b.nodes[0]?.presence === "online" && { server: a.self.hostId, pc: b.self.hostId }; });
  await server.cap("pkm.portal", "trust.set", { hostId: ids.pc, ownership: "mine" }); await pc.cap("pkm.portal", "trust.set", { hostId: ids.server, ownership: "mine" });
  for (const id of ["gemma-4", "qwen3-tts", "qwen3-asr"]) if ((await server.cap("pkm.voice", "models")).models.find(m => m.id === id)?.installed) { console.log(id, JSON.stringify(await server.cap("pkm.voice", "card", { id }, { userAction: true }))); await server.cap("pkm.voice", "models.use", { id }); }
  const offers = await until("the offer", async () => { const s = await pc.cap("pkm.voice", "state"); return s.far.offers.length && s.far.offers; });
  console.log("offered on PC:", JSON.stringify(offers));
  console.log("switched on:", JSON.stringify((await pc.cap("pkm.voice", "far", { hostId: ids.server })).far.chosen));
  const list = JSON.parse(fs.readFileSync(manifest, "utf8")), base64 = c => fs.readFileSync(path.join(dir, c.wav)).toString("base64"), half = (a, q = 0.5) => a.sort((x, y) => x - y)[Math.floor(a.length * q)];
  const hear = async (who, name, some = list) => { const res = {}; for (const c of some) { const t = performance.now(), r = await who.cap("pkm.speech", "transcribe", { base64: base64(c) }); res[c.id] = { text: r.text, ms: Math.round(performance.now() - t) }; } const ms = Object.values(res).map(r => r.ms); console.log(name, some.length, "clips, ms p50/p90", half(ms), half(ms, 0.9)); fs.writeFileSync(path.join(out, `far-${name}.json`), JSON.stringify({ name, out: res })); return res; };
  await hear(server, "warm", list.slice(0, 2)); await wait(15_000);
  const there = await hear(server, "server");
  for (const trip of trips) {
    line.trip = trip; await wait(500);
    const r = await hear(pc, `pc-${trip}`), more = list.map(c => r[c.id].ms - there[c.id].ms);
    console.log(`  round trip ${trip} ms: added p50/p90`, half(more), half(more, 0.9), "| same text", list.filter(c => r[c.id].text === there[c.id].text).length, "of", list.length);
  }
  line.trip = trips.at(-1) > 50 ? 50 : trips.at(-1);
  const say = "The report is ready, and the three open questions are at the end of it.";
  await pc.cap("pkm.speech", "synthesize", { text: say }); await wait(6000);
  for (const [name, who] of [["server", server], ["PC", pc], ["server", server], ["PC", pc]]) { const t = performance.now(), r = await who.cap("pkm.speech", "synthesize", { text: say }); console.log("voice asked on", name, Math.round(performance.now() - t), "ms for", r.ms, "ms", r.voice ?? "(of the other computer)"); }
  // Cut without a word, as when a notebook changes its network.
  line.cut = true;
  const cut = await hear(pc, "cut", list.slice(0, 4)); console.log("  cut: every sentence there", Object.values(cut).every(r => r.text), JSON.stringify(Object.values(cut).map(r => [r.ms, r.text])));
  for (const s of line.sockets) s.destroy(); line.cut = false;
  const from = Date.now(); await until("it again", async () => (await pc.cap("pkm.voice", "state")).far.chosen.up, 90_000); console.log("back after", Date.now() - from, "ms");
  await hear(pc, "back", list.slice(0, 4));
} catch (e) { console.log(e.stack, "\n--- server\n", server.k.stderr().slice(-1500), "\n--- pc\n", pc.k.stderr().slice(-1500)); process.exitCode = 1; } finally { await Promise.all([server.k.stop?.(), pc.k.stop?.()]); process.exit(); }
