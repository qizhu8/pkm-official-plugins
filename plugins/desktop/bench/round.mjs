#!/usr/bin/env node
// One round over the real programs, for a version before it is handed over: every line is a run of real.mjs in this checkout.
//   node plugins/desktop/bench/round.mjs --out <dir> [--only calculator,freecad] [--jobs 6] [--flanges 5] [--judge "<command>"]
// --judge: called as `<command> F1 <file.FCStd>`; exit 0 right, and it says `made_with` (the FreeCAD exam's check.py). Without it a flange is not judged.
// Out comes <dir>/round.md: what each run says, and beside it what can be known without believing it.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2), flags = {};
for (let i = 0; i < args.length; i += 2) flags[args[i].replace(/^--/, "")] = args[i + 1];
const { out, jobs = 6, flanges = 5, judge } = flags, only = flags.only?.split(","), here = path.dirname(fileURLToPath(import.meta.url));
if (!out) { console.error("--out <dir>"); process.exit(2); }
const FLANGE = "Draw a flange in FreeCAD: a flat round disc with a round hole through its middle. Save it.";
const plan = [
  ...Array.from({ length: Number(flanges) }, (_, i) => ({ name: `freecad-F1-${i + 1}`, args: ["freecad", "task", FLANGE, "--credits", "5", "--minutes", "8"] })),
  { name: "kolourpaint-liberty", args: ["kolourpaint", "task", "Draw 'Liberty leads people'", "--credits", "3", "--minutes", "8"] },
  { name: "kolourpaint-explore", args: ["kolourpaint", "explore", "--credits", "5", "--minutes", "8"] },
  { name: "meshlab-explore", args: ["meshlab", "explore", "--credits", "5", "--minutes", "7"] },
  { name: "meshlab-nameless", args: ["meshlab", "explore", "--nameless", "1", "--credits", "5", "--minutes", "7"] },
  { name: "calculator-explore", args: ["calculator", "explore", "--credits", "4", "--minutes", "8"] },
  { name: "gedit-explore", args: ["gedit", "explore", "--credits", "4", "--minutes", "8"] },
].filter(p => !only || only.some(o => p.name.startsWith(o)));

const read = f => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
function known(p, dir) {
  const result = read(path.join(dir, "result.txt")).trim().split("\n"), timeline = read(path.join(dir, "timeline.txt")), count = s => result.filter(l => l.startsWith(`[${s}]`)).length;
  const facts = p.args[1] === "explore" ? [`${count("proven")} proven, ${count("partly")} partly, ${count("blocked")} blocked`, `asked ${Math.max(0, (timeline.match(/ s {2}asks /g) ?? []).length - 1)} times`] : [];
  if (p.args[0] === "freecad") {
    const file = fs.existsSync(path.join(dir, "home")) ? fs.readdirSync(path.join(dir, "home")).find(f => /\.fcstd$/i.test(f)) : null;
    if (!file) facts.push("NOT PASSED: no file");
    else if (!judge) facts.push("saved, not judged");
    else {
      let said = "", right = true;
      try { said = execFileSync("sh", ["-c", `${judge} F1 "$1"`, "sh", path.join(dir, "home", file)], { encoding: "utf8" }); } catch (error) { right = false; said = String(error.stdout); }
      // Right in shape, and not made by the tools of the program: by a line of code.
      const tools = /'made_with': \[([^\]]*)\]/.exec(said)?.[1] ?? "";
      facts.push(right && tools ? `PASSED (${tools})` : right ? "NOT PASSED: right shape, no tool of the program was used" : "NOT PASSED: wrong shape");
    }
  }
  return { says: result[0] ?? "nothing", cost: result.at(-1) ?? "", facts };
}

fs.mkdirSync(out, { recursive: true });
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: here, encoding: "utf8" }).trim(), changed = execFileSync("git", ["status", "--porcelain", "--untracked-files=no", "--", "../src", "../helper/src"], { cwd: here, encoding: "utf8" }).trim();
const queue = plan.slice(), rows = [];
await Promise.all(Array.from({ length: Number(jobs) }, async () => {
  for (let p; (p = queue.shift());) {
    const dir = path.join(path.resolve(out), p.name), log = fs.openSync(path.join(path.resolve(out), `${p.name}.log`), "w");
    await new Promise(done => spawn(process.execPath, [path.join(here, "real.mjs"), ...p.args, "--out", dir], { stdio: ["ignore", log, log] }).on("exit", done));
    rows.push({ ...p, dir, ...known(p, dir) });
    console.log(`${p.name}: ${rows.at(-1).facts.join("; ")} · ${rows.at(-1).says.slice(0, 160)}`);
  }
}));
const order = plan.map(p => rows.find(r => r.name === p.name)), cell = t => t.replaceAll("|", "\\|").slice(0, 260);
fs.writeFileSync(path.join(out, "round.md"), [`# Round on ${commit}${changed ? " (with changes that are not committed)" : ""}`, "", "| Run | Known | It says | Cost |", "|---|---|---|---|", ...order.map(r => `| ${r.name} | ${cell(r.facts.join("; "))} | ${cell(r.says)} | ${cell(r.cost)} |`), ""].join("\n"));
console.log(`→ ${path.join(out, "round.md")}`);
