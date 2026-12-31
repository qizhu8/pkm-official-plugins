// The field where he says which program: a list under it, by keyboard, mouse and screen reader; a word that is no program's name is asked about once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { shown } from "./support/page.mjs";

const p = (name, exe, more = {}) => ({ id: `${exe}!App`, name, exe, path: "", store: true, ...more });
const ALL = [p("Paint", "mspaint.exe", { window: 7, title: "Untitled - Paint", maker: "Microsoft Corporation", version: "11.2611.71.0" }), p("Terminal", "WindowsTerminal.exe", { window: 9, never: "blocked" }), p("Photos", "Photos.exe", { manual: { app: "photos", proven: 9, of: 34 } }), p("<b>Mail</b>", "mail.exe"), p("Label Maker", "labels.exe", { store: false, path: "C:\\Labels\\labels.exe" }), p("Label Maker", "labels.exe", { id: "old", store: false, path: "D:\\old\\labels.exe" }), p("eDrawings Viewer", "a7.exe", { id: "D:\\x\\a7.exe", path: "D:\\x\\a7.exe", store: false, packed: true, manual: { app: "edrawings", proven: 0, of: 12 } })];
for (const [lang, width] of [["en", 760], ["zh-hans", 760], ["zh-hans", 300]]) test(`he picks the program from a list (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, dark: lang !== "en", before: `
    window.ALL = ${JSON.stringify(ALL)}; window.learned = { possible: true, modes: ["own", "with"], session: null, manuals: [{ app: "photos", name: "Photos", names: ["Bilder"], functions: [], cautions: [], groups: [] }] }; window.said = [];
    window.programs = (m, a) => { said.push([m, a]); const q = (a.q ?? "").toLowerCase(), hits = ALL.filter(x => (x.name + x.exe).toLowerCase().includes(q));
      if (m === "programs.names" && a.names.includes("paint") && !a.move) throw new Error("“paint” is Paint already");
      return m === "programs.find" ? hits.length ? { programs: hits, more: 3 } : { programs: [ALL[0]], more: 0, nearest: true } : m === "programs.icon" ? { data: a.id === "mspaint.exe!App" ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" : null } : m === "programs.file" ? { program: { id: "D:\\\\x.exe", name: "x", exe: "x.exe", path: "D:\\\\x.exe" } } : {}; };` }), { view, page } = e, en = lang === "en", field = view.locator("#learn-app"), rows = view.locator('#which-list [role="option"]'), said = m => page.evaluate(m => said.filter(x => x[0] === m).map(x => x[1]), m);
  await e.tab("apps");
  await field.click();
  await rows.nth(5).waitFor();
  // One line each: icon, name, at most one figure; the rest when he rests on it.
  assert.deepEqual((await rows.allInnerTexts()).slice(0, 4).map(x => x.trim().split("\n")), [["Paint"], ["Terminal"], ["Photos", "9/34"], ["<b>Mail</b>"]]);
  await rows.nth(1).hover(); await view.locator("#dc-tip").getByText(en ? "on your list of blocked programs" : "禁止列表").waitFor();
  assert.equal(await rows.nth(1).getAttribute("aria-disabled"), "true");
  assert.equal(await view.locator("#which-list b").count(), 0); assert.match(await rows.nth(5).innerText(), /Label Maker\s+old$/, "the same name twice: he sees which");
  assert.deepEqual((await rows.nth(6).innerText()).trim().split(/\s*\n\s*|(?<=Viewer)\s*/), ["eDrawings Viewer", en ? "opens your file" : "打开你的文件", "0/12"], "a packed viewer: what it is, not what the file is called");
  await rows.first().locator("img").waitFor(); await e.fits();
  await e.picture("programs-list");
  await rows.nth(1).click({ force: true });
  assert.equal(await page.evaluate(() => document.querySelector("#v").contentWindow.Chooser.chosen), null, "not one that is never worked in");
  // By keyboard: what fits best is marked already.
  await field.fill("mspaint"); await view.locator("#which-0.on").waitFor();
  await field.press("Enter");
  assert.deepEqual([await field.inputValue(), await view.locator("#which-list").isVisible()], ["Paint", false]);
  await view.locator("#learn-own").click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"program":\{"id":"mspaint\.exe!App"\}/);
  // A word that is nobody's name: said, the nearest offered, asked once, never started by a guess.
  await field.click(); await field.fill("Pinsel"); await view.locator("#which-list .dc-say").first().waitFor();
  await e.picture("programs-nearest");
  await field.press("Enter");
  const ask = view.locator(".pkm-dialog");
  await ask.getByText(en ? "do you mean Paint?" : "是 Paint 吗").first().waitFor();
  await e.picture("programs-mean");
  assert.match(await ask.innerText(), /Microsoft Corporation/);
  await ask.getByRole("button", { name: en ? "Yes, this one" : "对，就是它" }).click();
  await page.waitForFunction(() => said.some(x => x[0] === "programs.named"));
  assert.deepEqual((await said("programs.named"))[0], { program: { id: "mspaint.exe!App" }, name: "Pinsel", move: true });
  assert.equal((await e.calls("learn\\.start", 2)).length, 2);
  // A file he picks himself.
  await field.click(); await view.locator("#which-file").click();
  await page.waitForFunction(() => document.querySelector("#v").contentWindow.Chooser.chosen?.exe === "x.exe");
  assert.deepEqual(e.errors, []);
});
