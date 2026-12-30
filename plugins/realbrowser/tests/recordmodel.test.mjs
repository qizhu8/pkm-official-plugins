// What is worked out from a recording: what changes, ids in addresses, which sentence belongs to which step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: [new URL("../src/recordmodel.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm" });
const { changed, derive, filled, join, safeUrl, sameUrl } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const click = (id, from, target, more = {}) => ({ id, from, to: from + 20, tab: "t1", do: { tool: "act", action: { type: "click" } }, target: { role: "button", name: "Go", tag: "button", score: 75, ...target }, ...more });
const typed = (id, from, name, text) => ({ id, from, to: from + 500, tab: "t1", do: { tool: "act", action: { type: "type", text } }, target: { role: "textbox", name, tag: "input", score: 75 } });
const rec = steps => ({ schema: "pkm.realbrowser.record/v1", privacy: "private", tabs: [{ key: "t1", url: "https://a.example/w/0f8fad5b-d9cb-469f-a165-70867728950e/list?tid=77", opened: "before" }], steps, notes: [], pauses: [] });

test("a value he entered is found again in names, rows, proofs and addresses, as a whole word only", () => {
  const r = derive(rec([typed("s1", 1, "Job name", "run-1"), click("s2", 900, { role: "link", name: "run-1", row: { key: "run-1", column: "Name", text: "run-1 Done" } }, { after: { url: "https://a.example/jobs/run-1/9f8e7d6c5b4a", marks: [{ kind: "heading", name: "run-1" }, { kind: "text", name: "run-17 is another" }] } }), click("s3", 2000, { name: "Rerun run-1" })]));
  assert.deepEqual(r.params.map(p => [p.key, p.example, p.from]), [["Job name", "run-1", "typed"], ["w", "0f8fad5b-d9cb-469f-a165-70867728950e", "address"], ["tid", "77", "address"], ["Id", "9f8e7d6c5b4a", "address"]]);
  assert.deepEqual([r.steps[0].do.action.text, r.steps[1].target.name, r.steps[1].target.row.key, r.steps[1].after.url], ["{{Job name}}", "{{Job name}}", "{{Job name}}", "https://a.example/jobs/{{Job name}}/{{Id}}"]);
  assert.deepEqual(r.steps[1].after.marks.map(m => m.name), ["{{Job name}}", "run-17 is another"]);
  assert.equal(r.tabs[0].url, "https://a.example/w/{{w}}/list?tid={{tid}}");
  const again = filled(r.steps[1], r.params, { "Job name": "run-9" }, k => k === "Id");
  assert.deepEqual([again.target.name, sameUrl(again.after.url, "https://a.example/jobs/run-9/0011aabb?x=1"), sameUrl(again.after.url, "https://a.example/jobs/run-1/0011aabb")], ["run-9", true, false]);
});

test("nothing secret stays in an address", () => {
  assert.equal(safeUrl("https://ada:pw@a.example/cb?code=abc&state=x&id=7&access_token=t#id_token=eyJhbGci.x"), "https://a.example/cb?id=7");
  assert.equal(safeUrl("https://a.example/#/route/5?token=abc&tab=log"), "https://a.example/#/route/5?tab=log");
  assert.equal(safeUrl("https://a.example/#blade=log&access_token=abc"), "https://a.example/#blade=log");
  assert.equal(safeUrl(`https://a.example/#/open/${"x1".repeat(30)}?tab=log`), "https://a.example/");
  assert.equal(safeUrl("https://a.example/#/workspaces/w~1/log"), "https://a.example/#/workspaces/w~1/log");
  assert.equal(safeUrl("file:///home/ada/a.txt"), "");
});

test("a sentence belongs to the nearest step, begun at most three seconds before or after it; what he chose stays", () => {
  const steps = [click("s1", 10_000), click("s2", 14_000), click("s3", 30_000)], note = (from, more) => ({ id: "n", from, to: from + 900, text: "x", ...more });
  const l = [note(7100), note(6900), note(12_100), note(16_900), note(17_100), note(30_000, { step: "s1", chosen: true }), note(29_000, { chosen: true })];
  join(l, steps);
  assert.deepEqual(l.map(n => n.step), ["s1", undefined, "s2", "s2", undefined, "s1", undefined]);
});

test("the proof is what is new, the clearest first, without what never is the same twice", () => {
  const m = (kind, name) => ({ kind, name });
  assert.deepEqual(changed([m("text", "Old")], [m("text", "Old"), m("text", "Saved"), m("text", "3 min ago"), m("heading", "Lamp"), m("dialog", "New item"), m("text", "Lamp")]), [m("dialog", "New item"), m("heading", "Lamp"), m("text", "Saved")]);
});

test("what ends, sends or buys something by its words is asked before it is repeated, whatever holds it", () => {
  const steps = [click("s1", 1, { name: "Create" }), click("s2", 2, { role: "menuitem", name: "Delete container" }), click("s3", 3, { name: "发送" }), { ...click("s4", 4, { role: "combobox", name: "Action" }), do: { tool: "act", action: { type: "choose", option: "Buy more" } } },
    click("s5", 5, { name: "Create new view" }), click("s6", 6, { role: "tab", name: "Updates" }), click("s7", 7, { name: "Stopped jobs" }), click("s8", 8, { role: "tab", name: "Delete" })];
  assert.deepEqual(derive(rec(steps)).steps.map(s => s.risk), ["submit", "delete", "send", "purchase", undefined, undefined, undefined, undefined]);
});
