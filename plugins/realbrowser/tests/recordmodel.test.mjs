// What is worked out from a recording: what changes, ids in addresses, which sentence belongs to which step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { load } from "./support/load.mjs";

const { outputFiles } = await build({ entryPoints: [new URL("../src/recordmodel.ts", import.meta.url).pathname], bundle: true, write: false, format: "esm" });
const { changed, derive, filled, fixedAgain, fixedIn, join, safeUrl, sameUrl } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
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

test("a sentence belongs to the step he was at: doing it, about to do it, or just after it; what he chose stays", () => {
  const typing = { ...typed("s3", 30_000, "Name", "a"), to: 36_000 }, steps = [click("s1", 10_000), click("s2", 14_000), typing], note = (from, to, more) => ({ id: "n", from, to, text: "x", ...more });
  const l = [
    note(8500, 9800), // "now I open the list", and he does
    note(11_000, 13_500), // still near the last one, but he talks until the next: it is about that one
    note(10_300, 11_500), // right after it, and the next is far
    note(33_000, 34_000), // while he types
    note(22_000, 24_000), // explained some seconds before
    note(50_000, 51_000), // a last remark
    note(90_000, 91_000), // to nothing
    note(30_000, 31_000, { step: "s1", chosen: true }), note(29_000, 29_500, { chosen: true }),
  ];
  join(l, steps);
  assert.deepEqual(l.map(n => n.step), ["s1", "s2", "s1", "s3", "s3", "s3", undefined, "s1", undefined]);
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

test("a recording as a Recipe: its inputs are what he typed and chose, what stays is written in, ids in addresses stay open, a secret is never in it", async () => {
  const { recipeName, recipeOf, shownSteps } = await load("recipe");
  const act = (n, action, target, more = {}) => ({ id: `s${n}`, from: 1000 * n, to: 1000 * n + 10, tab: "t1", do: { tool: "act", action }, target: { role: "button", name: "", tag: "x", score: 1, ...target }, picture: { file: `s${n}.jpg` }, ...more });
  const raw = { schema: "pkm.realbrowser.record/v1", privacy: "private", id: "x", title: "Look at a log", identity: "Work", identityId: "i", startedAt: 1, pauses: [], tabs: [{ key: "t1", url: "https://studio.test/ws/12345678/jobs", opened: "before" }],
    steps: [act(1, { type: "type", text: "train-57" }, { role: "searchbox", name: "Search jobs" }), act(2, { type: "click" }, { role: "link", name: "train-57" }, { after: { url: "https://studio.test/ws/12345678/jobs/train-57", marks: [{ kind: "heading", name: "train-57" }] } }),
      act(3, { type: "type", secret: true }, { role: "textbox", name: "Access key" }), act(4, { type: "choose", option: "Last 100 lines" }, { role: "combobox", name: "Show" }), act(5, { type: "click" }, { name: "Delete" }, { risk: "delete" })],
    notes: [{ id: "n1", from: 2000, to: 2001, text: "$ this one", step: "s2" }], inputs: { "Search jobs": { name: "作业" }, Show: { ask: false, value: "Last 50 lines" } } };
  const rec = derive(raw);
  assert.deepEqual(rec.params.map(p => [p.key, p.was, p.ask]), [["作业", "Search jobs", true], ["Access key", "Access key", false], ["Show", "Show", false], ["ws", "ws", false]]);
  assert.equal(rec.steps[1].target.name, "{{作业}}");
  const { automation: a, inputs } = recipeOf(rec, { name: "look_at_a_log", version: "1.0", says: ["Type it"] }), w = a.steps[0].with, back = shownSteps(w);
  assert.deepEqual([inputs, w.values, a.card.inputs.properties.value.title, a.card.examples], [{ 作业: "value" }, { value: "$inputs.value" }, "作业", [{ inputs: { value: "train-57" } }]]);
  assert.deepEqual([w.steps[0].say, w.steps[1].say, w.steps[1].note, a.card.effects], ["Type it", "Step 2", "$$ this one", ["write-local", "delete"]]);
  assert.deepEqual([back.steps[0].do.action.text, back.steps[1].target.name, back.steps[3].do.action.option, back.tabs[0].url], ["{{value}}", "{{value}}", "Last 50 lines", "https://studio.test/ws/{{ws}}/jobs"]);
  assert.deepEqual(back.params.map(p => [p.key, p.from, p.example, !!p.secret]), [["value", "typed", "", false], ["Access key", "typed", "", true], ["ws", "address", "12345678", false]]);
  assert.ok(!/\.jpg/.test(JSON.stringify(a)));
  const free = () => false;
  assert.deepEqual([recipeName("Look at a log", "x", n => n === "look_at_a_log"), recipeName("查看日志", "ml.studio.test", free), recipeName("Logs", "x", free), recipeName("", "", free)], ["look_at_a_log_2", "repeat_ml_studio_steps", "repeat_logs", "repeat_steps"]);
  assert.throws(() => shownSteps({ steps: [{ say: "x", how: "{}" }] }), /step 1 cannot be read/);
});

test("a word that was put right is marked where it stands; what does not fit together is not marked", () => {
  assert.deepEqual(fixedIn("先打开 Jobs，再看 Jobs。", "先打开 jokes，再看 drops。", [{ was: "jokes", now: "Jobs" }, { was: "drops", now: "Jobs" }]), [{ was: "jokes", now: "Jobs", at: 4 }, { was: "drops", now: "Jobs", at: "先打开 Jobs，再看 ".length }]);
  for (const [text, heard, fixed] of [["Open Jobs.", "Open logs.", [{ was: "jokes", now: "Jobs" }]], ["Open Jobs now.", "Open jokes.", [{ was: "jokes", now: "Jobs" }]], ["Open Jobs.", undefined, [{ was: "jokes", now: "Jobs" }]], ["Open Jobs.", "Open jokes.", "x"], ["Open Jobs.", "Open jokes.", [{}]]]) assert.deepEqual(fixedIn(text, heard, fixed), []);
});

test("a step after the sentence puts one more name right; what was marked before stays marked where it is now", () => {
  const n = { text: "打开 jocks，再看 Locks 吧", fixed: [{ was: "logs", now: "Locks", at: 12 }] };
  assert.equal(fixedAgain(n, "打开 Jobs，再看 Locks 吧", [{ was: "jocks", now: "Jobs" }]), true);
  assert.deepEqual(n, { text: "打开 Jobs，再看 Locks 吧", fixed: [{ was: "jocks", now: "Jobs", at: 3 }, { was: "logs", now: "Locks", at: 11 }] });
  assert.equal(fixedAgain(n, "something else", [{ was: "Jobs", now: "x" }]), false);
  assert.equal(n.text, "打开 Jobs，再看 Locks 吧");
});
