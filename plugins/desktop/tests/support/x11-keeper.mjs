// Ends everything of one virtual display, also when the test that made it was killed: it lives as long as its stdin is open.
//   node x11-keeper.mjs <folder>     every process with PKM_X11_RUN=<folder> is of this display, however it was started
import fs from "node:fs";

const [dir] = process.argv.slice(2), mark = `PKM_X11_RUN=${dir}\0`;
const mine = () => fs.readdirSync("/proc").filter(p => /^\d+$/.test(p) && Number(p) !== process.pid).filter(p => { try { return `${fs.readFileSync(`/proc/${p}/environ`, "latin1")}\0`.includes(mark); } catch { return false; } }).map(Number);
const send = signal => { const all = mine(); for (const pid of all) try { process.kill(pid, signal); } catch { /* gone */ } return all.length; };

for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => {});
process.stdin.resume();
process.stdin.on("error", () => {});
process.stdin.on("close", async () => {
  send("SIGTERM");
  for (let i = 0; mine().length && i < 60; i++) { if (i > 20) send("SIGKILL"); await new Promise(r => setTimeout(r, 50)); }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  process.exit();
});
