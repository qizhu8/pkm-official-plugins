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
async function world(t) {
  const base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "c-"))), root = path.join(scratch, "root"), copy = path.join(scratch, "voice"), model = path.join(scratch, "model"), tools = path.join(scratch, "tools");
  for (const f of ["dist", "ui", "package.json", "pkm-plugin.json"]) fs.cpSync(path.join(here, f), path.join(copy, f), { recursive: true });
  fs.copyFileSync(path.join(here, "tests/support/fake-engine.mjs"), path.join(copy, "dist/engine.js"));
  fs.cpSync(path.join(pkmRepo, "plugins/chat/tests/fixtures/fake-model"), model, { recursive: true });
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
  const native = (await cap("pkm.chat", "config.get")).spoken === true;
  const { chat } = await cap("pkm.chat", "create", { title: "Plans", model: { provider: "example.model", id: "fake-1" } });
  const { chromium } = await import(process.env.PKM_PLAYWRIGHT ?? "playwright");
  browser = await chromium.launch({ args: ["--disable-audio-output", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  const context = await browser.newContext({ viewport: { width: 900, height: 760 } }), page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  return { k, cap, script, chat, context, page, errors };
}

// Each has a kernel and a browser of its own: they run side by side.
describe("calls", { concurrency: true }, () => {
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
  await script([{ content: "It is at **three**. In room seven.\n\n- bring the plan\n", usage: { inputTokens: 900, outputTokens: 20 } }, { content: "At four." }]);
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.getByText("Hold the button and talk").waitFor();
  const talk = async () => { const box = await page.locator("#hold").boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.getByText("I hear you").waitFor(); await page.waitForTimeout(700); await page.mouse.up(); };
  await talk();
  await page.locator(".pkm-message.user", { hasText: "When is the meeting?" }).waitFor();
  await page.locator("#state", { hasText: "Speaking" }).waitFor();
  await shot(page, "call-speaking");
  await page.locator(".pkm-message", { hasText: "bring the plan" }).waitFor();
  await until("length and tokens", async () => /0:\d\d · 9\d\d tokens/.test(await page.locator("#cost").innerText()));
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

  // Allow All: what is heard would act at once.
  await cap("pkm.chat", "configure", { chatId: chat.id, permissionMode: "allow-all" });
  await page.getByRole("button", { name: "Call again" }).click();
  await page.getByText("set to Allow All").waitFor();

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
    await third.getByText("The call is in another tab now.").waitFor();
    assert.deepEqual([(await cap("pkm.voice", "call.state")).active, await count()], [null, before]);
    await fourth.getByRole("button", { name: "Start talking" }).click();
    await fourth.getByText("Hold the button and talk").waitFor();
    assert.equal(await count(), before + 1);
    await third.close(); await fourth.close();
  } else await second.close();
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
