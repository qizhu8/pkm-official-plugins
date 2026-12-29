// VS Code's own Voice Mode and dictation with PKM behind it, in a REAL VS Code (Linux desktop build), by hand:
//   PKM_PLAYWRIGHT=<…/playwright/index.mjs> PKM_DISPLAY=<…/framework/tests/real-vscode/display.mjs> \
//   unshare -rn sh -c 'ip link set lo up; ip link add nowhere type dummy; ip addr add 10.99.0.1/24 dev nowhere; ip link set nowhere up; exec node bench/vscode-voice.mjs <code dir (a copy)> <Xvfb> <models dir> <work dir>'
// → one JSON line and pictures in <work dir>. <models dir>: `voice` in the plugin's data folder (runtime, vad, x-asr, matcha).
// REMOTE=<server dir of the same commit>: a remote window, as with Remote-SSH but without the SSH: the agents run on VS Code's
// server, PKM and the microphone are where the window is. QUICK=1: only the main way. SCENARIO, HANDS: see the files next to this one.
// EXTENSION=<staged dir>: PKM's real extension with its kernel, and this plugin installed in it, instead of the service alone (then
// SCENARIO=bench/vscode-voice-guard.mjs). SETTINGS=<json>: what stands in the settings at the start instead of PKM's lines.
//
// `unshare -rn` is not optional: the run has no network but its own loopback, so no sound can leave the computer (`nowhere` leads
// nowhere; without it VS Code thinks it is offline and asks nobody for the plan). The name of
// the hosted voice service is mapped to a trap that counts who comes; it has to stay at 0. The GitHub account, its plan and the
// agents are pretended (an extension in <work dir>), the microphone is a private sound server that plays speech made by Matcha.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addressOf, Engine, LocalVoice, modelOf, newSecret, toWav, resample, voiceLanguage, VsCodeVoice, VSCODE_PORT } from "../dist/index.js";

if (Object.entries(os.networkInterfaces()).some(([name, all]) => name !== "nowhere" && all.some(i => !i.internal))) throw new Error("start this with unshare -rn: it must have no network");
const { chromium } = (m => m.default ?? m)(await import(process.env.PKM_PLAYWRIGHT)), { freeDisplay } = await import(process.env.PKM_DISPLAY);
const [codeDir, xvfb, models, work] = process.argv.slice(2).map(p => path.resolve(p)), dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 30_000, every = 100) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) try { const v = await fn(); if (v) return v; } catch { /* not yet */ } throw new Error(`no ${what} within ${ms / 1000} s`); };
fs.rmSync(work, { recursive: true, force: true });
const d = Object.fromEntries(["u", "ext", "tmp", "xdg", "home", "ws", "snd", "clips", "agents"].map(k => [k, path.join(work, k)]));
for (const p of Object.values(d)) fs.mkdirSync(p, { recursive: true, mode: 0o700 });
const children = [], result = { ok: false, steps: {} }, step = (name, value = true) => { result.steps[name] = value; console.error(`${new Date().toISOString().slice(11, 23)} ${name}: ${JSON.stringify(value)}`); };

// ---- PKM's side: the real recognizer and voice --------------------------------------------------------------------
const at = start => path.join(models, fs.readdirSync(models).find(f => f.startsWith(start))), runtime = at("runtime-");
const ear = new Engine(path.join(dist, "engine.js"), () => ({ runtime, vad: at("vad-"), asr: { kind: "x-asr", dir: at("asr-x-asr") } }), l => console.error(l));
const mouth = new Engine(path.join(dist, "engine.js"), () => ({ runtime, tts: { kind: "matcha", dir: at("tts-matcha") } }), l => console.error(l));
const voice = new LocalVoice(modelOf("matcha"), mouth, () => undefined), log = [], happened = [];
const secret = newSecret(), tools = { ear: () => ear, voice: { speak: (text, lang, group, on) => { happened.push(`says: ${text}`); return voice.stream(text, group, { speed: 1, lang }, on); }, hush: g => mouth.hush(g), ready: async () => true, warm: () => undefined } };
const pkm = new VsCodeVoice(() => tools, () => secret, { log: l => { log.push(l); console.error(l); }, on: e => { happened.push(e); console.error("   pkm:", e); } });
const sockets = new Set(); let token = false, connections = 0, backend;
const startBackend = async () => {
  backend = pkm.server();
  backend.prependListener("upgrade", q => { connections++; token ||= /[?&]token=gho_pretended/.test(q.url); });
  backend.on("connection", x => { sockets.add(x); x.on("close", () => sockets.delete(x)); });
  await new Promise(r => backend.listen(VSCODE_PORT, "127.0.0.1", r));
};
/** `how`: "crash" (no goodbye), true (starts again soon), else switched off. */
const stopBackend = async how => { if (how !== "crash") { pkm.close(how === true); await sleep(200); } for (const x of sockets) x.destroy(); backend.closeAllConnections(); await new Promise(r => backend.close(r)); };
if (!process.env.EXTENSION) await startBackend();

// ---- the hosted service: a trap, and the pretended account ---------------------------------------------------------
let trapped = 0;
const trap = net.createServer(s => { trapped++; s.destroy(); });
await new Promise(r => trap.listen(0, "127.0.0.1", r));
// https, because VS Code's pages may not fetch anything else; the certificate is made for this run.
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", path.join(work, "key.pem"), "-out", path.join(work, "cert.pem")], { stdio: "ignore" });
let asked = 0;
const account = https.createServer({ key: fs.readFileSync(path.join(work, "key.pem")), cert: fs.readFileSync(path.join(work, "cert.pem")) }, (q, s) => {
  const json = v => { s.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": q.headers["access-control-request-headers"] ?? "*", "Access-Control-Allow-Private-Network": "true" }); s.end(JSON.stringify(v)); };
  if (q.method === "OPTIONS") return json({});
  if (q.url.startsWith("/user")) asked = Date.now();
  if (q.url.startsWith("/user")) return json({ access_type_sku: process.env.PLAN_SKU ?? "plus_monthly_subscriber_quota", chat_enabled: true, assigned_date: "2026-01-01", can_signup_for_limited: false, copilot_plan: process.env.PLAN ?? "individual_pro", organization_login_list: [], analytics_tracking_id: "x" });
  if (q.url.startsWith("/token")) return json({ token: "pretended;exp=9999999999", expires_at: 9999999999, refresh_in: 9999, chat_enabled: true });
  json({});
});
await new Promise(r => account.listen(0, "127.0.0.1", r));
const product = path.join(codeDir, "resources/app/product.json"), before = fs.readFileSync(product, "utf8"), p = JSON.parse(before), here = `https://127.0.0.1:${account.address().port}`;
Object.assign(p.defaultChatAgent, { entitlementUrl: `${here}/user`, tokenEntitlementUrl: `${here}/token`, managedSettingsUrl: `${here}/managed`, mcpRegistryDataUrl: `${here}/mcp`, mcpConnectorsUrl: `${here}/mcp` });
result.version = p.version; result.hosted = p.voiceWsUrl;
fs.writeFileSync(product, JSON.stringify(p));

fs.writeFileSync(path.join(d.agents, "package.json"), JSON.stringify({ name: "agents", publisher: "test", version: "0.0.1", engines: { vscode: "^1.140.0" }, main: "./x.cjs", activationEvents: ["*", "onAuthenticationRequest:github"],
  enabledApiProposals: ["chatSessionsProvider", "chatParticipantPrivate", "chatParticipantAdditions", "chatProvider"],
  contributes: { languageModelChatProviders: [{ vendor: "copilot", displayName: "Pretended" }], authentication: [{ id: "github", label: "GitHub" }], chatSessions: [{ type: "test-agents", name: "testagents", displayName: "Test agents", description: "Pretended agents", canDelegate: true }] } }));
fs.writeFileSync(path.join(d.agents, "x.cjs"), `const vscode=require("vscode"),fs=require("fs");
const got=${JSON.stringify(path.join(work, "got.jsonl"))},dir=${JSON.stringify(work)};
exports.activate=c=>{
  const session={id:"1",accessToken:"gho_pretended",account:{id:"1",label:"tester"},scopes:["read:user","user:email","repo","workflow"]},ch=new vscode.EventEmitter();
  c.subscriptions.push(vscode.authentication.registerAuthenticationProvider("github","GitHub",{onDidChangeSessions:ch.event,getSessions:async()=>[session],createSession:async()=>session,removeSession:async()=>{}}));
  c.subscriptions.push(vscode.lm.registerLanguageModelChatProvider("copilot",{provideLanguageModelChatInformation:async()=>[{id:"none",name:"No model",family:"none",version:"1",maxInputTokens:9999,maxOutputTokens:999,isDefault:true,isUserSelectable:true,capabilities:{toolCalling:true}}],provideLanguageModelChatResponse:async()=>{},provideTokenCount:async()=>1}));
  const uri=n=>vscode.Uri.from({scheme:"test-agents",path:"/"+n}),names={upload:"Upload job",paper:"Paper draft",deploy:"网站部署"},t=Date.now();
  const items=Object.entries(names).map(([n,label])=>({resource:uri(n),label,status:n==="paper"?vscode.ChatSessionStatus.InProgress:vscode.ChatSessionStatus.Completed,timing:{created:t-60000,lastRequestStarted:t-50000,lastRequestEnded:n==="paper"?undefined:t-40000,startTime:t-50000,endTime:t-40000}}));
  const handler=async(r,x,stream)=>{fs.appendFileSync(got,JSON.stringify({session:x.chatSessionContext?.chatSessionItem?.resource?.path??String(r.sessionResource??""),prompt:r.prompt})+"\\n");stream.markdown("The last two rows are skipped now. The other rows are unchanged.");return {}};
  const part=vscode.chat.createChatParticipant("test-agents",handler),change=new vscode.EventEmitter();
  c.subscriptions.push(part,vscode.chat.registerChatSessionItemProvider("test-agents",{onDidChangeChatSessionItems:change.event,onDidCommitChatSessionItem:new vscode.EventEmitter().event,provideChatSessionItems:()=>items}),
    vscode.chat.registerChatSessionContentProvider("test-agents",{provideChatSessionContent:()=>({history:[],requestHandler:handler})},part));
  let busy=false;setInterval(async()=>{if(busy||!fs.existsSync(dir+"/do.json"))return;busy=true;let r;try{const[k,...a]=JSON.parse(fs.readFileSync(dir+"/do.json","utf8"));fs.rmSync(dir+"/do.json");r={result:k==="commands"?await vscode.commands.getCommands(true):k==="eval"?await (new (Object.getPrototypeOf(async()=>{}).constructor)("vscode","a",a[0]))(vscode,a.slice(1)):k==="where"?(vscode.env.remoteName??"local")+", agents in "+(process.env.VSCODE_AGENT_FOLDER||__dirname).split("/").slice(-3).join("/"):k==="openSession"?(await vscode.commands.executeCommand("vscode.open",uri(a[0])),1):k==="config"?(await vscode.workspace.getConfiguration().update(a[0],a[1],1),1):await vscode.commands.executeCommand(k,...a)}}catch(e){r={error:String(e.message)}}let j;try{j=JSON.stringify(r??{})}catch{j="{}"}fs.writeFileSync(dir+"/did.tmp",j);fs.renameSync(dir+"/did.tmp",dir+"/did.json");busy=false},50);
};`);
const run = async (...command) => { fs.rmSync(path.join(work, "did.json"), { force: true }); fs.writeFileSync(path.join(work, "do.tmp"), JSON.stringify(command)); fs.renameSync(path.join(work, "do.tmp"), path.join(work, "do.json")); return JSON.parse(await until(`answer to ${command[0]}`, () => fs.readFileSync(path.join(work, "did.json"), "utf8"), 30_000, 50)); };
const settings = { "agents.voice.backendUrl": addressOf(VSCODE_PORT, secret), "agents.voice.enabled": true, "agents.voice.useBYOKVoiceModel": "", "agents.voice.showTranscript": true, "agents.voice.liveTranscript": true, "agents.voice.agentProgress": false, "agents.voice.handsFree": process.env.HANDS !== "off", "dictation.model": "mai", "dictation.experimental.llmCleanup": false, "dictation.showTranscript": true,
  "security.workspace.trust.enabled": false, "git.openRepositoryInParentFolders": "never", "update.mode": "none", "extensions.autoUpdate": false, "telemetry.telemetryLevel": "off", "workbench.startupEditor": "none", "window.dialogStyle": "custom", "workbench.enableExperiments": false, "chat.disableAIFeatures": false };
if (process.env.SETTINGS || process.env.EXTENSION) { for (const k of Object.keys(settings)) if (/^(?:agents|dictation)\./.test(k)) delete settings[k]; Object.assign(settings, JSON.parse(process.env.SETTINGS ?? "{}")); }
const root = path.join(work, "root");
if (process.env.EXTENSION) {
  settings["personalKnowledge.storePath"] = root;
  const at = process.env.REMOTE ? path.join(work, "srv/ext/uone.personal-knowledge-5.1.49") : path.join(d.ext, "uone.personal-knowledge"), data = path.join(root, ".pkm/kernel/data/pkm.voice");
  fs.cpSync(process.env.EXTENSION, at, { recursive: true });
  fs.mkdirSync(data, { recursive: true }); execFileSync("cp", ["-al", models, path.join(data, "voice")]);
}
fs.mkdirSync(path.join(d.u, "User"), { recursive: true }); fs.writeFileSync(path.join(d.u, "User/settings.json"), JSON.stringify(settings));
if (process.env.REMOTE && process.env.EXTENSION) { fs.mkdirSync(path.join(work, "srv/data/Machine"), { recursive: true }); fs.writeFileSync(path.join(work, "srv/data/Machine/settings.json"), JSON.stringify({ "personalKnowledge.storePath": root, ...JSON.parse(process.env.MACHINE ?? "{}") })); }

const n = await freeDisplay(), display = `127.0.0.1:${n}`, authority = path.join(work, "Xa");
fs.writeFileSync(authority, "", { mode: 0o600 });
const env = { ...process.env, HOME: d.home, TMPDIR: d.tmp, XDG_RUNTIME_DIR: d.xdg, XDG_CONFIG_HOME: path.join(d.home, ".config"), XDG_CACHE_HOME: path.join(d.home, ".cache"), DISPLAY: display, XAUTHORITY: authority, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent", PULSE_SERVER: `unix:${d.snd}/s`, PKM_SECRETS_BACKEND: "file" };
for (const k of Object.keys(env)) if (/^(?:VSCODE|ELECTRON|GH_|GITHUB_)/.test(k)) delete env[k];
const go = (name, file, args) => { const l = fs.openSync(path.join(work, `${name}.log`), "a"), c = spawn(file, args, { env, stdio: ["ignore", l, l], detached: true }); fs.closeSync(l); children.push(c); return c; };
let browser, page;
const shot = name => page.screenshot({ path: path.join(work, `${name}.png`) });
try {
  execFileSync("xauth", ["-f", authority, "add", display, "MIT-MAGIC-COOKIE-1", randomBytes(16).toString("hex")], { env, stdio: "ignore" });
  go("x", xvfb, [`:${n}`, "-screen", "0", "1440x900x24", "-nolock", "-nolisten", "unix", "-nolisten", "local", "-listen", "tcp", "-auth", authority]);
  go("sound", "pulseaudio", ["-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no", "-L", `module-native-protocol-unix socket=${d.snd}/s auth-anonymous=1`, "-L", "module-null-sink sink_name=mic", "-L", "module-null-sink sink_name=loud", "-L", "module-remap-source master=mic.monitor source_name=person"]);
  await until("sound server", () => fs.existsSync(path.join(d.snd, "s")));
  await until("sound", () => { execFileSync("pactl", ["set-default-source", "person"], { env, stdio: "pipe" }); execFileSync("pactl", ["set-default-sink", "loud"], { env, stdio: "pipe" }); return true; });
  // Everything VS Code plays: later written down by the recognizer.
  const spoken = path.join(work, "loudspeaker.raw");
  go("loud", "sh", ["-c", `exec parec --latency-msec=50 -d loud.monitor --format=s16le --rate=16000 --channels=1 > '${spoken}'`]);
  const noise = s => { const b = Buffer.alloc(Math.round(s * 16_000) * 2); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(Math.round((Math.random() - 0.5) * 60), i); return b; };
  const clip = async (name, text) => { const said = await voice.speak(text, { speed: 0.9, lang: voiceLanguage(text), voice: "matcha/mei" }), f = path.join(d.clips, `${name}.wav`); fs.writeFileSync(f, toWav({ rate: 16_000, pcm: Buffer.concat([noise(0.6), said.rate === 16_000 ? said.pcm : resample(said, 16_000), noise(0.3)]) })); return f; };
  const CLIPS = { tell: "Tell Upload job to skip the last two rows.", yes: "Yes, send it.", no: "No.", standing: "What is running?", but: "Yes, but only the last row.", zh: "告诉网站部署，先不要上线。", hao: "是的，发送。", dictate: "请把这个 pull request 合并到 main 分支。", unknown: "Please ask Berlin to stop the export." };
  const clips = {}; for (const [k, v] of Object.entries(CLIPS)) clips[k] = await clip(k, v);
  await ear.start();
  // A room is never quite silent.
  fs.writeFileSync(path.join(d.clips, "room.wav"), toWav({ rate: 16_000, pcm: noise(290) })); go("room", "paplay", ["-d", "mic", path.join(d.clips, "room.wav")]);
  const speak = k => new Promise(r => { console.error(`   user: ${CLIPS[k]}`); const c = spawn("paplay", ["-d", "mic", clips[k]], { env, stdio: "ignore" }); c.on("exit", r); });

  const debug = await new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); });
  const where = [d.ws, `--extensionDevelopmentPath=${d.agents}`];
  if (process.env.REMOTE) {
    const port = await new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); }), srv = path.join(work, "srv"), at = path.join(srv, "ext/test.agents-0.0.1");
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(d.agents, "package.json"), "utf8")), extensionKind: ["workspace"] })); fs.copyFileSync(path.join(d.agents, "x.cjs"), path.join(at, "x.cjs"));
    go("server", path.join(process.env.REMOTE, "bin/code-server"), ["--host", "127.0.0.1", "--port", String(port), "--without-connection-token", "--accept-server-license-terms", "--server-data-dir", srv, "--extensions-dir", path.dirname(at), "--telemetry-level", "off"]);
    await until("server", async () => (await fetch(`http://127.0.0.1:${port}/version`)).ok);
    where.splice(0, 2, `--folder-uri=vscode-remote://127.0.0.1:${port}${d.ws}`);
  }
  go("code", path.join(codeDir, "code"), [...where, ...(process.env.PROFILE ? ["--profile", process.env.PROFILE] : []), `--user-data-dir=${d.u}`, `--extensions-dir=${d.ext}`, "--enable-proposed-api=test.agents", "--disable-extension=vscode.github-authentication", "--disable-extension=GitHub.copilot-chat", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--disable-updates", "--skip-welcome", "--password-store=basic", "--ignore-certificate-errors", "--log=trace", `--remote-debugging-port=${debug}`,
    `--host-resolver-rules=MAP falcon-caas.mai.microsoft.com:443 127.0.0.1:${trap.address().port}, MAP falcon-caas.mai.microsoft.com 127.0.0.1`]);
  browser = await until("VS Code", () => chromium.connectOverCDP(`http://127.0.0.1:${debug}`), 60_000, 500);
  page = await until("window", () => browser.contexts().flatMap(c => c.pages()).find(x => /workbench/.test(x.url())));
  await page.waitForSelector(".monaco-workbench", { timeout: 60_000 });
  const cdp = await page.context().newCDPSession(page); await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const commands = await until("commands", async () => { const c = (await run("commands")).result; return c?.includes("agentsVoice.pushToTalk") && c; }, 60_000);
  step("remote", (await run("where")).result); step("commands", commands.filter(c => /agentsVoice/.test(c)).length);
  // In the Chat view: a chat in an editor tab can be talked to as well, but shows no words.
  if (!process.env.EXTENSION) step("openedPaper", await until("the chat", async () => { const r = await run("_chat.voice.switchToSession", "test-agents:/paper"); return r.result && r; }));
  await sleep(4000);
  await shot("0-start");
  if (process.env.STOP === "start") throw new Error("stopped as asked");
  globalThis.kit = { page, run, speak, shot, step, until, sleep, happened, work, d, clips };
  await (await import(path.resolve(process.env.SCENARIO ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "vscode-voice-talk.mjs")))).default({ browser, page, run, speak, shot, step, until, sleep, happened, work, d, CLIPS, spoken, startBackend, stopBackend, counts: () => ({ connections, trapped }), hear: async (from = 0) => { const pcm = fs.readFileSync(spoken).subarray(from & ~1); const r = await ear.read(pcm.subarray(0, pcm.length & ~1)); return r.text; }, pkm, settings, secret, root, plugin: path.resolve(dist, ".."), account: () => asked });
  result.ok = true;
} catch (error) { result.error = String(error?.stack ?? error).slice(0, 1500); await shot("failed").catch(() => {}); }
result.token = token; result.trapped = trapped; result.connections = connections; result.log = log;
result.got = fs.existsSync(path.join(work, "got.jsonl")) ? fs.readFileSync(path.join(work, "got.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
result.happened = happened;
console.log(JSON.stringify(result, null, 1));
fs.writeFileSync(product, before);
await browser?.close().catch(() => {});
for (const c of children) try { process.kill(-c.pid, "SIGKILL"); } catch { /* gone */ }
await Promise.all([ear.stop(), mouth.stop()]);
await (await import(path.join(path.dirname(process.env.PKM_DISPLAY), "stop.mjs"))).stopEverythingUnder(work);
process.exit(result.ok ? 0 : 1);
