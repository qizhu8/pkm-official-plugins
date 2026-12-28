// What may be answered from the own chat and how, the user's other computers, and the rules for drafts. With a real browser:
// kernel.e2e.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, commandOf, Drafts, OwnChat, readPeer, tidy, waiting } from "../dist/index.js";

const MINUTE = 60_000;
const approval = (id, more = {}) => ({ id, version: `v-${id}`, level: "tap", title: `Codex wants ${id}`, owner: "pkm.mcp", action: "tools.invoke", resource: "x", createdAt: 1, detail: { kind: "command", action: `Run ${id}`, arguments: { command: `run ${id}` }, askedBy: { name: "Codex" } }, ...more });
const ask = (key, kind, actions) => ({ key, severity: "warn", reason: key, raisedAt: "2026-12-28T00:00:00Z", ask: { version: `v-${key}`, kind, title: `About ${key}`, from: { name: "Chat" }, actions: actions.map(a => ({ label: a.id, remote: "tap", ...a })) } });

function world({ needs = { approvals: [], items: [] }, portal = null, store = {} } = {}) {
  const w = { now: 1_800_000_000_000, needs, portal, store, sent: [], calls: [], write: { state: "sent" } };
  w.ctx = {
    id: "pkm.teams", dataDir: "/", log: { warn() {} }, publish: async () => undefined,
    store: { get: async key => ({ value: structuredClone(w.store[key] ?? null) }), commit: async ({ changes }) => { for (const { key, value } of changes) if (value === null) delete w.store[key]; else w.store[key] = structuredClone(value); }, list: async () => ({ entries: [] }) },
    call: async (cap, method, params) => {
      w.calls.push([cap, method, params]);
      if (cap === "pkm.needs") return method === "list" ? structuredClone(w.needs) : w.reply ?? { state: "done" };
      if (cap === "pkm.portal" && w.portal) return w.portal(method, params);
      if (cap === "pkm.settings") return { value: "en" };
      throw new Error("not here");
    },
  };
  w.fresh = () => w.own = new OwnChat(w.ctx, () => w.now, async text => { w.sent.push(text); return w.write; }, () => undefined);
  w.fresh();
  let n = 0;
  w.say = async (...texts) => { w.now += 1000; const list = texts.map(text => ({ id: w.now + n++, mine: true, from: "", text })); await w.own.take(list, list.at(-1).id); return w.sent.at(-1); };
  w.answers = () => w.calls.filter(c => c[1] === "answer").map(c => c[2]);
  return w;
}

test("commands: a number, a yes in words, a letter, a text", () => {
  const of = text => { const { lang: _, ...c } = commandOf(text, ["Desk", "2"]) ?? { kind: null }; return c; };
  assert.deepEqual(["Pkm 3", "pkm #3 Yes", "pkm 3, 好", "pkm 3 B", "pkm 3 no, tomorrow is better.", "pkm 3 dark green", "pkm 3: ok", "pkm desk", "pkm 2", "pkm 3000"].map(of), [
    { kind: "item", n: 3 }, { kind: "item", n: 3, word: "yes", rest: undefined }, { kind: "item", n: 3, word: "yes", rest: undefined }, { kind: "item", n: 3, word: "b", rest: undefined }, { kind: "item", n: 3, word: "no", rest: "tomorrow is better." },
    { kind: "item", n: 3, rest: "dark green" }, { kind: "item", n: 3, word: "yes", rest: undefined }, { kind: "computer", name: "Desk" }, { kind: "computer", name: "2" }, { kind: "unknown" }]);
  assert.deepEqual(["PKM: 3 yes", "pkmx", "say pkm"].map(t => commandOf(t, [])), [null, null, null]);
});

test("never from the chat: permissions, money, sign-ins, deletions, accepting work, unclear effects, what PKM keeps at the computer", async () => {
  const w = world({ needs: { approvals: [approval("plain"), approval("perm", { action: "permissions.network" }), approval("rm", { detail: { kind: "command", arguments: { command: "rm -rf x" } } }), approval("pay", { detail: { kind: "write", spend: 3, arguments: { a: 1 } } }),
    approval("odd", { detail: { summary: "?" } }), approval("here", { level: "computer" }), approval("own", { owner: "pkm.teams" })],
  items: [ask("a/q", "question", [{ id: "yes" }, { id: "no" }]), ask("a/signin", "sign-in", [{ id: "ok" }]), ask("a/accept", "question", [{ id: "accept-work" }, { id: "no" }]), ask("a/buy", "question", [{ id: "buy", effect: "spend" }, { id: "no" }]),
    ask("a/sure", "question", [{ id: "yes", confirm: "Really?" }]), ask("pkm.teams/draft:1", "draft", [{ id: "yes" }])] } });
  const list = await waiting(w.ctx), can = list.filter(x => x.choices.length).map(x => [x.key.split("#")[0], x.choices.map(c => c.word)]);
  assert.deepEqual(can.sort(), [["a/q", ["yes", "no"]], ["approval:plain", ["yes", "no"]]]);
  assert.equal(list.length, 6 + 5, "the others are named, not left out");
  for (const x of list.filter(x => !x.choices.length)) assert.equal(await answer(w.ctx, { key: x.key, choice: "approve", id: "own-1234567" }), "computer");
  assert.deepEqual(w.answers(), []);
});

test("an answer is for exactly the version that was shown, and given once", async () => {
  const w = world({ needs: { approvals: [approval("one")], items: [] } });
  await w.own.turn(true, w.now);
  assert.match(await w.say("pkm"), /^PKM: 1 waits for you\n1 Codex wants one \(Codex, .*run one.* · yes \/ no\n/);
  w.needs.approvals[0].version = "v-new";
  assert.equal(await w.say("pkm 1 yes"), "PKM: 1 has changed. Write: pkm");
  await w.say("pkm");
  const n = /^(\d+) Codex/m.exec(w.sent.at(-1))[1];
  assert.equal(await w.say(`pkm ${n} yes`, `pkm ${n} yes`), `PKM: ${n} answered: yes\nThere is no number ${n}. Write: pkm`);
  assert.deepEqual(w.answers().map(a => [a.key, a.version, a.action]), [["approval:one", "v-new", "approve"]]);
  assert.equal(await w.say("pkm 77 yes"), "PKM: There is no number 77. Write: pkm");
  assert.equal(await w.say("pkm 1"), "PKM: There is no number 1. Write: pkm", "not of the last list");
  // Words that change a yes, and an old list.
  await w.say("pkm");
  assert.match(await w.say(`pkm ${n} yes but only tomorrow`), /^PKM: Write: pkm \d+ yes \/ no$/);
  w.now += 61 * MINUTE;
  assert.match(await w.say(`pkm ${n} yes`), /There is no number/);
  assert.equal(w.answers().length, 1);
});

test("old messages, the ones before the switch and the same ones again are not answered; never more than 15 in ten minutes", async () => {
  const w = world();
  await w.own.take([{ id: w.now, mine: true, from: "", text: "pkm" }], w.now);
  assert.equal(w.sent.length, 0, "off");
  await w.own.turn(true, w.now + 5000);
  await w.own.take([{ id: w.now + 4000, mine: true, from: "", text: "pkm" }], w.now + 5000);
  assert.equal(w.sent.length, 0);
  w.now += 20 * MINUTE;
  const old = { id: w.now - 11 * MINUTE, mine: true, from: "", text: "pkm" };
  await w.own.take([old], old.id);
  const fresh = { id: w.now, mine: true, from: "", text: "pkm" };
  await w.own.take([{ ...fresh, id: w.now - 1, mine: false }], 1);
  assert.equal(w.sent.length, 0);
  await w.own.take([fresh], fresh.id);
  w.fresh();
  await w.own.take([fresh], fresh.id);
  assert.equal(w.sent.length, 1, "also after a restart");
  for (let i = 0; i < 30; i++) await w.say("pkm");
  assert.equal(w.sent.length, 1 + 15);
});

test("another computer: its requests are answered there, if the user allowed it there; the one switched on last answers", async () => {
  const there = world({ needs: { approvals: [approval("far")], items: [] } });
  let turn = { on: false, since: 0 };
  const w = world({ portal: async (method, p) => {
    if (method === "nodes.list") return { self: { identity: { hostId: "h1", alias: "Desk" } }, nodes: [{ identity: { hostId: "h2", alias: "Linux" }, presence: "online" }, { identity: { hostId: "h3", alias: "Friend" }, presence: "online" }] };
    if (method === "trust.list") return { peerTrust: { h2: { ownership: "mine" }, h3: { ownership: "friend" } } };
    assert.equal(p.node, "h2", "never a computer that is not the user's");
    const said = p.tool === "teams_status" ? { ...await there.own.here(), ...turn } : { outcome: await there.own.answerHere(p.arguments) };
    return { result: { content: [{ text: JSON.stringify(said) }] } };
  } });
  await w.own.turn(true, w.now);
  assert.match(await w.say("pkm"), /^1 Codex wants far \(Codex, Linux\) · at the computer$/m, "not allowed there");
  await there.own.allowThere(true);
  assert.match(await w.say("pkm"), /^1 Codex wants far \(Codex, Linux\): .* · yes \/ no$/m);
  assert.equal(await w.say("pkm 1 no use the other branch"), "PKM: 1 answered: no");
  assert.deepEqual(there.answers().map(a => [a.key, a.action, a.text]), [["approval:far", "deny", "use the other branch"]]);
  assert.deepEqual(w.answers(), []);
  await there.own.allowThere(false);
  assert.equal(await there.own.answerHere({ key: "approval:far#v-far", choice: "approve", id: "own-12345678" }), "computer");
  turn = { on: true, since: w.now + 1 };
  const before = w.sent.length;
  await w.say("pkm");
  assert.deepEqual([w.sent.length, await w.own.on(), (await w.own.state()).ownOther], [before, false, "Linux"]);
});

test("what another computer says is checked", () => {
  const here = waiting => ({ v: 1, on: false, since: 0, here: { version: "5", tasks: 1, problems: [], waiting } });
  const r = readPeer(here([{ key: "x/approval:1#v", title: { en: "A\u202e", zh: "B" }, from: "C", body: { en: "b".repeat(9000), zh: "" }, choices: [{ id: "approve", word: "yes", label: { en: "Yes" } }, { id: "x", word: "sudo", label: { en: "?" } }, 7] }, { title: 3 }, null]), "h2", "Linux");
  assert.equal(r.here.waiting.length, 1);
  assert.deepEqual([r.here.waiting[0].key, r.here.waiting[0].choices.length, r.here.waiting[0].body.en.length <= 1201], ["h2/approval:1#v", 1, true]);
  for (const bad of [null, {}, { v: 2 }, { v: 1, here: null }]) assert.equal(readPeer(bad, "h2", "L"), null);
});

// ---- drafts -----------------------------------------------------------------------------------------------------------------------
function desk() {
  const w = world(), chat = "19:p@unq.gbl.spaces";
  Object.assign(w, { look: { id: chat, at: w.now, read: 0, mine: false, from: "Kim" }, text: "Yes, gladly.", asked: 0, out: [], result: { state: "sent" }, has: true });
  const call = w.ctx.call;
  w.ctx.fanout = async (_c, method) => ({ results: [{ provider: "p", ok: true, value: method === "describe" ? { kind: "copilot", label: "P", configured: true, auth: "ok", embeddings: false } : { models: [{ id: "m", label: "M", status: "active", capabilities: { tools: true } }] } }] });
  w.ctx.call = async (cap, method, p, o) => cap === "pkm.model" ? (w.asked++, { text: w.text }) : cap === "pkm.attention" ? (w.cards = p.items, {}) : call(cap, method, p, o);
  w.start = () => w.d = new Drafts(w.ctx, () => w.now, { read: async () => ({ ok: true, newest: { id: w.look.at, mine: w.look.mine }, stored: 1, list: [{ id: w.look.at, mine: w.look.mine, from: "Kim", text: w.has ? "Lunch?" : "" }] }), look: async () => w.look, send: async (c, t) => { w.out.push([c, t]); return w.result; }, account: async () => "Sam · s@x" }, () => undefined);
  w.start();
  w.come = () => { w.look = { ...w.look, at: w.now, mine: false }; w.d.want(chat, "Kim", "person", w.now); };
  w.pass = async s => { for (let i = 0; i < s; i += 5) { w.now += 5000; const next = await w.d.follow([w.look]); if (next) await w.d.make(next); } return (await w.d.state()).drafts; };
  return w;
}
test("a draft is made once the chat is quiet, and not when the user answered or nothing is needed", async () => {
  const w = desk();
  w.come();
  assert.equal((await w.pass(25)).length, 0);
  w.look = { ...w.look, at: w.now }; // one more line
  assert.equal((await w.pass(25)).length, 0);
  const [d] = await w.pass(15);
  assert.deepEqual([d.text, d.state, w.asked, "chat" in d], ["Yes, gladly.", "ready", 1, false]);
  w.look = { ...w.look, at: w.now + 1, mine: true };
  assert.deepEqual(await w.pass(5), [], "the user answered in Teams");
  w.come(); w.look.mine = true;
  assert.deepEqual([await w.pass(60), w.asked], [[], 1]);
  w.text = "NONE"; w.come();
  assert.deepEqual([await w.pass(60), w.asked], [[], 2]);
  w.has = false; w.come();
  await w.pass(60);
  assert.deepEqual([(await w.d.state()).draftFailed.why, w.asked], ["no-text", 2]);
});
test("only the shown text goes out; not certain is not sent again; a restart in between is not certain", async () => {
  const w = desk();
  w.come();
  let [d] = await w.pass(40);
  const card = w.cards[0], respond = (action, state = card.ask.state, text) => w.d.respond({ key: card.key, action, state, text });
  assert.equal((await respond("send", "another state")).state, "stale");
  w.look = { ...w.look, at: w.now + 1 };
  assert.deepEqual([(await respond("send")).state, w.out.length], ["stale", 0], "something newer came");
  assert.equal((await w.d.send(d.id, d.text)).state, "outdated");
  await w.d.renew(d.id);
  [d] = (await w.d.state()).drafts;
  assert.equal(d.state, "ready");
  w.result = { state: "not-sent", why: "draft" };
  assert.deepEqual(await w.d.send(d.id, "Mine\u202e now"), { state: "not-sent", why: "draft" });
  assert.deepEqual((await w.d.state()).drafts.map(x => [x.state, x.text]), [["ready", "Mine now"]]);
  w.result = { state: "unknown" };
  await w.d.send(d.id, d.text);
  assert.deepEqual([(await w.d.send(d.id, d.text)).state, w.out.length], ["unknown", 2], "never a second time");
  assert.deepEqual(w.cards[0].ask.actions.map(a => a.id), ["drop"]);
  w.store.drafts.drafts[0].state = "sending";
  w.start();
  assert.equal((await w.d.state()).drafts[0].state, "unknown");
  w.now += 25 * 60 * MINUTE;
  assert.deepEqual(await w.pass(5), []);
  assert.equal(tidy("```\nHi\tthere\n\n\n\nBye\u0007\n```"), "Hi there\n\nBye");
});
