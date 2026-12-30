// What a task costs: the same three tasks as measured with 0.5.0, counted the same way (support/replay.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlugin } from "../dist/index.js";
import { replay, TASKS } from "./support/replay.mjs";

/** Measured with 0.6.0-beta.3: the web tool of the user's 43 uploads. Its page is so deep that the elements of the menu and
 *  the dialog were not read, so every step began with a call that only asked for a picture. */
const BEFORE_BETA4 = { calls: 18, total: 47665 };

/** 0.7.0-beta.15: about 30 tokens more a call for what a task writes into the program's manual, which spares the next task whole calls.
 *  0.7.0-beta.9: about 20 tokens more a call for `done` of act, which spares the last call of a task. Measured with the plugin 0.5.0 (`node tests/support/measure.mjs <its dist/index.js>`). */
const BEFORE = {
  "text in Notepad": { calls: 6, pictures: 6, total: 21144, repeated: 7251, most: 0.7 },
  "a form with an account question and a password": { calls: 9, pictures: 9, total: 33236, repeated: 11157, most: 0.69 },
  // Until 0.7.0-beta.5 0.8: now about 110 tokens more a call: what is read in a picture is written down at once and not lost at a
  // limit, and the survey is offered all the time (a list of tools that changes costs more: no cache takes it).
  "a remote desktop (no elements)": { calls: 9, pictures: 9, total: 28281, repeated: 11162, most: 0.87 },
};

for (const [name, most] of [["an upload in a web tool", { calls: 11, share: 0.85 }], ["the same, planned in one", { calls: 4, share: 0.35 }]]) test(`calls and tokens: ${name}`, async () => {
  const r = await replay(createPlugin, TASKS[name]);
  assert.equal(r.state, "done", r.reason);
  console.log(`${name}: ${r.calls} calls, ${r.pictures} with a picture, ${r.total} tokens (0.6.0-beta.3, one step after the other: ${BEFORE_BETA4.calls}, ${BEFORE_BETA4.total})`);
  assert.deepEqual([r.calls, r.acts, r.reviews], [most.calls, 9, 1], "every action all the same, and the last button is reviewed once");
  assert.ok(r.total <= BEFORE_BETA4.total * most.share, `${r.total} tokens`);
});

for (const [name, task] of Object.entries(TASKS).filter(([n]) => BEFORE[n])) test(`tokens: ${name}`, async () => {
  const r = await replay(createPlugin, task), before = BEFORE[name];
  assert.equal(r.state, "done", r.reason);
  console.log(`${name}: ${r.calls} calls, ${r.pictures} with a picture, ${r.total} tokens (0.5.0: ${before.calls}, ${before.pictures}, ${before.total}), ${r.repeated} of them begin like the call before`);
  assert.ok(r.total <= before.total * before.most, `${r.total} tokens, before ${before.total}`);
  assert.equal(r.calls, before.calls, "not by doing less: the same steps");
  assert.ok(r.total - r.repeated < (before.total - before.repeated) * 0.6, "what no cache can take fell more");
});
