// SCENARIO=bench/vscode-voice-button.mjs HANDS=off: not hands-free, he starts and ends each turn himself; and he presses in the middle of the question.
export default async ({ page, run, speak, shot, step, until, sleep, happened, work }) => {
  const fs = await import("node:fs"), got = () => { try { return fs.readFileSync(`${work}/got.jsonl`, "utf8").trim().split("\n").length; } catch { return 0; } };
  const press = () => run("agentsVoice.pushToTalk"), n = what => happened.filter(h => what instanceof RegExp ? what.test(h) : h === what).length;
  const turn = async clip => { const k = n("pressed"); await press(); await until("the microphone", () => n("pressed") > k); await sleep(300); await speak(clip); await press(); };
  await until("the button", () => page.locator(".part.auxiliarybar .chat-voice-input-mode-cell.voice").first().isVisible(), 40_000);
  await page.locator(".part.auxiliarybar .chat-voice-input-mode-cell.voice").first().click(); await until("connected", () => n("connected")); await sleep(1500);
  await turn("tell"); await until("the question", () => n("asked") === 1); await until("sound", () => n("speaks") === 1); await sleep(700);
  // He interrupts the question and says yes: he has not heard it to its end, so it does not count.
  await turn("yes"); await until("asked again", () => n(/^says: To “Upload job”/) >= 2); step("yesTooEarly", { sent: n("sent"), got: got() });
  await sleep(9000);
  await turn("yes"); await until("sent", () => n("sent")); await until("arrived", got); step("sent", got()); await shot("b1-sent");
};
