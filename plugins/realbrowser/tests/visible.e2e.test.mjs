// A job the user can watch (`pkm.realbrowser.job` with where: "window"): a real window beside the user's on a screen without a
// monitor (Xvfb). The user's page keeps the focus; the frames and the pointer are only in pictures, never in the page.
// PKM_FRAME_BROWSER tries another browser, PKM_SCREENSHOTS saves pictures of the screen, PKM_TEST_WM starts a window manager.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { cachedEngine } from "./support/engine.mjs";
import { available, firstParty, fixture, pluginDir, scratchDir, startKernel } from "./support/kernel.mjs";
import { photo, screen, tapBrowser, until } from "./support/tap.mjs";

const engine = available() && process.platform === "linux" ? await cachedEngine() : { executable: null, reason: "no kernel build or not Linux" };
const executable = process.env.PKM_FRAME_BROWSER ?? engine.executable, shots = process.env.PKM_SCREENSHOTS;
const options = { skip: !engine.executable && engine.reason, timeout: 60_000 };
const PAGE = `<!doctype html><meta charset="utf-8"><title>Tasks</title><style>.menu{position:absolute;left:300px;top:60px;border:1px solid #999;padding:4px;background:#fff}#card{cursor:pointer;width:150px;border:1px solid #999;padding:6px}</style>
  <h1>Tasks</h1><div id="open" role="combobox" aria-expanded="false" aria-label="Kind" tabindex="0">Normal</div>
  <ul class="menu" role="menu" hidden><li role="menuitem"><a href="#x">Training</a></li></ul>
  <form><p><label>Name <input id="n" name="taskName"></label></p><p>Judges <input name="ctl00$2837465"></p><p><button type="button" id="add">Add</button> <button>Submit</button></p></form>
  <p><button id="pick">Choose a file</button><input type="file" id="f" style="position:absolute;left:-999px"></p><div id="card">Next step</div><p><button id="ask">Close task</button> <input id="stiff" aria-label="Stiff" value="old"></p>
  <table><tr><th>Records loaded:</th><td id="loaded"></td></tr></table><p>Batch size: 12</p><div><b>7</b><span>Judges now</span></div><p style="height:900px"></p><p id="low">Total <span>5</span></p>
  <script>window.sent = []; window.log = [];
    const menu = document.querySelector(".menu"); document.getElementById("open").onclick = () => { menu.hidden = false; };
    menu.onclick = e => { e.preventDefault(); menu.hidden = true; document.getElementById("open").textContent = "Training"; };
    document.querySelector("form").onsubmit = e => { e.preventDefault(); sent.push(n.value); };
    pick.onclick = () => f.click(); card.addEventListener("click", () => log.push("card")); ask.onclick = () => log.push(confirm("Close this task?")); add.onclick = () => alert("Added");
    stiff.addEventListener("input", () => { stiff.value = "old"; });</script>`;

async function open(t) {
  const display = await screen(t);
  if (!display) { t.skip("no Xvfb"); return null; }
  if (process.env.PKM_TEST_WM) { const wm = spawn(process.env.PKM_TEST_WM, { shell: true, detached: true, stdio: "ignore", env: { ...process.env, DISPLAY: display } }); atEnd(t, () => { try { process.kill(-wm.pid); } catch { /* gone */ } }); await new Promise(r => setTimeout(r, 400)); }
  const scratch = scratchDir("pkm-rb-visible-"), server = http.createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url === "/mine" ? "<title>Mine</title><input autofocus><p><button onclick='window.log = event.isTrusted'>Go</button>" : PAGE); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  atEnd(t, () => until(() => { fs.rmSync(scratch, { recursive: true, force: true }); return true; }, "the browser ended"));
  atEnd(t, () => { server.closeAllConnections(); server.close(); });
  const k = await startKernel(path.join(scratch, "root"), [], { DISPLAY: display });
  atEnd(t, () => k.stop());
  await (await firstParty(k, scratch))(pluginDir);
  await fixture(k, scratch, "desktop");
  const rb = (method, params = {}) => k.call("capabilities.call", { capability: "pkm.realbrowser", method, params, deadlineMs: 30_000 });
  const desktop = (method, params) => k.call("capabilities.call", { capability: "pkm.desktop", method, params, deadlineMs: 30_000 });
  const tap = tapBrowser(scratch, executable), { id } = await rb("identities.create", { name: "Work", engine: "system", systemBrowser: tap.path }), site = `127.0.0.1:${server.address().port}`;
  const w = await rb("launch", { identity: id, url: `http://${site}/mine`, windowSize: { width: 600, height: 500 }, extraArgs: ["--window-position=0,0"] }), eyes = await tap.connect(), own = (await rb("state")).windows[0].tabs[0].targetId;
  await eyes.press(own, { x: 60, y: 200 });
  const job = (method, params = {}) => desktop("job", { method, params: { job: "j", ...params } });
  await k.call("tools.call", { name: "pkm.desktop/begin", arguments: { job: "j", title: "Upload", windows: [w.windowId], sites: [site], folders: [] } });
  await job("allow", { by: "user:click" });
  const focus = await eyes.evaluate(own, "document.hasFocus()"), opened = await job("open", { window: w.windowId, url: `http://${site}/`, where: "window", place: { x: 620, y: 0, width: 640, height: 700, scale: 1 } });
  assert.equal(opened.status, "ok", JSON.stringify(opened));
  const start = async (id, more = {}) => {
    await k.call("tools.call", { name: "pkm.desktop/begin", arguments: { job: id, title: "Upload", windows: [w.windowId], sites: [site], folders: [] } });
    await desktop("job", { method: "allow", params: { job: id, by: "user:click" } });
    return desktop("job", { method: "open", params: { job: id, window: w.windowId, url: `http://${site}/`, where: "window", ...more } });
  };
  const { tab } = opened, before = focus, el = async name => { const s = await job("see", { tab }); assert.equal(s.status, "ok", JSON.stringify(s)); return s.elements.find(e => e.name === name) ?? assert.fail(`${name}: ${JSON.stringify(s.elements)}`); };
  const act = async (name, a) => job("do", { tab, actions: [{ type: "click", ...a, ref: (await el(name)).ref }] });
  const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await new Promise(r => setTimeout(r, 300)); photo(display, path.join(shots, `${name}.png`)); } };
  return { display, rb, job, start, w, own, tab, opened, eyes, el, act, shot, heard: async () => (await desktop("heard", {})).heard.map(h => h[1]), page: e => eyes.evaluate(tab, e), kept: before && await eyes.evaluate(own, "document.hasFocus()"), focused: () => eyes.evaluate(own, "document.hasFocus()") };
}

test("a job in a window of its own: in sight beside the user's, whose page keeps the focus; what the page tries to open is said", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, act, el } = p;
  assert.deepEqual([p.opened.where, p.opened.window, p.opened.bounds.x, p.opened.bounds.width], ["window", p.w.windowId, 620, 640]);
  assert.ok(p.opened.pid > 0);
  assert.equal(p.kept, true);
  assert.deepEqual((await p.rb("state")).windows[0].tabs.map(x => x.active), [true, false], "the user's tab is still theirs");

  // How things are named.
  const s = (await job("see", { tab: p.tab })).elements, by = name => s.find(e => e.name === name);
  assert.deepEqual([by("Kind").role, by("Kind").value, by("Kind").open], ["combobox", "Normal", false]);
  assert.equal(by("Name").field, "taskName");
  assert.deepEqual([s.find(e => e.near === "Judges").name, s.find(e => e.near === "Judges").field], ["", undefined], "a made up name is no sign");
  assert.deepEqual([by("Add").at, by("Submit").at], [1, 2]);
  assert.equal(by("Next step").role, "clickable");

  assert.equal((await act("Kind")).status, "ok");
  const menu = (await job("see", { tab: p.tab })).elements.filter(e => e.name === "Training");
  assert.deepEqual(menu.map(e => [e.role, e.inside]), [["menuitem", undefined], ["link", menu[0].ref]], "one entry, not two");
  assert.equal((await act("Training")).status, "ok");
  assert.equal((await el("Kind")).value, "Training");
  assert.equal((await act("Name", { type: "fill", text: "Ada" })).status, "ok");
  assert.equal((await act("Next step")).status, "ok");
  assert.deepEqual([await p.page("n.value"), await p.page("log.join()")], ["Ada", "card"]);
  assert.deepEqual((await act("Add")).said, ["Added"]);
  const stiff = await act("Stiff", { type: "fill", text: "new" });
  assert.deepEqual([stiff.status, stiff.kind, stiff.results[0].value], ["failed", "not-accepted", "old"]);

  const pick = await act("Choose a file");
  assert.deepEqual([pick.status, pick.kind, pick.results[0].sent], ["failed", "file-dialog", "no"]);
  assert.equal(pick.ref, (await job("see", { tab: p.tab })).elements.find(e => e.role === "file").ref);
  const asked = await act("Close task");
  assert.deepEqual([asked.status, asked.kind, asked.text, asked.results[0].sent], ["failed", "page-dialog", "Close this task?", "no"]);
  assert.equal((await act("Close task", { accept: "Something else?" })).kind, "page-dialog");
  assert.equal((await act("Close task", { accept: "Close this task?" })).status, "ok");
  assert.equal(await p.page("log.join()"), "card,false,false,true");

  const send = await act("Submit");
  assert.deepEqual([send.status, send.kind], ["review", "submit"]);
  const name = await el("Name"), button = await el("Submit"), press = (id, value, more = []) => job("do", { tab: p.tab, actions: [{ type: "click", ref: button.ref }], reviewed: { id, by: "user:click", label: "Submit", values: [{ ref: name.ref, value: "Ada" }], shown: [{ label: "Name", value }, ...more] } });
  assert.equal((await press("1", "Bob")).status, "changed", "the user saw something else");
  assert.deepEqual((await press("2", "Ada", [{ label: "Batch", value: "77" }])).missing, ["Batch"]);
  assert.equal((await press("3", "Ada", [{ label: "Batch", value: "77", earlier: true }, { label: "Title", value: "Tasks" }])).status, "ok");
  assert.equal(await p.page("sent.join()"), "Ada", "once");
  assert.equal(await p.focused(), p.kept, "nothing of it took the focus");
  assert.equal((await job("show", { tab: p.tab, by: "approval:1" })).raised, false);
  assert.equal(await p.focused(), p.kept);
});

test("the user sees where: frames and a pointer in pictures only; nothing of a hidden tab; the user's own steps are told", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, tab } = p, name = await p.el("Name"), html = await p.page("document.documentElement.outerHTML"), size = async () => { const r = await job("picture", { tab, maxEdge: 400 }); return r.data ?? r; };
  const bare = await job("picture", { tab, maxEdge: 400 });
  assert.deepEqual([bare.status, bare.mime, Math.max(bare.width, bare.height) <= 400, bare.width > 100], ["ok", "image/jpeg", true, true], JSON.stringify({ ...bare, data: 0 }));
  const began = Date.now(), at = await job("point", { tab, ref: name.ref, kind: "fill", ms: 300 });
  assert.equal(at.status, "ok", JSON.stringify(at));
  assert.ok(Date.now() - began >= 300 && at.rect.width > 50 && at.view.width > 300);
  assert.equal(await p.page("document.documentElement.outerHTML"), html, "the page has nothing of it");
  await until(async () => await size() !== bare.data, "the frame is in the picture");
  await p.shot("point");
  const submit = await p.el("Submit"), all = await job("point", { tab, refs: [name.ref, submit.ref], kind: "review" });
  assert.equal(all.rects.length, 2);
  await p.shot("review");
  if (shots) fs.writeFileSync(path.join(shots, "picture.jpg"), Buffer.from(await size(), "base64"));
  assert.equal((await p.act("Name", { type: "fill", text: "Ada" })).status, "ok", "a click and a key go through");
  await job("point", { tab, ref: null });
  await until(async () => (await size()).length < 100_000 && !(await job("point", { tab, ref: null })).error, "taken away");

  // The user does a step: told, but never what is in a password field.
  assert.equal((await job("watch", { tab, on: true })).status, "ok");
  const box = await p.page("(r => ({ x: r.x + 5, y: r.y + 5 }))(card.getBoundingClientRect())");
  await p.eyes.press(tab, box);
  await until(async () => (await p.heard()).some(h => h.did?.type === "click" && h.did.element.name === "Next step"), "what the user did");
  await p.page("n.focus()");
  await p.eyes.send("Input.insertText", { text: "B" }, await p.eyes.session(tab));
  await p.page("n.blur()");
  await until(async () => (await p.heard()).some(h => h.did?.type === "fill" && h.did.element.name === "Name" && h.did.value.includes("B")), "what the user wrote");
  await job("resume", { tab });
  await p.rb("tab.hide", { window: p.w.windowId, tab });
  assert.deepEqual([await job("picture", { tab }), await job("point", { tab, ref: name.ref })], [{ status: "hidden" }, { status: "hidden" }]);
});

test("something is wrong on the page: the value that belongs to the words, a red frame, and beside it what was expected", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, tab } = p, value = (label, more = {}) => job("value", { tab, label, ...more }), brief = r => [r.found, r.value];
  assert.deepEqual(brief(await value("Records loaded")), [1, ""], "the words are there, the value is not yet");
  assert.deepEqual([brief(await value("Batch size:")), brief(await value("judges now")), brief(await value("Total")), brief(await value("Name")), brief(await value("Nothing"))], [[1, "12"], [1, "7"], [1, "5"], [1, ""], [0, null]]);
  await p.page("loaded.textContent = '834'");
  assert.deepEqual([(await value("Records loaded")).value, (await value("Records loaded")).still < 200], ["834", true]);
  await new Promise(r => setTimeout(r, 300));
  assert.ok((await value("Records loaded")).still >= 300, "it holds still");
  const text = (await job("see", { tab })).text, at = await job("point", { tab, text: "Records loaded", kind: "different", note: "834, expected 1000" });
  assert.equal(at.status, "ok", JSON.stringify(at));
  assert.ok(at.rect.width > 100, "the words and the value");
  assert.equal(await p.focused(), p.kept);
  await p.shot("different");
  if (shots) fs.writeFileSync(path.join(shots, "different.jpg"), Buffer.from((await job("picture", { tab, maxEdge: 700 })).data, "base64"));
  const s = await job("see", { tab });
  assert.equal(s.text, text, "nothing of it is read");
  assert.equal((await job("wait", { tab, ms: 200 })).changed, false);
  // The user looks into it, and clicks there: it stays until he has answered.
  await p.eyes.press(tab, { x: 400, y: 20 });
  await until(async () => (await job("renew", { ms: 60_000 })).tabs[0].state === "user", "the tab is his");
  const cards = () => p.page("document.documentElement.children.length");
  assert.equal(await cards(), 3);
  await job("point", { tab, ref: null });
  assert.equal(await cards(), 2);
  await job("resume", { tab });
  assert.equal((await job("point", { tab, text: "Total", kind: "different", note: "5" })).status, "ok");
  assert.ok(await p.page("scrollY > 100"), "brought into view");
  // Minimized: told, and left so: the browser would take the focus with it.
  const { windowId } = await p.eyes.send("Browser.getWindowForTarget", { targetId: tab }), bounds = async b => p.eyes.send("Browser.setWindowBounds", { windowId, bounds: b });
  await p.eyes.press(p.own, { x: 60, y: 200 });
  await bounds({ windowState: "minimized" });
  await p.eyes.press(p.own, { x: 60, y: 200 });
  const shown = await job("show", { tab, by: "task:problem" });
  assert.deepEqual([shown.raised, shown.minimized], [false, !!process.env.PKM_TEST_WM], "(without a window manager nothing can be minimized)");
  await new Promise(r => setTimeout(r, 200));
  assert.equal(await p.focused(), p.kept);
});

test("one tab for a job and the next one on that site; what the user does himself there is told", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, tab } = p, count = async () => (await p.rb("state")).windows[0].tabs.length;
  assert.equal((await job("open", { window: p.w.windowId, url: `${await p.page("location.origin")}/?row=2`, where: "window" })).tab, tab, "every row");
  // The user presses Submit himself.
  await p.act("Name", { type: "fill", text: "Ada" });
  await p.eyes.press(tab, await p.page("(b => ({ x: b.x + 9, y: b.y + 9 }))(document.querySelectorAll('form button')[1].getBoundingClientRect())"));
  await until(async () => (await p.heard()).some(h => h.pressed?.label === "Submit" && h.pressed.kind === "submit"), "he pressed it");
  assert.equal((await job("renew", { ms: 60_000 })).tabs[0].pressed.label, "Submit");
  assert.equal((await job("resume", { tab })).pressed.label, "Submit");
  assert.equal((await job("resume", { tab })).pressed, undefined);
  // Stopped with something filled in by the job: the next one goes on in that tab.
  await p.act("Name", { type: "fill", text: "Half" });
  await job("end", { keepTabs: true });
  const next = await p.start("j2");
  assert.deepEqual([next.tab, next.reused, await count()], [tab, true, 2]);
  assert.equal(await p.page("n.value"), "");
  await p.job("end", { job: "j2" });
  // The user wrote something there since: it is his.
  await p.page("n.focus()");
  await p.eyes.send("Input.insertText", { text: "mine" }, await p.eyes.session(tab));
  const other = await p.start("j3");
  assert.deepEqual([other.status, other.tab !== tab, other.reused, await count()], ["ok", true, undefined, 3]);
  assert.equal(await p.page("n.value"), "mine");
});

test("what is shown before and after a click: the pointer comes from its last place, a mark stays for a moment; or only the places, for who draws himself", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, tab } = p, name = await p.el("Name"), add = await p.el("Add"), look = async () => (await job("picture", { tab, maxEdge: 700 })).data, bare = await look();
  const mine = await job("point", { tab, ref: name.ref, kind: "fill", draw: false });
  assert.deepEqual([mine.status, Object.keys(mine.screen).join(), mine.still], ["ok", "x,y,scale", false]);
  assert.equal(mine.front, true, "in its own window");
  assert.ok(mine.screen.x >= 620 && mine.screen.y > 40, JSON.stringify(mine.screen));
  assert.deepEqual((await job("places", { tab, refs: [name.ref, "gone"] })).rects, [mine.rect, null]);
  assert.equal(await look(), bare, "nothing is drawn");
  await job("point", { tab, ref: name.ref, kind: "fill", ms: 50 });
  let n = 0;
  const timer = setInterval(() => { if (shots && n < 5) photo(p.display, path.join(shots, `glide-${n++}.png`)); }, 60);
  const began = Date.now();
  await job("point", { tab, ref: add.ref, kind: "click", ms: 0 });
  assert.ok(Date.now() - began >= 320, "it glides");
  clearInterval(timer);
  await p.act("Next step", {});
  await p.shot("clicked");
  const marked = await look();
  await until(async () => await look() !== marked, "the mark goes by itself", 3000);
  assert.equal(await p.page("log.join()"), "card");
});

test("in the user's open tab on the screen: in place, and clicked without the mouse, so that the focus stays where it is", options, async t => {
  const p = await open(t);
  if (!p) return;
  const { job, own } = p, mine = e => p.eyes.evaluate(own, e);
  await job("end");
  await mine("window.mine = 1");
  const r = await p.start("j2", { where: "open", url: await mine("location.href") });
  assert.deepEqual([r.status, r.tab, r.where, r.navigated, r.title, r.window], ["ok", own, "open", false, "Mine", p.w.windowId]);
  const s = await job("see", { job: "j2", tab: own });
  assert.equal((await job("do", { job: "j2", tab: own, actions: [{ type: "click", ref: s.elements.find(e => e.name === "Go").ref }] })).status, "ok");
  assert.deepEqual([await mine("[window.mine, window.log].join()"), await p.focused()], ["1,false", p.kept]);
  await p.shot("open-tab");
  // Replaced while it is pressed: not told as clicked.
  await mine(`(() => { const b = document.createElement("button"); b.textContent = "Fleeting"; b.onmousedown = () => b.replaceWith(b.cloneNode(true)); document.body.prepend(b); })()`);
  const f = (await job("see", { job: "j2", tab: own })).elements.find(e => e.name === "Fleeting").ref, once = async () => (await job("do", { job: "j2", tab: own, actions: [{ type: "click", ref: f }] })).results[0];
  assert.deepEqual([(await once()).sent, (await once()).sent], ["unknown", "no"], "and nothing is pressed once it is gone");
});
