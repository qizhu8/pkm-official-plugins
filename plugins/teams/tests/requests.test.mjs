// What is sent and what of it: only what needs the user, only what is needed to decide, and no way to allow here what
// belongs to the computer or could not be shown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardOf, requestsOf, resultCard, tapOf } from "../dist/index.js";
import { approval, question } from "./support/world.mjs";

const one = (a, items = []) => requestsOf({ approvals: [a], items })[0];
const ids = r => r.choices.map(c => c.id);
const DENY = ["deny", "deny:why"];

test("an approval shows who, what and exactly what, with the real choices", () => {
  const r = one(approval("a", { detail: { kind: "command", purpose: "Check the change", arguments: { program: "git", arguments: ["push", "origin", "a b"] } } }),
    [{ key: "pkm.chat/approval:a", approvalId: "a", severity: "warn", reason: { en: "Fix: the sync: allow an action" }, raisedAt: new Date(0).toISOString() }]);
  assert.deepEqual([r.from, r.title, r.version, ids(r)], ["Fix: the sync", "Run a program", "v1", ["approve", ...DENY]]);
  assert.deepEqual(r.facts.map(f => f.value), ['git push origin "a b"', "Check the change", "Only this one time."]);
  assert.equal(r.computer, undefined);
});

test("what only the computer may answer has no button and no details, and says so", () => {
  const r = one(approval("a", { level: "computer" }));
  assert.deepEqual([r.choices, r.facts], [[], []]);
  assert.match(r.computer, /in PKM on your computer/);
  // A level this plugin does not know (Face ID on the phone page) is not a tap either.
  assert.deepEqual(one(approval("a", { level: "verify" })).choices, []);
});

test("lasting permissions are never allowed here, whatever level they came with", () => {
  for (const more of [{ action: "permissions.network" }, { action: "sources.install" }, { detail: { kind: "config", arguments: { command: "x" } } }])
    assert.deepEqual(ids(one(approval("a", more))), DENY, JSON.stringify(more));
});

test("what could not be shown cannot be allowed here", () => {
  const cases = { "a long command": { kind: "command", arguments: { command: `echo ${"x".repeat(3000)}` } }, "contents of a file": { kind: "write", arguments: { path: "notes/a.md", content: "my diary" } },
    "a long value": { kind: "send", arguments: { to: "a", message: "y".repeat(400) } }, "many values": { kind: "write", arguments: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i])) } };
  for (const [what, detail] of Object.entries(cases)) {
    const r = one(approval("a", { detail }));
    assert.deepEqual(ids(r), DENY, what);
    assert.match(r.computer, /Not everything can be shown/, what);
  }
  assert.deepEqual(ids(one(approval("a", { detail: null, detailOmitted: true }))), DENY);
  assert.deepEqual(ids(one(approval("a", { title: "z".repeat(400), detail: {}, resource: null }))), DENY, "the title was all there was");
});

test("file contents and secrets are not sent", () => {
  const texts = JSON.stringify([
    one(approval("a", { detail: { kind: "write", arguments: { path: "notes/a.md", content: "my diary", options: { new_str: "more diary" }, api_key: "plain-key-1" } } })),
    one(approval("b", { title: "Use sk-abcdefghijklmnop1234", detail: { kind: "command", arguments: { command: "curl -H 'Authorization: Bearer abcdef123456789' https://me:pw99@x.dev/?token=qwerty12 --password hunter22" } } })),
    requestsOf({ approvals: [], items: [question("q", {}, { context: [{ type: "text", text: "Use ghp_abcdefghijklmnopqrst1234 ?" }] })] }),
  ]);
  for (const secret of ["diary", "plain-key-1", "abcdefghijklmnop1234", "abcdef123456789", "pw99", "qwerty12", "hunter22", "ghp_"]) assert.ok(!texts.includes(secret), `${secret} in ${texts}`);
  assert.match(texts, /8 characters, not sent to Teams/);
});

test("words about passwords stay readable, values do not", () => {
  const shown = text => one(approval("a", { title: text })).title;
  assert.equal(shown("Never write a password or code here"), "Never write a password or code here");
  for (const [text, value] of [["mysql --password hunter", "hunter"], ["the password is hunter22", "hunter22"], ["token abc-def", "abc-def"], ["password: hunter", "hunter"], ["secret = x", "= x"]]) assert.ok(!shown(text).includes(value), shown(text));
});

test("fields of their own are shown when a request has no arguments", () => {
  const r = one(approval("a", { action: "outbound.send", detail: { kind: "send", to: "team@example.com", subject: "Report" } }));
  assert.deepEqual(r.facts.slice(0, 2), [{ label: "to", value: "team@example.com" }, { label: "subject", value: "Report" }]);
  assert.equal(r.effect, "Sends something out");
});

test("a question keeps its answers; links and answers for the computer are not buttons", () => {
  const r = requestsOf({ approvals: [], items: [question("q", {}, { actions: [...question("q").ask.actions, { id: "more", label: "Spend more", remote: "verify", effect: "spend" }] })] })[0];
  assert.deepEqual(ids(r), ["choice-0", "answer"]);
  assert.equal(r.computer, "Only on your computer: Spend more");
  assert.deepEqual(r.facts, [], "the same words once");
});

test("Desktop Control's requests: a step only the user can do has no button; a question has its choices", () => {
  // As pkm.desktop raises them (plugins/desktop/src/request.ts, `needsItem`).
  const stop = { id: "stop", label: "Stop the task", style: "plain", remote: "tap" }, by = { from: { name: "Desktop Control" } };
  const step = cardOf("c1", requestsOf({ approvals: [], items: [question("do", {}, { ...by, kind: "continue", title: "Sign in (Microsoft Edge)", essence: "At your computer. Sign in with your work account.", context: [{ type: "facts", items: [{ label: "Task", value: "Make one flow" }] }],
    actions: [{ id: "done", label: "Done", style: "plain", remote: "computer" }, stop] })] })[0]);
  assert.equal(step.actions, undefined);
  assert.ok(all(step, "TextRun").some(r => r.text === "Do this at your computer: Sign in (Microsoft Edge)"));
  const asked = cardOf("c1", requestsOf({ approvals: [], items: [question("ask", {}, { ...by, title: "The agent asks", essence: "Is this you? On the screen: yuwang8@contoso.com", context: [{ type: "facts", items: [{ label: "On the screen", value: "yuwang8@contoso.com" }] }],
    actions: [{ id: "choice-0", label: "Yes", remote: "tap" }, { id: "choice-1", label: "No, stop", remote: "tap" }, { id: "text", label: "Answer", remote: "tap", input: { kind: "text", label: "Your answer", required: true } }, stop] })] })[0]);
  assert.deepEqual(asked.actions.map(a => a.title), ["Yes", "No, stop", "Answer", "Stop the task"]);
  assert.ok(JSON.stringify(asked).includes("yuwang8@contoso.com"));
});

test("a shortened question can still be answered, but not one that allows something", () => {
  const long = { context: [{ type: "text", text: "很".repeat(9000) }] };
  assert.deepEqual(ids(requestsOf({ approvals: [], items: [question("q", {}, long)] })[0]), ["choice-0", "answer"]);
  const allow = { ...long, kind: "approval", actions: [{ id: "allow", label: "Allow", remote: "tap" }, { id: "decline", label: "No", remote: "tap" }] };
  assert.deepEqual(ids(requestsOf({ approvals: [], items: [question("q", {}, allow)] })[0]), ["decline"]);
});

test("only what waits for the user is sent", () => {
  const items = [question("told", { severity: "info" }), question("here", { localOnly: true }), { ...question("dot"), ask: undefined }, question("yes")];
  assert.deepEqual(requestsOf({ approvals: [approval("a")], items: [...items, { ...question("x"), ask: undefined, approvalId: "a", localOnly: true }] }).map(r => r.key), ["pkm.chat/yes"]);
});

const all = (node, type, out = []) => { if (Array.isArray(node)) node.forEach(n => all(n, type, out)); else if (node && typeof node === "object") { if (node.type === type) out.push(node); Object.values(node).forEach(n => all(n, type, out)); } return out; };

test("the card: a tap names only the card and the choice", () => {
  const c = cardOf("c1", one(approval("a", { deadline: Date.UTC(2027, 0, 1) })));
  assert.deepEqual(c.actions.map(a => [a.type, a.title]), [["Action.Submit", "Allow once"], ["Action.Submit", "Don't allow"], ["Action.ShowCard", "Don't allow, and say why"]]);
  assert.deepEqual(all(c, "Action.Submit").map(a => a.data), [{ pkmCard: "c1", pkmChoice: "approve" }, { pkmCard: "c1", pkmChoice: "deny" }, { pkmCard: "c1", pkmChoice: "deny:why" }]);
  assert.match(all(c, "TextBlock")[0].text, /\{\{DATE\(2027-01-01T00:00:00Z, SHORT\)\}\}/);
  assert.deepEqual(tapOf({ pkmCard: "c1", pkmChoice: "deny:why", pkmText: "no" }), { card: "c1", choice: "deny:why", text: "no" });
  for (const other of [null, "x", {}, { pkmCard: 1, pkmChoice: "a" }]) assert.equal(tapOf(other), null);
});

test("a single free-text answer has its field on the card; a result has no buttons", () => {
  const text = question("q").ask.actions.slice(1, 2);
  const c = cardOf("c1", requestsOf({ approvals: [], items: [question("q", {}, { actions: text })] })[0]);
  assert.deepEqual([c.body.at(-1).type, c.body.at(-1).isRequired, c.actions.map(a => a.type)], ["Input.Text", true, ["Action.Submit"]]);
  const done = resultCard("Run a program", { outcome: "allowed", text: "Allowed" });
  assert.equal(done.actions, undefined);
});

test("texts of others are never formatted, and hidden characters are gone", () => {
  const c = cardOf("c1", requestsOf({ approvals: [], items: [question("q", {}, { title: "[Allow](https://evil.example) \u202egpj.exe", from: { name: "**PKM**" } })] })[0]);
  assert.ok(all(c, "TextBlock").length === 0 && !JSON.stringify(c).includes("\u202e"));
  assert.ok(all(c, "TextRun").some(r => r.text.startsWith("[Allow](https://evil.example)")));
});

test("the largest possible card fits into a Teams message", () => {
  const facts = { type: "facts", items: Array.from({ length: 50 }, (_, i) => ({ label: "标签".repeat(20), value: `${i}${"很长的文字".repeat(700)}` })) };
  const actions = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, label: "选".repeat(80), remote: "tap", confirm: "确".repeat(500), input: { label: "写".repeat(200), required: true } }));
  const r = requestsOf({ approvals: [], items: [question("q", {}, { title: "题".repeat(200), essence: "概".repeat(160), context: [facts, facts], actions })] })[0];
  assert.ok(Buffer.byteLength(JSON.stringify(cardOf("c".repeat(32), r))) < 28_000, String(Buffer.byteLength(JSON.stringify(cardOf("c".repeat(32), r)))));
  assert.match(r.computer, /Shortened/);
});
