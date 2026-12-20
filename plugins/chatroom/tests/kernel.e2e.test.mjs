// Chatroom across two kernels on two temporary Roots over 127.0.0.1: a sandboxed kernel hosts a Chat Hub (the kernel
// listens for it through pkm.listen); a sandboxed kernel joins with the Magic Link through its egress proxy
// (the shipped allowlist does not cover the Hub's port: the user approves it through pkm.permissions); both talk; the
// Room is stored in the legacy layout of the host's Root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { kernelHelpers, needsPkm } from "../../../test-support/pkm.mjs";

// This plugin repository (plugins/<name>); the kernel and its test helpers come from the PKM checkout (PKM_REPO).
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { pin, scratch: scratchDir, startKernel } = needsPkm ? {} : await kernelHelpers();

const until = async (check, ms = 10_000) => { const end = Date.now() + ms; for (;;) { const v = await check().catch(() => null); if (v) return v; if (Date.now() > end) return v; await new Promise(r => setTimeout(r, 50)); } };
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/** A copy of a plugin with extra allowed hosts, re-pinned. */
function pluginCopy(scratch, name, allow) {
  const dir = path.join(scratch, `plugin-${name}-${allow.join("-").replace(/[^0-9]+/g, "_")}`);
  fs.cpSync(path.join(repo, "plugins", name), dir, { recursive: true, filter: src => !/node_modules|[\\/]tests[\\/]\.build/.test(src) });
  const file = path.join(dir, "pkm-plugin.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest.permissions.network.allow = [...new Set([...manifest.permissions.network.allow, ...allow])];
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
  execFileSync(process.execPath, [pin, "pin", dir]);
  return dir;
}

const chat = (k, method, params = {}) => k.call("capabilities.call", { capability: "pkm.chatroom", method, params });

for (const name of ["chatroom"])
  if (!fs.existsSync(path.join(repo, "plugins", name, "dist/index.js"))) throw new Error(`plugins/${name} is not built`);

test("a sandboxed kernel hosts a Room through pkm.listen; another sandboxed kernel joins it through its egress proxy", { timeout: 60_000, skip: needsPkm }, async t => {
  const { dir: scratch, using } = scratchDir(t, "pkm-chatroom-e2e-");
  const hubPort = await freePort();
  const hostRoot = path.join(scratch, "host"), guestRoot = path.join(scratch, "guest");
  const host = using(startKernel(hostRoot, ["--dev"]));
  const info = (await host.call("kernel.info")).sandbox;
  if (info.confined === "unavailable" || info.confined === "off") return t.skip("no sandbox in use here");
  await host.call("plugins.install", { path: path.join(repo, "plugins/chatroom") });
  assert.equal((await host.call("plugins.list")).plugins.find(p => p.id === "pkm.chatroom").sandbox, info.confined, "confined, no exemption");

  const guest = using(startKernel(guestRoot, ["--dev"]));
  await guest.call("plugins.install", { path: path.join(repo, "plugins/chatroom") });
  assert.equal((await guest.call("plugins.list")).plugins.find(p => p.id === "pkm.chatroom").sandbox, info.confined);

  // Hosting for other machines (all interfaces) needs the user's grant.
  const lan = await chat(host, "rooms.create", { name: "Standup", user: "Ada", port: hubPort }).catch(error => error);
  assert.equal(lan.reason, "approval-required");
  const created = await chat(host, "rooms.create", { name: "Standup", user: "Ada", port: hubPort, host: "127.0.0.1" });
  assert.ok(fs.existsSync(path.join(hostRoot, "chatrooms", created.roomId, "chatroom.db")), "legacy Room layout in the Root");
  const refused = await chat(guest, "rooms.join", { magicLink: created.magicLink, user: "Grace" }).catch(error => error);
  assert.equal(refused.reason, "approval-required", "the Hub's port is not in the shipped allowlist");
  const approval = (await guest.call("approvals.list", { state: "pending" })).approvals.find(a => a.action === "permissions.network");
  await guest.call("approvals.decide", { id: approval.id, decision: "approve" });
  const joined = await chat(guest, "rooms.join", { magicLink: created.magicLink, user: "Grace" });
  assert.equal(joined.status, "connected");

  await chat(guest, "messages.send", { connection: joined.connection, text: "@Ada done with the review", recipients: ["Ada"] });
  const seen = await until(async () => (await chat(host, "messages.list", { connection: created.connection })).messages.find(m => m.text === "@Ada done with the review"));
  assert.equal(seen.from, "Grace");
  await chat(host, "messages.send", { connection: created.connection, text: "@Grace thanks" });
  assert.ok(await until(async () => (await chat(guest, "messages.list", { connection: joined.connection })).messages.find(m => m.text === "@Grace thanks")));
  const ingress = (await host.call("kernel.processes")).processes.find(p => p.plugin === "pkm.chatroom").ingress;
  assert.ok(ingress.accepted >= 1, "the guest's connection came in through the host kernel");
  const egress = (await guest.call("kernel.processes")).processes.find(p => p.plugin === "pkm.chatroom").egress;
  assert.ok(egress.allowed >= 1 && egress.active >= 1, "the guest's connection is a tunnel through its egress proxy");
  assert.match(guest.stderr(), new RegExp(`\\[egress\\] pkm\\.chatroom allow connect 127\\.0\\.0\\.1:${hubPort}`));
});
