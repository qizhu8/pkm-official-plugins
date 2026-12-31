// After a run: what the Agent could not do is asked for once, he ticks what he can show; both ways to learn stay there; during a run "Let me show you".
import assert from "node:assert/strict";
import { test } from "node:test";
import { shown } from "./support/page.mjs";

const LEFT = ["Rectangle", "Fill", "Zoom", "<i>Rotate</i>", "Text", "Crop"].map((name, i) => ({ id: `d/${i}`, name, area: "Draw", expect: `Does ${name}.`, why: i ? { is: "nothing" } : { is: "covered", name: "Shapes" } }));
for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 320]]) test(`he is asked what he can show (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, dark: lang !== "en", before: `
    window.learned = { possible: true, modes: ["own"], session: { id: "s", state: "done", items: [] }, manuals: [] }; window.saved = []; window.now = { learning: false, left: { app: "mspaint.exe", title: "Paint", practise: 0, items: ${JSON.stringify(LEFT)} } }; window.rec = null;
    window.record = (m, a) => { saved.push([m, a]); return m === "state" ? { possible: true, recording: rec, asked: [], ...now } : m === "list" ? { recordings: [] } : m === "get" ? { id: "r", steps: [], notes: [], parts: [], says: {}, params: [], questions: [], warns: [] } : {}; };` }), { view, page } = e, en = lang === "en", here = view.locator("#with-me-here");
  const b = n => view.getByRole("button", { name: n, exact: true }), saved = m => page.evaluate(m => saved.filter(x => x[0] === m).map(x => x[1]), m), set = async x => { await page.evaluate(x => { Object.assign(now, x); event("desktop.show.changed"); }, x); };
  await e.tab("apps");
  await here.locator("input[type=checkbox]").nth(5).waitFor();
  // Who does it stands in the button; both are there, before and after a run.
  await b(en ? "Agent explores" : "Agent 探索").waitFor(); await b(en ? "I'll show it" : "我来示范").waitFor();
  assert.doesNotMatch(await view.locator("body").innerText(), /on its own|With me|自己探索/);
  assert.equal(await here.locator("input:checked").count(), 0, "nothing is ticked beforehand");
  assert.equal(await b(en ? "Show them" : "开始演示").isDisabled(), true); assert.equal(await here.locator("i").count(), 0);
  await here.getByText("Rectangle").hover(); await view.locator("#dc-tip").getByText("Does Rectangle.").waitFor();
  await e.picture("left-asked"); await e.fits();
  for (const n of [0, 1, 2, 3, 4]) await here.locator("input").nth(n).check();
  assert.equal(await here.locator("input").nth(5).isDisabled(), true, "not more than five at a time");
  await here.locator("input").nth(4).uncheck();
  await b(en ? "Show them" : "开始演示").click();
  await page.waitForFunction(() => saved.some(x => x[0] === "left.show"));
  assert.deepEqual((await saved("left.show"))[0].ids, ["d/0", "d/1", "d/2", "d/3"]);
  await set({ left: undefined, lesson: { app: "mspaint.exe", title: "Paint", phase: "practises", items: [{ id: "a", name: "Rectangle", state: "learned" }, { id: "b", name: "Fill", state: "practises" }, { id: "c", name: "Zoom", state: "unclear", why: '{"is":"missing","name":"Zoom"}' }, { id: "d", name: "Text", state: "nobody" }, { id: "e", name: "Crop", state: "skipped" }, { id: "f", name: "Undo", state: "shown" }] } });
  await here.locator(".dc-lesson li").nth(5).waitFor();
  assert.match(await here.innerText(), en ? /“Zoom” is not there now/ : /现在找不到“Zoom”/, "what it did not understand is said");
  await e.picture("left-lesson"); await e.fits();
  await set({ lesson: undefined, left: { app: "mspaint.exe", practise: 2, items: [LEFT[1]] } });
  await b(en ? "Practise the 2 you showed" : "练习你演示过的 2 个").waitFor();
  await b(en ? "Not now" : "先不用").click();
  await page.waitForFunction(() => saved.some(x => x[0] === "left.later"));
  // Not tried yet: its own work, no question to him.
  await set({ left: { app: "calc.exe", title: "Calculator", practise: 0, untried: 10, items: [LEFT[0]] } });
  await here.getByText(en ? "10 more to try" : "还有 10 个没试").waitFor();
  assert.equal(await here.locator("input").count(), 0);
  await b(en ? "Go on" : "接着学").click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"app":"Calculator"/);
  // While the Agent explores.
  await page.evaluate(() => { learned.session.state = "tries"; event("desktop.learn.changed"); });
  await set({ learning: true, left: undefined });
  await b(en ? "Let me show you" : "我来示范这个").click();
  await page.waitForFunction(() => saved.some(x => x[0] === "left.now"));
  assert.deepEqual(e.errors, []);
});
