// A task whose way is given (src/ways.ts, helper core/ways.rs): the program refuses every other way, counts it, and says what was really sent. The model
// here tries what a model tries.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { byNames, readWays, toolsFor, wayLine } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const call = (name, args) => () => ({ name, arguments: args }), done = summary => call("done", { status: "done", summary });
async function begin(t, script, { goal, scene, lang, wrap, ...more }) {
  const env = await setup(t, script, { ...(lang ? { lang } : {}), ...(wrap ? { wrap } : {}) }), { taskId } = await env.start(goal, more);
  if (scene) await env.helper().request("sim.scene", scene);
  for (let i = 0; i < 200 && (await env.helper().request("sim.state")).overlay.card?.card !== "grant"; i++) await new Promise(r => setTimeout(r, 15));
  const card = (await env.helper().request("sim.state")).overlay.card;
  await env.click("grant", "allow");
  const status = async () => { const r = await env.host.callTool("pkm.desktop", "desktop_task_status", { taskId }); return r.content ? JSON.parse(r.content[0].text) : r; };
  return { ...env, taskId, card, status, log: async () => (await env.helper().request("sim.state")).log, over: () => env.until(taskId, x => x.endedAt || x.state === "confirm", 30_000) };
}
const typed = log => log.filter(l => /^(typed|keys)/.test(l));

describe("the forced way", { concurrency: 4 }, () => {
test("only the mouse: it draws in Paint; typing is refused before anything is sent, and the end says what was", { skip }, async t => {
  const env = await begin(t, [
    () => act("Look at the shapes", [{ type: "click", name: "Shapes" }]),
    () => act("Try a shortcut", [{ type: "click", name: "Shapes" }, { type: "keypress", keys: ["CTRL", "A"] }]),
    call("draw", { intent: "Draw both", shapes: [{ circle: [30, 50, 30] }, { square: [70, 50, 50], filled: "red" }], tools: { pen: "Pencil", fill: "Fill" }, done: "Drawn." })],
  { goal: "Draw a circle and a square with the mouse", apps: ["mspaint.exe"], ways: ["mouse"], scene: { show: "basics" } }), end = await env.over(), { ways } = await env.status();
  assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}`);
  assert.match(JSON.stringify(env.card.rows), /Only with the mouse\. PKM refuses any other way/);
  assert.deepEqual([ways.only, ways.refused, ways.sent.keys, ways.sent.characters, ways.sent.opened, typed(await env.log())], [["mouse"], { mouse: 0, keys: 1, names: 0, api: 0 }, 0, 0, 0, []]);
  assert.ok(ways.sent.clicks >= 4 && ways.sent.moves > 200 && ways.startedOrBroughtToTheFront >= 1, JSON.stringify(ways));
  assert.match(end.result.summary, /^Drawn\.\n\nOnly with the mouse: \d+ clicks, [\d,]+ movements\. Other ways refused: 1 × keyboard\.$/);
  const seen = env.model.state.seen.join("\n");
  assert.match(seen, /keypress goes by keys, and this task may only be done by mouse\. Nothing of this step was done/);
});

test("only names: a field is filled and a button pressed without pointer and keys, and a send still asks the user", { skip }, async t => {
  const env = await begin(t, [
    () => act("Open Outlook", [{ type: "focus_app", app: "outlook" }]),
    m => act("Write the reply", [{ type: "type", element: elementId(m, "Message body"), text: "Hi Anna" }]),
    m => act("Send the reply to Anna", [{ type: "click", element: elementId(m, "Send") }]), done("Sent.")],
  { goal: "Reply to Anna", ways: ["names"] }), asked = await env.over();
  assert.deepEqual([asked.state, asked.confirm.sensitive, (await env.log()).includes("sent")], ["confirm", "send", false]);
  await env.click(asked.confirm.confirmId, "proceed");
  const end = await env.until(env.taskId, x => x.endedAt), log = await env.log(), { ways } = await env.status();
  assert.equal(end.state, "done", `${end.reason} ${JSON.stringify(end.steps)}`);
  assert.ok(log.includes("sent") && !log.some(l => l.startsWith("press in")) && !typed(log).length, JSON.stringify(log));
  assert.deepEqual([ways.sent.names, ways.sent.clicks, ways.sent.moves, ways.sent.characters], [2, 0, 0, 0]);
});

test("only keys: what cannot be done so is said, in his language, and not done another way", { skip }, async t => {
  const env = await begin(t, [
    () => act("Open Paint", [{ type: "open", app: "mspaint" }]),
    () => act("Draw a line", [{ type: "drag", path: [{ x: 300, y: 300 }, { x: 400, y: 400 }] }]),
    () => act("Try a key", [{ type: "keypress", keys: ["ESC"] }]),
    call("done", { status: "done", cannot: true, summary: "没有鼠标画不了线。" })],
  { goal: "画一条线", apps: ["mspaint.exe"], ways: ["keys"], scene: { show: "basics" }, lang: "zh-hans" }), end = await env.over(), { ways } = await env.status();
  assert.deepEqual([end.state, ways.cannotBeDoneThatWay, ways.sent.clicks, ways.refused.mouse >= 1], ["failed", true, 0, true], JSON.stringify([end.result, ways]));
  assert.match(end.result.summary, /^没有鼠标画不了线。\n\n只用键盘做不到。只用了键盘：按键 1 次。拒绝了别的方式：鼠标 \d 次。$/);
});

test("a model that keeps trying another way ends the task, and one that did nothing cannot call it done", { skip }, async t => {
  const stubborn = await begin(t, Array.from({ length: 8 }, (_, i) => () => act(`Write ${i}`, [{ type: "type", text: `word ${i}` }])), { goal: "Write something", ways: ["mouse"] }), end = await stubborn.over();
  assert.deepEqual([end.state, (await stubborn.status()).ways.refused.keys, typed(await stubborn.log())], ["failed", 5, []]);
  assert.match(end.result.summary, /kept trying another way/);
  const idle = await begin(t, [done("All done.")], { goal: "Write something", ways: ["keys"] }), over = await idle.over();
  assert.deepEqual([over.state, /^Nothing was done in the given way\. All done\./.test(over.result.summary)], ["failed", true], JSON.stringify(over.result));
});

test("an older helper, which would not enforce it, does not run the task; a wrong or impossible wish is told at once", { skip }, async t => {
  const old = l => { const { request } = l; l.request = async (op, p, ms) => { const r = await request(op, p, ms); if (op === "session.begin") delete r.ways; return r; }; return l; };
  const env = await begin(t, [], { goal: "Write", ways: ["mouse"], wrap: old }), end = await env.over();
  assert.match(end.reason, /does not enforce the way/);
  const refused = more => assert.rejects(env.start("Write", more), more.says);
  await refused({ ways: ["mouse"], web: { url: "https://example.com/" }, says: /that is the way api/ });
  await refused({ ways: ["mouse"], hands: true, says: /you choose the way yourself/ });
});
});

test("the model gets only the tools that are left, and each result belongs to its action", () => {
  const kinds = ["click", "drag", "type", "keypress", "open", "wait_for", "focus_app"], tools = [{ name: "act", parameters: { type: "object", properties: { actions: { type: "array", items: { type: "object", properties: { type: { enum: kinds } } } } } } }, { name: "draw", parameters: {} }, { name: "web", parameters: {} }, { name: "look", parameters: {} }];
  const left = only => { const t = toolsFor(tools, only); return [t.map(x => x.name), t[0].parameters.properties.actions.items.properties.type.enum]; };
  assert.deepEqual(left(["mouse"]), [["act", "draw", "look"], ["click", "drag", "open", "wait_for", "focus_app"]]);
  assert.deepEqual(left(["keys", "api"]), [["act", "web", "look"], ["type", "keypress", "open", "wait_for", "focus_app"]]);
  assert.equal(toolsFor(tools, undefined), tools);
  const at = { x: 5, y: 6, space: "screen", verify: { name: "Name" } }, both = [{ type: "click", ...at }, { type: "type", text: "Anna" }, { type: "click", ...at }, { type: "click", x: 1, y: 2 }, { type: "click", ...at, button: "right" }];
  assert.deepEqual(byNames(both, ["names"]), [{ type: "wait", ms: 0, ...at }, { type: "fill_name", text: "Anna", ...at }, { type: "press_name", ...at }, both[3], both[4]]);
  assert.equal(byNames(both, ["mouse", "names"]), both, "with the mouse as always");
  assert.throws(() => readWays(["mouse", "magic"]), /“magic” is none of them/);
  assert.throws(() => readWays([]), /ways is a list/);
  assert.match(wayLine({ only: ["mouse"] }, "en"), /what was sent is not known/);
});
