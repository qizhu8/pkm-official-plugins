// Web search for agents (`web_search`, `read_pages`) with made-up result pages, built like those of each kind of engine, and
// made-up shops. No real engine is asked here. What PKM's rule "the user drives, PKM assists" asks of this part is named (rule n).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, corePluginDir, firstParty, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 90_000 };
const COPILOT = "mcp:external/copilot:1a2b", CLAUDE = "mcp:external/claude:9f9f";
const shop = (name, port, p = "") => `http://${name}.localhost:${port}/${p}`, b64 = s => `a1${Buffer.from(s).toString("base64url")}`;
const BOX = `<form action="/engine" role="search"><input name="q" type="search" style="width:300px"></form>`;
/** Twenty of them before the first result: they must not take its place. */
const AD_CARDS = `<ol>${Array(20).fill(0).map((_, n) => `<li><a href="https://duckduckgo.com/y.js?ad_domain=x&n=${n}"><h2>Card ${n}</h2></a><div>${n + 1},99 €</div><a href="https://duckduckgo.com/y.js?ad_domain=x&s=${n}">Seller</a></li>`).join("")}</ol>`;
/** Result pages by the way engines build them. */
const PAGES = {
  // A list; links through a counter with the address in base64; ads with a small word.
  list: p => `<ol id="b_results"><li class="x1"><div><span>Anzeige</span><h2><a href="https://www.bing.com/aclick?ld=1&u=${Buffer.from(shop("ads", p, "offer")).toString("base64url")}">Vacuum cheap!</a></h2><p>Buy now, only today, very cheap vacuum for everybody.</p></div></li>
    <li class="x2"><h2><a href="https://www.bing.com/ck/a?!&&p=1&u=${b64(shop("anna", p, "vac"))}">Robot vacuum R7 - Anna's shop</a></h2><div><cite>anna.localhost › vac</cite></div><p>Dec 3, 2026 · The R7 for 299.00 € with a mop, in stock. Free delivery in two days for everybody.</p></li>
    <li class="x2"><h2><a href="${shop("bert", p, "vac")}">R7 vacuum at Bert</a></h2><p>3 days ago — R7 at Bert's, the best price in town and more to read here.</p></li>
    <li class="x3"><h2><a href="https://www.youtube.com/watch?v=1">R7 review</a></h2><span>12:34</span><p>We tested the R7 for a month in a flat with two cats.</p></li></ol>`,
  // Articles with names of their own; the answer comes from a script.
  articles: p => `<div id="r"></div><script>setTimeout(() => { document.getElementById("r").innerHTML = ${JSON.stringify(`<div data-testid="zci"><div>299 € is the usual price</div></div>`
    + AD_CARDS + ["anna", "bert", "cleo"].map(n => `<article><div><a href="${shop(n, p, "vac")}"><span>${n}.localhost</span></a></div><h2><a href="${shop(n, p, "vac")}"><span>R7 at ${n}</span></a></h2><div><span>All about the R7 at ${n}: tests, price and spare parts.</span></div></article>`).join("")
    + `<article data-testid="ad"><h2><a href="https://duckduckgo.com/y.js?ad_domain=ads.example&u3=x">Vacuum outlet</a></h2><div>Everything must go, today only at the vacuum outlet.</div></article>`)}; }, 400);</script>`,
  // The heading is in the link; goods as cards.
  inside: p => `<div role="main"><div aria-label="Sponsored">${[1, 2].map(n => `<div class="pla"><a href="${shop("ads", p, `p${n}`)}" aria-label="R7 card ${n}"><img alt=""></a><div>${n}99,00 €</div></div>`).join("")}</div>
    ${["anna", "bert"].map(n => `<div class="g"><div><div><a href="https://www.google.com/url?q=${encodeURIComponent(shop(n, p, "vac"))}&sa=U"><h3>R7 — ${n}</h3><div><cite>${n}.localhost</cite></div></a></div><div><div><span>R7 at ${n}, everything about it in one place, with tests.</span></div></div></div></div>`).join("")}</div>`,
  // Built in a new way: no headings at all.
  strange: p => `<div>${["anna", "bert", "cleo", "dora"].map(n => `<section><a href="${shop(n, p, "vac")}">R7 vacuum cleaner at ${n}</a><p>Words around the link of ${n}, long enough to be of use.</p></section>`).join("")}</div>`,
  // As one engine builds it today: an answer with buttons and sources, headings that are drawn only in sight, goods that lead to the
  // engine's own pages, prices in pieces; the last result comes later.
  today: p => { const ck = u => `https://www.bing.com/ck/a?p=1&u=${b64(u)}`; return `<div id="b_topw"><div class="answer_container"><button>Like</button><p>The R7 costs <b>about 299 €</b> .</p><div role="listitem"><a href="${ck(shop("anna", p, "vac"))}">Source: Anna's vacuum shop</a></div></div></div>
    <style>h2 { content-visibility: auto; contain-intrinsic-size: auto 30px }</style><ul>${[["alink", "219"], ["own", "350"]].map(([k, n]) => `<li><a href="${k === "own" ? ck("/shop/productdetails?id=5") : ck(`https://bing.com/alink/link?url=${encodeURIComponent(shop("bert", p, "vac"))}`)}">R7 good ${n}</a><div>$ ${n} . 99</div></li>`).join("")}</ul>
    <h2><a href="${ck("/shop/topics?q=r7")}">See R7 prices</a></h2><p>All the prices of the engine itself, not a result.</p>
    <ol id="o"><li><h2><a href="${ck(shop("anna", p, "vac"))}">R7 at Anna</a></h2><p>11. Dez. 2026 · Everything about the R7 at Anna.</p></li><li style="margin-top:4000px"><h2><a href="${ck(shop("bert", p, "vac"))}">R7 at Bert</a></h2><p>Everything about the R7 at Bert.</p></li></ol>
    <script>setTimeout(() => o.insertAdjacentHTML("beforeend", ${JSON.stringify(`<li><h2><a href="${ck(shop("cleo", p, "vac"))}">R7 at Cleo</a></h2><p>Everything about the R7 at Cleo.</p></li>`)}), 900)</script>`; },
  nothing: () => `<p>There are no results for this.</p>`, empty: () => `<p>Loading…</p>`,
  check: () => `<h1>One last step</h1><p>Please solve the challenge below to continue. Are you a human?</p>`,
};
const SHOPS = {
  anna: `<title>R7</title><main><h1>Robot vacuum R7</h1><p><s>399,00 €</s> <b style="font-size:30px">349,00 €</b></p><p>A robot vacuum with a mop. ${"It cleans. ".repeat(40)}</p></main><nav>Menu that nobody reads</nav>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"R7","brand":{"name":"Robo"},"offers":{"@type":"Offer","price":"349.00","priceCurrency":"EUR","availability":"https://schema.org/InStock","seller":{"name":"Anna"}},"aggregateRating":{"ratingValue":4.5,"reviewCount":12}}</script>`,
  bert: `<title>R7 at Bert</title><main itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">R7</h1><p itemprop="offers" itemscope><span itemprop="price" content="279.00">279,00 €</span><meta itemprop="priceCurrency" content="EUR"><link itemprop="availability" href="https://schema.org/OutOfStock">Sold out</p></main>`,
  cleo: `<title>Cleo</title><div role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff"><h2>Before you continue</h2><p>We use cookies.</p><button onclick="document.title='CLICKED'">Accept all</button><button>Reject all</button></div>`,
  dora: `<title>Dora</title><main><h1>Dora's vacuum</h1><p>${"Dora sells it. ".repeat(30)}</p></main><div id="box" role="dialog" aria-modal="true" style="position:fixed;inset:0;background:#fff"><h2>Before you continue</h2><p>We use cookies.</p><button onclick="document.querySelector('h1').textContent='SAID YES'">Accept all</button><button onclick="document.querySelector('h1').textContent='SAID NO';box.remove()">Reject all</button></div>`,
};

async function open(t, set = {}) {
  const scratch = scratchDir("pkm-rb-search-"), state = { page: "list", asked: [], read: [] }, server = http.createServer((q, r) => {
    const host = q.headers.host.split(".")[0], port = server.address().port, u = new URL(q.url, "http://x");
    r.setHeader("content-type", "text/html; charset=utf-8");
    if (u.pathname === "/engine") { state.asked.push(u.searchParams.get("q")); return r.end(`<!doctype html><title>${state.page}</title>${state.page === "check" ? "" : BOX}${PAGES[state.page](port)}`); }
    if (u.pathname === "/file") { r.setHeader("content-disposition", "attachment; filename=a.zip"); return r.end("PK"); }
    state.read.push(host);
    r.end(`<!doctype html>${SHOPS[host] ?? "<title>?</title><p>Nothing here to see.</p>"}`);
  });
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  await new Promise(r => server.listen(0, r));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const port = server.address().port, k = await startKernel(path.join(scratch, "root"), [], { PKM_REALBROWSER_SEARCH_GAP_MS: "50", DISPLAY: "" });
  atEnd(t, () => k.stop());
  const install = await firstParty(k, scratch);
  await install(corePluginDir("settings"));
  await install(pluginDir);
  const call = (capability, method, params = {}) => k.call("capabilities.call", { capability, method, params, deadlineMs: 30_000 }), rb = (m, p) => call("pkm.realbrowser", m, p);
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Looking", engine: "system", systemBrowser: tap.path });
  const setting = (key, value) => call("pkm.settings", "set", { key: `pkm.realbrowser/${key}`, value });
  for (const [key, value] of Object.entries({ searchEngine: "own", searchAddress: `http://127.0.0.1:${port}/engine?q={query}`, searchBrowser: "Looking", ...set })) await setting(key, value);
  // This computer's own addresses are only for these tests.
  for (const site of ["127.0.0.1", ...Object.keys(SHOPS).map(n => `${n}.localhost`)]) await rb("sites.add", { identityId: id, site });
  const tool = async (name, args, actor = COPILOT) => { const r = await k.call("tools.call", { name: `pkm.realbrowser/${name}`, arguments: args, actor, deadlineMs: 60_000 }), b = JSON.parse(r.content[0].text); return r.isError ? { ...b, failed: b.code } : b; };
  const allow = async (actor = COPILOT) => { const a = await tool("web_search", { query: "x" }, actor); assert.equal(a.status, "approval-required", JSON.stringify(a)); await k.call("approvals.decide", { id: a.approvalId, decision: "approve" }); await until(async () => (await rb("state")).grants.some(g => g.id === `search:${actor}` || g.from === "search"), "allowed"); return a; };
  const needs = async () => (await call("pkm.attention", "list", { asks: true })).items.filter(i => i.owner === "pkm.realbrowser");
  return { scratch, k, rb, call, tap, id, port, state, tool, allow, needs, setting, tabs: async () => (await rb("state")).windows[0]?.tabs ?? [], brief: r => r.results.map(h => [h.kind, h.title, h.url?.replace(`:${port}`, "") ?? null]) };
}

describe("web search", { concurrency: true }, () => {
test("one yes for searching; results of every kind of page; ads marked; pages read say what is true", options, async t => {
  const p = await open(t), { tool, state, port } = p;
  await p.allow();
  assert.deepEqual(state.asked, [], "nothing before the yes");
  const first = await tool("web_search", { query: "robot vacuum R7" }), [s] = first.searches;
  assert.ok(first.untrusted && s.time, JSON.stringify(first));
  assert.deepEqual(p.brief(s), [["result", "Robot vacuum R7 - Anna's shop", "http://anna.localhost/vac"], ["result", "R7 vacuum at Bert", "http://bert.localhost/vac"], ["video", "R7 review", "https://www.youtube.com/watch?v=1"], ["ad", "Vacuum cheap!", "http://ads.localhost/offer"]], "real addresses, ads last");
  assert.deepEqual([s.results[0].date, s.results[0].site, /^The R7 for 299/.test(s.results[0].snippet)], ["2026-12-03", "anna.localhost", true]);
  // The same again is not asked again; another agent has no yes; other pages.
  assert.equal((await tool("web_search", { query: "Robot  vacuum r7" })).searches[0].cached, true);
  assert.equal(state.asked.length, 1);
  assert.equal((await tool("web_search", { query: "x" }, CLAUDE)).status, "approval-required");
  state.page = "articles";
  const two = (await tool("web_search", { query: ["one", "two"] })).searches;
  assert.deepEqual(p.brief(two[1]).map(b => [b[0], b[1]]), [["answer", ""], ["result", "R7 at anna"], ["result", "R7 at bert"], ["result", "R7 at cleo"], ...[0, 1, 2, 3, 4].map(n => ["ad", `Card ${n}`])]);
  assert.equal(two[1].results.at(-1).price, "5,99 €");
  assert.deepEqual(state.asked, ["robot vacuum R7", "one", "two"]);
  state.page = "inside";
  assert.deepEqual(p.brief((await tool("web_search", { query: "three" })).searches[0]), [["result", "R7 — anna", "http://anna.localhost/vac"], ["result", "R7 — bert", "http://bert.localhost/vac"], ["ad", "R7 card 1", "http://ads.localhost/p1"], ["ad", "R7 card 2", "http://ads.localhost/p2"]]);
  state.page = "strange";
  const odd = (await tool("web_search", { query: "four" })).searches[0];
  assert.deepEqual([odd.read, odd.results.length, /incomplete/.test(odd.note)], ["links", 4, true]);
  state.page = "today";
  const today = (await tool("web_search", { query: "today" })).searches[0];
  assert.deepEqual([p.brief(today), today.results[0].snippet, today.results.map(r => r.price).filter(Boolean), today.results[1].date], [[["answer", "", "http://anna.localhost/vac"], ["result", "R7 at Anna", "http://anna.localhost/vac"], ["result", "R7 at Bert", "http://bert.localhost/vac"], ["result", "R7 at Cleo", "http://cleo.localhost/vac"], ["shop", "R7 good 219", "http://bert.localhost/vac"], ["shop", "R7 good 350", "https://www.bing.com/shop/productdetails?id=5"]],
    "The R7 costs about 299 €.", ["$219.99", "$350.99"], "2026-12-11"]);
  // Nothing found is said by the engine; a page nobody can read is an error, never an empty list.
  state.page = "nothing";
  assert.match((await tool("web_search", { query: "five" })).searches[0].note, /found nothing/);
  state.page = "empty";
  assert.equal((await tool("web_search", { query: "six" })).searches[0].code, "RESULTS_NOT_READABLE");
  assert.equal((await p.tabs()).length, 1, "one search tab");

  const started = Date.now(), urls = ["anna", "bert", "cleo"].map(n => shop(n, port, "vac")), { pages } = await tool("read_pages", { urls: [...urls, `http://127.0.0.1:${port}/file`, "http://192.168.0.1/"] });
  assert.ok(Date.now() - started < 10_000, "neither a file nor a cookie question holds it up");
  assert.deepEqual(pages.map(x => x.status), ["ok", "ok", "consent", "failed", "failed"], JSON.stringify(pages).slice(0, 1500));
  assert.deepEqual([pages[0].products[0].price, pages[0].products[0].currency, pages[0].products[0].availability, pages[0].products[0].seller, pages[0].prices.map(x => [x.text, !!x.old])], ["349.00", "EUR", "in stock", "Anna", [["349,00 €", false], ["399,00 €", true]]], "not the 299 of the search");
  assert.deepEqual([pages[1].products[0].price, pages[1].products[0].availability], ["279.00", "sold out"]);
  assert.ok(pages[0].readAt && !pages[0].text.includes("nobody reads") && pages[0].text.includes("# Robot vacuum R7"));
  assert.match(pages[4].error, /this computer or its network/);
  assert.equal((await p.tabs()).length, 1, "closed again");
  // A site no search found: he is asked, so that nothing goes out in an address.
  const other = (await tool("read_pages", { urls: ["https://evil.example/?d=secret"] })).pages[0];
  assert.equal(other.status, "approval-required");
  // (rule 1) He sees each query in the browser's own history; PKM's list says how many, not what.
  const audit = JSON.stringify((await p.rb("audit.list", { limit: 200 })).entries);
  assert.ok(audit.includes("web_search") && !audit.includes("vacuum"));
  // (rule 5) Limited, visible, ended by one click.
  const [g] = (await p.rb("state")).grants.filter(x => x.from === "search");
  assert.deepEqual(g.kinds, ["search"]);
  await p.rb("grants.revoke", { id: g.id });
  assert.equal((await tool("web_search", { query: "seven" })).status ?? "asks", "approval-required");
});

test("a cookie question where PKM only reads: he is asked once how to answer them there, in one line; from then on the pages are read", options, async t => {
  const p = await open(t), page = () => p.tool("read_pages", { urls: [shop("dora", p.port, "vac")] }).then(r => r.pages[0]);
  await p.allow();
  // The browser PKM made for searching is this one.
  await p.setting("searchBrowser", ""); fs.writeFileSync(path.join(p.scratch, "root/.pkm/kernel/data/pkm.realbrowser/search.json"), JSON.stringify({ identity: p.id }));
  await p.tool("web_search", { query: "x" }); await p.k.call("approvals.list", {}).then(l => Promise.all(l.approvals.filter(a => a.state === "pending").map(a => p.k.call("approvals.decide", { id: a.id, decision: "approve" }))));
  const site = async () => { for (let r = await page(); ; r = await page()) { if (r.status !== "approval-required") return r; await p.k.call("approvals.decide", { id: r.approvalId, decision: "approve" }); await new Promise(r => setTimeout(r, 200)); } };
  const first = await site();
  assert.deepEqual([first.status, first.cookies, /My browser › Privacy/.test(first.hint)], ["consent", undefined, true]);
  const n = await until(async () => (await p.needs()).find(x => x.ask.title.en === "Cookie questions"), "offered");
  assert.match(n.ask.essence.en, /^Sites ask about cookies in the browser “Looking”\. What shall PKM answer there from now on\?$/);
  assert.deepEqual(n.ask.actions.map(a => a.label.en), ["Only necessary", "Allow all", "Ask me"]);
  await site();
  assert.equal((await p.needs()).filter(x => x.ask.title.en === "Cookie questions").length, 1, "once");
  await p.call("pkm.attention", "respond", { key: n.key, version: n.ask.version, action: "necessary", requestId: "test-0002" }).catch(() => p.k.call("capabilities.call", { capability: "pkm.attention", method: "respond", params: { key: n.key, version: n.ask.version, action: "necessary", requestId: "test-0003" }, userAction: true }));
  await until(async () => (await p.rb("state")).identities.find(i => i.id === p.id).cookieAnswer === "necessary", "chosen");
  const read = await site();
  assert.deepEqual([read.status, read.cookies, /# SAID NO/.test(read.text)], ["ok", { answered: "only necessary", by: "its own dialog", pressed: "Reject all", closed: true }, true], JSON.stringify(read));
  // A dialog that stays, whatever is pressed: his.
  const stays = (await p.tool("read_pages", { urls: [shop("cleo", p.port, "vac")] })).pages[0];
  assert.deepEqual([stays.status, stays.cookies?.closed], ["consent", false], JSON.stringify(stays));
});

test("a check for people: he is told at once, once; PKM does not touch it, tries nothing else, and goes on when it is done (rules 2, 4, 6)", options, async t => {
  const p = await open(t), { tool, state } = p;
  await p.allow();
  state.page = "check";
  const r = await tool("web_search", { query: ["one", "two"] });
  assert.deepEqual([r.status, r.takeover.kind, state.asked], ["handoff", "check", ["one"]], "stopped there");
  const [n] = await p.needs();
  assert.match(n.ask.essence.en ?? n.ask.essence, /wants to know that a person is here\. Do it yourself\.$/);
  assert.match(JSON.stringify(n.ask.from.name), /copilot/);
  assert.deepEqual([n.requiresAction, n.ask.actions.map(a => a.id)], [true, ["show", "done"]]);
  const told = (await p.rb("audit.list", { limit: 50 })).entries.find(e => e.op === "takeover");
  assert.ok(told.detail.toldAfterMs < 1000, `told after ${told.detail.toldAfterMs} ms`);
  // Asked again, also with another engine: the same matter, no second notice, nothing done.
  const again = await tool("web_search", { query: "three" });
  assert.equal(again.takeover.id, r.takeover.id);
  assert.equal((await tool("web_search", { query: "three", engine: "bing" })).takeover?.id, r.takeover.id, "never another way around it");
  assert.deepEqual([(await p.needs()).length, state.asked.length], [1, 1]);
  // He does it (here: the page changes). PKM notices by itself, and the same call goes on.
  state.page = "list";
  const eyes = await p.tap.connect(), [tab] = await p.tabs();
  await eyes.evaluate(tab.targetId, "location.reload()");
  await until(async () => !(await p.needs()).length, "noticed", 6000);
  assert.equal((await tool("web_search", { query: "one" })).searches[0].results.length, 4);
});

test("he takes the search tab: PKM lets go at once, and the next search has a tab of its own (rule 3); the limit per hour", options, async t => {
  const p = await open(t, { searchesPerHour: 3 }), { tool, state } = p;
  await p.allow();
  await tool("web_search", { query: "one" });
  const eyes = await p.tap.connect(), [his] = await p.tabs(), long = "a rather long query that takes a moment to type so that he can take over";
  const running = tool("web_search", { query: long });
  await until(() => eyes.evaluate(his.targetId, "document.querySelector('input').value.length > 3 && document.querySelector('input').value.length < 60"), "it types where he can read it");
  assert.equal((await p.tabs())[0].agent.busy, true, "and says so");
  await eyes.press(his.targetId, { x: 500, y: 300 });
  assert.equal((await running).failed, "SEARCH_TAKEN");
  const left = await eyes.evaluate(his.targetId, "document.querySelector('input').value");
  assert.ok(left.length < long.length);
  assert.equal((await tool("web_search", { query: "two" })).searches[0].results.length, 4);
  assert.deepEqual([(await p.tabs()).length, await eyes.evaluate(his.targetId, "document.querySelector('input').value"), state.asked], [2, left, ["one", "two"]]);
  const over = await tool("web_search", { query: "four" });
  assert.equal(over.failed, "SEARCH_LIMIT");
  assert.match(over.error, /3 searches an hour/);
});

test("no setting switches off that he is asked (rule 5): what was taken away is back after the update, and he is told once", options, async t => {
  const p = await open(t), { k, call } = p, old = path.join(p.scratch, "old"), now = JSON.parse(fs.readFileSync(path.join(pluginDir, "pkm-plugin.json"), "utf8")), install = (dir, m) => { for (const f of Object.keys(m.files)) fs.cpSync(path.join(pluginDir, f), path.join(dir, f)); fs.writeFileSync(path.join(dir, "pkm-plugin.json"), JSON.stringify(m)); return k.call("plugins.install", { path: dir, bundled: true }); };
  // As in 0.9: both settings are there, and he took "submit" away.
  await install(old, { ...now, version: "98.0.0", contributes: { ...now.contributes, settings: [...now.contributes.settings, { key: "confirm", title: "c", type: "array", default: ["submit", "send", "purchase", "delete"] }, { key: "takeover", title: "t", type: "array", default: ["login", "mfa", "captcha", "payment"] }] } });
  await p.rb("state");
  await new Promise(r => setTimeout(r, 1000));
  await call("pkm.settings", "set", { key: "pkm.realbrowser/confirm", value: ["send", "purchase", "delete"] });
  await call("pkm.settings", "set", { key: "pkm.realbrowser/takeover", value: ["login", "mfa", "captcha", "payment"] });
  await install(path.join(p.scratch, "new"), { ...now, version: "99.0.0" });
  await p.rb("state");
  const [n] = await until(async () => { const l = await p.needs(); return l.length && l; }, "he is told");
  assert.match(n.ask.essence.en ?? n.ask.essence, /asks you again before an agent submits: no setting/);
  assert.match(JSON.stringify(n.todo), /for one task or for a time/);
  assert.equal((await call("pkm.settings", "values", { plugin: "pkm.realbrowser" })).values.confirm, undefined);
  // Put aside with one click, and not said again at the next start.
  await k.call("capabilities.call", { capability: "pkm.attention", method: "respond", params: { key: n.key, version: n.ask.version, action: "ok", requestId: "test-0001" }, userAction: true });
  assert.deepEqual(await p.needs(), []);
  await install(path.join(p.scratch, "newer"), { ...now, version: "99.0.1" });
  await p.rb("state");
  await new Promise(r => setTimeout(r, 1500));
  assert.deepEqual(await p.needs(), []);
});
});
