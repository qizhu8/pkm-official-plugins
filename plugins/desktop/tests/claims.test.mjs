// Nothing a model sends is left out in silence, and what it says at the end about a value was read: in a real FreeCAD it wrote the sizes into clicks,
// was told "completed", and told him 20, 8 and 5 mm of a part that had 5, 2 and 10.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { claimed, misplaced, TAKES, tidyActions, unread } from "../dist/index.js";
import { act, setup, skip } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";

const VALUE = { element: "e1", x: 5, y: 6, name: "Radius", role: "spinner", seconds: 2, button: "right", keys: ["SHIFT"], key: "ENTER", dx: 0, dy: 3, path: [{ x: 1, y: 1 }, { x: 2, y: 2 }], text: "20 mm", value: "20", shape: "box", ttlMs: 5, ms: 5,
  window: "Save", gone: true, app: "a.exe", target: "C:\\a.txt", url: "https://a.org", newWindow: true, id: "e9", reason: "r", kind: "other", steps: ["s"], shows: [{ name: "a" }], colour: "red", until: "changed" };

describe("every type of action", () => {
  for (const [type, takes] of Object.entries(TAKES)) test(`${type}: takes ${takes.join(", ") || "nothing"}; anything else is refused with one line, nothing is left out`, () => {
    for (const [field, value] of Object.entries(VALUE)) {
      const why = misplaced([{ type: "wait", ms: 1 }, { type, [field]: value }]);
      if (takes.includes(field)) assert.equal(why, null, field);
      else assert.match(why ?? "", new RegExp(`^actions\\[1\\]: a ${type} (takes no ${field}|types nothing|presses no keys|takes no id)[^\\n]*Nothing was done$`), field);
      for (const none of [null, "", false, []]) assert.equal(misplaced([{ type, [field]: none }]), null, `${field} left empty`);
    }
  });
});
test("the line says what to send instead; Ctrl and Shift at a click are held", () => {
  assert.match(misplaced([{ type: "triple_click", element: "e159", text: "20 mm" }]), /a triple_click types nothing; send \{"type":"triple_click","element":"e159"\}, \{"type":"type","text":"20 mm"\}/);
  assert.match(misplaced([{ type: "click", element: "e1", keys: ["ENTER"] }]), /presses no keys; send \{"type":"click","element":"e1"\}, \{"type":"keypress","keys":\["ENTER"\]\}/);
  assert.match(misplaced([{ type: "keypress", keys: ["TAB"], text: "a" }]), /types nothing; send \{"type":"keypress","keys":\["TAB"\]\}, \{"type":"type","text":"a"\}/);
  assert.equal(misplaced([{ type: "keys", keys: "CTRL+S" }, { type: "keypress", key: "ESC" }, { type: "click", element: "e1", x: 1, y: 2, resume: 3 }]), null);
  assert.deepEqual(tidyActions([{ type: "click", x: 92, y: 243, keys: ["CTRL+SHIFT"] }]), [{ type: "key_down", key: "CTRL" }, { type: "key_down", key: "SHIFT" }, { type: "click", x: 92, y: 243 }, { type: "key_up", key: "SHIFT" }, { type: "key_up", key: "CTRL" }]);
});
test("a field with one number holds that number or another one", () => {
  for (const [typed, shows, is] of [["20", "10", "10"], ["20 mm", "20.00 mm", null], ["10", "510", "510"], ["1250", "1,250", null], ["12,5", "12.50 mm", null], ["-5", "−5", null], ["20", "20 mm/s²", null], ["Flange", "Unnamed", null], ["20", "see page 10", null], ["6 cm", "2.36″", null], ["6 cm", "2.36\"", null], ["60 mm", "6.00 cm", null], ["6 cm", "3.00″", "3.00″"], ["6 cm", "6.00″", "6.00″"], ["20 mm", "20 cm", "20 cm"], ["20", "10 mm", "10 mm"], ["90 °", "1.57 rad", null]]) assert.equal(unread(typed, shows), is, `${typed} | ${shows}`);
});
test("of the last answer only what the task set and nobody read is asked about", () => {
  const of = more => ({ intents: ["Set the tube to outer radius 20 mm, inner radius 8 mm"], typed: [], stood: [], now: "", ...more });
  assert.deepEqual(claimed("Radius 20 mm and 8 mm, 3 parts, volume 6283", of({})), { typed: [], said: ["20", "8"] });
  assert.deepEqual(claimed("Radius 20 mm and 8 mm", of({ stood: ["20 mm"], now: 'spinner "Inner" = 8.00 mm' })), { typed: [], said: [] });
  assert.deepEqual(claimed("Radius 20 mm", of({ typed: ["20"] })), { typed: ["20"], said: [] });
});
describe("in a task", { concurrency: 4 }, () => {
  const press = (name, more) => m => act("Set the subject to 20", [{ type: "triple_click", element: elementId(m, name), ...more }]), done = summary => () => ({ name: "done", arguments: { status: "done", summary } });
  const run = async (t, script) => { const env = await setup(t, script), { taskId } = await env.start("Set the message to 20"); await env.click("grant", "allow"); return { env, end: await env.until(taskId, x => x.endedAt, 30_000), seen: () => env.model.state.sent.map(p => JSON.stringify(p.messages.slice(-3))) }; };
  test("a size in a click: refused, not sent, and the answer that says it all the same is asked once and then marked", { skip, timeout: 60_000 }, async t => {
    const { env, end, seen } = await run(t, [press("Message body", { text: "20 mm" }), done("It is 20 mm."), done("It is 20 mm.")]);
    assert.match(seen()[1], /types nothing; send/);
    assert.match(seen()[2], /20: nobody has read this since it was set/);
    assert.ok(!JSON.stringify((await env.helper().request("sim.state")).log).includes("click"), "nothing was pressed");
    assert.match(end.result.summary, /It is 20 mm\.\s*Not checked: 20[,.]/);
  });
  test("typed and read back: said as it is, without another look", { skip, timeout: 60_000 }, async t => {
    const { env, end } = await run(t, [m => act("Set the message to 20", [{ type: "triple_click", element: elementId(m, "Message body") }, { type: "type", text: "20 mm" }]), done("It is 20 mm.")]);
    assert.deepEqual([end.state, end.result.summary, env.model.state.calls], ["done", "It is 20 mm.", 2]);
  });
});
