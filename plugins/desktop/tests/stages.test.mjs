// A task of several parts goes in stages: planned before anything is done, each one looked at by somebody else than who did it, and only then the next. What is simple costs not one call more.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { byCode, opensOnly, panel, simple } from "../dist/index.js";
import { act, fakeNeeds, setup, skip } from "./support/session.mjs";

const GOAL = "Find out how many parts the drawing has, write the number into a new note, and then write below it who made the drawing";
const words = m => m.map(x => typeof x.content === "string" ? x.content : (x.content ?? []).map(c => c.text ?? "").join("")).join("\n");
// As a model writes it: a line for each stage.
const planned = stages => ({ plan: "A note with the number and the name. Notepad: what is typed could land elsewhere. I take Notepad.", stages });
const plan = (...stages) => () => ({ name: "stages", arguments: planned(stages) }), begin = (actions, ...stages) => () => act("Open Notepad", actions, planned(stages));
const says = (verdict, saw, next = "") => () => ({ text: JSON.stringify({ think: "I read it", saw, verdict, next }) });
const types = (text, more) => () => act(`Write ${text}`, [{ type: "type", text }], more), opens = more => () => act("Open Notepad", [{ type: "open", app: "notepad" }], more), done = () => ({ name: "done", arguments: { status: "done", summary: "Both are written." } });
async function run(t, script, { goal = GOAL, until = x => ["done", "failed", "stopped"].includes(x.state), ...more } = {}) {
  const heard = [], tools = [], env = await setup(t, script.map(s => m => { heard.push(words(m)); return s(m); }), more), { taskId } = await env.start(goal);
  await env.click("grant", "allow"); const task = await env.until(taskId, until, 20_000);
  return { env, taskId, heard, task, tools: env.model.state.sent.map(p => (p.tools ?? []).map(x => x.name)), stages: () => task.trail.steps.filter(s => s.stage).map(s => [s.words, s.state, s.saw ?? s.failed]) };
}
describe("stages", { concurrency: 4, skip }, () => {
  test("planned first; what was done wrong is done in another way; the next begins only when somebody else saw that it is right", async t => {
    let list; const live = {}, anna = () => act("Write Anna", [{ type: "type", text: "Anna" }], { stage: 2 });
    const r = await run(t, [begin([{ type: "open", app: "notepad" }], "The number | it stands there", "The name | it stands there"), types("seven", { stage: 1 }), anna, says("wrong", "seven stands there, the drawing has eight", "count them again"), types("eight", { stage: 1 }), anna, says("right", "eight stands in the note"),
      async () => { list = panel(await live.task(), "choosing", "en").steps; return done(); }, says("right", "eight and Anna stand there")], { opened: x => { live.task = async () => x.record; } });
    assert.equal(r.task.state, "done", r.task.reason); assert.equal(r.heard.length, 9);
    assert.ok(r.env.model.state.sent[0].tools.find(x => x.name === "act").parameters.required.includes("stages"), "nothing is done before it is planned");
    assert.match(r.heard[1], /planned\. Stage 1 of 2: The number[\s\S]*This step: completed/);
    // Who judges gets what PKM saw, and none of the talk.
    assert.match(r.heard[3], /You check the work of somebody/); assert.match(r.heard[3], /TO JUDGE: only this stage: The number/); assert.match(r.heard[3], /whether the step went through:\n- Open Notepad: completed\n- Write seven: completed/); assert.deepEqual(r.tools[3], []);
    assert.match(r.heard[4], /not done yet: [^.]*\. NOT RIGHT\. PKM looked at “The number”: seven stands there, the drawing has eight[\s\S]*Tried in this stage:[\s\S]*- Write seven: completed[\s\S]*count them again/);
    assert.match(r.heard[7], /Stage “The number” passed: eight stands in the note\. Stage 2 of 2: The name[\s\S]*This step: completed/); assert.match(r.heard[8], /TO JUDGE: the whole task/);
    assert.deepEqual(r.stages(), [["The number", "done", "eight stands in the note"], ["The name", "done", "eight and Anna stand there"]]);
    assert.deepEqual([r.task.stages.plans, r.task.stages.reviews, r.task.stages.refused, r.task.steps.filter(s => s.intent === "Write Anna").length], [1, 3, 1, 1], "the step for the next stage waited for it");
    // What is over is one line with what was seen; only the steps of the present stage are there.
    assert.deepEqual(list.filter(s => s.state !== "waits").map(s => [s.state, s.text, !!s.inner]), [["done", "The number: eight stands in the note", false], ["now", "The name", false], ["done", "Write Anna", true]]);
  });
  test("a simple task: no stages are offered, and not one call more", async t => {
    const r = await run(t, [opens(), types("hello"), done], { goal: "Open Notepad and write hello" });
    assert.deepEqual([r.task.state, r.heard.length, r.task.stages], ["done", 3, undefined]); assert.ok(r.env.model.state.sent.every(p => !/"plan"|"reached"/.test(JSON.stringify(p.tools))));
    const own = await run(t, [begin([{ type: "open", app: "notepad" }]), types("hello"), done]);
    assert.deepEqual([own.task.state, own.heard.length, own.task.stages, own.task.steps.length], ["done", 3, undefined, 2], "it looked like more, and it said itself that it is simple");
    for (const [goal, is] of [["Open Notepad and write hello", true], ["打开记事本，写上你好", true], [GOAL, false], ["Turn C:\\x\\a.jpg to the right and save it as C:\\x\\b.png", false], ["Read three offers, find the cheapest, save its name, then move the file", false]]) assert.equal(simple(goal), is, goal);
  });
  test("a file that has to be there is looked for by the program: no model is asked, and its word does not count", async t => {
    const r = await run(t, [plan("The parts are counted | it shows note.txt", "note.txt is saved | the file is there", "The name | it stands there"), types("eight"), types("x", { stage: 2 }), says("right", "the dialog shows note.txt"), types("Anna", { stage: 3 }), () => ({ name: "done", arguments: { status: "failed", summary: "no" } })], { goal: "Find out how many parts the drawing has, and then save the number in the file C:\\nowhere\\note.txt, and nothing else", until: x => x.request || x.endedAt });
    assert.match(r.heard[3], /Files, as Windows says:\n- there is no file C:\\nowhere\\note\.txt/, "his files are looked at in each stage");
    assert.match(r.heard[5], /NOT RIGHT\. PKM looked at “note\.txt is saved”: there is no file C:\\nowhere\\note\.txt/); assert.deepEqual([r.task.stages.reviews, r.task.stages.byCode], [1, 1], "an earlier stage that only names the file is not judged by it");
    assert.equal(byCode({ file: "a" }, { files: [{ path: "a", there: true, line: "a: 3 bytes" }] }), null, "that it is there says not that it is right");
    for (const [what, is] of [["Picture opened in an image program", true], ["Open parts.zip and see list.txt", true], ["Folder is open in File Explorer and the three text files are listed", true], ["Offers read and compared", false], ["Open list in Notepad, change 40 to 45, save and close", false], ["Save as dialog open with a new file name", false], ["Photo rotated in the open editor", false]]) assert.equal(opensOnly(what), is, what);
  });
  test("three times wrong: he is asked; his words are in the new plan, and what passed stays", async t => {
    const needs = fakeNeeds(), bad = [done, says("wrong", "x is no name")];
    const r = await run(t, [plan("The number | it stands there", "The name | it stands there"), types("eight", { stage: 1 }), types("x", { stage: 2 }), says("right", "eight stands there"), ...bad, ...bad, ...bad, plan("The name as he says it | it stands there"), types("Anna", { stage: 2 }), done, says("right", "eight and Anna stand there")], { needs, until: x => x.request });
    assert.match(r.task.request.question, /^“The name” did not come out right/); assert.deepEqual(r.task.request.choices, ["Try another way", "Take it as it is", "Stop"]); assert.equal(r.task.request.lines[0], "x is no name");
    await r.env.host.callTool("pkm.desktop", "desktop_task_steer", { taskId: r.taskId, message: "It was Anna" });
    const end = await r.env.until(r.taskId, x => x.endedAt, 20_000); assert.equal(end.state, "done", end.reason);
    assert.match(r.heard[10], /“It was Anna”\. That counts more than the plan\. Plan now/);
    // What was wrong is not right because the new plan does not speak of it.
    assert.match(r.heard[11], /Found wrong before, and not seen right since: The name: x is no name/); assert.match(r.heard[13], /never seen right since[^\n]*\n- The name: x is no name/);
    assert.deepEqual(end.trail.steps.filter(s => s.stage).map(s => [s.words, s.state, s.saw]), [["The number", "done", "eight stands there"], ["The name as he says it", "done", "eight and Anna stand there"]]);
  });
  test("what is a matter of taste he looks at himself, and what he says in the middle plans the rest anew", async t => {
    let mine; const needs = fakeNeeds();
    const r = await run(t, [plan("The number | it stands there | user", "The name | it stands there"), types("eight", { stage: 1 }), types("Anna", { stage: 2 }), says("right", "eight stands there"), () => { mine.tells({ text: "Write her name in capitals" }); return act("Look at it", [{ type: "wait", seconds: 1 }], { stage: 2 }); }, types("ANNA"), plan("The name in capitals | it stands there"), types("ANNA", { done: "Both are there." }), says("right", "eight and ANNA")], { needs, opened: x => { mine = x; }, until: x => x.request });
    assert.match(r.task.request.question, /^“The number” is done\. Is it as you want it\?/); assert.ok(r.task.request.userOnly); mine.answer(r.task.request.id, "text", "Yes, go on", "user:screen");
    const end = await r.env.until(r.taskId, x => x.endedAt, 20_000); assert.equal(end.state, "done", end.reason);
    assert.match(r.heard[5], /The user said: “Write her name in capitals”\. That counts more than the plan/); assert.match(r.heard[6], /not done: the user said something new\. Plan first/);
    assert.equal(end.steps.filter(s => /ANNA/.test(s.intent)).length, 1, "nothing was done before it was planned"); assert.match(r.heard[8], /The user said since:\n- “Write her name in capitals”/);
  });
  test("a simple task that becomes more by what he says is planned from there", async t => {
    let mine;
    const r = await run(t, [opens(), () => { mine.tells({ text: "And then find out who made the drawing, write the name below it, and save it as C:\\notes\\a.txt" }); return types("hello")(); }, begin([{ type: "type", text: "Anna" }], "The name | it stands there", "a.txt is saved | the file is there"), () => ({ name: "done", arguments: { status: "failed", summary: "no" } })], { goal: "Open Notepad and write hello", opened: x => { mine = x; }, until: x => x.trail?.steps.length || x.endedAt });
    const acts = r.env.model.state.sent.map(p => p.tools.find(x => x.name === "act")?.parameters.required.includes("stages")); assert.deepEqual(acts.slice(0, 3), [false, false, true]); assert.deepEqual(r.stages().map(s => s[0]), ["The name", "a.txt is saved"]);
  });
  test("a program wrote into a file that had to stay as it is: it is put back at once, the model hears how it came about, and the end says it", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-kept-")), real = path.join(dir, "note.txt"), file = "C:\\x\\note.txt"; t.after(() => fs.rmSync(dir, { recursive: true, force: true })); fs.writeFileSync(real, "as it was");
    // The fake desktop has no C:\: the helper keeps and puts back a file of this computer in its place.
    const wrap = l => new Proxy(l, { get: (o, k) => k !== "request" ? typeof o[k] === "function" ? o[k].bind(o) : o[k] : (m, p, ms) => /^file\./.test(m) && p.path === file ? o.request(m, { ...p, path: real }, ms) : o.request(m, p, ms) });
    const r = await run(t, [plan("The number is counted | it is known", "The name is written | it stands there"), () => { fs.writeFileSync(real, "turned"); return types("eight")(); }, types("Anna", { stage: 2 }), types("nine"), types("Anna", { stage: 2 }), says("right", "eight"), done, says("right", "both stand there")], { goal: `Count the lines of ${file}, write the number into a new note, and then who wrote it. Leave note.txt as it is.`, wrap, until: x => x.endedAt });
    assert.equal(fs.readFileSync(real, "utf8"), "as it was"); assert.ok(r.heard.some(h => /note\.txt had to stay as it is, and a step changed it\. PKM put it back/.test(h)));
    assert.equal(r.task.state, "done", r.task.reason); assert.match(r.task.result.summary, /note\.txt was changed by a program on the way; PKM put it back as it was\./);
  });
  test("a file that had to stay as it is was changed: he hears it at once and once, and the end says it", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-kept-")), file = "C:\\x\\note.txt"; t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    // The fake desktop has no C:\: what Windows says of the file stands in for it.
    let at = 1000; const needs = fakeNeeds(), wrap = l => new Proxy(l, { get: (o, k) => k !== "request" ? typeof o[k] === "function" ? o[k].bind(o) : o[k] : (m, p, ms) => m === "file.look" ? Promise.resolve(p.path === file ? { size: 5, modified: at } : null) : o.request(m, p, ms) });
    const r = await run(t, [plan("The number is counted | it is known", "The name is written | it stands there"), () => { at = Date.now() + 1000; return types("eight")(); }, types("Anna", { stage: 2 }), says("right", "eight"), done, says("right", "both stand there")], { goal: `Count the lines of ${file}, write the number into a new note, and then who wrote it. Leave note.txt as it is.`, needs, wrap, until: x => x.request || x.endedAt });
    assert.match(r.heard[0], /C:\\x\\note\.txt: has to stay as it is\. Some programs write into what they have open at once/); assert.match(r.task.request.question, /^note\.txt had to stay as it is, but it was changed/);
    await r.env.helper().request("sim.physical", { kind: "card", card: r.task.request.id, button: "choice-0" });
    const end = await r.env.until(r.taskId, x => x.endedAt, 20_000); assert.deepEqual([end.state, end.result.status], ["done", "partly"]); assert.match(end.result.summary, /Changed, though it had to stay as it is: C:\\x\\note\.txt/);
  });
  test("a stage done by an Action of his: no step of the model, its own run is the proof", async t => {
    const calls = [], found = { name: "count_parts", state: "ready", when: "count the parts of a drawing", inputs: { file: {} } };
    const r = await run(t, [plan('The number | it is known | by: count_parts {"file": "a.step"}', "The note | it stands there"), says("right", "8 parts"), types("eight"), done, says("right", "eight stands there")], { stubs: { "pkm.workflows": { "automations.find": () => ({ found: [found] }), "automations.cards": () => ({ cards: [{ name: "count_parts", kind: "action", card: { title: { en: "Count parts" } } }] }), "automations.call": p => { calls.push(p); return { status: "done", run: "r1", summary: "8 parts" }; } } } });
    assert.equal(r.task.state, "done", r.task.reason); assert.match(r.heard[0], /Ready ways for a stage[\s\S]*count_parts \(action\)/); assert.deepEqual(calls.map(c => [c.name, c.inputs]), [["count_parts", { file: "a.step" }]]);
    assert.match(r.heard[1], /PKM's own run: 8 parts/); assert.match(r.heard[2], /PKM did “The number” with count_parts: 8 parts\. Stage “The number” passed/);
    const [one] = r.task.trail.steps; assert.deepEqual([one.how, one.name, one.run, one.state], ["action", "Count parts", "r1", "done"]);
  });
  test("a stage done by what stands proven in a manual: its parts stand under it, and the task goes on after it", async t => {
    const heard = [], env = await setup(t, [m => { heard.push(words(m)); return begin([], `Both shapes | a red rectangle, a blue line below it | by: ${/^(\S+): what stands proven in the User manual of Paint/m.exec(words(m))[1]}`, "The number | it stands in a note")(); },
      () => ({ text: JSON.stringify({ parts: [{ name: "Red rectangle", do: "shapes/draw-a-rectangle-shape", at: [[[.25, .2], [.75, .5]]], colour: "red", shape: "rectangle" }, { name: "Blue line below the rectangle", do: "shapes/draw-a-straight-line", at: [[[.25, .7], [.75, .7]]], colour: "blue", shape: "line" }] }) }),
      m => { heard.push(words(m)); return says("right", "both are on the paper")(); }, m => { heard.push(words(m)); return act("Write two", [{ type: "open", app: "notepad" }, { type: "type", text: "two" }], { stage: 2 }); }, done, says("right", "the shapes and the number")]), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/mspaint/_data");
    fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(new URL("./fixtures/paint-2026-12-30.json", import.meta.url), path.join(dir, "desktop.json"));
    const { taskId } = await env.start("Put a red rectangle and below it a blue line onto an empty sheet, and then note somewhere how many shapes there are"); await env.helper().request("sim.scene", { show: "basics", real: true }); await env.click("grant", "allow");
    const r = await env.until(taskId, x => x.endedAt || x.request, 20_000); assert.equal(r.state, "done", r.reason);
    assert.match(heard[1], /PKM's own run: Red rectangle: [\s\S]*Blue line below the rectangle/); assert.match(heard[2], /PKM did “Both shapes” with [\s\S]*passed: both are on the paper\. Stage 2 of 2/);
    const [one] = r.trail.steps, of = r.trail.steps.filter(s => s.under === one.id); assert.deepEqual(of.map(s => [s.how, s.state]), [["action", "done"], ["action", "done"]]); assert.deepEqual([one.state, r.steps.filter(s => s.intent === "Write two").length], ["done", 1]);
  });
  test("a long stage is looked at on the way, and a task that turns out to be long is planned after all", async t => {
    const many = [opens(), ...Array.from({ length: 7 }, (_, i) => types(`line ${i}. `))], ends = () => ({ name: "done", arguments: { status: "failed", summary: "no" } });
    const [late, long] = await Promise.all([run(t, [...many, types("more"), types("and more"), ends], { goal: "Write some lines" }), run(t, [plan("All lines | it stands there", "The name | it stands there"), ...many, says("wrong", "line 3 stands there twice"), ends], { until: x => x.request || x.endedAt })]);
    assert.match(late.heard[10], /This is no simple task any more/); assert.ok([10, 9].map(i => late.env.model.state.sent[i].tools.find(x => x.name === "act").parameters.required[0] === "plan").join() === "true,false");
    assert.match(long.heard[9], /still being worked on/); assert.match(long.heard[10], /NOT RIGHT on the way\. PKM looked at “All lines”: line 3 stands there twice/);
  });
});
