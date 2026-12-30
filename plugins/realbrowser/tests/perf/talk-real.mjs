// The real Voice with its real models beside a recording, spoken sentences as the microphone: PARTS=<folder with Voice's parts: runtime, vad, asr> TALK=<WAV, with
// TALK.json: [{ from, to, text }]> node --test tests/perf/talk-real.mjs. Says what was understood, at which step it lands, and how far its time is off.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { firstParty, pluginDir } from "../support/kernel.mjs";
import { options, setup, until } from "../support/recording.mjs";

test("spoken in two languages beside the steps", { ...options, skip: !process.env.PARTS && "PARTS and TALK are needed", timeout: 180_000 }, async t => {
  const wav = path.resolve(process.env.TALK), said = JSON.parse(fs.readFileSync(`${wav}.json`, "utf8")), p = await setup(t, { ui: !!process.env.PKM_SCREENSHOTS, args: `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${wav}%noloop` }), { rb, k, me, site, w } = p;
  const parts = path.join(k.root, ".pkm/kernel/data/pkm.voice/voice"), shots = process.env.PKM_SCREENSHOTS;
  fs.mkdirSync(parts, { recursive: true });
  for (const n of fs.readdirSync(process.env.PARTS).filter(n => /^(runtime|vad|asr)-/.test(n))) fs.cpSync(path.join(process.env.PARTS, n), path.join(parts, n), { recursive: true });
  await (await firstParty(k, p.scratch))(path.join(pluginDir, "../voice"));
  const status = await k.call("capabilities.call", { capability: "pkm.speech", method: "status", params: {} });
  assert.ok(status.transcribe, JSON.stringify(status));
  await p.open(site.home);
  await rb("record.start", { window: w.windowId, title: "Look at a log", lang: "en" });
  await until(async () => /Mic off/.test((await p.bar())?.text), "the bar");
  await (await p.bar()).press("Mic off");
  await until(async () => (await rb("record.state")).recording.mic === "on", "it listens", 30_000);
  const at = Date.now(), when = async ms => { const left = at + ms - Date.now(); if (left > 0) await new Promise(r => setTimeout(r, left)); }, job = site.jobs[57].name;
  // He says what he will do, and does it at the end of the sentence.
  await when(said[0].to - 700); await me.click("Jobs");
  await when(said[1].from + 600); await me.enter("filter", job);
  await when(said[2].from + 1500); await me.click(`job ${job}`);
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await until(async () => /“.+”/.test((await p.bar()).text), "his words"); fs.writeFileSync(path.join(shots, "talk-real.png"), Buffer.from((await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(me.tab))).data, "base64")); }
  await when(said[2].to + 1200); await me.click("Outputs + logs");
  await when(said[3].from + 1000); await me.click("user_logs");
  await when(said[4].from - 700); await me.click("std_log.txt");
  await when(said[4].to - 900); await me.click("wrap");
  await when(said[4].to + 300);
  const { id } = await rb("record.stop");
  await until(async () => !(await rb("record.state")).writing, "all is understood", 20_000);
  const rec = await rb("record.get", { id }), name = n => rec.steps.find(s => s.id === n.step)?.target?.name ?? null;
  for (const n of rec.notes) console.log(JSON.stringify({ text: n.text, ...(n.fixed ? { putRight: n.fixed.map(f => `${f.was} → ${f.now}`) } : {}), step: name(n), from: Math.round(n.from - at), to: Math.round(n.to - at) }));
  console.log("said", JSON.stringify(said.map(s => [s.text, Math.round(s.from), Math.round(s.to)])));
  if (shots) { const { view, page } = await p.mine(process.env.LANG_UI ?? "en-US"); await view.locator('#parts [data-value="steps"]').click(); await view.locator("#recorded li").first().click(); await view.locator("#stepsList li").nth(4).waitFor(); await view.locator("#stepsList").scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, "talk-steps.png") }); }
  assert.deepEqual(rec.notes.map(name).map(x => x?.replace(/\{\{.*\}\}/, "the job")), ["Jobs", "Search jobs by name", "the job", "user_logs", "Wrap lines"]);
  for (const [i, n] of rec.notes.entries()) assert.ok(Math.abs(n.from - at - said[i].from) < 1200, `sentence ${i + 1} began ${Math.round(n.from - at)}, said at ${Math.round(said[i].from)}`);
});
