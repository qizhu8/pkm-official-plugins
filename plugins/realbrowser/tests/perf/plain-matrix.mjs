// Real Browser against the same program started the normal way: what a page can tell apart, and which start option or connection makes
// each difference. `CHROME=<path> EDGE=<path> TESTING=<path> OUT=<file.json> node --test tests/perf/plain-matrix.mjs`. Only our own page.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../../test-support/end.mjs";
import { cachedEngine } from "../support/engine.mjs";
import { firstParty, pluginDir, scratchDir, startKernel } from "../support/kernel.mjs";
import { differs, plainSite } from "../support/plain.mjs";
import { screen, until } from "../support/tap.mjs";

const BASE = ["--no-first-run", "--no-default-browser-check"], PIPE = "--remote-debugging-pipe";
const AS_IS = [PIPE, ...BASE, "--disable-sync", "--disable-features=ChromeWhatsNewUI,ChromeLabs,MediaRouter,DialMediaRouteProvider", "--enable-unsafe-extension-debugging"];
test("matrix", { timeout: 1_200_000 }, async t => {
  const display = await screen(t), site = await plainSite(t), scratch = scratchDir("pkm-plain-"), out = {};
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "all ended"));
  let n = 0;
  /** Started by hand with these options; `talk` says what goes through the pipe. */
  const start = async (exe, args, talk, env = {}) => {
    const id = `m${++n}`, dir = path.join(scratch, id), pipe = args.some(a => a.startsWith("--remote-debugging"));
    // (A container without a key store; the same in every row.)
    const child = spawn(exe, [`--user-data-dir=${dir}`, "--password-store=basic", ...args, talk ? "about:blank" : site.look(id)], { stdio: pipe ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore", env: { ...process.env, DISPLAY: display, ...env }, detached: true });
    try {
      if (talk) {
        let k = 0, buf = ""; const waits = new Map(), events = [];
        child.stdio[4].on("data", d => { buf += d; for (let i; (i = buf.indexOf("\0")) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); if (m.id) { waits.get(m.id)?.(m); waits.delete(m.id); } else events.push(m); } });
        const send = (method, params = {}, sessionId) => new Promise(r => { waits.set(++k, r); child.stdio[3].write(JSON.stringify({ id: k, method, params, sessionId }) + "\0"); });
        const tab = await until(async () => (await send("Target.getTargets")).result.targetInfos.find(x => x.type === "page"), "a page"), { result: { sessionId } } = await send("Target.attachToTarget", { targetId: tab.targetId, flatten: true });
        await talk(send, sessionId); await send("Page.navigate", { url: site.look(id) }, sessionId);
      }
      return await site.seen(id);
    } finally { try { process.kill(-child.pid, "SIGTERM"); } catch { /* gone */ } await new Promise(r => child.exitCode !== null || child.signalCode ? r() : child.once("exit", r)); }
  };
  const home = path.join(scratch, "home"); fs.mkdirSync(home);
  const k = await startKernel(path.join(scratch, "root"), [], { HOME: home, DISPLAY: display });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  /** Through the plugin itself, as he opens it. `more`: settings of the identity. */
  const real = async (exe, more = {}, how = {}) => { const id = `r${++n}`, i = await rb("identities.create", { name: id, engine: "system", systemBrowser: wrap(exe), ...more });
    if (how.byHand) { await rb("open", { identity: i.id, url: site.look(id) }); try { return await site.seen(id); } finally { await rb("close", { identity: i.id }); } }
    const w = await rb("launch", { identity: i.id, url: site.look(id), ...how }); try { return await site.seen(id); } finally { await rb("close", { window: w.windowId }); } };
  // The program itself; only that it does not wait for this machine's key store, as in every other row.
  const wrap = exe => { const file = path.join(scratch, `${path.basename(path.dirname(exe))}-${path.basename(exe)}`); fs.writeFileSync(file, `#!/bin/bash\nexec "${exe}" --password-store=basic "$@"\n`, { mode: 0o755 }); return file; };
  const programs = { chrome: process.env.CHROME, edge: process.env.EDGE, testing: process.env.TESTING ?? (await cachedEngine()).executable };
  for (const [name, exe] of Object.entries(programs)) {
    if (!exe) continue;
    const plain = await start(exe, BASE), rows = out[name] = { plain }, row = async (what, f) => { try { rows[what] = differs(plain, await f()); } catch (error) { rows[what] = { error: error.message }; } const d = rows[what]; console.log(name, "|", what, "|", d.error ?? (["page", "frame"].map(p => `${p}: ${Object.entries(d[p]).map(([k, [a, b]]) => `${k}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`).join("; ") || "same"}`).join("  ||  "))); };
    await row("started the normal way, a second time", () => start(exe, BASE));
    await row("REAL BROWSER, by hand only", () => real(exe, {}, { byHand: true }));
    await row("REAL BROWSER with control", () => real(exe));
    await row("its start options without anybody connected", () => start(exe, AS_IS));
    for (const [what, args] of [["without the pipe", AS_IS.filter(a => a !== PIPE)], ["without --disable-sync", AS_IS.filter(a => a !== "--disable-sync")], ["without --disable-features", AS_IS.filter(a => !a.startsWith("--disable-features"))], ["without the option for our extension", AS_IS.filter(a => !a.startsWith("--enable-unsafe"))]]) await row(`its start options ${what}`, () => start(exe, args));
    await row("normal + only the pipe, nobody connected", () => start(exe, [...BASE, PIPE]));
    await row("normal + pipe + attached to the tab", () => start(exe, [...BASE, PIPE], async () => {}));
    await row("normal + pipe + Page.enable", () => start(exe, [...BASE, PIPE], (s, id) => s("Page.enable", {}, id)));
    await row("normal + pipe + Runtime.enable", () => start(exe, [...BASE, PIPE], (s, id) => s("Runtime.enable", {}, id)));
    await row("normal + pipe + a script in a world of its own", () => start(exe, [...BASE, PIPE], async (s, id) => { await s("Page.enable", {}, id); await s("Page.addScriptToEvaluateOnNewDocument", { source: "window.__pkm = 1", worldName: "pkm" }, id); }));
    if (name === "chrome") {
      await row("Real Browser, pretend to be in Germany", () => real(exe, { country: "DE" }));
      await row("Real Browser, WebRTC only through a proxy", () => real(exe, { emulation: { webrtc: "disable_non_proxied_udp" } }));
      await row("Real Browser, other user agent", () => real(exe, { emulation: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" } }));
      await row("Real Browser, start muted", () => real(exe, { audio: { mute: true } }));
      await row("Real Browser inside PKM, without a window", () => real(exe, {}, { headless: true }));
      await row("normal + time zone of the environment", () => start(exe, BASE, undefined, { TZ: "Europe/Berlin" }));
      await row("normal + graphics off", () => start(exe, [...BASE, "--disable-gpu", "--disable-software-rasterizer"]));
    }
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
});
