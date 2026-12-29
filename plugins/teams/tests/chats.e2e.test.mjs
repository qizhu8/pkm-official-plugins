// The chats as Teams has them, what is new in them, messages that are not stored. On a real kernel, the real Real Browser and a fake Teams: support/kernel.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { connected, mayWrite, skip, until } from "./support/kernel.mjs";

// Each has its own kernel, browser, fake and folder: they run side by side.
describe("chats", { concurrency: true }, () => {
test("choose chats, and be told what is new in them", { skip, timeout: 240_000 }, async t => {
  const { teams, tm, own, allow, phase, kernel, restart, scratch, looked } = await connected(t, {});
  const { chats } = await tm("chats"), by = name => chats.find(c => c.name === name);
  assert.equal(chats.length, 63, "all but the system's and the deleted one");
  assert.deepEqual(chats.map(c => c.at), chats.map(c => c.at).toSorted((a, b) => b - a), "recent first");
  assert.deepEqual([by("Orion › General").kind, by("Orion › Launch").kind, by("Kim Falcon").kind, by("Alice Zhang 5").kind, by("Contoso merger 7").kind], ["channel", "channel", "person", "meeting", "channel"]);
  assert.deepEqual([by("Orion › General").at, chats.filter(c => !c.name).map(c => c.id)], [0, ["19:nameless@thread.v2"]]);
  let s = await tm("state");
  assert.deepEqual([s.chosen, s.heard], [[], []], "all off");
  const group = by("Alice Zhang 3") ?? chats.find(c => c.id.startsWith("19:a1b2c33@")), person = by("Alice Zhang 1"), other = by("Alice Zhang 2");
  await tm("listen", { id: group.id, mode: "tell", mention: false });
  s = await tm("listen", { id: person.id, mode: "tell" });
  assert.deepEqual(s.chosen.map(c => c.name).sort(), [group.name, person.name].sort());
  await assert.rejects(tm("listen", { id: "19:invented@thread.v2", mode: "tell" }), /does not have this chat/);
  await looked();
  // In a chosen one; in one that is off; one's own; one that was read elsewhere at once.
  teams.happens({ id: group.id, from: "Wei Zhang" });
  teams.happens({ id: other.id, from: "Wei Zhang" });
  teams.happens({ id: person.id, from: "Alice Zhang", mine: true });
  s = await until("the news", async () => { const x = await tm("state"); return x.heard.length && x; }, 60_000);
  assert.deepEqual(s.heard.map(({ at, ...h }) => h), [{ name: group.name, kind: group.kind, from: "Wei Zhang" }]);
  teams.happens({ id: person.id, from: "Alice Zhang", read: true });
  const items = async () => (await kernel().call("capabilities.call", { capability: "pkm.attention", method: "list", params: {} })).items.filter(i => i.key.startsWith("pkm.teams/"));
  await until("the mark", async () => (await items()).length);
  assert.deepEqual((await items()).map(i => [i.key, i.count]), [["pkm.teams/new", 1]]);
  assert.doesNotMatch(JSON.stringify(await items()), /Zhang|merger/, "others see a number, no names");
  // Kept: the chosen ones and who wrote when. No text, and nothing of the chats that are off, anywhere in PKM.
  const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? e.name === "profile" || e.name === "profile-edge" ? [] : files(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []);
  const kept = files(path.join(scratch, "root")).filter(f => !/identities\//.test(f)).map(f => fs.readFileSync(f, "latin1")).join("\n");
  assert.ok(kept.includes(group.name));
  for (const name of [other.name, "Kim Falcon", "Orion", "the salary"]) assert.ok(!kept.includes(name), `“${name}” is stored`);
  // Agents and other callers: nothing.
  await assert.rejects(kernel().call("capabilities.call", { capability: "pkm.teams", method: "chats", params: {}, actor: "mcp:external/x" }).then(r => { throw new Error(`answered ${Object.keys(r)}`); }), e => !/answered/.test(e.message));

  await restart();
  s = await phase("on");
  assert.deepEqual([s.chosen.length, s.heard.length], [2, 1], "after a restart too, and told once");
  // Teams changes how it stores things: said, not guessed.
  teams.happens({ id: group.id, from: "Wei", break: true });
  await until("a refusal to guess", () => tm("chats").then(() => false, e => /stores its chats differently/.test(e.message)));
  s = await tm("forget");
  assert.deepEqual(s.heard, []);
  s = await tm("disconnect");
  assert.deepEqual([s.chosen, s.heard], [[], []]);
});

test("messages Teams has not stored are loaded by opening the chat; when that fails nobody says that there is nothing", { skip, timeout: 280_000 }, async t => {
  const { teams, tm, ask, own, allow, phase, kernel, looked } = await connected(t, { history: { "19:0f5cc6f1-1111-4222-8333-000000000011": 60 } });
  const chat = (await tm("chats")).chats.find(c => c.name === "Alice Zhang 1");
  const asked = tm("listen", { id: chat.id, mode: "draft" });
  await mayWrite(kernel, tm);
  await asked;
  await looked();
  teams.happens({ id: chat.id, html: "<p>So, what do you think?</p>", mine: false, unstored: true });
  await until("a draft", async () => (await tm("drafts")).drafts.length, 90_000);
  const seen = JSON.parse((await ask("state")).prompts[0].messages[1].content.split("\n").slice(1).join("\n")).messages;
  assert.deepEqual([seen.length, seen.at(-1).text, seen[0].text], [8, "So, what do you think?", "Old line 52"]);
  await ask("reply", { text: '{"points":[{"kind":"news","text":"x","n":3}]}' });
  await tm("summarize", { id: chat.id, span: Date.now() - 50 * 60_000 });
  let s = await until("a summary", async () => { const x = await tm("state"); return x.summaries.length && x; }, 90_000);
  assert.ok(s.summaries[0].blocks[0].messages >= 48, JSON.stringify(s.summaries[0].blocks[0]));
  assert.equal(teams.marks.length, 0, "nobody is told that it was read");
  // Teams gives nothing.
  teams.how({ noLoad: true });
  const other = (await tm("chats")).chats.find(c => c.name === "Alice Zhang 2");
  await tm("listen", { id: other.id, mode: "tell" });
  await tm("summaries", { drop: "" });
  await tm("summarize", { id: other.id, span: "week" });
  s = await until("a summary", async () => { const x = await tm("state"); return x.summaries.length && !x.summing.length && x; }, 90_000);
  assert.deepEqual([s.summaries[0].blocks[0].missing.why, /^load \(person\): not-loaded; no-messages;/.test(s.summaries[0].blocks[0].missing.details), s.sumFailed], ["no-messages", true, null]);
});

test("Teams' own order: pinned, the user's sections, also without a time or a record", { skip, timeout: 240_000 }, async t => {
  const mk = n => `19:0f5cc6f1-1111-4222-8333-${String(n + 10).padStart(12, "0")}_0f5cc6f1-1111-4222-8333-000000000001@unq.gbl.spaces`;
  const own = Array.from({ length: 12 }, (_, i) => ({ id: `s~${i}`, name: `Area ${i}`, folderType: "UserCreated", createdTime: 100 - i, conversations: [{ id: mk([11, 13, 16, 17, 19, 22, 23, 26, 29, 31, 32, 34][i]) }] }));
  own[5].conversations.push({ id: "19:space1@thread.tacv2" }, { id: "19:gone@thread.v2" }, { id: "19:meeting_gone@thread.v2" }, { id: "app-7", itemType: "app" });
  const { tm, own: browser, allow, phase } = await connected(t, { sections: [...own, { id: "f~", name: "Favorites", folderType: "Favorites", createdTime: 900, conversations: [{ id: "19:space1@thread.tacv2" }, { id: mk(1) }] }, { id: "m~", name: "MutedChats", folderType: "MutedChats", conversations: [{ id: mk(2) }] }] });
  const { groups, chats } = await tm("chats"), by = id => chats.find(c => c.id === id);
  assert.deepEqual([groups[0].pinned, groups[0].ids, groups.slice(1).map(g => g.name)], [true, ["19:space1@thread.tacv2", mk(1)], ["Project Falcon", ...own.map(g => g.name).reverse()]]);
  assert.deepEqual(groups.find(g => g.name === "Area 5").ids.map(id => [by(id)?.kind, !!by(id)?.name]), [["person", true], ["channel", true], ["group", false], ["meeting", false]], "in their order; one without a record is there, without a name");
  // A rule for one of them: its chats, also those Teams has no name for; what is not in a section stays off.
  let s = await tm("section", { id: "s~5", mode: "tell" });
  assert.deepEqual([s.sections.map(x => [x.name, x.mode, x.n]), s.chosen.length, s.chosen.every(c => c.section === "s~5" && c.mode === "tell")], [[["Area 5", "tell", 4]], 4, true]);
  await assert.rejects(tm("section", { id: "s~5", mode: "auto" }), /only in single chats/);
  s = await tm("listen", { id: mk(22), mode: "off" });
  assert.equal(s.chosen.length, 3);
  assert.equal((await tm("section", { id: "s~5", mode: "off" })).chosen.length, 0);
  const { text } = await tm("check");
  assert.match(text, /^list, pinned: entries, without a name, without a time: 2, 0, 1$/m);
  assert.match(text, /^list: in a group, without a record here: 2$/m);
  assert.doesNotMatch(text, /Area|Falcon/);
});
});
