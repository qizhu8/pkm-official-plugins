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
