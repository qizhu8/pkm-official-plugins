// A browser that writes down what it is told: a script that starts the engine and passes the DevTools pipe on, logging
// the method of every command (">") and event ("<"). With `own`, PKM starts it as the user's own window (not headless)
// and the script keeps it off the screen, so such windows can be tested without a display.
import fs from "node:fs";
import path from "node:path";

export function spyBrowser(scratch, executable, { own = false } = {}) {
  const file = path.join(scratch, own ? "own-browser.mjs" : "browser.mjs"), log = `${file}.log`;
  fs.writeFileSync(log, "");
  fs.writeFileSync(file, `#!${process.execPath}
import { spawn } from "node:child_process";
import fs from "node:fs";
const child = spawn(${JSON.stringify(executable)}, [${own ? '"--headless=new", "--password-store=basic", ' : ""}...process.argv.slice(2)], { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const note = mark => { let rest = ""; return d => { rest += d.toString("latin1"); const parts = rest.split("\\0"); rest = parts.pop();
  for (const p of parts) { const m = JSON.parse(p); if (m.method) fs.appendFileSync(${JSON.stringify(log)}, mark + m.method + "\\n"); } }; };
const from = fs.createReadStream(null, { fd: 3 }), to = fs.createWriteStream(null, { fd: 4 });
from.on("data", note(">")).pipe(child.stdio[3]);
child.stdio[4].on("data", note("<")).pipe(to);
for (const s of [from, to, child.stdio[3], child.stdio[4]]) s.on("error", () => {});
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => child.kill(s));
child.on("exit", code => process.exit(code ?? 1));
`, { mode: 0o755 });
  const read = () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
  let from = 0;
  return {
    path: file,
    /** Forget what was logged so far. */
    mark() { from = read().length; },
    /** Methods since the last mark(): commands without their ">", events as "<Page.…". */
    seen: () => read().slice(from).map(l => l.replace(/^>/, "")),
  };
}
