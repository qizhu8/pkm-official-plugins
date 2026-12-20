// Records tests/fixtures/legacy-golden.json from the legacy Chatroom (legacy/src/chatroom/chatroom-hub.ts,
// chatroom-client.ts, chat-persistence*.ts …). Needs a folder with `ws`, `sql.js` and `esbuild` installed:
//   PKM_REPO=/path/to/pkm LEGACY_TOOLS=/path/with/node_modules node plugins/chatroom/tests/record-legacy-golden.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { internals } from "./support/build.mjs";
import { runScenario } from "./support/golden.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// The PKM checkout holding legacy/ (PKM 5.0.x sources).
const repo = process.env.PKM_REPO;
if (!repo) throw new Error("set PKM_REPO to a PKM checkout (it has legacy/src/chatroom)");
const tools = process.env.LEGACY_TOOLS;
if (!tools) throw new Error("set LEGACY_TOOLS to a folder whose node_modules has ws, sql.js and esbuild");
const require = createRequire(path.join(tools, "index.js"));
const work = path.join(tools, "chat-golden-work");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, "w/x"), { recursive: true });
const entry = path.join(work, "entry.ts");
fs.writeFileSync(entry, `export { ChatHub } from ${JSON.stringify(path.join(repo, "legacy/src/chatroom/chatroom-hub"))};\nexport { ChatClient } from ${JSON.stringify(path.join(repo, "legacy/src/chatroom/chatroom-client"))};\n`);
const common = { bundle: true, platform: "node", format: "cjs", nodePaths: [path.join(tools, "node_modules")], external: ["bufferutil", "utf-8-validate"], logLevel: "error" };
const esbuild = require("esbuild");
// Legacy looks for its worker in the bundle's parent folder, and the worker for sql.js in its own parent folder.
await esbuild.build({ ...common, entryPoints: [entry], outfile: path.join(work, "w/x/legacy-chat.cjs") });
await esbuild.build({ ...common, entryPoints: [path.join(repo, "legacy/src/chatroom/chat-persistence-worker.ts")], outfile: path.join(work, "w/chat-persistence-worker.js") });
for (const file of ["sql-wasm.js", "sql-wasm.wasm"]) fs.copyFileSync(path.join(tools, "node_modules/sql.js/dist", file), path.join(work, file));
const { ChatHub, ChatClient } = require(path.join(work, "w/x/legacy-chat.cjs"));

const secrets = new Map();
const memorySecrets = () => ({ get: async k => secrets.get(k), store: async (k, v) => { secrets.set(k, v); }, delete: async k => { secrets.delete(k); } });
const legacy = {
  async hub() {
    const roomsDir = path.join(work, "rooms");
    const hub = new ChatHub();
    hub.configureLifecycle(roomsDir, 10 * 1024 * 1024, "install-1", memorySecrets());
    return {
      roomsDir,
      start: async () => { await hub.start(0); return hub.port; },
      createRoom: name => hub.createRoom(name),
      rotate: roomId => hub.rotateRoomSecret(roomId),
      close: roomId => hub.adminCloseRoom(roomId),
      stored: () => hub.listStoredRooms(),
      stop: () => hub.stop(),
    };
  },
  client: events => new ChatClient(events),
};

const ws = await internals();
const { roomId, ...golden } = await runScenario(ws, legacy, { quietMs: 400 });
// The stored Room itself (database and test-only credentials), for the "rehost a legacy Room" test.
const room = path.join(here, "fixtures/legacy-room");
fs.rmSync(room, { recursive: true, force: true });
fs.mkdirSync(path.join(room, "rooms"), { recursive: true });
fs.cpSync(path.join(work, "rooms", roomId), path.join(room, "rooms", roomId), { recursive: true });
fs.writeFileSync(path.join(room, "secrets.json"), JSON.stringify({ installationId: "install-1", roomId, secrets: Object.fromEntries(secrets) }, null, 1) + "\n");
const out = path.join(here, "fixtures/legacy-golden.json");
fs.writeFileSync(out, JSON.stringify({ source: "legacy/src/chatroom/{chatroom-hub,chatroom-client,chat-persistence-worker,chat-room-lifecycle,chat-join-approval}.ts", recordedWith: "tests/record-legacy-golden.mjs", ...golden }, null, 1) + "\n");
console.log(`wrote ${out}: ${Object.keys(golden.transcript).length} connections, ${Object.values(golden.transcript).flat().length} frames, ${golden.storage.messages.length} stored messages`);
fs.rmSync(work, { recursive: true, force: true });
process.exit(0);
