import assert from "node:assert/strict";
import { test } from "node:test";
import { asksOnly, drops, filesIn, kept, means, names, ordinary } from "../dist/index.js";

test("a file named only as the source is not named to be changed", () => {
  for (const goal of ["Read his.txt, which is open in the text editor, and write a summary of it in a new document", "读一下his.txt，把摘要写到新文档里", "Lies his.txt und schreib eine Zusammenfassung in ein neues Dokument"]) assert.equal(means(goal, "his.txt"), false, goal);
  for (const goal of ["Add hello world in a new line at the end of his.txt", "Schreib die Zeile hello world ans Ende von his.txt, die Datei ist im Texteditor offen", "Insert a new table in his.txt"]) assert.equal(means(goal, "his.txt"), true, goal);
});

test("a name inside a Chinese sentence is found, without its neighbours", () => {
  const goal = "在文本编辑器里打开的his.txt末尾加一行 hello world";
  assert.equal(means(goal, "his.txt"), true);
  assert.deepEqual(filesIn(goal), ["his.txt"]);
  assert.equal(names("打开的this.txt末尾", "his.txt"), false);
});

test("a document that is open is meant in German and Chinese as well: no other one is opened for it", () => {
  const task = goal => ({ kind: "task", goal });
  for (const goal of ["在文本编辑器里打开的his.txt末尾加一行 hello world", "Schreib die Zeile hello world ans Ende von his.txt, die Datei ist im Texteditor offen"]) assert.equal(ordinary(task(goal)), false, goal);
  for (const goal of ["在记事本里写 hello world", "打开记事本，写 hello world", "Schreib hello world in den Editor"]) assert.equal(ordinary(task(goal)), true, goal);
});

test("throwing away what was not saved needs more than the file's name", () => {
  assert.equal(drops("Close his.txt"), false);
  assert.equal(drops("Close his.txt without saving"), true);
  assert.equal(drops("关闭his.txt，不保存"), true);
  assert.deepEqual(kept("HIS: 12\tgedit.exe\this.txt\tdrop"), { is: "page", window: 12, app: "gedit.exe", name: "his.txt", asks: false, drop: true });
  assert.equal(asksOnly("Which buttons are at the top of the window that is open in the text editor?"), true);
});
