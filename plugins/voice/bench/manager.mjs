// Talking with PKM's manager, the whole way: a real kernel in its sandbox, PKM's real Chat with its manager, the real recognizer and voice,
// the call page in Chromium. The model is scripted. His voice is a file for each sentence, given to the page's microphone when it
// is his turn; with ECHO=0.1 the microphone also hears PKM's own voice (no echo cancellation: worse than a real browser).
//   PKM_REPO=<PKM with a manager> PKM_KERNEL=… PKM_PLAYWRIGHT=… node bench/manager.mjs <scratch folder> <installed models: the plugin's data folder voice/> <supertonic folder> <folder for pictures> [<two recordings of a person, wav> …]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs"), { chromium } = await import(process.env.PKM_PLAYWRIGHT), { Engine, fromWav } = await import("../dist/index.js");
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [scratch, models, other, shots, ...people] = process.argv.slice(2).map(p => path.resolve(p)), root = path.join(scratch, "root"), ECHO = Number(process.env.ECHO ?? 0);
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, f, ms = 40_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(25); } };
const pin = dir => execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: dir, stdio: "ignore" });
fs.rmSync(scratch, { recursive: true, force: true }); fs.mkdirSync(shots, { recursive: true });
fs.cpSync(models, path.join(root, ".pkm/kernel/data/pkm.voice/voice"), { recursive: true });

// The model: finds "tell X to Y" in what was heard, copies the words, and leaves the rest to PKM.
const brain = path.join(scratch, "brain");
fs.mkdirSync(brain, { recursive: true });
fs.writeFileSync(path.join(brain, "index.mjs"), `
const text = c => typeof c === "string" ? c : c.map(p => p.text ?? "").join("");
let n = 0;
const call = (name, args) => ({ toolCalls: [{ id: name + ++n, name, arguments: JSON.stringify(args) }] });
function think(messages, signal) {
  const last = messages.at(-1), said = text(last.content);
  if (last.role === "tool") return /PKM asks the user first/.test(said) ? { content: "" } : /"now":/.test(said) ? { content: "幻灯片正在进行，其他都做完了。" } : { content: "OK." };
  if (/^work on/.test(said)) return new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("cancelled"))));
  if (/Background task results/.test(said)) return { content: "The cheapest bread knife costs 24 dollars." };
  if (/^Find|^find/.test(said) && !messages.some(m => /manager in PKM/.test(text(m.content)))) return new Promise(r => setTimeout(() => r({ content: "It costs 24 dollars." }), 4000));
  let m = /告诉\\s*(.{1,8}?)[，,。 ]*((?:先停|跳过).*)$/.exec(said) ?? /[Tt]ell the (\\w+) to (.*)$/.exec(said);
  if (m) return call("tell_chat", { called: m[1], words: m[2] });
  m = /tell (?:it|at|them|him) (?:to )?(.*)$/i.exec(said);
  if (m) return call("tell_chat", { called: "upload", words: m[1] });
  if (/^find/i.test(said)) return call("delegate_task", { goal: said, title: "Bread knife" });
  if (/进展|在跑|running/.test(said)) return call("look_at_chats", {});
  return { content: "I heard: " + said.length + " letters." };
}
export default { capabilities: { "pkm.model": { describe: () => ({ kind: "other", label: "Brain", configured: true, auth: "ok", embeddings: false, defaultModel: "brain" }),
  models: () => ({ models: [{ id: "brain", label: "Brain", contextWindow: 32000, maxOutputTokens: 1024, status: "active", capabilities: { tools: true, vision: false, reasoning: null } }] }),
  async chat(p, ctx, c) { const r = await think(p.messages, c.signal), write = x => c.stream?.write(JSON.stringify(x) + "\\n"); if (r.content) await write({ type: "text", text: r.content }); for (const t of r.toolCalls ?? []) await write({ type: "tool_call", call: t });
    return { model: p.model, text: r.content ?? "", toolCalls: r.toolCalls ?? [], finishReason: r.toolCalls ? "tool_calls" : "stop", usage: { inputTokens: 10, outputTokens: 5 } }; } } } };`);
fs.writeFileSync(path.join(brain, "pkm-plugin.json"), JSON.stringify({ schema: "pkm.plugin/v3", id: "example.brain", name: "Brain", description: "Scripted", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "index.mjs", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } }, files: {} }));
pin(brain);

// Another voice than PKM's own; it speaks no Chinese, there it is the same one.
const part = name => path.join(models, fs.readdirSync(models).find(d => d.startsWith(name))), his = {};
for (const [lang, tts] of [["en", { kind: "supertonic", dir: other }], ["zh", { kind: "matcha", dir: part("tts-matcha") }]]) his[lang] = new Engine(path.join(here, "dist/engine.js"), () => ({ runtime: part("runtime"), tts }));
const made = new Map();
async function voice(text, lang) {
  if (made.has(text)) return made.get(text);
  const parts = []; let rate = 0;
  await his[lang].say(text, { lang, on: s => { rate = s.rate; parts.push(Buffer.from(s.pcm)); } });
  const v = { rate, pcm: Buffer.concat(parts) };
  made.set(text, v);
  return v;
}
const k = await startKernel(root, ["--dev", "--http", "127.0.0.1:0", "--ui", uiShell]);
const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 120_000 }), chat = (method, params) => cap("pkm.chat", method, params);
let browser, failed = 0;
const rows = [], errors = [];
try {
  for (const p of ["settings", "work", "chat"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  await k.call("plugins.install", { path: brain, allowUnsigned: true });
  const model = { provider: "example.brain", id: "brain" }, make = async title => { const { chat: c } = await chat("create", { title, model, taskProfile: null }); await chat("send", { chatId: c.id, text: "work on it" }); return c.id; };
  const uploads = { "三月上传": await make("幻灯片"), Upload: await make("Upload April") };
  const { chatId } = await chat("manager.open");
  await chat("configure", { chatId, model });
  const queued = async id => ((await chat("get", { chatId: id })).chat.queuedInputs ?? []).map(q => q.text);

  browser = await chromium.launch({ args: ["--disable-audio-output", "--autoplay-policy=no-user-gesture-required"] });
  const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
  page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  const seen = [];
  page.on("websocket", ws => ws.on("framereceived", f => { if (typeof f.payload === "string") seen.push({ at: Date.now(), ...JSON.parse(f.payload) }); }));
  await page.addInitScript(echo => {
    let ctx, dest;
    const open = () => { ctx = new AudioContext(); dest = ctx.createMediaStreamDestination(); const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() - 0.5) * 0.002; const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(dest); start.call(s); };
    const start = AudioBufferSourceNode.prototype.start;
    const play = (data, rate, gain, at = 0) => { const b = ctx.createBuffer(1, data.length, rate); b.copyToChannel(data, 0); const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = gain; s.connect(g).connect(dest); start.call(s, ctx.currentTime + at); return s; };
    navigator.mediaDevices.getUserMedia = async () => { open(); return dest.stream; };
    navigator.mediaDevices.enumerateDevices = async () => [];
    // The loudspeaker beside the microphone.
    if (echo) AudioBufferSourceNode.prototype.start = function (at = 0, ...rest) { if (ctx && this.context !== ctx && this.buffer) { const s = play(this.buffer.getChannelData(0), this.buffer.sampleRate, echo, Math.max(0, at - this.context.currentTime)), stop = this.stop; this.stop = (...a) => { try { s.stop(); } catch { /* over */ } return stop.apply(this, a); }; } return start.call(this, at, ...rest); };
    window.speak = (base64, rate) => new Promise(done => { const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)), v = new DataView(bytes.buffer), out = new Float32Array(bytes.length >> 1); let top = 0; for (let i = 0; i < out.length; i++) { out[i] = v.getInt16(i * 2, true) / 32768; top = Math.max(top, Math.abs(out[i])); } play(out, rate, 0.4 / (top || 1)).onended = done; });
  }, ECHO);
  // BETTER=1: with the better ear and the clean-up, on this computer's graphics card.
  if (process.env.BETTER) for (const id of ["gemma-4", "qwen3-asr"]) {
    console.log(id, JSON.stringify(await k.call("capabilities.call", { capability: "pkm.voice", method: "card", params: { id }, deadlineMs: 120_000, userAction: true })));
    await cap("pkm.voice", "models.use", { id });
  }
  const { url } = await cap("pkm.voice", "call.open", { target: { kind: "manager" }, locale: "zh-hans" });
  await page.goto(url);
  await page.screenshot({ path: path.join(shots, "1-before.png") });
  await page.locator("#call").click();
  await until("listening", () => seen.some(m => m.t === "state" && m.state === "listening"));
  await wait(2500);
  const say = async (text, lang = /\p{Script=Han}/u.test(text) ? "zh" : "en") => { const v = typeof text === "string" ? await voice(text, lang) : text; await page.evaluate(([b, r]) => window.speak(b, r), [v.pcm.toString("base64"), v.rate]); return Date.now(); };
  const heard = () => seen.filter(m => m.t === "line" && m.line.who === "you").map(m => m.line.text), said = () => seen.filter(m => m.t === "say").map(m => m.text), open = () => { const a = seen.filter(m => m.t === "ask").at(-1); return a?.ask?.forMs ? a : null; };
  const calm = () => until("silence", () => seen.filter(m => m.t === "state").at(-1)?.state === "listening" && wait(400).then(() => seen.filter(m => m.t === "state").at(-1).state === "listening"));
  const picture = name => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const step = async (name, work) => { const from = seen.length, t0 = Date.now(); let note = ""; try { note = await work() ?? ""; } catch (error) { failed++; note = `FAILED: ${error.message}`; await picture(`failed-${rows.length}`); } rows.push({ name, note, s: Math.round((Date.now() - t0) / 100) / 10, heard: seen.slice(from).filter(m => m.t === "line" && m.line.who === "you").map(m => m.line.text).join(" | "), said: seen.slice(from).filter(m => m.t === "say").map(m => m.text).join(" ") }); console.log(JSON.stringify(rows.at(-1))); };
  const check = (ok, what) => { if (!ok) throw new Error(what); };

  await step("zh, 1.6 s of silence in the middle: one message, read back, a spoken yes", async () => {
    const n = heard().length;
    await say("告诉幻灯片。"); await wait(1600); await picture("2-collecting"); const end = await say("先停下来，等我看完再继续。");
    await until("the question", open, 60_000); await picture("3-read-back");
    check(heard().length === n + 1, `messages: ${heard().slice(n).join(" | ")}`);
    check(!(await queued(uploads["三月上传"])).length, "sent before the yes");
    await wait(300); await wait(500); await say("发送。");
    await until("sent", async () => (await queued(uploads["三月上传"])).length);
    await until("told", () => said().some(t => /已发给/.test(t))); await calm();
    return `sent: ${await queued(uploads["三月上传"])}; first sound ${seen.find(m => m.t === "say" && m.at > end).at - end} ms after his last word`;
  });
  await step("en, yes but: read back anew, then sent", async () => {
    await say("Tell the upload to skip row twelve."); await until("the question", open, 60_000); await wait(300);
    const first = open();
    await say("Yes, but tell it row thirteen.");
    await until("another question", () => open() && open() !== first, 60_000); await wait(300);
    check(!(await queued(uploads.Upload)).length, "sent although it changed");
    await wait(500); await say("Send it."); await until("sent", async () => (await queued(uploads.Upload)).length); await calm();
    return `sent: ${await queued(uploads.Upload)}`;
  });
  await step("no", async () => { const n = (await queued(uploads.Upload)).length; await say("Tell the upload to stop now."); await until("the question", open, 60_000); await wait(300); await say("No, don't send it."); await until("told", () => seen.filter(m => m.t === "ask").at(-1).ask === null); await calm(); check((await queued(uploads.Upload)).length === n, "sent after a no"); });
  await step("nobody answers for 20 s", async () => { const n = (await queued(uploads.Upload)).length, m = said().length; await say("Tell the upload to stop now."); await until("the question", open, 60_000); const t = Date.now(); await until("the end", () => seen.filter(m => m.t === "ask").at(-1).ask === null, 30_000); await calm(); check((await queued(uploads.Upload)).length === n, "sent without an answer"); check(said().slice(m).some(t => /Nothing was sent/.test(t)), "not told"); return `${Math.round((Date.now() - t) / 100) / 10} s`; });
  await step("a click on the page", async () => { const n = (await queued(uploads.Upload)).length; await say("Tell the upload to stop now."); await until("the question", open, 60_000); await page.locator("#askSend").click(); await until("sent", async () => (await queued(uploads.Upload)).length > n); await calm(); });
  await step("a failure is said at once", async () => {
    const gone = await make("Archive"); await say("Tell the archive to skip row twelve."); await until("the question", open, 60_000);
    await chat("cancel", { chatId: gone }); await until("idle", async () => !(await chat("state", { chatId: gone })).session.running); await chat("trash", { chatId: gone }); await chat("delete", { chatId: gone });
    await wait(300); const t = await say("Yes."); await until("told", () => said().some(t => /^Not sent to/.test(t))); await calm();
    return `${seen.find(m => m.t === "say" && /^Not sent to/.test(m.text)).at - t} ms after his yes`;
  });
  await step("a new task; its result is told in between", async () => {
    await say("Find the cheapest bread knife."); await until("the question", open, 60_000); await wait(300); await say("Yes.");
    await until("started", () => said().some(t => /has started/.test(t))); await until("the result", () => said().some(t => /24 dollars/.test(t)), 60_000); await picture("4-result"); await calm();
  });
  for (const lang of ["zh"]) await step("how things stand", async () => { await say("现在进展怎么样？", lang); await until("the answer", () => said().some(t => /正在进行/.test(t))); await calm(); });
  if (people.length > 1) await step("two recordings of a person, 1.5 s apart: one message", async () => {
    const n = heard().length, person = f => { const { rate, pcm } = fromWav(fs.readFileSync(f)), loud = i => Math.abs(pcm.readInt16LE(i * 2)), top = Math.max(...Array.from({ length: pcm.length >> 1 }, (_, i) => i).map(loud).reduce((a, x) => (x > a[0] ? [x] : a), [0])); let from = 0, to = (pcm.length >> 1) - 1; while (loud(from) < top * 0.05) from++; while (loud(to) < top * 0.05) to--; return { rate, pcm: pcm.subarray(from * 2, to * 2) }; };
    await say(person(people[0])); await wait(1500); await say(person(people[1])); await until("the message", () => heard().length > n, 60_000); await calm();
    check(heard().length === n + 1, "more than one message");
  });
  await picture("5-end");
  await page.locator("#end").click();
  console.log(`${rows.length - failed} of ${rows.length}; page errors: ${errors.join("; ") || "none"}; echo ${ECHO}`);
} catch (error) { failed++; console.log(error, errors, k.stderr().slice(-1500)); } finally { await browser?.close(); await Promise.all(Object.values(his).map(e => e.stop())); await k.stop().catch(() => undefined); }
process.exit(failed ? 1 : 0);
