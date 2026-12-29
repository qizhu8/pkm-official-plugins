// How often the language of a text is recognized: node bench/languages.mjs <folder with <locale>.test: "file<TAB>sentence" lines>
import fs from "node:fs"; import path from "node:path";
import { codeOf, languageOf } from "../dist/index.js";
const dir = process.argv[2], cuts = { whole: t => t, "first 6 words": t => t.split(" ").slice(0, 6).join(" "), "first 3 words": t => t.split(" ").slice(0, 3).join(" ") }, rows = [];
for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".test"))) {
  const lang = codeOf(f.split(".")[0]), texts = [...new Set(fs.readFileSync(path.join(dir, f), "utf8").split("\n").map(l => l.split("\t")[1]).filter(Boolean))], row = { lang, sentences: texts.length };
  for (const [name, cut] of Object.entries(cuts)) for (const hint of [undefined, lang]) row[`${name}${hint ? ", in context" : ""}`] = +(100 * texts.filter(t => languageOf(cut(t), hint) === lang).length / texts.length).toFixed(1);
  rows.push(row);
}
const mean = { lang: "mean", sentences: rows.reduce((n, r) => n + r.sentences, 0) };
for (const k of Object.keys(rows[0]).slice(2)) mean[k] = +(rows.reduce((n, r) => n + r[k], 0) / rows.length).toFixed(1);
console.table([...rows, mean]);
