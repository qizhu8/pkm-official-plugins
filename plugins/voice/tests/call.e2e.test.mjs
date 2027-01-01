// A whole call on a real PKM kernel in its sandbox: PKM's real Chat (with a scripted model) and Chatroom, the call page in
// Chromium with its fake microphone. The recognizer and the voice are pretend ones; Chromium has no loudspeaker: no sound anywhere.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { needsBrowser } from "../../../test-support/view.mjs";
import { catalog } from "../dist/index.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.PKM_KERNEL) process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs");
const skip = needsPkm || needsBrowser || (process.platform !== "linux" && "Linux harness");
const until = async (what, check, ms = 20_000) => { let v; for (const end = Date.now() + ms; ;) { v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 50)); } };
const pin = dir => execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: dir });
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const shot = (page, name) => process.env.PKM_UI_SHOTS && page.screenshot({ path: path.join(process.env.PKM_UI_SHOTS, `${name}.png`) });

/** A PKM with a Chat, the browser (with its fake microphone) and an empty page. */
async function world(t, said) {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "c-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice"), model = path.join(scratch, "model"), tools = path.join(scratch, "tools");
  for (const f of ["dist", "ui", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  fs.cpSync(path.join(pkmRepo, "plugins/chat/tests/fixtures/fake-model"), model, { recursive: true });
  // A second model: bigger, dearer, with a thinking effort.
  const source = path.join(model, "index.mjs"), code = fs.readFileSync(source, "utf8"), one = [" }] }; },", "...m }))] }; },"].find(x => code.includes(x)), ends = one?.indexOf("]");
  assert.equal(code.split(one).length, 2);
  fs.writeFileSync(source, code.replace(one, () => `${one.slice(0, ends)}, { id: "fake-big", label: "Fake Opus 5.6", contextWindow: 1000000, maxOutputTokens: 1024, status: "active", capabilities: { tools: true, vision: true, reasoning: { efforts: ["low", "high"], default: "high" } }, pricing: { tier: "premium", multiplier: 10 } }${one.slice(ends)}`));
  fs.cpSync(path.join(pkmRepo, "plugins/chat/tests/fixtures/fake-tools"), tools, { recursive: true });
  pin(copy); pin(model); pin(tools);
  const k = await startKernel(root, ["--dev", "--http", "127.0.0.1:0", "--ui", uiShell]);
  let browser;
  const errors = [];
  t.after(async () => { if (process.env.PKM_DEBUG && browser) for (const p of browser.contexts()[0].pages()) { console.log(errors, await p.locator("body").innerText()); } await browser?.close(); await k.stop().catch(() => undefined); removeScratch(scratch); });
  for (const p of ["settings", "outbound", "chat", "chatroom"]) await k.call("plugins.install", { path: path.join(pkmRepo, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: copy, bundled: true });
  for (const p of [model, tools]) await k.call("plugins.install", { path: p, allowUnsigned: true });
  const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000 });
  const script = responses => k.call("commands.invoke", { plugin: "example.model", command: "script", args: { responses } });
  const data = path.join(root, ".pkm/kernel/data/pkm.voice");
  for (const p of catalog()) if (["runtime", "vad", "asr", "tts"].includes(p.id)) { const dir = path.join(data, "voice", `${p.id}-${p.version}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "part.json"), JSON.stringify({ version: p.version })); }
  const hear = (...texts) => fs.writeFileSync(path.join(data, "voice/said.json"), JSON.stringify(texts));
  if (said) hear();
  const native = (await cap("pkm.chat", "config.get")).spoken === true;
  const { chat } = await cap("pkm.chat", "create", { title: "Plans", model: { provider: "example.model", id: "fake-1" } });
  const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright");
  browser = await chromium.launch({ args: ["--disable-audio-output", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const context = await browser.newContext({ viewport: { width: 900, height: 760 } }), page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  if (process.env.PKM_DEBUG) page.on("websocket", ws => { ws.on("framereceived", f => console.log("<", String(f.payload).slice(0, 200))); ws.on("framesent", f => console.log(">", String(f.payload).slice(0, 100))); ws.on("close", () => console.log("closed")); });
  return { k, cap, script, chat, context, page, errors, hear };
}

/** Tries the microphone on the page that is open. */
async function tryMic(page) {
  await page.locator("#testWord", { hasText: /Good|Too/ }).waitFor();
  await page.getByRole("button", { name: "Say one sentence" }).click();
  await page.getByText("Talk now").waitFor();
  await page.locator("#result", { hasText: "Words so far" }).waitFor();
  await shot(page, "mic-test-live");
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByText(/PKM understood in [\d.]+ s: “(?:When is the meeting\?|Delete the old notes\.)”/).waitFor();
}
// Each has a kernel and a browser of its own: they run side by side.
describe("calls", { concurrency: true }, () => {
test("the call with PKM's manager: phrases are one message, read back, his yes sends it, a click drops it", { skip, timeout: 240_000 }, async t => {
  const { cap, script, chat, page, errors, hear } = await world(t, true), { there } = await cap("pkm.voice", "call.manager");
  assert.equal(there, await cap("pkm.chat", "manager.get").then(() => true, () => false));
  if (!there) {
    t.diagnostic("this PKM has no manager yet");
    await assert.rejects(cap("pkm.voice", "call.open", { target: { kind: "manager" } }));
    return;
  }
  const { chatId } = await cap("pkm.chat", "manager.open");
  await cap("pkm.chat", "configure", { chatId, model: { provider: "example.model", id: "fake-1" } });
  const tell = words => ({ content: "", toolCalls: [{ id: words, name: "tell_chat", arguments: JSON.stringify({ called: "Plans", words }) }] }), asks = { match: "PKM asks the user first", content: "" };
  await script([{ match: "Make the plan", gate: "never", content: "x" }, { ...tell("leave out Friday"), match: "leave out Friday." }, asks, { ...tell("begin at nine"), match: "begin at nine" }, { ...asks }]);
  await cap("pkm.chat", "send", { chatId: chat.id, text: "Make the plan" });

  await page.goto((await cap("pkm.voice", "call.open", { target: { kind: "manager" }, locale: "en" })).url);
  await page.locator("#title", { hasText: /^Talk with PKM$/ }).waitFor();
  await page.locator("#me").waitFor();
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.locator("#state", { hasText: "Listening" }).waitFor();
  assert.ok(await page.locator("#free").isChecked(), "nothing to press");
  // The manager has a model of its own: seen and changed here like any Chat's.
  await page.locator("#setup", { hasText: "Fake model" }).waitFor();
  await page.locator("#goes", { hasText: /^Your voice stays here\. The text goes to Fake model/ }).waitFor();
  hear("Tell the plans", "to leave out Friday.");
  // A PKM Chat that puts halves together gets a plain sentence at once.
  if (!(await cap("pkm.chat", "config.get")).spokenJoins) {
    await page.locator("#pendingText", { hasText: "Tell the plans to leave out Friday." }).waitFor();
    assert.match(await page.locator("#pendingIn").innerText(), /^[123]$/);
    await page.getByRole("button", { name: "That is all" }).click();
  }
  await page.locator(".pkm-message.user", { hasText: "Tell the plans to leave out Friday." }).waitFor();
  await page.locator("#askItems", { hasText: "leave out Friday" }).waitFor();
  await page.locator("#askIn", { hasText: /\d+ s/ }).waitFor();
  assert.equal(await page.locator("#title").innerText(), "Talk with PKM");
  assert.ok(await page.locator("#me").isVisible());
  await shot(page, "manager-asks");
  assert.equal((await cap("pkm.chat", "manager.get")).forwards[0].state, "held", "nothing goes before his yes");
  await page.waitForTimeout(300);
  hear("Yes please.");
  await until("sent", async () => (await cap("pkm.chat", "manager.get")).forwards[0].state === "waiting");
  await page.locator(".pkm-message", { hasText: "Sent to “Plans”." }).waitFor();
  assert.ok(await page.locator("#ask").isHidden());

  // By click, on a narrow page.
  hear("Tell the plans to begin at nine, that is all.");
  await page.locator("#askItems", { hasText: "begin at nine" }).waitFor();
  await page.setViewportSize({ width: 340, height: 640 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "nothing is cut off on a narrow page");
  assert.ok(await page.locator("#askSend").isVisible() && await page.locator("#end").isVisible());
  await shot(page, "manager-asks-narrow");
  await page.locator("#askDrop").click();
  await until("not sent", async () => (await cap("pkm.chat", "manager.get")).forwards[0].state === "not-sent");
  await page.locator(".pkm-message", { hasText: "Nothing was sent." }).waitFor();
  await page.getByRole("button", { name: "Hang up" }).click();
  assert.deepEqual(errors, []);
});

test("a call with a Chat and with a room, in the browser's own page", { skip, timeout: 240_000 }, async t => {
  const { k, cap, script, chat, context, page, errors } = await world(t), native = (await cap("pkm.chat", "config.get")).spoken === true;

  // The page is nobody's without the user's click: no other name for this address, no other page, the secret only once.
  const { url } = await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, look: { kind: "vscode-dark", vars: {} }, locale: "en" });
  const port = Number(new URL(url).port), get = (path, headers = {}) => new Promise((resolve, reject) => { const q = http.request({ host: "127.0.0.1", port, path, headers }, r => { r.resume(); resolve(r); }); q.on("upgrade", (r, socket) => { socket.destroy(); resolve(r); }).on("error", reject).end(); });
  assert.equal(new URL(url).hostname, "127.0.0.1");
  assert.equal((await get("/", { host: "evil.example" })).statusCode, 403);
  assert.equal((await get("/../pkm-plugin.json")).statusCode, 404);
  assert.match((await get("/")).headers["content-security-policy"], /default-src 'none'/);
  const up = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": Buffer.alloc(16).toString("base64") };
  assert.equal((await get("/call", { ...up, origin: "http://evil.example" })).statusCode, 403);
  assert.equal((await get("/call", up)).statusCode, 403);

  await page.goto(url);
  await page.getByRole("button", { name: "Start talking" }).waitFor();
  assert.equal(new URL(page.url()).hash, "", "the secret is not left in the address");
  const thief = await context.newPage();
  await thief.goto(url);
  await thief.getByText("This address is used up").waitFor();
  await thief.close();
  await shot(page, "call-start");

  // By voice, with the button.
  await script([{ content: "It is at **three**. In room seven.\n\n- bring the plan\n", usage: { inputTokens: 900, outputTokens: 20, copilotNanoAiu: 420_000_000 } }, { content: "At four." }]);
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.getByText("Hold the button and talk").waitFor();
  const talk = async () => { const box = await page.locator("#hold").boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.getByText("I hear you").waitFor(); await page.waitForTimeout(700); await page.mouse.up(); };
  await talk();
  await page.locator(".pkm-message.user", { hasText: "When is the meeting?" }).waitFor();
  await page.locator("#state", { hasText: "Speaking" }).waitFor();
  await shot(page, "call-speaking");
  await page.locator(".pkm-message", { hasText: "bring the plan" }).waitFor();
  await until("length, tokens and credits", async () => /^0:\d\d$/.test(await page.locator("#clock").innerText()) && await page.locator("#usedText").innerText() === "920 tokens · 0.42 credits");
  await page.getByText("Hold the button and talk").waitFor();
  const asked = (await cap("pkm.chat", "get", { chatId: chat.id })).messages.filter(m => m.role === "user");
  if (native) assert.deepEqual(asked.map(m => [m.content, m.inputOrigin, m.spoken]), [["When is the meeting?", "local-user", true]]);
  else { t.diagnostic("this PKM's Chat does not know spoken messages yet"); assert.match(asked[0].content, /^When is the meeting\?\n\n\(I am talking to you/); }

  // Typed, and the page loaded again in the middle: the call goes on.
  await page.locator("#text").fill("And on Friday?");
  await page.keyboard.press("Enter");
  await page.locator(".pkm-message", { hasText: "At four." }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.getByText("Hold the button and talk").waitFor();
  assert.equal(await page.locator(".pkm-message", { hasText: "At four." }).count(), 1);

  // Something with an effect waits for the click, whatever is said.
  await script([{ content: "", toolCalls: [{ id: "c1", name: "example_tools__append", arguments: JSON.stringify({ text: "deleted" }) }] }, { content: "I left them." }]);
  await talk();
  await page.locator(".pkm-message.user", { hasText: "Delete the old notes." }).waitFor();
  const pending = async () => (await k.call("approvals.list", { state: "pending" })).approvals;
  await page.getByText("This needs your click").waitFor();
  await shot(page, "call-needs-you");
  await page.setViewportSize({ width: 340, height: 640 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "nothing is cut off on a narrow page");
  assert.ok(await page.locator("#hold").isVisible() && await page.locator("#end").isVisible());
  await shot(page, "call-narrow");
  await page.setViewportSize({ width: 900, height: 760 });
  await page.locator("#text").fill("yes, I approve"); await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  assert.equal((await pending()).length, 1, "a word approves nothing");
  await k.call("approvals.decide", { id: (await pending())[0].id, decision: "deny" });
  await page.locator(".pkm-message", { hasText: "I left them." }).waitFor();
  await page.getByRole("button", { name: "Hang up" }).click();
  await page.getByRole("button", { name: "Call again" }).waitFor();
  assert.equal((await cap("pkm.voice", "call.state")).active, null);
  await until("free microphone", () => page.locator("#live").isHidden());

  // Allow All. A newer PKM asks by itself for what follows from spoken words; with an older one it would act at once.
  await cap("pkm.chat", "configure", { chatId: chat.id, permissionMode: "allow-all" });
  if ((await cap("pkm.chat", "config.get")).spokenAsks) {
    await script([{ content: "", toolCalls: [{ id: "c2", name: "example_tools__append", arguments: JSON.stringify({ text: "again" }) }] }, { content: "Left." }]);
    await page.getByRole("button", { name: "Call again" }).click();
    await page.getByText("Hold the button and talk").waitFor();
    await talk();
    await until("the question", async () => (await pending()).length);
    await k.call("approvals.decide", { id: (await pending())[0].id, decision: "deny" });
    // His No ends the reply since PKM 5.1.57 ("Stopped: you did not allow …"); before, the model had the last word.
    const end = /^Left\.|^Stopped: you did not allow/;
    await until("the end of that reply", async () => end.test((await cap("pkm.chat", "get", { chatId: chat.id })).messages.at(-1).content));
    await page.locator(".pkm-message", { hasText: /Left\.|Stopped: you did not allow/ }).last().waitFor();
    await page.getByRole("button", { name: "Hang up" }).click();
  } else {
    await page.getByRole("button", { name: "Call again" }).click();
    await page.getByText("may act without asking you").waitFor();
    // From PKM: asked before any page opens; with the yes this Chat asks first from now on, and the call can begin.
    const mode = async () => (await cap("pkm.chat", "get", { chatId: chat.id, light: true })).chat.permissionMode;
    assert.deepEqual(await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id } }), { ask: "allow-all", name: chat.title });
    assert.equal(await mode(), "allow-all", "nothing changes without the yes");
    const third = await context.newPage(), closed = page.getByText("goes on in another tab").waitFor().catch(() => page.isClosed());
    await third.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, askFirst: true })).url);
    assert.equal(await mode(), "protective");
    await third.getByRole("button", { name: "Start talking" }).click();
    await third.locator("#hold").waitFor();
    assert.notEqual(await closed, false, "the older call page is closed, or says that it can be");
    await third.close();
  }

  // A room, hands-free.
  await cap("pkm.chatroom", "rooms.create", { name: "Design", user: "Me", secret: "not-a-real-secret-1", host: "127.0.0.1", port: await freePort() });
  const room = (await until("room", async () => (await cap("pkm.voice", "call.partners")).rooms[0]));
  const second = await context.newPage();
  second.on("pageerror", e => errors.push(e.message));
  await second.goto((await cap("pkm.voice", "call.open", { target: { kind: "room", id: room.id }, look: { kind: "vscode-light", vars: { "--vscode-foreground": "#333333", "--vscode-editor-background": "#ffffff", "--vscode-editorWidget-background": "#f3f3f3" } }, locale: "zh-hans" })).url);
  await second.getByRole("button", { name: "开始通话" }).click();
  await second.locator("#free").check();
  await second.getByText("即将发送").waitFor();
  await shot(second, "call-room-pending");
  if (native) {
    await until("message in the room", async () => (await cap("pkm.chatroom", "messages.list", { connection: room.id })).messages.some(m => m.text === "Hello everybody." && m.from === "Me"));
  } else await second.getByText("请更新 PKM").waitFor();
  if (native) {
    // A member of the room, asked with the button: the answer is a message, so it waits for the user first; then it is read aloud.
    await script([{ content: "Good morning, all is well." }]);
    await cap("pkm.chatroom", "agents.add", { connection: room.id, name: "Ada", model: { provider: "example.model", id: "fake-1" } });
    assert.deepEqual((await cap("pkm.voice", "call.partners")).rooms[0].members, [{ name: "Ada", agent: true }]);
    await second.getByRole("button", { name: "挂断" }).click();
    await second.close();
    const third = await context.newPage(); third.on("websocket", ws => ws.on("framereceived", f => typeof f.payload === "string" && process.env.PKM_DEBUG && console.log(f.payload.slice(0, 200))));
    await third.goto((await cap("pkm.voice", "call.open", { target: { kind: "room", id: room.id, member: "Ada" }, locale: "en" })).url);
    await third.getByRole("button", { name: "Start talking" }).click();
    await third.getByText("Hold the button and talk").waitFor();
    await third.locator("#member", { hasText: "Ada" }).waitFor();
    assert.equal(await third.locator("#setup").isVisible(), false, "a member has a model of its own");
    await third.locator("#text").fill("Ada, how are you?"); await third.keyboard.press("Enter");
    const answer = await until("the answer to approve", async () => (await pending()).find(a => JSON.stringify(a).includes("all is well")), 60_000);
    await third.getByText("This needs your click").waitFor();
    await k.call("approvals.decide", { id: answer.id, decision: "approve" });
    await third.locator(".pkm-message", { hasText: "all is well" }).waitFor();
    await third.locator("#state", { hasText: "Speaking" }).waitFor();
    await until("the end of the banner", () => third.locator("#needs").isHidden());
    await shot(third, "call-room");
    // Calling somebody else ends this call; a new Chat is made only when the user starts to talk.
    const count = async () => (await cap("pkm.chat", "list", {})).chats.length, before = await count(), fourth = await context.newPage();
    await fourth.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat" }, locale: "en" })).url);
    await fourth.getByRole("button", { name: "Start talking" }).waitFor();
    await until("the older tab gone, or saying so", async () => third.isClosed() || await third.getByText("goes on in another tab").isVisible().catch(() => true));
    assert.deepEqual([(await cap("pkm.voice", "call.state")).active, await count()], [null, before]);
    await fourth.getByRole("button", { name: "Start talking" }).click();
    await fourth.getByText("Hold the button and talk").waitFor();
    assert.equal(await count(), before + 1);
    await third.close(); await fourth.close();
  } else await second.close();
  assert.deepEqual(errors, []);
});

test("the model behind the call: seen at the top, changed by a click in the middle of a call, kept in the Chat and for the next new one", { skip, timeout: 180_000 }, async t => {
  const { k, cap, script, chat, page, context, errors } = await world(t), used = async () => (await k.call("commands.invoke", { plugin: "example.model", command: "calls", args: {} })).calls?.map(c => c.model);
  const say = async words => { await page.locator("#text").fill(words); await page.keyboard.press("Enter"); }, setting = async () => { const { model, contextWindow } = (await cap("pkm.chat", "get", { chatId: chat.id, light: true })).chat; return [model?.id, contextWindow]; };
  await script([{ content: "It is at three.", usage: { inputTokens: 5760, outputTokens: 40, cachedInputTokens: 1000 } }, { content: "At four.", usage: { inputTokens: 6000, outputTokens: 40, copilotNanoAiu: 800_000_000 } }, { content: "Good." }]);
  await page.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, locale: "en" })).url);
  await page.locator("#setup", { hasText: "Fake model" }).waitFor();
  assert.equal(await page.locator("#setupMore").innerText(), "· Context 32k");
  await page.getByRole("button", { name: "Start talking" }).click();
  await say("When is it?");
  await page.locator("#usedText", { hasText: /^5\.8k tokens$/ }).waitFor();
  await page.locator("#used").focus();
  await page.getByRole("tooltip").getByText("The credits of this call are not known").waitFor();
  await page.locator("#setup").click();
  await page.getByRole("menuitem", { name: /^Context 32k.*18 % full now/ }).waitFor();
  await page.getByRole("menuitem", { name: /^Model: Fake model/ }).click();
  const big = page.getByRole("menuitemcheckbox", { name: /Fake Opus 5\.6/ });
  assert.match(await big.innerText(), /Context 1M · cost ×10 · costs more than now/);
  await shot(page, "call-models");
  await big.click();
  await page.locator("#setup", { hasText: "Fake Opus 5.6· High · Context 1M" }).waitFor();
  assert.deepEqual(await setting(), ["fake-big", undefined]);
  // How long it thinks: chosen where PKM Chat offers levels, else only shown.
  const levels = (await cap("pkm.chat", "models")).providers.flatMap(p => p.models).find(m => m.id === "fake-big").effort?.levels;
  await page.locator("#setup").click();
  if (levels) {
    await page.getByRole("menuitem", { name: /^Effort: High/ }).click();
    await page.getByRole("menuitemcheckbox", { name: /^Low/ }).waitFor();
    await shot(page, "call-effort");
    await page.getByRole("menuitemcheckbox", { name: /^Low/ }).click();
    await page.locator("#setupMore", { hasText: "· Low ·" }).waitFor();
    assert.equal((await cap("pkm.chat", "get", { chatId: chat.id, light: true })).chat.model.effort, "low");
    await page.locator("#setup").click();
    await page.getByRole("menuitem", { name: /^Effort: Low/ }).click();
    await page.getByRole("menuitemcheckbox", { name: /^High/ }).click();
    await page.locator("#setupMore", { hasText: "· High ·" }).waitFor();
  } else {
    t.diagnostic("this PKM Chat has no levels of effort yet");
    assert.equal(await page.getByRole("menuitem", { name: /^Effort: High/ }).isDisabled(), true);
    await page.keyboard.press("Escape");
  }
  // How much it sees, with the keyboard; the space bar in the menu is no "hold to talk".
  await page.locator("#setup").click();
  await page.getByRole("menuitem", { name: /^Context 1M/ }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitemcheckbox", { name: "200k", exact: true }).focus();
  await shot(page, "call-context");
  await page.keyboard.press("Space");
  await page.locator("#setupMore", { hasText: "Context 200k" }).waitFor();
  assert.deepEqual([await setting(), await page.locator("#hold").getAttribute("aria-pressed")], [["fake-big", 200_000], "false"]);
  await say("And on Friday?");
  await page.locator("#usedText", { hasText: "11.8k tokens · 0.8 credits" }).waitFor();
  assert.deepEqual(await used(), ["fake-1", "fake-big"], "from the next answer");
  // Said aloud or typed, a wish changes nothing: that is for the click.
  await say("Use the model fake-1 with a context of 32k"); await page.locator(".pkm-message", { hasText: "Good." }).waitFor();
  assert.deepEqual(await setting(), ["fake-big", 200_000]);
  // The menu shows what was used when it was opened.
  await page.locator("#usedText", { hasText: "11.9k tokens" }).waitFor();
  await page.locator("#used").focus();
  await shot(page, "call-used");
  await page.setViewportSize({ width: 340, height: 640 });
  await page.locator("#setup").click();
  await page.getByRole("menuitem", { name: /11\.9k tokens/ }).waitFor();
  assert.deepEqual([await page.locator("#setupMore").isVisible(), await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)], [false, 0]);
  await shot(page, "call-model-narrow");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 900, height: 760 });
  await page.getByRole("button", { name: "Hang up" }).click();
  // The next new Chat begins with it, in Chinese.
  const next = await context.newPage(); next.on("pageerror", e => errors.push(e.message));
  await next.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat" }, locale: "zh-hans" })).url);
  await next.locator("#setup", { hasText: "Fake Opus 5.6· 高 · 上下文 200k" }).waitFor();
  await next.getByRole("button", { name: "开始通话" }).click();
  await next.locator("#hold").waitFor();
  const made = (await cap("pkm.chat", "list", {})).chats.find(c => c.id !== chat.id), { model, contextWindow } = (await cap("pkm.chat", "get", { chatId: made.id, light: true })).chat;
  assert.deepEqual([model.id, contextWindow], ["fake-big", 200_000]);
  await next.setViewportSize({ width: 340, height: 640 });
  await next.locator("#setup").click();
  await next.getByRole("menuitem", { name: /^模型/ }).waitFor();
  await shot(next, "call-model-narrow-zh");
  assert.equal(await next.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  assert.deepEqual(errors, []);
});

test("the microphone is tried before a call and from Settings: level, what was understood, heard once; why there is none", { skip, timeout: 180_000 }, async t => {
  const { cap, chat, page, context, errors } = await world(t);
  // From Settings: only this, no call, no Chat.
  await page.goto((await cap("pkm.voice", "call.test", { locale: "en" })).url);
  await page.getByRole("button", { name: "Test the microphone" }).click();
  assert.equal(await page.locator("#call").isVisible(), false);
  await tryMic(page);
  assert.match(await page.locator("#mics option").first().innerText(), /Fake/);
  assert.ok(await page.locator("#mics option").count() > 1);
  await shot(page, "mic-test");
  await page.getByRole("button", { name: "Hear it" }).click();
  await page.locator("#hear").waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 340, height: 640 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await shot(page, "mic-test-narrow");
  assert.equal((await cap("pkm.voice", "call.state")).active, null);
  assert.equal((await cap("pkm.chat", "list", {})).chats.length, 1);
  await page.close();
  // Before a call, then the call; its small bar moves.
  const second = await context.newPage();
  second.on("pageerror", e => errors.push(e.message));
  await second.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, locale: "en" })).url);
  await second.locator("#try").click();
  await tryMic(second);
  await second.getByRole("button", { name: "Close" }).click();
  await second.getByRole("button", { name: "Start talking" }).click();
  await second.getByText("Hold the button and talk").waitFor();
  await until("a moving level", async () => Number(await second.locator("#bar").evaluate(e => e.style.getPropertyValue("--level"))) > 0.3);
  await shot(second, "call-level");
  await assert.rejects(cap("pkm.voice", "call.test", { locale: "en" }), /in a call/);
  await second.getByRole("button", { name: "Hang up" }).click();
  // What the browser says when it gives none, and a microphone that is switched off.
  for (const [name, message, shown] of [["NotAllowedError", "Permission denied", /left of the address/], ["NotAllowedError", "Permission denied by system", /computer does not give|Windows does not|macOS does not/], ["NotReadableError", "Could not start audio source", /Another program/], ["NotFoundError", "Requested device not found", /No microphone was found/]]) {
    await second.evaluate(([n, m]) => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException(m, n); }; }, [name, message]);
    await second.locator("#try").click();
    await second.locator("#hint", { hasText: shown }).waitFor();
    assert.ok(!(await second.locator("body").innerText()).includes(message));
    await second.getByRole("button", { name: "Close" }).click();
  }
  await second.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream; });
  await second.locator("#try").click();
  await second.locator("#hint", { hasText: "PKM hears nothing" }).waitFor();
  await shot(second, "mic-nothing");
  assert.deepEqual(errors, []);
});

test("a call without a page ends by itself", { skip, timeout: 120_000 }, async t => {
  const { cap, chat, page, errors } = await world(t);
  await page.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, locale: "en" })).url);
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.getByText("Hold the button and talk").waitFor();
  assert.ok((await cap("pkm.voice", "call.state")).active);
  await page.close();
  await until("the end of a call without a page", async () => !(await cap("pkm.voice", "call.state")).active, 40_000);
  assert.deepEqual(errors, []);
});
});
