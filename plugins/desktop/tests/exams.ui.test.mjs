// Exams as he meets them: a tick on the page's row, ✗ with the task and both numbers in the hover, one line after learning, and [Exam] in the "…".
import assert from "node:assert/strict";
import { test } from "node:test";
import { attempts, known } from "../dist/index.js";
import { shown } from "./support/page.mjs";

const AT = 1798654800000, FN = (area, name) => ({ id: `${area}/${name}`.toLowerCase().replace(/ /g, "-"), name, labels: [], area, state: "proven", sentence: "", steps: ["Press **Two**"], check: "2", cautions: [], unknown: [], sources: [], by: "pkm", at: AT, proof: { at: AT, way: "desktop", saw: "2", digest: "x" } });
const E = (page, en, zh, state, want, got, uses) => ({ page, task: { en, zh }, state, want, got, uses, right: [], at: AT, tries: 1 });
const XS = [E("Calculator", "What is 18 % of 2450?", "2450 的 18% 是多少？", "right", ["441"], ["441"], ["Percent"]), E("Scientific Calculator", "What is 2 + 3 × 4?", "2 + 3 × 4 等于多少？", "wrong", ["14"], ["20"], ["Factorial"]), E("Date", "", "", "none", [], [], [])];
const CALC = { app: "calculatorapp", name: "Calculator", match: [], at: AT, about: "", cautions: [], data: { elements: [], exams: Object.fromEntries(XS.map(x => [x.page, x])) }, functions: [FN("Sums", "Percent"), FN("Sums", "Add"), FN("Science", "Factorial")] };
const RUN = { id: "s", app: "calculatorapp.exe", title: "Calculator", mode: "own", state: "done", startedAt: AT, endedAt: AT + 60_000, taskId: "t", limit: 5, spent: .4, calls: 3, things: 40, before: 0, fresh: 3, log: [], exams: XS, items: CALC.functions.map(f => ({ id: f.id, name: f.name, area: f.area, expect: f.name, state: "proven", tries: 1 })) };
const tree = run => ({ ...known.knownTree("calculatorapp", "Calculator", CALC, null, run), tried: 1, learned: 1, at: AT, app: "calculatorapp", names: [], mine: true, told: false });

test("the tick belongs to the program's own window or to the area whose functions were used; what could not be checked is no sign", () => {
  const r = tree(), at = n => (n.exams ?? []).map(x => `${x.page} ${x.state}`);
  assert.deepEqual([at(r), ...r.children.map(a => [a.name, ...at(a)])], [["Calculator right", "Date none"], ["Sums"], ["Science", "Scientific Calculator wrong"]]);
});
for (const [lang, width] of [["en", 760], ["zh-hans", 320]]) test(`exams on the page (${lang}, ${width} px)`, { timeout: 60_000 }, async t => {
  const e = await shown(t, { lang, width, before: `jobs = []; window.follow = params => v.contentWindow.postMessage({ type: "pkm.navigate", url: "pkm://desktop/x", params }, "*"); window.learn = { possible: true, modes: ["own"], session: null, manuals: [] };` }), { view, page } = e, en = lang === "en", app = view.locator("#app");
  await page.evaluate(([a, b, c]) => { window.trees = [a]; window.tries = b; window.runsOf = c; event("desktop.learn.changed"); }, [tree(), attempts({ sessions: [{ ...RUN, spent: 4e8 }], recordings: [], tasks: [], name: () => undefined }), { "learn:s": { live: false, session: RUN, tree: tree(RUN) } }]);
  await e.tab("apps");
  const bad = app.locator(".dc-node.area", { hasText: "Science" });
  await page.evaluate(() => follow({ open: "calculatorapp" }));
  await bad.locator(".dc-exam.dc-warn").waitFor();
  assert.equal(await app.locator(".dc-node.area", { hasText: "Sums" }).locator(".dc-exam").count(), 0);
  await bad.hover();
  assert.match(await view.locator("[role=tooltip]").innerText(), en ? /Exam not passed: What is 2 \+ 3 × 4\? Right: 14\. It came to: 20\./ : /考题没通过：2 \+ 3 × 4 等于多少？ 正确答案：14，做出来是：20。/);
  await e.picture("exams-1-tree"); await e.fits();
  await view.locator("#app-head, #app").getByRole("button", { name: en ? "More" : "更多", exact: true }).first().click();
  await view.locator(".pkm-context").getByText(en ? "Test it" : "考一考", { exact: true }).click();
  assert.match((await e.calls("learn\\.start", 1))[0], /"exam":true/);
  // The run: how it came out in one line.
  await page.evaluate(() => follow({ open: "learn:s" }));
  const line = view.locator(".dc-exam-line");
  await line.waitFor();
  assert.equal(await line.innerText(), en ? "1 of 2 pages passed their exam. Scientific Calculator: right is 14, it came to 20." : "2 个页面中 1 个通过了考题。 Scientific Calculator: 正确答案是 14，做出来是 20。");
  await e.picture("exams-2-run"); await e.fits();
});
