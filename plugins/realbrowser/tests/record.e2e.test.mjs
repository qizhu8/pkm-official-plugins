// The user's own steps, recorded by his click only and done again without a model (record.ts, replay.ts): what is recorded and what
// never is, who may begin and end it, his words beside the steps, that it stays private, and that a repeat stops when something differs.
// More days of the same: tests/perf/record-seeds.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { pkmRepo } from "../../../test-support/pkm.mjs";
import { once, options, PASSWORD, setup, until } from "./support/recording.mjs";

const agent = (k, name, args) => k.call("tools.call", { name: `pkm.realbrowser/${name}`, actor: "mcp:external/copilot:1a2b", arguments: args, deadlineMs: 20_000 });
/** Everything a recording left on the disk, and everything the plugin says about it. */
const all = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) all(f, out); else if (e.isFile()) out.push(f); } return out; };

test("recorded once, done again on another day with other values: logs in frames of another site, a form with a question and a password, a query with its file", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const how = { zoom: [1.25, .8], size: [[1200, 760], [980, 700]] };
  for (const [flow, a, b] of [["log", 7, 12], ["item", 324, 548], ["data", 222, 305]]) {
    const x = await once(p, flow, a, b, how);
    assert.deepEqual([x.outcome.status, x.right], ["completed", true], JSON.stringify([flow, x.outcome, x.did]));
    const { rec } = x;
    assert.ok(rec.steps.every((s, i) => s.from > 1.7e12 && s.to >= s.from && (!i || s.from >= rec.steps[i - 1].from)), "times on one clock, in order");
    assert.ok(rec.steps.every(s => s.picture || s.noPicture), "a picture for each step, or why not");
    if (flow === "item") {
      // Asked before it was saved, and the password was his own, both times.
      assert.deepEqual(x.stops, ["secret", "asks"]);
      const secret = rec.steps.find(s => s.do.action?.secret);
      assert.deepEqual([secret.target.name, secret.do.action], ["Access key", { type: "type", secret: true }]);
      const files = all(path.join(p.scratch, "root")).filter(f => fs.statSync(f).size < 5e6 && !f.includes("/identities/"));
      assert.ok(files.some(f => f.includes(x.id)));
      for (const f of files) assert.ok(!fs.readFileSync(f).includes(PASSWORD), `the password is in ${f}`);
      assert.ok(!JSON.stringify(rec).includes(PASSWORD) && !p.k.stderr().includes(PASSWORD));
    }
    if (flow === "log") assert.ok(rec.steps.some(s => s.frame?.length === 2), "a frame inside a frame");
    assert.match(rec.tabs[0].url, flow === "log" ? /\/ws\/\{\{ws\}\}\/home$/ : /\/data$/, "an id in the address is told as one that changes");
  }
});

test("a repeat stops by itself when something is different, and says what", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const stops = async (what, change, why, more = () => {}) => {
    const x = await once(p, "log", 7, 10, { change });
    assert.deepEqual([x.outcome.status, x.outcome.why, x.right], ["stopped", why, false], `${what}: ${JSON.stringify(x.outcome)}`);
    assert.ok(x.outcome.reason && x.outcome.choices.includes("stop") && x.outcome.choices.length > 1, JSON.stringify(x.outcome));
    more(x);
  };
  await stops("the job is gone", (site, { other }) => { site.change = { jobs: site.jobs.filter(j => j.name !== other) }; }, "not-found", x => assert.ok(x.outcome.choices.includes("values")));
  await stops("two of the same name", (site, { other }) => { site.change = { jobs: [...site.jobs, { ...site.jobs.find(j => j.name === other), id: "job_twin" }] }; }, "several");
  await stops("a part is called otherwise now", site => { site.change = { tabs: ["Overview", "Metrics", "Artifacts", "Code"] }; }, "not-found", x => assert.match(x.outcome.reason, /Outputs \+ logs/));
  // The sign-in ran out meanwhile: his own matter, and nothing is typed there.
  const x = await once(p, "log", 6, 10, { change: site => { site.login = true; } });
  assert.deepEqual([x.outcome.status, x.outcome.why], ["yours", "sign-in"], JSON.stringify(x.outcome));
  await p.me.enter("user", "ada"); await p.me.enter("password", PASSWORD); await p.me.click("Sign in");
  await until(async () => /\/home/.test(await p.eyes.evaluate(p.me.tab, "location.pathname")), "signed in");
  const on = await p.run({ again: x.run, from: x.outcome.index });
  assert.deepEqual([on.outcome.status, p.site.did.at(-1)?.job], ["completed", x.other], JSON.stringify(on.outcome));
});

test("only his click begins it; it is seen, and no agent gets in; pause, undo, stop on the bar; private from the first moment", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const { k, rb, w, me, site, eyes } = p, start = () => rb("record.start", { window: w.windowId, title: "Mine", lang: "en" }), state = async () => (await rb("record.state")).recording;
  // No agent and no plugin begins one, whatever it may do otherwise.
  await rb("grants.grant", { identityId: p.id, kinds: ["control"], minutes: 5, sites: "any" });
  await assert.rejects(k.call("capabilities.call", { capability: "pkm.realbrowser", method: "record.start", params: { window: w.windowId }, actor: "mcp:external/copilot:1a2b" }), /for the user only/);
  await p.fixture("voice");
  const voice = (method, params) => k.call("capabilities.call", { capability: "pkm.voice", method: "record", params: { method, params } });
  await assert.rejects(voice("start", {}), /start/);
  await assert.rejects(k.call("capabilities.call", { capability: "pkm.realbrowser.record", method: "status", params: {} }), /for PKM's Voice/);

  await p.open(site.home);
  assert.equal((await agent(k, "snapshot", { window: w.windowId })).isError ?? false, false, "the agent may use it before");
  const { recording } = await start(), folder = path.join(p.scratch, "root/.pkm/kernel/data/pkm.realbrowser/shown", recording.id);
  // Before the first step: his own, unreadable for others, and nothing GitHub Sync could ever take, even with everything selected.
  const file = path.join(folder, "recording.json");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).privacy, "private");
  assert.deepEqual([fs.statSync(folder).mode & 0o77, fs.statSync(file).mode & 0o77], [0, 0]);
  await assert.rejects(start(), /one recording at a time/);
  for (const [name, args] of [["act", { actions: [{ type: "click", x: 40, y: 90 }] }], ["snapshot", {}], ["read", { what: "text" }], ["navigate", { url: site.url }]])
    await assert.rejects(agent(k, name, { window: w.windowId, ...args }).then(r => { if (r.isError) throw new Error(r.content[0].text); return r; }), /records his own steps/, name);

  // The frame and the bar, as the browser itself has them; the page has no way to them.
  const look = async () => { const s = await eyes.session(me.tab), { root } = await eyes.send("DOM.getDocument", { depth: -1, pierce: true }, s), find = n => n.localName === "pkm-record" ? n : [...n.children ?? []].map(find).find(Boolean), host = find(root);
    if (!host) return null;
    const [edge, bar] = host.shadowRoots[0].children, text = n => n.nodeType === 3 ? n.nodeValue : [...n.children ?? []].map(text).join(" "), style = n => n.attributes[n.attributes.indexOf("style") + 1], keys = bar.children.at(-1).children;
    return { frame: style(edge), text: text(bar), press: async word => { const q = (await eyes.send("DOM.getBoxModel", { nodeId: keys.find(x => text(x) === word).nodeId }, s)).model.border; await me.press({ x: (q[0] + q[2]) / 2, y: (q[1] + q[5]) / 2 }, { bar: true }); } }; };
  await until(async () => /Recording/.test((await look())?.text), "the bar");
  assert.match((await look()).frame, /4px solid rgb\(208, 31, 31\)/);
  assert.equal(await eyes.evaluate(me.tab, "document.querySelector('pkm-record').shadowRoot"), null);
  await eyes.evaluate(me.tab, "document.querySelector('pkm-record').click(), 1");

  await me.click("Data"); await until(async () => (await state()).steps === 1, "a step");
  await me.click("Models"); await until(async () => (await state()).steps === 2, "the next");
  await until(async () => /Step 2: Models/.test((await look()).text), "it says what it took");
  await (await look()).press("Undo"); await until(async () => (await state()).steps === 1, "taken out");
  assert.equal(await eyes.evaluate(me.tab, "document.querySelector('h1').innerText"), "Models", "the page stays");
  await (await look()).press("Pause"); await until(async () => (await state()).state === "paused", "paused");
  assert.match((await look()).frame, /dashed/);
  await me.click("Endpoints"); await me.click("Home");
  await (await look()).press("Go on"); await until(async () => (await state()).state === "recording", "on");
  await me.click("Jobs"); await until(async () => (await state()).steps === 2, "only what came after");

  // What he says: to the step it stands nearest to; said while it was paused, it is not kept.
  const rec = await rb("record.get", { id: recording.id }), [data, jobs] = rec.steps, pause = rec.pauses[0], say = (from, text) => voice("note", { recording: recording.id, from, to: from + 900, text });
  assert.deepEqual([data.target.name, jobs.target.name, pause.why], ["Data", "Jobs", "you"]);
  assert.deepEqual(await say(pause.from + 5, "my secret word"), { kept: false });
  const near = await say(jobs.from + 40, "Here are all runs."), late = await say(jobs.to + 2900, "Wait for the list."), far = await say(jobs.to + 9000, "That was it.");
  assert.deepEqual([near.step, late.step, far.step], [jobs.id, jobs.id, null]);
  // His spoken commands are the buttons.
  assert.equal((await voice("pause")).recording.state, "paused");
  assert.equal((await voice("resume")).recording.state, "recording");
  await me.click("Home"); await until(async () => (await state()).steps === 3, "one too many");
  assert.ok((await voice("drop", { at: Date.now() })).removed);
  // "Not this one", said before: the one that comes is left out.
  await new Promise(r => setTimeout(r, 3100));
  assert.equal((await voice("drop", { at: Date.now() })).removed, null);
  await me.click("Models"); await new Promise(r => setTimeout(r, 400));
  assert.equal((await state()).steps, 2);
  const now = await voice("status");
  assert.ok(now.clock === "epoch-ms" && Math.abs(now.now - Date.now()) < 2000 && now.recording.last.name === "Jobs");
  await (await look()).press("Stop"); await until(async () => !(await state()), "ended by him");
  assert.equal(await look(), null, "nothing of it stays in the page");

  // Afterwards: he moves a sentence, and it stays where he put it.
  let end = await rb("record.note", { id: recording.id, note: far.id, step: data.id });
  assert.deepEqual(end.notes.map(n => [n.text, n.step, !!n.chosen]), [["Here are all runs.", jobs.id, false], ["Wait for the list.", jobs.id, false], ["That was it.", data.id, true]]);
  end = await rb("record.step.remove", { id: recording.id, step: jobs.id });
  assert.ok(end.steps.length === 1 && end.notes.at(-1).step === data.id && end.notes.every(n => n.step !== jobs.id), "no sentence stays with a step that is gone");
  assert.equal((await rb("record.picture", { id: recording.id, step: data.id })).mime, "image/jpeg");
  assert.ok(!fs.existsSync(path.join(folder, `${jobs.id}.jpg`)), "its picture went with it");
  assert.equal((await agent(k, "snapshot", { window: w.windowId })).isError ?? false, false, "the agent may again");

  if (pkmRepo) {
    const { checkSyncScope, directoryRoot } = await import(pathToFileURL(path.join(pkmRepo, "plugins/github-sync/dist/scope.js")).href), root = path.join(p.scratch, "root"), before = await checkSyncScope(directoryRoot(root));
    fs.mkdirSync(path.join(root, "notes/Open"), { recursive: true });
    fs.writeFileSync(path.join(root, "notes/Open/A note.md"), "# A note\n");
    const after = await checkSyncScope(directoryRoot(root));
    assert.equal(after.files, before.files + 1, "the check does see what is shared");
    const names = all(root).map(f => path.relative(root, f)).filter(f => f.includes(recording.id));
    assert.ok(names.length >= 2 && names.every(f => f.startsWith(".pkm/")), names.join());
    fs.rmSync(folder, { recursive: true });
    assert.deepEqual(await checkSyncScope(directoryRoot(root)), after, "with or without the recording: the same is shared");
  }
});

test("a page for signing in, for a code or a card, and a tab he hides are not recorded, and the bar says so", options, async t => {
  const p = await setup(t);
  if (!p) return;
  const { rb, w, me, site, eyes } = p, state = async () => (await rb("record.state")).recording;
  await p.open(site.home);
  const { recording } = await rb("record.start", { window: w.windowId, lang: "zh-hans" });
  await me.click("Data"); await until(async () => (await state()).steps === 1, "a step");
  site.login = true;
  await p.open(site.home);
  await until(async () => (await state()).why === "sign-in", "paused by itself");
  await me.enter("user", "ada@example.org"); await me.enter("password", PASSWORD); await me.click("Sign in");
  await until(async () => (await state()).state === "recording", "goes on by itself after it");
  await me.click("Models"); await until(async () => (await state()).last?.name === "Models", "recorded again");
  // The eye of the browser: hidden from agents is hidden from what they may read later.
  await rb("tab.hide", { window: w.windowId, tab: me.tab, on: true });
  await until(async () => (await state()).why === "hidden", "hidden");
  await me.click("Endpoints"); await new Promise(r => setTimeout(r, 300));
  await rb("tab.hide", { window: w.windowId, tab: me.tab, on: false });
  await until(async () => (await state()).state === "recording", "shown again");
  // Six little boxes for a code; a card; a password shown in plain; words the page says again.
  const put = html => eyes.evaluate(me.tab, `document.querySelector("main").innerHTML = ${JSON.stringify(html)}, 1`), focus = q => eyes.evaluate(me.tab, `document.querySelector(${JSON.stringify(q)}).focus(), 1`);
  await put(Array(6).fill("<input maxlength=1>").join("")); await until(async () => (await state()).why === "code", "a code");
  await put('<label>Card number <input autocomplete="cc-number"></label>'); await until(async () => (await state()).why === "payment", "a card");
  await put('<label>City <input id=c></label><label>Street <input></label><label>Zip <input></label><label>Admin password <input type=password id=pw></label><p id=say></p>');
  await until(async () => (await state()).state === "recording", "a form of many fields");
  await eyes.evaluate(me.tab, "pw.oninput = () => { pw.type = 'text'; say.textContent = 'You entered ' + pw.value; }, 1");
  await focus("#pw"); await me.type(PASSWORD); await focus("#c"); await me.type("Ulm");
  await until(async () => (await state()).last?.what === "type" && (await state()).last.name === "City", "the city");
  await new Promise(r => setTimeout(r, 400));
  await rb("record.stop");
  const rec = await rb("record.get", { id: recording.id }), text = JSON.stringify(rec);
  assert.deepEqual(rec.steps.map(s => s.target?.name ?? s.do.tool), ["Data", "navigate", "Models", "Admin password", "City"], text);
  assert.deepEqual(rec.pauses.map(x => x.why), ["sign-in", "hidden", "code", "payment"]);
  assert.ok(!text.includes(PASSWORD) && !text.includes("ada@example.org") && !/abcdefghijklmnop/.test(text), `neither password, nor account, nor what the sign-in put into the address: ${text}`);
  assert.equal(rec.steps.at(-1).noPicture, "secret", "the page shows the password: no picture");
  for (const f of all(path.join(p.scratch, "root/.pkm/kernel/data/pkm.realbrowser/shown"))) assert.ok(!fs.readFileSync(f).includes(PASSWORD), f);
});
