// L2: the real browser engine (Chrome for Testing, cached; see support/engine.mjs) launched headless through the
// kernel: proxy routing (HTTP proxy with credentials through the plugin's bridge; DNS at the proxy), time zone,
// locale, languages and geolocation emulation, cookie isolation between identities and cookie import/export,
// "burn after use", and an agent driving a window over MCP only while the user grants it: snapshot refs, typing,
// clicks, shortcuts, right click, upload, confirmation of a submit, takeover on a login page, revoke.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, corePluginDir, firstParty, pluginDir, scratchDir, startKernel, startMcp } from "./support/kernel.mjs";
import { startProxy } from "./support/proxy.mjs";
import { startSite } from "./support/site.mjs";
import { spyBrowser } from "./support/spy.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const json = r => { assert.ok(!r.isError, r.content?.[0]?.text); return JSON.parse(r.content[0].text); };

// Each has a kernel, a site and browsers of its own: they run side by side.
describe("the real browser", { concurrency: true }, () => {
test("identities with proxy and country emulation, cookie isolation, and an agent driving a granted window over MCP", { skip: !engine.executable && engine.reason, timeout: 240_000 }, async t => {
  const scratch = scratchDir("pkm-rb-e2e-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const site = await startSite();
  atEnd(t, () => site.close());
  const proxy = await startProxy({ hosts: { "site.test:80": { host: "127.0.0.1", port: site.port }, "ip.test:80": { host: "127.0.0.1", port: site.port }, "away.test:80": { host: "127.0.0.1", port: site.port } }, user: "ada", password: "s3cret" });
  atEnd(t, () => proxy.close());
  const root = path.join(scratch, "root");
  const k = await startKernel(root);
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 90_000 });
  const system = { engine: "system", systemBrowser: engine.executable };

  // Tokyo: through an authenticated HTTP proxy (password in pkm.secrets), Japanese emulation.
  const tokyo = await rb("identities.create", { name: "Tokyo", country: "JP", ...system });
  assert.equal(tokyo.emulation.timezone, "Asia/Tokyo");
  await rb("proxy.set", { id: tokyo.id, url: `http://ada:s3cret@127.0.0.1:${proxy.httpPort}` });
  const stored = fs.readFileSync(path.join(root, ".pkm/kernel/data/pkm.realbrowser/identities", tokyo.id, "identity.json"), "utf8");
  assert.ok(!stored.includes("s3cret"), "the proxy password is not in identity.json");
  const check = await rb("proxy.check", { id: tokyo.id, echoUrl: "http://ip.test/ip" });
  assert.deepEqual([check.ok, check.ip, check.country], [true, "198.51.100.9", "JP"], check.error);
  assert.deepEqual(check.identity.checks.map(c => c.status), ["ok", "ok", "ok", "ok", "ok"], JSON.stringify(check.identity.checks));

  const tw = await rb("launch", { identity: tokyo.id, headless: true });
  const windowId = tw.windowId;
  assert.equal(tw.tabs.length, 1);

  // Agents: nothing until the user grants; then the tools work on this window.
  const mcp = await startMcp(root);
  atEnd(t, () => mcp.stop());
  const tool = (name, args) => mcp.call("tools/call", { name: `pkm_realbrowser__${name}`, arguments: { window: windowId, ...args } });
  const denied = await tool("navigate", { url: "http://site.test/env.html" });
  const refusal = JSON.parse(denied.content[0].text);
  assert.equal(refusal.code, "ACCESS_REQUIRED");
  assert.equal(json(await tool("windows", {})).windows[0].tabs, 1, "without a grant, no tab URLs");
  // 0.7.0: PKM asks the user with one global approval (Activity › Approvals, the notice, the Browser view's banner).
  const access = await k.call("approvals.get", { id: refusal.needs.approvalId });
  assert.match(access.title, /wants to use your browser “Tokyo” for 30 min, with your sign-ins$/);
  assert.match(access.detail.action.en, /every site this browser is signed in to, as you/, "what a yes means");
  assert.match(access.detail.action["zh-hans"], /以你的名义使用这个浏览器已登录的所有网站/);
  assert.deepEqual([access.action, access.arguments?.identityId ?? tokyo.id, access.state], ["realbrowser.access", tokyo.id, "pending"]);
  assert.ok(["Tokyo", tokyo.id].includes(access.resource), "by its name where PKM shows it in a permission");
  assert.match(refusal.error, /PKM asked them \(approval [0-9a-f]+/);
  assert.equal(JSON.parse((await tool("navigate", { url: "http://site.test/env.html" })).content[0].text).needs.approvalId, access.id, "asked once while pending");
  assert.deepEqual((await rb("state")).accessRequests.map(a => a.approvalId), [access.id], "the view shows it");
  await k.call("approvals.decide", { id: access.id, decision: "approve" });
  let allowed = null;
  for (let i = 0; i < 100 && !allowed; i++) { allowed = (await rb("grants.list")).grants.find(g => g.identityId === tokyo.id && g.windowId === windowId); if (!allowed) await new Promise(r => setTimeout(r, 50)); }
  assert.deepEqual(allowed?.kinds, ["control"], "allowed: the grant is made for its time");
  assert.deepEqual((await rb("state")).accessRequests, []);
  const grant = await rb("grants.grant", { identityId: tokyo.id, windowId, kinds: ["control"], minutes: 10 });
  assert.deepEqual(grant.kinds, ["control"]);

  // New sites need the user: the window shows nothing yet, so opening site.test asks first (bound to the site).
  const ask = json(await tool("navigate", { url: "http://site.test/env.html" }));
  assert.deepEqual([ask.status, ask.code, ask.blocked.site], ["approval-required", "APPROVAL_REQUIRED", "site.test"], JSON.stringify(ask));
  assert.equal((await k.call("approvals.get", { id: ask.approvalId })).action, "realbrowser.navigate");
  await k.call("approvals.decide", { id: ask.approvalId, decision: "approve" });
  // Emulation and routing: site.test exists only at the proxy, so reaching it proves routing and remote DNS.
  const approved = json(await tool("navigate", { url: "http://site.test/env.html", approval: ask.approvalId }));
  assert.equal(approved.status, "completed", JSON.stringify(approved));
  assert.deepEqual((await rb("sites.list", { identityId: tokyo.id })).sites, ["site.test"]);
  await rb("sites.add", { identityId: tokyo.id, site: "127.0.0.1" });
  const env = JSON.parse(json(await tool("read", { what: "text", selector: "#env" })).text);
  assert.deepEqual([env.tz, env.locale, env.languages[0]], ["Asia/Tokyo", "ja-JP", "ja-JP"]);
  assert.ok(proxy.seen.includes("site.test:80"), proxy.seen.join(" "));
  await tool("navigate", { url: "http://site.test/headers" });
  const headers = JSON.parse(json(await tool("read", { what: "text" })).text);
  assert.match(headers["accept-language"], /^ja-JP,ja;q=0\.9,en;q=0\.8$/);
  // A new tab is emulated before it runs anything.
  const tab = json(await tool("tab", { action: "new", url: "http://site.test/env.html" })).targetId;
  await tool("wait", { tab, selector: "#env", timeoutMs: 10_000 });
  assert.equal(JSON.parse(json(await tool("read", { tab, what: "text", selector: "#env" })).text).tz, "Asia/Tokyo");
  await tool("tab", { action: "close", targetId: tab });
  await tool("navigate", { url: site.url("/env.html") });
  const live = await rb("consistency", { id: tokyo.id });
  assert.equal(live.live.timezone, "Asia/Tokyo");
  assert.equal(live.live.offsetMinutes, 540);
  assert.ok(Math.abs(live.live.geolocation.latitude - 35.6762) < 0.001, JSON.stringify(live.live));

  // The agent flow: snapshot with refs and a screenshot; type and click by ref; shortcuts; right click; upload.
  await tool("navigate", { url: "http://site.test/" });
  const snap = await tool("snapshot", { screenshot: true });
  const page = json(snap);
  assert.equal(snap.content[1].type, "image");
  assert.equal(Buffer.from(snap.content[1].data, "base64").subarray(1, 4).toString(), "PNG");
  assert.equal(page.screenshot.mime, "image/png", "and as a blob for PKM agents");
  const ref = name => page.nodes.find(n => n.name === name || n.field === name).ref;
  const typed = json(await tool("act", { actions: [{ type: "type", ref: ref("name"), text: "MCP" }, { type: "click", ref: ref("Greet") },
    { type: "keypress", keys: ["CTRL", "k"] }, { type: "right_click", selector: "#out" }] }));
  assert.equal(typed.status, "completed", JSON.stringify(typed));
  const text = json(await tool("read", { what: "text" })).text;
  assert.match(text, /hello MCP/);
  assert.match(text, /ctrl\+k/);
  assert.match(text, /context 2/);
  // A link to another site is stopped in the browser and asks; the page stays where it was.
  const away = json(await tool("act", { actions: [{ type: "click", selector: "#away" }] }));
  assert.deepEqual([away.status, away.blocked.site, away.blocked.url], ["approval-required", "away.test", "http://away.test/"], JSON.stringify(away));
  assert.equal(json(await tool("read", { what: "text" })).url, "http://site.test/");
  assert.ok(!proxy.seen.includes("away.test:80"), "nothing was sent to the new site");
  await k.call("approvals.decide", { id: away.approvalId, decision: "deny" });
  // The user's no holds (PKM 5.1.54): the same site is refused without a new question, and the page stays.
  const refusedSite = await tool("navigate", { url: "http://away.test/", approval: away.approvalId });
  assert.ok(refusedSite.isError);
  assert.match(refusedSite.content[0].text, /policy-denied: the user denied this/);
  assert.equal((await k.call("approvals.list", { state: "pending" })).approvals.length, 0, "nobody is asked again");
  assert.ok(!proxy.seen.includes("away.test:80"));
  await tool("navigate", { url: "http://site.test/upload.html" });
  json(await tool("upload", { selector: "#f", files: [{ name: "note.txt", base64: Buffer.from("from the agent").toString("base64") }] }));
  assert.ok(await json(await tool("wait", { text: "note.txt:from the agent", timeoutMs: 5000 })).found);
  // The user's own files by path: the folder needs a yes for this site, once; the browser reads the file, not PKM.
  const mine = path.join(scratch, "my files");
  fs.mkdirSync(path.join(mine, "in"), { recursive: true });
  for (const [name, body] of [["a.tsv", "first of the user"], ["b.tsv", "second of the user"], ["empty.tsv", ""], ["in/c.tsv", "deeper"]]) fs.writeFileSync(path.join(mine, name), body);
  const byPath = async (name, more = {}) => json(await tool("upload", { selector: "#f", files: [{ path: path.join(mine, name) }], ...more }));
  const folderAsk = await byPath("a.tsv");
  assert.deepEqual([folderAsk.status, folderAsk.code], ["approval-required", "APPROVAL_REQUIRED"], JSON.stringify(folderAsk));
  assert.equal(json(await tool("read", { what: "text" })).text.includes("a.tsv"), false, "nothing is given to the page before the yes");
  const shown = (await k.call("approvals.list", { state: "pending" })).approvals.find(x => x.id === folderAsk.approvalId);
  assert.ok(shown.title.includes(mine) && shown.title.includes("site.test") && shown.title.includes("60 min"), shown.title);
  await k.call("approvals.decide", { id: folderAsk.approvalId, decision: "approve" });
  assert.deepEqual((await byPath("a.tsv", { approval: folderAsk.approvalId })).files, [{ name: "a.tsv", size: 17 }]);
  assert.ok(await json(await tool("wait", { text: "a.tsv:first of the user", timeoutMs: 5000 })).found);
  assert.deepEqual((await byPath("b.tsv")).uploaded, ["b.tsv"], "the next file of the folder needs no question");
  assert.equal((await byPath("in/c.tsv")).status, "approval-required", "a folder in it does");
  await assert.rejects(async () => byPath("empty.tsv"), /could not read|JSON|not valid/);
  assert.match(JSON.stringify(await tool("upload", { selector: "#f", files: [{ path: "/etc/passwd" }] }).catch(e => String(e.message))), /never uploads from this folder/);

  // Confirmation: sending a form needs the user's approval, bound to what is sent.
  await tool("navigate", { url: "http://site.test/submit.html" });
  const send = json(await tool("act", { actions: [{ type: "type", selector: "textarea", text: "hi" }, { type: "click", selector: "#send" }] }));
  assert.equal(send.status, "approval-required", JSON.stringify(send));
  assert.deepEqual(send.results.map(r => r.status), ["skipped", "skipped"], "nothing ran before the approval");
  await k.call("approvals.decide", { id: send.approvalId, decision: "approve" });
  const sent = json(await tool("act", { actions: [{ type: "type", selector: "textarea", text: "hi" }, { type: "click", selector: "#send" }], approval: send.approvalId }));
  assert.equal(sent.status, "completed", JSON.stringify(sent));
  assert.match(sent.url, /\/sent$/);
  assert.deepEqual(site.posts.splice(0), [{ msg: "hi" }]);

  // Takeover: a login page hands the tab to the user; the agent waits until the user resumes.
  const login = json(await tool("navigate", { url: "http://site.test/login.html" }));
  assert.equal(login.status, "handoff");
  assert.equal(login.handoff.kind, "login");
  assert.equal(json(await tool("act", { actions: [{ type: "click", x: 5, y: 5 }] })).status, "handoff");
  const target = (await rb("state")).windows[0].tabs.find(x => x.handoff).targetId;
  assert.equal((await rb("handoff.resume", { window: windowId, tab: target })).resumed, true);

  // Credentials: the Credentials plugin types the saved password in; the agent never sees it, the user consents first.
  await (await firstParty(k, scratch))(corePluginDir("credentials"));
  const cred = await k.call("capabilities.call", { capability: "pkm.credentials", method: "create",
    params: { name: "site", kind: "password", secret: { username: "ada", password: "cr3d-pw" }, scope: { domains: ["site.test"] } } });
  const fill = { type: "credential_fill", selector: "#password", credentialRef: cred.credential.id };
  const consent = json(await tool("act", { actions: [fill] }));
  assert.equal(consent.status, "approval-required", JSON.stringify(consent));
  await k.call("approvals.decide", { id: consent.approvalId, decision: "approve" });
  const filled = json(await tool("act", { actions: [{ type: "type", selector: "input[name=user]", text: "ada" }, fill, { type: "keypress", keys: ["Enter"] }] }));
  assert.ok(["completed", "handoff"].includes(filled.status), JSON.stringify(filled));
  assert.deepEqual(site.posts.splice(0), [{ user: "ada", password: "cr3d-pw" }]);
  const seenByAgent = JSON.stringify([consent, filled, (await rb("audit.list", { limit: 50 })).entries]);
  assert.ok(!seenByAgent.includes("cr3d-pw"), "the password is in no result and no audit entry");
  for (const tab of (await rb("state")).windows[0].tabs.filter(x => x.handoff)) await rb("handoff.resume", { window: windowId, tab: tab.targetId });

  // Cookies: values only with the cookies grant.
  await tool("navigate", { url: `${site.url("/cookie?set=who=tokyo")}` });
  // Newer PKM asks before each reading of cookies.
  const cookies = async (use, args) => { const r = await use("cookies_get", args), id = /Approval ([0-9a-f]{32}) is pending/.exec(r.content[0].text)?.[1]; if (!id) return r; await k.call("approvals.decide", { id, decision: "approve" }); return use("cookies_get", { ...args, approval: id }); };
  const redacted = json(await cookies(tool, { url: site.url("/") })).cookies;
  assert.deepEqual(redacted.map(c => [c.name, c.value]), [["who", "<5 characters>"]]);
  assert.equal(JSON.parse((await cookies(tool, { url: site.url("/"), includeValues: true })).content[0].text).code, "ACCESS_REQUIRED");

  // Revoke: one click ends it.
  await rb("grants.revoke", { windowId });
  assert.equal(JSON.parse((await tool("read", {})).content[0].text).code, "ACCESS_REQUIRED");
  const audit = (await rb("audit.list", { limit: 500 })).entries;
  assert.ok(audit.some(e => e.op === "act" && e.outcome === "approval-required") && audit.some(e => e.op === "grant") && audit.some(e => e.op === "revoke"));
  assert.ok(!JSON.stringify(audit).includes("from the agent") && !JSON.stringify(audit).includes("s3cret"), "typed text, uploads and secrets stay out of the audit");

  // Isolation: another identity (no proxy) sees none of Tokyo's cookies on the same site; export/import moves them.
  const plain = await rb("identities.create", { name: "Plain", ...system });
  const pw = await rb("launch", { identity: plain.id, headless: true });
  await rb("grants.grant", { identityId: plain.id, kinds: ["control", "cookies"], minutes: 5, sites: "any" });
  const ptool = (name, args) => mcp.call("tools/call", { name: `pkm_realbrowser__${name}`, arguments: { window: pw.windowId, ...args } });
  await ptool("navigate", { url: site.url("/cookie") });
  assert.equal(json(await ptool("read", { what: "text" })).text.trim(), "cookies:");
  const exported = await rb("cookies.export", { id: tokyo.id, format: "netscape" });
  assert.match(exported.text, /\twho\ttokyo$/m);
  assert.equal((await rb("cookies.import", { id: plain.id, text: exported.text })).imported, exported.count);
  await ptool("navigate", { url: site.url("/cookie") });
  assert.match(json(await ptool("read", { what: "text" })).text, /who=tokyo/);
  assert.equal(json(await cookies(ptool, { url: site.url("/"), includeValues: true })).cookies[0].value, "tokyo");
  await rb("cookies.clear", { id: plain.id });
  await ptool("navigate", { url: site.url("/cookie") });
  assert.equal(json(await ptool("read", { what: "text" })).text.trim(), "cookies:");

  // Burn after use: a private identity disappears with its window.
  const burner = await rb("identities.create", { name: "Private", burn: true, ...system });
  const bw = await rb("launch", { identity: burner.id, headless: true });
  await rb("close", { window: bw.windowId });
  for (let i = 0; i < 100 && (await rb("state")).identities.some(x => x.id === burner.id); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(!(await rb("state")).identities.some(x => x.id === burner.id));
  assert.ok(!fs.existsSync(path.join(root, ".pkm/kernel/data/pkm.realbrowser/identities", burner.id)));

  await rb("close", { window: windowId });
  await rb("close", { window: pw.windowId });
  assert.deepEqual((await rb("state")).windows, []);
});

// Up to 0.7.2 a page's own workers, its service worker and its cross-site frames were paused by the DevTools connection
// and never let go: an app that waits for them (Teams) showed its loading picture for ever.
test("an app that waits for its workers and a cross-site frame starts, and an unwatched window costs only the pipe", { skip: !engine.executable && engine.reason, timeout: 120_000 }, async t => {
  const scratch = scratchDir("pkm-rb-app-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const site = await startSite();
  atEnd(t, () => site.close());
  const k = await startKernel(path.join(scratch, "root"));
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const spy = spyBrowser(scratch, engine.executable);
  for (const [name, country, sees] of [["Plain", undefined, null], ["Berlin", "DE", { lang: "de-DE,de,en", tz: "Europe/Berlin" }]]) {
    const { id } = await rb("identities.create", { name, ...(country ? { country } : {}), engine: "system", systemBrowser: spy.path });
    spy.mark();
    const w = await rb("launch", { identity: id, headless: true, url: site.url("/app.html") });
    const tab = async () => (await rb("state")).windows.find(x => x.windowId === w.windowId).tabs[0];
    for (let i = 0; i < 100 && (await tab()).title !== "started"; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal((await tab()).title, "started", `${name}: every part of the app answered (and the tab has the page's title)`);
    const sent = spy.seen();
    for (const never of ["Runtime.enable", "Network.enable", "Page.startScreencast", "Page.captureScreenshot"]) assert.ok(!sent.includes(never), `${name}: no ${never}`);
    if (!sees) assert.ok(!sent.includes("Runtime.runIfWaitingForDebugger"), "without an emulation nothing is paused");
    // Opened by the user: its history is kept without following the page.
    spy.mark();
    assert.deepEqual((await rb("history.list", { id })).visits.map(v => [v.url, v.title]), [[site.url("/app.html"), "started"]]);

    // The network is recorded from the first look until the view stops looking.
    assert.deepEqual((await rb("network.list", { id })).requests, [], "nothing was recorded in the background");
    await rb("view.navigate", { window: w.windowId, url: site.url("/env.html") });
    await rb("network.stop", { id });
    await rb("view.navigate", { window: w.windowId, url: site.url("/upload.html") });
    const paths = (await rb("network.list", { id })).requests.map(r => new URL(r.url).pathname);
    assert.ok(paths.includes("/env.html") && !paths.includes("/upload.html"), `recorded only while looked at: ${paths}`);
    assert.ok(spy.seen().includes("Network.disable"));

    // The emulation reaches every worker and frame, also after the Network domain was on and off.
    if (sees) {
      await rb("view.navigate", { window: w.windowId, url: site.url("/app.html") });
      for (let i = 0; i < 100 && (await tab()).title !== "started"; i++) await new Promise(r => setTimeout(r, 100));
      await rb("grants.grant", { identityId: id, kinds: ["control"], minutes: 5, sites: "any" });
      let seen = {};
      for (let i = 0; i < 50 && !seen.iframe; i++) { await new Promise(r => setTimeout(r, 100)); seen = JSON.parse(json(await k.call("tools.call", { name: "pkm.realbrowser/read", arguments: { window: w.windowId, what: "text", selector: "#parts" } })).text || "{}").seen ?? {}; }
      assert.deepEqual(seen, { dedicated: sees, nested: sees, shared: sees, service: sees, iframe: sees });
    }
    await rb("close", { window: w.windowId });
    // Turned off, the next window is this computer's own again: nothing is left in the profile or paused.
    if (sees) {
      fs.rmSync(path.join(scratch, "root/.pkm/kernel/data/pkm.realbrowser/identities", id, "profile/pkm-languages")); // as 0.7 left it
      await rb("identities.update", { id, emulation: {} });
      spy.mark();
      const plain = await rb("launch", { identity: id, headless: true, url: site.url("/env.html") });
      const env = JSON.parse(json(await k.call("tools.call", { name: "pkm.realbrowser/read", arguments: { window: plain.windowId, what: "text", selector: "#env" } })).text);
      assert.ok(!env.languages.some(l => /^de/.test(l)) && !/^de/.test(env.locale) && env.tz !== "Europe/Berlin", JSON.stringify(env));
      assert.ok(!spy.seen().some(m => /setUserAgentOverride|setTimezoneOverride|runIfWaitingForDebugger/.test(m)));
      await rb("close", { window: plain.windowId });
    }
  }
});

// PKM does this itself with a hidden browser that grew over its limit (memory.ts); here it is asked to.
test("a hidden browser restarted for its memory is the same one afterwards: window id, grants, pages, sign-ins", { skip: !engine.executable && engine.reason, timeout: 60_000 }, async t => {
  const scratch = scratchDir("pkm-rb-mem-");
  atEnd(t, () => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const site = await startSite();
  atEnd(t, () => site.close());
  const k = await startKernel(path.join(scratch, "root"));
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const { id } = await rb("identities.create", { name: "Hidden", engine: "system", systemBrowser: engine.executable });
  const w = await rb("launch", { identity: id, headless: true, url: site.url("/env.html") });
  await rb("view.tab", { window: w.windowId, action: "new", url: site.url("/upload.html") });
  await rb("cookies.set", { id, cookie: { name: "until-closed", value: "signed-in", domain: "127.0.0.1", path: "/" } });
  await rb("grants.grant", { identityId: id, windowId: w.windowId, kinds: ["control"], minutes: 5 });
  assert.ok((await rb("window.memory", { window: w.windowId })).bytes > 50e6, "the memory of its whole process tree");
  await rb("tab.hide", { window: w.windowId, tab: (await rb("state")).windows[0].tabs[1].targetId });
  const again = await rb("window.restart", { window: w.windowId });
  assert.equal(again.windowId, w.windowId);
  const urls = async () => (await rb("state")).windows[0].tabs.map(x => URL.canParse(x.url) ? new URL(x.url).pathname : x.url); // just restarted: no address yet
  for (let i = 0; i < 50 && (await urls()).join() !== "/env.html,/upload.html"; i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(await urls(), ["/env.html", "/upload.html"]);
  assert.deepEqual((await rb("state")).windows[0].tabs.map(x => x.hidden), [false, true], "what the user hid stays hidden");
  assert.equal((await rb("cookies.value", { id, name: "until-closed", domain: "127.0.0.1", path: "/" })).value, "signed-in", "a sign-in that lasts until the browser closes");
  const s = await rb("state");
  assert.deepEqual([s.grants.length, s.identities[0].note.what], [1, "restarted"]);
  await rb("close", { window: w.windowId });
  assert.equal((await rb("state")).grants.length, 0, "closed by the user: its grants end");
});

// Programs encrypt their cookies with keys of their own: Chrome opening a profile of Edge deletes Edge's sign-ins for good.
test("every program has its own profile: switching leaves sign-ins where they are, also for browsers from before", { skip: !engine.executable && engine.reason, timeout: 120_000 }, async t => {
  const scratch = scratchDir("pkm-rb-prog-"), bin = path.join(scratch, "bin"), env = { PATH: `${bin}:${process.env.PATH}` };
  atEnd(t, () => { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const site = await startSite();
  atEnd(t, () => site.close());
  fs.mkdirSync(bin);
  for (const name of ["microsoft-edge", "google-chrome"]) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexec "${engine.executable}" "$@"\n`, { mode: 0o755 });
  const root = path.join(scratch, "root"), home = path.join(root, ".pkm/kernel/data/pkm.realbrowser/identities");
  let k = await startKernel(root, [], env);
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 60_000 });
  const me = async id => (await rb("state")).identities.find(i => i.id === id);
  const cookie = async id => (await rb("cookies.list", { id })).cookies.find(c => c.name === "session")?.valueLength ?? null;
  const signIn = (id, value) => rb("cookies.set", { id, cookie: { name: "session", value, domain: "127.0.0.1", path: "/", expires: Math.floor(Date.now() / 1000) + 3600 } });
  const print = dir => fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, String(f))).filter(f => fs.statSync(f).isFile()).map(f => `${f} ${fs.statSync(f).mtimeMs} ${fs.statSync(f).size}`).sort().join("\n");

  assert.deepEqual((await rb("state")).programs.map(p => [p.id, p.name]), [["chrome", "Google Chrome"], ["edge", "Microsoft Edge"], ["bundled", "Chrome for Testing"]], "installed ones by name, the download last");
  const { id } = await rb("identities.create", { name: "Teams", program: "edge" });
  const w = await rb("launch", { identity: id, headless: true, url: site.url("/env.html") });
  await signIn(id, "edge-sign-in");
  await assert.rejects(rb("identities.program", { id, program: "chrome" }), /close the browser first/);
  // Open: closed and opened again, in the other program, with its page.
  const moved = await rb("identities.program", { id, program: "chrome", reopen: true });
  assert.equal(moved.program.name, "Google Chrome");
  const now = (await rb("state")).windows;
  assert.ok(now.length === 1 && now[0].windowId !== w.windowId && now[0].headless);
  for (let n = 0; n < 50 && !/env\.html/.test((await rb("state")).windows[0].tabs[0].url); n++) await new Promise(r => setTimeout(r, 100));
  assert.match((await rb("state")).windows[0].tabs[0].url, /env\.html$/);
  assert.equal(await cookie(id), null, "the sign-in did not come along");
  await signIn(id, "chrome");
  const edges = print(path.join(home, id, "profile"));
  await rb("close", { window: now[0].windowId });
  assert.equal(await cookie(id), "chrome".length);
  assert.equal(print(path.join(home, id, "profile")), edges, "nothing of Edge's profile was touched meanwhile");
  assert.deepEqual((await me(id)).profiles, ["chrome", "edge"]);
  await rb("identities.program", { id, program: "edge" });
  assert.equal(await cookie(id), "edge-sign-in".length, "switching back finds the old ones");

  // A browser as 0.8.0 left it: one folder, no owner noted, switched to Chrome in its list but signed in with Edge.
  await k.stop();
  const file = path.join(home, id, "identity.json"), { program: _p, profileOf: _o, ...old } = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.rmSync(path.join(home, id, "profile-chrome"), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...old, engine: "system", systemBrowser: path.join(bin, "google-chrome") }));
  fs.writeFileSync(path.join(home, id, "profile", "Last Version"), "159.0.4402.72");
  const untouched = print(path.join(home, id, "profile"));
  k = await startKernel(root, [], env);
  assert.equal(await cookie(id), null, "Chrome opened a profile of its own");
  assert.equal(print(path.join(home, id, "profile")), untouched, "the update and Chrome left Edge's profile as it was");
  await rb("identities.program", { id, program: "edge" });
  assert.equal(await cookie(id), "edge-sign-in".length);
});
});
