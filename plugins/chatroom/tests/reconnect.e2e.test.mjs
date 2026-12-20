// pkm.chatroom on the SDK test host: a joined Room reconnects (the legacy backoff starts at 1 s) after the network
// between the machines drops, and catches up on what it missed. In L2 (*.e2e.test.mjs) because of that wait.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestHost } from "@pkm/sdk/testing";

const here = path.dirname(fileURLToPath(import.meta.url));
const chatroom = {
  manifest: JSON.parse(fs.readFileSync(path.join(here, "../pkm-plugin.json"), "utf8")),
  definition: (await import(path.join(here, "../dist/index.js"))).default,
};

// Polls a readiness condition; the bound only ends a test that would otherwise hang (a loaded machine can be slow).
const until = async (check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) return value; await new Promise(r => setTimeout(r, 20)); }
};

async function pkm(t) {
  const secrets = new Map();
  const host = await createTestHost([chatroom], {
    "pkm.secrets": {
      get: p => ({ value: secrets.get(p.key) ?? null, backend: "file" }),
      set: p => { secrets.set(p.key, p.value); return { value: true, backend: "file" }; },
      delete: p => { secrets.delete(p.key); return { value: true, backend: "file" }; },
    },
  });
  t.after(() => host.dispose());
  return Object.assign(host, { chat: (method, params = {}) => host.call("pkm.chatroom", method, params), secrets });
}

test("a joined Room reconnects after the connection drops and catches up on what it missed", { timeout: 60_000 }, async t => {
  const host = await pkm(t);
  const guest = await pkm(t);
  const created = await host.chat("rooms.create", { name: "Design", user: "Ada", port: 0, host: "127.0.0.1" });
  const hubPort = (await host.chat("hub.status")).port;
  // A TCP relay in front of the Hub stands in for the network between the machines.
  const sockets = new Set();
  let down = false;   // while the network is down the relay refuses connections, so the client stays disconnected
  const relay = net.createServer(client => {
    if (down) { client.destroy(); return; }
    const upstream = net.connect(hubPort, "127.0.0.1");
    for (const s of [client, upstream]) { sockets.add(s); s.on("error", () => undefined); s.on("close", () => sockets.delete(s)); }
    client.pipe(upstream).pipe(client);
  });
  await new Promise(r => relay.listen(0, "127.0.0.1", r));
  t.after(() => { for (const s of sockets) s.destroy(); relay.close(); });
  const joined = await guest.chat("rooms.join", { url: `ws://127.0.0.1:${relay.address().port}`, room: "Design", secret: created.secret, user: "Grace" });
  assert.equal(joined.status, "connected");
  const status = async () => (await guest.chat("rooms.list")).connections[0]?.status;

  down = true;
  for (const s of sockets) s.destroy();                                   // the network drops
  assert.equal(await until(async () => (await status()) !== "connected"), true);
  await host.chat("messages.send", { connection: created.connection, text: "@all while you were away" });
  down = false;                                                           // and comes back
  assert.equal(await until(async () => (await status()) === "connected"), true, "reconnected with backoff");
  const missed = await until(async () => (await guest.chat("messages.list", { connection: joined.connection })).messages.find(m => m.text === "@all while you were away"));
  assert.ok(missed, "catch-up after the reconnect");
  assert.equal((await guest.chat("rooms.list")).connections[0].connection, joined.connection);
  // The joined Room is kept for the next start of the plugin (record in the store, secret in pkm.secrets).
  assert.deepEqual((guest.storeOf("pkm.chatroom").joined ?? []).map(r => r.room), ["Design"]);
  assert.equal(guest.secrets.get(`chatroom.joined.${joined.connection}.secret`), created.secret);
});
