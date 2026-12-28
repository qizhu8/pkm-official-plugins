// node tests/support/measure.mjs [dist/index.js of a version]: the tokens of the three tasks with that version.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { replay, TASKS } from "./replay.mjs";

const { createPlugin } = await import(pathToFileURL(path.resolve(process.argv[2] ?? new URL("../../dist/index.js", import.meta.url).pathname)).href);
for (const [name, task] of Object.entries(TASKS)) {
  const { each, task: _, heard, ...r } = await replay(createPlugin, task);
  console.log(name, JSON.stringify(r));
  if (process.env.EACH) console.table(each);
}
process.exit(0);
