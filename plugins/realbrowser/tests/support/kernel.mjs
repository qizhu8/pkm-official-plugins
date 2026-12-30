// A real kernel for this plugin's end-to-end tests, without depending on the framework's test helpers (the plugin
// is meant to live in its own repository). PKM_KERNEL_BIN / PKM_PLUGIN_HOST point at a kernel and plugin host;
// inside the PKM monorepo they default to the framework's debug build.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

export const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// A built PKM checkout (PKM_REPO) supplies the kernel, plugin host and shell; else the PKM monorepo layout.
const monorepo = process.env.PKM_REPO ? path.resolve(process.env.PKM_REPO) : path.resolve(pluginDir, "../..");
/** A PKM core plugin folder (e.g. "credentials") of that checkout. */
export const corePluginDir = name => path.join(monorepo, "plugins", name);
export const kernelBin = process.env.PKM_KERNEL_BIN ?? path.join(monorepo, "framework/kernel/target/debug/pkm-kernel");
export const pluginHost = process.env.PKM_PLUGIN_HOST ?? path.join(monorepo, "framework/plugin-host/dist/main.js");
export const uiShell = process.env.PKM_UI_SHELL ?? path.join(monorepo, "framework/ui-shell");
export const available = () => fs.existsSync(kernelBin) && fs.existsSync(pluginHost);
/** A scratch folder for one test: under $PKM_TEST_SCRATCH when set (keeps test files out of the OS temp dir), else there. */
export function scratchDir(prefix) {
  const base = process.env.PKM_TEST_SCRATCH ?? os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}

/** JSON-RPC over newline-delimited JSON; notifications are kept (streams arrive as `stream.data`). */
export function rpc(readable, writable) {
  const waiting = new Map();
  const notifications = [];
  let next = 1;
  readline.createInterface({ input: readable }).on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id === undefined) { notifications.push(message); return; }
    const w = waiting.get(message.id);
    if (!w) return;
    waiting.delete(message.id);
    message.error ? w.reject(Object.assign(new Error(message.error.message), { data: message.error.data, code: message.error.code })) : w.resolve(message.result);
  });
  const start = (method, params = {}) => {
    const id = next++;
    const promise = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    writable.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return { id, promise };
  };
  return { call: (method, params) => start(method, params).promise, start, notifications, notify: (method, params) => writable.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n") };
}

/**
 * Start a kernel on `root` that runs first-party plugins unconfined (as the VS Code host does). `env`: its own variables
 * (undefined: without that one); tests that run side by side must not change process.env for it.
 */
export async function startKernel(root, extra = [], env = {}) {
  fs.mkdirSync(root, { recursive: true });
  const child = spawn(kernelBin, ["--root", root, "--plugin-host", pluginHost, "--node", process.execPath, "--test-mode", ...extra],
    { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PKM_SECRETS_BACKEND: "file", PKM_REALBROWSER_CROWDED: "0", ...env } });
  let stderr = "";
  child.stderr.on("data", d => { stderr += d; if (stderr.length > 200_000) stderr = stderr.slice(-100_000); });
  let exit = null;
  const exited = new Promise(resolve => child.on("exit", (code, signal) => { exit = signal ?? code; resolve(exit); }));
  const record = path.join(root, ".pkm/kernel/kernel.address");
  let socket = null;
  for (const end = Date.now() + 30_000; !socket;) {
    if (exit !== null) throw new Error(`kernel exited (${exit}): ${stderr.slice(-2000)}`);
    // Left running it would keep the test file from ever ending.
    if (Date.now() > end) { child.kill("SIGKILL"); throw new Error(`kernel did not listen: ${stderr.slice(-2000)}`); }
    const address = fs.existsSync(record) ? fs.readFileSync(record, "utf8").trim() : "";
    if (address && fs.existsSync(address)) socket = await new Promise(r => { const s = net.connect(address); s.once("connect", () => r(s)).once("error", () => r(null)); });
    if (!socket) await new Promise(r => setTimeout(r, 50));
  }
  const client = rpc(socket, socket);
  return {
    ...client, child, root, stderr: () => stderr,
    /** With `--http 127.0.0.1:0 --ui <dir>`: the shell's URL and the HTTP token. */
    async web() {
      for (let i = 0; i < 200 && !/UI on http/.test(stderr); i++) await new Promise(r => setTimeout(r, 50));
      const url = /UI on (http:\/\/\S+?\/)\s/.exec(stderr)?.[1];
      return { url, token: fs.readFileSync(path.join(fs.realpathSync(root), ".pkm/kernel/http-token"), "utf8") };
    },
    async stop() {
      socket.end();
      child.kill("SIGINT");
      const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}

/** A function installing copies of first-party plugin folders the way PKM ships them (provenance `bundled`). */
export async function firstParty(kernel, scratch) {
  return dir => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "pkm-plugin.json"), "utf8"));
    const copy = path.join(scratch, "first-party", manifest.id);
    for (const rel of ["pkm-plugin.json", ...Object.keys(manifest.files)]) {
      fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
      fs.copyFileSync(path.join(dir, rel), path.join(copy, rel));
    }
    return kernel.call("plugins.install", { path: copy, bundled: true });
  };
}

/** Read a blob through the kernel (stream.data notifications of a blobs.read call). */
export async function readBlob(kernel, blob) {
  const r = kernel.start("blobs.read", { blob });
  await r.promise;
  return Buffer.concat(kernel.notifications.filter(n => n.method === "stream.data" && n.params.id === r.id).map(n => Buffer.from(n.params.base64, "base64")));
}

/** The MCP gateway of a running kernel (stdio). */
export async function startMcp(root) {
  const child = spawn(kernelBin, ["mcp", "--root", root], { stdio: ["pipe", "pipe", "ignore"] });
  const client = rpc(child.stdout, child.stdin);
  await client.call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "realbrowser-e2e", version: "1" } });
  client.notify("notifications/initialized", {});
  return { ...client, stop: () => new Promise(r => { child.once("exit", r); child.kill(); }) };
}

/** Install a fixture plugin (tests/fixtures/<name>) as one of PKM's own. */
export async function fixture(kernel, scratch, name) {
  const dir = path.join(scratch, name), manifest = path.join(dir, "pkm-plugin.json");
  fs.cpSync(path.join(pluginDir, "tests/fixtures", name), dir, { recursive: true });
  const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  m.files = { "index.mjs": createHash("sha256").update(fs.readFileSync(path.join(dir, "index.mjs"))).digest("hex") };
  fs.writeFileSync(manifest, JSON.stringify(m));
  await kernel.call("plugins.install", { path: dir, bundled: true });
}
