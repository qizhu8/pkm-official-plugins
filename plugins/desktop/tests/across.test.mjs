// A task across Calculator and Notepad, with the manuals that exploring made (fixtures/*-explored.json) and a scripted model: the parts go to their
// programs, a sum is worked out here as well and compared with the display, and what stands there is put into the text. Judged from the programs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { digitsOf, filled, follows, forgotten, shaky, shownAs, worked } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, BOOK = Object.fromEntries(["calculatorapp", "notepad"].map(a => [a, JSON.parse(fs.readFileSync(new URL(`./fixtures/${a}-explored.json`, import.meta.url), "utf8"))]));
const calc = BOOK.calculatorapp, k = name => calc.data.elements.find(e => e.name === name && !e.via).k, say = parts => ({ text: JSON.stringify({ parts }) }), DATE = new Date().toLocaleDateString(undefined, { dateStyle: "long" });
const GOAL = "Work out 18 % of 2,450 and write it in Notepad with today's date";
const FIRST = () => say([{ name: "Work out 18 % of 2,450", in: "Calculator", task: "2450 * 18 / 100", gives: "result" }, { name: "Write it with the date", do: "typing/type-text", text: ["18 % of 2,450 = {result}\n{date}"] }]);
const SUM = (check = "=2450*18/100") => say([{ name: "2450 × 18 ÷ 100", steps: [{ enter: "2450" }, { press: k("Multiply by") }, { enter: "18" }, { press: k("Divide by") }, { enter: "100" }, { press: k("Equals") }], check: { text: check } }]);
async function box(t, script) {
  const env = await setup(t, script, { timing: { showMs: 50 } }), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  for (const [a, b] of Object.entries(BOOK)) { fs.mkdirSync(path.join(dir, a, "_data"), { recursive: true }); fs.writeFileSync(path.join(dir, a, "_data/desktop.json"), JSON.stringify(b)); }
  const run = async goal => {
    const { taskId } = await call("user.start", { goal });
    await env.helper().request("sim.scene", { show: "basics", calc: true, note: true, alone: true });
    let card; for (const end = Date.now() + 5000; Date.now() < end && (card = (await env.helper().request("sim.state")).overlay?.card)?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
    await env.click("grant", "allow");
    const r = await env.until(taskId, x => x.endedAt || x.request, 40_000);
    if (process.env.LOG) console.error((await call("loop.copy")).text.slice(0, 3000)); return { r, card, text: (await env.helper().request("sim.state")).tabs?.find(x => x[0] !== "mine.txt")?.[1], calls: env.model.state.calls };
  };
  return { ...env, call, run };
}
describe("across programs", { concurrency: 6 }, () => {
  test("the sum in Calculator, its number and today's date in Notepad; the same words again need no model and have the date of that day", { skip, timeout: 90_000 }, async t => {
    const e = await box(t, [FIRST, () => SUM(), () => assert.fail("a third question")]), one = await e.run(GOAL);
    assert.equal(one.r.state, "done", one.r.result?.summary ?? one.r.reason);
    assert.equal(one.text, `18 % of 2,450 = 441\n${DATE}`);
    assert.match(JSON.stringify(one.card.rows), /1\. 2450 × 18 ÷ 100 · Calculator.*2\. Write it with the date/s);
    assert.deepEqual(one.r.trail.steps.map(s => [s.how, s.state, s.ref?.app]), [["manual", "done", "calculatorapp"], ["action", "done", "notepad"]]);
    const two = await e.run(GOAL);
    assert.deepEqual([two.r.state, two.text, two.calls], ["done", `18 % of 2,450 = 441\n${DATE}`, 2], two.r.result?.summary);
  });
  test("a second sum with the number of the first: it is divided when that number is there", { skip, timeout: 60_000 }, async t => {
    const one = say([{ name: "15 % of 80", steps: [{ enter: "80" }, { press: k("Multiply by") }, { enter: "15" }, { press: k("Divide by") }, { enter: "100" }, { press: k("Equals") }], check: { text: "=80*15/100" } }]);
    const two = m => { assert.match(JSON.stringify(m), /The task: 80 \+ 12\b/); return say([{ name: "80 + 12", steps: [{ press: k("Clear") }, { enter: "80" }, { press: k("Plus") }, { enter: "12" }, { press: k("Equals") }], check: { text: "=80+12" } }]); };
    const e = await box(t, [() => say([{ name: "The tip", in: "Calculator", task: "80 * 15 / 100", gives: "tip" }, { name: "The total", in: "Calculator", task: "80 + {tip}", gives: "total" }, { name: "Write both", do: "typing/type-text", text: ["{tip}\n{total}"] }]), () => one, two]), x = await e.run("Work out 15 % tip on 80 and the total, and write both in Notepad");
    assert.deepEqual([x.r.state, x.text, x.calls], ["done", "12\n92", 3], x.r.result?.summary);
    assert.match(JSON.stringify(x.card.rows), /2\. The total · Calculator/);
    const y = await e.run("Work out 15 % tip on 80 and the total, and write both in Notepad");
    assert.deepEqual([y.r.state, y.text, y.calls], ["done", "12\n92", 3], `again: ${y.r.result?.summary}`);
  });
  test("a wrong sum is not believed, and nothing is written with a number that is not there", { skip, timeout: 60_000 }, async t => {
    const wrong = () => say([{ name: "2450 × 18", steps: [{ enter: "2450" }, { press: k("Multiply by") }, { enter: "18" }, { press: k("Equals") }], check: { text: "=2450*18/100" } }]);
    const e = await box(t, [FIRST, wrong, () => ({ text: "{}" }), m => { assert.match(JSON.stringify(m), /Still to do: 2450 × 18; Write it with the date/); return { name: "done", arguments: { status: "failed", summary: "no" } }; }]), x = await e.run(GOAL);
    assert.deepEqual([x.r.state, x.r.trail.steps.map(s => s.state)], ["failed", ["failed", "failed"]]);
    assert.ok(!/18 %/.test(x.text ?? ""), x.text);
  });
  test("a button that writes is pressed once: what counts the characters is found under its new number, and looking for another way leaves nothing behind", { skip, timeout: 60_000 }, async t => {
    const TIME = { name: "The time and date", do: "edit/put-the-clock-time-in-the-text" }, once = /^Meeting\d+:\d+ [AP]M \d+\/\d+\/\d{4}$/;
    const e = await box(t, [() => say([{ name: "Write Meeting", do: "typing/type-text", text: ["Meeting"] }, TIME])]), x = await e.run("In Notepad: write “Meeting” and the time");
    assert.deepEqual([x.r.state, x.calls], ["done", 1], x.r.result?.summary); assert.match(x.text, once);
    // The check is one that cannot come true: tried, looked for another way, and taken back each time.
    const n = name => BOOK.notepad.data.elements.find(e => e.name === name).k, bad = { steps: [{ press: n("Text editor") }, { press: n("Time/Date") }], check: { opens: "Nothing of the kind" } };
    const f = await box(t, [() => say([{ name: "Write Meeting", do: "typing/type-text", text: ["Meeting"] }, { name: "The time", ...bad }]), () => ({ text: JSON.stringify({ about: "", functions: [{ name: "x", area: "Text", expect: "x", ...bad }] }) }), () => ({ text: "{}" }), () => ({ name: "done", arguments: { status: "failed", summary: "no" } })]), y = await f.run("In Notepad: write “Meeting” and the time");
    assert.deepEqual([y.r.state, y.text], ["failed", "Meeting"]);
  });
});
test("a sum is worked out by program", () => {
  assert.deepEqual(["=2450*18/100", "1,299 × 12", "= (2+3)^2 - 4", "18%", "sqrt(1764)+58.5", "2+", "rm -rf", "2;3", "5!", "1/0"].map(worked), [441, 15588, 21, .18, 100.5, null, null, null, 120, null]);
  assert.deepEqual([shownAs(441), shownAs(480 / 7), shownAs(.1 + .2), shownAs(1e21)], ["441", "68.5714285", "0.3", "1e+21"]);
  assert.deepEqual(filled({ a: ["{result} on {date}"], b: "{other}" }, { result: "441", date: "today" }), { a: ["441 on today"], b: "{other}" });
});
test("digits come from what was proven, and one chance proof does not count", () => {
  const got = digitsOf(calc, calc.data.elements), name = c => calc.data.elements.find(e => e.k === got.get(c)).name;
  assert.deepEqual([..."0123456789."].map(name), ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Decimal separator"]);
  // The same without names that say a digit: only what was proven is known, and "Square" (5, 25) is no 5.
  const blind = calc.data.elements.map(e => ({ ...e, name: `~${e.k}` })), only = digitsOf(calc, blind);
  assert.equal(only.get("2"), k("Two")); assert.equal(only.get("7"), k("Seven")); assert.notEqual(only.get("5"), k("Square"));
});
test("what is put together from proven controls is from the manual; one that failed when it was tried is not", () => {
  const part = (...names) => ({ use: [], plan: { steps: names.map(n => ({ press: k(n) })), check: { text: "1" } } });
  assert.deepEqual(follows(part("Eight", "Multiply by", "Four", "Divide by", "Two", "Equals"), calc, calc.data.elements).map(f => f.name).sort(), ["Divide two numbers", "Multiply two numbers"]);
  assert.deepEqual(follows(part("Eight", "Percent"), calc, calc.data.elements), []);
  assert.ok(shaky(calc).has(k("Percent")) && !shaky(calc).has(k("Equals")));
  assert.deepEqual(forgotten("18 % of 2,450", [{ other: { task: "2450 * 18 / 100" }, plan: { name: "x", steps: [], check: { opens: "" } } }]), []);
});
