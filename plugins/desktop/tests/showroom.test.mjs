// Tools › Desktop Control › Showroom: one line for each test, the runs before, and every tab in every language.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { TREES, PAGE, set, shown, SHOTS } from "./support/page.mjs";

// Each has a browser of its own.
describe("showroom", { concurrency: 3 }, () => {
test("drawing his picture is a Recipe, too: made with his click, and opened", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 1000, before: SHOTS + " window.opens = []; addEventListener('message', m => { if (m.data?.type === 'pkm.open') opens.push(m.data.url); });" }), { view, page } = e;
  await e.tab("room");
  const line = view.locator('#tests li[data-key="own"]');
  await line.locator(".dc-line").click();
  await line.getByRole("button", { name: "As a Recipe" }).click();
  await page.waitForFunction(() => opens.length, null, { timeout: 5000 }).catch(() => undefined);
  assert.deepEqual(await page.evaluate(() => opens), ["pkm://automation/draw_picture_in_program"]);
  await e.fits();
  assert.deepEqual(e.errors, []);
});

const LOOK = [["en", 1000], ["zh-hans", 1000], ["en", 320], ["zh-hans", 320]];
for (const [lang, width] of LOOK) test(`Showroom: one line for each test, opened with what was measured, and run alone (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before: SHOTS }), { view, page } = e, en = lang === "en", line = id => view.locator(`#tests li[data-key="${id}"]`), said = async id => { if (await line(id).locator(".dc-more").count() === 0) await line(id).locator(".dc-line").click(); return (await line(id).innerText()).replace(/\s+/g, " "); };
  assert.equal(await view.locator("#parts [data-value=tasks]").getAttribute("aria-selected"), "true");
  await e.tab("room");
  assert.match(await view.locator("#top").innerText(), en ? /Last: 11 of 14 passed · \d+ Dec|Last: 11 of 14 passed · Dec \d+/ : /上次：14 项通过 11 项 · 12月\d+日/);
  // Done, cost, time; and what took longer than planned says so.
  assert.match(await view.locator("#top").innerText(), en ? /no credits · 16 s of at most 58 s/ : /没花 credits · 16 秒，最多 58 秒/);
  assert.match(await view.locator("#honest").innerText(), en ? /no AI model and costs no credits, and nothing leaves this computer/ : /不用 AI 模型，不花 credits，也没有内容离开这台电脑/);
  assert.equal(await view.locator("#tests li").count(), 15);
  // Closed: one figure, and why it did not pass. Nothing of what was measured.
  assert.match((await line("screens").innerText()).replace(/\s+/g, " "), en ? /^Move and click 78 \/ 80 A click or a point did not arrive exactly/ : /^移动和点击 78 \/ 80 有点击或线条没有准确到位/);
  assert.match(await line("own").innerText(), en ? /needs your picture/ : /需要你来截图/);
  assert.doesNotMatch(await view.locator("#room").innerText(), /dc\.|within 1 pixel|误差/);
  await e.picture("showroom");
  await e.fits();
  const all = [];
  for (const id of ["screens", "text", "clicks", "basic", "stop", "quiet", "fingers", "pops", "packet"]) all.push(await said(id));
  const table = all.join(" ");
  for (const what of en ? [/Clicks on screen 1 \(150 %\) 40 of 40 within 1 pixel\./, /3 of 1,000 points were lost/, /10,000 points in one go, none lost, 1,923 a second/, /Not right: wheel sideways, a key that repeats, a shortcut with Ctrl and Shift\./, /Shortcut CTRL\+SHIFT\+F9: taken by another program/, /Noticed after 9 ms, still after 12 ms\. The last 6 points are doubtful/, /Not tried/, /Every key is let go/, /Works\. Your pointer stays where it is\. The window comes to the front/, /Does not work here/,
    /English 170\/170, Thai 160\/161, Emoji 90\/90\. Thai: from character 512 “น้ำใจ” should stand there, but it is “นำใจ”\..*input method off 500 characters, none wrong/, /Its limit: 24 ms \(this screen draws every 17 ms\)\. Down to 6 pixels small\. Up to 1,600 pixels a second fast\. Hit 48 of 60.*Usually it sees one after 24 ms.*Opened 3 of 3 among 11 messages: clicked 31 ms after it came, the coin after 28 ms\./, /4 strokes, 532 points in 0\.6 s, none lost\. At most 0\.4 px beside the line/, /Best 0\.4 s, last 0\.6 s/]
    : [/屏幕 1 上的点击（150%） 40 次里有 40 次误差不超过 1 像素/, /10,000 个点一笔画完/, /9 毫秒后发现，12 毫秒后完全停下。最后 6 个点不能算数/, /不正确：滚轮横向/, /被别的程序占用/, /所有按键都会松开/, /英语 170\/170, 泰语 160\/161, 表情 90\/90.*从第 512 个字符起应为“น้ำใจ”.*关闭你的输入法时 500 个字符/, /极限：24 毫秒（这块屏幕每 17 毫秒刷新一次）。.*60 个里点中 48 个.*11 条消息里来了 3 个红包，抢到 3 个/, /4 笔、532 个点，用时 0\.6 秒/, /最好 0\.4 s，这次 0\.6 s/]) assert.match(table, what);
  assert.match(table, en ? /10 at once 9 of 10 lines arrived whole, 1,180 points a second\./ : /同时 10 条 10 条线里有 9 条完整到达，每秒 1,180 个点。/);
  assert.match(table, en ? /5 at once 5 of 5 lines .* Windows took it for a gesture\./ : /把它当成了手势/);
  assert.doesNotMatch(table, /dc\./);
  assert.equal(await view.locator(".dc-more").count(), 1, "one open at a time");
  assert.match(await said("still"), en ? /Pencil|Brightness 86 %, contours 78 %/ : /明暗/);
  await line("still").locator("img[src]").waitFor();
  await e.picture("showroom-open");
  await e.fits();
  await line("still").locator(".dc-thumb").click();
  await view.locator("#large img[src]").waitFor();
  await page.keyboard.press("Escape");
  // One alone, a group, all; the same drawing again.
  await line("text").locator(".dc-list-end").click();
  await view.locator(".dc-group-head button").first().click();
  await view.locator("#top .primary").click();
  await said("still");
  await line("still").getByRole("button", { name: "48213" }).click();
  const runs = (await e.calls("hands\\.test", 4)).map(c => [/"tests":(\[[^\]]*\])/.exec(c)?.[1], /"seed":(\d+)/.exec(c)?.[1]]);
  assert.deepEqual(runs, [['["text"]', undefined], [JSON.stringify(["screens", "across", "text", "clicks", "basic", "signature", "slow", "quiet", "fingers", "stop"]), undefined], [undefined, undefined], ['["still"]', "48213"]]);
  assert.deepEqual(e.errors, []);
});

for (const [lang, width] of LOOK.slice(0, 3)) test(`Showroom while it runs, and the runs before (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before: SHOTS }), { view, page } = e, en = lang === "en", line = id => view.locator(`#tests li[data-key="${id}"]`);
  await e.tab("room");
  await set(e, () => { window.idle = hands.running; hands.running = { text: "x", asked: ["screens", "across", "text", "clicks", "basic", "signature", "slow", "quiet", "stop", "solids", "still", "pops", "packet"], test: "clicks", n: 4, of: 13, ended: { screens: true, across: true, text: true }, table: hands.table }; event("desktop.hands.changed"); });
  await view.getByText(en ? "4 of 13 · Keys and wheel" : "第 4 项，共 13 项 · 按键和滚轮").waitFor();
  assert.deepEqual([await line("text").locator("[role=img]").getAttribute("aria-label"), await line("clicks").locator("[role=img]").getAttribute("aria-label"), await line("pops").locator("[role=img]").getAttribute("aria-label")], en ? ["passed", "running", "not run yet"] : ["通过", "正在测", "还没测"]);
  assert.match(await line("text").innerText(), /4,200\/s/, "each figure as soon as it is there");
  assert.equal(await line("text").locator(".dc-list-end").isDisabled(), true);
  await e.picture("showroom-runs");
  await e.fits();
  await view.locator("#top button").first().click();
  await e.calls("hands\\.stop", 1);
  await set(e, () => { hands.running = null; event("desktop.hands.changed"); });
  await view.locator("#top .primary").waitFor();
  // The runs before stand at the side: a single one by its name.
  const side = view.locator('#known-list [data-key^="room:"]');
  await e.beside("r5");
  assert.deepEqual([await side.count(), (await side.nth(1).textContent()).startsWith(en ? "Cup and apple" : "苹果和杯子")], [5, true]);
  await view.locator("#top h3").waitFor();
  assert.deepEqual([await view.locator("#tests li").count(), await view.locator("#top .primary").count(), await view.locator("#tests button.dc-list-end").count()], [14, 0, 3], "read only, but what failed can be tried again");
  await e.picture("showroom-past");
  await e.fits();
  await line("clicks").locator(".dc-list-end").click();
  assert.match((await e.calls("hands\\.test", 1))[0], /"tests":\["clicks"\],"seed":48213|"seed":48213/);
  await e.beside("r3");
  await view.locator("#top").getByRole("button", { name: en ? "Copy result" : "复制结果" }).click();
  await page.waitForFunction(() => copied.length);
  assert.match(await page.evaluate(() => copied[0]), en ? /✓ Move and click: 78 \/ 80[\s\S]*"seed":311/ : /✓ 移动和点击/);
  await view.locator("#top").getByRole("button", { name: en ? "Delete" : "删除" }).click();
  await view.locator('#known-list [data-key="room:r3"]').waitFor({ state: "detached" });
  await view.locator("#undo button").click();
  await e.calls("hands\\.back", 1);
  await view.locator('#known-list [data-key="room:r3"]').waitFor({ state: "attached" });
  // One that came to nothing: what he can do is on the page, what is known goes with Copy; the results before it stay.
  await set(e, () => { hands.failed = "PKM could not test. Try again."; hands.runs = [{ id: "r9", at: 1798660900000, asked: ["text"], done: false, code: "window", why: "window: it ended", items: {} }, ...hands.runs]; event("desktop.hands.changed"); });
  await e.beside("now");
  await view.getByText("PKM could not test. Try again.").waitFor();
  assert.doesNotMatch(await view.locator("body").innerText(), /it ended/);
  await view.locator("#top").getByRole("button", { name: en ? "Copy result" : "复制结果" }).click();
  await page.waitForFunction(() => copied.length > 1);
  assert.match(await page.evaluate(() => copied[1]), /"wrong":0[\s\S]*it ended/);
  assert.deepEqual(e.errors, []);
});

for (const lang of ["de", "fr", "es", "it", "pt-br", "ru", "ja", "ko", "ar"]) test(`every tab in ${lang}, narrow and wide: all in that language, nothing cut off`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width: 320, before: `${SHOTS} window.trees = ${JSON.stringify(TREES)}; window.manual1 = ${JSON.stringify(PAGE)};` }), { view, page } = e, english = await page.evaluate(async () => { let all; const PKM = { i18n: { register: (_l, o) => { all = o; } } }; new Function("PKM", await (await fetch("/ui/locales/en.js")).text())(PKM); return all; });
  assert.equal(await view.locator("html").getAttribute("dir"), lang === "ar" ? "rtl" : "ltr");
  for (const tab of ["room", "apps", "tasks"]) {
    await e.tab(tab);
    if (tab === "room") for (const id of ["text", "still"]) await view.locator(`#tests li[data-key="${id}"] .dc-line`).click();
    if (tab === "apps") { await view.locator('#app [data-key="sheets/#data"]').click(); await view.locator('#app [data-key="sheets/told:sort"]').click(); }
    await e.fits();
    const text = await view.locator("#main").innerText();
    assert.doesNotMatch(text, /\bdc\.[a-z]/);
    for (const [k, v] of Object.entries(english)) if (v.length > 22 && !v.includes("{")) assert.ok(!text.includes(v), `${k} is English`);
    await e.picture(`tongue-${tab}`);
  }
  assert.deepEqual(e.errors, []);
});

test("never tested: every line is there and empty; the tab he was on is there again; by keyboard, right to left and in the dark", { timeout: 60_000 }, async t => {
  const e = await shown(t, { width: 1000, dark: true, before: "window.hands = { ...window.hands, table: null, runs: [] };" }), { view, page } = e;
  await e.tab("room");
  assert.equal(await view.locator("#top").innerText(), "Test all");
  assert.equal(await view.locator("#tests li [aria-label='not run yet']").count(), 15);
  await e.picture("showroom-new");
  await view.locator("#tests li .dc-line").first().focus();
  await page.keyboard.press("Enter");
  assert.match(await view.locator(".dc-more").innerText(), /Clicks at 20 places/);
  assert.equal(await view.locator("#tests li .dc-line").first().evaluate(x => x === document.activeElement), true, "the focus stays on the line");
  await page.reload();
  await view.locator("#room").waitFor();
  assert.equal(await view.locator("#parts [data-value=room]").getAttribute("aria-selected"), "true");
});
});
