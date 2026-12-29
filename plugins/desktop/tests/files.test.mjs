// Names, folders, what may not be pressed and what speaks against a file (src/files.ts), without a browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL("../src/files.ts", import.meta.url))], bundle: true, format: "esm", platform: "node", write: false });
const f = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const items = (...names) => names.map(name => ({ name, values: { name, file: `C:\\Lists\\${name}.tsv` }, state: "open" }));

test("names: columns and the day, only what Windows takes, and never two alike", () => {
  assert.deepEqual(f.plan("{name}_{date}.tsv", items("North", "north", "a/b:c?", "CON", "North"), "2027-01-03"), { files: ["North_2027-01-03.tsv", "north_2027-01-03 (2).tsv", "b_c__2027-01-03.tsv", "CON_2027-01-03.tsv", "North_2027-01-03 (3).tsv"], twice: 2 });
  assert.deepEqual(f.plan("{name}.tsv", items("con", "x. "), "d").files, ["_con.tsv", "x.tsv"]);
  assert.equal(f.nameFor("{file}", { file: "C:\\Lists\\North.tsv" }, "d"), "North.tsv");
  assert.equal(f.numbered("v1.2 final", 2), "v1.2 final (2)");
  assert.deepEqual([f.badPattern("{name}.tsv", ["name"]), f.badPattern("{town}.tsv", ["name"]), f.badPattern("../{name}", ["name"]), f.badPattern(" ", ["name"]), f.badPattern("{name", ["name"])], [null, "column", "name", "name", "name"]);
});

test("what is suggested: the agent's first, then the column with the task's name, and a folder of this job", () => {
  const job = { title: "March: results", items: [1, 2].map(n => ({ name: `80${n}`, state: "open", values: { name: `80${n}`, task: `Town ${n}` } })) };
  assert.deepEqual(f.patterns(job, "{task}.tsv"), ["{task}.tsv", "{task}_{date}.tsv", "{name}_{date}.tsv"]);
  assert.equal(f.patterns(job, "{nobody}.tsv")[0], "{task}_{date}.tsv");
  assert.deepEqual(f.folders(job, "C:\\Users\\me", "D:\\Out"), ["D:\\Out", "C:\\Users\\me\\Downloads\\March_ results"]);
  assert.deepEqual(f.folders({ title: "x", items: items("a") }, "/home/me", "Out"), ["/home/me/Downloads/x", "C:\\Lists"]);
});

test("what would change the tool is not pressed; what only opens or closes is", () => {
  for (const no of ["Mark as completed", "Mark as completed after the download", "Disable", "Delete task", "Set as done", "Archive", "Finish task", "标记为已完成", "删除", "停用任务"]) assert.ok(f.changes(no), no);
  for (const yes of ["Download results - Advanced", "Download", "Cancel", "Close", "Actions", "With reader names", "Only completed entries", "Finished tasks", "Completed", "下载结果", "已完成"]) assert.ok(!f.changes(yes), yes);
});

test("much smaller than the others, and the number of lines with or without a header", () => {
  const all = [100, 4000, 5000, 6000].map(size => ({ file: { name: "x", size } }));
  assert.deepEqual(all.map(i => f.small(i, all)), [true, false, false, false]);
  assert.equal(f.small(all[0], all.slice(0, 2)), false, "too few others to say");
  assert.equal(f.small(all[0], all.slice(0, 1), [{ size: 5000 }, { size: 6000 }]), true, "those of an earlier run count");
  assert.deepEqual([250, 251, 249, 300].map(lines => f.linesFit({ said: 250, lines })), [true, true, false, false]);
  assert.deepEqual([999, 1536, 3 * 1024 * 1024].map(f.sizeOf), ["999 B", "1.5 KB", "3.0 MB"]);
});
