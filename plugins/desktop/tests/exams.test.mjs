// Exams inside the run that learns a program, on the fake Calculator: the task comes from a scripted model, the runner is the real one, and what stands in the
// window at the end decides. A model that misunderstands a key, or that types the answer itself, does not pass.
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";
import { examPages, examsOf } from "../dist/index.js";
import { learn, names } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const DIGITS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"], SAYS = { ...Object.fromEntries(DIGITS.map((d, i) => [d, `append ${i}`])), Plus: "x+y", Minus: "x-y", "Multiply by": "x*y", "Divide by": "x/y", Equals: "total", Clear: "clear", Square: "x^2", Factorial: "fact(x)" };
const all = m => m.map(x => typeof x.content === "string" ? x.content : "").join("\n"), json = v => ({ text: JSON.stringify(v) });
/** `press`: per task what the model wants to be pressed, by the names of the keys. */
function model(exams, press) {
  const seen = { asked: [], split: [] }, name = names(SAYS, { "Enter numbers": DIGITS })[0];
  const script = Array.from({ length: 90 }, () => m => {
    const said = all(m);
    if (/You write small exams/.test(said)) { seen.asked.push(said); return json({ exams: [{ page: "Calculator", ...exams[seen.asked.length - 1] }] }); }
    if (/You divide a task/.test(said)) {
      const goal = /The task: (.+)/.exec(said)[1], k = new Map([...said.matchAll(/^(k\d+) [a-z ]+ "([^"]+)"/gm)].map(x => [x[2], x[1]])), p = Object.entries(press).find(([g]) => goal.startsWith(g))[1];
      seen.split.push(goal);
      return json({ parts: [{ name: "Work it out", steps: p.keys.map(n => ({ press: k.get(n) })), check: { text: p.is } }] });
    }
    return name(m);
  });
  return { seen, script };
}
const run = async (t, exams, press) => { const { seen, script } = model(exams, press), env = await learn(t, "Calculator", script, { scene: { calc: true, sci: true }, limit: 1, quick: true, ms: 100_000 }); return { ...env, seen, exam: env.s.exams?.[0], log: JSON.parse(/\{"id":[\s\S]*\}\s*$/.exec((await env.call("learn.copy")).text)[0]).log.filter(l => /exam/.test(l.what)) }; };
const SEVEN = { task: { en: "What is 7! divided by 5!?" }, uses: ["Factorial", "Divide by"], right: [{ sum: "7!/5!" }], wrong: ["7/5"] };

test("pages of a program that was really explored: what a list entry leads to is a page, what stands in the window is one, menus are", () => {
  const book = n => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}-explored.json`, import.meta.url), "utf8")), calc = examPages(book("calculatorapp")), note = examPages(book("notepad"));
  assert.deepEqual(calc.map(p => p.page), ["Calculator", "Scientific Calculator"]);
  assert.ok(calc[1].functions.some(f => f.name === "Factorial of 5") && calc[1].functions.some(f => f.name === "Enter a number"), "digits are needed there, too");
  assert.deepEqual(note.map(p => p.page), ["Notepad", "Edit", "View"]);
});

describe("in the run that learns", { concurrency: 4 }, () => {
test("a page is passed when the right number stands in the window", { skip, timeout: 120_000 }, async t => {
  const e = await run(t, [SEVEN], { "What is 7!": { keys: ["Seven", "Factorial", "Divide by", "Five", "Factorial", "Equals"], is: "=7!/5!" } });
  assert.deepEqual([e.exam?.state, e.exam?.want, e.exam?.got], ["right", ["42"], ["42"]], JSON.stringify(e.log));
  assert.equal(e.seen.asked.length, 1, "one question for all pages");
});
test("a misunderstood key fails; one more with other values, and that is what counts", { skip, timeout: 120_000 }, async t => {
  const e = await run(t, [SEVEN, { task: { en: "What is 6! divided by 4!?" }, uses: ["Factorial"], right: [{ sum: "6!/4!" }] }], { "What is 7!": { keys: ["Seven", "Square", "Divide by", "Five", "Square", "Equals"], is: "=7!/5!" }, "What is 6!": { keys: ["Six", "Factorial", "Divide by", "Four", "Factorial", "Equals"], is: "=6!/4!" } });
  assert.equal(e.log.filter(l => l.what === "exam")[0].state, "wrong", JSON.stringify(e.log));
  assert.deepEqual([e.exam.state, e.exam.want], ["right", ["30"]]);
  assert.match(e.seen.asked[1], /had already, choose other values.*7! divided by 5!/);
});
test("the answer typed in by the model is no pass, twice", { skip, timeout: 120_000 }, async t => {
  const e = await run(t, [SEVEN, SEVEN], { "What is 7!": { keys: ["Four", "Two"], is: "=7!/5!" } });
  assert.equal(e.exam.state, "wrong", JSON.stringify(e.log)); assert.match(e.exam.why, /typed, not worked out/);
});
test("a page nothing can be checked on has no exam, and says so", { skip, timeout: 120_000 }, async t => {
  const e = await run(t, [{ none: "It only shows colours." }], {});
  assert.deepEqual(e.s.exams, []); assert.match(e.log.find(l => l.what === "no exam").why, /colours/); assert.equal(e.s.state, "done");
});
});
