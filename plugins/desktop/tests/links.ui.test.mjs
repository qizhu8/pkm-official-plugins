// Links to an attempt and to a place in the User manuals: copied by right click, opened here, and read from another computer of his, only to read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { known } from "../dist/index.js";
import { shown } from "./support/page.mjs";

const AT = 1798654800000, FN = { id: "p0/draw/line", kind: "fn", name: "Draw a line", cautions: [], warns: 0, does: [], autos: 0, children: [], steps: ["x"], stages: [] };
const TREE = { ...known.knownTree("p0", "Paint", null, null), children: [{ id: "p0/#draw", kind: "area", name: "Draw", cautions: [], warns: 0, does: [], autos: 0, children: [FN] }], done: { proven: 1, of: 1 }, tried: 1, learned: 1, at: AT, app: "p0.exe", names: [], program: { id: "i0", exe: "p0.exe", name: "Paint" }, mine: true, told: false };
const before = `jobs = []; window.trees = ${JSON.stringify([TREE])}; window.dock = { order: ["p0"], gone: [] }; window.found = [];
  window.tries = [{ id: "learn:s", kind: "own", app: "p0", program: "Paint", what: "Paint", state: "failed", at: ${AT}, proven: 0, of: 3 }]; window.learn = { possible: true, modes: ["own"], session: null, manuals: [] };
  window.runsOf = { "learn:s": { live: false, session: { id: "s", app: "p0", title: "Paint", state: "failed", startedAt: 1, endedAt: 2, spent: 0, limit: 100, items: [] }, tree: null } };
  window.fails = true; window.answers = { "link.of": a => ({ url: "pkm://desktop/h1/" + a.id.replace(":", "/") }), "result.copy": a => ({ text: "the result of " + a.id }),
    "link.read": () => { if (fails) throw new Error("A6000 does not answer"); return { text: "PKM Desktop Control 0.7: learn Paint\\n- [proven] Draw › <b>line</b>\\n" + "x".repeat(900) }; } };
  window.follow = params => v.contentWindow.postMessage({ type: "pkm.navigate", url: "pkm://desktop/x", params }, "*");`;

for (const [lang, width, dark] of [["en", 1000, false], ["zh-hans", 320, true]]) test(`copy a link, open one from here, and read one of another computer (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before, dark, tall: 700 }), { view, page } = e, en = lang === "en";
  await e.tab("apps");
  if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click();
  await view.locator('#known-pages [data-value="attempts"]').click();
  for (const [name, text] of [[en ? "Copy link" : "复制链接", "pkm://desktop/h1/learn/s"], [en ? "Copy result" : "复制结果", "the result of learn:s"]]) {
    await view.locator('#known-list [data-key="learn:s"]').click({ button: "right" });
    await view.locator(".pkm-context").getByText(name, { exact: true }).click();
    await page.waitForFunction(text => window.copied.includes(text), text);
  }
  // A link of this computer: that run, or that function, is open.
  await page.evaluate(() => follow({ open: "p0/draw/line" }));
  await view.locator("#app .dc-path").waitFor();
  assert.match(await view.locator("#app").innerText(), /Draw a line/);
  await page.evaluate(() => follow({ open: "learn:s" }));
  await view.locator("#app .dc-state").waitFor();

  await page.evaluate(() => follow({ open: "room:r4" }));
  await view.locator('#parts [data-value="room"][aria-selected="true"]').waitFor();

  // One of another computer: it says when that one does not answer; then its text, as text.
  await page.evaluate(() => follow({ far: "pkm://desktop/h2/learn/s", name: "A6000" }));
  const box = view.locator(".dc-far");
  await box.locator("[role=alert]").waitFor();
  assert.match(await box.innerText(), /A6000 does not answer/);
  await e.picture("link-fails");
  await page.evaluate(() => { fails = false; });
  await box.getByText(en ? "Try again" : "重试").click();
  await box.locator("pre").waitFor();
  assert.deepEqual([await box.locator("pre b").count(), (await box.locator("h3").innerText()).includes("A6000")], [0, true]);
  await e.picture("link-far");
  assert.ok(await box.evaluate(b => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth), "it fits");
  await box.getByText(en ? "Copy result" : "复制结果").click();
  await page.waitForFunction(() => /^PKM Desktop Control 0\.7/.test(window.copied.at(-1)));
  await page.keyboard.press("Escape");
  await box.waitFor({ state: "detached" });
  assert.deepEqual(e.errors, []);
});
