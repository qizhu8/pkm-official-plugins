// L0: the review rules, the line protocol and the tree text — no helper, no kernel.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { helperSource } from "../scripts/helper-source.mjs";
import { test } from "node:test";
import { add, answeredBy, bestModel, callUsage, chooseModel, doubtful, drifted, exitWords, firstOf, head, Lines, purposeFrom, purposeSaid, review, startWords, tidyActions, TreeView, used, Wire, wroteIt } from "../dist/index.js";

const click = name => ({ action: { type: "click", x: 10, y: 10 }, probe: { window: { app: "OUTLOOK.EXE" }, element: { role: "button", name } } });
const run = (items, intent, focused = null, foreground = { app: "OUTLOOK.EXE", title: "Inbox" }) =>
  review(items.map(i => i.action), intent, items.map(i => i.probe ?? null), focused, foreground);

test("send, post and delete wait for the user, also when the intent says so", () => {
  assert.deepEqual(pick(run([click("Send")], "Send the reply to Anna")), { level: "approve", kind: "send" });
  assert.deepEqual(pick(run([click("发送")], "发送回复给 Anna")), { level: "approve", kind: "send" });
  assert.deepEqual(pick(run([click("Post")], "Post the comment")), { level: "approve", kind: "post" });
  assert.deepEqual(pick(run([click("Delete")], "Delete the old draft")), { level: "approve", kind: "delete" });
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
  assert.deepEqual(pick(enter), { level: "approve", kind: "send" });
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

const node = (id, role, name, more = {}) => ({ id: `${id}@s1`, parent: null, role, name, rect: { x: 1, y: 2, width: 3, height: 4 }, ...more });
const tree = (nodes, more = {}) => ({ snapshot: "s1", window: "x", truncated: false, nodes, ...more });

test("the elements in short lines: no password, nothing decorative, a place only for twins", () => {
  const view = new TreeView();
  view.update(tree([node("e0", "window", "Page"), node("e1", "edit", "Password", { password: true, value: "secret" }), node("e2", "button", "Sign in", { focused: true }), node("e3", "pane", ""), node("e4", "image", "icon"),
    node("e5", "button", "Delete"), node("e6", "button", "Delete", { rect: { x: 101, y: 2, width: 3, height: 4 } }), node("e7", "check box", "Remember me", { state: "on", enabled: false }), node("e8", "text", "Sign in", { parent: "e2@s1" }), node("e9", "text", "Welcome")]));
  assert.equal(view.full(), ['e1 edit "Password" password', 'e2 btn "Sign in" focused', 'e3 btn "Delete" @3,4', 'e4 btn "Delete" @103,4', 'e5 check "Remember me" on disabled', 'e6 text "Welcome"'].join("\n"));
  assert.ok(view.readable);
});

test("an element keeps its id while it is there; a later look says only what changed", () => {
  const view = new TreeView(), many = Array.from({ length: 30 }, (_, i) => node(`x${i}`, "button", `Button ${i}`));
  const first = view.update(tree([...many, node("a", "edit", "Name")]));
  const id = first.at(-1).id;
  view.update(tree([node("new", "hyperlink", "Help"), ...many.slice(1), node("b", "edit", "Name", { value: "Anna" })]));
  assert.equal(view.since(first), `+ e32 link "Help"\n~ ${id} edit "Name" ="Anna"\n- e1`);
  assert.equal(view.find(id).id, "b@s1", "the helper's id of this look");
  assert.equal(view.find("e1"), undefined);
  const now = view.lines;
  view.update(tree([node("new", "hyperlink", "Help"), ...many.slice(1), node("b", "edit", "Name", { value: "Anna" })]));
  assert.equal(view.since(now), "(no element changed)");
  view.update(tree([node("z", "button", "Other page")]));
  assert.equal(view.since(now), null, "all of it is shorter");
});

test("the model for desktop tasks: the cheapest good one of the first source that sees images; the user's choice first", () => {
  const model = (id, pricing, more = {}) => ({ id, label: id, contextWindow: 1e5, maxOutputTokens: 1, status: "active", capabilities: { tools: true, vision: true, reasoning: null, ...more }, pricing });
  const source = (provider, models) => { const seen = models.filter(m => m.capabilities.vision); return { provider, label: provider, model: chosen(seen), reason: null, models }; };
  const chosen = models => bestModel(models);
  const models = [model("gpt-5", { tier: "premium", multiplier: 3 }), model("gpt-5-mini", { tier: "included", multiplier: 0 }), model("gpt-5-nano", { tier: "included", multiplier: 0 }), model("text", { tier: "included", multiplier: 0 }, { vision: false }), model("sonnet", { tier: "standard", multiplier: 1 })];
  assert.equal(chooseModel([source("vscode", models)], "").model, "gpt-5-mini");
  assert.equal(chooseModel([source("vscode", models)], "vscode/gpt-5").model, "gpt-5");
  assert.equal(bestModel([model("b", { tier: "unknown" }), model("a", { tier: "unknown" })]).id, "b", "no prices: as the source lists them");
  assert.equal(bestModel([model("dear", { tier: "metered", inputPerMillion: 5 }), model("cheap", { tier: "metered", inputPerMillion: 0.5 }), model("odd", { tier: "unknown" })]).id, "cheap");
  assert.equal(bestModel([model("tiny-nano", { tier: "included" })]).id, "tiny-nano", "better than nothing");
});

test("a window that says little about itself is not readable; a long text shows its beginning and its end", () => {
  const view = new TreeView();
  for (const nodes of [[], [node("a", "window", "Game")], [node("a", "pane", "Remote Desktop"), node("b", "button", "Close"), node("c", "button", "Minimize"), node("d", "button", "Maximize")],
    // A browser whose page is a drawing.
    [node("a", "button", "Back"), node("b", "edit", "Address", { value: "https://maps.example" }), node("c", "tab item", "Map"), node("d", "document", "Map"), node("e", "button", "Full screen", { parent: "d@s1" })]]) { view.update(tree(nodes), "msedge.exe"); assert.ok(!view.readable, JSON.stringify(nodes)); }
  view.update(tree([node("b", "edit", "Address"), node("d", "document", "Page"), node("e", "edit", "Name", { parent: "d@s1" }), node("f", "button", "Send", { parent: "d@s1" })]), "msedge.exe");
  assert.ok(view.readable, "a page with fields");
  view.update(tree([node("a", "document", "Text editor"), node("m", "menu item", "File")]), "notepad.exe");
  assert.ok(view.readable, "an empty editor is no drawing");
  view.update(tree([node("a", "document", "Text editor", { value: `Start ${"x".repeat(150)} the end` })]));
  assert.match(view.full(), /="Start x+…x* the end"/);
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


test("task list: phases, every step with its outcome, nothing cut, no action data", async () => {
  const { panel } = await import("../dist/index.js");
  const record = { goal: "A long goal\n" + "文".repeat(100), state: "running", steps: [], step: 0 };
  for (const lang of ["en", "zh-hans"]) {
    for (const [state, phase, expected] of [
      ["running", "looking", lang === "en" ? "Looking at the screen" : "正在查看屏幕"],
      ["running", "choosing", lang === "en" ? "Choosing the next step" : "正在选择下一步"],
      ["confirm", "looking", lang === "en" ? "Waiting for your decision" : "等待你决定"],
      ["paused", "looking", lang === "en" ? "Paused. Click Resume to go on" : "已暂停，点“继续”接着做"],
      ["handoff", "looking", lang === "en" ? "Looking at the screen" : "正在查看屏幕"],
    ]) {
      const content = panel({ ...record, state }, phase, lang);
      assert.equal(content.steps[0].text, expected);
      assert.equal(content.steps.length, 1);
      assert.equal(content.title, `A long goal ${"文".repeat(100)}`, "whole: the list wraps it");
      assert.equal(content.stop, lang === "en" ? "Press Esc twice to stop" : "连按两次 Esc 停止");
    }
  }
  // While the user does or answers something, that is the current step; a step handed to them is not over.
  const waits = request => panel({ ...record, state: "handoff", request, steps: [{ n: 1, intent: "Fill it in", status: "handoff" }] }, "looking", "en").steps;
  assert.deepEqual(waits({ type: "do", kind: "password" }), [{ state: "waits", text: "Your turn: type your password" }]);
  assert.deepEqual(waits({ type: "answer", question: "Which account?" }), [{ state: "waits", text: "Your turn: Which account?" }]);
  record.steps = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, intent: `Step ${i + 1}`, status: i === 4 ? "failed" : "completed", actions: ["password-secret"], ...(i === 4 ? { error: "the button was gone" } : {}) }));
  record.steps.push({ n: 7, intent: "Current\n" + "x".repeat(100), status: "running" });
  const content = panel({ ...record, next: "Save\nthe result" }, "choosing", "en");
  assert.deepEqual(content.steps.map(s => s.state), ["done", "done", "done", "done", "failed", "done", "now", "next"], "every step");
  assert.equal(content.steps[4].text, "Step 5: the button was gone", "with what came of it");
  assert.equal(content.steps.at(-1).text, "Save the result");
  assert.ok(content.steps.every(s => !/[\n…]/.test(s.text)), "one line each, nothing cut");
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

test("what a task used, in the user's unit: credits as Copilot reports them, tokens for other models, nothing invented", () => {
  const usage = { calls: 6, pictures: 4, input: 14_960, cached: 9820, output: 299, about: false }, steps = [{ usage: { picture: true } }, {}, {}, {}], limits = { tokens: 200_000 };
  const auto = { copilot: true, name: "GitHub Copilot", model: "Auto", routed: true };
  const line = (more, lang = "en") => used({ usage, steps, limits, source: auto, ...more }, lang);
  const paid = { ...usage, copilotNanoAiu: 1_240_000_000, creditCalls: 6 };
  assert.equal(line({ usage: paid }).line, "1.24 credits · GitHub Copilot, Auto");
  assert.deepEqual(line({ usage: paid }).details, ["Auto: Copilot chooses the model. It does not say which one it was.", "The credits are what GitHub Copilot reported for all 6 model calls.",
    "Steps: 4. Model calls: 6, 4 of them with a picture.", "Tokens: 14,960 in (9,820 of them cached), 299 out."]);
  assert.equal(line({ usage: { ...paid, copilotNanoAiu: 12_345_678 }, answered: ["GPT-6.1 Terra"] }).line, "0.0123 credits · GitHub Copilot, GPT-6.1 Terra (chosen by Auto)");
  assert.equal(line({ usage: { ...paid, creditCalls: 4 } }).line, "At least 1.24 credits · GitHub Copilot, Auto");
  assert.match(line({ usage: { ...paid, creditCalls: 4 } }).details[1], /credits for 4 of 6 model calls/);
  assert.equal(line({}).line, "Credits not reported · GitHub Copilot, Auto");
  assert.match(line({}).details[1], /does not guess/);
  assert.equal(line({ usage: { ...paid, copilotNanoAiu: 0 } }).line, "0 credits · GitHub Copilot, Auto", "an included model");
  assert.equal(line({ usage: { ...usage, about: true }, source: { copilot: false, name: "Azure", model: "GPT-5", routed: false } }).line, "About 15,300 tokens · Azure, GPT-5");
  assert.equal(line({ usage: paid }, "zh-hans").line, "1.24 credits · GitHub Copilot，Auto");
  const call = nano => callUsage({ usage: { inputTokens: 10, outputTokens: 1, ...(nano === undefined ? {} : { copilotNanoAiu: nano }) } }, 0, false);
  assert.deepEqual([add(call(5), call(0)).creditCalls, add(call(5), call()).creditCalls, call().creditCalls], [2, 1, undefined]);
});

test("the head of the list: what it cost of how much, the real model, the pictures and the time", () => {
  const usage = { calls: 24, pictures: 19, input: 90_000, cached: 0, output: 900, about: false, copilotNanoAiu: 8_900_000_000, creditCalls: 24 }, limits = { tokens: 200_000, credits: 20, pictures: 40 };
  const auto = { copilot: true, name: "GitHub Copilot", model: "Auto", routed: true };
  assert.equal(head({ usage, limits, source: auto, answered: ["Some Model 5"] }, 161_400, "en"), "8.9 of 20 credits · Some Model 5 · 19 of 40 pictures · 2:41");
  assert.equal(head({ usage, limits, source: auto, answered: ["Some Model 5"] }, 161_400, "zh-hans"), "8.9 / 20 credits · Some Model 5 · 画面 19 / 40 · 2:41");
  assert.match(head({ usage, limits, source: auto }, 0, "en"), / · model not told \(Auto\) · /, "Auto is no name of a model");
  assert.match(head({ usage: { ...usage, creditCalls: 20 }, limits, source: auto }, 0, "en"), /^At least 8\.9 of 20 credits/);
  assert.match(head({ usage: { ...usage, creditCalls: 0, copilotNanoAiu: undefined }, limits, source: auto }, 0, "en"), /^Credits not reported/);
  assert.match(head({ usage: { ...usage, creditCalls: 0, copilotNanoAiu: undefined }, limits, source: { copilot: false, name: "Azure", model: "GPT-5", routed: false } }, 0, "en"), /^90,900 of 200,000 tokens · GPT-5/);
});

test("by default a small model with a name is used, from Copilot directly; Auto only when the user chose it", () => {
  const m = (id, more = {}) => ({ id, label: id, capabilities: { vision: true, tools: true }, ...more }), auto = m("auto", { routed: true }), price = n => ({ pricing: { tier: "metered", inputPerMillion: n } });
  assert.equal(bestModel([auto, m("cheap", price(0.1)), m("claude-haiku-5.5", price(1)), m("gpt-6-luna", price(0.7))]).id, "gpt-6-luna");
  assert.equal(bestModel([auto, m("dear-perhaps"), m("some-mini")]).id, "some-mini", "VS Code tells no prices");
  assert.equal(bestModel([auto, m("dear-perhaps")]).id, "dear-perhaps");
  assert.equal(bestModel([auto]), null);
  const source = (provider, models, reason = null) => ({ provider, label: provider, model: reason ? null : bestModel(models), reason, models });
  const code = source("pkm.model-vscode-lm", [m("vscode:copilot:claude-haiku-5.5")]);
  assert.deepEqual([chooseModel([source("pkm.model-copilot", [m("gpt-6-luna")]), code], "").direct, chooseModel([source("pkm.model-copilot", [], "you are not signed in there"), code], "").direct], [undefined, true]);
  assert.equal(chooseModel([source("pkm.model-copilot", [auto], "only Auto")], "pkm.model-copilot/auto").model, "auto", "chosen by the user");
});

test("the model that answered is named only when the source says it", () => {
  const model = (id, label, more = {}) => ({ id, label, contextWindow: 1, maxOutputTokens: 1, status: "active", capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "unknown" }, ...more });
  const source = (provider, models) => ({ provider, label: "VS Code models", model: models[0], reason: null, models });
  const code = chooseModel([source("pkm.model-vscode-lm", [model("vscode:copilot:auto", "Auto · copilot", { routed: true })])], "pkm.model-vscode-lm/vscode:copilot:auto");
  assert.deepEqual([code.label, code.source], ["Auto · copilot", { copilot: true, name: "GitHub Copilot (VS Code)", model: "Auto", routed: true }]);
  assert.equal(answeredBy(code, "vscode:copilot:auto"), undefined, "VS Code gives back what was asked for");
  const direct = chooseModel([source("pkm.model-copilot", [model("auto", "Auto", { routed: true }), model("gpt-6.1-terra", "GPT-6.1 Terra")])], "");
  assert.deepEqual([answeredBy(direct, "gpt-6.1-terra"), answeredBy(direct, "new-one"), answeredBy(direct, "auto"), answeredBy(direct, undefined)], ["GPT-6.1 Terra", "new-one", undefined, undefined]);
  const own = chooseModel([{ ...source("pkm.model-openai", [model("azure/gpt-5", "GPT-5")]), label: "Azure" }], "");
  assert.deepEqual([own.source.copilot, own.source.name, answeredBy(own, "azure/gpt-5")], [false, "Azure", "GPT-5"]);
});

test("the program for Windows is built from the source beside it", () => {
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  assert.ok(fs.readFileSync(path.join(plugin, "bin/win32-x64/pkm-desktop-helper.exe")).includes(helperSource(plugin)), "the helper's source changed since the program was built: node scripts/build-helper.mjs, then npm run build");
});

test("what proves a function: not the choice in a list that went along, not what PKM typed, not one sign for two functions", () => {
  assert.equal(drifted("list item", "Layer 0", "Layer 0 · selected"), true);
  assert.equal(drifted("list item", "Layer 0", "Layer 1 · selected"), false);
  assert.equal(drifted("button", "Bold", "Bold · selected"), false);
  const typed = { steps: [{ press: "k1" }, { type: "dog" }, { press: "k2" }], check: { text: "dog" } };
  assert.equal(wroteIt(typed, "“dog” stands in edit"), true, "the search field");
  assert.equal(wroteIt(typed, "“dog” stands in document"), false);
  assert.equal(wroteIt({ ...typed, steps: typed.steps.slice(0, 2) }, "“dog” stands in edit"), false, "typing itself was to be shown");
  const fn = (id, name, saw, check, steps = [{ press: "k1" }]) => ({ id, name, labels: [], state: "proven", by: "pkm", proof: { saw }, machine: { plan: { steps, check } } });
  const all = [
    fn("a", "Measure", "0 → 0 · selected", { changes: "k9" }), fn("b", "Slice", "new: Slice settings", { opens: "Slice settings" }), fn("c", "Paint bucket", "new: Slice settings", { opens: "Slice settings" }),
    fn("d", "Replace a word", "“dogdog” stands in edit", { text: "dogdog" }, [{ type: "dogdog" }, { press: "k3" }]), fn("e", "Square", "9", { result: "9" }), fn("f", "Add", "9", { result: "9" }),
    { ...fn("g", "His own", "0 → 0 · selected", { changes: "k9" }), by: "you" },
  ];
  assert.deepEqual(doubtful(all).map(f => f.id).sort(), ["a", "c", "d"]);
});

test("a number that goes on by itself is one sign for everything that was pressed meanwhile", () => {
  const fn = (id, name) => ({ id, name, labels: [], state: "proven", by: "pkm", proof: { saw: "20 → 100; 20 → 100" }, machine: { plan: { steps: [{ press: id }], check: { changes: "k9" } } } });
  assert.deepEqual(doubtful([fn("k1", "Select vertices"), fn("k2", "Get info")]).map(f => f.id), ["k1", "k2"]);
  assert.deepEqual(doubtful([fn("k1", "Select vertices")]), [], "alone it may be true");
});

test("what a program is for: one line, his words count, what stands first is tried first", () => {
  const p = purposeFrom("Looks at 3D models · turn, measure、cut open");
  assert.deepEqual([p.what.en, p.goals.map(g => g.en), p.by], ["Looks at 3D models", ["turn", "measure", "cut open"], "you"]);
  assert.equal(purposeSaid(p, "en"), "Looks at 3D models · turn, measure, cut open");
  assert.equal(purposeFrom("  "), null);
  assert.equal(firstOf(["Front view", "Measuring Tool", "Turn right"], p.goals), 2);
  assert.equal(firstOf(["Front view", "Measuring Tool"], p.goals), 1, "measure: also as a part of a longer word");
  assert.equal(firstOf(["Save"], p.goals), -1);
  assert.equal(firstOf(["A", "B"], [{ en: "x", with: ["B"] }]), 1, "the names that the model gave for it");
});
