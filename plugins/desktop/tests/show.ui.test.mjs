// "Learn with me" on the page: he picks a window, sees the steps while he does them, reads them through, writes them into the manual.
import assert from "node:assert/strict";
import { test } from "node:test";
import { shown } from "./support/page.mjs";

const step = (id, target, more = {}) => ({ id, from: 0, to: 0, do: { what: "click" }, target, ...more });
const VIEW = { id: "r1", title: "", program: { exe: "mspaint.exe", product: "Paint", version: "11.2404", window: "Untitled - Paint" }, startedAt: 1798654800000, endedAt: 1798654840000, pauses: [],
  steps: [step("s1", { role: "button", name: "Select" }), step("s2", { role: "custom", name: "" }, { picture: { file: "s2.jpg", width: 40, height: 40 }, weak: "nameless" }), step("s3", { role: "button", name: "Crop" }, { risk: "overwrite" }), step("s4", { role: "button", name: "Red" }), step("s5", { role: "button", name: "Stickers" })],
  notes: [{ id: "n1", text: "先选中要留下的部分", step: "s1" }, { id: "n2", text: "小心，其他部分会丢掉", step: "s3" }, { id: "n3", text: "<b>然后换成红色</b>", step: "s4" }],
  params: [{ key: "Width", was: "Width", ask: true, example: "640", from: "typed", steps: ["s3"] }], questions: [{ id: "done:s4", about: "done", part: "s4" }], warns: [{ note: "n2", kind: "loses", text: "小心，其他部分会丢掉" }],
  parts: [{ first: "s1", name: "Crop", steps: ["s1", "s2", "s3"], check: "The picture is smaller" }, { first: "s4", name: "", steps: ["s4"] }, { first: "s5", name: "Stickers", folded: "looked", steps: ["s5"] }],
  says: { s5: { text: "Click “Stickers”", after: "", how: "" }, s1: { text: "Click “Select”", after: "", how: "Found by its name “Select” in what Windows tells about this window. PKM presses its middle with the mouse." }, s2: { text: "Click this place (40 % from the left, 30 % from the top)", after: "“Selection” appears" }, s3: { text: "Click “Crop”", after: "“640 × 480px” appears" }, s4: { text: "Click “Red”", after: "“Red” is chosen" } } };

for (const [lang, width, dark] of [["en", 760, false], ["zh-hans", 760, true], ["zh-hans", 300, false]]) test(`he shows it, reads it through, and it goes into the manual (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, dark, before: `
    window.view = ${JSON.stringify(VIEW)}; window.rec = null; window.programs = (m, a) => m === "programs.find" ? { programs: ["paint", "mspaint"].includes(a.q.toLowerCase()) || !a.q ? [{ id: "p!App", name: "Paint", exe: "mspaint.exe", store: true, window: 7, title: "Untitled - Paint", names: ["paint"] }] : [], more: 0 } : { data: null }; window.learned = { possible: true, modes: ["own"], session: null, manuals: [] }; window.saved = []; window.tries = [{ id: "rec:r1", kind: "with", app: "mspaint", program: "Paint", what: "Crop", state: "done", at: 1798654800000, ms: 60000, nano: 0, of: 5, proven: 0 }];
    window.record = (m, a) => { saved.push([m, a]); if (window.broken?.[m]) throw new Error(broken[m]); switch (m) {
      case "state": return { possible: true, recording: rec, asked: [{ id: "q1", program: "mspaint.exe", function: "Rotate" }] };
      case "windows": return { windows: [{ id: 7, app: "mspaint.exe", title: "Untitled - Paint" }, { id: 8, app: "regedit.exe", title: "Registry", elevated: true }] };
      case "list": return { recordings: [{ id: "r1", title: "Crop", program: "Paint", startedAt: 1798654800000, steps: 5, kept: false }] };
      case "start": rec = { id: "r1", program: "Paint", state: "recording", steps: 4, mic: a.talk ? "on" : "off", device: "Headset", words: a.talk ? "now I crop it" : "" }; return {};
      case "pause": rec.state = "paused"; return {}; case "resume": rec.state = "recording"; return {};
      case "stop": rec = null; return { id: "r1" };
      case "get": return view;
      case "picture": return { mime: "image/gif", data: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" };
      case "caution": view = { ...view, warns: view.warns.map(w => ({ ...w, taken: a.take })) }; return view;
      case "step": view = { ...view, steps: view.steps.filter(s => s.id !== a.step), parts: view.parts.map(p => ({ ...p, steps: p.steps.filter(s => s !== a.step) })) }; return view;
      case "part": view = { ...view, parts: view.parts.map(p => p.first === a.first ? { ...p, ...("name" in a ? { name: a.name } : {}), ...("check" in a ? { check: a.check } : {}) } : p) }; return view;
      case "preview": return { there: a.first === "s1" ? { text: "1. Press Ctrl+Shift+X.", digest: "d1", state: "proven" } : null, text: "1. As written." };
      case "keep": view = { ...view, parts: view.parts.map(p => p.first === a.first ? { ...p, kept: { state: "partly" } } : p) }; return { recording: view };
      case "again": view = { ...view, tried: { ...view.tried, [a.only ? "only:" + a.only : a.first]: a.only ? { state: "done", at: 1 } : { state: a.values.Width === "320" ? "proven" : "differs", at: 1, saw: "320 × 480px", why: '{"is":"missing","name":"Crop"}' } } }; return view;
      case "never": return {}; case "copy": return { text: "result of r1" }; default: return {}; } };` }), { view, page } = e, en = lang === "en";
  const b = (n, at = view.locator("#with-me-here")) => at.getByRole("button", { name: n, exact: true }), saved = m => page.evaluate(m => saved.filter(x => x[0] === m).map(x => x[1]), m);
  await e.tab("apps");
  await view.locator("#learn-app").fill("paint"); await view.locator("#which-0.on").waitFor(); await view.locator("#learn-app").press("Enter");
  await e.picture("1-begin"); await e.fits();
  await view.locator("#with-me").click();
  // Only one window of it is open: nothing to choose, one question.
  await b(en ? "Yes" : "好").waitFor();
  assert.equal(await view.locator("#learn-form").isVisible(), true, "the entrance stays");
  await e.picture("2-talk"); await e.fits();
  await b(en ? "Yes" : "好").click();
  await view.locator(".dc-show li").nth(3).waitFor();
  assert.deepEqual([(await saved("start"))[0].window, (await saved("start"))[0].talk], [7, true]);
  assert.match(await view.locator("#with-me-here").innerText(), /now I crop it/, "he sees that he is heard");
  await e.picture("3-live"); await e.fits();
  await b(en ? "Pause" : "暂停").click(); await b(en ? "Go on" : "继续").click();
  await b(en ? "Done" : "做完了").click();
  const parts = view.locator("#with-me-here section.dc-group"), one = parts.first(), second = parts.nth(1);
  await second.waitFor();
  assert.equal(await view.locator(".dc-word b").count(), 0, "his words are text");
  // One function is open, the other one line; why and how only when he rests on it.
  assert.deepEqual([await one.locator("li").count(), await second.locator("li").count()], [3, 0]);
  await e.picture("4-read"); await e.fits();
  await one.getByText("Click “Select”").hover();
  await view.locator("#dc-tip").getByText("Found by its name “Select”").waitFor(); await e.picture("4-hint"); await e.fits();
  await one.locator("li").first().hover(); await b(en ? "Try this step" : "试这一步", one).first().click();
  await one.locator(".dc-came").first().waitFor();
  assert.deepEqual((await saved("again"))[0].only, "s1");
  await b(en ? "Yes" : "要", one).click();
  await one.locator(".dc-careful").waitFor();
  await one.locator("li").nth(1).hover(); await b(en ? "Take this step out" : "去掉这一步", one).nth(1).click();
  await page.waitForFunction(() => view.steps.length === 4);
  // What stands there already is shown to him before it is replaced.
  await b(en ? "Into the manual" : "写进说明书", one).click();
  await one.getByText("Press Ctrl+Shift+X").waitFor();
  assert.equal((await saved("keep")).length, 0);
  await e.picture("5-there"); await e.fits();
  await b(en ? "Take mine" : "用我的", one).click();
  await page.waitForFunction(() => saved.some(x => x[0] === "keep"));
  assert.equal((await saved("keep"))[0].replace, "d1");
  // The next one opens by itself; it needs a name first.
  const name = second.locator("input.dc-title");
  await name.waitFor();
  assert.equal(await b(en ? "Into the manual" : "写进说明书", second).isDisabled(), true);
  await name.fill("Choose a colour"); await name.press("Enter");
  await b(en ? "Into the manual" : "写进说明书", second).click();
  await page.waitForFunction(() => saved.filter(x => x[0] === "keep").length === 2);
  // Only then, with another value: a repeat that a program saw.
  if (!await one.getByRole("textbox", { name: "Width" }).isVisible()) await b(en ? "Open" : "打开", one).click();
  await one.getByRole("textbox", { name: "Width" }).fill("320");
  await b(en ? "Let PKM do it" : "让 PKM 做一遍", one).click();
  await one.locator(".dc-row .dc-came .dc-ok").waitFor();
  assert.deepEqual((await saved("again"))[1].values, { Width: "320" });
  await e.picture("6-again"); await e.fits();
  await one.getByRole("textbox", { name: "Width" }).fill("5"); await b(en ? "Let PKM do it" : "让 PKM 做一遍", one).click();
  await one.getByText(en ? "“Crop” is not there now." : "现在找不到“Crop”。").waitFor();
  await b(en ? "Copy result" : "复制结果").click();
  await page.waitForFunction(() => copied.includes("result of r1"));
  assert.deepEqual(e.errors, []);
});

test("his program is not open: PKM opens it, then asks the one question; when it does not come, it says what to do", { timeout: 60_000 }, async t => {
  const { view, page, tab } = await shown(t, { lang: "en", width: 760, before: `
    window.programs = m => m === "programs.find" ? { programs: [{ id: "n!App", name: "Notepad", exe: "Notepad.exe", store: true }] } : { data: null };
    window.learned = { possible: true, modes: ["own"], session: null, manuals: [] }; window.saved = []; window.opens = false; window.record = (m, a) => { saved.push([m, a]); if (m === "open" && !opens) throw new Error("no window"); return m === "state" ? { possible: true, recording: null, asked: [] } : m === "list" ? { recordings: [] } : m === "windows" ? { windows: [{ id: 7, app: "mspaint.exe", title: "Paint" }] } : m === "open" ? { windows: [{ id: 9, app: "Notepad.exe", title: "Untitled - Notepad" }] } : {}; };` });
  await tab("apps");
  await view.locator("#dock .dc-plus").click(); await view.locator("#learn-app").fill("notepad"); await view.locator("#which-0.on").waitFor(); await view.locator("#learn-app").press("Enter");
  assert.deepEqual(await view.locator("#learn-own, #with-me").evaluateAll(all => all.map(b => b.dataset.tip)), ["PKM tries it by itself; you watch.", "You do it once; PKM learns."]);
  await view.locator("#with-me").click();
  await page.waitForFunction(() => saved.some(x => x[0] === "open")); await view.getByText(/“Notepad” did not open/).first().waitFor();
  await page.evaluate(() => { opens = true; });
  await view.locator("#with-me").click();
  await view.locator("#with-me-here").getByRole("button", { name: "No", exact: true }).click();
  await page.waitForFunction(() => saved.some(x => x[0] === "start"));
  assert.deepEqual(await page.evaluate(() => [saved.find(x => x[0] === "open")[1].program, saved.find(x => x[0] === "start")[1].window]), [{ id: "n!App" }, 9]);
});

for (const [lang, width, dark] of [["en", 760, false], ["zh-hans", 320, true]]) test(`he will talk: one Yes for his other computer, then the microphone is tried once, and it begins (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, dark, tall: 700, before: `
    window.learned = { possible: true, modes: ["own"], session: null, manuals: [] }; window.saved = []; window.rec = null; window.tests = null;
    window.programs = m => m === "programs.find" ? { programs: [{ id: "p!App", name: "Paint", exe: "mspaint.exe", window: 7 }] } : m === "programs.mine" ? {} : { data: null };
    window.info = { offer: { id: "m2", name: "A6000", text: { en: "Listen on A6000, your own computer?", "zh-hans": "在你自己的电脑 A6000 上听写吗？" }, lines: [{ en: "It is not kept.", "zh-hans": "不保存。" }] }, test: false };
    window.record = (m, a) => { saved.push([m, a]); if (m === "talk") return a.use ? { on: "A6000", test: true } : info; if (m === "mic.test") tests = { state: "says", say: "I click Pencil", level: .4, words: "", device: "Headset", all: ["Headset", "Webcam"], on: "A6000" }; if (m === "mic.tested") tests = null; return m === "state" ? { possible: true, recording: rec, asked: [], ...(tests ? { test: tests } : {}) } : m === "list" ? { recordings: [] } : m === "windows" ? { windows: [{ id: 7, app: "mspaint.exe", title: "Paint" }] } : {}; };` }), { view, page } = e, en = lang === "en";
  const here = view.locator("#with-me-here"), b = n => here.getByRole("button", { name: n, exact: true }), saved = m => page.evaluate(m => saved.filter(x => x[0] === m).length, m), set = async x => { await page.evaluate(x => { tests = x; event("desktop.show.changed"); }, x); };
  await e.tab("apps");
  await view.locator("#learn-app").fill("paint"); await view.locator("#which-0.on").waitFor(); await view.locator("#learn-app").press("Enter");
  await view.locator("#with-me").click();
  await b(en ? "Yes" : "好").click();
  await b(en ? "Use it" : "使用").waitFor(); await e.picture("mic-1-offer"); await e.fits();
  assert.equal(await saved("start"), 0);
  await b(en ? "Use it" : "使用").click();
  await here.locator("meter").waitFor(); await e.picture("mic-2-test"); await e.fits();
  assert.match(await here.innerText(), en ? /Say: “I click Pencil”/ : /请说：“I click Pencil”/);
  await set({ state: "says", say: "x", wait: 5, level: 0, words: "", device: "Headset", all: ["Headset"], on: "A6000" }); await here.getByText(en ? "5 s, then talk" : "5 秒后再说").waitFor(); assert.equal(await here.locator("select").count(), 0, "one microphone: nothing to choose");
  await set({ state: "says", say: "x", level: 0, words: "", device: "Headset", all: ["Headset", "Webcam"] }); await here.locator("select").selectOption("Webcam"); await page.waitForFunction(() => saved.some(x => x[0] === "mic.test" && x[1].name === "Webcam"));
  await set({ state: "over", level: 0, words: "", say: "", device: "Headset", on: "A6000", verdict: { ok: false, broken: "microphone", text: en ? "No sound comes from the microphone." : "麦克风没有声音。" } });
  await b(en ? "Windows settings" : "Windows 设置").click(); await page.waitForFunction(() => saved.some(x => x[0] === "mic.settings")); await b(en ? "Windows settings" : "Windows 设置").waitFor(); await e.picture("mic-3-silent"); await e.fits();
  assert.deepEqual([await saved("mic.settings"), await saved("start")], [1, 0], "it does not begin by itself when he is not heard");
  await b(en ? "Try again" : "再试一次").click(); await here.locator("meter").waitFor();
  await set({ state: "over", level: 0, words: "", say: "", device: "Headset", on: "A6000", verdict: { ok: true, text: en ? "Heard you well · A6000 · 0.6 s" : "听得很清楚 · A6000 · 0.6 秒" } });
  await here.getByText(/A6000 · 0\.6/).waitFor(); await e.picture("mic-4-heard");
  await page.waitForFunction(() => saved.some(x => x[0] === "start"));
  assert.deepEqual(await page.evaluate(() => saved.find(x => x[0] === "start")[1]), { window: 7, talk: true, lang });
  assert.deepEqual(e.errors, []);
});
