// What is tried in bench/vscode-voice.mjs, hands-free: the microphone button, words on the screen, an answer aloud, an instruction
// for an agent by its name that arrives only after the spoken yes, and what must not count as one.
export default async ({ page, speak, shot, step, until, sleep, happened, work, spoken, hear, counts }) => {
  const fs = await import("node:fs"), got = () => { try { return fs.readFileSync(`${work}/got.jsonl`, "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  const since = (from, what) => happened.slice(from).find(h => what instanceof RegExp ? what.test(h) : h === what), size = () => fs.statSync(spoken).size;
  const says = (from, what, ms = 30_000) => until(`PKM says ${what}`, () => since(from, what), ms);
  /** PKM has finished and the microphone is open again. */
  const loud = (from, to) => { const a = fs.readFileSync(spoken).subarray(from & ~1, to); let top = 0; for (let i = 0; i + 1 < a.length; i += 2) top = Math.max(top, Math.abs(a.readInt16LE(i))); return top > 40; };
  const quiet = async () => { const at = size(); await until("sound", () => loud(at)); await until("silence", () => { const k = size(); return !loud(Math.max(at, k - 40_000), k); }, 40_000, 200); await sleep(300); };

  const mic = page.locator(".part.auxiliarybar .chat-voice-input-mode-cell.voice").first();
  step("button", await until("the microphone button", async () => await mic.count() && await mic.getAttribute("aria-label"), 40_000));
  await shot("1-button");
  let t = Date.now();
  await mic.click();
  await until("connected", () => since(0, "connected"));
  // The first time VS Code shows its introduction, and listens only when that is closed.
  const intro = page.locator(".part.auxiliarybar [class*='voice-mode-onboarding'] [aria-label*='lose' i], .part.auxiliarybar [class*='onboarding'] .codicon-close").first();
  if (await until("the introduction", () => intro.count(), 3000).catch(() => 0)) { await intro.click(); t = Date.now(); step("introduction", "closed"); }
  await until("listening", () => since(0, "listens") ?? since(0, "pressed"));
  step("connectedMs", Date.now() - t);
  await sleep(1500); await shot("2-listening");

  // 1. An instruction by name.
  let from = happened.length, sound = size();
  const talking = speak("tell");
  step("wordsAppear", await until("words on the screen", async () => /upload job/i.test(await page.locator(".voice-transcript-overlay").allInnerTexts().then(a => a.join(" "))) && (await page.locator(".voice-transcript-overlay").allInnerTexts()).join(" ").trim(), 15_000, 50)); await shot("3-words");
  await talking;
  await says(from, /^says: To “Upload job”/); await quiet();
  await shot("4-asked");
  step("readBack", happened.slice(from).filter(h => h.startsWith("says")));
  step("heardFromLoudspeaker", await hear(sound));
  step("beforeYes", got());
  if (!process.env.QUICK) {
  // 2. "Yes, but …" is no yes.
  from = happened.length;
  await speak("but"); await says(from, /^says: Not sent/); await quiet();
  step("yesBut", { said: happened.slice(from).filter(h => h.startsWith("says")), got: got() });
  // Whatever that began is refused.
  if (since(from, "asked")) { from = happened.length; await speak("no"); await says(from, /^says: Not sent/); await quiet(); }
  // 3. Again, and yes.
  from = happened.length; t = Date.now();
  await speak("tell"); await says(from, "asked"); await quiet();
  }
  from = happened.length;
  await speak("yes"); await says(from, "sent"); await says(from, /^says: Sent to/);
  step("arrived", await until("the prompt", () => got().length && got()));
  await quiet(); await shot("5-sent");
  // 4. A question to PKM, a name that is not there.
  from = happened.length; await speak("standing"); await says(from, /^says: .*working/); await quiet(); step("standing", happened.slice(from).filter(h => h.startsWith("says")));
  from = happened.length; await speak("unknown"); await says(from, /^says: I found no/); await quiet(); step("unknown", happened.slice(from).filter(h => h.startsWith("says")));
  // 5. Chinese.
  from = happened.length; sound = size(); await speak("zh"); await says(from, /^says: 给“网站部署”/); await quiet(); step("zh", { says: happened.slice(from).filter(h => h.startsWith("says")), heard: await hear(sound) });
  from = happened.length; await speak("hao"); await says(from, "sent"); await sleep(1500);
  step("all", got()); await shot("6-end");
  step("counts", counts());
  // What VS Code wrote into its own file of spoken words.
  const own = `${work}/u/User/globalStorage/voiceTranscripts`; step("vsCodesFile", fs.existsSync(own) ? fs.readdirSync(own).flatMap(f => fs.readFileSync(`${own}/${f}`, "utf8").trim().split("\n").map(l => { const x = JSON.parse(l); return `${x.kind}: ${x.text}`; })) : []);
};
