// A window that opens again never loses a page: by hand only and back, with several windows, also when the browser does not bring them back
// by itself, and when what it wrote down cannot be read. The whole matrix (Edge, Chrome, 20 pages, slow disk, policies): perf/pages-matrix.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setup, kept } from "./support/again.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available } from "./support/kernel.mjs";
import { until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };

test("two windows with three pages each, there and back: all of them, and nothing is left written down", options, async t => {
  const p = await setup(t, engine.executable);
  if (!p) return;
  const b = await p.open("a", 3, 2);
  assert.deepEqual(await b.control(), { lost: [], extra: 0 });
  assert.deepEqual(await b.hand(), { lost: [], extra: 0 });
  assert.deepEqual(kept.openNow(b.profile).map(w => w.pages.length), [3, 3], "in two windows as before");
  assert.deepEqual([b.noted(), fs.existsSync(path.join(b.folder, "session-before")), (await b.me()).pages], [false, false, null]);
});

test("a browser that opens without its pages, whatever it is told: they are opened by their addresses, and it is said beforehand the next time", options, async t => {
  // As a policy or another version of a browser might do it.
  const p = await setup(t, engine.executable, { forget: true });
  if (!p) return;
  const b = await p.open("b", 2, 2);
  assert.equal((await b.me()).careful, false);
  assert.deepEqual((await b.control()).lost, []);
  assert.equal((await b.me()).careful, true, "said before anything closes");
  assert.deepEqual((await b.hand()).lost, []);
  assert.equal(b.noted(), false);
});

test("what cannot be read is not passed over: he is told, and what is known is offered", options, async t => {
  const p = await setup(t, engine.executable, { forget: true });
  if (!p) return;
  const b = await p.open("c", 2, 1);
  // As an encrypted file, or a later version of it: written so by the browser.
  const S = path.join(b.profile, "Default/Sessions"), spoil = setInterval(() => { try { for (const f of fs.readdirSync(S)) { const fd = fs.openSync(path.join(S, f), "r+"); fs.writeSync(fd, Buffer.from([9]), 0, 1, 4); fs.closeSync(fd); } } catch { /* the next time */ } }, 20);
  t.after(() => clearInterval(spoil));
  await p.rb("control", { identity: b.id });
  const note = JSON.parse(fs.readFileSync(path.join(b.folder, "pages.json"), "utf8"));
  assert.deepEqual([note.to, note.missing, note.windows], ["control", null, []], "it says that it does not know");
  clearInterval(spoil);
  // Something known did not come back: listed, for him only, and opened on his click.
  fs.writeFileSync(path.join(b.folder, "pages.json"), JSON.stringify({ at: Date.now(), to: "control", windows: [{ pages: b.all.map(url => ({ url })) }], missing: b.all }));
  assert.deepEqual((await b.me()).pages, { count: 2, missing: 2, to: "control" });
  assert.deepEqual((await p.rb("pages.get", { identity: b.id })).urls, b.all);
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser", method: "pages.get", params: { identity: b.id }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  await p.rb("pages.open", { identity: b.id }); await p.rb("pages.done", { identity: b.id });
  await until(async () => !(await b.lost()).lost.length, "opened");
  assert.equal((await b.me()).pages, null);
  assert.equal(fs.statSync(b.folder).mode & 0o77, 0, "for his account only");
});
