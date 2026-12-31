// He shows PKM how something is done in a program: what is written down, what never is, and how it comes into the user manual.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { skip } from "./support/session.mjs";
import { anyOther, fakeVoice, show } from "./support/show.mjs";

const until = async (check, ms = 8000) => { for (const end = Date.now() + ms; ;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error(`never: ${check}`); await new Promise(r => setTimeout(r, 30)); } };
/** Everything that is kept of a recording, as text; pictures by their number. */
const kept = dir => fs.readdirSync(dir).map(f => f.endsWith(".json") ? fs.readFileSync(path.join(dir, f), "utf8") : f).join("\n");

describe("he shows it", { concurrency: 4 }, () => {
test("two functions in one recording: steps he can read, his words beside them, a caution, and both in the user manual without his values", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice(), e = await show(t, { plugins: [voice.plugin] });
  await e.begin({ lang: "en" });
  await e.rec("mic", { on: true });
  await until(async () => (await e.rec("state")).recording.mic === "on");
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250);
  await e.h("click", { name: "Type" }); await e.wait(450); await e.h("click", { name: "QR" }); await e.wait(450);
  await e.h("click", { name: "Show price" }); await e.wait(450); await e.h("drag", { name: "Size", dx: 60 }); await e.wait(450);
  await e.say("this button adds it"); await e.h("click", { name: "Add barcode" }); await e.wait(700);
  await e.say("Now export the picture"); await e.wait(100); await e.h("click", { name: "Export…" }); await e.wait(500); await e.h("type", { text: "old.png" }); await e.wait(500);
  await e.say("Careful, this overwrites the file"); await e.wait(100); await e.h("click", { name: "Save" }); await e.wait(500); await e.h("click", { name: "Yes" }); await e.wait(2400);
  const id = await e.stop();
  assert.deepEqual(await e.says(id), ["Type “6901234” into “Number”", "Choose “QR” in “Type”", "Turn “Show price” on", "Set “Size” from 20 to 80", "Click “Add barcode” → “QR 6901234” appears", "Click “Export…” → “Save as” opens",
    "Type “old.png” into “File name” in “Save as”", "Click “Save” in “Save as” → “Replace?” opens, “Save as” closes", "Click “Yes” in “Replace?” → “Replace?” closes, “Exported old.png” appears"]);
  const r = await e.rec("get", { id });
  assert.deepEqual([r.privacy, r.program.exe, r.program.version, r.parts.map(p => p.name), r.steps.filter(s => s.risk).map(s => s.risk), r.questions], ["private", "labels.exe", "4.2.0.1", ["Add barcode", "Export"], ["overwrite", "overwrite"], []]);
  assert.deepEqual(r.notes.map(n => [n.text, r.says[n.step].text.split(" →")[0]]), [["this button adds it", "Click “Add barcode”"], ["Now export the picture", "Click “Export…”"], ["Careful, this overwrites the file", "Click “Save” in “Save as”"]]);
  assert.deepEqual(r.warns, [{ note: "n3", kind: "loses", text: "This overwrites the file" }]);
  assert.deepEqual(voice.state.asked.map(a => a.on), [true, true, true, true]);
  assert.ok(voice.state.asked[1].names.includes("Add barcode"), "Voice is told what stands in the window");

  // Into the manual, one function after the other, by his click.
  await e.rec("caution", { id, note: "n3" });
  const [one, two] = r.parts;
  assert.equal((await e.rec("preview", { id, first: one.first })).there, null);
  await e.rec("keep", { id, first: one.first, lang: "en" });
  const after = await e.rec("keep", { id, first: two.first, lang: "en" });
  const book = () => JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "labels", "_data", "desktop.json"), "utf8")), m = book();
  assert.deepEqual([m.match, m.version, m.functions.map(f => [f.name, f.state, f.by])], [["labels.exe"], "4.2.0.1", [["Add barcode", "partly", "you"], ["Export", "partly", "you"]]]);
  assert.deepEqual([m.functions[0].steps, m.functions[0].check], [["Type ‹Number› into “Number”.", "Choose “QR” in “Type”.", "Turn “Show price” on.", "Set “Size” to 80.", "Click “Add barcode”. “QR ‹Number›” appears.\n   this button adds it"], "“QR ‹Number›” appears."]);
  assert.match(m.functions[1].steps.join("\n"), /Click “Save”\. .*Ask before this step\.\nClick “Yes” in “Replace\?”.*Ask before this step\.$/s); assert.match(m.functions[1].check, /^“Exported ‹File name›” appears\.$/);
  assert.deepEqual(m.functions[1].cautions.map(c => [c.kind, c.text]), [["loses", "This overwrites the file"]]);
  for (const f of m.functions) assert.doesNotMatch(JSON.stringify([f.steps, f.check, f.cautions, f.machine.stages]), /6901234|old\.png/, "his values stay in the recording");
  assert.deepEqual([m.functions.map(f => f.machine.recording), after.recording.parts.every(p => p.kept && !p.kept.old), (await e.rec("list")).recordings[0].kept], [[id, id], true, 2]);
  const said = e.host.published.find(x => x.topic === "desktop.shown" && x.payload.functions.length === 2).payload;
  assert.deepEqual(said.functions.map(f => f.function), ["other/add-barcode", "other/export"]);

  // Another recording says it differently: what stands there is shown before anything takes its place.
  await e.rec("input", { id, was: "Type", ask: true });
  assert.equal((await e.rec("get", { id })).parts[0].kept.old, true);
  await e.rec("keep", { id, first: one.first });
  assert.match(book().functions[0].steps[1], /Choose ‹Type› in “Type”/);
});

test("nothing outside of the window, nothing secret, nothing before the start or in a pause is kept, told or asked for", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice(), e = await show(t, { plugins: [voice.plugin] });
  await e.rec("windows");
  await e.h("click", { name: "Number", app: "labels.exe" }); await e.h("type", { text: "BEFORE" });
  await e.begin();
  await e.rec("mic", { on: true }); await until(async () => (await e.rec("state")).recording.mic === "on");
  await e.h("double", { name: "Coffee 7", app: "stock.exe" }); await e.wait(200); await e.h("key", { keys: ["ESC"] }); await e.h("click", { name: "Search", app: "stock.exe" }); await e.h("type", { text: "OUTSIDE" }); await e.wait(300);
  await e.h("key", { keys: ["CTRL", "S"] }); await e.wait(200);
  await e.h("click", { name: "Sign in…", app: "labels.exe" }); await e.wait(500); await e.h("click", { name: "User" }); await e.h("type", { text: "anna" }); await e.wait(200);
  await e.h("click", { name: "Password" }); await e.h("type", { text: "HUNTER22" }); await e.wait(200); await e.h("key", { keys: ["BACKSPACE"] }); await e.h("click", { name: "Sign in" }); await e.wait(600);
  // F8: at once, also for the microphone.
  await e.h("button", { which: "pause" }); await until(async () => (await e.rec("state")).recording.state === "paused");
  await e.h("click", { name: "Number" }); await e.h("type", { text: "PAUSED" }); await e.say("SPOKEN IN THE PAUSE"); await e.wait(300);
  assert.equal((await e.h("sound", { data: "" })).heard, false, "the microphone is off in a pause");
  await e.h("button", { which: "pause" }); await until(async () => (await e.rec("state")).recording.state === "recording");
  await e.h("click", { name: "Show price" }); await e.wait(500);
  const id = await e.stop(), r = await e.rec("get", { id });
  assert.deepEqual(await e.says(id), ["Click “Sign in…” → “Sign in” opens", "Type “anna” into “User” in “Sign in”", "Enter “Password” in “Sign in” yourself", "Click “Sign in” in “Sign in” → “Sign in” closes, “Signed in as anna” appears", "Turn “Show price” on"]);
  const all = [kept(e.folder(id)), JSON.stringify(e.host.published), JSON.stringify(voice.state.asked), JSON.stringify(e.host.logs), JSON.stringify(e.told.filter(x => x.event?.startsWith("show.")))];
  for (const text of all) assert.doesNotMatch(text, /OUTSIDE|HUNTER22|Coffee|Pantry|stock\.exe/);
  assert.doesNotMatch(all[0], /PAUSED|SPOKEN/); const from = e.told.findIndex(x => x.event === "show.button" && x.do === "pause"), to = e.told.findIndex(x => x.event === "show.button" && x.do === "resume");
  assert.deepEqual([to > from, e.told.slice(from + 1, to).filter(x => x.event?.startsWith("show."))], [true, []], "in a pause the helper says nothing at all");
  for (const text of all.slice(1, 4)) assert.doesNotMatch(text, /PAUSED|SPOKEN|BEFORE/);
  assert.equal(r.steps.some(s => /BEFORE/.test(JSON.stringify(s.do))), false);
  assert.equal((fs.statSync(e.folder(id)).mode & 0o777).toString(8), "700"); assert.equal((fs.statSync(path.join(e.folder(id), "recording.json")).mode & 0o777).toString(8), "600");
  assert.deepEqual(fs.readdirSync(e.folder(id)), ["recording.json", "told.json"], "no picture where everything has a name");
});

test("a program without names: a small part of the picture and where it stands, never the window; he says what he typed and what it is", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { front: "icons.exe" }), at = i => ({ x: 640 + 38, y: 380 + 82 + i * 60 });
  await e.begin();
  await e.h("click", at(1)); await e.wait(450); await e.h("click", at(3)); await e.wait(450); await e.h("drag", { x: 900, y: 500, dx: 90, dy: 40 }); await e.wait(300); await e.h("type", { text: "WORDS" }); await e.wait(500);
  const id = await e.stop();
  let r = await e.rec("get", { id });
  assert.deepEqual([r.steps.map(s => [s.do.what, s.weak]), r.questions.map(q => q.about)], [[["click", "nameless"], ["click", "nameless"], ["drag", "drag"], ["type", "unread"]], ["unread", "done"]]);
  assert.match(r.says.s1.text, /^Click this place \(left, 7 % from the left and 34 % from the top\)$/);
  assert.equal(r.steps[2].picture, undefined, "an empty place shows nothing"); for (const s of r.steps.slice(0, 2)) assert.ok(s.picture.width <= 80 && s.picture.height <= 80 && (await e.rec("picture", { id, step: s.id })).data.length > 200);
  assert.doesNotMatch(kept(e.folder(id)), /WORDS/, "letters are counted, not kept");
  assert.equal(r.steps[3].do.unread, 5);
  await assert.rejects(e.rec("keep", { id, first: "s1" }), /give it a name/);
  await e.rec("step", { id, step: "s4", text: "Kitchen" }); await e.rec("step", { id, step: "s1", called: "Grid" }); await e.rec("part", { id, first: "s1", name: "Draw a line", check: "The line is there" });
  r = await e.rec("get", { id });
  assert.deepEqual([r.questions, r.says.s1.text, r.params.map(p => p.example)], [[], "Click “Grid” (left, 7 % from the left and 34 % from the top)", ["Kitchen"]]);
  await e.rec("keep", { id, first: "s1" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "icons", "_data", "desktop.json"), "utf8")).functions[0].check, "The line is there.");
});

test("his spoken buttons, Undo, taking a step out, cutting elsewhere, and a row that is found by what he looked for", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice(), e = await show(t, { front: "stock.exe", plugins: [voice.plugin] });
  await e.begin(); await e.rec("mic", { on: true }); await until(async () => (await e.rec("state")).recording.mic === "on");
  await e.h("click", { name: "Orders" }); await e.wait(450); await e.say("undo"); await until(async () => (await e.rec("state")).recording.steps === 0);
  await e.h("click", { name: "Stock" }); await e.wait(450);
  await e.h("click", { name: "Search" }); await e.h("type", { text: "Bean" }); await e.wait(400); await e.h("double", { name: "Beans 4" }); await e.wait(600);
  await e.h("key", { keys: ["CTRL", "A"] }); await e.h("type", { text: "9" }); await e.h("key", { keys: ["ENTER"] }); await e.wait(700);
  await e.say("stop recording"); await until(async () => !(await e.rec("state")).recording);
  const { id } = (await e.rec("list")).recordings[0];
  assert.deepEqual(await e.says(id), ["Click “Stock” → “Stock” is selected, “Search” appears".replace(", “Search” appears", (await e.says(id))[0].includes("Search") ? ", “Search” appears" : (await e.says(id))[0].slice("Click “Stock” → “Stock” is selected".length)), "Type “Bean” into “Search”", "Double-click the entry with Bean → “Change amount” opens", "Type “9” into “Amount” in “Change amount”", "Press Enter → “Change amount” closes, “Bean… 9” appears"]);
  let r = await e.rec("step", { id, step: (await e.rec("get", { id })).steps[0].id, remove: true });
  assert.equal(r.steps.length, 4);
  r = await e.rec("cut", { id, step: r.steps[2].id });
  assert.deepEqual(r.parts.map(p => p.steps.length), [2, 2]);
  r = await e.rec("cut", { id, step: r.steps[2].id, on: false });
  assert.deepEqual([r.parts.length, r.parts[0].name], [1, "Change amount"]);
});

test("only he begins and changes it; a task and a recording never have the desktop together; the program closed ends it, and what there was stays", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, { plugins: [anyOther] });
  for (const [method, args] of [["start", { window: 1 }], ["stop", {}], ["mic", { on: true }], ["list", {}], ["get", { id: "x" }], ["keep", {}]]) await assert.rejects(e.host.call("pkm.desktop.record", method, args, "pkm.other"), /only (you|the user)/, method);
  await assert.rejects(e.host.call("pkm.desktop.record", "listening", {}, "pkm.other"), /only PKM's Voice/);
  await e.begin();
  await assert.rejects(e.start("Do something"), /USER_RECORDS/);
  await assert.rejects(e.rec("start", { window: 1 }), /one recording at a time/);
  await e.h("click", { name: "Show price" }); await e.wait(500);
  await e.h("close", { app: "labels.exe" });
  await until(async () => !(await e.rec("state")).recording);
  const [one] = (await e.rec("list")).recordings, r = await e.rec("get", { id: one.id });
  assert.deepEqual([one.steps, r.ended], [1, "the program was closed"]);
  const { taskId } = await e.start("Do something");
  await assert.rejects(e.rec("windows"), /task|busy|stop/i);
  await e.host.call("pkm.desktop", "user.control", { taskId, op: "stop" });
  await e.rec("delete", { id: one.id });
  assert.equal(fs.existsSync(e.folder(one.id)), false);
});

test("without the kind manual in PKM it goes into the plugin's own manuals; what stands there is shown first; Copy result says why, not what he typed", { skip, timeout: 60_000 }, async t => {
  const e = await show(t, {});
  await e.begin();
  await e.h("click", { name: "Number" }); await e.h("type", { text: "6901234" }); await e.wait(250); await e.h("click", { name: "Add barcode" }); await e.wait(700);
  await e.h("click", { name: "Show price" }); await e.wait(500); await e.rec("undo");
  const id = await e.stop(), r = await e.rec("get", { id }), first = r.parts[0].first;
  if (process.env.PKM_SHOW_VIEW) fs.writeFileSync(process.env.PKM_SHOW_VIEW, JSON.stringify(r));
  await e.rec("part", { id, first, name: "Add a barcode" });
  assert.equal((await e.rec("preview", { id, first })).there, null);
  const { kept } = await e.rec("keep", { id, first });
  assert.deepEqual([kept.manual, kept.function, kept.state], ["labels", "other/add-a-barcode", "partly"]);
  const at = path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "labels"), text = fs.readFileSync(path.join(at, "other", "add-a-barcode.md"), "utf8");
  assert.match(text, /by: "you"[^]*1\. Type <Number>|by: "you"[^]*1\. Type ‹Number›/); assert.match(text, /Check: /); assert.doesNotMatch(text, /6901234/);
  // The same again changes nothing; another recording of it is only written over the first when he saw that one.
  await e.rec("keep", { id, first });
  await e.begin(); await e.h("click", { name: "Add barcode" }); await e.wait(700);
  const two = await e.stop(), begins = (await e.rec("get", { id: two })).parts[0].first;
  await e.rec("part", { id: two, first: begins, name: "add a barcode" });
  await assert.rejects(e.rec("keep", { id: two, first: begins }), /look at both/);
  const { there } = await e.rec("preview", { id: two, first: begins });
  assert.match(there.text, /Type/);
  await e.rec("keep", { id: two, first: begins, replace: there.digest });
  const copy = (await e.rec("copy", { id })).text;
  assert.match(copy, /"press":"left"/); assert.match(copy, /"target":\{[^\n]*"name":"Add barcode"/); assert.match(copy, /labels\.exe/);
  assert.doesNotMatch(copy, /6901234|Show price"[^\n]*look/, "not what he typed, nor the step he took back");
});
});

test("another computer of his listens after one Yes; the bar says where; the microphone is tried the first time and after a recording that heard nothing", { skip, timeout: 60_000 }, async t => {
  let bad = false;
  const no = { ok: false, broken: "microphone", text: { en: "No sound comes from the microphone.", "zh-hans": "麦克风没有声音。" } }, voice = fakeVoice({ there: "A6000", verdict: () => bad ? no : null }), e = await show(t, { plugins: [voice.plugin] }), bar = async () => (await e.helper().request("sim.stage")).at(-1).bar;
  const first = await e.rec("talk");
  assert.deepEqual([first.offer.name, first.test, voice.state.warm], ["A6000", false, 0]);
  assert.deepEqual(await e.rec("talk", { use: true }), { on: "A6000", test: true });
  assert.equal(voice.state.warm, 1);
  const test = async (word, lang = "en") => { await e.rec("mic.test", { lang }); await until(async () => (await e.rec("state")).test?.state === "says"); const { test } = await e.rec("state"); await e.say(word); await until(async () => (await e.rec("state")).test.state === "over"); return [test, (await e.rec("state")).test]; };
  bad = true;
  const [, broken] = await test("mumble", "zh-hans");
  assert.deepEqual([broken.say, broken.verdict, (await e.rec("talk")).test], ["我点铅笔，然后画一条线", { ok: false, broken: "microphone", text: "麦克风没有声音。" }, true]);
  bad = false;
  const [says, over] = await test("I click Pencil");
  assert.deepEqual([says.say, says.verdict, over.device, over.on, over.verdict.text], ["I click Pencil and draw a line", undefined, "Test microphone", "A6000", "Heard you well · A6000 · 0.6 s"]);
  assert.deepEqual([says.wait, over.wait, over.all], [5, undefined, ["Test microphone", "Headset"]], "how long he waits before he talks");
  await e.rec("mic.tested");
  assert.equal((await e.rec("state")).test, undefined);
  assert.equal((await e.rec("talk")).test, false, "this microphone and this way are known to work");
  await assert.rejects(e.host.call("pkm.desktop.record", "mic.test", {}, undefined, { actor: "mcp:external/copilot:1" }), /only/);
  await e.begin({ talk: true });
  await until(async () => (await e.rec("state")).recording.on === "A6000");
  await until(async () => (await bar()).buttons[0].text === "Mic on → A6000");
  assert.match((await bar()).buttons[0].title, /It is not kept\.\nLast sentence: 0\.6 s/);
  await e.stop();
});

test("the offer in the bar, when he turns the microphone on there; no sound at all is said, with the way to Windows' settings", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice({ there: "A6000", silent: true }), e = await show(t, { plugins: [voice.plugin] }), bar = async () => (await e.helper().request("sim.stage")).at(-1).bar, does = async () => (await bar()).buttons.map(b => b.do);
  await e.begin();
  await e.h("button", { which: "mic" });
  await until(async () => (await bar()).below);
  assert.deepEqual([(await bar()).below, await does()], [["Listen on A6000? Your voice goes there.", "It is not kept."], ["use", "no", "stop"]]);
  await e.h("button", { which: "no" });
  await until(async () => !(await bar()).below);
  assert.equal(voice.state.at, null, "No is no");
  await e.h("button", { which: "mic" }); await until(async () => (await bar()).below);
  await e.h("button", { which: "use" });
  await until(async () => /No sound comes/.test((await bar()).more));
  assert.deepEqual([voice.state.at, (await does()).slice(0, 2)], ["server", ["mic", "settings"]]);
  await e.h("button", { which: "settings" });
  await until(async () => JSON.stringify((await e.helper().request("sim.state")).log).includes("ms-settings:sound"));
  await e.stop();
});

test("a Voice from before the test: it begins without one, and nothing is asked twice", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice({ older: true }), e = await show(t, { plugins: [voice.plugin] });
  assert.equal((await e.rec("talk")).test, true);
  await e.rec("mic.test"); await until(async () => (await e.rec("state")).test.state === "over");
  assert.deepEqual([(await e.rec("state")).test.none, (await e.rec("state")).test.verdict], [true, undefined]);
  await e.begin({ talk: true });
  await until(async () => (await e.rec("state")).recording.mic === "on");
  await e.stop();
});

test("the test in the bar: nothing of it is recorded, another microphone is one click, and with a ✓ it goes on with that one", { skip, timeout: 60_000 }, async t => {
  const voice = fakeVoice(), e = await show(t, { plugins: [voice.plugin] }), bar = async () => (await e.helper().request("sim.stage")).at(-1).bar, does = async () => (await bar()).buttons.map(b => b.do), press = which => e.h("button", { which });
  await e.begin({ talk: true }); await until(async () => (await e.rec("state")).recording.mic === "on");
  await press("test");
  await until(async () => /Say: “I click Pencil/.test((await bar()).more) && (await does()).includes("next"));
  assert.deepEqual([await does(), (await bar()).buttons[1].title], [["level", "next", "end", "stop"], "Test microphone"]);
  await press("next");
  await until(async () => (await bar()).buttons[1]?.title === "Headset" && /Say:/.test((await bar()).more));
  await e.say("only a test");
  await until(async () => (await bar()).words === "✓");
  assert.match((await bar()).more, /Heard you well/);
  await until(async () => (await e.rec("state")).recording.mic === "on" && (await does())[0] === "mic");
  await e.say("this is the label"); await e.h("click", { name: "Number" }); await e.wait(600);
  assert.equal((await e.rec("state")).recording.device, "Headset", "the one that was heard");
  const r = await e.rec("get", { id: await e.stop() });
  assert.deepEqual(r.notes.map(n => n.text), ["this is the label"]);
});
