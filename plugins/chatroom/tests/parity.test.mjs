// Protocol and storage parity with legacy Chatroom Hosts: the scenario of tests/support/golden.mjs, run with this
// plugin's Hub, client and node:sqlite persistence, must put the frames on the wire that the legacy code did and
// leave the same stored Room (tests/fixtures/legacy-golden.json, recorded from legacy/src/chatroom by
// record-legacy-golden.mjs).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { internals } from "./support/build.mjs";
import { multiset, runScenario } from "./support/golden.mjs";
import { removeScratch } from "../../../test-support/pkm.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(fs.readFileSync(path.join(here, "fixtures/legacy-golden.json"), "utf8"));

test("the plugin's Chat Hub and client speak the legacy protocol and store Rooms in the legacy format", { timeout: 60_000 }, async t => {
  const lib = await internals();
  fs.mkdirSync(path.join(here, ".build"), { recursive: true });
  const work = fs.mkdtempSync(path.join(here, ".build", "parity-"));
  t.after(() => removeScratch(work));
  const memorySecrets = () => { const m = new Map(); return { get: async k => m.get(k), store: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } }; };
  const impl = {
    async hub() {
      const roomsDir = path.join(work, "rooms");
      const hub = new lib.ChatHub();
      hub.configureLifecycle(roomsDir, 10 * 1024 * 1024, "install-1", memorySecrets());
      return {
        roomsDir,
        start: async () => { await hub.start(0, "127.0.0.1"); return hub.port; },
        createRoom: name => hub.createRoom(name),
        rotate: roomId => hub.rotateRoomSecret(roomId),
        close: roomId => hub.adminCloseRoom(roomId),
        stored: () => hub.listStoredRooms(),
        stop: () => hub.stop(),
      };
    },
    client: events => new lib.ChatClient(events),
  };
  // Each step waits for the frames the legacy run had seen by then (golden `steps`), then 50 ms without a frame.
  const run = await runScenario(lib, impl, { quietMs: 50, steps: golden.steps });
  assert.deepEqual(Object.keys(run.transcript), Object.keys(golden.transcript));
  assert.deepEqual(multiset(run.transcript), multiset(golden.transcript));
  for (const [c, frames] of Object.entries(golden.transcript)) {
    assert.deepEqual(run.transcript[c][0], frames[0], `${c}: first frame`);
    assert.deepEqual(run.transcript[c].at(-1), frames.at(-1), `${c}: last frame`);
  }
  assert.deepEqual(run.storage, golden.storage);
  assert.deepEqual(run.stored, golden.stored);
});
