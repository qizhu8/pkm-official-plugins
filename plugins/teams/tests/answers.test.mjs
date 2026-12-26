// One card per request and version, one answer per card, and nothing lost or doubled when PKM stops at any point.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_OPEN } from "../dist/index.js";
import { approval, ME, question, world } from "./support/world.mjs";

const sent = w => w.posts.map(p => p.request.key);

test("a request becomes one card, however often PKM looks", async () => {
  const w = world();
  w.approvals = [approval("a")];
  for (let i = 0; i < 3; i++) await w.answers.sync();
  await w.restart().answers.sync();
  assert.deepEqual(sent(w), ["approval:a"]);
  assert.match(w.posts[0].id, /^[0-9a-f]{32}$/);
});

test("a tap decides once and the card says the result; a second tap changes nothing", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  const id = w.posts[0].id;
  assert.deepEqual(await w.tap(id, "approve"), { applied: true, result: { outcome: "allowed", text: "Allowed" } });
  assert.deepEqual(w.decided.map(d => [d.key, d.version, d.action, d.requestId]), [["approval:a", "v1", "approve", `teams-${id}`]]);
  const late = await w.tap(id, "deny");
  assert.deepEqual([late.applied, late.result.text], [false, "Allowed. Nothing changed."]);
  await w.answers.sync();
  assert.deepEqual([w.decided.length, w.closes.map(c => c.text), w.posts.length], [1, ["Allowed"], 1]);
});

test("taps at the same moment: the first one counts", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  const both = await Promise.all([w.tap(w.posts[0].id, "deny"), w.tap(w.posts[0].id, "approve")]);
  assert.deepEqual([both.map(r => r.applied), w.decided.map(d => d.action)], [[true, false], ["deny"]]);
});

test("a text answer and a reason for a no reach PKM; a text is not kept", async () => {
  const w = world();
  w.approvals = [approval("a")];
  w.items = [question("q")];
  await w.answers.sync();
  const [a, q] = ["approval:a", "pkm.chat/q"].map(k => w.posts.find(p => p.request.key === k).id);
  assert.match((await w.tap(q, "answer", { text: "  " })).result.text, /write an answer/);
  assert.equal((await w.tap(q, "answer", { text: " the notes folder " })).result.text, "Answered");
  assert.equal((await w.tap(a, "deny:why", { text: "use a branch" })).result.text, "Not allowed");
  assert.deepEqual(w.decided.map(d => [d.action, d.text]), [["answer", "the notes folder"], ["deny", "use a branch"]]);
  assert.ok(!JSON.stringify([...w.store.data]).includes("notes folder"));
});

test("only the paired person answers, and nobody else learns anything", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  const id = w.posts[0].id;
  for (const by of [{ ...ME, objectId: "x" }, { ...ME, tenantId: "x" }, { tenantId: "", objectId: "" }, {}]) assert.deepEqual(await w.answers.answer({ card: id, choice: "approve", by }), { applied: false });
  assert.deepEqual(await w.tap("f".repeat(32), "approve"), { applied: false }, "a card PKM never sent");
  assert.deepEqual(await w.tap("../card", "approve"), { applied: false });
  assert.match((await w.tap(id, "always")).result.text, /not one of the possible answers/);
  assert.equal(w.decided.length, 0);
  w.owner = null;
  assert.deepEqual(await w.tap(id, "approve"), { applied: false }, "not paired any more");
  w.approvals.push(approval("b"));
  await w.answers.sync();
  assert.equal(w.posts.length, 1, "nothing is sent to nobody");
});

test("an old card never approves a newer version", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  const old = w.posts[0].id;
  w.approvals = [approval("a", { version: "v2", detail: { kind: "command", arguments: { command: "rm -rf x" } } })];
  const r = await w.tap(old, "approve");
  assert.deepEqual([r.applied, r.result.outcome, w.decided.length], [false, "changed", 0]);
  await w.answers.sync();
  assert.deepEqual(w.posts.map(p => p.request.version), ["v1", "v2"]);
  assert.match((await w.tap(old, "approve")).result.text, /Nothing/);
  assert.equal((await w.tap(w.posts[1].id, "approve")).applied, true);
});

test("a change seen before a tap replaces the card", async () => {
  const w = world();
  w.items = [question("q")];
  await w.answers.sync();
  w.items = [question("q", {}, { version: "v2" })];
  await w.answers.sync();
  assert.deepEqual([w.posts.length, w.closes[0].id === w.posts[0].id, w.closes[0].outcome], [2, true, "changed"]);
});

test("what ended elsewhere is said on its card", async () => {
  const w = world();
  w.approvals = [approval("a"), approval("b"), approval("c"), approval("d", { deadline: 20_000 })];
  w.items = [question("q")];
  await w.answers.sync();
  w.end("approval:a", { reason: "answered", decision: "approved", answeredFrom: { place: "computer" } });
  w.end("approval:b", { reason: "answered", decision: "denied", answeredFrom: { place: "device", name: "My iPhone" } });
  w.end("approval:c", { reason: "cleared" });
  w.end("pkm.chat/q", { reason: "answered", answeredFrom: { place: "computer" } });
  w.now = 20_000;
  await w.answers.sync();
  const text = key => w.closes.find(c => c.id === w.posts.find(p => p.request.key === key).id)?.text;
  assert.deepEqual(["approval:a", "approval:b", "approval:c", "approval:d", "pkm.chat/q"].map(text),
    ["Already answered on your computer: allowed", "Already answered on My iPhone: not allowed", "No longer needed", "Expired", "Already answered on your computer"]);
});

test("a tap that comes after the computer's answer changes nothing and says so", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  w.end("approval:a", { reason: "answered", decision: "denied", answeredFrom: { place: "computer" } });
  const r = await w.tap(w.posts[0].id, "approve");
  assert.deepEqual([r.applied, r.result.text, w.decided.length], [false, "Already answered on your computer: not allowed", 0]);
});

test("a stop between writing down a card and sending it: the same card is sent, not a second one", async () => {
  const w = world();
  w.approvals = [approval("a")];
  w.crash = new Error("stopped");
  const again = await w.answers.sync();
  assert.ok(again > w.now, "it is tried again");
  await w.restart().answers.sync();
  assert.deepEqual([w.posts.length, w.posts[0].id === w.posts[1].id], [2, true], "the way to Teams sees one id");
  assert.equal((await w.tap(w.posts[0].id, "approve")).applied, true);
});

test("an answer whose reply was lost is applied once, also after a restart", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  const id = w.posts[0].id;
  w.lost = new Error("the kernel restarts");
  assert.match((await w.tap(id, "approve")).result.text, /tries again/);
  assert.equal((await w.restart().tap(id, "deny")).applied, false, "the first tap stands");
  await w.answers.sync();
  assert.deepEqual([w.decided.map(d => d.action), w.closes.map(c => c.text)], [["approve"], ["Allowed"]]);
});

test("an answer given while PKM cannot take it is not lost, and does not wait for ever", async () => {
  const w = world();
  w.approvals = [approval("a"), approval("b")];
  await w.answers.sync();
  w.down = new Error("not there");
  for (const p of w.posts) await w.tap(p.id, "approve");
  w.down = null;
  await w.answers.sync();
  assert.deepEqual(w.decided.map(d => d.key).sort(), ["approval:a", "approval:b"]);
  w.approvals = [approval("c")];
  await w.answers.sync();
  w.down = Object.assign(new Error("no"), { reason: "own-request" });
  assert.equal((await w.tap(w.posts.at(-1).id, "approve")).result.outcome, "failed", "refused for good");
  w.down = null;
  w.approvals = [approval("d")];
  await w.answers.sync();
  w.down = new Error("not there");
  await w.tap(w.posts.at(-1).id, "approve");
  w.now += 86_400_001;
  await w.answers.sync().catch(() => undefined);
  assert.equal(w.closes.at(-1).outcome, "unknown");
});

test("a card that could not be updated is updated later", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  w.cardsDown = true;
  assert.equal((await w.tap(w.posts[0].id, "approve")).applied, true);
  assert.equal(w.closes.length, 0);
  w.cardsDown = false;
  await w.restart().answers.sync();
  await w.answers.sync();
  assert.deepEqual(w.closes.map(c => c.text), ["Allowed"]);
});

test("a delay keeps off the phone what is answered at the computer meanwhile", async () => {
  const w = world({ delayMs: 60_000, now: 2000 });
  w.approvals = [approval("a", { createdAt: 1000 }), approval("b", { createdAt: 1500 })];
  assert.equal(await w.answers.sync(), 61_000, "when to look again");
  w.end("approval:a", { reason: "answered", answeredFrom: { place: "computer" } });
  w.now = 61_500;
  await w.answers.sync();
  assert.deepEqual([sent(w), w.closes], [["approval:b"], []]);
});

test("not more than a few open cards; the next follow", async () => {
  const w = world();
  w.approvals = Array.from({ length: MAX_OPEN + 2 }, (_, i) => approval(`a${String(i).padStart(2, "0")}`, { createdAt: i }));
  await w.answers.sync();
  assert.equal(w.posts.length, MAX_OPEN);
  await w.tap(w.posts[0].id, "deny");
  await w.answers.sync();
  assert.equal(w.posts.length, MAX_OPEN + 1);
});

test("an expired request that is asked again gets a new card; an answered one that stays open does not", async () => {
  const w = world();
  w.approvals = [approval("a", { deadline: 20_000 })];
  w.items = [question("q")];
  await w.answers.sync();
  w.now = 20_001;
  await w.answers.sync();
  w.approvals = [approval("a", { deadline: 90_000 })];
  await w.answers.sync();
  assert.equal(sent(w).filter(k => k === "approval:a").length, 2);
  const stays = w.items;
  await w.tap(w.posts.find(p => p.request.key === "pkm.chat/q").id, "choice-0");
  w.items = stays;
  await w.answers.sync();
  assert.equal(sent(w).filter(k => k === "pkm.chat/q").length, 1);
});

test("nothing an agent wrote is in PKM's log", async () => {
  const w = world();
  w.approvals = [approval("a")];
  await w.answers.sync();
  w.down = Object.assign(new Error("cannot do npm test"), { reason: "busy" });
  await w.tap(w.posts[0].id, "approve");
  assert.ok(w.logs.length && !w.logs.join().includes("npm"));
});
