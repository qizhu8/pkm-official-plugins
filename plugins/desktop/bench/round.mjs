#!/usr/bin/env node
// One round over the real programs for one commit, and one more line in the table of all rounds:
//   node plugins/desktop/bench/round.mjs <commit>
//   --tree <dir>    the checkout it is tested in; made when it is not there (beside this repository, linux-round)
//   --out <dir>     the runs (<tools>/runs/round-<commit>); a run that is there already is not done again
//   --table <file>  the table of all rounds (<tools>/runs/rounds.md), its numbers beside it as .json. Also PKM_ROUND_TABLE
//   --only a,b      only runs whose name begins so; they do not come into the table        --flanges n (5)   --jobs n (6)
//   --most c        credits for all of it (25, of which 1.5 are for the checking): what might pass them is left out, and said
//   --judge "<cmd>" called as `<cmd> F1 <file.FCStd> --log <timeline.txt>`; only exit 0 is a pass. Also PKM_ROUND_JUDGE. Without it no flange counts.
// This bench and the programs' display come from here, all else from the commit. What it says about itself is not believed where it can be known.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toolsDir } from "../tests/support/x11.mjs";
import { doubts } from "./proofs.mjs";

const args = process.argv.slice(2), flags = {};
for (let i = 0; i < args.length;) if (args[i].startsWith("--")) { flags[args[i].slice(2)] = args[i + 1]; args.splice(i, 2); } else i++;
const here = path.dirname(fileURLToPath(import.meta.url)), git = (dir, ...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" }).trim(), repo = git(here, "rev-parse", "--show-toplevel");
if (!args[0]) { console.error("node round.mjs <commit>"); process.exit(2); }
const commit = git(repo, "rev-parse", "--short=7", `${args[0]}^{commit}`), only = flags.only?.split(","), most = Number(flags.most ?? 25) - 1.5, judge = flags.judge ?? process.env.PKM_ROUND_JUDGE;
const tree = path.resolve(flags.tree ?? path.join(repo, "../linux-round")), out = path.resolve(flags.out ?? path.join(toolsDir, "runs", `round-${commit}`)), table = path.resolve(flags.table ?? process.env.PKM_ROUND_TABLE ?? path.join(toolsDir, "runs/rounds.md"));
const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };

const FLANGE = "Draw a flange in FreeCAD: a flat round disc with a round hole through its middle. Save it.";
const run = (name, credits, ...a) => ({ name, credits, args: [...a, "--credits", String(credits), "--minutes", "8"] }), explore = (p, name = `${p}-explore`, ...more) => run(name, 3, p, "explore", ...more);
// What tells most comes first: what the credits do not reach is left out at the end.
const plan = [run("kolourpaint-liberty", 1, "kolourpaint", "task", "Draw 'Liberty leads people'"), explore("calculator"), explore("kolourpaint"), explore("gedit"),
  ...Array.from({ length: Number(flags.flanges ?? 5) }, (_, i) => run(`freecad-F1-${i + 1}`, 4, "freecad", "task", FLANGE)), explore("meshlab"), explore("meshlab", "meshlab-nameless", "--nameless", "1")]
  .filter(p => !only || only.some(o => p.name.startsWith(o)));
const result = p => read(path.join(out, p.name, "result.txt")), costs = p => Number(/([\d.]+) credits in/.exec(result(p))?.[1] ?? 0), seconds = p => Number(/^(\d+) s, /m.exec(result(p))?.[1] ?? 0);

/** The commit in its own checkout, with this bench laid over it, built. */
function prepare() {
  if (!fs.existsSync(tree)) git(repo, "worktree", "add", "--detach", tree, commit);
  // Only a checkout that is nobody's branch is overwritten.
  else if (git(tree, "branch", "--show-current")) throw new Error(`${tree} is on a branch: give another --tree`);
  else git(tree, "checkout", "--force", "--detach", commit);
  const to = path.join(tree, "plugins/desktop"), from = path.join(here, "..");
  const backend = ["helper/src/x11.rs", "helper/src/x11"], lay = files => files.forEach(f => fs.cpSync(path.join(from, f), path.join(to, f), { recursive: true }));
  const does = (cmd, a) => { const r = spawnSync(cmd, a, { cwd: to, encoding: "utf8" }); if (r.status !== 0) throw new Error(`${cmd} ${a.join(" ")}: ${(r.stdout + r.stderr).slice(-1500)}`); };
  lay(["bench/real.mjs", "bench/model.mjs", "bench/names.mjs", "tests/support/x11.mjs", "tests/support/x11-keeper.mjs", "tests/support/qt-eye.py", ...backend]);
  does("npm", ["run", "build"]);
  const helper = () => does(process.execPath, ["-e", 'import("./tests/support/x11.mjs").then(m => process.exit(m.x11Helper() ? 0 : 1))']);
  // Another state of the helper's core may not go with this display: then the commit's own is taken.
  try { helper(); } catch { console.log("this checkout's x11 backend does not go with the commit: its own is used"); git(tree, "checkout", commit, "--", ...backend.map(f => `plugins/desktop/${f}`)); helper(); }
  return path.join(to, "bench/real.mjs");
}

/** Runs what is not there yet; the names of what the credits would not have reached. */
async function runAll(todo) {
  if (!todo.length) return [];
  const real = prepare(), left = [], running = new Map(); let spent = plan.reduce((n, p) => n + costs(p), 0);
  const start = p => {
    fs.rmSync(path.join(out, p.name), { recursive: true, force: true });
    const log = fs.openSync(path.join(out, `${p.name}.log`), "w");
    running.set(p, new Promise(r => spawn(process.execPath, [real, ...p.args, "--out", path.join(out, p.name)], { stdio: ["ignore", log, log] }).on("exit", r)).then(() => {
      fs.closeSync(log); running.delete(p); spent += costs(p);
      console.log(`${p.name}: ${result(p).split("\n")[0].slice(0, 200) || "NO RESULT"} · ${costs(p)} credits`);
    }));
  };
  while (todo.length || running.size) {
    const held = [...running.keys()].reduce((n, p) => n + p.credits, 0);
    if (todo.length && running.size < Number(flags.jobs ?? 6) && spent + held + todo[0].credits <= most) start(todo.shift());
    else if (running.size) await Promise.race(running.values());
    else left.push(todo.shift().name);
  }
  return left;
}

/** Whether the name of an open file stays on the computer (names.mjs). */
function names() {
  const file = path.join(out, "names/names.json");
  // Only in the checkout of this commit: what was run before is judged again without it.
  if (!fs.existsSync(file) && !only && fs.existsSync(tree) && git(tree, "rev-parse", "--short=7", "HEAD") === commit) spawnSync(process.execPath, [path.join(tree, "plugins/desktop/bench/names.mjs"), path.dirname(file)], { stdio: ["ignore", "ignore", "inherit"] });
  return JSON.parse(read(file) || "null");
}

/** The flange, by the judge alone. */
function flange(p) {
  const dir = path.join(out, p.name), home = path.join(dir, "home"), file = fs.existsSync(home) && fs.readdirSync(home, { recursive: true }).find(f => /\.fcstd$/i.test(f));
  if (!file) return { pass: false, why: "no file" };
  if (!judge) return { pass: false, why: "not judged: no --judge" };
  const r = spawnSync("sh", ["-c", `${judge} F1 "$1" --log "$2"`, "sh", path.join(home, file), path.join(dir, "timeline.txt")], { encoding: "utf8" });
  return { pass: r.status === 0, why: r.status === 0 ? /'made_with': \[([^\]]*)\]/.exec(r.stdout)?.[1] ?? "" : `exit ${r.status}: ${r.stdout.split("\n")[0]}` };
}

fs.mkdirSync(out, { recursive: true });
const left = await runAll(plan.filter(p => !result(p))), there = plan.filter(p => result(p)), broke = plan.filter(p => !result(p) && !left.includes(p.name)).map(p => p.name);
const flanges = there.filter(p => p.args[0] === "freecad").map(p => ({ p, ...flange(p) })), proofs = await doubts(there.filter(p => p.args[1] === "explore").map(p => ({ name: p.name, dir: path.join(out, p.name) })), path.join(out, "proofs.json"));
const hidden = names(), kept = hidden && `${hidden.pictures.filter(p => !p.named && p.readable).length} of ${hidden.pictures.length} pictures, ${hidden.words.named ? `NAMED in ${hidden.words.named}` : "0"} of ${hidden.words.messages} messages`;
const liberty = /: done: (.*)$/m.exec(result({ name: "kolourpaint-liberty" }))?.[1] ?? "";
const row = { commit, at: git(repo, "log", "-1", "--format=%cI", commit), subject: git(repo, "log", "-1", "--format=%s", commit).slice(0, 70), proven: Object.fromEntries(proofs.runs.map(r => [r.name.replace("-explore", ""), [r.proven, r.doubtful.length]])),
  liberty: (liberty.match(/\d+(?: of \d+)? %/g) ?? []).join(" / "), flanges: [flanges.filter(f => f.pass).length, flanges.length], seconds: there.reduce((n, p) => n + seconds(p), 0), credits: there.reduce((n, p) => n + costs(p), 0), checking: proofs.credits + (hidden?.credits ?? 0), names: kept, left: [...left, ...broke.map(n => `${n} (broke)`)] };

const cell = t => String(t).replaceAll("|", "\\|").slice(0, 260);
fs.writeFileSync(path.join(out, "round.md"), [`# Round on ${commit}: ${row.subject}`, "", "| Run | Known | It says | Seconds | Credits |", "|---|---|---|---|---|", ...there.map(p => {
  const f = flanges.find(f => f.p === p), e = proofs.runs.find(r => r.name === p.name);
  return `| ${p.name} | ${cell(f ? `${f.pass ? "PASSED" : "NOT PASSED"} (${f.why})` : e ? `${e.proven} called proven, ${e.doubtful.length} of them doubtful` : "")} | ${cell(result(p).split("\n")[0])} | ${seconds(p)} | ${costs(p)} |`;
}), ...(hidden ? [`| names | ${hidden.covered ? "COVERED" : "NOT COVERED"} | the name of an open file is covered in ${kept.replace(/, /, "; it is in ")} to the model | | ${hidden.credits.toFixed(3)} |`] : []), ...(row.left.length ? ["", `Not done: ${row.left.join(", ")}.`] : []), "", "## Doubtful proofs", "", "Called proven, but a rule or a second model, which reads only the function, its steps and the evidence, does not believe it. Doubtful is not false: to be looked at by eye.", "",
  ...proofs.runs.flatMap(r => r.doubtful.map(d => `- ${r.name}: **${d.name}**: ${d.saw} (${d.why})`)), ""].join("\n"));

if (!only) {
  const numbers = table.replace(/\.md$/, ".json"), all = [...JSON.parse(read(numbers) || "[]").filter(r => r.commit !== commit), row].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), programs = [...new Set(all.flatMap(r => Object.keys(r.proven)))];
  fs.writeFileSync(numbers, `${JSON.stringify(all, null, 1)}\n`);
  fs.writeFileSync(table, ["# Rounds on real programs", "", "One line for each commit, made by `round.mjs <commit>`. For each program: functions called proven, and in brackets how many of these proofs are doubtful (not: false). F1: judged by the file and the log. One run of each program only: a difference of a few says nothing.", "",
    `| Commit | F1 | Liberty: sketch / colour / outlines | ${programs.join(" | ")} | Names covered; in messages | Seconds, all runs | Credits + checking | Not done |`, `|${"---|".repeat(programs.length + 7)}`,
    ...all.map(r => `| ${r.commit} | ${r.flanges.join(" of ")} | ${r.liberty || "not finished"} | ${programs.map(n => r.proven[n] ? `${r.proven[n][0]} (${r.proven[n][1]})` : "–").join(" | ")} | ${r.names ?? "not tried"} | ${r.seconds} | ${r.credits.toFixed(1)} + ${r.checking.toFixed(2)} | ${r.left.join(", ") || "–"} |`), "", ...all.map(r => `- ${r.commit}, ${r.at.slice(0, 16).replace("T", " ")}: ${r.subject}`), ""].join("\n"));
}
console.log(`${read(path.join(out, "round.md"))}\n→ ${path.join(out, "round.md")}${only ? "" : `, ${table}`}`);
process.exit();
