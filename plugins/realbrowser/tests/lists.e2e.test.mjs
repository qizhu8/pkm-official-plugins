// A list of pages, read to its end: nothing stops the others, what only the user can do waits for him and can be skipped, sites that refuse are left alone.
// Own made-up sites only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, corePluginDir, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { listSite } from "./support/listsite.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 90_000 };
const COPILOT = "mcp:external/copilot:1a2b", CLAUDE = "mcp:external/claude:9f9f";

async function open(t, env = {}) {
  const scratch = scratchDir("pkm-rb-lists-"), site = await listSite(t), root = path.join(scratch, "root");
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  const set = { PKM_REALBROWSER_LIST_GAP_MS: "150", PKM_REALBROWSER_LIST_CHECK_MS: "4000", DISPLAY: "", ...env }, tap = tapBrowser(scratch, engine.executable), s = { site, root, tap };
  const begin = async () => {
    const k = s.k = await startKernel(root, [], set);
    const install = await firstParty(k, scratch);
    if (!s.id) { await install(corePluginDir("settings")); await install(pluginDir); }
    s.call = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 40_000 });
    s.rb = (m, p) => s.call("pkm.realbrowser", m, p);
    s.id ??= (await s.rb("identities.create", { name: "Reads", engine: "system", systemBrowser: tap.path })).id;
  };
  await begin();
  atEnd(t, () => s.k.stop());
  s.again = async () => { await s.k.stop(); await begin(); };
  s.tool = async (args, actor = COPILOT) => { const r = await s.k.call("tools.call", { name: "pkm.realbrowser/page_list", arguments: args, actor, deadlineMs: 60_000 }), b = JSON.parse(r.content[0].text); return r.isError ? { ...b, failed: b.code } : b; };
  s.get = async list => { const r = await s.rb("lists.get", { identity: s.id, list, count: 2000 }); return { ...r.lists.find(l => l.id === list), rows: r.rows }; };
  s.done = (list, state = "done") => until(async () => { const l = await s.get(list); return l.state === state && !l.counts.reading && l; }, `the list is ${state}`, 40_000);
  s.start = async (urls, more = {}) => (await s.rb("lists.create", { identity: s.id, text: urls.join("\n"), name: "Landing pages", ...more })).id;
  /** The browser's main process ends, without anybody asking PKM. */
  s.kill = () => fs.readdirSync("/proc").filter(n => { try { const c = fs.readFileSync(`/proc/${n}/cmdline`, "utf8"); return c.includes(`--user-data-dir=${root}`) && !c.includes("--type="); } catch { return false; } }).map(n => process.kill(Number(n), "SIGKILL")).length;
  /** The user's own hand in his window. */
  s.hand = async (tab, code) => { const eyes = s.eyes ??= await tap.connect(); return eyes.evaluate(tab, code); };
  return s;
}
const brief = rows => Object.fromEntries(rows.map(r => [new URL(r.url).hostname.split(".")[0] + new URL(r.url).pathname, [r.state, r.why, r.detail].filter(Boolean).join(" ")]));

describe("lists of pages", { concurrency: 3 }, () => {
test("none stops the others: read, answered, put aside with the rest of its host, left alone; each opened once, one of a site at a time; kept for the user only", options, async t => {
  const s = await open(t), { site } = s, u = site.url;
  await s.rb("identities.update", { id: s.id, cookieAnswer: "necessary" });
  const urls = [u("shop", 1), u("check", 1), u("check", 2), u("check", 3), u("shop", 2), u("cookie"), u("itself"), u("form"), u("robots", "not/x"), u("robots", "not/this"), u("broken"), u("no", 1), u("no", 2), u("no", 3), u("no", 4), u("busy"), u("login"), u("gone"), u("file"), u("shop", 3), u("shop", 1), "http://127.0.0.1:1/dead"];
  const id = await s.start(urls), l = await s.done(id);
  assert.deepEqual(brief(l.rows), { "shop/1": "read", "shop/2": "read", "shop/3": "read", "check/1": "yours check", "check/2": "yours check", "check/3": "yours check", "cookie/0": "read", "itself/0": "read", "form/0": "read", "robots/not/x": "refused robots", "robots/not/this": "read",
    "broken/0": "refused robots", "no/1": "refused http 403", "no/2": "refused http 403", "no/3": "refused http 403", "no/4": "refused refused-before", "busy/0": "read", "login/0": "yours login", "gone/0": "failed http 404", "file/0": "failed file", "127/dead": "failed net UNSAFE_PORT" });
  const times = p => site.asked.filter(x => x === p).length, h = (n, p) => `${n}.localhost/${p}`;
  assert.deepEqual([times(h("check", 1)), times(h("check", 2)), times(h("no", 4)), times(h("shop", 1)), times(h("robots", "not/x")), times(h("busy", 0))], [1, 0, 0, 1, 0, 2], "each once; of a host with a check only the first; what robots.txt forbids never; asked for a pause, once more after it");
  assert.ok([...site.most.values()].every(n => n === 1), JSON.stringify([...site.most]));
  assert.equal(times("shop.localhost/robots.txt"), 1);
  assert.deepEqual([l.cookies, site.said], [1, ["cookie.localhost"]]);
  const row = n => l.rows.find(r => r.url === n);
  assert.deepEqual([row(u("check", 1)).guard, row(u("check", 2)).behind, row(u("form")).guard, row(u("no", 1)).guard, row(u("shop", 1)).guard, row(u("itself")).passed], ["Cloudflare", true, "reCAPTCHA", "Akamai", undefined, true]);
  assert.deepEqual(l.guards.map(g => [g.name, g.pages, g.sites]).sort(), [["Akamai", 3, 1], ["Cloudflare", 4, 2], ["reCAPTCHA", 1, 1]]);
  assert.match((await s.rb("lists.text", { list: id, n: row(u("shop", 2)).n })).page.text, /What shop offers on page 2/);
  // One line when it is done, not a question, and nothing for each page.
  const told = await until(async () => { const x = (await s.call("pkm.attention", "list", {})).items.filter(i => i.owner === "pkm.realbrowser"); return x.length && x; }, "said");
  assert.deepEqual(told.map(i => [i.reason.en ?? i.reason, !!i.requiresAction]), [["“Landing pages”: 8 of 21 pages read, 4 wait for you.", false]]);

  // He does the check once, by himself: that page is read and closed, and the other two of that host go on without him.
  const { tab } = await s.rb("lists.visit", { list: id, n: row(u("check", 1)).n });
  await until(() => s.hand(tab, "document.querySelector('button').click(), 1"), "the page is there");
  const after = await until(async () => { const x = await s.get(id); return x.counts.yours === 1 && x.state === "done" && x; }, "read after his check", 20_000);
  assert.deepEqual([after.counts.read, times(h("check", 2)), times(h("check", 3))], [11, 1, 1]);
  assert.ok(!(await s.rb("state")).windows[0].tabs.some(x => x.targetId === tab), "closed again");
  // After a sign-in that leads elsewhere, the page of the list is read, not that one.
  const n = row(u("login")).n, v = await s.rb("lists.visit", { list: id, n });
  await until(() => s.hand(v.tab, "document.querySelector('button').click(), 1"), "the form is there");
  await until(async () => (await s.get(id)).counts.yours === 0, "read after the sign-in");
  assert.match((await s.rb("lists.text", { list: id, n })).page.text, /What login offers on page 0/);

  // Private from the first moment: in the browser's own folder under .pkm, for this user only; gone with one click.
  const dir = path.join(s.root, ".pkm/kernel/data/pkm.realbrowser/identities", s.id, "lists", id), mode = f => (fs.statSync(f).mode & 0o777).toString(8);
  assert.deepEqual([mode(dir), mode(path.join(dir, "pages")), mode(path.join(dir, "list.json")), mode(path.join(dir, "pages", `${n}.json`))], ["700", "700", "600", "600"]);
  const everywhere = fs.readdirSync(s.root, { recursive: true, withFileTypes: true }).filter(e => e.isFile() && !path.join(e.parentPath, e.name).includes(`${path.sep}identities${path.sep}`)).map(e => path.join(e.parentPath, e.name));
  assert.deepEqual(everywhere.filter(f => { try { return /(shop|check|login)\.localhost/.test(fs.readFileSync(f, "latin1")); } catch { return false; } }), [], "no address outside of it: not in the audit, not in a log, not where notes are shared");
  await s.rb("lists.delete", { list: id });
  assert.ok(!fs.existsSync(dir));
});

test("an agent asks once for exactly this list; it sees its own only; he stops it, and it stays stopped; nothing of this computer is read for it", options, async t => {
  const s = await open(t), { site } = s, urls = Array.from({ length: 12 }, (_, n) => site.url("shop", n));
  await s.call("pkm.settings", "set", { key: "pkm.realbrowser/searchBrowser", value: "Reads" });
  const first = await s.tool({ urls, name: "Offers" });
  assert.deepEqual([first.status, first.pages, first.sites], ["approval-required", 12, 1]);
  await s.k.call("approvals.decide", { id: first.approvalId, decision: "approve" });
  assert.equal((await s.tool({ urls: [...urls, site.url("other")], approval: first.approvalId })).list, undefined, "one more address is another list");
  const local = await s.tool({ urls, approval: first.approvalId });
  assert.equal(local.pages, 12);
  const shut = await s.tool({ list: local.id, waitMs: 20_000 });
  assert.deepEqual([shut.state, shut.counts.refused, shut.rows[0].why, site.asked.length], ["done", 12, "local", 0]);

  await s.rb("sites.add", { identityId: s.id, site: "shop.localhost" });
  const ask = await s.tool({ urls: urls.slice(1) });
  await s.k.call("approvals.decide", { id: ask.approvalId, decision: "approve" });
  const { id } = await s.tool({ urls: urls.slice(1), approval: ask.approvalId });
  assert.equal((await s.tool({ list: id }, CLAUDE)).failed, "ACCESS_DENIED");
  await until(async () => (await s.get(id)).counts.read >= 2, "some are read");
  // The window says that PKM works in it, and he can stop it where he stops agents.
  const g = (await s.rb("state")).grants.find(x => x.from === "list");
  assert.deepEqual([g.id, g.identityId], [`list:${id}`, s.id]);
  await s.rb("grants.revoke", { id: g.id });
  const rest = await s.done(id, "paused"), n = site.asked.length;
  assert.equal(rest.why, "stopped");
  assert.equal((await s.tool({ list: id, action: "continue" })).failed, "ACCESS_ENDED");
  await new Promise(r => setTimeout(r, 500));
  assert.equal(site.asked.length, n, "nothing more is opened");
  await s.rb("lists.start", { list: id });
  await s.done(id);
  const text = await s.tool({ list: id, text: true, count: 3 });
  assert.deepEqual([text.total, text.rows.length, /What shop offers on page 1,/.test(text.rows[0].page.text)], [11, 3, true]);
});

test("PKM ends in the middle, the browser is closed in the middle: what is read stays, the rest goes on where it was, on his word", options, async t => {
  const s = await open(t, { PKM_REALBROWSER_LIST_GAP_MS: "300" }), { site } = s, urls = Array.from({ length: 10 }, (_, n) => site.url("shop", n));
  const id = await s.start(urls);
  await until(async () => (await s.get(id)).counts.read >= 3, "three are read");
  // When PKM ends, its browser can be gone a moment before the plugin is told: that is still PKM's end, not his closing the window.
  assert.ok(s.kill(), "its browser");
  await until(async () => !(await s.rb("state")).windows.length, "noticed");
  await new Promise(r => setTimeout(r, 300));
  await s.again();
  const l = await s.get(id);
  assert.deepEqual([l.state, l.why, l.counts.reading], ["paused", "restart", 0]);
  assert.ok(l.counts.read >= 3);
  await s.rb("lists.start", { list: id });
  await until(async () => (await s.get(id)).counts.read >= l.counts.read + 2, "it goes on");
  const w = (await s.rb("state")).windows[0];
  await s.rb("close", { window: w.windowId });
  assert.equal((await s.done(id, "paused")).why, "closed");
  // Closed in the browser itself, and PKM is still there.
  await s.rb("lists.start", { list: id });
  await until(async () => (await s.get(id)).counts.reading, "it reads again");
  assert.ok(s.kill());
  assert.equal((await s.done(id, "paused")).why, "closed");
  await s.rb("lists.start", { list: id });
  assert.equal((await s.done(id)).counts.read, 10);
  const pages = site.asked.filter(x => !x.endsWith("robots.txt"));
  assert.ok(pages.length <= 13, `only what was just being read is opened again: ${pages.length}`);
  // One that waits can be left out, all at once too.
  const two = await s.start([site.url("check", 1), site.url("check", 2), site.url("login")]);
  await s.done(two);
  const row = (await s.get(two)).rows;
  assert.equal((await s.rb("lists.skip", { list: two, n: 0 })).counts.skipped, 2, "with the others of its host");
  assert.equal((await s.rb("lists.skip", { list: two })).counts.yours, 0);
  assert.equal(row.length, 3);
});
});
