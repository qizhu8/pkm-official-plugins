// "Learn a program" as he meets it (Desktop Control › User manuals): choose, watch the list fill, stop, copy, read the manual.
import assert from "node:assert/strict";
import { test } from "node:test";
import { set, shown } from "./support/page.mjs";

const FN = (id, name, zh, area, state, more = {}) => ({ id, name, labels: [zh], area, state, sentence: name, steps: [], check: "", cautions: [], text: `---\nname: "${name}"\n---\n\n# ${name}\n\n## Desktop\n\n1. Press **Pencil** (button)\n2. Drag on the paper\n\nCheck: a straight line between both ends\n`, ...more });
const learn = { possible: true, modes: ["own"], session: null, manuals: [] }, item = (name, zh, state, more = {}) => ({ id: name, name, zh, area: "Draw", expect: name, state, tries: 1, ...more });
const run = { id: "s", app: "mspaint.exe", title: "Paint", mode: "own", state: "tries", startedAt: 1, taskId: "t", limit: 100, spent: 0.53, calls: 1, things: 60, items: [item("Draw a free line", "画自由线条", "proven", { saw: "9 of 9 places on the way have ink, 0 of 6 beside it" }), item("Draw in red", "用红色画", "trying"), item("Fill a closed shape", "填充封闭图形", "expected"), item("Pick a colour", "取色", "partly", { why: "it comes out all the same without this: Press Color picker" }), item("Crop", "裁剪", "absent", { why: "no control for it" }), item("Save", "保存", "not-tried", { why: "Ctrl+S may save, open, close or send something" })] };

for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 300]]) test(`learn a program (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before: `window.learn = ${JSON.stringify(learn)};` }), { view, page } = e, en = lang === "en";
  await e.tab("apps");
  const app = view.locator("#learn-app");
  await app.waitFor();
  await e.picture("learn-1-empty");
  await e.fits();
  await app.fill("Paint");
  await view.locator("#learn-limit").selectOption("300");
  await view.locator("#learn-own").click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"app":"Paint","limit":300,"mode":"own"/);
  await page.evaluate(r => { learn.session = r; event("desktop.learn.changed"); }, run);
  await view.locator("#learn-list li").nth(5).waitFor();
  assert.match(await view.locator("#learn-now").innerText(), en ? /Trying Paint\. Move the mouse to take over\. 4 of 6 functions tried, 1 proven\. 0\.53 of 100 credits\./ : /正在试 Paint。.*6 个功能里试了 4 个，验证了 1 个。 用了 0\.53 \/ 100 credits。/);
  assert.match(await view.locator("#learn-list").innerText(), en ? /Draw a free line\s+proven · 9 of 9/ : /画自由线条\s+已验证/);
  assert.ok(await app.isHidden(), "one at a time");
  await e.picture("learn-2-runs");
  await e.fits();
  await view.locator("#learn-stop").click();
  assert.equal((await e.calls("learn\\.stop", 1)).length, 1);
  await page.evaluate(m => { Object.assign(learn.session, { state: "done" }); learn.manuals = [m]; event("desktop.learn.changed"); }, { app: "mspaint", name: "Paint", version: "11.2", about: "A program to draw.", places: [{ name: "Tools", menu: false, names: ["Pencil", "Eraser", "Fill"] }, { name: "File", menu: true, names: ["New", "Open"] }], at: 1, cautions: [], functions: [FN("draw/line", "Draw a free line", "画自由线条", "Draw", "proven"), FN("draw/crop", "Crop", "裁剪", "Draw", "absent")] });
  await view.locator("#learn-copy").click();
  await page.waitForFunction(() => copied.includes("all of it"));
  const book = view.locator("#learn-manuals details").first();
  await book.locator("summary").first().click();
  await book.locator(".dc-manual summary").first().click();
  assert.match(await book.innerText(), /1\. Press Pencil \(button\)/);
  assert.ok(!/---|\*\*|##/.test(await book.innerText()), "only what he reads");
  await set(e, () => event("desktop.learn.changed"));
  await page.waitForTimeout(500);
  assert.ok(await book.locator(".dc-manual pre").first().isVisible(), "what is open stays open");
  await e.picture("learn-3-manual");
  await e.fits();
  assert.deepEqual(e.errors, []);
});
