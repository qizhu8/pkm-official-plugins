// On a real PKM kernel, in its sandbox: the update from the published 0.2.0 (with its folder allowed) leaves nothing of the
// old way; then the control room with the real Desktop Control, whose helper shows a copy of a real Teams window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { kernelHelpers, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";
import { simHelper } from "../../desktop/tests/support/sim.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), desktop = path.join(here, "../desktop"), before = path.join(here, "../../artifacts/pkm.teams-0.2.0.tgz");
const bin = needsPkm ? null : simHelper();
const skip = needsPkm || (!bin && "the helper cannot be built here (no cargo)") || (process.platform === "win32" && "Linux harness")
  || (!/"desktop\.teams"|DesktopTeams/.test(fs.readFileSync(path.join(pkmRepo, "framework/kernel/src/privileges.rs"), "utf8")) && "needs a PKM with the privilege desktop.teams");
const platform = `${process.platform}-${process.arch}`;
const until = async (what, check, ms = 30_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 200)); } };

/** Desktop Control with the Linux build of its helper, behind a small program that lets the test play the user in Teams. */
function stageDesktop(scratch, h) {
  fs.mkdirSync(scratch, { recursive: true });
  const dir = path.join(scratch, "desktop"), box = path.join(scratch, "box");
  fs.mkdirSync(box);
  for (const part of ["dist", "bin", "pkm-plugin.json", "package.json"]) fs.cpSync(path.join(desktop, part), path.join(dir, part), { recursive: true });
  fs.mkdirSync(path.join(dir, "bin", platform), { recursive: true });
  const file = path.join(dir, "bin", platform, "pkm-desktop-helper");
  fs.writeFileSync(file, `#!${process.execPath}
    import { spawn } from "node:child_process"; import fs from "node:fs"; import readline from "node:readline";
    const box = ${JSON.stringify(box)};
    fs.appendFileSync(box + "/args", process.argv.slice(2).join(" ") + "\\n");
    const p = spawn(${JSON.stringify(bin)}, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] });
    process.stdin.pipe(p.stdin);
    p.on("exit", code => process.exit(code ?? 1));
    readline.createInterface({ input: p.stdout }).on("line", l => { const m = JSON.parse(l); if (m.id >= 1e9) fs.writeFileSync(box + "/out-" + (m.id - 1e9), l); else console.log(l); });
    let n = 0;
    setInterval(() => { const f = box + "/in-" + (n + 1); if (fs.existsSync(f)) { n++; p.stdin.write(JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), id: 1e9 + n }) + "\\n"); } }, 50);`);
  fs.chmodSync(file, 0o755);
  const manifest = path.join(dir, "pkm-plugin.json"), m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  m.desktop.helpers[platform] = `bin/${platform}/pkm-desktop-helper`;
  fs.writeFileSync(manifest, JSON.stringify(m, null, 2));
  execFileSync(process.execPath, [h.pin, "pin", dir, "dist", "bin"]);
  let n = 0;
  const sim = async (op, params = {}) => {
    const id = ++n;
    fs.writeFileSync(`${box}/tmp`, JSON.stringify({ op: `sim.${op}`, ...params }));
    fs.renameSync(`${box}/tmp`, `${box}/in-${id}`);
    return JSON.parse(await until(`answer to ${op}`, () => fs.existsSync(`${box}/out-${id}`) && fs.readFileSync(`${box}/out-${id}`, "utf8"))).result;
  };
  return { dir, sim, args: () => fs.readFileSync(`${box}/args`, "utf8").trim().split("\n") };
}

test("update from 0.2.0, turn on, ask, answer, turn off", { skip, timeout: 240_000 }, async t => {
  const h = await kernelHelpers(), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "k-"))), folder = path.join(scratch, "OneDrive - Contoso/PKM cards"), old = path.join(scratch, "old");
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(old);
  t.after(() => removeScratch(base));
  const k = await h.startSocketKernel(path.join(scratch, "root"));
  t.after(() => k.stop());
  const install = await h.firstParty(k, scratch);
  await install(path.join(pkmRepo, "plugins/settings"));
  const teams = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.teams", method, params, deadlineMs: 60_000 });
  const plugin = async () => (await k.call("plugins.list")).plugins.find(p => p.id === "pkm.teams");

  execFileSync("tar", ["xzf", before, "-C", old]);
  const root = fs.existsSync(path.join(old, "pkm-plugin.json")) ? old : path.join(old, fs.readdirSync(old)[0]);
  await k.call("plugins.install", { path: root, bundled: true });
  const asked = await teams("prepare", { folder, email: "sam@contoso.com" });
  await k.call("approvals.decide", { id: asked.approval, decision: "approve" });
  assert.equal((await teams("prepare", { folder, email: "sam@contoso.com" })).ready, true);
  await teams("test");
  assert.ok((await plugin()).grantedPrivileges.includes("needs.answer"));

  await k.call("plugins.install", { path: here, bundled: true });
  const s = await teams("state");
  assert.deepEqual([s.on, s.access, s.possible, s.oldFolder], [false, "no-desktop", false, folder]);
  assert.deepEqual((await plugin()).grantedPrivileges, ["desktop.teams"], "it can no longer answer requests, start programs or tasks");
  assert.deepEqual((await k.call("permissions.list", { plugin: "pkm.teams" }).catch(() => ({ grants: [] }))).grants?.filter(g => JSON.stringify(g).includes("PKM cards")) ?? [], []);

  const d = stageDesktop(scratch, h);
  await k.call("plugins.install", { path: d.dir, bundled: true });
  assert.equal((await teams("turn", { on: true })).asking, true);
  const approval = await until("the question", async () => (await k.call("approvals.list", { state: "pending" })).approvals.find(a => a.action === "desktop.teams"));
  assert.match(approval.title, /^Teams \(pkm\.teams\) wants to read and answer your own chat/);
  await k.call("approvals.decide", { id: approval.id, decision: "approve" });
  await until("reading", async () => (await teams("state")).window === "ok");
  assert.deepEqual(d.args(), ["--teams 48:notes"], "a process that can do nothing else");

  await d.sim("say", { at: Date.now(), text: "my own note" });
  await d.sim("say", { at: Date.now() + 1, text: "pkm status" });
  const answered = await until("an answer", async () => { const x = await teams("state"); return x.last && x; });
  assert.deepEqual([answered.last.end, answered.waiting], ["sent", false]);
  assert.ok(answered.last.totalMs < 15_000 && answered.cost.reads > 0, JSON.stringify(answered));
  const { log } = await d.sim("log");
  assert.deepEqual([log.filter(l => l.open).length, log.filter(l => l.press).length], [1, 1]);
  assert.match(decodeURIComponent(log.find(l => l.open).open), /\?message=PKM: .*wait.*\n.+: online, PKM /s);

  assert.equal((await teams("turn", { on: false })).on, false);
  await k.call("commands.invoke", { plugin: "pkm.desktop", command: "stop-all", args: {} });
  assert.equal((await teams("state")).access, "off");
});

test("two computers over the real Portal: one answers for both, the one turned on last; the other says so and is off", { skip, timeout: 240_000 }, async t => {
  const h = await kernelHelpers(), base = path.join(here, "tests/.scratch");
  fs.mkdirSync(base, { recursive: true });
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(base, "two-")));
  t.after(() => removeScratch(base));
  const pcs = {};
  for (const name of ["DESK", "LAPTOP"]) {
    const k = await h.startSocketKernel(path.join(scratch, name));
    t.after(() => k.stop());
    const install = await h.firstParty(k, path.join(scratch, `${name}-plugins`)), d = stageDesktop(path.join(scratch, `${name}-stage`), h);
    await install(path.join(pkmRepo, "plugins/portal-network"));
    await k.call("plugins.install", { path: d.dir, bundled: true });
    await k.call("plugins.install", { path: here, bundled: true });
    const call = capability => (method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 60_000 });
    pcs[name] = { k, d, portal: call("pkm.portal"), teams: call("pkm.teams") };
    await pcs[name].portal("rename", { alias: name });
  }
  const { DESK: a, LAPTOP: b } = pcs, { code } = await a.portal("invite", { port: 0 });
  const port = Number(new URL(JSON.parse(Buffer.from(code.slice("pkmnet1.".length), "base64url").toString("utf8")).u).port);
  await b.k.call("permissions.grant", { plugin: "pkm.portal-network", network: [`127.0.0.1:${port}`] });
  await b.portal("join", { code });
  const ids = await until("both see each other", async () => {
    const [x, y] = [await a.portal("nodes.list"), await b.portal("nodes.list")];
    return x.nodes[0]?.presence === "online" && y.nodes[0]?.presence === "online" && { a: x.self.hostId, b: y.self.hostId };
  });
  await a.portal("trust.set", { hostId: ids.b, ownership: "mine" });
  await b.portal("trust.set", { hostId: ids.a, ownership: "mine" });

  const turnOn = async ({ k, teams }) => {
    await teams("turn", { on: true });
    const { id } = await until("the question", async () => (await k.call("approvals.list", { state: "pending" })).approvals.find(x => x.action === "desktop.teams"));
    await k.call("approvals.decide", { id, decision: "approve" });
    await until("reading", async () => (await teams("state")).window === "ok");
  };
  await turnOn(a);
  await a.d.sim("say", { at: Date.now(), text: "pkm" });
  await until("an answer of DESK", async () => (await a.teams("state")).last?.end === "sent");
  const texts = async pc => (await pc.d.sim("log")).log.filter(l => l.open).map(l => decodeURIComponent(l.open));
  assert.match((await texts(a))[0], /\nDESK: online, PKM .*\nLAPTOP: online, PKM /);

  await turnOn(b);
  const off = await until("DESK is off", async () => { const s = await a.teams("state"); return !s.on && s; });
  assert.deepEqual([off.off, off.other, off.access], ["other-computer", "LAPTOP", "off"]);
  await b.d.sim("say", { at: Date.now(), text: "pkm desk" });
  await until("an answer of LAPTOP", async () => (await b.teams("state")).last?.end === "sent");
  assert.match((await texts(b))[0], /message=PKM: DESK: online, PKM /);
  // Only Portal may ask a computer how it is.
  const direct = await a.k.call("tools.call", { name: "pkm.teams/teams_status", arguments: { on: true, since: Date.now(), portalPeer: { hostId: ids.b, ownership: "mine" } } });
  assert.match(JSON.stringify(direct), /only for PKM on your own computers/);
});
