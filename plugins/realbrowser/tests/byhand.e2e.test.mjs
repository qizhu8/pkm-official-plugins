// A browser he opens himself is as plain as the program started without PKM: nothing is connected, and a page sees no difference. Agents
// cannot see or use it; let in, they get it again with the same pages, and it says honestly that it can be controlled.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { differs, plainSite } from "./support/plain.mjs";
import { screen, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };

async function setup(t) {
  const display = await screen(t);
  if (!display) { t.skip("no Xvfb"); return null; }
  const scratch = scratchDir("pkm-rb-hand-"), home = path.join(scratch, "home");
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  fs.mkdirSync(home, { recursive: true });
  // A browser writes a sign-in down within half a minute, or at once when more than 512 cookies changed: so the page changes many (a site may have 180 at a time), and `told` waits for the file.
  // Pages that say who asks for them: the address, a cookie that lasts until the browser closes, and what they see of control.
  const hits = [], server = http.createServer((q, r) => {
    if (q.url.startsWith("/told")) { hits.push(q.url); r.end(); return; }
    if (q.url.startsWith("/many")) { const n = Number(q.url.slice(5)), set = (from, more) => Array.from({ length: 70 }, (_, i) => `m${from * 70 + i}=1; Path=/many; ${more}`); r.setHeader("set-cookie", [...set(n, "Max-Age=99"), ...n ? set(n - 1, "Max-Age=0") : []]); r.end(); return; }
    if (q.url !== "/favicon.ico" && !/kept=1/.test(q.headers.cookie ?? "")) r.setHeader("set-cookie", "kept=1");
    r.setHeader("content-type", "text/html"); r.setHeader("cache-control", "no-store");
    r.end(`<title>${q.url}</title>${q.url === "/check" ? '<div class="cf-turnstile" data-sitekey="own"></div><p>Are you there?</p>' : ""}<script>fetch("/told" + location.pathname + "?control=" + navigator.webdriver + "&kept=${/kept=1/.test(q.headers.cookie ?? "")}")${/kept=1/.test(q.headers.cookie ?? "") ? "" : '; (async () => { for (let i = 0; i < 9; i++) await fetch("/many" + i); })()'}</script>`);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const k = await startKernel(path.join(scratch, "root"), [], { HOME: home, DISPLAY: display, PKM_REALBROWSER_EYE: path.join(import.meta.dirname, "fixtures/eye.mjs"), PKM_TEST_EYE: path.join(scratch, "eye") });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 40_000 });
  // The program itself; only that it does not wait for this machine's key store.
  const program = path.join(scratch, "browser.sh");
  fs.writeFileSync(program, `#!/bin/bash\nexec "${engine.executable}" --password-store=basic "$@"\n`, { mode: 0o755 });
  const { id } = await rb("identities.create", { name: "Mine", engine: "system", systemBrowser: program }), folder = path.join(scratch, "root/.pkm/kernel/data/pkm.realbrowser/identities", id);
  const mine = async () => (await rb("state")).identities.find(i => i.id === id).byHand, pid = () => JSON.parse(fs.readFileSync(path.join(folder, "by-hand.json"), "utf8")).pid;
  // Whatever a test leaves open.
  atEnd(t, async () => { await rb("close", { identity: id }).catch(() => {}); });
  const agent = async (name, args = {}) => { const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, actor: "mcp:external/copilot:1a2b", arguments: args, deadlineMs: 40_000 }).catch(e => ({ thrown: e.message })); return r.thrown ?? JSON.parse(r.content[0].text); };
  return { k, rb, id, mine, pid, agent, hits, scratch, folder, display, url: `http://127.0.0.1:${server.address().port}`, async told(...paths) {
    const said = await until(() => paths.every(p => hits.some(h => h.startsWith(`/told${p}`))) && hits.splice(0), `told: ${paths}`, 20_000);
    await until(() => fs.readdirSync(folder).some(n => ["Default/Network/Cookies", "Default/Cookies"].some(f => { try { return fs.readFileSync(path.join(folder, n, f)).includes("127.0.0.1kept"); } catch { return false; } })), "the sign-in is written down", 20_000);
    return said;
  } };
}

// Each has a PKM and a browser of its own: they run side by side.
describe("by hand only", { concurrency: true }, () => {
test("a page sees the same in it as in the program started without PKM; with control it says so", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const site = await plainSite(t), dir = path.join(p.scratch, "plain");
  const plain = spawn(engine.executable, [`--user-data-dir=${dir}`, "--password-store=basic", "--no-first-run", "--no-default-browser-check", site.look("plain")], { stdio: "ignore", env: { ...process.env, DISPLAY: p.display } });
  const without = await site.seen("plain");
  plain.kill("SIGTERM"); await new Promise(r => plain.once("exit", r));
  assert.deepEqual(await p.rb("open", { identity: p.id, url: site.look("mine") }), { byHand: true, identityId: p.id });
  assert.deepEqual(differs(without, await site.seen("mine")), { page: {}, frame: {} });
  const command = fs.readFileSync(`/proc/${p.pid()}/cmdline`, "utf8").replace(/\0/g, " ");
  assert.doesNotMatch(command, /remote-debugging|enable-automation|extension|disable-(?!background-mode)|user-agent|--lang/, command);
  await p.rb("control", { identity: p.id });
  await p.rb("view.navigate", { window: (await p.rb("state")).windows[0].windowId, url: site.look("controlled") });
  assert.deepEqual(differs(without, await site.seen("controlled")), { page: { webdriver: [false, true] }, frame: { webdriver: [false, true] } }, "that it can be controlled is not hidden, and it is all that differs");
});

test("agents cannot see or use it; let in by his yes they get the same pages, and by hand again they are out", options, async t => {
  const p = await setup(t);
  if (!p) return;
  await p.rb("open", { identity: p.id, url: `${p.url}/a` });
  await p.rb("open", { identity: p.id }); // open already: nothing happens
  await p.told("/a");
  assert.deepEqual((await p.agent("windows")).windows, []);
  assert.equal((await p.agent("identities")).identities[0].byHand, true, "it is told that it is his alone");
  assert.ok(!JSON.stringify([await p.agent("windows"), await p.agent("identities")]).includes(p.url));
  assert.deepEqual((await p.rb("state")).windows, [], "nothing of it is known to PKM either");
  // Asked once, in PKM. The question says that the window closes for a moment.
  const no = await p.agent("open_window", { identity: p.id }), ask = await until(async () => (await p.k.call("approvals.list", {})).approvals.find(a => a.state === "pending"), "the question");
  assert.match(JSON.stringify(no), /by hand only/);
  assert.match(JSON.stringify(ask.detail), /closes and opens again with the same pages/);
  assert.ok(await p.mine(), "nothing changes before he said yes");
  await p.k.call("approvals.decide", { id: ask.id, decision: "approve" });
  const w = await until(async () => (await p.rb("state")).windows[0], "the window with control", 60_000);
  assert.deepEqual(await p.told("/a"), ["/told/a?control=true&kept=true"], "the same page, and still signed in");
  assert.equal(await p.mine(), null);
  const tab = await until(async () => (await p.agent("windows")).windows[0]?.tabs?.find?.(x => x.url === `${p.url}/a`), "the agent sees it");
  assert.match((await p.agent("read", { window: w.windowId, tab: tab.targetId, what: "links" })).url, /\/a$/);

  await p.rb("byhand", { identity: p.id });
  assert.deepEqual(await p.told("/a"), ["/told/a?control=false&kept=true"]);
  assert.deepEqual((await p.rb("grants.list")).grants, [], "no agent has access any more");
  assert.match(JSON.stringify(await p.agent("snapshot", { window: w.windowId })), /by hand only/);
  await assert.rejects(p.rb("cookies.count", { id: p.id }), /by hand only/);
  await assert.rejects(p.rb("launch", { identity: p.id, headless: true }), /by hand only/);

  // He closes it himself: noticed. One that does not close is never ended by force: tested by its message only on a stuck page.
  process.kill(p.pid(), "SIGTERM");
  await until(async () => !await p.mine(), "noticed");
  // What a newer version had open does not go back; a program that has the profile open keeps it.
  const profile = path.join(p.folder, fs.readdirSync(p.folder).find(n => fs.existsSync(path.join(p.folder, n, "Last Version")))), version = path.join(profile, "Last Version"), was = fs.readFileSync(version, "utf8");
  fs.writeFileSync(version, "999.0.1.2");
  await assert.rejects(p.rb("open", { identity: p.id }), /last opened with version 999, and .+ here is version \d+\. .+ Update .+ first/);
  fs.writeFileSync(version, was);
  const other = spawn(engine.executable, [`--user-data-dir=${profile}`, "--password-store=basic", "--no-first-run", `${p.url}/other`], { stdio: "ignore", env: { ...process.env, DISPLAY: p.display } });
  await p.told("/other");
  await assert.rejects(p.rb("open", { identity: p.id }), /open already/);
  other.kill("SIGTERM"); await new Promise(r => other.once("exit", r));
});

test("the eye at a browser by hand only: it is there with it, in his language, and one click lets agents help; it goes with the browser and with PKM", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const log = () => { try { return fs.readFileSync(path.join(p.scratch, "eye.log"), "utf8").trim().split("\n"); } catch { return []; } }, count = (what, n) => until(() => log().filter(l => l.startsWith(what)).length === n, `${n} × ${what}: ${log().join(" | ")}`);
  const noEye = () => until(() => !fs.readdirSync("/proc").some(n => { try { const c = fs.readFileSync(`/proc/${n}/cmdline`, "utf8"); return c.includes("fixtures/eye.mjs") && c.includes(path.basename(p.scratch)); } catch { return false; } }), "no eye is left");
  assert.equal((await p.rb("state", { lang: "zh-Hans" })).eye, true);
  await p.rb("open", { identity: p.id, url: `${p.url}/a` }); await p.told("/a");
  await count("open", 1);
  const [profile, pid, lang] = JSON.parse(log()[0].slice(5));
  assert.deepEqual([fs.existsSync(path.join(profile, "Last Version")), Number(pid), lang], [true, p.pid(), "zh"]);
  // This version of the plugin ends, and the next one is there: so is the eye.
  await p.k.call("plugins.disable", { id: "pkm.realbrowser" }); await noEye();
  await p.k.call("plugins.enable", { id: "pkm.realbrowser" });
  // Nobody asks for this plugin: it comes by itself, and the eye with it.
  await until(() => log().filter(l => l.startsWith("open")).length === 2, "the eye again", 25_000);
  fs.writeFileSync(path.join(p.scratch, "eye.click"), "");
  assert.match((await p.told("/a")).join(), /^\/told\/a\?control=true/);
  await noEye();
  assert.equal(await p.mine(), null);
  // The eye in the browser's own frame leads back.
  await until(async () => (await p.rb("state")).windows[0], "with control", 60_000);
  await p.rb("byhand", { identity: p.id }); await p.told("/a"); await count("open", 3);
  await p.rb("close", { identity: p.id }); await noEye();
});

test("a check for people in a controlled window: agents wait, he is told in one line, and one click makes it his alone", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const w = await p.rb("launch", { identity: p.id, url: `${p.url}/a` });
  await p.rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  const r = await p.agent("act", { window: w.windowId, actions: [{ type: "navigate", url: `${p.url}/check` }, { type: "wait", ms: 200 }] });
  const again = r.status === "handoff" ? r : await p.agent("act", { window: w.windowId, actions: [{ type: "click", selector: "p" }] });
  assert.equal(again.status, "handoff", JSON.stringify([r, again]));
  const asked = await until(async () => (await p.rb("state")).windows[0].tabs.find(x => x.handoff)?.handoff, "told");
  assert.equal(asked.kind, "captcha");
  // In one line, with both ways; no agent gets the second one.
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser", method: "byhand", params: { identity: p.id }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  p.hits.length = 0;
  await p.rb("byhand", { identity: p.id });
  assert.deepEqual(await p.told("/check"), ["/told/check?control=false&kept=true"]);
});

test("recording his steps takes control: opened again with the same pages, also to repeat them; by hand again ends it, and what was recorded is kept", options, async t => {
  const p = await setup(t);
  if (!p) return;
  await p.rb("open", { identity: p.id, url: `${p.url}/a` }); await p.told("/a");
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser", method: "record.start", params: { identity: p.id }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  assert.ok(await p.mine(), "an agent cannot take it away from him this way");
  await assert.rejects(p.rb("record.replay", { identity: p.id, id: "0f8fad5b-d9cb-469f-a165-70867728950e" }), /no such recording/);
  assert.ok(await p.mine(), "not closed for nothing");
  const { recording } = await p.rb("record.start", { identity: p.id, title: "Mine" });
  assert.deepEqual(await p.told("/a"), ["/told/a?control=true&kept=true"]);
  assert.equal(recording.state, "recording");
  assert.match(JSON.stringify(await p.agent("snapshot", { window: recording.window })), /records his own steps/);
  await p.rb("view.navigate", { window: recording.window, url: `${p.url}/b` }); await p.told("/b");
  await until(async () => (await p.rb("record.state")).recording.steps === 1, "his step");
  await p.rb("byhand", { identity: p.id });
  assert.deepEqual(await p.told("/b"), ["/told/b?control=false&kept=true"]);
  const kept = await p.rb("record.get", { id: recording.id });
  assert.deepEqual([kept.ended, kept.steps.map(s => s.do.url), (await p.rb("record.state")).recording], ["by hand only", [`${p.url}/b`], null]);
  const { run, window } = await p.rb("record.replay", { identity: p.id, id: recording.id });
  await until(async () => (await p.rb("record.run", { run, waitMs: 2000 })).outcome?.status === "completed", "repeated");
  assert.equal((await p.rb("state")).windows[0].windowId, window);
  assert.ok((await p.told("/b")).every(x => x.includes("control=true")));
});

test("it is his: it stays when this plugin is updated, and is known again", options, async t => {
  const p = await setup(t);
  if (!p) return;
  await Promise.all([1, 2, 3].map(() => p.rb("open", { identity: p.id, url: `${p.url}/a` }))); // a double click opens it once
  const pid = p.pid();
  await p.k.call("plugins.disable", { id: "pkm.realbrowser" }); await p.k.call("plugins.enable", { id: "pkm.realbrowser" });
  await until(async () => await p.mine(), "known again");
  assert.equal(p.pid(), pid);
  process.kill(pid, 0);
  await p.rb("close", { identity: p.id });
  // (Ended; the system may not have collected it yet.)
  assert.ok((() => { try { return /\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; } })(), "ended");
});
});
