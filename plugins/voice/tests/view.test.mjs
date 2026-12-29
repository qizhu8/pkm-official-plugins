// The page in a wide and a narrow pane, in both languages: what it says about where PKM speaks, nothing is cut off.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { needsBrowser, openView, overflow } from "../../../test-support/view.mjs";

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui");
const settings = { on: true, silent: false, needs: true, done: true, others: true, machines: true, quiet: { from: "22:00", to: "08:00" }, speed: 1, volume: 0.6, voice: "auto", where: "auto", chats: [{ id: "c1", title: "Weekly report of the retrieval research with a rather long title" }] };
const listening = { active: null, last: null, listens: [] };
const STATES = {
  server: { settings, now: null, problem: null, needsClick: false, here: null, noVoice: [], machines: [], sources: [{ id: "plugin:pkm.teams", label: "pkm.teams", state: "allowed" }, { id: "mcp:external", label: "external", state: "pending" }], call: listening, quietNow: false, microphone: "unknown", firstSoundMs: null },
  linked: { settings, now: { id: "v", text: "语气研究问：目标对吗？", kind: "announcement", index: 0, total: 1, paused: false, where: "machine:DESKTOP" }, problem: null, needsClick: false, here: null, noVoice: [], machines: [{ hostId: "pc", alias: "DESKTOP", os: "win32", online: true }], sources: [], call: listening, quietNow: false, microphone: "unknown", firstSoundMs: 300 },
  windows: { settings: { ...settings, silent: true, chats: [] }, now: null, problem: null, needsClick: false, here: { voices: [{ name: "Huihui", langs: ["zh-CN"] }], problem: null }, noVoice: [], machines: [], sources: [], call: listening, quietNow: false, microphone: "known", firstSoundMs: 700 },
};
async function shots(page, name, width, height = 1500) {
  if (!process.env.PKM_UI_SHOTS) return;
  await page.setViewportSize({ width, height });
  for (const kind of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: kind });
    // Colours of VS Code's Light Modern and Dark Modern.
    const [bg, fg, line, input, muted, button] = kind === "dark" ? ["#1f1f1f", "#cccccc", "#3c3c3c", "#313131", "#9d9d9d", "#313131"] : ["#ffffff", "#3b3b3b", "#cecece", "#ffffff", "#717171", "#e5e5e5"];
    const vars = Object.fromEntries(Object.entries({ [bg]: ["editor-background", "sideBar-background", "panel-background"], [fg]: ["foreground", "editor-foreground", "input-foreground", "dropdown-foreground", "button-secondaryForeground"], [line]: ["panel-border", "widget-border", "input-border", "dropdown-border"], [muted]: ["descriptionForeground"] }).flatMap(([c, names]) => names.map(n => [`--vscode-${n}`, c])).concat([["--vscode-input-background", input], ["--vscode-dropdown-background", input], ["--vscode-button-secondaryBackground", button], ["--vscode-editorWidget-background", kind === "dark" ? "#202020" : "#f8f8f8"]]));
    await page.evaluate(([k, v]) => window.postMessage({ type: "pkm.theme", kind: `vscode-${k}`, vars: v }, "*"), [kind, vars]);
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(process.env.PKM_UI_SHOTS, `${name}-${kind}.png`), fullPage: true });
  }
}
for (const [name, state, locale, width, where] of [["server", STATES.server, "en-US", 900, /from an open PKM window/], ["linked", STATES.linked, "zh-CN", 340, /声音从 DESKTOP 出来/], ["windows", STATES.windows, "en-US", 340, /from this computer, even when no PKM window is open/], ["off", { ...STATES.windows, settings: { ...settings, on: false } }, "zh-CN", 900, /声音从这台电脑出来/]])
  test(`the page: ${name}, ${width} px`, { skip: needsBrowser }, async t => {
    const calls = [], page = await openView(t, ui, { width, locale, capability: (_c, method, args) => { calls.push([method, args]); return method === "chats" ? { chats: [{ id: "c1", title: "x" }, { id: "c2", title: "Diary" }] } : state; } });
    await page.waitForFunction(() => document.getElementById("where").textContent);
    assert.match(await page.locator("#where").innerText(), where);
    assert.equal(await overflow(page), 0);
    await shots(page, `${name}-short`, width);
    // The rest is behind one line; somebody who asks to speak is not.
    assert.equal(await page.locator("#place").isVisible(), false);
    assert.equal(await page.locator("#sources").isVisible(), name === "server");
    await page.locator("#more > summary").click();
    assert.equal(await page.locator("#machinesRow").isVisible(), !!state.here);
    if (name === "server") {
      await page.locator("#addChat").selectOption("c2");
      await page.locator("#needs").click();
      assert.deepEqual(calls.filter(c => c[0] === "set").map(c => c[1]), [{ chat: { id: "c2", title: "Diary", on: true } }, { needs: false }]);
    }
    await shots(page, name, width);
  });

const partners = { chats: [{ id: "c1", title: "Weekly report of the retrieval research with a rather long title" }], rooms: [{ id: "r1", name: "Design", members: [{ name: "Bob", agent: false }, { name: "Ada", agent: true }] }] };
for (const [width, locale] of [[900, "en-US"], [340, "zh-CN"]])
  test(`Talk, ${width} px: whom to call, and who answers aloud in a room; the address when PKM cannot open the browser`, { skip: needsBrowser }, async t => {
    const calls = [], page = await openView(t, ui, { width, locale, file: "talk.html", capability: (_c, method, args) => { calls.push([method, args]); return method === "call.partners" ? partners : method === "call.open" ? { url: "http://127.0.0.1:47880/#c=abc" } : { active: null, last: { name: "Diary", seconds: 75, usage: width > 600 ? { call: { credits: 1.234 } } : null }, listen: listening.listen }; } });
    await page.locator("#last", { hasText: "1:15" }).waitFor();
    assert.equal(await page.locator("#last").innerText(), width > 600 ? "Last call: Diary, 1:15, 1.23 Copilot credits." : "上次通话：Diary，1:15。", "credits when they are known");
    assert.equal(await page.locator("#memberRow").isVisible(), false);
    await page.locator("#who").selectOption("room:r1");
    assert.equal(await page.locator("#member").inputValue(), "Ada", "an agent answers, not a person");
    await page.locator("#open").click();
    await page.locator("#link", { hasText: "47880" }).waitFor();
    const { look, ...asked } = calls.find(c => c[0] === "call.open")[1];
    assert.deepEqual([asked.target, look.kind], [{ kind: "room", id: "r1", member: "Ada" }, "vscode-dark"]);
    assert.equal(await overflow(page), 0);
    await shots(page, `talk-${width}`, width, 640);
  });

test("talking is always reachable: from Settings where PKM lists no Talk and has no Manager; else it is not shown twice", { skip: needsBrowser }, async t => {
  for (const [talk, manager, shown] of [[false, false, true], [true, false, false], [false, true, false]]) {
    const calls = [], page = await openView(t, ui, { width: 420, locale: talk ? "en-US" : "zh-CN", call: name => name === "speak" ? { available: true, talk } : {}, capability: (_c, method, args) => { calls.push([method, args]); return method === "chats" ? { chats: [] } : method === "call.partners" ? { ...partners, manager } : method === "call.open" ? { url: "http://127.0.0.1:47880/#c=abc" } : STATES.server; } });
    await page.waitForFunction(() => document.getElementById("where").textContent);
    if (!shown) { await page.waitForTimeout(400); assert.equal(await page.locator("#talkCard").isVisible(), false, `${talk} ${manager}`); continue; }
    await page.locator("#who").selectOption("chat:c1");
    await page.locator("#open").click();
    await page.locator("#link", { hasText: "47880" }).waitFor();
    assert.deepEqual(calls.find(c => c[0] === "call.open")[1].target, { kind: "chat", id: "c1" });
    assert.equal(await overflow(page), 0);
    await shots(page, "settings-talk", 420, 1100);
  }
});

test("Talk: the offer to let PKM speak is one click; what is not here yet is fetched in Settings; the manager comes first", { skip: needsBrowser }, async t => {
  const sets = [], page = await openView(t, ui, { width: 420, file: "talk.html", capability: (_c, method, args) => { if (method === "set") sets.push(args); return method === "models" ? { possible: true, offer: !sets.length, system: null, models: [{ ...MODEL, installed: false }] } : method === "call.partners" ? { ...partners, manager: true } : { active: null }; } });
  await page.locator("#offer").getByRole("button", { name: "Switch on" }).click();
  await page.locator("#offer").waitFor({ state: "hidden" });
  assert.deepEqual(sets, [{ on: true }]);
  assert.equal(await page.locator("#who").inputValue(), "manager:");
  await page.evaluate(() => addEventListener("message", e => { if (e.data?.type === "pkm.open") window.went = e.data.route; }));
  await page.getByRole("button", { name: "Get a language" }).click();
  await page.waitForFunction(() => window.went === "pkm.voice/voice");
});

test("Talk with a Chat that has Allow All: one question in PKM before anything opens", { skip: needsBrowser }, async t => {
  const calls = [], page = await openView(t, ui, { width: 900, locale: "en-US", file: "talk.html", capability: (_c, method, args) => method === "call.partners" ? partners : method === "call.open" ? (calls.push(args), args.askFirst ? { url: "http://127.0.0.1:47880/#c=abc" } : { ask: "allow-all", name: "Diary" }) : { active: null, listen: listening.listen } });
  await page.locator("#who option", { hasText: "Weekly report" }).waitFor({ state: "attached" });
  await page.locator("#who").selectOption("chat:c1");
  await page.locator("#open").click();
  await page.getByText("Let this Chat ask you first?").waitFor();
  await shots(page, "talk-unasked", 900, 640);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(200);
  assert.deepEqual([calls.length, await page.locator("#linkRow").isVisible()], [1, false], "Cancel: nothing opens, nothing changes");
  await page.locator("#open").click();
  await page.getByRole("button", { name: "Ask me first, and talk" }).click();
  await page.locator("#link", { hasText: "47880" }).waitFor();
  assert.deepEqual(calls.map(c => c.askFirst === true), [false, false, true]);
});

const MODEL = { id: "x-asr", use: "listen", languages: ["zh", "en"], installed: false, inUse: false, bytes: 187_257_918, megabytes: 187, name: "X-ASR", by: "x", licence: "Apache-2.0", licenceUrl: "https://example.org/l", source: "https://example.org/s", limits: false };
/** Settings › Voice, where the size has become `bytes` since the page was loaded. */
async function changed(t, bytes, more = {}) {
  const w = { runs: [], sets: [], samples: 0, refuse: 0, bytes: MODEL.bytes, installed: false, offer: true, ...more }, models = () => ({ possible: true, offer: w.offer, system: null, models: [{ ...MODEL, bytes: w.bytes, megabytes: Math.round(w.bytes / 1e6), installed: w.installed, inUse: w.installed }] });
  w.page = await openView(t, ui, { width: 900, capability: (c, method, args) => {
    if (c === "pkm.setup" && method === "run") { w.runs.push(args.confirmBytes); if (w.refuse-- > 0) w.bytes += 1000; if (args.confirmBytes !== w.bytes) throw new Error(`this downloads ${w.bytes} bytes; confirm that size (confirmBytes) to start`); w.installed = true; return { steps: [] }; }
    if (c === "pkm.setup") return { steps: [] };
    if (method === "models") return models();
    if (method === "sample") { w.samples++; w.order?.push("sample"); return w.hint ? { hint: w.hint } : { ended: "done" }; }
    if (method === "set") { w.sets.push(args); w.order?.push("set"); if (args.on || args.offer === false) w.offer = false; if (w.fail) throw new Error(w.fail); }
    return method === "chats" ? { chats: [] } : { ...STATES.windows, ...models(), settings: { ...STATES.windows.settings, ...Object.assign({}, ...w.sets) } };
  } });
  await w.page.locator("#listens button", { hasText: "Get it" }).waitFor();
  w.bytes = bytes; w.get = () => w.page.locator("#listens button", { hasText: "Get it (187 MB)" }).click();
  w.quiet = async () => assert.doesNotMatch(await w.page.locator("body").innerText(), /confirmBytes|bytes;/);
  return w;
}
test("Get it: a page older than what is there goes on by itself; only much more is asked, in plain words", { skip: needsBrowser }, async t => {
  const less = await changed(t, 177_936_784);
  await less.get(); await less.page.getByText("In use", { exact: true }).waitFor(); await less.quiet();
  assert.deepEqual(less.runs, [177_936_784]);
  // It changes once more just then, a little.
  const race = await changed(t, 190_000_000, { refuse: 1 });
  await race.get(); await race.page.getByText("In use", { exact: true }).waitFor(); await race.quiet();
  assert.deepEqual(race.runs, [190_000_000, 190_001_000]);
  const more = await changed(t, 400_000_000);
  await more.get(); await more.page.getByText("It is 400 MB now, not 187 MB").waitFor(); await more.quiet();
  assert.deepEqual(more.runs, []);
  await more.page.getByRole("button", { name: "Get it (400 MB)" }).last().click();
  await more.page.getByText("In use", { exact: true }).waitFor();
  assert.deepEqual(more.runs, [400_000_000]);
});

const natural = (more = {}, card = {}) => [["qwen3-tts", "Qwen3-TTS 1.7B CustomVoice (8 bit)", 2831, 3, ["Serena", "Vivian", "Uncle Fu", "Ryan", "Aiden"]], ["voxcpm2", "VoxCPM2 (8 bit)", 2969, 5, ["Lin", "Hua", "Chen", "Yu", "Qin"]]].map(([id, name, megabytes, needGb, names]) => ({ id, use: "voice", languages: ["zh", "en", "ja", "ko", "fr", "de", "es", "it", "pt", "ru"], installed: false, inUse: false, bytes: megabytes * 1e6, megabytes, name, by: "Qwen, Alibaba Group", licence: "Apache-2.0", licenceUrl: "https://www.apache.org/licenses/LICENSE-2.0", source: "https://huggingface.co/x", limits: id === "voxcpm2",
  card: { there: true, needGb, ...card }, speakers: names.map(n => ({ id: n.toLowerCase(), name: n, sounds: { en: "female, warm, gentle", "zh-hans": "女声，温柔" } })), speaker: names[0].toLowerCase(), ...more[id] }));
/** Settings › Voice with the two natural voices; `answer` says what the plugin tells about the card. */
async function withNatural(t, { more, card, answer = { ok: true }, locale = "en-US", width = 900 } = {}) {
  const w = { calls: [], models: natural(more, card) }, matcha = { ...MODEL, id: "matcha", use: "voice", installed: true, inUse: !w.models.some(m => m.inUse), name: "Matcha-TTS", speakers: ["Mei", "Lan", "Bo", "Xi"].map(n => ({ id: n.toLowerCase(), name: n, sounds: { en: "female, low, calm", "zh-hans": "女声，低沉从容" } })), speaker: "mei" }, all = () => ({ possible: true, offer: false, system: null, models: [matcha, ...w.models] });
  w.page = await openView(t, ui, { width, locale, capability: (c, method, args) => {
    if (c === "pkm.setup") { if (method === "run") w.calls.push(["run", args.choice]); return { steps: [] }; }
    if (["card", "hear", "speaker"].includes(method)) w.calls.push([method, args.id, args.speaker]);
    if (method === "card") return answer;
    if (method === "hear") return { ended: "done" };
    if (method === "speaker") { w.models.find(m => m.id === args.id).speaker = args.speaker; return all(); }
    return method === "models" ? all() : method === "chats" ? { chats: [] } : { ...STATES.server, ...all() };
  } });
  w.box = w.page.locator('#voices li[data-model="natural"]'); const fold = w.page.locator("#voices .vm-rest > summary"); await fold.waitFor(); assert.equal(await w.box.isVisible(), false, "offered, not pushed"); if (!(await w.page.locator("#voices .vm-rest").evaluate(e => e.open))) await fold.click(); await w.box.waitFor();
  return w;
}
test("understanding with a graphics card: one short row that is recommended, one for the clean-up with the user's wishes; without a card neither", { skip: needsBrowser }, async t => {
  const card = { by: "Qwen", licence: "Apache-2.0", licenceUrl: "https://x.example/l", source: "https://x.example/s", languages: ["zh", "en"], bytes: 2.5e9, megabytes: 2487, card: { there: true, needGb: 4 } }, sets = [], used = [];
  const open = (there, installed, more = {}) => openView(t, ui, { width: 420, ...more, capability: (c, method, args) => {
    if (c === "pkm.setup") return { steps: [] };
    if (method === "set") { sets.push(args); return { ...STATES.windows, settings: { ...STATES.windows.settings, ...args } }; }
    if (method === "models.use") used.push(args);
    const models = { possible: true, offer: false, system: null, models: [{ ...MODEL, installed: true, inUse: !installed, helps: installed }, { ...MODEL, id: "sense-voice", installed: true, inUse: false }, { ...card, id: "qwen3-asr", use: "listen", name: "Qwen3-ASR 1.7B (8 bit)", installed, inUse: installed, card: { there, needGb: 4 } }, { ...card, id: "gemma-4", use: "write", name: "Gemma 4 E4B (4 bit)", megabytes: 4221, installed, inUse: installed, card: { there, needGb: 4 } }, { ...card, id: "qwen4-35b", use: "think", name: "Qwen4 35B-A3B (4 bit)", megabytes: 35_190, installed, inUse: installed, card: { there, needGb: 23 } }] };
    return method === "models" ? models : method === "chats" ? { chats: [] } : { ...STATES.windows, ...models };
  } });
  const fresh = await open(true, false), row = fresh.locator('#listens li[data-model="qwen3-asr"]');
  await row.waitFor();
  assert.equal(await fresh.locator("#listens > li").first().getAttribute("data-model"), "qwen3-asr", "seen at once");
  assert.match(await row.innerText(), /Better at Chinese with English words[\s\S]*Recommended[\s\S]*Get it \(2\.5 GB\)/);
  assert.equal(await fresh.getByRole("button", { name: "Hear it" }).count(), 0, "there is nothing to hear");
  assert.match(await fresh.locator("#writes").innerText(), /Put right what was heard[\s\S]*Nothing leaves this computer[\s\S]*Get it \(4\.2 GB\)/);
  assert.equal(await fresh.locator("#wishesRow").isVisible(), false);
  assert.match(await fresh.locator("#thinks").innerText(), /Think on this computer[\s\S]*Only what PKM passes on for you leaves this computer[\s\S]*Get it \(35\.2 GB\)/);
  const here = await open(true, true);
  assert.deepEqual(await here.locator("#listens > li[data-model]").evaluateAll(all => all.map(e => e.dataset.model)), ["qwen3-asr", MODEL.id], "the two that work together; the rest is behind one line");
  await here.locator("#more > summary").click();
  await here.locator("#wishes").fill("Write pkm as PKM."); await here.locator("#wishes").blur();
  await here.waitForTimeout(50);
  assert.deepEqual(sets, [{ wishes: "Write pkm as PKM." }]);
  assert.equal(await here.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await here.locator("#thinks").getByRole("button", { name: "Stop using it" }).click();
  await here.waitForTimeout(50);
  assert.deepEqual(used, [{ id: "qwen4-35b", on: false }]);
  const none = await open(false, false);
  await none.locator("#listens li").first().waitFor();
  assert.doesNotMatch(await none.locator("body").innerText(), /Better at Chinese|Put right what was heard|Think on this computer/);
});

test("natural voices, before the download: heard first; a card that cannot do it is one sentence and no download", { skip: needsBrowser }, async t => {
  const w = await withNatural(t, { answer: { ok: false, problem: "busy", text: { en: "Another program is using the graphics card. Try again when it is finished.", "zh-hans": "x" } } }), qwen = w.box.locator('li[data-model="qwen3-tts"]');
  await qwen.getByRole("button", { name: "Hear it" }).click();
  await qwen.getByRole("button", { name: "Get it (2.8 GB)" }).click();
  await qwen.getByText("Another program is using the graphics card.").waitFor();
  assert.deepEqual(w.calls, [["hear", "qwen3-tts", undefined], ["card", "qwen3-tts", undefined]]);
  assert.equal(await overflow(w.page), 0);
  await shots(w.page, "natural-busy", 900);
  const none = await withNatural(t, { card: { there: false }, locale: "zh-CN", width: 340 });
  await none.box.getByText("至少 3 GB 显存").waitFor();
  assert.equal(await none.box.locator("button").count(), 0, "nothing is offered that cannot work");
  await shots(none.page, "natural-none", 340);
});
test("natural voices, after the download: who speaks, each with its own Hear it; the licence of VoxCPM2 is agreed to first", { skip: needsBrowser }, async t => {
  for (const [locale, width, hear] of [["en-US", 900, "Hear Ryan"], ["zh-CN", 340, "试听 Ryan"]]) {
    const w = await withNatural(t, { more: { "qwen3-tts": { installed: true, inUse: true } }, locale, width });
    const qwen = w.page.locator('#voices > li[data-model="qwen3-tts"]');
    await qwen.getByRole("button", { name: hear }).click();
    await qwen.getByText("Uncle Fu").click();
    await w.page.waitForFunction(() => document.querySelector('input[name="speaker-qwen3-tts"]:checked')?.parentElement.textContent.includes("Uncle Fu"));
    assert.deepEqual(w.calls, [["hear", "qwen3-tts", "ryan"], ["speaker", "qwen3-tts", "uncle fu"]]);
    assert.equal(await overflow(w.page), 0);
    assert.equal(await w.page.locator('#voices li[data-model="matcha"] input[type="radio"]').count(), 4, "without a graphics card there is a choice too");
    await qwen.locator("details").first().locator("summary").click();
    await shots(w.page, `natural-${width}`, width);
    if (width === 340) continue;
    await w.box.locator('li[data-model="voxcpm2"]').getByRole("button", { name: "Get it (3 GB)" }).click();
    await w.page.getByText("This voice has rules for its use").waitFor();
    await w.page.getByRole("button", { name: "Cancel" }).click();
    assert.ok(!w.calls.some(c => c[0] === "run"));
  }
});

test("the sliders: the number moves along, letting go saves and then plays one sample; a hint instead; no raw error", { skip: needsBrowser }, async t => {
  const w = await changed(t, MODEL.bytes, { order: [] }), { page } = w, slider = page.locator("#volume");
  await page.locator("#more > summary").click();
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  assert.equal(await page.locator("#volumeNow").innerText(), "60 %");
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height / 2); await page.mouse.down();
  for (const x of [0.5, 0.4, 0.3]) await page.mouse.move(box.x + box.width * x, box.y + box.height / 2);
  assert.match(await page.locator("#volumeNow").innerText(), /^(?:35|40) %$/);
  assert.deepEqual(w.order, [], "nothing while dragging");
  await page.mouse.up();
  await page.waitForTimeout(200);
  assert.deepEqual(w.order, ["set", "sample"]);
  w.hint = "silent"; await page.locator("#speed").focus(); await page.keyboard.press("ArrowRight");
  await page.getByText("Silence is on").waitFor();
  assert.equal(await page.locator("#speedNow").innerText(), "1.1×");
  w.fail = "ENOENT: no such file or directory, open 'C:\\\\x'"; await page.locator("#needs").click();
  await page.getByText("That did not work. Try again.").waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /ENOENT/);
});

test("the word for the microphone: only when somebody talks; loud only when it is squashed", () => {
  const window = {}; new Function("window", fs.readFileSync(path.join(ui, "call-level.js"), "utf8"))(window);
  const said = db => Array.from({ length: 90 }, (_, i) => i % 10 < 5 ? db : -70 + i % 3), { judge } = window.MicLevel;
  assert.deepEqual([judge(said(-70), 0), judge(said(-50), 0), judge(said(-30), 0), judge(said(-15), 20), judge(said(-4), 50), judge(said(-20).slice(0, 5), 0)], [null, "quiet", "good", "good", "loud", null]);
});

const lines = `    "agents.voice.backendUrl": "ws://127.0.0.1:47885/Zk3vQm8sT1xYpL0aWcRf7uNdHgJ2eB4i/realtime/voice",`;
const vs = { on: true, talk: false, open: true, connected: false, problem: null, used: {}, place: "missing", cleanup: false, version: { is: "1.151.1", checked: true }, line: lines };
for (const [name, state, locale, width, says, more] of [
  ["vs-off", { ...vs, on: false, line: undefined }, "en-US", 700, null, async p => { assert.equal(await p.locator("[data-vs='inside']").isVisible(), false); }],
  ["vs-paste", vs, "en-US", 700, /One step is left/, async p => { assert.equal(await p.locator("[data-vs='block']").innerText(), lines); assert.equal(await p.locator("[data-vs='steps']").isVisible(), true); }],
  ["vs-ready", { ...vs, talk: true, place: "ready", used: { dictation: Date.UTC(2026, 11, 29, 9) } }, "en-US", 340, /It works\. Last used/, async p => { assert.equal(await p.locator("[data-vs='block']").isVisible(), false); assert.match(await p.locator("[data-vs='plan']").innerText(), /your Copilot plan does not have Voice Mode/); }],
  ["vs-zh", { ...vs, talk: true, profiles: 2, place: "partly", version: { is: "1.152.0", checked: false } }, "zh-CN", 340, /把语音关掉了/, async p => { assert.equal(await p.locator("[data-vs='again']").isVisible(), true); assert.match(await p.locator("[data-vs='version']").innerText(), /1\.152\.0/); assert.match(await p.locator("[data-vs='profiles']").innerText(), /配置文件/); }],
  ["vs-away", { ...vs, on: false, place: "away" }, "en-US", 700, /runs on another computer/, async p => { assert.equal(await p.locator("[data-vs='on']").isDisabled(), true); }],
]) test(`talk in VS Code's own Chat: ${name}, ${width} px`, { skip: needsBrowser }, async t => {
  const calls = [], page = await openView(t, ui, { width, locale, capability: (_c, method, args) => { if (method.startsWith("vscode.")) { calls.push([method, args]); return method === "vscode.set" ? { ...state, ...args } : state; } return method === "chats" ? { chats: [] } : { ...STATES.windows, call: { ...listening, listens: ["zh", "en"] } }; } });
  await page.locator("#vscodeCard").waitFor();
  if (says) assert.match(await page.locator("[data-vs='status']").innerText(), says);
  await more(page);
  assert.equal(await overflow(page), 0);
  await page.locator("#vscodeCard").scrollIntoViewIfNeeded();
  await shots(page, name, width, 1300);
  if (name === "vs-off") { await page.locator("[data-vs='on']").click(); assert.deepEqual(calls.at(-1), ["vscode.set", { on: true }]); }
  if (name === "vs-paste") { await page.locator("[data-vs='talk']").click(); assert.deepEqual(calls.at(-1), ["vscode.set", { talk: true }]); }
});

test("his other computer with a graphics card: one switch, where he is heard, what happens without it", { skip: needsBrowser }, async t => {
  const offer = { hostId: "srv", alias: "A6000-CG2", ear: true, speaker: "Mia" }, chosen = { ...offer, voice: true, up: true, changed: false }, none = { chosen: null, offers: [], empty: [] };
  for (const [locale, width] of [["en-US", 900], ["zh-CN", 340]]) {
    const zh = locale === "zh-CN", asked = [];
    let far = { ...none, offers: [offer] };
    const page = await openView(t, ui, { width, locale, capability: (c, method, args) => {
      if (c === "pkm.setup") return { steps: [] };
      if (method === "far") { asked.push(args); far = args.on === false ? { ...none, offers: [offer] } : { ...none, chosen: { ...chosen, voice: args.voice ?? true } }; }
      return method === "models" ? { possible: true, offer: false, system: null, models: [] } : method === "chats" ? { chats: [] } : { ...STATES.windows, far };
    } }), box = page.locator("#farCard"), again = async f => { far = f; await page.evaluate(() => dispatchEvent(new Event("pkm:locale"))); };
    await box.waitFor();
    assert.match(await box.innerText(), zh ? /用 A6000-CG2 来听和说[\s\S]*全程加密/ : /Listen and speak with A6000-CG2[\s\S]*encrypted/);
    await shots(page, `far-offer-${width}`, width);
    await box.getByRole("switch").click();
    await box.getByRole("status").waitFor();
    assert.match(await box.innerText(), zh ? /由 A6000-CG2 来听，也用它的声音说/ : /You are heard on A6000-CG2, and its voice speaks/);
    await shots(page, `far-on-${width}`, width);
    await page.locator("#far-voice").click();
    await page.waitForFunction(() => !document.getElementById("far-voice").checked);
    assert.doesNotMatch(await box.getByRole("status").innerText(), /and its voice|也用它/);
    assert.deepEqual(asked, [{ hostId: "srv" }, { voice: false }]);
    await again({ ...none, chosen: { ...chosen, up: false } });
    await page.waitForFunction(re => new RegExp(re).test(document.getElementById("farCard").innerText), zh ? "现在连不上 A6000-CG2" : "A6000-CG2 cannot be reached now");
    await shots(page, `far-away-${width}`, width);
    await again({ ...none, chosen: { ...chosen, up: false, changed: true } });
    await box.getByRole("button").click();
    assert.deepEqual(asked.at(-1), { hostId: "srv" });
    await again({ ...none, empty: ["A6000-CG2"] });
    await page.waitForFunction(() => !document.getElementById("far-on"));
    assert.match(await box.innerText(), zh ? /A6000-CG2 有显卡/ : /A6000-CG2 has a graphics card/);
    assert.equal(await overflow(page), 0);
    await again(none); await box.waitFor({ state: "hidden" });
  }
});
