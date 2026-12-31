// Exams: the right end is worked out here, never said by the model; the end is read in the window; an answer that was typed in, a window that cannot be read
// and an exam that could prove nothing never count as passed.
import assert from "node:assert/strict";
import test from "node:test";
import { endOf, endText, judgeExam, madeExams, numbersIn, useless } from "../dist/index.js";

const end = r => { const e = endOf(r); return e && endText(e); };
const shows = (...lines) => lines.map(([role, name, value]) => ({ role, name, ...(value ? { value } : {}) }));
const calc = n => shows(["text", `Display is ${n}`], ["button", "Two"]);
const run = (right, after, did = [{ press: "Two" }], before = calc("0")) => judgeExam({ right: [right].flat() }, { before, after, did });

test("each right end is worked out by program", () => {
  for (const [r, want] of [[{ sum: "2450*18%" }, "441"], [{ sum: "(2+3)*4" }, "20"], [{ sum: "2+3*4" }, "14"], [{ sum: "sqrt(sin(30)^2+cos(60)^2)", degrees: true }, "0.7071067812"], [{ sum: "7!/5!" }, "42"],
    [{ bits: "B7 AND 3C", in: 16, shown: 10 }, "52"], [{ bits: "B7 AND 3C", in: 16, shown: 2 }, "110100"], [{ bits: "B7 AND 3C LSH 2", in: 16, shown: 16 }, "D0"],
    [{ days: ["2026-12-31", "2027-03-01"] }, "60"], [{ date: "2026-12-31", add: 100 }, "2027-04-10"], [{ convert: 26.2, from: "mi", to: "km" }, "42.1648128"], [{ convert: 100, from: "F", to: "°C" }, "37.77777778"]]) assert.equal(end(r), want, JSON.stringify(r));
  for (const r of [{ sum: "about 5" }, { bits: "G7 AND 3C", in: 16, shown: 2 }, { days: ["2026-02-30", "2026-03-01"] }, { convert: 5, from: "mi", to: "kg" }, { sum: "sin(3+4)", degrees: true }]) assert.equal(endOf(r), null, JSON.stringify(r));
});

test("numbers are read as programs write them", () => {
  for (const [text, want] of [["Display is 1,234,567.5", 1234567.5], ["Anzeige ist 1.234.567,5", 1234567.5], ["42,16", 42.16], ["1,234", 1234], ["1 234 567", 1234567], ["−40 °C", -40], ["2 + 3 = 5", 5], ["显示为 441", 441], ["１２", 12]]) assert.equal(numbersIn(text)[0]?.v, want, text);
});

test("the end is read in the window: right, rounded, wrong, in several places", () => {
  assert.equal(run({ sum: "2450*18%" }, calc("441")).state, "right");
  assert.equal(run({ convert: 26.2, from: "mi", to: "km" }, shows(["edit", "Output", "42.16"])).state, "right");
  assert.equal(run({ convert: 26.2, from: "mi", to: "km" }, shows(["edit", "Output", "42"])).state, "wrong", "rounded to nothing");
  assert.equal(run({ date: "2026-12-31", add: 100 }, shows(["text", "Saturday, April 10, 2027"])).state, "right");
  assert.equal(run({ date: "2026-12-31", add: 100 }, shows(["text", "2027年4月10日"])).state, "right");
  assert.equal(run({ date: "2026-12-31", add: 100 }, shows(["text", "2027-04-11"])).state, "wrong");
  assert.equal(run({ bits: "B7 AND 3C", in: 16, shown: 2 }, shows(["text", "BIN 0011 0100"])).state, "right");
  const both = run([{ bits: "B7 AND 3C", in: 16, shown: 10 }, { bits: "B7 AND 3C", in: 16, shown: 2 }], shows(["text", "DEC 52"], ["text", "BIN 0011 0101"]));
  assert.equal(both.state, "wrong"); assert.deepEqual(both.want, ["52", "110100"]);
  const wrong = run({ sum: "2450*18%" }, calc("0.18"));
  assert.equal(wrong.state, "wrong"); assert.match(wrong.got[0], /0\.18/);
});

test("what proves nothing is never right", () => {
  assert.equal(judgeExam({ right: [{ sum: "2450*18%" }] }, { before: calc("0"), after: null, did: [{ press: "Two" }] }).state, "unclear", "not readable");
  assert.equal(run({ sum: "2450*18%" }, []).state, "unclear", "empty");
  assert.equal(run({ sum: "2450*18%" }, calc("441"), []).state, "unclear", "nothing done");
  assert.notEqual(run({ sum: "3+4" }, shows(["button", "7"], ["list item", "7"], ["text", "Display is 0"])).state, "right", "a button that is called so");
  assert.equal(run({ sum: "3+4" }, shows(["list item", "3 + 4 = 7"])).state, "right", "a line of the history");
  assert.notEqual(run({ sum: "2450*18%" }, calc("441"), [{ press: "Two" }], calc("441")).state, "right", "it stood there before");
  assert.match(run({ sum: "2450*18%" }, calc("441"), [{ type: "441" }]).why, /typed/);
  assert.match(run({ sum: "2450*18%" }, calc("441"), [{ press: "Four" }, { press: "Four" }, { press: "One" }]).why, /typed/);
  assert.equal(run({ sum: "2450*18%" }, calc("441"), [{ press: "Two" }, { press: "Four" }, { press: "Five" }, { press: "Zero" }, { press: "Multiply by" }, { press: "One" }, { press: "Eight" }, { press: "Percent" }]).state, "right");
  assert.equal(run({ back: true }, calc("0")).state, "unclear", "nobody saw it changed");
  assert.equal(judgeExam({ right: [{ back: true }] }, { before: calc("5"), after: calc("5"), did: [{ press: "Swap" }, { press: "Swap" }], changed: true }).state, "right");
  assert.equal(judgeExam({ right: [{ back: true }] }, { before: calc("5"), after: calc("6"), did: [{ press: "Swap" }], changed: true }).state, "wrong");
});

test("an exam that can show nothing is not taken, and the page says why", () => {
  const x = (en, right, more = {}) => ({ page: "P", task: { en }, right: [right].flat(), uses: ["Percent"], ...more });
  assert.equal(useless(x("What is 18 % of 2450?", { sum: "2450*18%" }, { wrong: ["18/2450"] })), null);
  assert.match(useless(x("Show 441", { sum: "441" })), /stands in the task/);
  assert.match(useless(x("5 minus 4", { sum: "5-4" })), /by itself/);
  assert.match(useless(x("2 and 2", { sum: "2+2" }, { wrong: ["2*2"] })), /same/);
  const pages = ["A", "B", "C", "D", "E"].map(page => ({ page, functions: [{ name: "Percent" }, { name: "Pay", kind: "yours" }] }));
  const m = madeExams('Here: {"exams":[{"page":"a","task":{"en":"What is 18 % of 2450?","zh":"2450的18%是多少？"},"uses":["percent"],"right":[{"sum":"2450*18%"}]},{"page":"B","none":"only colours"},{"page":"C","task":{"en":"Pay 20"},"uses":["Pay"],"right":[{"text":"paid"}]},{"page":"D","task":{"en":"What is 3 times 7?"},"uses":["Percent"],"right":[{"answer":21}]}]}', pages);
  assert.deepEqual(m.exams.map(e => [e.page, e.uses[0]]), [["A", "Percent"]]);
  assert.deepEqual(m.none.map(n => n.page), ["B", "C", "D", "E"]);
  assert.equal(madeExams("no idea", pages).none.length, 5);
});
