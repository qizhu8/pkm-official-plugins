// What is said, by rules: numbers, markup, the one sentence of an event, secrets, long texts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { firstSentence, Front, joined, secret, Sentences, speakNumbers, toRead } from "../dist/index.js";

test("numbers, times, dates and money become words in the language around them", () => {
  for (const [text, want] of [
    ["2026年12月28日下午3:30开会", "二零二六年十二月二十八日下午三点三十分开会"], ["预算是1,250元，完成了35%", "预算是一千二百五十元，完成了百分之三十五"], ["共10005个，2.5倍", "共一万零五个，二点五倍"], ["2:05 出发", "两点零五分 出发"],
    ["I booked room 402 for 3:30 on January 5th.", "I booked room four hundred two for three thirty on January fifth."], ["It costs $1,250.", "It costs one thousand two hundred fifty dollars."], ["Released on 2026-12-28", "Released on December twenty eighth twenty twenty six"],
    ["PKM 5.1.43 is out", "PKM five point one point forty three is out"], ["这个 plugin 有 12 个 test", "这个 plugin 有 十二 个 test"], ["2-3 days", "two to three days"],
  ]) assert.equal(speakNumbers(text), want, text);
});

test("a streamed answer gives complete sentences without markup, code, tables and addresses", () => {
  const text = "# Result\nI found **two** notes, see [the first](https://x.example/a) and https://x.example/b now. e.g. this one.\n\n```js\nconst a = 1;\n\nb();\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n- Use `README` first\n- Then `const x = y()`\n$$\nE = mc^2\n$$\n第二个更好！真的？是的。";
  const whole = s => { const x = new Sentences(false); return [...s.flatMap(p => x.push(p)), ...x.end()]; };
  const all = whole([text]);
  assert.deepEqual(all.map(x => x.text || `(${x.what})`), ["Result", "I found two notes, see the first and now.", "e.g. this one.", "(code)", "(table)", "Use README first", "Then", "(formula)", "第二个更好！", "真的？", "是的。"]);
  assert.deepEqual(whole([...text]), all, "the same letter by letter");
  const soon = new Sentences();
  assert.deepEqual(soon.push("我找到了两篇相关的笔记，第一篇").map(x => x.text), ["我找到了两篇相关的笔记，"], "the first sound may start at a comma");
});

test("one event is one short sentence, several are joined", () => {
  const at = 0, needs = (name, text, lang = "en") => ({ kind: "needs", key: text, name, text, lang, at }), done = (name, text, lang = "en") => ({ kind: "done", key: name, name, text, lang, at }), failed = name => ({ kind: "failed", key: name, name, lang: "en", at });
  assert.equal(joined([needs("Tone study", "Is this the goal?")]).text, "Tone study asks: Is this the goal?");
  assert.equal(joined([needs("语气研究", "目标对吗？", "zh")]).text, "语气研究问：目标对吗？");
  assert.equal(joined([done("Weekly report", "All 12 sections are written.")]).text, "Weekly report is finished. All 12 sections are written.");
  assert.equal(joined([failed("Backup")]).text, "Backup failed.");
  assert.equal(joined([done("a"), done("b"), done("c")]).text, "Three tasks are finished.");
  assert.equal(joined([needs("a", "x"), failed("b"), done("c"), done("d")]).text, "a asks: x. b failed. Two tasks are finished.");
  assert.equal(joined([done("甲", "", "zh"), done("乙", "", "zh")]).text, "两项任务完成了。");
  assert.equal(firstSentence("Done. The report has 12 sections and two open questions. More text."), "Done. The report has 12 sections and two open questions.");
  assert.ok(firstSentence(`The answer is ${"very ".repeat(200)}long, and then more.`).length < 400);
});

test("keys and passwords are never said", () => {
  for (const s of ["the token is ghp_abcdefghij0123456789KLMN", "password: hunter2hunter2", "密码是 abcd1234", "use sk-proj-abcdefghijklmnop1234", "key 3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a"]) assert.ok(secret(s), s);
  for (const s of ["The secret of good notes", "Chat 12 is finished", "internationalization is a long word"]) assert.ok(!secret(s), s);
  assert.equal(joined([{ kind: "needs", key: "k", name: "Setup", text: "The password is hunter2hunter2", lang: "en", at: 0 }]).text, "This needs you: Setup.");
  assert.deepEqual(toRead("First line. The api key: abcd1234efgh. Last line.").sentences, ["First line.", "Last line."]);
});

test("a long text: no front matter, blocks are named once, no endless sentence", () => {
  const { sentences, lang } = toRead("---\ntitle: x\ntags: [a]\n---\n# 标题\n\n正文第一句。\n\n```\ncode\n```\n\n最后一句");
  assert.deepEqual([lang, sentences], ["zh", ["标题。", "正文第一句。", "这里有一段代码。", "最后一句。"]]);
  const long = toRead(`${"这一句非常非常长，".repeat(40)}完了。`).sentences;
  assert.ok(long.length > 4 && long.every(s => s.length <= 90), String(long.map(s => s.length)));
  assert.deepEqual(toRead("```\nonly code\n```").sentences, ["There is code here."]);
});

test("no word is left out: lists, letters, compounds, spelling", () => {
  const f = new Front("你 ni3\n好 hao3\n你好 ni2 hao3\n的 de5", "chat ʧ ˈ æ t\nroom ɹ ˈ u m\nmeeting m ˈ i t ɪ ŋ\nwork w ˈ ɜ ɹ k");
  assert.equal(f.tokens("你好").tokens.join(" "), "ni2 hao3 .");
  assert.equal(f.tokens("ChatRoom 的 meetings").tokens.join(""), "ʧˈæt ɹˈum de5 mˈitɪŋz.".replace(" de5", " de5"));
  assert.ok(f.tokens("PKM").tokens.join("").startsWith("pˈi kˈA ˈɛm"));
  assert.ok(f.tokens("Priya").tokens.length > 4, "an unknown name is spelled by rules");
  assert.deepEqual(f.tokens("...").tokens, []);
  assert.deepEqual(f.tokens("你的 Привет").unknown.length > 0, true);
});
