// "My steps" in My browser: recording, the steps in words, repeating them. PKM_SCREENSHOTS=<dir> saves pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { corePluginDir, firstParty } from "./support/kernel.mjs";
import { options, setup, showLog, until } from "./support/recording.mjs";

test("My steps in My browser: he starts it there, sees his steps in words, and repeats them with another value", options, async t => {
  const p = await setup(t, { ui: true });
  if (!p) return;
  const { rb, me, site, w } = p, shots = process.env.PKM_SCREENSHOTS, { page, view, errors, web } = await p.mine("en-US"), shot = async (name, at = page) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await at.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  await p.open(site.home);
  await view.locator('#parts [data-value="steps"]').click();
  await shot("steps-empty");
  await view.locator("#recordStart").click();
  await view.locator("#recordTitle").fill("Look at a log");
  await shot("steps-ask");
  await view.locator("#dialogOk").click();
  await until(async () => (await rb("record.state")).recording, "recording");
  const [a, b] = [site.jobs[57].name, site.jobs[211].name];
  await showLog(p, a);
  await view.locator("#recordBar", { hasText: "Recording" }).waitFor();
  assert.equal((await view.locator("#recordMic").innerText()).trim(), "Microphone off");
  if (shots) fs.writeFileSync(path.join(shots, "recording.png"), Buffer.from((await p.eyes.send("Page.captureScreenshot", { format: "png" }, await p.eyes.session(me.tab))).data, "base64"));
  // PKM's own window in this browser: what he presses there answers PKM and is no step.
  const steps = (await rb("record.state")).recording.steps, first = me.tab;
  await rb("view.tab", { window: w.windowId, action: "new", url: web.url });
  me.tab = await until(async () => (await p.eyes.targets()).find(x => x.type === "page" && x.url.startsWith(web.url))?.targetId, "PKM's page");
  await new Promise(r => setTimeout(r, 800)); await me.press({ x: 300, y: 200 }); await new Promise(r => setTimeout(r, 400));
  // (A busy computer learns a moment later that it is PKM: then it is taken out again.)
  await until(async () => !(await rb("record.get", { id: (await rb("record.state")).recording.id })).steps.slice(steps).some(s => s.do.tool === "act"), "no step of it");
  await p.eyes.send("Target.closeTarget", { targetId: me.tab }); me.tab = first;
  // What he says beside it, from Voice: he can move and correct it afterwards.
  await p.fixture("voice");
  const { recording } = await rb("record.state"), at = (await rb("record.get", { id: recording.id })).steps, say = (from, text) => p.k.call("capabilities.call", { capability: "pkm.voice", method: "record", params: { method: "note", params: { from, to: from + 800, text } } });
  await say(at[2].from, "Open the job you look for."); await say(at.at(-1).to + 40_000, "That is all.");
  await view.locator("#recordStop").click();
  await view.locator("#stepsList li").nth(4).waitFor();
  const lines = await view.locator("#stepsList li .pkm-title").allInnerTexts();
  assert.deepEqual(lines.slice(0, 4), ["Click “Jobs”", `Enter “${a}” in “Search jobs by name”`, `Click “${a}”`, "Click “Outputs + logs”"], lines.join("\n"));
  const said = view.locator("#stepsList li").nth(2).locator(".rb-note", { hasText: "Open the job" });
  await said.locator("button[title='Move to the step after']").click();
  await view.locator("#stepsList li").nth(3).locator(".rb-note", { hasText: "Open the job" }).locator("button[title='Move to the step before']").click();
  await said.locator("button[title='Correct what you said']").click(); await view.locator("#dialogBody input").fill("Open the job you want."); await view.locator("#dialogOk").click();
  await view.locator("#stepsList li").nth(2).locator(".rb-note", { hasText: "“Open the job you want.”" }).waitFor();
  await view.locator("#stepsList .rb-free", { hasText: "That is all." }).waitFor();
  await view.locator("#stepsList li").nth(2).locator("button[title='Show the picture']").click();
  await view.locator("#stepsList figure img").waitFor();
  // Only what he pressed and what stands around it, not the page.
  const [wide, high] = await view.locator("#stepsList figure img").evaluate(async i => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
  assert.ok(wide <= 480 && high <= 330, `${wide} x ${high}`);
  await view.locator('[id="value-Search jobs by name"]').fill(b); await view.locator('[id="value-Search jobs by name"]').blur();
  // His own word for it, what stays the same, and why he does a step.
  const value = name => view.locator(".rb-value", { hasText: name });
  await value("Search jobs by name").locator("button[title='Call it something else']").click(); await view.locator("#dialogBody input").fill("Job"); await view.locator("#dialogOk").click();
  assert.equal(await view.locator('[id="value-Job"]').inputValue(), b, "what he had typed for the next time stays");
  for (const x of await view.locator(".rb-value").allInnerTexts()) if (!x.startsWith("Job")) { await value(x.split("\n")[0]).locator("input[type=checkbox]").uncheck(); await view.locator("#stepsList li").nth(4).waitFor(); }
  await view.locator("#stepsList li").nth(3).locator("button[title='Write something about this step']").click(); await view.locator("#dialogBody textarea").fill("The logs are behind this tab."); await view.locator("#dialogOk").click();
  await view.locator("#stepsList li").nth(3).locator(".rb-note", { hasText: "The logs are behind this tab." }).waitFor();
  await view.locator("#recipeText", { hasText: "Not tried with other values yet." }).waitFor();
  await shot("steps");
  site.did.length = 0; site.seed = 2;
  await view.locator("#stepsRun").click();
  await view.locator("#stepsSaidText", { hasText: "Done." }).waitFor({ timeout: 60_000 });
  await shot("steps-done");
  assert.equal(site.did.at(-1).job, b);
  // It proved itself with another value: kept with one click, only for him.
  await view.locator("#recipeText", { hasText: "It worked with another value for: Job." }).waitFor();
  await view.locator("#recipeBox").scrollIntoViewIfNeeded(); await shot("steps-proved");
  const install = await firstParty(p.k, p.scratch); for (const n of ["settings", "knowledge", "links", "data", "workflows"]) await install(corePluginDir(n));
  await view.locator("#recipeKeep").click();
  await view.locator("#recipeOpen").waitFor();
  const kept = await p.k.call("capabilities.call", { capability: "pkm.workflows", method: "automations.read", params: { name: "look_at_a_log" } }), says = kept.automation.steps[0].with.steps;
  assert.deepEqual([kept.shared, kept.draft, Object.keys(kept.automation.card.inputs.properties), says[0].say, says[1].say, says[3].note], [false, null, ["job"], "Click “Jobs”", `Enter “${a}” in “Search jobs by name”`, "The logs are behind this tab."]);
  // Not there: it says where it stopped, and why, in words.
  await view.locator('[id="value-Job"]').fill("nothing-like-it"); await view.locator('[id="value-Job"]').blur();
  await view.locator("#stepsRun").click();
  await view.locator("#stepsSaidText", { hasText: "Stopped at step 3. “nothing-like-it” is not in the page." }).waitFor({ timeout: 90_000 });
  await shot("steps-stopped");
  await until(async () => (await rb("state")).windows[0].label.state === "none", "nobody controls it any more");
  assert.deepEqual(errors, []);
  const zh = await p.mine("zh-CN");
  await zh.view.locator('#parts [data-value="steps"]').click(); await zh.view.locator("#recorded li").first().click(); await zh.view.locator("#stepsList li").nth(4).waitFor();
  await shot("steps-zh", zh.page);
});
