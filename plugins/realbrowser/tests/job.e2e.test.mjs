// `pkm.realbrowser.job`: a job of Desktop Control in a tab of its own, with a real page. What the user does in the tab is done
// past PKM (support/tap.mjs).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };
const PAGE = `<!doctype html><meta charset="utf-8"><title>Tasks</title><table><tr><td>1</td><td>First</td><td><button id="menu" aria-haspopup="menu" aria-controls="m">Actions</button></td></tr></table>
  <div id="m" role="menu"><button role="menuitem">Open</button></div>
  <form onsubmit="event.preventDefault(); fetch('/sent', { method: 'POST', body: JSON.stringify({ name: n.value, day: d.value, kind: k.value, box: b.checked, file: f.files[0]?.name }) })">
    <label>Name <input id="n"></label> <label>Day <input id="d" type="date"></label> <label>Kind <select id="k"><option value="1">Normal</option><option value="2">Training</option></select></label>
    <label><input id="b" type="checkbox"> Exhaust</label> <label for="f">Choose file</label><input id="f" type="file" hidden> <button>Submit</button></form>
  <table><tr><th hidden>Set name:</th><th>Task name:</th><td><input value="x"></td></tr></table>
  <a href="http://localhost:PORT/">Elsewhere</a> <button id="under">Covered</button><div style="position:fixed;right:0;bottom:0;width:200px;height:60px;background:#eee">cover</div>
  <style>#under{position:fixed;right:20px;bottom:20px}</style>`;

async function open(t) {
  const scratch = scratchDir("pkm-rb-job-"), sent = [];
  const server = http.createServer((q, r) => {
    if (q.url === "/sent") { let b = ""; q.on("data", d => { b += d; }).on("end", () => { sent.push(JSON.parse(b)); r.end(); }); return; }
    r.setHeader("content-type", "text/html; charset=utf-8");
    r.end(q.url === "/login" ? "<title>Sign in</title><form><input name=user><input type=password></form>" : PAGE.replace("PORT", server.address().port));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const k = await startKernel(path.join(scratch, "root"));
  t.after(async () => { await k.stop(); server.closeAllConnections(); server.close(); await until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"); });
  await (await firstParty(k, scratch))(pluginDir);
  await fixture(k, scratch, "desktop");
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const desktop = (method, params) => k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, engine.executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path });
  const site = `127.0.0.1:${server.address().port}`, url = p => `http://${site}${p}`, w = await rb("launch", { identity: id, headless: true, url: url("/own") }), eyes = await tap.connect();
  const folder = path.join(scratch, "out");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.tsv"), "a\tb\n");
  const J = { job: "job-1" }, job = async (method, params = {}) => desktop("job", { method, params: { ...J, ...params } });
  const begin = (more = {}) => k.call("tools.call", { name: "pkm.desktop/begin", actor: "mcp:external/copilot:1a2b", arguments: { ...J, title: "Upload", windows: [w.windowId], sites: [site], folders: [folder], ...more } });
  const tabs = async () => (await rb("state")).windows[0].tabs, heard = async name => (await desktop("heard", {})).heard.filter(h => h[0] === `realbrowser.${name}.changed`).map(h => h[1]);
  const find = async (tab, name) => { const s = await job("see", { tab }); assert.equal(s.status, "ok", JSON.stringify(s)); return s.elements.find(e => e.name === name); };
  return { k, rb, w, eyes, site, url, folder, sent, job, begin, tabs, heard, find, start: async () => { await begin(); await job("allow", { by: "user:screen", at: Date.now() }); return (await job("open", { window: w.windowId, url: url("/") })).tab; } };
}

test("a job works in a tab of its own behind the user's; it finds, fills and chooses, and sends once, only what the user saw", options, async t => {
  const p = await open(t), { job } = p;
  await assert.rejects(p.k.call("capabilities.call", { capability: "pkm.realbrowser.job", method: "windows", params: {} }), /^Error: NOT_DESKTOP|NOT_DESKTOP/);
  assert.deepEqual((await job("windows")).windows.map(w => [w.browser, w.tabs.length]), [["Work", 1]]);
  assert.match(JSON.stringify(await p.begin()), /mcp:external\/copilot:1a2b/, "who asks, from PKM");
  assert.deepEqual(await job("open", { window: p.w.windowId, url: p.url("/") }), { status: "ended", why: "the user has not allowed it" });
  await assert.rejects(p.begin({ folders: ["/etc"] }).then(r => { if (r.isError) throw new Error(r.content[0].text); }), /BAD_FOLDER/);
  await p.begin();
  await job("allow", { by: "user:screen", at: Date.now() });
  assert.deepEqual(await job("open", { window: p.w.windowId, url: "http://localhost:1/" }), { status: "site", site: "localhost:1" });
  const [own] = await p.tabs(), { tab } = await job("open", { window: p.w.windowId, url: p.url("/") });
  assert.deepEqual((await p.tabs()).map(x => [x.targetId === own.targetId, x.active]), [[true, true], [false, false]], "the user's tab stays in front");
  assert.deepEqual((await p.tabs())[1].agent.actor, "mcp:external/copilot:1a2b");

  const s = await job("see", { tab }), el = name => s.elements.find(e => e.name === name);
  assert.deepEqual(el("Actions").in, [{ role: "row", name: "1 First Actions" }]);
  assert.deepEqual(el("Open").in, [{ role: "menu", name: "" }, { role: "row", name: "1 First Actions" }], "a menu elsewhere belongs to the row it was opened from");
  assert.deepEqual([el("Choose file").role, el("Choose file").files, el("Kind").value, el("Exhaust").checked], ["file", [], "Normal", false]);
  assert.equal(el("Task name")?.value, "x", "a field without a label, in a form laid out as a table");
  assert.equal(await p.eyes.evaluate(tab, "document.documentElement.outerHTML.includes('data-pkm')"), false, "nothing is left in the page");
  const did = await job("do", { tab, actions: [{ type: "fill", ref: el("Name").ref, text: "Ada" }, { type: "fill", ref: el("Day").ref, text: "2026-12-28" }, { type: "choose", ref: el("Kind").ref, option: "Training" }, { type: "check", ref: el("Exhaust").ref, on: true }] });
  assert.deepEqual([did.status, did.results.map(r => [r.status, r.sent].join())], ["ok", Array(4).fill("done,yes")], JSON.stringify(did));
  assert.deepEqual(await job("upload", { tab, ref: el("Choose file").ref, files: ["/home/someone/a.tsv"] }), { status: "folder", folder: "/home/someone" });
  assert.deepEqual(await job("upload", { tab, ref: el("Choose file").ref, files: [path.join(p.folder, "a.tsv")] }), { status: "ok", files: [{ name: "a.tsv", size: 4 }] });
  assert.match((await job("do", { tab, actions: [{ type: "click", ref: el("Covered").ref }] })).results[0].error, /covers it/);

  // What sends: first the user's word, on exactly these values.
  const ref = el("Submit").ref, ask = await job("do", { tab, actions: [{ type: "click", ref }] });
  assert.deepEqual([ask.status, ask.kind, ask.label, p.sent], ["review", "submit", "Submit", []]);
  const reviewed = { id: "r1", by: "user:screen", at: Date.now(), label: "Submit", values: [{ ref: el("Name").ref, value: "Ada" }, { ref: el("Kind").ref, value: "Training" }, { ref: el("Choose file").ref, value: "a.tsv" }], shown: [{ label: "Name", value: "Ada" }, { label: "Kind", value: "Training" }, { label: "File", value: "a.tsv" }] };
  await p.eyes.evaluate(tab, `n.value = "Eve"`);
  const changed = await job("do", { tab, actions: [{ type: "click", ref }], reviewed });
  assert.deepEqual([changed.status, changed.now[0].value, changed.results, p.sent], ["changed", "Eve", [{ status: "failed", sent: "no" }], []]);
  await p.eyes.evaluate(tab, `n.value = "Ada"`);
  assert.equal((await job("do", { tab, actions: [{ type: "click", ref }], reviewed })).status, "ok");
  await until(() => p.sent.length, "sent");
  assert.deepEqual(p.sent, [{ name: "Ada", day: "2026-12-28", kind: "2", box: true, file: "a.tsv" }]);
  await assert.rejects(job("do", { tab, actions: [{ type: "click", ref }], reviewed }), /USED/);
  // Enter in a field, and on the button, send as well.
  await p.eyes.evaluate(tab, `document.querySelector("form button").focus()`);
  for (const keys of [["Enter"], ["Space"]]) assert.equal((await job("do", { tab, actions: [{ type: "press", keys }] })).status, "review", keys[0]);

  assert.deepEqual(await job("do", { tab, actions: [{ type: "click", ref: el("Elsewhere").ref }] }).then(r => [r.status, r.site]), ["site", `localhost:${p.site.split(":")[1]}`]);
  assert.equal((await job("see", { tab })).url, p.url("/"), "it stayed");
  const wait = job("wait", { tab, ms: 5000 });
  setTimeout(() => void p.eyes.evaluate(tab, `document.body.append("more")`), 200);
  assert.deepEqual(await wait, { status: "ok", changed: true });
  assert.deepEqual(await job("wait", { tab, ms: 100 }).then(r => r.status), "ok");
  assert.deepEqual((await p.k.call("approvals.list", {})).approvals.filter(a => a.owner === "pkm.realbrowser"), [], "nobody was asked by Real Browser");
  await job("end");
  await assert.rejects(job("see", { tab }), /NO_JOB/);
  assert.equal((await p.tabs()).length, 2, "its tab stays");
  assert.equal((await p.rb("state")).windows[0].label.state, "none");
});

test("whose the tab is: the user's click or key, a hidden tab, a sign-in page, a closed tab, an end", options, async t => {
  const p = await open(t), { job } = p, tab = await p.start(), again = async () => { assert.equal((await job("resume", { tab })).state, "ok"); assert.equal((await job("see", { tab })).status, "ok"); };
  const name = await p.find(tab, "Name");
  // Its own clicks and keys are not the user's.
  await job("do", { tab, actions: [{ type: "click", ref: name.ref }, { type: "press", keys: ["a"] }, { type: "press", keys: ["Tab"] }] });
  assert.equal((await job("see", { tab })).status, "ok");
  await p.eyes.press(tab, { x: 300, y: 300 });
  await until(async () => (await job("see", { tab })).status === "user", "a click of the user's");
  assert.deepEqual(await job("do", { tab, actions: [{ type: "fill", ref: name.ref, text: "x" }] }), { status: "user" });
  await again();
  await p.eyes.send("Input.dispatchKeyEvent", { type: "keyDown", key: "z", text: "z" }, await p.eyes.session(tab));
  await until(async () => (await job("renew", { ms: 90_000 })).tabs[0].state === "user", "a key of the user's");
  await again();

  const slow = job("wait", { tab, ms: 20_000 });
  await until(async () => (await p.tabs())[1].agent?.busy, "it waits");
  await p.rb("tab.hide", { window: p.w.windowId, tab });
  assert.deepEqual([await slow, await job("see", { tab })], [{ status: "hidden" }, { status: "hidden" }]);
  await p.rb("tab.hide", { window: p.w.windowId, tab, on: false });
  assert.equal((await job("see", { tab })).status, "ok");
  assert.deepEqual((await p.heard("job")).filter(h => !h.pressed && !h.done).map(h => h.state), ["user", "ok", "user", "ok", "hidden", "ok"]);

  await job("open", { window: p.w.windowId, url: p.url("/login") });
  assert.deepEqual(await job("see", { tab }), { status: "handoff", kind: "login" });
  // He signs in: noticed by itself, and not taken for a take-over.
  await p.eyes.evaluate(tab, "document.querySelector('form').remove(), document.body.append('Welcome')");
  await until(async () => (await p.heard("job")).some(h => h.done === "login" && h.state === "ok"), "it is done", 4000);
  assert.equal((await job("see", { tab })).status, "ok");
  await job("open", { window: p.w.windowId, url: p.url("/") });
  assert.equal((await job("see", { tab })).status, "ok", "ends by itself with another page");
  // Longer than the sweep for grants that ended: there never was one here.
  await until(async () => Date.now() - (globalThis.t0 ??= Date.now()) > 6000, "time", 8000);
  assert.equal((await p.rb("state")).windows[0].label.state, "controlled");
  await p.rb("view.tab", { window: p.w.windowId, action: "close", targetId: tab });
  assert.deepEqual(await job("see", { tab }), { status: "gone" });
  const next = (await job("open", { window: p.w.windowId, url: p.url("/") })).tab;
  // Stop in My browser.
  const [grant] = (await p.rb("state")).grants;
  assert.equal(grant.from, "job");
  await p.rb("grants.revoke", { id: grant.id });
  assert.deepEqual(await job("see", { tab: next }), { status: "ended", why: "the user stopped it" });
  await until(async () => (await p.heard("job")).some(h => h.state === "ended"), "Desktop Control hears of it");
});

test("what is drawn anew unchanged is still the same; what is another thing by then is never pressed for it", options, async t => {
  const p = await open(t), { job } = p, tab = await p.start();
  await p.eyes.evaluate(tab, `(() => { document.body.insertAdjacentHTML("beforeend", '<table id="list" style="position:fixed;left:0;top:200px;background:white"></table>'); window.names = ["Ada", "Ben", "Cleo"]; window.got = [];
    window.draw = () => { list.innerHTML = names.map(n => "<tr><td>" + n + "</td><td><button>Accept</button></td></tr>").join(""); [...list.querySelectorAll("button")].forEach((b, i) => { b.onclick = () => got.push(names[i]); }); }; draw(); window.timer = setInterval(draw, 60); })()`);
  const of = async who => { const s = await job("see", { tab }); return s.elements.find(e => e.name === "Accept" && e.in[0].name.startsWith(who)).ref; };
  let yes = 0;
  for (let i = 0; i < 12; i++) {
    const before = await p.eyes.evaluate(tab, "got.length"), ref = await of("Ben");
    // Longer than it is there: another element stands in its place.
    await new Promise(r => setTimeout(r, 90));
    const x = (await job("do", { tab, actions: [{ type: "click", ref }] })).results[0], more = (await p.eyes.evaluate(tab, "got")).slice(before);
    if (x.sent === "yes") yes++;
    if (x.sent !== "unknown") assert.deepEqual(more, x.sent === "yes" ? ["Ben"] : [], JSON.stringify(x));
  }
  assert.ok(yes >= 6, `${yes} of 12 were pressed`);
  for (const [names, why] of [[["Ada", "Dora", "Cleo"], "another one in its row"], [["Ben", "Ben"], "two that nobody can tell apart"]]) {
    await p.eyes.evaluate(tab, 'clearInterval(timer); names = ["Ada", "Ben", "Cleo"]; draw(); got = []');
    const ref = await of("Ben");
    await p.eyes.evaluate(tab, `names = ${JSON.stringify(names)}; draw()`);
    const x = (await job("do", { tab, actions: [{ type: "click", ref }] })).results[0];
    assert.deepEqual([x.status, x.sent, await p.eyes.evaluate(tab, "got")], ["failed", "no", []], why);
  }
});

test("a click only on what holds still, and never on what moved under it", options, async t => {
  const p = await open(t), { job } = p, tab = await p.start();
  await p.eyes.evaluate(tab, `(() => { document.body.insertAdjacentHTML("beforeend", '<button id="slide" style="position:fixed;left:0;top:0">Slide</button><button id="flee" style="position:fixed;left:0;top:200px">Flee</button><button id="bad" style="position:fixed;left:0;top:200px;z-index:-1">Bad</button>');
    window.got = []; for (const i of ["slide", "flee", "bad"]) document.getElementById(i).onclick = () => got.push(i);
    const s = document.getElementById("slide"), at = performance.now(); requestAnimationFrame(function step() { const d = Math.min(400, (performance.now() - at) / 2); s.style.left = d + "px"; if (d < 400) requestAnimationFrame(step); });
    document.getElementById("flee").onpointermove = e => { e.target.style.left = "300px"; }; })()`);
  assert.equal((await job("do", { tab, actions: [{ type: "click", ref: (await p.find(tab, "Slide")).ref }] })).status, "ok");
  // It jumps away as the pointer comes: what lies under it does not get the click.
  const r = await job("do", { tab, actions: [{ type: "click", ref: (await p.find(tab, "Flee")).ref }] });
  assert.deepEqual([r.results[0].status, r.results[0].sent, await p.eyes.evaluate(tab, "got")], ["failed", "no", ["slide"]], JSON.stringify(r));
  // Replaced between the press and the click: nobody can say that it was clicked.
  await p.eyes.evaluate(tab, `(() => { document.body.insertAdjacentHTML("beforeend", '<div id="host" style="position:fixed;left:0;top:300px"></div>'); window.n = 0;
    window.draw = () => { host.innerHTML = '<button>Redrawn</button>'; host.firstChild.onclick = () => n++; }; draw(); host.onmousedown = draw; })()`);
  const press = async () => (await job("do", { tab, actions: [{ type: "click", ref: (await p.find(tab, "Redrawn")).ref }] })).results[0], half = await press();
  assert.deepEqual([half.status, half.sent, await p.eyes.evaluate(tab, "n")], ["done", "unknown", 0], JSON.stringify(half));
  // A page that draws itself anew all the time: "yes" is a click it got, "no" is none.
  await p.eyes.evaluate(tab, `host.onmousedown = null; setInterval(draw, 60)`);
  const seen = new Set();
  for (let i = 0; i < 25; i++) {
    const before = await p.eyes.evaluate(tab, "n"), x = await press(), more = await p.eyes.evaluate(tab, "n") - before;
    seen.add(x.sent);
    if (x.sent !== "unknown") assert.equal(more, x.sent === "yes" ? 1 : 0, JSON.stringify(x));
  }
  assert.ok(seen.has("no"), [...seen].join());
});
