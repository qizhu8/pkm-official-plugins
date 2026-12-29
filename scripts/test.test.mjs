// The test runner: what a change selects, and on a small repository of its own that a file which fails, hangs or leaves
// a process behind is reported and ended, and nothing else is.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { selectChanged } from "./test-select.mjs";

test("a change selects its plugin, a test file only itself, and other plugins' files that name what changed", () => {
  const texts = {
    "plugins/a/tests/unit.test.mjs": "", "plugins/a/tests/e2e.test.mjs": "",
    "plugins/b/tests/unit.test.mjs": "", "plugins/b/tests/uses-support.test.mjs": 'import "../../a/tests/support/kernel.mjs";',
    "plugins/c/tests/installs.test.mjs": 'const dir = path.join(here, "../a");', "scripts/test.test.mjs": "",
  };
  const all = Object.keys(texts), select = (...changed) => selectChanged(changed, all, f => texts[f]).map(f => f.replace(/^plugins\/|tests\/|\.test\.mjs$/g, ""));
  assert.deepEqual(select("plugins/a/src/index.ts"), ["a/unit", "a/e2e", "c/installs"]);
  assert.deepEqual(select("plugins/a/tests/support/other.mjs"), ["a/unit", "a/e2e", "b/uses-support", "c/installs"], "support files import each other");
  assert.deepEqual(select("plugins/a/tests/e2e.test.mjs"), ["a/e2e"]);
  assert.deepEqual(select("plugins/a/README.md", "AGENTS.md", "pkm-plugins.json"), []);
  assert.deepEqual(select("scripts/test.test.mjs"), ["scripts/test"]);
  for (const shared of ["test-support/pkm.mjs", "package-lock.json", "vendor/pkm-sdk.tgz", "scripts/test.mjs"]) assert.equal(select(shared).length, all.length, shared);
});

test("a run: side by side, each file with its own temp folder; one that hangs or leaves a process is ended, and only that", { skip: process.platform !== "linux" && "reads /proc" }, async t => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "repo-"))), tests = path.join(repo, "plugins/x/tests"), here = path.dirname(fileURLToPath(import.meta.url));
  const bystander = spawn("sleep", ["60"], { stdio: "ignore", env: { PATH: process.env.PATH } });
  t.after(() => { bystander.kill(); fs.rmSync(repo, { recursive: true, force: true }); });
  fs.mkdirSync(tests, { recursive: true });
  fs.mkdirSync(path.join(repo, "scripts"));
  fs.mkdirSync(path.join(repo, "tmp"));
  for (const f of ["test.mjs", "test-events.mjs", "test-select.mjs"]) fs.copyFileSync(path.join(here, f), path.join(repo, "scripts", f));
  const child = stdio => `const child = (await import("node:child_process")).spawn("sleep", ["61"], { detached: true, stdio: "${stdio}" }); child.unref(); fs.appendFileSync(${JSON.stringify(path.join(repo, "pids"))}, child.pid + "\\n");`;
  const write = (name, body) => fs.writeFileSync(path.join(tests, `${name}.test.mjs`), `import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import { test } from "node:test";\n${body}`);
  // Each of the two waits for the other: they pass only side by side.
  for (const [name, other] of [["one", "two"], ["two", "one"]]) write(name, `test("${name}", async () => { fs.writeFileSync(${JSON.stringify(repo)} + "/${name}", os.tmpdir());
    for (let i = 0; !fs.existsSync(${JSON.stringify(repo)} + "/${other}"); i++) { assert.ok(i < 400); await new Promise(r => setTimeout(r, 20)); } });`);
  write("wrong", 'test("adds", () => assert.deepEqual({ sum: 3 }, { sum: 4 }));');
  write("broken", 'import "./missing.mjs";');
  write("hangs", `test("fine", () => {}); test("waits for ever", async () => { ${child("ignore")} await new Promise(r => setTimeout(r, 1e6)); });`);
  write("leaves", `test("starts something", async () => { ${child("ignore")} });`);
  write("open", `test("ends", async () => { ${child("inherit")} });`);
  const run = (...args) => spawnSync(process.execPath, [path.join(repo, "scripts/test.mjs"), ...args], { encoding: "utf8", env: { ...process.env, TMPDIR: path.join(repo, "tmp"), PKM_REPO: "" } });
  const { status, stdout: out } = run("--jobs", "7", "--timeout", "6");
  assert.equal(status, 1, out);
  assert.match(out, /^✓ x\/one\.test\.mjs +[\d.]+ s  1 passed$/m);
  assert.match(out, /^✓ x\/two\.test\.mjs/m);
  assert.notEqual(fs.readFileSync(path.join(repo, "one"), "utf8"), fs.readFileSync(path.join(repo, "two"), "utf8"), "a temp folder each");
  assert.match(out, /^✗ x\/wrong\.test\.mjs .*1 failed\n    ✗ adds[^]*?-   sum: 4/m);
  assert.match(out, /^✗ x\/broken\.test\.mjs[^]*?Cannot find module .*missing\.mjs/m);
  assert.match(out, /^✗ x\/hangs\.test\.mjs .*STOPPED after 6\.0 s\n    not finished:\n      waits for ever\n    1 process\(es\) of it ran then \(stopped now\):\n +\d+ sleep 61$/m);
  assert.match(out, /^✗ x\/open\.test\.mjs .*STOPPED after 6\.0 s\n    every test had ended; something kept it open\n    1 process/m);
  assert.match(out, /^✗ x\/leaves\.test\.mjs[^]*?left 1 process\(es\) running \(stopped now\):\n +\d+ sleep 61$/m);
  assert.match(out, /^✗ 5 of 7 file\(s\) failed/m);
  const pids = fs.readFileSync(path.join(repo, "pids"), "utf8").trim().split("\n").map(Number), runs = pid => { try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
  assert.deepEqual([pids.length, pids.filter(runs)], [3, []], "what they started is gone");
  assert.ok(runs(bystander.pid), "nothing else was touched");
  assert.deepEqual(fs.readdirSync(path.join(repo, "tmp")).filter(f => f.startsWith("pkm-t-")), []);
  assert.equal(run("x/tests/one").status, 0, "one file alone");
  assert.equal(run("nothing-like-this").status, 2);
});
