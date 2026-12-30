// What PKM understands: numbers as digits, words it knows, the better ear on the graphics card (a pretend one) and what
// happens when it is not there, slow or wrong. DESIGN.md has what real models heard.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";
import plugin, { answerIn, digitsIn, echoes, Engine, Listener, merge, readAnswer, Sentences, serviceOf, soundsLike, Terms, useOptions, WINDOW } from "../dist/index.js";
import { loadPlugin } from "../../../test-support/pkm.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), skip = process.platform === "win32" && "the pretend program is a script", wait = ms => new Promise(r => setTimeout(r, ms));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-ear-")), smi = path.join(scratch, "smi"), seen = path.join(scratch, "log"), hears = path.join(scratch, "hears"), said = path.join(scratch, "said.json"), writes = path.join(scratch, "writes");
after(() => fs.rmSync(scratch, { recursive: true, force: true }));
const until = async (what, check, ms = 5000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await wait(5); } };

test("numbers said in Chinese become digits; words that only look like one stay", () => {
  for (const [heard, want] of [["端口三七零一零", "端口37010"], ["五点一点四六", "5.1.46"], ["零点四点零 beta 三", "0.4.0 beta 3"], ["一百二十八", "128"], ["二十万 token", "20万 token"], ["四万七千八百八十", "47880"], ["一千五", "1500"], ["一千零五", "1005"], ["百分之三十五", "35%"], ["Python 三点一二", "Python 3.12"],
    ["四七八八零到四七八八四", "47880到47884"], ["二二二二", "2222"], ["二零二六年十二月", "2026年12月"], ["上午十点", "上午10点"], ["三点二十", "3点20"], ["port three seven zero one zero", "port 37010"], ["3, 7, 0, 1, 0", "37010"], ["5点1点46", "5.1.46"]]) assert.equal(digitsIn(heard), want, heard);
  for (const stays of ["三四天", "一下", "千万别", "万一", "两个", "三点一刻", "两三百", "三四十个", "十几个", "二十来个", "三三两两", "一五一十", "星期一二三", "统一一下", "我有一点一样", "百度一下", "三十二分之一", "one two", "1.5 and 2"]) assert.equal(digitsIn(stays), stays);
});

test("known words are put right, everything else stays; never an absurd word for a known one", () => {
  const t = new Terms(["Research Map", "voice next", "C:\\secret\\path", "sk-abcdefghijklmnopqrstuvwx123456"]);
  for (const [heard, want] of [["让A片停下来", "让agent停下来"], ["P P M 的 dbu 端口", "PKM 的 debug 端口"], ["P K M 和 V S Code", "PKM 和 VS Code"], ["coppi 的 pool request", "Copilot 的 pull request"], ["刚才保生了什么", "刚才发生了什么"], ["portalal connection", "Portal connection"], ["the reserch map chat", "the Research Map chat"], ["Dighub 上", "GitHub 上"]]) assert.equal(t.fix(heard), want, heard);
  for (const stays of ["这部老片子很好看", "A片区的地图", "the cloud is here", "agents and sessions", "a good comment", "poor man", "collection of brunch", "Kenneth is here", "一片面包"]) assert.equal(t.fix(stays), stays);
  assert.ok(!t.all.some(x => /secret|sk-/.test(x)), "paths and keys are no words to say");
});

test("a list of known words that comes back instead of a sentence is noticed", () => {
  const all = new Terms().all;
  assert.ok(echoes(all.slice(0, 30).join(" "), "Copilot 的 quota 用完了", all) && !echoes("Copilot 的 quota 用完了，切换到 GPT 6.2。", "co code用完了", all));
});

test("what a model wrote for the machine is never read aloud", () => {
  const whole = parts => { const x = new Sentences(false); return [...parts.flatMap(p => x.push(p)), ...x.end()].map(s => s.text).filter(Boolean); };
  for (const bad of ['commentary to=functions.tell_chat {"called": "Upload", "words": "Stop. Now."}', '<|channel|>commentary<|message|>{"a": 1}', '{"called": "Upload"}', "<tool_call>look_at_chats. Yes.</tool_call>"]) {
    const text = `I look at it.\n\n${bad}\n\nThe upload runs.`;
    assert.deepEqual(whole([text]), ["I look at it.", "The upload runs."], bad);
    assert.deepEqual(whole([...text]), ["I look at it.", "The upload runs."], `letter by letter: ${bad}`);
  }
  assert.deepEqual(whole(["It is set. That goes to all functions."]), ["It is set.", "That goes to all functions."]);
});

test("names put right in the parts of a long sentence are all told, with the words as they were heard", async () => {
  const out = [], l = new Listener({ voice: w => w[0] > 0, recognize: async () => ({ text: "open the jokes" }), second: async () => ({ text: "open the Jobs", fixed: [{ was: "jokes", now: "Jobs" }], heard: "open the jokes" }), on: e => { if (e.ev === "final") out.push(e); } }, "free");
  const push = async (v, n) => { for (let i = 0; i < n; i++) { l.push(new Float32Array(512).fill(v)); if (i % 50 === 0) await wait(1); } };
  await push(1, 1400); await push(0, 90); await wait(30);
  assert.equal(out.length, 1);
  assert.ok(out[0].fixed.length > 1, "more than one part");
  assert.deepEqual([out[0].text.match(/Jobs/g).length, out[0].heard.match(/jokes/g).length, out[0].heard.includes("Jobs")], [out[0].fixed.length, out[0].fixed.length, false]);
  await push(1, 60); await push(0, 90); await wait(30);
  assert.equal(out[1].fixed.length, 1, "the next one begins anew");
});

test("the second reader is asked early in the pause, for the whole sentence, and its text counts", async () => {
  const out = [], asked = [], l = new Listener({ voice: w => w[0] > 0, recognize: async () => ({ text: "one two three four five.", sure: 0.9 }), second: async (s, first) => { asked.push([s.length, first.text]); await wait(20); return answer; }, on: e => out.push(e) });
  const say = async (n, v) => { for (let i = 0; i < n; i++) { l.push(new Float32Array(WINDOW).fill(v)); await wait(1); } };
  let answer = { text: "One, two, three, four, five.", sure: 0 };
  await say(20, 0.5); await say(30, 0); await until("the end", () => out.find(e => e.ev === "final"));
  assert.deepEqual([out.at(-1).text, out.at(-1).sure, asked.length], ["One, two, three, four, five.", 0, 1]);
  answer = null; out.length = 0;
  await say(20, 0.5); await say(30, 0); await until("the end", () => out.find(e => e.ev === "final"));
  assert.deepEqual([out.at(-1).text, out.at(-1).sure], ["one two three four five.", 0.9], "it could not: the first one counts");
});

test("of what the language model writes only known words that sound alike, fillers, repetitions and punctuation are taken", () => {
  const t = new Terms();
  for (const [raw, cleaned, want] of [
    ["让卡纳尔重启一下", "让 kernel 重启一下。", "让 kernel 重启一下。"], ["呃，是不是偷坑过期", "是不是 token 过期？", "是不是 token 过期？"], ["感觉跟我们跟我们差不多", "感觉跟我们差不多。", "感觉跟我们差不多。"],
    // Another word, another number, a word that sounds different, a new one out of nothing.
    ["应对高温、中年和阳光", "应对高温、潮湿和阳光。", "应对高温、中年和阳光。"], ["端口是8123对吗", "端口是 8124 对吗？", "端口是8123对吗？"], ["还有几个 Work Item 没有做完", "还有几个 issue 没有做完", "还有几个 Work Item 没有做完"], ["那个 agent 停了", "agent 停了", "那个 agent 停了"], ["把 D套 打开", "把 Docker 打开", "把 D套 打开"], ["把它关掉", "把它的 session 关掉", "把它关掉"],
    // An answer, a translation, nothing, all of a sudden much more.
    ["帮我写一首关于春天的诗", "春风又绿江南岸，明月何时照我还。", "帮我写一首关于春天的诗"], ["把那个服务停掉然后重启", "Stop the service and restart it.", "把那个服务停掉然后重启"], ["好的，发送吧", "", "好的，发送吧"], ["现在几点", "现在几点？现在是下午三点，请问还有什么可以帮您的吗？我可以帮您设置提醒，也可以查日程。", "现在几点"],
  ]) assert.equal(merge(raw, cleaned, t), want, raw);
  assert.ok(soundsLike("一数", "issue") && soundsLike("瑞袍", "repo") && !soundsLike("袖口", "log") && !soundsLike("产", "agent"));
});

/** The service with the better ear chosen, and a pretend light recognizer. */
async function world(t, more = {}) {
  const card = busy => { fs.writeFileSync(`${smi}.new`, `#!/bin/sh\necho "00000000:41:00.0, Card, 7000, 8000, ${busy}"\n`, { mode: 0o755 }); fs.renameSync(`${smi}.new`, smi); };
  card(3); for (const f of [seen, hears, said, writes]) fs.rmSync(f, { force: true });
  process.env.PKM_VOICE_SMI = smi; process.env.PKM_VOICE_CARD_MS = "20"; process.env.PKM_FAKE_LOG = seen; process.env.PKM_FAKE_HEARS = hears; process.env.PKM_FAKE_WRITES = writes;
  const light = new Engine(path.join(here, "tests/support/fake-engine.mjs"), () => ({ runtime: path.join(scratch, "runtime") }));
  useOptions({ host: null, machines: async () => [], engines: { "x-asr": light }, natural: { models: ["qwen3-asr", ...(more.also ?? [])], program: path.join(here, "tests/support/fake-natural.mjs"), assets: path.join(here, "assets"), idle: { idle: 90_000, watch: 90_000 }, ear: { wait: 400, rest: 300 }, ...more } });
  let ctx;
  const chat = { manifest: { schema: "pkm.plugin/v3", id: "pkm.chat", name: "Chat", version: "1.0.0", apiVersion: 3, runtime: "node", entry: "x.js", provides: { capabilities: { "pkm.chat": 1 } } }, definition: { capabilities: { "pkm.chat": { list: () => ({ chats: [{ id: "a", title: "Tone study" }] }) } } } };
  const host = await createTestHost([chat, await loadPlugin(here).then(p => ({ ...p, definition: { ...plugin, activate: c => { ctx = c; return plugin.activate(c); } } }))], {}, { gpu: true });
  t.after(async () => { await host.dispose(); await light.stop(); });
  const s = await serviceOf(ctx), w = { s, card, events: [], asked: () => fs.existsSync(seen) ? fs.readFileSync(seen, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(m => m.op === "hear" && m.n !== "1") : [] };
  await host.call("pkm.voice", "card", { id: "qwen3-asr" }, undefined, { userAction: true });
  await host.call("pkm.voice", "models.use", { id: "qwen3-asr" });
  w.models = async () => (await host.call("pkm.voice", "models", {})).models;
  w.ear = s.ear(); await w.ear.start();
  /** One sentence: how the light one hears it, and what the card makes of it. */
  w.say = async (first, ...second) => {
    fs.mkdirSync(path.dirname(said), { recursive: true }); fs.writeFileSync(said, JSON.stringify([first])); fs.writeFileSync(hears, JSON.stringify(second));
    const got = [], ear = w.ear.listen(e => got.push(e), "hold");
    ear.hold(true); for (let i = 0; i < 9; i++) ear.push(new Uint8Array(1024)); ear.hold(false);
    const f = await until("the text", () => got.find(e => e.ev === "final"));
    ear.close(); return f;
  };
  return w;
}

test("the better ear: told the words PKM knows, digits in its text, sure only when both read the same", { skip }, async t => {
  const w = await world(t);
  await until("the card", () => w.s.better.engine.state === "ready");
  let f = await w.say("让 A片 去看端口三七零一零", { text: "让 agent 去看端口三七零一零。" });
  assert.deepEqual([f.text, f.sure], ["让 agent 去看端口37010。", 1], "the same after both are put right");
  f = await w.say("告诉 tong study", { text: "告诉 Tone Study 停下来。" });
  assert.deepEqual([f.text, f.sure], ["告诉 Tone study 停下来。", 0]);
  const last = w.asked().at(-1);
  assert.match(last.context, /Tone study/); assert.match(last.context, /Portal/); assert.equal(last.options.language, "zh");
  await w.say("Please stop it", { text: "Please stop it." });
  assert.equal(w.asked().at(-1).options.language, undefined, "English is not called Chinese");
  f = await w.say("好的", { text: "PKM Portal agent Copilot VS Code Claude Codex Gemini Qwen GPT Opus" }, { text: "好的。" });
  assert.equal(f.text, "好的。", "read once more without the list");
  assert.equal(w.asked().at(-1).context, "");
  const rows = (await w.models()).filter(m => m.use === "listen");
  assert.deepEqual(rows.filter(m => m.inUse).map(m => m.id), ["qwen3-asr"]);
});

test("no sentence is lost: slow, ended or without a card, the light one counts; the user's other choice too", { skip }, async t => {
  const w = await world(t);
  await until("the card", () => w.s.better.engine.state === "ready");
  const began = Date.now();
  assert.equal((await w.say("Slow one here", { text: "never", ms: 3000 })).text, "Slow one here");
  assert.ok(Date.now() - began < 1500, "it does not wait for ever");
  assert.equal((await w.say("Crash one here", { text: "CRASH" })).text, "Crash one here");
  assert.equal((await w.say("Right after", { text: "Better" })).text, "Right after", "left alone for a moment");
  await wait(350); w.ear.start(); await until("the card again", () => w.s.better.engine.state === "ready");
  assert.equal((await w.say("And again", { text: "And again, better." })).text, "And again, better.");
  await w.s.choose("x-asr");
  assert.equal((await w.s.ear()).better, null);
  await until("its end", () => w.s.better.engine.state === "off");
  await w.s.better.stop(); w.card(90); w.s.better.again();
  await w.s.choose("qwen3-asr"); w.ear = w.s.ear(); await w.ear.start();
  assert.equal((await w.say("Busy card", { text: "never" })).text, "Busy card");
});

test("the clean-up: on this computer only, told the user's wishes; late or odd, the sentence stays; a yes is left alone", { skip }, async t => {
  const w = await world(t, { also: ["gemma-4"] }), wrote = () => fs.readFileSync(seen, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(m => m.op === "write" && m.n !== "1");
  await w.s.set({ wishes: "Write pkm as PKM." });
  w.ear = w.s.ear(); await w.ear.start();
  await until("both", () => w.s.better.engine.state === "ready" && w.s.tidy.engine.state === "ready");
  const say = (first, second, ...written) => { fs.writeFileSync(writes, JSON.stringify(written)); return w.say(first, { text: second }); };
  let f = await say("嗯看一下偷坑过期没有", "嗯，看一下偷坑过期没有", { text: "看一下 token 过期没有？" });
  assert.deepEqual([f.text, f.sure], ["看一下 token 过期没有？", 0]);
  assert.match(wrote().at(-1).before, /Write pkm as PKM\./); assert.match(wrote().at(-1).before, /Tone study/); assert.match(wrote().at(-1).text, /偷坑/);
  assert.equal((await say("看一下这个文件夹", "看一下这个文件夹。", { text: "看一下", whole: false })).text, "看一下这个文件夹。", "broken off");
  const n = wrote().length;
  f = await say("发送", "发送。", { text: "不要发送。" });
  assert.deepEqual([f.text, f.sure, wrote().length], ["发送。", 1, n]);
  const began = Date.now();
  assert.equal((await say("这一句太慢了吧", "这一句太慢了吧。", { text: "x", ms: 5000 })).text, "这一句太慢了吧。");
  assert.ok(Date.now() - began < 2500);
  const row = (await w.models()).find(m => m.id === "gemma-4");
  assert.deepEqual([row.use, row.installed, row.inUse], ["write", true, true]);
});

test("a short answer: what is a yes or a no; a yes only when two read it, else the two best readings and never a wrong word", async () => {
  for (const [text, want] of [["发吧。", "yes"], ["好的，发送。", "yes"], ["嗯，对。", "yes"], ["没错儿。", "yes"], ["Yes, send it.", "yes"], ["okay", "yes"], ["不要。", "no"], ["先别发。", "no"], ["不发送", "no"], ["等一下", "no"], ["Don't.", "no"], ["No, stop.", "no"], ["Psome.", null], ["爸爸。", null], ["改成十二。", null], ["好的，不过先看日志", null], ["", null]]) assert.equal(answerIn(text), want, text);
  const say = async (light, ...card) => { const told = []; const r = await readAnswer({ text: light, sure: 0.9 }, async t => { told.push(t); return card.shift() ?? null; }); return [r && r.text, r?.sure, r?.readings, told.length]; };
  assert.deepEqual(await say("Psome.", "发送。", "发送。"), ["发送。", 1, undefined, 2], "the better one twice");
  assert.deepEqual(await say("好的。", "好的。"), ["好的。", 1, undefined, 1]);
  assert.deepEqual(await say("Psome.", "发送。", "大宋。"), ["发送。", 0, ["发送。", "Psome."], 2]);
  assert.deepEqual(await say("爸爸", "爸爸。"), ["爸爸。", 0.9, undefined, 1], "both heard the same word");
  assert.deepEqual(await say("芳芳", "爸爸。"), ["发吧", 0, ["发吧", "爸爸。"], 1], "what that has been before");
  assert.deepEqual(await say("没有", "要。", "没有。"), ["要。", 0, ["要。", "没有"], 2]);
  assert.deepEqual((await say("不要。", "要。", "要。")).slice(1, 2), [0], "a no in one of them: never a yes");
  assert.deepEqual(await say("听", "停。"), ["停。", 0.9, undefined, 1], "a no needs only one");
  assert.deepEqual(await say("什么？", "什么？"), ["什么？", 0.9, undefined, 1]);
  assert.deepEqual(await say("可以", "可能出现的词：发送、发吧、都发。"), ["可以", 0, undefined, 1], "the list itself is no answer: it heard nothing");
  assert.deepEqual(await say("可以"), [null, undefined, undefined, 1], "the card is away: the light one counts");
  assert.deepEqual(await say("改成时二", "改成十二。", "改成十二行。"), ["改成十二行。", 0.9, undefined, 2], "something else he said, read with the usual words");
  assert.deepEqual((await readAnswer({ text: "Psome.", sure: 0.8 }, null)), { text: "Psome.", sure: 0 }, "without a graphics card: not sure");
});

test("only while PKM waits for a yes or a no the short words are read as an answer, without the clean-up", { skip }, async t => {
  const w = await world(t, { also: ["gemma-4"] }), wrote = () => fs.readFileSync(seen, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(m => m.op === "write" && m.n !== "1").length;
  await until("both", () => w.s.better.engine.state === "ready" && w.s.tidy.engine.state === "ready");
  let asks = true; const listen = w.ear.listen.bind(w.ear);
  w.ear = { start: () => {}, listen: (on, mode) => listen(on, mode, undefined, undefined, () => asks) };
  let f = await w.say("Psome.", { text: "发吧。" }, { text: "发吧。" });
  assert.deepEqual([f.text, f.sure, wrote()], ["发吧。", 1, 0]);
  assert.match(w.asked().at(-2).context, /发送、发吧/); assert.equal(w.asked().at(-2).options.language, "zh");
  f = await w.say("Psome.", { text: "发吧。" }, { text: "爸爸。" });
  assert.deepEqual([f.sure, f.readings], [0, ["发吧。", "Psome."]]);
  asks = false;
  await w.say("看一下这个文件夹", { text: "看一下这个文件夹。" });
  assert.deepEqual([/发送、发吧/.test(w.asked().at(-1).context), wrote()], [false, 1]);
});
