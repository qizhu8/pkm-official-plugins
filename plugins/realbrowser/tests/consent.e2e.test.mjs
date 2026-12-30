// The user's standing answer to cookie questions: carried out where agents work, by the consent tools' own functions and buttons and by words in PKM's
// languages, in frames and shadow roots; nothing else that says "Accept" is pressed; without it he is asked as before.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cookieSite, LANGUAGES, MIXED, NEVER, PAGES } from "./support/cookiesite.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };

async function open(t, cookieAnswer) {
  const scratch = scratchDir("pkm-rb-consent-"), site = await cookieSite(t);
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  const k = await startKernel(path.join(scratch, "root"));
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 40_000 });
  const { id } = await rb("identities.create", { name: "Reads", engine: "system", systemBrowser: tapBrowser(scratch, engine.executable).path });
  if (cookieAnswer) await rb("identities.update", { id, cookieAnswer });
  const w = await rb("launch", { identity: id, headless: true });
  await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 10, sites: "any" });
  const tool = async (name, args = {}) => { const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, actor: "mcp:external/copilot:1a2b", arguments: { window: w.windowId, ...args }, deadlineMs: 40_000 }); return JSON.parse(r.content[0].text); };
  /** An agent opens a page in a tab of its own: what the result says, and what the page was told. */
  const go = async (url, name) => { const r = await tool("tab", { action: "new", url, another: true }); await new Promise(r => setTimeout(r, 60)); await rb("view.tab", { window: w.windowId, action: "close", targetId: r.targetId }).catch(() => {}); return { cookies: r.cookies ?? null, said: site.said[name] ?? [], raw: r }; };
  return { k, rb, id, w, tool, go, site };
}
/** Six at a time. */
const each = async (list, fn) => { const left = [...list.entries()]; await Promise.all(Array.from({ length: 6 }, async () => { for (let x; (x = left.shift());) await fn(x[1], x[0]); })); };

describe("cookie questions", { concurrency: true }, () => {
for (const [choice, want] of [["necessary", "no"], ["all", "yes"]]) test(`"${choice}": every kind of dialog gets this answer once, and is gone; the result says so`, options, async t => {
  const p = await open(t, choice), wrong = [], by = {};
  const check = async (url, name, key = name) => { const r = await p.go(url, key); by[name] = r.cookies?.by; if (r.cookies?.answered !== (choice === "all" ? "all" : "only necessary") || !r.cookies.closed || r.said.join() !== want) wrong.push([name, r.cookies, r.said]); };
  await each(Object.keys(PAGES), n => check(p.site.page(n), n));
  await each(LANGUAGES, ([lang], n) => check(p.site.language(n), `${lang} ${n}`, String(n)));
  assert.deepEqual(wrong, []);
  assert.deepEqual([by.onetrust, by.onetrustlate, by.cookiebot, by.didomi, by.usercentrics, by.foreign, by.link], ["OneTrust", "OneTrust", "Cookiebot", "Didomi", "Usercentrics", "Sourcepoint", "its own dialog"]);
  const { entries } = await p.rb("audit.list", { limit: 200 }), mine = entries.filter(e => e.op === "cookies.answered");
  assert.equal(mine.length, Object.keys(PAGES).length + LANGUAGES.length);
  assert.ok(!JSON.stringify(mine).includes("127.0.0.1"), "without the addresses");
});

test("no other \"Accept\" is ever pressed, whatever he chose; what cannot be answered is said and stays his", options, async t => {
  for (const choice of ["all", "necessary"]) {
    const p = await open(t, choice), wrong = [];
    await each(Object.keys(NEVER), async n => { const r = await p.go(p.site.page(n), n); if (r.said.length || r.cookies?.answered) wrong.push([choice, n, r.cookies, r.said]); });
    await each(Object.keys(MIXED), async n => {
      const r = await p.go(p.site.page(n), n), answered = n === "stays" || choice === "all" && (n === "pay" || n === "notice");
      const right = n === "closed" ? !r.cookies : n === "stays" ? r.cookies?.answered && !r.cookies.closed && r.said.length === 1 : answered ? r.cookies?.closed && r.said.join() === "yes" : r.cookies && !r.cookies.answered && r.cookies.why && !r.said.length;
      if (!right) wrong.push([choice, n, r.cookies, r.said]);
    });
    const none = await p.go(p.site.none(1), "none");
    assert.deepEqual([wrong, none.cookies], [[], null]);
  }
});

test("without his answer nothing is pressed; it can be changed at any time, only by him; a page that he opens himself is left to him", options, async t => {
  const p = await open(t);
  assert.deepEqual([(await p.go(p.site.page("onetrust"), "onetrust")).cookies, p.site.said], [null, {}]);
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser", method: "identities.update", params: { id: p.id, cookieAnswer: "all" }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  await p.rb("identities.update", { id: p.id, cookieAnswer: "necessary" });
  assert.equal((await p.rb("state")).identities[0].cookieAnswer, "necessary");
  // His own navigation, in the same browser.
  const tab = (await p.rb("view.tab", { window: p.w.windowId, action: "new", url: p.site.page("cookiebot") }));
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(p.site.said.cookiebot, undefined, JSON.stringify(tab).slice(0, 200));
  // By an action of the agent, in its result.
  const r = await p.tool("navigate", { url: p.site.page("didomi") });
  assert.deepEqual([r.status, r.results[0].cookies], ["completed", { answered: "only necessary", by: "Didomi", closed: true }]);
  await p.rb("identities.update", { id: p.id, cookieAnswer: "ask" });
  assert.equal((await p.rb("state")).identities[0].cookieAnswer, undefined);
  assert.equal((await p.go(p.site.page("quantcast"), "quantcast")).cookies, null);
});
});
