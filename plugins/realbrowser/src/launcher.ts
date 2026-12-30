/**
 * Runs as the `pkm.process` child of a window (`node dist/launcher.js <config JSON>`): starts the browser with
 * `--remote-debugging-pipe` and relays the pipe — Chromium's fds 3 (commands in) and 4 (replies out) — to this
 * process's stdin and stdout, which the plugin reads and writes through `pkm.process`. No debugging port is opened,
 * so no other local program can drive the user's browser. Chromium's logs go to stderr. Never write to stdout here.
 */
// Through the SDK: in a Windows AppContainer Node's own pipes for a child hang `spawn` for ever (@pkm/sdk/process).
import { spawnProcess } from "@pkm/sdk/process";

/** `byHand`: a browser that only the user uses. No pipe, and it goes on when this process or PKM ends. */
interface Config { executable: string; args: string[]; byHand?: boolean }

const config = JSON.parse(process.argv[2] ?? "{}") as Config;
const say = (message: string) => process.stderr.write(`[pkm.realbrowser launcher] ${message}\n`);

if (config.byHand) {
  const own = spawnProcess(config.executable, config.args, { stdio: "ignore", windowsHide: false, detached: true });
  own.on("error", error => { say(`cannot start ${config.executable}: ${error.message}`); process.exit(127); });
  own.on("exit", code => process.exit(code ?? 0));
  process.stdout.write(`pid ${own.pid}\n`);
  // Whoever started this is gone: the browser is the user's and stays.
  process.stdin.on("end", () => process.exit(0));
  process.stdin.resume();
} else controlled();

function controlled() {
  const child = spawnProcess(config.executable, config.args, { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], windowsHide: false });
  const toBrowser = child.stdio[3] as NodeJS.WritableStream;
  const fromBrowser = child.stdio[4] as NodeJS.ReadableStream;
  // A browser that ends breaks the pipe before its end is told: how it ended says why, not this.
  for (const pipe of [toBrowser, fromBrowser]) pipe.on("error", error => say(`the pipe to the browser broke: ${error.message}`));
  process.stdin.pipe(toBrowser);
  fromBrowser.pipe(process.stdout);
  child.stdio[2]!.on("data", (chunk: Buffer) => process.stderr.write(chunk));
  child.on("error", error => { say(`cannot start ${config.executable}: ${error.message}`); process.exit(127); });
  child.on("exit", (code, signal) => { if (code || signal) say(`the browser ended: ${signal ?? code}`); process.exit(code ?? (signal ? 128 : 0)); });
  // The plugin closes stdin (or kills us) to stop the window: take the browser down with us.
  const stop = () => { try { child.kill("SIGTERM"); } catch { /* gone */ } setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* gone */ } }, 3000).unref(); };
  process.stdin.on("end", stop);
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(signal, () => { stop(); setTimeout(() => process.exit(0), 3500).unref(); });
}
