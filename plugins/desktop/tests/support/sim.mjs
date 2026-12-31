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
  // Optimized a little (debug checks stay): most of what the tests compute is its pictures, three times faster this way.
  const cargo = spawnSync("cargo", ["build", "-q"], { cwd: crate, stdio: "inherit", env: { CARGO_PROFILE_DEV_OPT_LEVEL: "1", ...process.env, CARGO_TARGET_DIR: target } });
  if (cargo.error || cargo.status !== 0) return fs.existsSync(bin) ? bin : null;
  return bin;
}

/** The process of a program on the fake desktop (core/sim.rs). */
export const pidOf = app => [...app.toLowerCase()].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1_000_003, 1000) + 1000;

/** A HelperLink over a child process's stdio. `args`: `--teams <chat>` for the fake Teams; `backend` and `env`: real programs (x11.mjs). */
export function stdioLink(bin, args = [], { backend = "sim", env = process.env } = {}) {
  const child = spawn(bin, ["--backend", backend, ...args], { stdio: ["pipe", "pipe", "inherit"], env });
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

const textOf = m => typeof m.content === "string" ? m.content : m.content.filter(p => p.type === "text").map(p => p.text).join("\n");

/** Element id by name, from the newest line about it the model got (`e3 btn "Send"`, `+ e3 …`, `~ e3 …`). */
export function elementId(messages, name) {
  const lines = messages.filter(m => m.role === "user").map(textOf).join("\n").split("\n").reverse();
  const line = lines.find(l => /^([+~] )?e\d+ /.test(l) && l.includes(`"${name}"`));
  if (!line) throw new Error(`no element "${name}" in:\n${lines.reverse().join("\n")}`);
  return /e\d+/.exec(line)[0];
}

/**
 * A pkm.model provider that answers with the next tool call of `script` (each entry: (messages) => {name, arguments}).
 * Records what it was sent: `seen` (texts), `calls` as they were, and `images` (the image blob refs, checked memory-only).
 */
export function fakeModel(script, usage = () => undefined) {
  const state = { seen: [], images: [], sent: [], memoryOnly: true, calls: 0 };
  const manifest = { schema: "pkm.plugin/v3", id: "test.model", name: "Fake model", description: "scripted", version: "1.0.0", apiVersion: 3,
    runtime: "node", entry: "index.js", provides: { capabilities: { "pkm.model": { major: 1, multi: true } } },
    requires: { capabilities: { "pkm.desktop": 1 } }, files: {} };
  const definition = { capabilities: { "pkm.model": {
    describe: () => ({ kind: "vscode-lm", label: "Fake", configured: true, auth: "ok", embeddings: false }),
    models: () => ({ models: [{ id: "fake-vision", label: "Fake vision", contextWindow: 128000, maxOutputTokens: 4000, status: "active",
      capabilities: { tools: true, vision: true, reasoning: null }, pricing: { tier: "included" } }] }),
    chat: async (params, context) => {
      const last = params.messages[params.messages.length - 1];
      state.sent.push(JSON.parse(JSON.stringify(params)));
      // What is new for the model: everything after its own last words.
      state.seen.push(params.messages.slice(params.messages.map(m => m.role).lastIndexOf("assistant") + 1).map(textOf).join("\n"));
      for (const part of Array.isArray(last.content) ? last.content : []) {
        if (part.type === "image") {
          state.images.push(part.image);
          const stat = await context.blobs.stat(part.image);
          if (!stat.memory) state.memoryOnly = false;
        }
      }
      const answer = call => ({ model: "fake-vision", text: "", toolCalls: [{ id: `c${params.messages.length}`, name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls", ...(usage(state.calls, params) ? { usage: usage(state.calls, params) } : {}) });
      // As any model would: told to look at the picture first, it says the same step again; to point somewhere by
      // coordinates (here: of the whole screen) it asks for that picture.
      const said = params.messages.findLast(m => m.role === "tool")?.content ?? "", shows = Array.isArray(last.content) ? textOf(last) : "";
      if (/^not done: (this step is one the user reviews|x and y)/.test(said) && !state.again) { state.again = true; state.calls--; } else state.again = false;
      const planned = await script[state.calls]?.(params.messages), points = (planned?.arguments?.actions ?? []).some(a => typeof a.x === "number" || a.path);
      if (points && !/: the screen$/m.test(shows)) { state.again = false; return answer({ name: "look", arguments: { what: "screen", why: "places are pixels of the screen" } }); }
      const step = script[state.calls++];
      if (!step) return { model: "fake-vision", text: "", toolCalls: [{ id: `c${state.calls}`, name: "done", arguments: JSON.stringify({ status: "done", summary: "finished" }) }], finishReason: "tool_calls", ...(usage(state.calls, params) ? { usage: usage(state.calls, params) } : {}) };
      const call = planned;
      if (call.text !== undefined) return { model: "fake-vision", text: call.text, toolCalls: [], finishReason: "stop", ...(usage(state.calls, params) ? { usage: usage(state.calls, params) } : {}) };
      return { model: "fake-vision", text: "", toolCalls: [{ id: `c${state.calls}`, name: call.name, arguments: JSON.stringify(call.arguments) }], finishReason: "tool_calls", ...(usage(state.calls, params) ? { usage: usage(state.calls, params) } : {}) };
    },
  } } };
  return { plugin: { manifest, definition }, state };
}
