// A helper that speaks the protocol and then ends in a chosen way: `node stub-helper.mjs <how> <marker file>`.
//   hello, act   exit with code 9 on that request, with a panic line on stderr
//   waiting      exit with code 9 a moment after the grant card and the status bar are shown
//   mute         close stdout after `ready` but keep running
//   no-card      cannot draw the card
// `--release` (as the real helper) only writes "released" to the marker file.
import fs from "node:fs";
import readline from "node:readline";

const [how, marker, ...flags] = process.argv.slice(2);
if (flags.includes("--release")) {
  fs.writeFileSync(marker, "released");
  process.exit(0);
}
const say = message => fs.writeSync(1, JSON.stringify(message) + "\n");
const die = () => { fs.writeSync(2, "internal error: RefCell already borrowed at src/win.rs:885\n"); process.exit(9); };
say({ event: "ready", version: "stub" });
if (how === "mute") { fs.closeSync(1); setInterval(() => {}, 1000); }
readline.createInterface({ input: process.stdin }).on("line", line => {
  const { id, op, only } = JSON.parse(line);
  if (how === "mute") return;
  if (op === how) die();
  if (op === "exit") { say({ id, ok: true, result: {} }); process.exit(0); }
  if (op === "check" && how === "no-card") return say({ id, ok: false, error: "Windows drew an empty card" });
  if (op === "overlay" && how === "waiting") setTimeout(die, 50);
  say({ id, ok: true, result: { hello: { version: "stub", interactive: true }, "session.begin": { only: only?.length ?? 0 },
    observe: { image: "", seq: 1, width: 100, height: 100, scale: 1, foreground: { app: "notepad.exe", title: "Untitled", pid: 1, elevated: false }, changed: 1 },
    probe: { targets: [], focused: null, foreground: null } }[op] ?? {} });
});
