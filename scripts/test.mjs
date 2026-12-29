#!/usr/bin/env node
// Runs the plugins' test files side by side.
//
//   npm test                              every plugin
//   npm test -- teams voice               these plugins (a path or a part of one also works: voice/tests/talk)
//   npm test -- --changed [base]          only what the changes since `base` (origin/main) can break, uncommitted ones too
//   options: --jobs <n>       files at once (or PKM_TEST_JOBS; default: a third of the cores)
//            --timeout <s>    limit per file (600, for what hangs): a file that takes longer is stopped and fails
//            --slow <n>       also list the n slowest test cases
//            --report <file>  every file and case with its time, as JSON
//            --list           only say which files would run
//
// Every file is a `node --test` of its own in its plugin's folder, with a temp folder of its own (TMPDIR). Whatever a
// file started is stopped when it ends; what it left running fails it. Set PKM_REPO for the tests on a real kernel
// (README, "Develop and test").
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { selectChanged } from "./test-select.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SLOW_FILE_MS = 60_000, IDLE_MS = 5000;

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { changed: { type: "boolean" }, list: { type: "boolean" }, jobs: { type: "string" }, timeout: { type: "string" }, slow: { type: "string" }, report: { type: "string" } } });
} catch (error) { fail(error.message); }
const options = args.values;
function fail(message) { console.error(message); process.exit(2); }
const number = (name, value, otherwise) => {
  if (value === undefined || value === "") return otherwise;
  if (!(Number(value) > 0)) fail(`${name} needs a number above 0, not "${value}"`);
  return Number(value);
};
// A third: many files run a kernel and a browser, more than one core each, and others test at the same time.
const jobs = Math.ceil(number("--jobs", options.jobs ?? process.env.PKM_TEST_JOBS, Math.max(2, Math.floor(os.availableParallelism() / 3))));
const limitMs = number("--timeout", options.timeout, 600) * 1000;
const slowest = Math.ceil(number("--slow", options.slow, 0));

// ---- which files ---------------------------------------------------------------------------------------------------

const all = fs.globSync(["plugins/*/tests/**/*.test.mjs", "scripts/*.test.mjs"], { cwd: repo, exclude: p => String(p?.name ?? p).endsWith("node_modules") }).map(f => f.split(path.sep).join("/")).sort();
/** Its plugin (or "scripts"), the folder it runs in, its path there, and its name in the output. */
const parts = f => {
  const [top, plugin, ...rest] = f.split("/");
  return top === "plugins" ? { plugin, cwd: path.join(repo, top, plugin), rel: rest.join("/"), name: `${plugin}/${rest.slice(1).join("/")}` } : { plugin: top, cwd: repo, rel: f, name: f };
};
let files = all, why = "";
if (options.changed) {
  const base = args.positionals[0] ?? "origin/main";
  if (args.positionals.length > 1) fail("--changed takes one base, no plugin names");
  const git = a => execFileSync("git", a, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).split("\n").filter(Boolean);
  let changed;
  try { changed = [...git(["diff", "--name-only", "--no-renames", git(["merge-base", base, "HEAD"])[0]]), ...git(["ls-files", "--others", "--exclude-standard"])]; }
  catch (error) { fail(`--changed: ${String(error.stderr || error.message).trim()}`); }
  files = selectChanged(changed, all, f => fs.readFileSync(path.join(repo, f), "utf8"));
  why = ` for ${changed.length} changed file(s) since ${base}`;
} else if (args.positionals.length) {
  const picked = new Set();
  for (const name of args.positionals) {
    const part = name.replace(/^\.\//, "").replace(/\/+$/, "").replace(/^plugins\//, "");
    const exact = all.filter(f => parts(f).plugin === part), found = exact.length ? exact : all.filter(f => f.includes(part));
    if (!found.length) fail(`no test file matches "${name}"; plugins: ${[...new Set(all.map(f => parts(f).plugin))].join(", ")}`);
    for (const f of found) picked.add(f);
  }
  files = all.filter(f => picked.has(f));
}
if (options.list) { console.log(files.join("\n")); process.exit(0); }
if (!files.length) { console.log(`no tests to run${why}`); process.exit(0); }

// The longest first, so that none of them runs alone at the end: by their last time, else those on a real kernel.
const timesFile = path.join(repo, "node_modules/.cache/pkm-tests/times.json");
let times = {};
try { times = JSON.parse(fs.readFileSync(timesFile, "utf8")); } catch { /* the first run */ }
const expected = f => times[f] ?? (f.includes(".e2e.") ? 30_000 : 1000);
const queue = files.toSorted((a, b) => expected(b) - expected(a));

// ---- what they get -------------------------------------------------------------------------------------------------

const runDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-t-")));
const env = { ...process.env };
// Coming from inside another `node --test`, this would turn every file's output into that runner's own format.
delete env.NODE_TEST_CONTEXT;
if (env.PKM_REPO) {
  // One kernel for all, as PKM's framework/tests/official.mjs gives it: a private copy, because another checkout may build
  // over it meanwhile. PKM_REPO is a built checkout, so not every file runs cargo there again.
  const exe = process.platform === "win32" ? ".exe" : "";
  const built = [env.PKM_KERNEL_BIN, env.PKM_KERNEL, path.join(env.PKM_REPO, `framework/kernel/target/debug/pkm-kernel${exe}`)].find(f => f && fs.existsSync(f));
  if (built) {
    const kernel = path.join(runDir, `pkm-kernel${exe}`);
    fs.copyFileSync(built, kernel);
    fs.chmodSync(kernel, 0o755);
    Object.assign(env, { PKM_KERNEL: kernel, PKM_KERNEL_BIN: kernel, PKM_KERNEL_BUILT: "1" });
  }
}

// ---- processes of a file -------------------------------------------------------------------------------------------

/**
 * What still runs of one file (Linux): its session, everything below its processes, and what carries its mark or temp
 * folder; a kernel's plugins and browsers may have a session of their own, or have lost their parent.
 */
function processesOf(run) {
  if (process.platform !== "linux") return [];
  const table = new Map();
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8"), [state, parent, , session] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (state !== "Z") table.set(Number(name), { pid: Number(name), parent: Number(parent), session: Number(session) });
    } catch { /* gone */ }
  }
  const read = (pid, file) => { try { return fs.readFileSync(`/proc/${pid}/${file}`, "utf8"); } catch { return ""; } };
  const mine = new Map();
  for (const p of table.values()) {
    if (p.session === run.pid || read(p.pid, "environ").split("\0").includes(`PKM_TEST_FILE=${run.dir}`) || read(p.pid, "cmdline").includes(`${run.dir}/`)) mine.set(p.pid, p);
  }
  for (let grown = true; grown;) {
    grown = false;
    for (const p of table.values()) if (!mine.has(p.pid) && mine.has(p.parent)) { mine.set(p.pid, p); grown = true; }
  }
  return [...mine.values()].map(p => ({ pid: p.pid, command: read(p.pid, "cmdline").split("\0").join(" ").trim() }));
}
const pause = ms => new Promise(r => setTimeout(r, ms));
const signal = (list, name) => { for (const { pid } of list) try { process.kill(pid, name); } catch { /* gone */ } };

/** Ask them to end, so that a kernel stops its plugins and browsers itself; then make sure. */
async function end(run) {
  let left = processesOf(run);
  signal(left, "SIGTERM");
  for (const until = Date.now() + 3000; left.length && Date.now() < until; left = processesOf(run)) await pause(100);
  for (let i = 0; left.length && i < 20; i++, left = processesOf(run)) { signal(left, "SIGKILL"); await pause(100); }
}

// ---- one file ------------------------------------------------------------------------------------------------------

const running = new Set();
let count = 0;

async function runFile(file) {
  const { plugin, cwd, rel, name } = parts(file), dir = path.join(runDir, String(++count));
  fs.mkdirSync(dir);
  const out = path.join(runDir, `${count}.out`), eventsFile = path.join(runDir, `${count}.events`), fd = fs.openSync(out, "w");
  const started = Date.now();
  // Its own session: a signal to this runner's terminal does not reach it, and what it starts can be told from the rest.
  const child = spawn(process.execPath, ["--test", "--test-reporter=spec", "--test-reporter-destination=stdout",
    `--test-reporter=${pathToFileURL(path.join(repo, "scripts/test-events.mjs")).href}`, `--test-reporter-destination=${eventsFile}`, rel],
  { cwd, env: { ...env, TMPDIR: dir, TEMP: dir, TMP: dir, PKM_TEST_FILE: dir }, stdio: ["ignore", fd, fd], detached: process.platform !== "win32" });
  fs.closeSync(fd);
  const run = { file, dir, pid: child.pid };
  running.add(run);
  let timedOut = false, then = [];
  const timer = setTimeout(() => { timedOut = true; then = processesOf(run).filter(p => !p.command.includes(rel)); void (process.platform === "linux" ? end(run) : child.kill("SIGKILL")); }, limitMs);
  // Not "close": a process left behind could hold the output open.
  const code = await new Promise(resolve => child.once("exit", (c, s) => resolve(c ?? s)).once("error", e => resolve(e.message)));
  clearTimeout(timer);
  const ended = Date.now(), ms = ended - started;
  // What a stopping kernel or browser still ends by itself gets a moment.
  let left = processesOf(run);
  for (const until = Date.now() + 3000; !timedOut && left.length && Date.now() < until; left = processesOf(run)) await pause(100);
  await end(run);
  running.delete(run);
  const events = (fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, "utf8") : "").split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } });
  const cases = events.filter(e => e.is !== "start" && !e.suite), of = is => cases.filter(e => e.is === is);
  const result = { file, plugin, name, ms, timedOut, left: timedOut ? then : left, code,
    cases: cases.map(({ is, name, ms, skip }) => ({ name, ms: Math.round(ms), result: skip !== undefined ? "skipped" : is })),
    passed: of("pass").filter(e => e.skip === undefined).length, skipped: cases.filter(e => e.skip !== undefined), failures: events.filter(e => e.is === "fail" && e.error) };
  // The file itself as a failed case: it ended without its tests having failed. That line says nothing.
  result.crashed = result.failures.some(f => f.name === rel);
  result.failures = result.failures.filter(f => f.name !== rel);
  result.ok = code === 0 && !timedOut && !result.left.length;
  // Something keeps the process open after the last test: a timer, a server, a child that nobody stopped.
  result.idle = events.length ? ended - Math.max(...events.map(e => e.at)) : 0;
  if (timedOut) {
    const over = events.filter(e => e.is !== "start").map(e => `${e.nesting} ${e.name}`);
    result.open = events.filter(e => e.is === "start").filter(e => { const i = over.indexOf(`${e.nesting} ${e.name}`); if (i >= 0) over.splice(i, 1); return i < 0; }).map(e => e.name).filter(n => !n.endsWith(".test.mjs"));
  }
  if (!result.ok) result.output = fs.readFileSync(out, "utf8");
  for (const f of [dir, out, eventsFile]) fs.rmSync(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return result;
}

// ---- the run -------------------------------------------------------------------------------------------------------

const seconds = ms => `${(ms / 1000).toFixed(1)} s`;
const indent = text => text.trimEnd().split("\n").map(l => `    ${l}`).join("\n");

function show(r) {
  const facts = [`${r.passed} passed`, r.failures.length && `${r.failures.length} failed`, r.skipped.length && `${r.skipped.length} skipped`].filter(Boolean).join(", ");
  console.log(`${r.ok ? "✓" : "✗"} ${r.name.padEnd(width)} ${seconds(r.ms).padStart(8)}  ${facts}${r.timedOut ? `  STOPPED after ${seconds(limitMs)}` : ""}`);
  if (r.ok) return;
  for (const f of r.failures) console.log(indent(`✗ ${f.name}${f.ms ? ` (${seconds(f.ms)})` : ""}\n${f.error}`));
  if (r.timedOut) console.log(indent(r.open.length ? `not finished:\n  ${r.open.join("\n  ")}` : "every test had ended; something kept it open"));
  if (r.left.length) console.log(indent(`${r.timedOut ? `${r.left.length} process(es) of it ran then` : `left ${r.left.length} process(es) running`} (stopped now):\n${r.left.slice(0, 10).map(p => `  ${p.pid} ${p.command.slice(0, 200)}`).join("\n")}`));
  // Without a failed case the reason is only in what it printed (an import that fails, a crash, a hang).
  if (r.crashed || !r.failures.length && !r.left.length) console.log(indent(r.output.split(/^ℹ tests /m)[0].trimEnd().split("\n").slice(-60).join("\n")));
}

let stopping = false;
async function stop(name) {
  stopping = true;
  console.error(`\n${name}: stopping ${running.size} file(s)`);
  queue.length = 0;
  await Promise.all([...running].map(end));
  fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  process.exit(130);
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => void stop(name));

const width = Math.max(...files.map(f => parts(f).name.length)), started = Date.now(), results = [];
console.log(`${files.length} file(s)${why}, ${Math.min(jobs, files.length)} at once`);
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
  for (let file; (file = queue.shift());) { const r = await runFile(file); if (stopping) return new Promise(() => {}); results.push(r); show(r); }
}));
const total = Date.now() - started;
fs.rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

for (const r of results) if (r.ok) times[r.file] = r.ms;
try { fs.mkdirSync(path.dirname(timesFile), { recursive: true }); fs.writeFileSync(timesFile, JSON.stringify(times)); } catch { /* only the order */ }
if (options.report) fs.writeFileSync(options.report, JSON.stringify({ ms: total, jobs, files: results.map(({ output, skipped, failures, passed, ...r }) => r) }, null, 1));

const skips = results.flatMap(r => r.skipped.map(s => s.skip || "no reason given"));
for (const reason of new Set(skips)) console.log(`- ${skips.filter(s => s === reason).length} skipped: ${reason}`);
if (slowest) {
  console.log("slowest cases:");
  for (const c of results.flatMap(r => r.cases.map(c => ({ ...c, file: r.name }))).sort((a, b) => b.ms - a.ms).slice(0, slowest)) console.log(`  ${seconds(c.ms).padStart(8)}  ${c.file}: ${c.name}`);
}
for (const r of results.filter(r => r.ms > SLOW_FILE_MS)) console.log(`! ${r.name} took ${seconds(r.ms)}: over a minute is a fault of the file (AGENTS.md, Tests)`);
for (const r of results.filter(r => !r.timedOut && r.idle > IDLE_MS)) console.log(`! ${r.name} ended ${seconds(r.idle)} after its last test: something it started keeps it open`);
const bad = results.filter(r => !r.ok), sum = results.reduce((n, r) => n + r.ms, 0);
console.log(`${bad.length ? `✗ ${bad.length} of ${results.length} file(s) failed: ${bad.map(r => r.name).join(", ")}` : `✓ ${results.length} file(s), ${results.reduce((n, r) => n + r.passed, 0)} tests passed`} in ${seconds(total)} (one after another: ${seconds(sum)})`);
process.exit(bad.length ? 1 : 0);
