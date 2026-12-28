// What a task costs: the same three tasks as measured with 0.5.0, counted the same way (support/replay.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlugin } from "../dist/index.js";
import { replay, TASKS } from "./support/replay.mjs";

/** Measured with the plugin 0.5.0 (`node tests/support/measure.mjs <its dist/index.js>`). */
const BEFORE = {
  "text in Notepad": { calls: 6, pictures: 6, total: 21144, repeated: 7251, most: 0.65 },
  "a form with an account question and a password": { calls: 9, pictures: 9, total: 33236, repeated: 11157, most: 0.65 },
  "a remote desktop (no elements)": { calls: 9, pictures: 9, total: 28281, repeated: 11162, most: 0.8 },
};

for (const [name, task] of Object.entries(TASKS)) test(`tokens: ${name}`, async () => {
  const r = await replay(createPlugin, task), before = BEFORE[name];
  assert.equal(r.state, "done", r.reason);
  console.log(`${name}: ${r.calls} calls, ${r.pictures} with a picture, ${r.total} tokens (0.5.0: ${before.calls}, ${before.pictures}, ${before.total}), ${r.repeated} of them begin like the call before`);
  assert.ok(r.total <= before.total * before.most, `${r.total} tokens, before ${before.total}`);
  assert.equal(r.calls, before.calls, "not by doing less: the same steps");
  assert.ok(r.total - r.repeated < (before.total - before.repeated) * 0.6, "what no cache can take fell more");
});
