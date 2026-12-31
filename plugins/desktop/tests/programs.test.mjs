// Which program is meant: Windows' own list, found while he types, his own names, and a question where it is not sure.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { akin, findPrograms as search, meantProgram as meant } from "../dist/index.js";
import { show } from "./support/show.mjs";
import { setup, skip } from "./support/session.mjs";
import { DRAG, key, patient, text } from "./support/learn.mjs";

const p = (name, exe, more = {}) => ({ id: more.path || `${name}!App`, name, exe, path: "", store: true, ...more });
const FEW = [p("画图", "mspaint.exe", { id: "Microsoft.Paint_8wekyb3d8bbwe!App" }), p("计算器", "CalculatorApp.exe", { id: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App" }), p("Visual Studio Code", "Code.exe", { never: "blocked" }), p("Label Maker", "labels.exe", { path: "C:\\Labels\\labels.exe", store: false, window: 7, title: "Label Maker - sample.lbl" }),
  p("Label Maker", "labels.exe", { id: "old", path: "D:\\old\\labels.exe", store: false }), p("Photos", "Photos.exe", { manual: { app: "photos", proven: 9, of: 34 }, names: ["Bilder"] })];
const digest = (steps, check) => createHash("sha256").update([...steps, check].join("\n").replace(/\s+/g, " ").trim()).digest("base64url").slice(0, 16);
const names = l => l.map(x => `${x.name}|${x.exe}`), MANY = [...FEW, ...Array.from({ length: 200 }, (_, i) => p(`Tool ${i}`, `tool${i}.exe`))];

test("found by any of its names, also with a slip of the finger; open ones first, then what has a manual", () => {
  for (const q of ["画", "画图", "paint", "mspaint", "mspaint.exe", "piant"]) assert.equal(search(MANY, q)[0].exe, "mspaint.exe", q);
  for (const q of ["calc", "calculator", "计算", "Calculater"]) assert.equal(search(MANY, q)[0].exe, "CalculatorApp.exe", q);
  assert.equal(search(MANY, "bilder")[0].exe, "Photos.exe"); assert.equal(search(MANY, "vsc")[0].exe, "Code.exe");
  assert.deepEqual(names(search(FEW, "")), ["Label Maker|labels.exe", "Photos|Photos.exe", ...names(search(FEW, "").slice(2))]);
  assert.deepEqual([search(FEW, "").length, search(MANY, "qqqq").length, search(MANY, "tool 19")[0].name], [6, 0, "Tool 19"]);
  const at = Date.now(); for (let i = 0; i < 20; i++) search(MANY, "calculater"); assert.ok(Date.now() - at < 1500, "quick enough to follow his fingers");
});
test("only what is exactly the name of one program is taken; anything else is asked, never guessed", () => {
  assert.equal(meant(FEW, "画图").program.exe, "mspaint.exe"); assert.equal(meant(FEW, "label maker").program.window, 7);
  assert.deepEqual([meant(FEW, "Paint").program, names(meant(FEW, "Paint").ask)], [undefined, ["画图|mspaint.exe"]]);
  assert.equal(meant(FEW, "BILDER").program.exe, "Photos.exe", "his own name");
  assert.deepEqual(meant(FEW, "Photoshop").ask.length < 2, true); assert.deepEqual(meant(FEW, "zzz").ask, []);
  // A file name is what it says, also when Windows' list has no such program.
  assert.deepEqual([meant(FEW, "C:\\x\\Foo.exe").program.exe, meant(FEW, "calc.exe").program.id], ["foo.exe", ""]);
  const two = [p("Mail", "a.exe"), p("Mail", "b.exe")];
  assert.deepEqual([meant(two, "Mail").program, meant(two, "Mail").ask.length], [undefined, 2], "the same name twice");
  assert.equal(meant(FEW, "visual studio").ask.length, 0, "what PKM never works in is not offered");
});

const USER = { actor: "user:local", userAction: true };
test("a name in a task that is not exact is asked once on his screen; his Yes makes it a name of that program, and the card says the real one", { skip, timeout: 60_000 }, async t => {
  const e = await setup(t, []), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), list = [{ id: "Microsoft.Paint_8wekyb3d8bbwe!App", name: "画图", exe: "mspaint.exe", store: true }, { id: "x", name: "Painter Pro", exe: "painter.exe", path: "C:\\P\\painter.exe" }];
  const cards = async () => JSON.stringify((await e.helper().request("sim.state")).overlay), wait = async (check, what) => { for (const end = Date.now() + 8000; ;) { const v = await check().catch(() => null); if (v) return v; if (Date.now() > end) { console.log(await cards(), JSON.stringify((await e.host.call("pkm.desktop", "tasks.list")).tasks[0])); throw new Error(`never: ${what}`); }; await new Promise(r => setTimeout(r, 30)); } };
  const begin = async apps => { const old = e.helper(), started = e.start("Draw", { apps, hands: true }); await wait(async () => e.helper() !== old, "helper"); return (await started).taskId; };
  // The list of the first task is that of the simulated computer until the scene is set; so it is set by the chooser before.
  await call("programs.find", { q: "" }); await e.helper().request("sim.scene", { show: "programs", programs: list }); await call("programs.fresh");
  const found = await call("programs.find", { q: "pain" });
  assert.deepEqual(found.programs.map(x => x.name), ["Painter Pro", "画图"]);
  assert.ok((await call("programs.icon", { id: "x" })).data.length > 50); assert.equal((await call("programs.icon", { id: "NoIcon" })).data, null);
  const id = await begin(["Paint"]);
  await wait(async () => /Which program is “Paint”/.test(await cards()), "the question");
  assert.equal((await e.task(id)).state, "needs-grant");
  assert.match(await cards(), /Painter Pro/); assert.doesNotMatch(await cards(), /Apps: only/, "nothing is allowed yet");
  await e.helper().request("sim.physical", { kind: "card", card: "which", button: "option:program:1" }); await e.click("which", "yes");
  await wait(async () => /Apps: only Paint \(mspaint\.exe\)/.test(await cards()), "the card with the real program");
  await e.click("grant", "deny"); await e.until(id, x => x.state === "denied");
  // From now on it is known; it stands in the manual of that program, and another program gets it only when he says so.
  const m = JSON.parse(fs.readFileSync(path.join(e.host.dataDir("pkm.desktop"), "user-manuals", "mspaint", "_data", "desktop.json"), "utf8"));
  assert.deepEqual([m.name, m.data.names, m.data.program.id, m.functions], ["画图", ["Paint"], list[0].id, []]);
  const again = await begin(["paint"]);
  await wait(async () => /Apps: only Paint \(mspaint\.exe\)/.test(await cards()), "no second question"); await e.click("grant", "deny"); await e.until(again, x => x.state === "denied");
  await assert.rejects(call("programs.named", { program: { id: "x" }, name: "Paint" }), /already/);
  await call("programs.named", { program: { id: "x" }, name: "Paint", move: true });
  const { manuals } = await call("learn.get");
  assert.deepEqual(Object.fromEntries(manuals.map(x => [x.app, x.names])), { mspaint: [], painter: ["Paint"] });
  await call("programs.names", { app: "painter", names: ["Mal", " mal ", "P"] });
  assert.deepEqual((await call("learn.get")).manuals.find(x => x.app === "painter").names, ["mal", "P"]);
  // Nothing like it: said, not guessed.
  const none = await begin(["Kalender"]);
  assert.match((await e.until(none, x => x.state === "failed")).reason, /No program called “Kalender”/);
  for (const actor of ["mcp:external", "agent:x"]) await assert.rejects(e.host.call("pkm.desktop", "programs.find", { q: "" }, undefined, { actor }), /./, "the list is only for his page");
});

test("what he wants to show is not open: PKM starts it by its entry in Windows' list, once; one that is open is taken as it is", { skip, timeout: 60_000 }, async t => {
  const e = await show(t), entry = "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", windows = async () => (await e.rec("windows")).windows.filter(w => w.app === "CalculatorApp.exe");
  assert.equal((await windows()).length, 0);
  const { windows: its, unsure } = await e.rec("open", { program: { id: entry } });
  assert.deepEqual([its.map(w => w.app), unsure], [["CalculatorApp.exe"], undefined]);
  assert.deepEqual((await e.rec("open", { program: { id: entry } })).windows.map(w => w.id), [its[0].id], "not a second one");
  await e.rec("start", { window: its[0].id });
  assert.equal((await e.rec("state")).recording.state, "recording");
  await e.rec("stop");
  // Not a word, not what the settings forbid, and nobody but he.
  await assert.rejects(e.rec("open", { program: { id: "Calculator" } }), /not there any more/);
  await assert.rejects(e.rec("open", { program: { id: "Microsoft.Windows.RegistryEditor" } }), /does not work in/);
  await assert.rejects(e.host.call("pkm.desktop.record", "open", { program: { id: entry } }, undefined, { actor: "mcp:external/copilot:1" }), /only/);
});

test("a manual is of one real program: by its place, not by a file name alone; gone from there it is said, never another one taken", { skip, timeout: 60_000 }, async t => {
  const list = (e, programs) => e.helper().request("sim.scene", { show: "programs", programs }), old = { id: "D:\\old\\labels.exe", name: "Label Maker", exe: "labels.exe", path: "D:\\old\\labels.exe" }, other = { id: "C:\\Labels\\labels.exe", name: "Labels", exe: "labels.exe", path: "C:\\Labels\\labels.exe" }, USER = { actor: "user:local", userAction: true };
  const e = await show(t), dir = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/labels/_data"), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER);
  fs.mkdirSync(dir, { recursive: true });
  const write = data => fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify({ app: "labels", name: "Label Maker", match: ["labels.exe"], at: 1, about: "", cautions: [], functions: [], data })), saved = () => JSON.parse(fs.readFileSync(path.join(dir, "desktop.json"), "utf8")).data.program;
  await call("programs.find", { q: "" });
  await list(e, [old]); await call("programs.fresh"); write({});
  // One program has that file name: it is that one. After that its place counts.
  assert.equal((await call("programs.mine")).labels.gone, undefined);
  assert.deepEqual([saved().id, saved().path], [old.id, old.path]);
  await list(e, [other]); await call("programs.fresh"); write({ program: { id: "D:\\missing\\labels.exe", exe: "labels.exe", path: "D:\\missing\\labels.exe" } });
  const { labels } = await call("programs.mine");
  assert.equal(labels.gone, true);
  assert.equal((await call("programs.find", { q: "Labels" })).programs.find(p => p.id === other.id).manual, undefined, "another program of the same file name has no manual");
  await assert.rejects(e.host.call("pkm.desktop", "programs.bind", { app: "labels", program: { id: other.id } }, undefined, { actor: "mcp:external/copilot:1" }), /only/);
  await call("programs.bind", { app: "labels", program: { id: other.id } });
  assert.deepEqual([saved().id, (await call("programs.mine")).labels.gone], [other.id, undefined]);
  // One that he picked as a file has no entry in Windows' list: it counts as long as the file is there.
  await list(e, []); await call("programs.fresh"); write({ program: { id: old.id, exe: "labels.exe", path: old.path } });
  assert.equal((await call("programs.mine")).labels.gone, undefined);
  // Its icon stays on this computer: asked for once.
  const data = (await call("programs.icon", { id: old.id })).data;
  assert.ok(data.startsWith("iVBOR") && fs.readdirSync(path.join(e.host.dataDir("pkm.desktop"), "icons")).length === 1);
});

test("no program was named: the bar has the icon of the one it works in, on one screen too", { skip, timeout: 60_000 }, async t => {
  let go; const holds = new Promise(r => { go = r; }), e = await setup(t, [async () => { await holds; return "done"; }]), list = async () => { await e.host.call("pkm.desktop", "programs.find", { q: "" }, undefined, USER); };
  await list(); await e.helper().request("sim.scene", { show: "programs", programs: [{ id: "Mail!App", name: "Mail", exe: "OUTLOOK.EXE" }] }); await e.host.call("pkm.desktop", "programs.fresh", {}, undefined, USER); await list();
  const { taskId } = await e.start("Write a line");
  await e.click("grant", "allow");
  const shows = async () => { const s = await e.helper().request("sim.state"), i = await e.helper().request("sim.ink"); return { icon: s.overlay.panel?.icon, logo: i.panel?.ink.find(x => x?.is === "logo"), look: s.overlay.where?.look }; };
  let last; for (const end = Date.now() + 8000; Date.now() < end && !(last = await shows()).logo;) await new Promise(r => setTimeout(r, 100));
  go();
  assert.deepEqual([last.icon, last.look, last.logo?.at], ["Mail!App", "Float", [26, 10, 20, 20]]);
  await e.until(taskId, x => ["done", "failed", "stopped"].includes(x.state));
});

test("a portable program by its path or its folder: the one with windows and the folder's name; another place of a known one is asked, and its manual goes with it", { skip, timeout: 60_000 }, async t => {
  const e = await show(t), USER = { actor: "user:local", userAction: true }, call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), find = async q => { const r = await call("programs.find", { q }); return { ...r, programs: r.programs.map(p => [p.name, p.inside ?? "", p.other ?? ""]) }; };
  await call("programs.find", { q: "" });
  const bin = [...Array.from({ length: 60 }, (_, i) => [`bin\\tool${i}.exe`, 90_000, false]), ["bin\\freecadcmd.exe", 80_000, false], ["bin\\freecad.exe", 200_000, true], ["bin\\pythonw.exe", 100_000, true], ["bin\\QtWebEngineProcess.exe", 700_000, true]];
  await e.helper().request("sim.scene", { show: "folders", folders: { "C:\\T\\FreeCAD_26.3-Windows-x86_64": bin, "C:\\T\\FreeCAD_1.0.2": bin, "D:\\tools": [["a.exe", 5, true], ["b.exe", 9, true]], "D:\\empty": [] } });
  assert.deepEqual((await find('"C:\\T\\FreeCAD_26.3-Windows-x86_64"')).programs, [["freecad", "bin\\freecad.exe", ""]]);
  assert.deepEqual((await find("C:/T/FreeCAD_26.3-Windows-x86_64/bin/freecad.exe")).programs.map(p => p[0]), ["freecad"]);
  assert.deepEqual((await find("D:\\tools\\")).programs.map(p => p[1]), ["b.exe", "a.exe"]);
  assert.deepEqual(await find("D:\\empty"), { programs: [], more: 0, path: "D:\\empty" });
  assert.deepEqual((await find("C:\\missing\\x.exe")).programs, []);
  // One he learned in the older folder: the new one is asked about, never taken by itself.
  const old = "C:\\T\\FreeCAD_1.0.2\\bin\\freecad.exe", now = "C:\\T\\FreeCAD_26.3-Windows-x86_64\\bin\\freecad.exe", dir = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/freecad/_data"), kept = () => JSON.parse(fs.readFileSync(path.join(dir, "desktop.json"), "utf8")).data;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify({ app: "freecad", name: "FreeCAD", match: ["freecad.exe"], at: 1, about: "", cautions: [], version: "1.0.2.0", functions: [{ id: "part/pad", name: "Pad", area: "Part", labels: [], sentence: "", steps: ["Press Pad"], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, state: "proven", proof: { at: 1, version: "1.0.2.0", way: "desktop", saw: "a pad", digest: digest(["Press Pad"], "") } }], data: { program: { id: old, exe: "freecad.exe", path: old }, names: ["CAD"] } }));
  const pad = async () => { const find = n => n.id === "freecad/part/pad" ? n : n.children.map(find).find(Boolean); return find((await call("known.list")).trees.find(r => r.id === "freecad")); };
  assert.equal((await pad()).again, undefined, "proven in this version");
  assert.deepEqual((await find(now)).programs, [["freecad", "", old]]);
  await assert.rejects(call("learn.start", { program: { id: now }, limit: 10 }), /belongs to/);
  await call("programs.bind", { program: { id: now } });
  assert.deepEqual([kept().program.path, kept().names, (await pad()).again], [now, ["CAD"], true], "the version is another one: to be checked again");
  assert.deepEqual((await find(now)).programs, [["freecad", "", ""]]);
  // It is in the list from now on, by his name; and nobody else may say so.
  await call("programs.fresh");
  assert.equal((await call("programs.find", { q: "CAD" })).programs[0].path, now);
  await assert.rejects(e.host.call("pkm.desktop", "programs.find", { q: "C:\\T" }, undefined, { actor: "mcp:external/copilot:1" }), /only/);
});

test("whether a file is called like the program it is", () => {
  for (const [file, ...says] of [["WINWORD.EXE", "Microsoft Word"], ["7zFM.exe", "7-Zip File Manager"], ["FreeCAD_1.1.exe", "FreeCAD"], ["eDrawings.exe", "eDrawings Viewer"], ["putty-x64.exe", "SSH client", "PuTTY suite"], ["Code.exe", "Visual Studio Code"]]) assert.ok(akin(file, ...says), file);
  for (const file of ["Blue House 7.exe", "my viewer.exe", "Pump_v3.exe"]) assert.ok(!akin(file, "eDrawings Viewer", "eDrawings"), file);
});
// A file that packs a viewer with one of his models: what it is called is his.
const PACK = "D:\\Drawings\\Blue Heron 7.exe", SECRET = /blue[\s_.-]*heron/i;
test("a packed viewer is shown as the viewer, uses the manual that is there, and its file name goes to no model, no search and into no manual", { skip, timeout: 60_000 }, async t => {
  const told = [], script = [m => text([{ name: "Turn", area: "View", role: "draw", expect: "Draws where the pointer goes.", steps: [{ press: key(m, "Pencil") }, DRAG], check: { ink: "line" } }])()].map(f => m => { told.push(JSON.stringify(m)); return f(m); });
  const begun = [], e = await setup(t, patient(script), { wrap: l => new Proxy(l, { get: (o, k) => k === "request" ? (op, p, ms) => { if (op === "session.begin") begun.push(p); return o.request(op, p, ms); } : typeof o[k] === "function" ? o[k].bind(o) : o[k] }) }), call = (m, a = {}) => e.host.call("pkm.desktop", m, a, undefined, USER), packs = { show: "packs", file: "Blue Heron 7.exe", app: "mspaint.exe", says: "eDrawings Viewer" };
  await call("programs.find", { q: "" });
  await e.helper().request("sim.scene", packs);
  await e.helper().request("sim.scene", { show: "folders", folders: { "D:\\Drawings": [["Blue Heron 7.exe", 9_000_000, true]] } });
  const books = path.join(e.host.dataDir("pkm.desktop"), "user-manuals"), dir = path.join(books, "edrawings/_data"); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify({ app: "edrawings", name: "eDrawings Viewer", match: ["edrawings.exe"], at: 1, about: "", cautions: [], version: "", functions: [], data: {} }));
  const [p] = (await call("programs.find", { q: PACK })).programs;
  assert.deepEqual([p.name, p.packed, p.book], ["eDrawings Viewer", true, "edrawings"]);
  const old = e.helper(), started = call("learn.start", { program: { id: p.id }, limit: 5 });
  while (e.helper() === old) await new Promise(r => setTimeout(r, 20));
  const { taskId } = await started;
  await e.helper().request("sim.scene", { show: "basics" }); await e.helper().request("sim.scene", packs);
  await e.click("grant", "allow");
  let s; for (const end = Date.now() + 40_000; Date.now() < end;) { s = (await call("learn.get")).session; if (["done", "failed", "stopped"].includes(s.state)) break; await new Promise(r => setTimeout(r, 50)); }
  const log = (await e.helper().request("sim.state")).log ?? [];
  if (process.env.SHOW) console.log(s.state, s.why, log.slice(0, 12), JSON.stringify(s.items.map(i => [i.name, i.state, i.saw])));
  assert.equal(s.state, "done", s.why);
  assert.equal(s.items[0]?.state, "proven", "its window is worked in, though another file shows it");
  assert.ok(told.length && !told.some(m => SECRET.test(m)), "no model hears the name");
  assert.ok(told[0].includes("eDrawings Viewer"));
  assert.ok(begun.some(b => b.hidden?.includes("blue heron 7")), "the helper covers it in pictures");
  assert.ok(!SECRET.test((await call("learn.copy")).text), "nor who gets the copy");
  const files = fs.readdirSync(books, { recursive: true }).map(String);
  assert.deepEqual(fs.readdirSync(books), ["edrawings"]);
  assert.ok(!files.some(f => SECRET.test(f) || /\.(json|md)$/.test(f) && SECRET.test(fs.readFileSync(path.join(books, f), "utf8"))), "nor the manual");
  assert.equal((await e.task(taskId)).state, "done");
});
