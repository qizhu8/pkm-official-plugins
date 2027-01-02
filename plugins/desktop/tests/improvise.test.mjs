// A task nobody did before: where PKM's own way ends, a model goes on with what was tried; and "it cannot be done" is no end before another way was thought of.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { filesKept, filesMeant, replacing } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";

const fails = summary => () => ({ name: "done", arguments: { status: "failed", summary } }), done = () => ({ name: "done", arguments: { status: "done", summary: "It is written." } });
const words = m => m.map(x => typeof x.content === "string" ? x.content : (x.content ?? []).map(c => c.text ?? "").join("")).join("\n");
async function run(t, script, state, timing = { back: 2 }) {
  const heard = [], env = await setup(t, script.map(s => m => { heard.push(words(m)); return s(m); }), { timing }), { taskId } = await env.start("Find out how many parts the drawing has and tell me");
  await env.click("grant", "allow"); const task = await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 20_000); assert.equal(task.state, state, task.reason); return { task, heard };
}
describe("improvising", { concurrency: 3, skip }, () => {
  test("it says that it cannot: what was tried is put together, it takes another way, and that one works", async t => {
    const { heard, task } = await run(t, [() => act("Open Notepad", [{ type: "open", app: "notepad" }]), fails("There is no such button."), () => act("Write it instead", [{ type: "type", text: "three" }]), done, done, done], "done");
    assert.match(heard[2], /NOT ENDED YET \(There is no such button\.\)/); assert.match(heard[2], /Tried so far:\n- Open Notepad: completed/); assert.match(heard[2], /really DIFFERENT/); assert.ok(task.steps.length > 1);
  });
  test("an empty answer of the model is no end: it is asked again, and nothing was done by it", async t => {
    let empty = 2; const { task } = await run(t, [() => act("Open Notepad", [{ type: "open", app: "notepad" }]), () => { if (empty-- > 0) throw new Error("protocol: The model returned an empty response."); return act("Write it", [{ type: "type", text: "three" }]); }, done, done], "done");
    assert.deepEqual(task.steps.map(s => s.intent), ["Open Notepad", "Write it"]);
  });
  test("no way is left: after two other tries it may say so, and it does not go on for ever", async t => {
    const { heard } = await run(t, Array.from({ length: 6 }, (_, i) => fails(`Not possible ${i}.`)), "failed"); assert.equal(heard.length, 3);
  });
});
test("files that have to be there in the end are read from the task's own words, and only those", () => {
  for (const [goal, want] of [["Save a text file C:\\x\\new\\day.txt with the weekday in it", ["C:\\x\\new\\day.txt"]], ["In the folder C:\\x\\new are three files. Find the one with harbour, and rename that file to found.txt. Change nothing else.", ["C:\\x\\new\\found.txt"]],
    ["Open C:\\My Docs\\a b.txt and save it as C:\\My Docs\\c d.pdf", ["C:\\My Docs\\c d.pdf"]], ["把图保存到 D:\\图\\房子.png", ["D:\\图\\房子.png"]], ["Read C:\\x\\a.txt and tell me what is in it", []], ["Delete C:\\x\\a.txt", []], ["Write a letter to Anna", []]]) assert.deepEqual(filesMeant(goal), want, goal);
});
test("a whole path takes the place of what stood in the field, and never of a line in a text", () => {
  const into = (role, text, at = { element: "e1" }) => replacing([{ type: "click", ...at }, { type: "type", text }], () => role)[0].type;
  assert.deepEqual([into("edit", "C:\\x\\a.txt"), into("combo box", "C:\\x\\a.txt"), into("document", "C:\\x\\a.txt"), into("edit", "Anna"), into(undefined, "C:\\x\\a.txt", { name: "File name:" })], ["triple_click", "triple_click", "click", "click", "triple_click"]);
});
test("files that have to stay as they are, read from his own words, and only those", () => {
  for (const [goal, want] of [["Turn the picture C:\\x\\a.jpg to the right and save the result as C:\\x\\b.png. Leave a.jpg as it is.", ["C:\\x\\a.jpg"]], ["Save C:\\x\\a.txt as C:\\x\\b.txt. Do not change a.txt", ["C:\\x\\a.txt"]], ["把 D:\\图\\a.jpg 转一下，存成 D:\\图\\b.png。a.jpg 不要改", ["D:\\图\\a.jpg"]],
    ["In C:\\x\\a.txt change 40 to 45. Leave everything else as it is.", []], ["Open C:\\x\\a.txt and keep the window open", []]]) assert.deepEqual(filesKept(goal), want, goal);
});
