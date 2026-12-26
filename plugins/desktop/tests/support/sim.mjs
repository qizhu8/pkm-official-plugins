// The fake desktop harness: the real helper (Rust) with its scripted desktop (`--backend sim`), over stdio, plus a
// fake pkm.model that plays a script of tool calls. Builds the helper for this machine with cargo when needed; tests
// that need it skip without cargo.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Lines, Wire } from "../../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const crate = path.resolve(here, "../../helper");

/** Path of a helper built for this machine, or null (no cargo). */
export function simHelper() {
  if (process.env.PKM_DESKTOP_SIM_HELPER) return process.env.PKM_DESKTOP_SIM_HELPER;
  const target = process.env.CARGO_TARGET_DIR ?? path.join(crate, "target");
  const bin = path.join(target, "debug", process.platform === "win32" ? "pkm-desktop-helper.exe" : "pkm-desktop-helper");
  const cargo = spawnSync("cargo", ["build", "-q"], { cwd: crate, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: target } });
  if (cargo.error || cargo.status !== 0) return fs.existsSync(bin) ? bin : null;
  return bin;
}

/** A HelperLink over a child process's stdio. `args`: `--teams <chat>` for the fake Teams. */
export function stdioLink(bin, args = []) {
  const child = spawn(bin, ["--backend", "sim", ...args], { stdio: ["pipe", "pipe", "inherit"] });
  // Each write reports its own failure; the task may still say goodbye after the test ended the helper.
  child.stdin.on("error", () => {});
  const wire = new Wire(line => new Promise((resolve, reject) => child.stdin.write(line, e => (e ? reject(e) : resolve()))));
  const lines = new Lines();
  child.stdout.on("data", chunk => { for (const l of lines.feed(chunk)) wire.receive(l); });
  child.on("exit", () => wire.close(new Error("the desktop helper exited")));
  const ready = new Promise(resolve => { const off = wire.onEvent(e => { if (e.event === "ready") { off(); resolve(); } }); });
  return {
    ready, child,
    get alive() { return !wire.closed; },
    request: (op, params, timeoutMs) => wire.request(op, params, timeoutMs),
    onEvent: listener => wire.onEvent(listener),
    // The plugin closes the link when a task ends; the harness keeps the fake desktop until the test is over so it
    // can still read what happened (sim.state).
    async close() { this.closedByPlugin = true; },
    async kill() { try { await wire.request("exit", {}, 2000); } catch { /* gone */ } child.kill(); },
  };
}

/** Element id by name from the tree text of the newest user message the model got. */
export function elementId(messages, name) {
  const last = [...messages].reverse().find(m => m.role === "user" && Array.isArray(m.content));
  const text = last.content.find(p => p.type === "text").text;
  const line = text.split("\n").find(l => l.includes(`"${name}"`));
  if (!line) throw new Error(`no element "${name}" in:\n${text}`);
  return line.split(" ")[0];
}

/**
 * A pkm.model provider that answers with the next tool call of `script` (each entry: (messages) => {name, arguments}).
 * Records what it was sent: `seen` (texts) and `images` (the image blob refs, checked memory-only).
 */
export function fakeModel(script) {
  const state = { seen: [], images: [], memoryOnly: true, calls: 0 };
  const manifest = { schema: "pkm.plugin/v3", id: "test.model", name: "Fake model", description: "scripted", version: "1.0.0", apiVersion: 3,
    runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } },
    requires: { capabilities: { "pkm.desktop": 1 } }, files: {} };
  const definition = { capabilities: { "pkm.model": {
    describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
    models: () => ({ models: [{ id: "fake-vision", label: "Fake vision", contextWindow: 128000, maxOutputTokens: 4000, status: "active",
      capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
    chat: async (params, context) => {
      const last = params.messages[params.messages.length - 1];
      for (const part of Array.isArray(last.content) ? last.content : []) {
        if (part.type === "image") {
          state.images.push(part.image);
          const stat = await context.blobs.stat(part.image);
          if (!stat.memory) state.memoryOnly = false;
        }
        if (part.type === "text") state.seen.push(part.text);
      }
      const step = script[state.calls++];
      if (!step) return { model: "fake-vision", text: "", toolCalls: [{ id: `c${state.calls}`, name: "done", arguments: JSON.stringify({ status: "done", summary: "finished" }) }], finishReason: "tool_calls" };
      const call = step(params.messages);
      return { model: "fake-vision", text: "", toolCalls: [{ id: `c${state.calls}`, name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls" };
    },
  } } };
  return { plugin: { manifest, definition }, state };
}
