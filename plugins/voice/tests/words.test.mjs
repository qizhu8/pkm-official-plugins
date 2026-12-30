// What is said, by rules: numbers, markup, the one sentence of an event, secrets, long texts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf, firstSentence, Front, languageOf, pauseFor, phrase, secret, Sentences, speakNumbers, speaksLanguage, toRead, voiceLanguage, weigh, sayable, withDone, withNames } from "../dist/index.js";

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

test("the first sentence of an answer, not longer than one can listen", () => {
  const at = 0, needs = (name, text, lang = "en") => ({ kind: "needs", key: text, name, text, lang, at }), done = (name, text, lang = "en") => ({ kind: "done", key: name, name, text, lang, at }), failed = name => ({ kind: "failed", key: name, name, lang: "en", at });
  assert.equal(firstSentence("Done. The report has 12 sections and two open questions. More text."), "Done. The report has 12 sections and two open questions.");
  assert.ok(firstSentence(`The answer is ${"very ".repeat(200)}long, and then more.`).length < 400);
});

test("keys and passwords are never said", () => {
  for (const s of ["the token is ghp_abcdefghij0123456789KLMN", "password: hunter2hunter2", "密码是 abcd1234", "use sk-proj-abcdefghijklmnop1234", "key 3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a"]) assert.ok(secret(s), s);
  for (const s of ["The secret of good notes", "Chat 12 is finished", "internationalization is a long word"]) assert.ok(!secret(s), s);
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

test("the language of a sentence: by its script, by its words, and by the text around it when it is short", () => {
  for (const [text, lang] of [["会議は午後三時からです。", "ja"], ["회의는 오후 세 시입니다.", "ko"], ["La réunion est à trois heures.", "fr"], ["El informe está listo.", "es"], ["¿Listo?", "es"], ["Der Bericht ist fertig.", "de"], ["Il rapporto è pronto.", "it"], ["O relatório está pronto.", "pt"],
    ["Встреча в три часа.", "ru"], ["Зустріч о третій годині.", "uk"], ["Η συνάντηση είναι στις τρεις.", "el"], ["الاجتماع في الساعة الثالثة.", "ar"], ["बैठक तीन बजे है।", "hi"], ["Weekly report is finished.", "en"], ["README pull request merged", "en"], ["42", "en"],
    // Chinese with English words stays Chinese, however many they are; one の makes no Japanese.
    ["这个 plugin 的 test 已经跑完了。", "zh"], ["Work Item 还在 review，owner 是 David Smith from Finance", "zh"], ["最好的の味道在这里", "zh"], ["React の新しい version を試す", "ja"],
    // A name in another script changes nothing in a sentence of another language.
    ["Die Stadt 北京 ist groß und liegt im Norden des Landes.", "de"]]) assert.equal(voiceLanguage(text), lang, text);
  assert.deepEqual([voiceLanguage("東京都"), voiceLanguage("東京都", "ja"), languageOf("Bonjour"), languageOf("Bonjour", "fr"), languageOf("Backup failed", "fr")], ["zh", "ja", "en", "fr", "fr"]);
  assert.deepEqual(["zh-Hans-CN", "zh_HK", "no", "nb-NO", "pt-BR", "ja"].map(codeOf), ["zh", "yue", "nb", "nb", "pt", "ja"]);
  assert.deepEqual([speaksLanguage(["zh-CN"], "zh"), speaksLanguage(["zh-CN"], "yue"), speaksLanguage(["en-US"], "fr"), speaksLanguage(["da-DK"], "nb")], [2, 1, 0, 1]);
  assert.deepEqual([weigh("会議中です"), weigh("회의 중"), weigh("à bientôt"), weigh("Привет, мир")], [5, 3, 4, 4]);
});

test("other languages keep their own words: no Chinese or English is put into them", () => {
  const item = (kind, name, text, lang) => ({ kind, key: "k", name, text, lang, at: 0 });
  assert.deepEqual(toRead("# Titre\n\nVoici le texte de la note, il est en français.\n\n```\nx\n```\nEt la fin de la note.").sentences, ["Titre.", "Voici le texte de la note, il est en français.", "Il y a du code ici.", "Et la fin de la note."]);
  assert.deepEqual(toRead("Dit is de tekst van de notitie en die is in het Nederlands.\n\n```\nx\n```").sentences, ["Dit is de tekst van de notitie en die is in het Nederlands."], "no notice in a language PKM has no words in");
  assert.equal(phrase("rest", "fr"), "La suite est à l’écran.");
  assert.equal(phrase("rest", "nl"), "The rest is on the screen.");
  for (const [open, whole] of [["Je voudrais le rapport et", "Je voudrais le rapport de demain."], ["Ich brauche den Bericht und", "Ich brauche den Bericht bis morgen früh."], ["報告書が必要だけど", "明日までに報告書が必要です。"], ["보고서가 필요한데 그리고", "내일까지 보고서가 필요합니다."]]) assert.ok(pauseFor(open) > pauseFor(whole), open);
});

test("a name of the page that was heard wrong is put right only where a second reading has it and it sounds like it", () => {
  const page = sayable(["Jobs", "Outputs + logs", "Locks", "Key vaults", "Pull requests", "作业", "Streams", "Last changed 2027-01-04 by somebody", "42", "OK"]);
  assert.deepEqual(page, ["Jobs", "Outputs", "logs", "Locks", "Key vaults", "Pull requests", "作业", "Streams"]);
  for (const [heard, again, now, fixed] of [
    ["先打开 jokes 页面。", "先打开 Jobs 页面。", "先打开 Jobs 页面。", [["jokes", "Jobs"]]], ["进 keyvolts 找我们的。", "进 key vaults 找我们的", "进 Key vaults 找我们的。", [["keyvolts", "Key vaults"]]],
    ["打开 poll requests， 再看 drops", "打开 pull requests 再看 jobs", "打开 Pull requests， 再看 Jobs", [["poll requests", "Pull requests"], ["drops", "Jobs"]]], ["这个 poll request 是他的", "这个 pull requests 是他的", "这个 Pull request 是他的", [["poll request", "Pull request"]]],
    ["这个 pull request 是他的", "这个 pull requests 是他的", "这个 pull request 是他的", []], ["One key vault is enough.", "One key vaults is enough.", "One key vault is enough.", []], ["昨夜没有睡好。", "作业没有睡好。", "昨夜没有睡好。", []], ["The strings are long.", "The streams are long.", "The strings are long.", []],
    // It stays: really a joke, another name of the page, nothing alike, only written in small letters, a word too many.
    ["He told some jokes.", "He told some jokes.", "He told some jokes.", []], ["Open the logs page.", "Open the locks page.", "Open the logs page.", []], ["We went to the garden.", "We went to the streams.", "We went to the garden.", []],
    ["open the jobs", "open the Jobs", "open the jobs", []], ["Open it.", "Open jobs it.", "Open it.", []], ["Open the jokes.", "", "Open the jokes.", []]]) {
    const r = withNames(heard, again, page);
    assert.deepEqual([r.text, r.fixed.map(f => [f.was, f.now])], [now, fixed], heard);
  }
});

test("what he pressed beside a sentence says which name he meant; everyday words, other names of the page and the same word in one stay", () => {
  for (const [heard, done, now] of [["打开 jocks 看一下", ["Jobs"], "打开 Jobs 看一下"], ["He says open the jokes, then the chicks.", ["Checks", "Jobs"], "He says open the Jobs, then the Checks."], ["先点昨夜", ["作业"], "先点作业"], ["这个 pool request 是他的", ["Pull requests"], "这个 Pull request 是他的"], ["这个 pull request 是他的", ["Pull requests"], null], ["Open the pull request.", ["New pull request"], null],
    ["Let me look at this.", ["Logs"], null], ["This job took long.", ["Jobs"], null], ["One commit is enough.", ["Commits"], null], ["Open the logs.", ["Locks"], null], ["Jobs, no jokes.", ["Jobs"], null], ["今天的日子", ["日志"], null], ["Then I wait.", ["Save", "Jobs"], null]]) {
    const r = withDone(heard, done, ["Logs", "Locks", "Jobs"]);
    assert.deepEqual([r.text, r.fixed.length > 0], [now ?? heard, !!now], heard);
    if (now) assert.equal(r.fixed.reduceRight((t, f) => t.replace(f.now, f.was), r.text), heard);
  }
});
