// The second half of bench/vscode-voice.mjs (SCENARIO=bench/vscode-voice-off.mjs): dictation with PKM's recognizer, PKM switched off
// and on again, and when VS Code itself would turn to the hosted service. That name leads to a trap on this computer.
export default async ({ page, run, speak, shot, step, until, sleep, happened, startBackend, stopBackend, counts, settings, d }) => {
  const fs = await import("node:fs");
  const input = page.locator(".part.auxiliarybar .chat-input-container .view-lines").first(), written = async () => (await input.innerText()).replace(/\u00a0/g, " ").trim();
  const cell = kind => page.locator(`.part.auxiliarybar .chat-voice-input-mode-cell.${kind}`).first();
  const toasts = async () => (await page.locator(".notification-list-item-message").allInnerTexts()).map(t => t.trim()).filter(t => !/root user/.test(t));
  const clear = () => run("notifications.clearAll");
  // Not through an extension: VS Code refuses that for this setting ("not a registered configuration").
  const set = async (key, value) => { const f = `${d.u}/User/settings.json`; fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), [key]: value })); await sleep(2000); };
  /** Dictation is tried; what came of it. */
  const tryDictation = async () => { await clear(); if (!await cell("dictation").isVisible()) return { button: "not there" }; const before = counts(); await cell("dictation").click(); await sleep(6000); const now = counts(), t = await toasts(); await page.keyboard.press("Escape"); await sleep(500); return { toPkm: now.connections - before.connections, toHosted: now.trapped - before.trapped, says: t }; };

  // 1. Dictation: the words appear while he speaks, nothing is sent.
  await until("dictation", () => cell("dictation").count(), 40_000);
  await cell("dictation").click();
  await until("dictation at PKM", () => counts().connections === 1); await sleep(1200);
  const talking = speak("dictate");
  step("dictatedWhileSpeaking", await until("words", async () => /pull|请把/i.test(await written()) && written(), 15_000, 50));
  await talking; await sleep(800); await shot("d1-dictating");
  const t = Date.now(); await cell("dictation").click();
  await until("the end", () => happened.includes("dictated")); await sleep(500);
  step("dictated", { text: await written(), endMs: Date.now() - t - 500 }); await shot("d2-dictated");
  step("cleanUpOff", settings["dictation.experimental.llmCleanup"] === false);
  await run("workbench.action.chat.focusInput"); await page.keyboard.press("Control+A"); await page.keyboard.press("Delete");

  // 2. PKM is off.
  await stopBackend();
  step("dictationWithPkmOff", await tryDictation());
  await clear();
  let before = counts();
  await cell("voice").click(); await sleep(5000); await shot("d3-off");
  step("voiceWithPkmOff", { after5s: { toHosted: counts().trapped - before.trapped, says: await toasts() } });
  // It comes back while VS Code still tries: no click needed.
  await startBackend();
  const back = Date.now(); await until("the reconnection", () => happened.includes("connected"), 20_000); step("reconnectedMs", Date.now() - back);
  await sleep(1500);
  // PKM starts again in the middle (an update).
  let n = counts().connections; await stopBackend(true); await sleep(500); await startBackend(); let t0 = Date.now();
  await until("the reconnection after a restart", () => counts().connections > n, 20_000); step("afterRestartMs", Date.now() - t0); await sleep(1500);
  // It ends without a word and stays away: VS Code tries for a minute and gives up.
  await stopBackend("crash"); before = counts(); t0 = Date.now();
  if (!process.env.QUICK) await until("giving up", async () => (await toasts()).some(x => /reach the voice service/i.test(x)), 90_000, 500);
  step("gaveUp", { afterMs: Date.now() - t0, toHosted: counts().trapped - before.trapped, says: await toasts() }); await shot("d4-gave-up");

  // 3. Which settings lead to the hosted service?
  await run("agentsVoice.disconnect"); await startBackend(); await sleep(1000);
  const url = settings["agents.voice.backendUrl"], tries = {};
  await set("agents.voice.backendUrl", url.replace("127.0.0.1", "10.99.0.77")); tries["dictation, address of another computer"] = await tryDictation();
  await set("agents.voice.backendUrl", url.replace("/realtime/voice", "")); tries["dictation, 127.0.0.1 without /realtime/voice"] = await tryDictation();
  await set("agents.voice.backendUrl", undefined); tries["dictation, no address"] = await tryDictation();
  await clear(); before = counts(); await cell("voice").click(); await sleep(6000); tries["voice, no address"] = { toPkm: counts().connections - before.connections, toHosted: counts().trapped - before.trapped }; await run("agentsVoice.disconnect");
  await set("agents.voice.backendUrl", url);
  step("hosted", tries);
};
