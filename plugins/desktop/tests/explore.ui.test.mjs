// "Learn a program" as he meets it (Desktop Control › User manuals): choose, watch the tree fill, stop, read what came of it, and find it again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attempts, known } from "../dist/index.js";
import { set, shown } from "./support/page.mjs";

const AT = 1798654800000, item = (area, name, zh, state, more = {}) => ({ id: `${area.toLowerCase()}/${name.toLowerCase().replace(/ /g, "-")}`, name, zh, area, expect: name, state, tries: 1, ...more });
const FN = (area, name, zh, state, more = {}) => ({ id: `${area.toLowerCase()}/${name.toLowerCase().replace(/ /g, "-")}`, name, labels: [zh], area, state, sentence: "", steps: ["Press **Pencil** (button)", "Drag on the paper"], check: "a line between both ends", cautions: [], unknown: [], sources: [], by: "pkm", at: AT, ...more });
const PAINT = { app: "mspaint", name: "Paint", match: [], at: AT, about: "", cautions: [], data: { purpose: { what: { en: "Draws pictures", zh: "画图" }, goals: [{ en: "draw", zh: "画线", with: [] }, { en: "fill", zh: "填色", with: [] }, { en: "turn", zh: "旋转", with: [] }] }, elements: [{ role: "button", name: "Pencil", k: "k1", group: "Tools" }, { role: "button", name: "Bucket", k: "k2", group: "Tools" }, { role: "button", name: "Mirror", k: "k3", group: "Turn" }] },
  functions: [FN("Tools", "Draw a line", "画线", "partly", { machine: { elements: [{ name: "Pencil" }], back: "Ctrl+Z, 1 time" }, cautions: [{ kind: "final", text: "gone <b>for good</b>" }] })] };
const RUN = { id: "s", app: "mspaint.exe", title: "Paint", mode: "own", state: "tries", startedAt: AT, taskId: "t", limit: 100, spent: 0.53, calls: 1, things: 60, log: [], items: [item("Tools", "Draw a line", "画线", "partly", { why: "it comes out all the same with “Fill”: this is not what makes it" }), item("Colors", "Draw in red", "用红色画", "trying"), item("Shapes", "Draw a box", "画方框", "expected")] };
let LANG = "en";
const tree = (m, run) => ({ ...known.knownTree("mspaint", "Paint", m, null, run, LANG), tried: 1, learned: 1, at: AT, app: "mspaint", names: [], mine: !!m, told: false });
const list = run => attempts({ sessions: [{ ...run, spent: run.spent * 1e9 }], recordings: [], tasks: [{ id: "t9", goal: "Write the report", state: "done", createdAt: AT - 2e8, endedAt: AT - 2e8 + 5000, steps: [], usage: {} }], name: () => undefined });
const one = (run, m) => ({ "learn:s": { live: !run.endedAt, session: { ...run, ...(run.why ? { say: known.sayOf(run.why) } : {}) }, tree: tree(m, run) } });

for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 320]]) test(`learn a program (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  LANG = lang;
  const e = await shown(t, { lang, width, before: `window.learn = { possible: true, modes: ["own"], session: null, manuals: [] };` }), { view, page } = e, en = lang === "en", app = view.locator("#app");
  await e.tab("apps");
  await view.locator("#learn-app").waitFor();
  await e.picture("learn-1-empty"); await e.fits();
  await page.evaluate(() => { window.programs = m => m === "programs.find" ? { programs: [{ id: "p!App", name: "Paint", exe: "mspaint.exe" }], more: 0 } : { data: null }; });
  await view.locator("#learn-app").fill("Paint"); await view.locator("#which-0.on").waitFor(); await view.locator("#learn-app").press("Enter");
  await view.locator("#learn-limit").fill("250");
  assert.deepEqual([await view.locator("#learn-depth").inputValue(), await view.locator("#learn-depth option").allTextContents()], ["3", en ? ["3 levels", "5 levels", "All levels"] : ["3 层", "5 层", "全部"]]);
  await view.locator("#learn-depth").selectOption("5");
  await page.evaluate(([a, b, c]) => { window.trees = [a]; window.tries = b; window.runsOf = c; }, [tree(PAINT), list(RUN), one(RUN, PAINT)]);
  await view.locator("#learn-own").click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"program":\{"id":"p!App"\},"limit":250,"mode":"own","depth":5/);
  await page.evaluate(r => { learn.session = r; event("desktop.learn.changed"); }, RUN);
  await app.locator(".dc-node.now").waitFor();
  await view.locator("#learn-app").waitFor({ state: "hidden" });
  assert.match(await app.locator(".dc-state").innerText(), en ? /^Trying Paint\. .*1 of 3$/ : /^正在试 Paint。.*1\/3$/);
  // What it costs is for a closer look: by the mouse, and by keyboard on a line of the tree; Esc closes it.
  await app.locator(".dc-state").hover();
  assert.match(await view.locator("[role=tooltip]").innerText(), en ? /1 of 3 tried · 0 proven\n0\.53 of 100 credits/ : /3 个功能试了 1 个 · 验证了 0 个\n0\.53 \/ 100 credits/);
  await page.evaluate(() => event("desktop.learn.changed"));
  await page.waitForTimeout(1000);
  assert.ok(await view.locator("[role=tooltip]").isVisible(), "the page was drawn anew under it");
  await page.keyboard.press("Escape");
  await view.locator("[role=tooltip]").waitFor({ state: "detached" });
  assert.equal(await app.locator(".dc-node.now .dc-n").innerText(), en ? "Draw in red" : "用红色画");
  await e.picture("learn-2-runs"); await e.fits();
  // What it is for, in one line: his own words go in its place.
  const purpose = app.locator(".dc-purpose");
  assert.equal(await purpose.innerText(), en ? "Draws pictures · draw, fill, turn" : "画图 · 画线、填色、旋转");
  await purpose.click();
  await view.locator(".pkm-dialog input").fill("Draws plans · box, line"); await e.picture("learn-2-purpose"); await page.keyboard.press("Enter");
  assert.match((await e.calls("learn\\.purpose", 1))[0], /"line":"Draws plans · box, line"/);
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list({ ...RUN, changed: true }), one({ ...RUN, changed: true }, PAINT)]);
  await app.getByRole("button", { name: en ? "Copy my text" : "复制我的原文" }).click();
  assert.match((await e.calls("learn\\.his", 1))[0], /"id":"s"/);
  await e.picture("learn-2-copy"); await e.fits();
  // Something only he can clear: the question stands here, too, as in the bar.
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, (r => [list(r), one(r, PAINT)])({ ...RUN, asks: { id: "q", text: "Notepad shows your text. I need an empty one.", buttons: [{ id: "opened", label: "I opened one", main: true }, { id: "use", label: "Use this one" }, { id: "stop", label: "Stop" }] } }));
  await app.getByRole("button", { name: "Use this one" }).waitFor();
  await e.picture("learn-2-asks"); await e.fits();
  await app.getByRole("button", { name: "Use this one" }).click();
  assert.match((await e.calls("trail\\.answer", 1))[0], /"taskId":"t","ask":"q","button":"use"/);
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list(RUN), one(RUN, PAINT)]);
  await app.getByRole("button", { name: "Use this one" }).waitFor({ state: "detached" });
  const more = async name => { await app.getByRole("button", { name: en ? "More" : "更多", exact: true }).click(); await view.locator(".pkm-context").getByText(name, { exact: true }).click(); };
  await more(en ? "Change the limit" : "修改上限");
  await view.locator(".pkm-dialog input").fill("40");
  await page.keyboard.press("Enter");
  assert.match((await e.calls("learn\\.limit", 1))[0], /"limit":40/);
  await app.getByRole("button", { name: en ? "Stop" : "停止", exact: true }).click();
  assert.equal((await e.calls("learn\\.stop", 1)).length, 1);

  // It is through: what is new, what it can do now, how much of the program is left, and one thing to try on the spot.
  const cover = { used: 24, of: 45, tried: 24, left: [], levels: [] }, done = { ...RUN, state: "done", endedAt: AT + 40_000, before: 9, fresh: 1, cover, example: { en: "12 × 34 =", zh: "算 12 × 34" } }, names = ["Plus", "Minus", "Multiply", "Divide", "Percent", "Square root", "Clear", "Backspace", "Memory", "Reciprocal"];
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list({ ...RUN, cover }), one({ ...RUN, cover }, PAINT)]);
  await app.getByText(en ? "24 of 45 buttons used" : "45 个按钮用过 24 个").waitFor();
  // The level it is at, before the figure.
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, (r => [list(r), one(r, PAINT)])({ ...RUN, cover, depth: { of: 3, at: 2 } }));
  await app.getByText(en ? "Level 2 of 3 · 24 of 45 buttons used" : "第 2 / 3 层 · 45 个按钮用过 24 个").waitFor();
  await e.picture("depth-1-runs"); await e.fits();
  const over1 = one(done, PAINT); over1["learn:s"].can = names.map(n => ({ name: n, zh: `${n}（中）` }));
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list(done), over1]);
  await app.locator(".dc-can").waitFor();
  assert.equal(await app.locator(".dc-state").innerText(), en ? "+1 · now 10 · 21 buttons not tried yet" : "+1 · 现在会 10 个 · 还有 21 个按钮没试");
  assert.match(await app.locator(".dc-can").innerText(), en ? /^Can: Plus, Minus, .*Backspace and 2 more$/ : /^会： Plus（中）、.*等 10 个$/);
  await e.picture("learn-2-done"); await e.fits();
  // Through with three levels: one line whether there is more below, and one button to go there.
  await page.evaluate(([b, c, n]) => { c["learn:s"].can = n; window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list(done), one({ ...done, depth: { of: 3, at: 3, deeper: 7, next: 5, closed: ["Fonts"], next1: { controls: 40, ms: 240_000, nano: 1.2e9 } } }, PAINT), over1["learn:s"].can]);
  await app.getByText(en ? "3 levels are learned. 7 more things open below." : "3 层学完了，下面还有 7 处可以打开。").hover();
  assert.match(await view.locator("[role=tooltip]").innerText(), /10.*Fonts/);
  await app.getByRole("button", { name: en ? "Go deeper" : "继续往下学" }).hover(); await view.locator("#dc-tip").getByText(en ? "about 4 min and 1.2 credits or more" : "大约 4 分钟、1.2 credits 起").waitFor();
  await e.picture("depth-2-deeper"); await e.fits();
  await page.evaluate(() => { window.started = { attempt: "learn:s" }; });
  await app.getByRole("button", { name: en ? "Go deeper" : "继续往下学" }).click();
  assert.match((await e.calls("learn\\.start", 2))[1], /"depth":5/);
  await page.evaluate(([b, c, n]) => { c["learn:s"].can = n; window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [list(done), one({ ...done, depth: { of: 0, at: 6, deeper: 0, kept: 258 } }, PAINT), over1["learn:s"].can]);
  await app.getByText(en ? "Nothing opens deeper than this." : "下面没有更深的了。").waitFor();
  assert.equal(await app.getByRole("button", { name: en ? "Go deeper" : "继续往下学" }).count(), 0);
  // A branch, from its line in the tree.
  const area = app.locator(".dc-node.area", { hasText: en ? "Tools" : "Tools" }).first();
  await area.hover();
  const kept = view.locator(".dc-below > span").first();
  assert.match(await kept.textContent(), en ? /258 only listed/ : /258 个只记下了名字/);
  assert.match(await kept.getAttribute("data-tip") ?? await kept.getAttribute("title") ?? await kept.getAttribute("aria-label") ?? "", en ? /did not press/ : /没有按/);
  await e.picture("depth-3-branch");
  await area.getByRole("button", { name: en ? "More: Tools" : "更多: Tools", exact: true }).click();
  await e.picture("depth-4-menu");
  await view.getByRole("menuitem", { name: en ? "Learn all of this" : "把这里全部学完" }).click();
  assert.match((await e.calls("learn\\.start", 3))[2], /"under":\{"area":"tools","name":"Tools"\}/);
  await app.getByRole("button", { name: en ? "Try it: 12 × 34 =" : "试一下：算 12 × 34" }).click();
  assert.match((await e.calls("user\\.start", 1))[0], en ? /"goal":"12 × 34 =","app":"mspaint.exe","credits":20/ : /"goal":"算 12 × 34","app":"mspaint.exe"/);
  await e.tab("apps");
  await page.evaluate(() => event("desktop.learn.changed"));
  if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click();
  await view.locator('#known-pages [data-value="attempts"]').click();
  await view.locator('#known-list [data-key="learn:s"]').click();

  const over = { ...RUN, state: "failed", endedAt: AT + 40_000, why: "PKM could not do its steps, twice for the same reason: stale-target: Pencil is no longer there. It stopped, so that no more credits are spent.", items: RUN.items.map((i, n) => n === 1 ? { ...i, state: "blocked", why: "stale-target: Pencil is no longer there" } : i) };
  await page.evaluate(([b, c, r]) => { window.tries = b; window.runsOf = c; learn.session = r; event("desktop.learn.changed"); }, [list(over), one(over, PAINT), over]);
  await app.locator(".dc-can").waitFor({ state: "detached" });
  await app.locator(".dc-state", { hasText: en ? /^Stopped/ : /^停下了/ }).waitFor();
  await app.getByRole("button", { name: en ? "Copy result" : "复制结果" }).click();
  await page.waitForFunction(() => copied.includes("all of it"));
  assert.match(await app.locator(".dc-state").innerText(), en ? /^Stopped: PKM couldn’t press Pencil, twice\. 0 of 3$/ : /^停下了: PKM 两次都点不到“Pencil”。/);
  await app.locator('[data-key="mspaint/colors/draw-in-red"]').click();
  assert.match(await app.innerText(), en ? /Couldn’t press Pencil: something lay over it\./ : /点不到“Pencil”，被别的东西挡住了。/);
  // The whole tree is there; what this run did not touch stands back, or goes with one click.
  const box = app.locator('[data-key="mspaint/#shapes"]');
  assert.match(await box.getAttribute("class"), /pale/);
  await more(en ? "Only this run" : "只看这一次");
  await box.waitFor({ state: "detached" });
  const line = app.locator('[data-key="mspaint/tools/draw-a-line"]');
  await line.click();
  await app.locator(".dc-stages summary").click();
  const text = await app.innerText();
  assert.match(text, /Pencil[\s\S]*1\. ?Press Pencil \(button\)|1\.?\s*Press Pencil \(button\)|Press Pencil \(button\)/);
  assert.ok(text.includes("gone <b>for good</b>"), "text, never markup");
  assert.doesNotMatch(text, /\*\*|stale-target|all the same|dc\./, "only what he reads");
  await e.picture("learn-3-over"); await e.fits();

  // The program's own page, from the list; a caution of his own is written where it belongs.
  const side = async () => { if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click(); };
  await side();
  await view.locator('#known-pages [data-value="programs"]').click();
  await view.locator('#known-list [data-key="mspaint"]').click();
  await app.locator('[data-key="mspaint/#tools"]').click();
  assert.match(await app.innerText(), en ? /Also there: Bucket[\s\S]*Buttons found: 1/ : /还有： Bucket[\s\S]*找到 1 个按钮/);
  await line.hover();
  await line.getByRole("button", { name: en ? "Learn this one" : "只学这一个" }).click();
  assert.match((await e.calls("learn\\.start", 4))[3], /"app":"Paint","limit":250,"mode":"own","want":\["tools\/draw-a-line"\]/);
  await side();
  await view.locator('#known-pages [data-value="programs"]').click();
  await view.locator('#known-list [data-key="mspaint"]').click();
  await line.hover();
  await line.getByRole("button", { name: en ? "Add a caution" : "添加注意事项" }).click();
  await app.locator("form select").selectOption("loses");
  await app.locator("form input").fill("Save first");
  await app.locator("form input").press("Enter");
  assert.match((await e.calls("known\\.care", 1))[0], /"app":"mspaint","fn":"tools\/draw-a-line","was":null,"now":\{"kind":"loses","text":"Save first"\}/);
  // What he does not want learned goes by a right click.
  await line.click({ button: "right" });
  await view.locator(".pkm-context").getByText(en ? "Delete, and do not learn it again" : "删除，以后不再学", { exact: true }).click();
  assert.match((await e.calls("known\\.remove", 1))[0], /"app":"mspaint","fn":"tools\/draw-a-line"/);
  await e.fits();

  // Everything that was done, by day; deleted, and back again.
  await side();
  await view.locator('#known-pages [data-value="attempts"]').click();
  assert.deepEqual(await view.locator("#known-list [data-key]").evaluateAll(a => a.map(x => x.dataset.key).filter(k => !k.startsWith("room:"))), ["learn:s", "task:t9"]);
  await e.picture("learn-4-attempts");
  const only = async name => { await view.locator("#known-filter").click(); await view.locator(".pkm-context").getByText(name, { exact: true }).click(); };
  await only(en ? "Tasks" : "任务");
  assert.equal(await view.locator("#known-list [data-key]").count(), 1);
  await only(en ? "Everything" : "全部");
  await view.locator('#known-list [data-key="learn:s"]').click();
  await more(en ? "Delete" : "删除");
  await side();
  await view.locator('#known-list [data-key="learn:s"]').waitFor({ state: "detached" });
  if (width < 600) await page.keyboard.press("Escape");
  await view.locator("#undo button").click();
  await side();
  await view.locator('#known-list [data-key="learn:s"]').waitFor();
  assert.deepEqual(e.errors, []);
  // "Go on" from the list goes as deep as that run did, and into the same branch.
  await page.evaluate(([b, c]) => { window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, (r => [list(r), one(r, PAINT)])({ ...over, depth: { of: 0, at: 2, under: { area: "tools", name: "Tools" } } }));
  await view.locator('#known-list [data-key="learn:s"]').click({ button: "right" });
  await view.getByRole("menuitem", { name: en ? "Go on" : "接着学" }).click();
  assert.match((await e.calls("learn\\.start", 5)).at(-1), /"depth":0,"under":\{"area":"tools"|"under":\{"area":"tools","name":"Tools"\},?.*"depth":0/);
});

test("a program that was tried and of which nothing is known stands there, never an empty list; more than fifteen can be searched", { timeout: 60_000 }, async t => {
  const none = { ...tree(null), learned: 2 }, many = Array.from({ length: 16 }, (_, i) => ({ ...known.knownTree(`p${i}`, `Program ${i}`, null, null), tried: 0, learned: 0, at: 1, app: `p${i}`, names: [] }));
  const e = await shown(t, { width: 900, before: `window.trees = ${JSON.stringify([none])};` }), { view, page } = e;
  await e.tab("apps");
  assert.match(await view.locator("#known-list").innerText(), /Paint/);
  assert.match(await view.locator("#app-head").innerText(), /Paint\s*tried 2 times, nothing proven yet/);
  assert.ok(await view.locator("#known-find").isHidden());
  await set(e, `window.trees = ${JSON.stringify([tree(PAINT), ...many])}; event("desktop.learn.changed")`);
  await view.locator("#known-find").waitFor();
  await view.locator("#known-find").fill("draw a l");
  assert.deepEqual(await view.locator("#known-list .dc-n").allInnerTexts(), ["Paint", "Tools", "Draw a line"], "with the way to it");
  assert.deepEqual(e.errors, []);
});

test("a run that is over after a moment stays on the page and says why", { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang: "zh-hans", width: 760, before: `window.programs = m => m === "programs.find" ? { programs: [{ id: "n", name: "Notepad", exe: "Notepad.exe" }] } : { data: null }; window.learn = { possible: true, modes: ["own"], session: null, manuals: [] };` }), { view, page } = e, why = "it opened no new window: it is open already. Close it first, so that PKM touches nothing of yours.";
  await e.tab("apps");
  const over = { ...RUN, app: "notepad.exe", title: "Notepad", state: "failed", endedAt: AT + 4300, spent: 0, items: [], why };
  // Paint is known and would be shown otherwise; the run is over before the page asks for the first time.
  await page.evaluate(([a, b, c]) => { window.trees = [a]; window.tries = b; window.runsOf = c; window.started = { attempt: "learn:s", taskId: "t" }; }, [tree(PAINT), list(over), { "learn:s": { live: false, session: { ...over, say: known.sayOf(why) }, tree: null } }]);
  await view.locator("#learn-app").fill("Notepad"); await view.locator("#which-0.on").waitFor(); await view.locator("#learn-app").press("Enter");
  await view.locator("#learn-own").click();
  await view.locator("#app .dc-state").waitFor();
  assert.match(await view.locator("#app").innerText(), /Notepad[\s\S]*它已经开着。请先关掉/);
});

for (const lang of ["en", "zh-hans"]) test(`what is repeated by itself stands at its program with its time, goes by a right click, and he says what is not to be learned (${lang})`, { timeout: 60_000 }, async t => {
  const en = lang === "en", root = tree({ ...PAINT, data: { ...PAINT.data, avoid: "printing" } });
  root.children.push(known.routesNode("mspaint", [{ id: "r1", goal: "Move report.txt to the archive", steps: ["Cut it", "Paste it"], ok: 7, first: 4600, now: 2900, ways: 2 }]));
  const e = await shown(t, { lang, width: 760, before: `window.trees = ${JSON.stringify([root])}; localStorage.setItem("pkm.desktop.known", "programs");` }), { view } = e;
  await e.tab("apps");
  if (!await view.locator("#known-pages").isVisible()) await view.locator(".pkm-divider > button").click();
  await view.locator('#known-list [data-key="mspaint"]').click();
  const app = view.locator("#app"), box = app.locator('.dc-node[data-key="mspaint/#routes"]'), row = app.locator('.dc-node[data-key="mspaint/route:r1"]');
  await box.click();
  assert.match(await row.innerText(), en ? /Move report\.txt to the archive[\s\S]*7 times · 4\.6 s → 2\.9 s · 2 ways/ : /7 次 · 4\.6 秒 → 2\.9 秒 · 2 种做法/);
  await e.picture(`learn-routes-${lang}`);
  await row.click({ button: "right" });
  await view.locator(".pkm-context").getByText(en ? "Delete, and do not learn it again" : "删除，以后不再学", { exact: true }).click();
  assert.match((await e.calls("known\\.remove", 1))[0], /"app":"mspaint","route":"r1","forGood":true/);
  await view.locator('#known-list [data-key="mspaint"]').click({ button: "right" });
  await view.locator(".pkm-context").getByText(en ? "Do not learn …" : "不要学…", { exact: true }).click();
  const field = view.locator(".pkm-dialog input");
  assert.equal(await field.inputValue(), "printing", "what he said before");
  await field.fill("printing, macros"); await field.press("Enter");
  assert.match((await e.calls("known\\.remove", 2))[1], /"app":"mspaint","avoid":"printing, macros"/);
  await e.fits();
  assert.deepEqual(e.errors, []);
});
