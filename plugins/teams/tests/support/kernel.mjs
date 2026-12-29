// A real PKM kernel with the real Real Browser plugin and a real (hidden) Chromium, on a fake Teams (fake-teams.mjs). Its "window" has no screen
// here: PKM thinks there is one, and a small script starts that browser without.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atEnd } from "../../../../test-support/end.mjs";
import { needsPkm, pkmRepo, removeScratch } from "../../../../test-support/pkm.mjs";
import { cachedEngine } from "../../../realbrowser/tests/support/engine.mjs";
import { startKernel } from "../../../realbrowser/tests/support/kernel.mjs";
import { fakeTeams } from "./fake-teams.mjs";
import { PACE, quickPlugin } from "./quick.mjs";

export const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), browserDir = path.join(here, "../realbrowser");
const engine = needsPkm || process.platform !== "linux" ? { executable: null, reason: needsPkm || "Linux harness" } : await cachedEngine();
export const skip = !engine.executable && engine.reason;
export const until = async (what, check, ms = 45_000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) assert.fail(`no ${what} in time`); await new Promise(r => setTimeout(r, 150)); } };

/** `before`: folders of older versions to install first. */
export async function setup(t, { before: older, shipped = false, notes, ...options }) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "k-")));
  atEnd(t, () => removeScratch(scratch));
  const teams = await fakeTeams(scratch, options);
  atEnd(t, () => teams.close());
  const plugin = shipped ? here : await quickPlugin(here, path.join(scratch, "teams"));
  const exe = path.join(scratch, "chrome");
  // Teams' addresses lead to the fake, and no other one anywhere: this browser can never reach the real Teams.
  const map = [...Object.entries(teams.hosts).map(([host, to]) => `MAP ${host}:443 ${to.host}:${to.port}`), `MAP * ~NOTFOUND`, "EXCLUDE 127.0.0.1", "EXCLUDE localhost"].join(", ");
  fs.writeFileSync(exe, `#!/bin/sh\ncase " $* " in *" --headless"*) ;; *) set -- --headless=new "$@";; esac\nexec "${engine.executable}" --ignore-certificate-errors "--host-resolver-rules=${map}" "$@"\n`);
  fs.chmodSync(exe, 0o755);
  const root = path.join(scratch, "root");
  // The browsers here have no screen; PKM thinks there is one.
  const start = () => startKernel(root, [], { DISPLAY: ":99" });
  let k = await start();
  atEnd(t, () => k.stop());
  await k.call("plugins.install", { path: path.join(pkmRepo, "plugins/settings"), bundled: true });
  await k.call("plugins.install", { path: older?.browser ?? browserDir, bundled: true });
  await k.call("plugins.install", { path: older?.teams ?? plugin, bundled: true });
  if (notes) {
    for (const [file, text] of Object.entries(notes)) { fs.mkdirSync(path.dirname(path.join(root, "notes", file)), { recursive: true }); fs.writeFileSync(path.join(root, "notes", file), text); }
    for (const p of ["links", "knowledge"]) await k.call("plugins.install", { path: path.join(pkmRepo, "plugins", p), bundled: true });
  }
  for (const name of ["asker", "reporter"]) {
    const to = path.join(scratch, name);
    fs.cpSync(path.join(here, "tests/fixtures", name), to, { recursive: true });
    execFileSync(process.execPath, [path.join(pkmRepo, "framework/sdk/bin/pkm-plugin.mjs"), "pin", to, "."], { stdio: "ignore" });
    await k.call("plugins.install", { path: to, bundled: true });
  }
  const call = capability => (method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 290_000 });
  const rb = call("pkm.realbrowser"), tm = call("pkm.teams");
  const own = await rb("identities.create", { name: "Teams", engine: "system", systemBrowser: exe });
  const allow = async (decision = "approve") => {
    const a = await until("the question", async () => (await k.call("approvals.list", { state: "pending" })).approvals.find(x => x.action === "realbrowser.app"));
    await k.call("approvals.decide", { id: a.id, decision });
    return a;
  };
  const phase = async (want, ms) => {
    let s;
    try { return await until(want, async () => { s = await tm("state"); return s.phase === want && s; }, ms); }
    catch (error) { throw new Error(`${error.message}: ${JSON.stringify(s)}\n${teams.log.slice(-8).join("\n")}\n${(await k.call("logs.list", {}).catch(() => ({ entries: [] }))).entries?.slice(-10).map(l => l.message).join("\n")}\n${k.stderr().slice(-1500)}`); }
  };
  /** Teams opens its last chat by itself a moment after it started; with short waits PKM may be faster. Until that is over. */
  const left = () => until("Teams' own chat to be left", () => teams.log.some(l => /\/opened/.test(l)) && /quiet/.test(teams.log.filter(l => /\/(opened|quiet)/.test(l)).at(-1)));
  return { left, plugin, teams, rb, tm, ask: call("pkm.asker"), report: call("pkm.reporter"), own, allow, phase, scratch, kernel: () => k, restart: async () => { await k.stop(); k = await start(); } };
}

/** The usual beginning: connected, allowed, the chats are there. `write`: may send too. */
export async function connected(t, options = {}) {
  const w = await setup(t, options);
  await w.tm("connect", { browser: w.own.id });
  await w.allow();
  await w.phase("on");
  await w.left();
  w.mayWrite = () => mayWrite(w.kernel, w.tm);
  /** Until PKM has looked at every chosen chat once: only what comes after that is new. */
  w.looked = () => until("a first look", async () => (await w.tm("state")).chosen.every(c => c.fresh !== null || c.unloaded));
  /** Messages on their way into the fake page are there. */
  w.arrived = () => until("the messages in Teams", () => w.teams.arrived());
  return w;
}
export const mayWrite = async (kernel, tm) => {
  const card = await until("the second question", async () => (await kernel().call("approvals.list", { state: "pending" })).approvals.find(a => a.action === "realbrowser.app.write"));
  await kernel().call("approvals.decide", { id: card.id, decision: "approve" });
  await until("the permission", async () => (await tm("state")).write === "allowed");
};
/** Shows that something does NOT happen: longer than PKM itself would need for it, `s` in the seconds of the shipped version. */
export const nothingFor = s => new Promise(r => setTimeout(r, s * 1000 * PACE + 1000));
/** An older version of both plugins from this repository's artifacts. */
export function older(t, versions) {
  const old = fs.mkdtempSync(path.join(os.tmpdir(), "old-")), out = {};
  atEnd(t, () => removeScratch(old));
  for (const [name, file] of Object.entries(versions)) { fs.mkdirSync(out[name] = path.join(old, name)); execFileSync("tar", ["xzf", path.join(here, "../../artifacts", file), "-C", out[name]]); }
  return out;
}
