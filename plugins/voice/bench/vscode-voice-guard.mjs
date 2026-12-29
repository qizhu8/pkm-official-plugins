// EXTENSION=<staged PKM extension> SCENARIO=bench/vscode-voice-guard.mjs: PKM's own extension, kernel and this plugin in VS Code: the line with
// the address is pasted, dictation works, the address is lost (also with his click at the same moment), a project asks for the hosted service, "Off".
// TWICE=1: every line stands there several times, as after pasting again (the last one counts in VS Code, an extension changes the first).
// START=1 SETTINGS='{"agents.voice.enabled":true,"dictation.model":"mai","personalKnowledge.voice.neverCloud":true}': only the start of VS Code.
import fs from "node:fs";
import path from "node:path";
export default async ({ page, run, speak, shot, step, until, sleep, counts, d, root, plugin }) => {
  const file = `${d.u}/User/settings.json`, read = () => JSON.parse(fs.readFileSync(file, "utf8")), write = o => fs.writeFileSync(file, JSON.stringify(o, null, 2));
  // With dictation alone it is one plain button, with Voice Mode the first half of two.
  const cell = () => page.locator(".part.auxiliarybar .interactive-input-part :is(a, button)[aria-label*='ictat' i]:visible").first(), input = page.locator(".part.auxiliarybar .chat-input-container .view-lines").first();
  // Without the notes that lie over it.
  const press = async () => { await run("notifications.clearAll"); await cell().click({ timeout: 5000 }); };
  const written = async () => (await input.innerText()).replace(/\u00a0/g, " ").trim();
  const toasts = async () => (await page.locator(".notification-list-item-message").allInnerTexts()).map(t => t.trim()).filter(t => /cloud|云端/.test(t));
  const safe = o => o["agents.voice.enabled"] !== true && o["dictation.model"] !== "mai", trapped = () => counts().trapped;
  if (process.env.START) {
    // VS Code takes the note away after some seconds. The pretended focus of this window began after PKM looked, so it is told now.
    const says = until("the sentence", async () => { await page.evaluate(() => { dispatchEvent(new Event("blur")); dispatchEvent(new Event("focus")); }); const t = await toasts(); return t.length && t; }, 40_000, 300).then(async t => { step("says", t); await shot("g0-start"); }, e => step("says", String(e)));
    // A click as early as anybody can: when the button is there.
    const early = until("the button", () => page.locator(".part.auxiliarybar .interactive-input-part :is(a, button)[aria-label*='ictat' i]:visible").first().click({ timeout: 300 }).then(() => true), 60_000, 20).then(() => step("clickedWhen", { settingsSafe: safe(read()) }), () => undefined);
    step("fixedBeforeTheScriptLooked", safe(read()));
    await until("the settings are safe", () => safe(read()), 60_000, 20);
    await Promise.race([early, sleep(15_000)]); await says; await sleep(3000);
    if (process.env.MACHINE) step("server", JSON.parse(fs.readFileSync(`${d.u}/../srv/data/Machine/settings.json`, "utf8")));
    step("start", { settings: Object.fromEntries(Object.entries(read()).filter(([k]) => /^(?:agents|dictation)\./.test(k))), toHosted: trapped() });
    return;
  }
  await run("personalKnowledge.apiChat.focus").catch(() => undefined);
  await run("personalKnowledge.open");
  const inFrames = async check => { for (const f of page.frames()) try { if (await f.evaluate(check)) return f; } catch { /* another frame */ } };
  const shell = await until("PKM's shell", () => inFrames("!!window.pkmHost?.transport && /./.test(document.body.innerText)"), 120_000, 500);
  const rpc = (method, params = {}) => shell.evaluate(([m, p]) => window.pkmHost.transport.call(m, p), [method, params]);
  await until("PKM", async () => (await rpc("plugins.list")).plugins?.some(p => p.id === "pkm.chat" && p.enabled), 120_000, 500);
  await rpc("plugins.install", { path: plugin, allowUnsigned: true });
  const voice = (method, params = {}) => rpc("capabilities.call", { capability: "pkm.voice", method, params });
  const state = async () => { const s = await voice("vscode.state"); return s; };
  await until("Voice", () => state(), 30_000);
  let s = await voice("vscode.set", { on: true });
  step("on", { open: s.open, problem: s.problem, place: (await until("what VS Code has", async () => { const x = await state(); return x.place !== "unknown" && x; }, 15_000)).place });
  // He pastes the line right after the first `{`, as the page says.
  const { line } = await until("the line", async () => { const x = await state(); return x.line && x; }), before = read(), raw = () => fs.readFileSync(file, "utf8"), paste = text => fs.writeFileSync(file, raw().replace("{", `{\n${text}`));
  const asBefore = () => { const now = read(); delete now["personalKnowledge.voice.neverCloud"]; return JSON.stringify(Object.entries(now).sort()) === JSON.stringify(Object.entries(before).sort()); };
  if (process.env.TWICE) {
    const ours = () => raw().split("\n").filter(l => /"(?:agents|dictation)\./.test(l)).length;
    const ready = what => until(what, async () => (await state()).place === "ready", 15_000, 50);
    const all = `${line}\n    "agents.voice.enabled": true,\n    "dictation.model": "mai",\n    "dictation.experimental.llmCleanup": false,`;
    await voice("vscode.set", { talk: true }); paste(all); paste(all); await ready("all"); await sleep(1500); step("pastedTwice", { lines: ours() });
    const n = trapped(); let at = Date.now(); fs.writeFileSync(file, raw().split("\n").filter(l => !l.includes("backendUrl")).join("\n"));
    step("addressLost", { fixedAfterMs: await until("fixed", () => safe(read()), 15_000, 5).then(() => Date.now() - at, String), toHosted: trapped() - n, lines: ours() });
    await sleep(1500); paste(line); await ready("again"); paste(all); await sleep(2500); step("again", { place: (await state()).place, lines: ours() });
    await voice("vscode.set", { talk: false }); await sleep(2500); step("talkOff", { enabled: read()["agents.voice.enabled"] ?? null, place: (await state()).place, lines: ours() });
    at = Date.now(); await voice("vscode.set", { on: false }); await until("out", () => ours() === 0, 15_000, 10).catch(() => undefined);
    step("off", { ms: Date.now() - at, asBefore: asBefore(), lines: ours() }); return;
  }
  let t = Date.now(); paste(line);
  await until("the page sees them", async () => (await state()).place === "ready", 15_000, 50); step("readyAfterMs", Date.now() - t); step("set", Object.fromEntries(Object.entries(read()).filter(([k]) => /^(?:agents|dictation)\./.test(k) && !/Url/.test(k))));
  step("neverCloud", await until("the protection", () => read()["personalKnowledge.voice.neverCloud"]));
  await run("workbench.action.chat.open"); await until("the microphone", () => cell().isVisible(), 40_000);
  await press(); await sleep(3500); step("notesWhileDictating", (await page.locator(".notification-list-item-message").allInnerTexts())); await speak("dictate"); await sleep(1000); await press();
  step("dictated", await until("words", async () => /合并/.test(await written()) && written(), 20_000)); await shot("g1-dictated");
  step("used", (await until("used", async () => { const x = await state(); return x.used.dictation && x; }, 10_000)).place);
  const onDisk = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (e.isFile() && fs.statSync(f).size < 5e7 && fs.readFileSync(f).includes("合并到")) onDisk.push(path.relative(d.u, f)); } }; walk(d.u);
  step("wordsOnDiskAfterDictation", onDisk);
  await run("workbench.action.chat.focusInput"); await page.keyboard.press("Control+A"); await page.keyboard.press("Delete");

  // The address is lost, five times, with his click at the same moment, before PKM can have seen it.
  const lost = [];
  for (let i = 0; i < 5; i++) {
    const o = read(), n = trapped(); delete o["agents.voice.backendUrl"]; t = Date.now(); write(o);
    if (i) await sleep([0, 0, 50, 150, 400][i]);
    if (i) await cell().click({ timeout: 2000 }).catch(() => undefined);
    await until("fixed", () => safe(read()), 15_000, 5); const ms = Date.now() - t; await sleep(2500);
    lost.push({ clickAfterMs: i ? [0, 0, 50, 150, 400][i] : null, fixedAfterMs: ms, toHosted: trapped() - n });
    if (!i) { await until("the sentence", async () => (await toasts()).length); step("says", await toasts()); await shot("g2-switched-off"); }
    await page.keyboard.press("Escape"); await run("notifications.clearAll");
    paste(line); await until("again in place", async () => (await state()).place === "ready", 15_000, 50); await sleep(500);
  }
  step("addressLost", lost);
  // A project asks for the hosted service while PKM's address is there: nothing to do. Without it: the project's line goes.
  fs.mkdirSync(`${d.ws}/.vscode`, { recursive: true }); fs.writeFileSync(`${d.ws}/.vscode/settings.json`, JSON.stringify({ "dictation.model": "mai" })); await sleep(1500);
  const o = read(); delete o["agents.voice.backendUrl"]; write(o);
  await until("the project's line is gone", () => !/mai/.test(fs.readFileSync(`${d.ws}/.vscode/settings.json`, "utf8")) && safe(read()), 15_000, 20); step("project", { toHosted: trapped() });
  paste(line); await until("again in place", async () => (await state()).place === "ready", 15_000, 50);
  // "Off".
  t = Date.now(); await voice("vscode.set", { on: false });
  await until("the lines are out", () => !("agents.voice.backendUrl" in read()), 15_000, 10); await sleep(800);
  step("off", { ms: Date.now() - t - 800, asBefore: asBefore(), left: Object.keys(read()).filter(k => /^(?:agents|dictation)\./.test(k)), place: (await state()).place });
};
