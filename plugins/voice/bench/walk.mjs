// The whole way as the user goes it, with the real thing: a real kernel in its sandbox, PKM's real shell in Chromium, clicks in
// Settings › Voice and Talk, real downloads, real models, calls in several languages with recorded speech as the microphone.
// PKM's Chat has a scripted model. No loudspeaker. Leaves pictures.
//   PKM_REPO=… PKM_KERNEL=… PKM_PLAYWRIGHT=… node bench/walk.mjs <scratch folder> <folder for pictures> <clips: { set, wav, ref, dur }[] as manifest.json> <clips folder>
//   WALK=first-steps: only what a new user does. WALK=many-languages: only the model for many languages (clips with ar, tr, hi, vi).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PKM_KERNEL_BIN ??= process.env.PKM_KERNEL;
const { startKernel, uiShell } = await import("../../realbrowser/tests/support/kernel.mjs"), { chromium } = await import(process.env.PKM_PLAYWRIGHT), { fromWav, toWav } = await import("../dist/index.js");
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), [scratch, shots, manifest, clipDir] = process.argv.slice(2).map(p => path.resolve(p)), root = path.join(scratch, "root");
const wait = ms => new Promise(r => setTimeout(r, ms)), until = async (what, f, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`no ${what}`); await wait(50); } };
fs.mkdirSync(scratch, { recursive: true }); fs.mkdirSync(shots, { recursive: true });
const clips = JSON.parse(fs.readFileSync(manifest, "utf8")), clip = (lang, n = 0) => clips.filter(c => c.set === lang && c.dur < 11)[n];
const level = pcm => { const parts = []; for (let i = 0; i + 1024 <= pcm.length; i += 1024) { let s = 0; for (let j = 0; j < 1024; j += 2) s += pcm.readInt16LE(i + j) ** 2; parts.push(Math.sqrt(s / 512)); } const gain = 2000 / parts.sort((a, b) => a - b)[Math.floor(parts.length * 0.8)], out = Buffer.alloc(pcm.length); for (let i = 0; i + 1 < pcm.length; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i) * gain))), i); return out; };
const noise = s => { const b = Buffer.alloc(s * 32_000); for (let i = 0; i < b.length; i += 2) b.writeInt16LE(Math.round((Math.random() - 0.5) * 60), i); return b; };
const mic = (name, list, gap) => { const f = path.join(scratch, `${name}.wav`); fs.writeFileSync(f, toWav({ rate: 16_000, pcm: Buffer.concat([noise(7), ...list.flatMap(c => [level(fromWav(fs.readFileSync(path.join(clipDir, c.wav))).pcm), noise(gap)])]) })); return f; };
const model = path.join(scratch, "model");
fs.cpSync(path.join(process.env.PKM_REPO, "plugins/chat/tests/fixtures/fake-model"), model, { recursive: true });
execFileSync(process.execPath, [path.join(here, "../../node_modules/@pkm/sdk/bin/pkm-plugin.mjs"), "pin", "."], { cwd: model });
const k = await startKernel(root, ["--dev", "--http", "127.0.0.1:0", "--ui", uiShell]);
const cap = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 120_000 });
const engines = () => execFileSync("ps", ["-eo", "pid,rss,time,args"], { encoding: "utf8" }).split("\n").filter(l => /max-old-space-size=384.*engine\.js/.test(l) && !/bwrap|sandbox/.test(l)).map(l => l.trim().split(/\s+/)).map(([pid, rss]) => ({ pid, mb: Math.round(rss / 1024) }));
const browsers = [], errors = [];
async function browser(args = []) { const b = await chromium.launch({ args: ["--disable-audio-output", "--use-fake-ui-for-media-stream", ...args] }); browsers.push(b); return b; }
const watch = page => { page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return page; };
/** PKM in a browser at one of its pages. */
async function pkm(b, view, { width = 1100, height = 900 } = {}) {
  const page = watch(await (await b.newContext({ viewport: { width, height } })).newPage()), { url, token } = await k.web();
  await page.goto(`${url}#token=${token}&preview=1`);
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  // As Settings › Language keeps it.
  await page.evaluate(([v, l]) => { localStorage.setItem("pkm.shell.ui.language", l); location.hash = `#view=${v}`; location.reload(); }, [view, language]);
  await page.waitForFunction(() => document.getElementById("connection")?.dataset.status === "connected");
  return { page, view: page.frameLocator(`iframe[data-view="${view}"]`), shot: async name => { await wait(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); console.log("picture", name); } };
}
/** What is not here yet is behind one line, as soon as something is here. */
async function unfold(s) {
  for (const fold of ["#voices .vm-rest", "#listens .vm-rest", "#more"]) if (await s.view.locator(fold).count() && !await s.view.locator(fold).evaluate(e => e.open)) await s.view.locator(`${fold} > summary`).click();
}
async function settings(b, size) {
  const s = await pkm(b, "pkm.voice/voice", size);
  await s.view.locator("#listens li").first().waitFor();
  await unfold(s);
  return s;
}
const said = [];
/** A hands-free call: what was heard, how long the answer took. `during`: called when the page is ready. */
async function talk(name, list, answers, { gap = 8, during } = {}) {
  await k.call("commands.invoke", { plugin: "example.model", command: "script", args: { responses: answers.map(content => ({ content })) } });
  const { chat } = await cap("pkm.chat", "create", { title: name, model: { provider: "example.model", id: "fake-1" } });
  const b = await browser(["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${mic(name, list, gap)}%noloop`]), page = watch(await b.newPage({ viewport: { width: 900, height: 760 } })), timings = [], heard = [], problems = [];
  page.on("websocket", ws => ws.on("framereceived", f => { if (typeof f.payload !== "string") return; const m = JSON.parse(f.payload); if (m.t === "timing") timings.push(m.timing); if (m.t === "line" && m.line.who === "you") heard.push(m.line.text); if (m.t === "problem") problems.push(`${m.reason ?? ""} ${m.lang ?? ""} ${m.text}`); }));
  await page.goto((await cap("pkm.voice", "call.open", { target: { kind: "chat", id: chat.id }, locale: "en" })).url);
  await page.getByRole("button", { name: "Start talking" }).click();
  await page.locator("#free").check();
  await during?.(page, heard);
  await until(`all of ${name}`, () => heard.length >= list.length && timings.length + problems.length >= list.length, (list.reduce((n, c) => n + c.dur + gap, 0) + 60) * 1000).catch(e => console.log(e.message, heard, problems));
  await page.screenshot({ path: path.join(shots, `call-${name}.png`) });
  list.forEach((c, i) => said.push({ lang: c.set, said: c.ref.slice(0, 60), heard: (heard[i] ?? "").slice(0, 60), ...Object.fromEntries(Object.entries(timings[i] ?? {}).filter(([key]) => ["pause", "read", "voice", "total"].includes(key))) }));
  if (problems.length) console.log("problems:", problems);
  console.log(name, "processes:", engines());
  await page.getByRole("button", { name: "Hang up" }).click();
  await b.close();
}
let language = "en";
const uiLanguage = value => { language = value; };
try {
  for (const p of ["settings", "chat"]) await k.call("plugins.install", { path: path.join(process.env.PKM_REPO, "plugins", p), bundled: true });
  await k.call("plugins.install", { path: here, bundled: true });
  await k.call("plugins.install", { path: model, allowUnsigned: true });
  const b = await browser();
  if (process.env.WALK === "first-steps") {
    // What a new user does: both default models at once, the switch, the volume, one sentence into the microphone.
    for (const [lang, names] of [["en", { get: /Get it/, use: "In use", yes: "Switch on", open: "Test the microphone", say: "Say one sentence", hear: "Hear it", understood: /PKM understood in/ }], ["zh-hans", { use: "使用中", yes: "打开", open: "测试麦克风", say: "说一句话", hear: "听一下", understood: /秒听懂了/ }]]) {
      uiLanguage(lang);
      const s = await settings(b, { width: lang === "en" ? 1100 : 420, height: 1700 }), row = id => s.view.locator(`li[data-model="${id}"]`);
      await row("matcha").waitFor();
      if (names.get) {
        await row("matcha").getByRole("button", { name: names.get }).click();
        await row("x-asr").getByRole("button", { name: names.get }).click();
        await s.shot("first-both");
      }
      for (const id of ["matcha", "x-asr"]) await row(id).getByText(names.use, { exact: true }).waitFor({ timeout: 300_000 });
      if (names.get) {
        await s.view.locator("#on").check();
      }
      await cap("pkm.voice", "set", { quiet: null });
      const slider = s.view.locator("#volume");
      await slider.focus();
      const t0 = Date.now(); await s.page.keyboard.press("ArrowLeft");
      const heard = await until("the sample", async () => (await cap("pkm.voice", "now")).now, 15_000);
      console.log(lang, "sample:", heard.text, "after", Date.now() - t0, "ms, volume", await s.view.locator("#volumeNow").innerText());
      await until("its end", async () => !(await cap("pkm.voice", "now")).now);
      await s.shot(`first-settings-${lang}`);
      const c = clip(lang === "en" ? "en" : "zh", 1), mb = await browser(["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${mic(`try-${lang}`, [c], 8)}%noloop`]), page = watch(await mb.newPage({ viewport: { width: 600, height: 500 } }));
      await page.goto((await cap("pkm.voice", "call.test", { locale: lang })).url);
      await page.getByRole("button", { name: names.open }).click();
      await page.waitForTimeout(5500);
      await page.getByRole("button", { name: names.say }).click();
      await page.getByText(names.understood).waitFor({ timeout: 30_000 });
      console.log(lang, "said:", c.ref.slice(0, 80), "| shown:", await page.locator("#result").innerText());
      await page.screenshot({ path: path.join(shots, `first-mic-${lang}.png`) });
      await page.getByRole("button", { name: names.hear }).click();
      await page.locator("#hear").waitFor({ state: "hidden" });
      await mb.close();
    }
    throw new Error("the first steps are done");
  }
  if (process.env.WALK === "many-languages") {
    // One model for many languages: fetched by a click, its words while one speaks in the test, a hands-free call, removed again.
    const s = await settings(b, { height: 1700 }), row = s.view.locator('li[data-model="nemotron"]');
    await row.getByRole("button", { name: /Get it/ }).click();
    await row.getByText("In use").waitFor({ timeout: 900_000 });
    await row.locator("summary").click();
    await s.shot("many-settings-en");
    const list = ["ar", "tr", "hi", "vi"].map(l => clip(l, 1)), mb = await browser(["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${mic("many-try", [list[1]], 8)}%noloop`]), page = watch(await mb.newPage({ viewport: { width: 600, height: 500 } })), seen = [];
    page.on("websocket", ws => ws.on("framereceived", f => { if (typeof f.payload === "string" && JSON.parse(f.payload).t === "trying") seen.push(JSON.parse(f.payload).text); }));
    await page.goto((await cap("pkm.voice", "call.test", { locale: "en" })).url);
    await page.getByRole("button", { name: "Test the microphone" }).click();
    await page.waitForTimeout(5500);
    await page.getByRole("button", { name: "Say one sentence" }).click();
    await until("words while one speaks", () => seen.length > 3);
    await page.screenshot({ path: path.join(shots, "many-test-live.png") });
    await page.getByText(/PKM understood in/).waitFor({ timeout: 40_000 });
    console.log("said:", list[1].ref, "\nwhile speaking:", seen, "\nshown:", await page.locator("#result").innerText());
    await page.screenshot({ path: path.join(shots, "many-test.png") });
    await mb.close();
    await talk("many-languages", list, ["Tamam.", "Tamam.", "Tamam.", "Tamam."]);
    console.table(said);
    uiLanguage("zh-hans");
    const n = await settings(b, { width: 420, height: 1900 });
    await n.view.getByText("使用中").first().waitFor();
    await n.shot("many-settings-zh");
    await row.getByRole("button", { name: "Remove" }).click();
    await s.view.getByRole("button", { name: "Remove" }).last().click();
    await row.getByRole("button", { name: /Get it/ }).waitFor();
    console.log("after Remove:", fs.readdirSync(path.join(root, ".pkm/kernel/data/pkm.voice/voice")), "page errors:", errors);
    throw new Error("many languages: done");
  }
  // Talk, nothing there yet: it leads to Settings.
  uiLanguage("en");
  const t = await pkm(b, "pkm.voice/talk");
  const row = (v, id) => v.locator(`li[data-model="${id}"]`);
  await t.view.getByRole("button", { name: "Get a language" }).waitFor();
  await t.shot("talk-first");
  const s = await settings(b, { height: 1500 });
  await row(s.view, "sense-voice").getByRole("button", { name: /Get it/ }).click();
  await row(s.view, "sense-voice").getByText(/of 2\d\d MB/).waitFor();
  await s.shot("settings-downloading");
  // Stopped in the middle: nothing stays, and it can be fetched again.
  await row(s.view, "sense-voice").getByRole("button", { name: "Stop" }).click();
  await row(s.view, "sense-voice").getByRole("button", { name: /Get it/ }).waitFor();
  console.log("after Stop:", fs.readdirSync(path.join(root, ".pkm/kernel/data/pkm.voice/voice")));
  await row(s.view, "sense-voice").getByRole("button", { name: /Get it/ }).click();
  await row(s.view, "sense-voice").getByText("In use").waitFor({ timeout: 300_000 });
  await t.shot("talk-ready");
  // The other voice, with its rules.
  await unfold(s);
  await row(s.view, "supertonic").getByRole("button", { name: /Get it/ }).click();
  await s.view.getByText("I agree, get it").waitFor();
  await s.shot("settings-rules");
  await s.view.getByRole("button", { name: "I agree, get it" }).click();
  await row(s.view, "supertonic").getByText("In use").waitFor({ timeout: 300_000 });
  await row(s.view, "supertonic").locator("summary").click();
  await s.shot("settings-en");
  // "Say something" from the page, through this window.
  await s.view.locator("#try").click();
  await s.view.getByText("Said by a PKM window").waitFor({ timeout: 30_000 });
  await s.view.locator("#on").check();
  await s.shot("settings-said");
  const answers = { ja: "会議は午後三時からです。場所は七階の会議室です。", ko: "회의는 오후 세 시에 시작합니다. 장소는 칠 층 회의실입니다.", fr: "La réunion commence à trois heures. Elle a lieu au septième étage.", es: "La reunión empieza a las tres. Es en la séptima planta.", de: "Die Besprechung beginnt um drei Uhr. Sie ist im siebten Stock.", en: "The meeting starts at three. It is on the seventh floor.", zh: "会议三点开始。地点在七楼的会议室。" };
  await talk("japanese-korean", [clip("ja"), clip("ko"), clip("ja", 1), clip("ko", 1), clip("en")], [answers.ja, answers.ko, answers.ja, answers.ko, answers.en]);
  // Chinese answers without a Chinese voice: said plainly.
  await talk("no-chinese-voice", [clip("zh")], [answers.zh]);
  // Parakeet, fetched and chosen during a call; then another language is understood in the same call.
  await talk("switched", [clip("ja", 2), clip("fr")], [answers.ja, answers.fr], { gap: 75, during: async (page, heard) => {
    await until("the Japanese sentence", () => heard.length, 60_000);
    await unfold(s);
    await row(s.view, "parakeet").getByRole("button", { name: /Get it/ }).click();
    await row(s.view, "parakeet").getByText("In use").waitFor({ timeout: 300_000 });
    await s.shot("settings-switched");
  } });
  await talk("europe", [clip("fr", 1), clip("es"), clip("de"), clip("en", 1), clip("es", 1), clip("de", 1)], [answers.fr, answers.es, answers.de, answers.en, answers.es, answers.de]);
  // The model in use is removed in a call: the other one takes over.
  await talk("removed", [clip("ko", 2), clip("ja", 3)], [answers.ko, answers.ja], { gap: 20, during: async () => {
    await row(s.view, "parakeet").getByRole("button", { name: "Remove" }).click();
    await s.view.getByRole("button", { name: "Remove" }).last().click();
    await row(s.view, "sense-voice").getByText("In use").waitFor();
    await row(s.view, "parakeet").getByRole("button", { name: /Get it/ }).waitFor();
  } });
  // A narrow window, Chinese.
  uiLanguage("zh-hans");
  const n = await settings(b, { width: 420, height: 1500 });
  await n.view.getByText("使用中").first().waitFor();
  await n.view.locator("#listens").scrollIntoViewIfNeeded();
  await n.shot("settings-zh-narrow");
  const m = await pkm(b, "pkm.voice/talk", { width: 420, height: 900 });
  await m.view.locator("#set-row").waitFor();
  await m.shot("talk-zh-narrow");
  const w = await settings(b, { height: 1500 });
  await w.view.getByText("使用中").first().waitFor();
  await w.shot("settings-zh");
  console.table(said);
  console.log("page errors:", errors);
} catch (error) { console.log(error, errors, k.stderr().slice(-1500)); for (const [i, b] of browsers.entries()) for (const [j, p] of b.contexts().flatMap(c => c.pages()).entries()) await p.screenshot({ path: path.join(shots, `failed-${i}-${j}.png`) }).catch(() => undefined); } finally { for (const b of browsers) await b.close().catch(() => undefined); await k.stop(); }
