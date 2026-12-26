// The few commands and the texts of the answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { clean, commandOf, computerText, helpText, readPeer, statusText, unknownText } from "../dist/index.js";

const NAMES = ["DESK", "书房", "My Laptop"];
const NOW = new Date(2026, 11, 26, 15, 0).getTime();
const here = (name, more = {}) => ({ state: "online", here: { name, version: "5.1.39", tasks: 0, problems: [], waiting: [], ...more } });
const wait = (key, en, from) => ({ key, title: { en, zh: `批准：${en}` }, from });

test("only messages that start with the word pkm are commands; notes and PKM's own answers are not", () => {
  const cases = { pkm: "status", " PKM ": "status", "pkm status": "status", "Pkm  STATUS": "status", "pkm 状态": "status", "ｐｋｍ　状态": "status", "pkm help": "help", "pkm 帮助": "help",
    "pkm desk": "computer DESK", "pkm 书房": "computer 书房", "pkm my laptop": "computer My Laptop", "pkm restart": "unknown", "pkm yes": "unknown", "pkm status please": "unknown" };
  for (const [text, want] of Object.entries(cases)) { const c = commandOf(text, NAMES); assert.equal([c.kind, c.name].filter(Boolean).join(" "), want, text); }
  for (const text of ["", "status", "状态", "pkmstatus", "pkm: status", "PKM: 2 wait for you", "PKM: nothing waits for you", "buy pkm", "my note\npkm status", "pkm, status"]) assert.equal(commandOf(text, NAMES), null, text);
  assert.deepEqual([commandOf("pkm 状态", []).lang, commandOf("pkm status", []).lang, commandOf("pkm", []).lang], ["zh-hans", "en", undefined]);
});

test("the answer: what waits with numbers, then a line per computer", () => {
  const list = [here("DESK", { tasks: 2, problems: [{ kind: "disk", percent: 97 }, { kind: "crash", name: "Browser" }], waiting: [wait("a", "Allow: Portal", "Codex")] }),
    here("书房", { waiting: [wait("b", "A question", "PKM Chat")] }), { state: "offline", name: "OLD", since: NOW - 3_600_000 }, { state: "offline", name: "OLDER", since: new Date(2026, 11, 24, 9, 5).getTime() },
    { state: "no-answer", name: "SLOW" }, { state: "only-online", name: "PLAIN", version: "5.1.38" }];
  const numbers = new Map([["a", 7], ["b", 8]]);
  assert.equal(statusText(list, numbers, "en", NOW), ["PKM: 2 wait for you", "7 Allow: Portal (Codex, DESK)", "8 A question (PKM Chat, 书房)", "DESK: online, PKM 5.1.39, 2 tasks running, disk 97% full, Browser crashed",
    "书房: online, PKM 5.1.39", "OLD: offline since 14:00", "OLDER: offline since 2026-12-24 09:05", "SLOW: no answer yet", "PLAIN: online, PKM 5.1.38"].join("\n"));
  assert.match(statusText(list, numbers, "zh-hans", NOW), /^PKM: 2 项等你处理\n7 批准：Allow: Portal（Codex，DESK）\n/);
  // For a phone notification: only how many.
  assert.match(statusText(list, numbers, "en", NOW, false), /^PKM: 2 wait for you\nDESK: /);
  assert.equal(statusText([here("DESK")], new Map(), "en", NOW), "PKM: nothing waits for you\nDESK: online, PKM 5.1.39");
  assert.equal(computerText(list[0], numbers, "en", NOW), "PKM: DESK: online, PKM 5.1.39, 2 tasks running, disk 97% full, Browser crashed\n1 waits for you\n7 Allow: Portal (Codex)");
  assert.equal(computerText(here("DESK"), numbers, "en", NOW), "PKM: DESK: online, PKM 5.1.39\nnothing waits for you\nno problems");
  assert.equal(computerText(list[4], numbers, "zh-hans", NOW), "PKM: SLOW：暂无回应");
  assert.match(helpText(NAMES, "en"), /^PKM: pkm status: all computers\npkm DESK: one computer\nAlso: 书房, My Laptop\nIt only shows/);
  assert.equal(unknownText("en"), "PKM: Unknown. Write: pkm help");
});

test("an answer always fits into a link, however much there is", () => {
  const many = Array.from({ length: 30 }, (_, i) => here(`书房的电脑${i}`, { tasks: 5, problems: [{ kind: "plugin", name: "语义搜索插件语义搜索" }], waiting: Array.from({ length: 9 }, (_, j) => ({ key: `${i}/${j}`, title: { en: "一项很长的操作需要你的批准".repeat(3), zh: "一项很长的操作需要你的批准".repeat(3) }, from: "代理程序" })) }));
  for (const lang of ["en", "zh-hans"]) for (const text of [statusText(many, new Map(), lang, NOW), statusText(many, new Map(), lang, NOW, false), computerText(many[0], new Map(), lang, NOW), helpText(many.map(m => m.here.name), lang)]) {
    assert.ok(encodeURIComponent(text).length <= 1900 && text.length <= 1000 && text.startsWith("PKM: "), `${encodeURIComponent(text).length}`);
  }
  assert.match(statusText(many, new Map(), "en", NOW), /\+\d+ more in PKM[\s\S]*\+\d+ more computers$/);
});

test("names stay, contents go: links, paths, codes and invisible characters", () => {
  const cases = { "Open https://contoso.com/x?token=1 now": "Open … now", "Read /home/sam/secret.txt": "Read …", "Read C:\\Users\\sam\\a.txt, please": "Read …, please", "Key ghp_0123456789abcdefghijABCDEFGHIJ!": "Key …!", "a\u202eb\u0007c\nd": "a b c d",
    "GitHub Sync: 2/3 failed": "GitHub Sync: 2/3 failed" };
  for (const [text, want] of Object.entries(cases)) assert.equal(clean(text, 60), want);
  assert.equal([...clean("x".repeat(99), 40)].length, 40);
  assert.equal(clean({ a: 1 }), "");
});

test("what another computer says is checked: its own name and numbers only, nothing unknown", () => {
  const peer = readPeer({ v: 1, on: true, since: 5, here: { name: "I am DESK", version: "5.1.39", tasks: -3, problems: [{ kind: "disk", percent: 1e9 }, { kind: "evil", name: "x" }, { kind: "plugin", name: "see https://evil.example" }],
    waiting: [{ key: "host-a/approval:1#v", title: { en: "Allow: x\ny" }, from: "Codex" }, { key: 5, title: { en: "z" } }, { title: "no key" }] } }, "host-b", "LAPTOP");
  assert.deepEqual(peer, { turn: { on: true, since: 5 }, here: { name: "LAPTOP", version: "5.1.39", tasks: null, problems: [{ kind: "disk", percent: 100 }, { kind: "plugin", name: "see …" }],
    waiting: [{ key: "host-b/approval:1#v", title: { en: "Allow: x y", zh: "Allow: x y" }, from: "Codex" }] } });
  for (const bad of [null, "x", {}, { v: 2, here: {} }, { v: 1 }, { v: 1, here: "x" }]) assert.equal(readPeer(bad, "h", "n"), null);
});
