// L0: the review rules, the line protocol and the tree text — no helper, no kernel.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exitWords, Lines, review, startWords, tidyActions, treeText, Wire } from "../dist/index.js";

const click = name => ({ action: { type: "click", x: 10, y: 10 }, probe: { window: { app: "OUTLOOK.EXE" }, element: { role: "button", name } } });
const run = (items, intent, focused = null, foreground = { app: "OUTLOOK.EXE", title: "Inbox" }) =>
  review(items.map(i => i.action), intent, items.map(i => i.probe ?? null), focused, foreground);

test("send, post and delete wait for a countdown when the intent says so", () => {
  assert.deepEqual(pick(run([click("Send")], "Send the reply to Anna")), { level: "countdown", kind: "send" });
  assert.deepEqual(pick(run([click("发送")], "发送回复给 Anna")), { level: "countdown", kind: "send" });
  assert.deepEqual(pick(run([click("Post")], "Post the comment")), { level: "countdown", kind: "post" });
  assert.deepEqual(pick(run([click("Delete")], "Delete the old draft")), { level: "countdown", kind: "delete" });
  assert.equal(run([click("Reply")], "Start a reply").level, "ok", "opening a reply is not sending");
  assert.equal(run([click("Message body")], "Write the text").level, "ok");
});

test("permanent deletes, payments, installs and unexplained sensitive clicks need an approval", () => {
  assert.equal(run([click("Delete permanently")], "Delete the file permanently").level, "approve");
  assert.equal(run([click("Place order")], "Buy the cable").level, "approve");
  assert.equal(run([click("Install")], "Install the update").level, "approve");
  const shift = review([{ type: "keypress", keys: ["SHIFT", "DELETE"] }], "Remove the file", [null], null, { app: "explorer.exe", title: "Invoices" });
  assert.deepEqual(pick(shift), { level: "approve", kind: "delete-permanent" });
  const hidden = run([click("Send")], "Look at the toolbar");
  assert.deepEqual(pick(hidden), { level: "approve", kind: "send" });
  assert.match(hidden.why, /does not say so/);
  // The intent alone can raise the level, never lower it.
  assert.equal(run([click("OK")], "Pay the invoice").level, "approve");
});

test("Enter in a message box of a chat or mail app is a send", () => {
  const enter = review([{ type: "keypress", keys: ["ENTER"] }], "Send the message to Lee", [null], { role: "edit", name: "Type a message" },
    { app: "ms-teams.exe", title: "Chat | Microsoft Teams" });
  assert.deepEqual(pick(enter), { level: "countdown", kind: "send" });
  const notepad = review([{ type: "keypress", keys: ["ENTER"] }], "New line", [null], { role: "edit", name: "Text editor" }, { app: "notepad.exe", title: "Untitled" });
  assert.equal(notepad.level, "ok");
  const ctrlEnter = review([{ type: "keypress", keys: ["CTRL", "ENTER"] }], "Write", [null], { role: "edit", name: "Message body" }, { app: "OUTLOOK.EXE", title: "Re: Invoice" });
  assert.deepEqual(pick(ctrlEnter), { level: "approve", kind: "send" }, "a hidden send in Outlook needs approval");
});

test("the line protocol pairs replies with requests and passes events", async () => {
  const sent = [];
  const wire = new Wire(async line => { sent.push(JSON.parse(line)); });
  const events = [];
  wire.onEvent(e => events.push(e.event));
  const reply = wire.request("hello", { a: 1 });
  assert.deepEqual(sent[0], { a: 1, id: 1, op: "hello" });
  const lines = new Lines();
  for (const l of lines.feed('{"event":"takeover"}\n{"id":1,"ok":true,"res')) wire.receive(l);
  for (const l of lines.feed('ult":{"x":2}}\n')) wire.receive(l);
  assert.deepEqual(await reply, { x: 2 });
  assert.deepEqual(events, ["takeover"]);
  const refused = wire.request("act");
  wire.receive(JSON.stringify({ id: 2, ok: false, error: "busy" }));
  await assert.rejects(refused, /busy/);
  const pending = wire.request("observe");
  wire.close(new Error("gone"));
  await assert.rejects(pending, /gone/);
  assert.deepEqual(events, ["takeover", "exit"]);
});

test("the tree text never shows password values", () => {
  const text = treeText({ uiTree: { snapshot: "s1", window: "x", truncated: false, nodes: [
    { id: "e0@s1", parent: null, role: "edit", name: "Password", rect: { x: 1, y: 2, width: 3, height: 4 }, password: true, value: "secret" },
    { id: "e1@s1", parent: null, role: "button", name: "Sign in", rect: { x: 5, y: 6, width: 7, height: 8 }, focused: true },
  ] } });
  assert.ok(!text.includes("secret"));
  assert.match(text, /e0@s1 edit "Password" \[1,2,3,4\] \(password\)/);
  assert.match(text, /e1@s1 button "Sign in" \[5,6,7,8\] \(focused\)/);
});

function pick(r) { return { level: r.level, kind: r.kind }; }

test("how the helper ended is told in plain words, Windows codes in hex", () => {
  const code = exitCode => exitWords({ exitCode, signal: null });
  assert.equal(code(-1073741819), "code 0xC0000005 (crashed: memory access error)", "the kernel reports it as a signed number");
  assert.equal(code(0xc0000135), "code 0xC0000135 (a DLL it needs is missing)");
  assert.match(code(0xc0000906), /^code 0xC0000906 \(blocked: antivirus/);
  assert.match(code(1), /^code 1 \(ended from outside: antivirus, Task Manager/);
  assert.equal(code(0xc0001234), "code 0xC0001234 (crashed)");
  assert.equal(code(9), "code 9");
  assert.match(exitWords({ exitCode: null, signal: 9 }), /^signal 9 \(ended by PKM or from outside\)/);
  assert.match(startWords("cannot start x: … [spawn-failed, os error 225]"), /did not start: antivirus says it is infected \(cannot start x/);
});

test("a character split between two chunks of the helper's output stays whole", () => {
  const lines = new Lines(), bytes = Buffer.from('{"name":"发送"}\n');
  assert.deepEqual([...lines.feed(bytes.subarray(0, 11)), ...lines.feed(bytes.subarray(11))], ['{"name":"发送"}']);
});

test("a model's own way to write an action becomes the exact one; a target is never ignored", () => {
  const tidy = (...actions) => tidyActions(actions);
  assert.deepEqual(tidy({ type: "keypress", key: "ENTER" }), [{ type: "keypress", keys: ["ENTER"] }]);
  assert.deepEqual(tidy({ type: "keypress", keys: "CTRL+L" }, { type: "keypress", keys: ["ctrl+shift", "+"] }), [{ type: "keypress", keys: ["CTRL", "L"] }, { type: "keypress", keys: ["ctrl", "shift", "+"] }]);
  assert.deepEqual(tidy({ type: "key_down", keys: ["SHIFT"] }), [{ type: "key_down", key: "SHIFT" }]);
  // Without the click the text would go wherever the focus is.
  assert.deepEqual(tidy({ type: "type", element: "e1@s1", text: "https://a.org\n" }), [{ type: "click", element: "e1@s1" }, { type: "type", text: "https://a.org" }, { type: "keypress", keys: ["ENTER"] }]);
  assert.deepEqual(tidy({ type: "click", element: "e1@s1" }, { type: "type", element: "e1@s1", text: "a" }), [{ type: "click", element: "e1@s1" }, { type: "type", text: "a" }]);
  assert.deepEqual(tidy({ type: "type", text: "a\nb\n" }), [{ type: "type", text: "a\nb\n" }], "a text of several lines stays one text");
  assert.deepEqual(tidy({ type: "click", element: "e2@s1", x: 5, y: 6, button: "right" }, { type: "scroll", x: 1, y: 2, dy: 300 }, { type: "wait" }),
    [{ type: "click", button: "right", element: "e2@s1" }, { type: "scroll", x: 1, y: 2, dx: 0, dy: 300 }, { type: "wait", ms: 500 }]);
  assert.deepEqual(tidyActions("click"), []);
});


test("panel: phases, recent outcomes, clipping and no action data", async () => {
  const { panel } = await import("../dist/index.js");
  const record = { goal: "A long goal\n" + "文".repeat(100), state: "running", steps: [], step: 0 };
  for (const lang of ["en", "zh-hans"]) {
    for (const [state, phase, expected] of [
      ["running", "looking", lang === "en" ? "Looking at the screen" : "正在查看屏幕"],
      ["running", "choosing", lang === "en" ? "Choosing the next step" : "正在选择下一步"],
      ["confirm", "looking", lang === "en" ? "Waiting for your decision" : "等待你决定"],
      ["paused", "looking", lang === "en" ? "Paused — click Resume to go on" : "已暂停，点击“继续”接着做"],
      ["handoff", "looking", lang === "en" ? "Looking at the screen" : "正在查看屏幕"],
    ]) {
      const content = panel({ ...record, state }, phase, lang);
      assert.equal(content.steps[0].text, expected);
      assert.equal(content.steps.length, 1);
      assert.ok([...content.title].length <= 80 && content.title.endsWith("…"));
      assert.equal(content.stop, lang === "en" ? "Press Esc twice to stop at once" : "连按两次 Esc，立即停止");
    }
  }
  // While the user does or answers something, that is the current step; a step handed to them is not over.
  const waits = request => panel({ ...record, state: "handoff", request, steps: [{ n: 1, intent: "Fill it in", status: "handoff" }] }, "looking", "en").steps;
  assert.deepEqual(waits({ type: "do", kind: "password" }), [{ state: "now", text: "Your turn: type your password" }]);
  assert.deepEqual(waits({ type: "answer", question: "Which account?" }), [{ state: "now", text: "Your turn: Which account?" }]);
  record.steps = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, intent: `Step ${i + 1}`, status: i === 4 ? "failed" : "completed", actions: ["password-secret"], error: "typed-secret" }));
  record.steps.push({ n: 7, intent: "Current\n" + "x".repeat(100), status: "running" });
  const content = panel({ ...record, next: "Save\nthe result" }, "choosing", "en");
  assert.deepEqual(content.steps.map(s => s.state), ["done", "failed", "done", "now", "next"]);
  assert.equal(content.steps[0].text, "+3 earlier · Step 4");
  assert.equal(content.steps.at(-1).text, "Save the result");
  assert.ok(content.steps.every(s => [...s.text].length <= 80 && !s.text.includes("\n")));
  assert.ok(!JSON.stringify(content).includes("secret"));
});

test("panel: latest value arrives at most five times a second and stops after close", async () => {
  const { PanelSender } = await import("../dist/index.js");
  const sent = [];
  const sender = new PanelSender(async p => { sent.push({ p, at: Date.now() }); throw Error("unknown op panel"); });
  sender.update({ title: "first" });
  for (let i = 0; i < 20; i++) sender.update({ title: String(i) });
  await new Promise(r => setTimeout(r, 250));
  assert.deepEqual(sent.map(s => s.p.title), ["first", "19"]);
  assert.ok(sent[1].at - sent[0].at >= 195);
  sender.update({ title: "pending" });
  sender.close();
  sender.update({ title: "after end" });
  await new Promise(r => setTimeout(r, 250));
  assert.equal(sent.length, 2);
});
