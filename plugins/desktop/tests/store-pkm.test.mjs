// The user manuals of this plugin in PKM's Library (store-pkm.ts), with the real Knowledge plugin: what was learned before is carried over once and
// nothing of it is lost; both stores answer the same; what the user writes there counts and stays.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { manualStore as store } from "../dist/index.js";
import { corePlugin, needsPkm, pkmRepo, removeScratch } from "../../../test-support/pkm.mjs";

/** The test host of the PKM that is tested with: its Knowledge needs what its own SDK has. */
const own = pkmRepo && path.join(pkmRepo, "framework/sdk/dist/testing.js"), { createTestHost } = await import(own && fs.existsSync(own) ? pathToFileURL(own).href : "@pkm/sdk/testing");
/** An older PKM has no Library of manuals. */
const skip = needsPkm || (/"pkm\.manuals"/.test(fs.readFileSync(path.join(pkmRepo, "plugins/knowledge/pkm-plugin.json"), "utf8")) ? false : "needs a PKM with pkm.manuals (5.1.62)");

/** Whether this PKM can keep them (5.1.63); before it they stay in the plugin's own data. */
const kinds = !skip && /not explored/i.test(fs.readFileSync(path.join(pkmRepo, "plugins/knowledge/dist/index.js"), "utf8"));

const manifest = JSON.parse(fs.readFileSync(new URL("../pkm-plugin.json", import.meta.url), "utf8")), USER = { actor: "user:local", userAction: true };
/** `library`: whether this PKM keeps user manuals. `as(library)`: the plugin started again, with this PKM or an older one. */
async function open(t, dir, library) {
  let ctx;
  const desktop = { manifest: { schema: "pkm-plugin/v1", id: "pkm.desktop", name: "d", version: "1.0.0", apiVersion: "^1.0", runtime: "node", entry: "x.js", provides: { capabilities: { "test.ctx": 1 } }, requires: manifest.requires }, definition: { capabilities: { "test.ctx": {
    get: (_a, context) => { ctx = context; return {}; }, forget: (a, context) => store.forget(context, a.app).then(() => ({})) } } } };
  const root = path.join(dir, "root"); fs.mkdirSync(root, { recursive: true });
  const host = await createTestHost([...(library ? [await corePlugin("knowledge")] : []), desktop], { "pkm.attention": { set: () => ({}) }, "pkm.model": {}, "pkm.process": {} }, { root });
  t.after(() => host.dispose());
  await host.call("test.ctx", "get", {});
  const own = ctx.dataDir, as = now => { const store = new Proxy(ctx.store, { get: (o, k) => typeof o[k] === "function" ? o[k].bind(o) : o[k] });
    const call = (capability, ...more) => !now && capability === "pkm.manuals" ? Promise.reject(new Error(`no enabled plugin provides capability ${capability}`)) : ctx.call(capability, ...more);
    return new Proxy(ctx, { get: (o, k) => k === "store" ? store : k === "call" ? call : typeof o[k] === "function" ? o[k].bind(o) : o[k] }); };
  return { ctx: as(library), as, host, root, own, page: rel => fs.readFileSync(path.join(root, "manuals", rel), "utf8"), library: (method, args = {}) => host.call("pkm.manuals", method, args, null, USER) };
}
const scratch = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkm-store-")); t.after(() => removeScratch(dir)); return dir; };
const steps = (a, b) => ({ steps: [`Choose “${a}”`, "Drag over the paper"], check: b });
/** What a run of "Learn a program" leaves behind. */
async function learned(ctx) {
  await store.learn(ctx, "mspaint", { name: "Paint", match: ["mspaint.exe"], version: "11.2408.1.0", about: "A program to draw.", cautions: [{ kind: "loses", text: "Save writes over the picture." }], functions: [
    { name: "Draw a free line", area: "Draw", labels: ["画线"], role: "draw", sentence: "Draws where the pointer goes.", ...steps("Pencil", "13 of 13 places have ink"), machine: { plan: { steps: [{ press: "k1" }], check: { ink: "line" } }, elements: [{ name: "Pencil" }], back: "Ctrl+Z, 1 time" }, sources: ["help 2026"], task: "t1" },
    { name: "Choose blue", area: "Colour", sentence: "Draws in blue.", ...steps("Blue", "blue ink"), state: "partly", why: "the ink was red", unknown: ["another palette"], cautions: [{ kind: "asks", text: "Opens a window." }] },
    { name: "Draw text", area: "Draw", sentence: "Writes.", state: "new" }, { name: "Animate", area: "Draw", state: "absent" }] });
  await store.prove(ctx, "mspaint", "draw/draw-a-free-line", { saw: "13 of 13 places on the way have ink", version: "11.2408.1.0", ms: 840 });
  await store.change1(ctx, "mspaint", "draw/draw-a-free-line", f => { f.does = [{ ...f.does[0], runs: 4, ok: 4, ms: 900, last: "ok" }]; });
  await store.setData(ctx, "mspaint", { elements: [{ k: "k1", role: "button", name: "Pencil", group: "Tools" }], tasks: { "draw a line": [{ use: ["draw/draw-a-free-line"] }] } });
}
/** All that somebody can see or use of it; not when it was written. */
const seen = m => m && { app: m.app, name: m.name, match: m.match, version: m.version, about: m.about, cautions: m.cautions, data: m.data, groups: store.groups(m), functions: m.functions.map(({ at: _a, also: _l, stages: _s, proof, ...f }) => ({ ...f, ...(proof ? { proof: { ...proof, digest: undefined } } : {}), again: store.again({ ...f, proof }, m.version) })).sort((a, b) => a.id.localeCompare(b.id)) };

test("an older PKM: the manuals stand in the plugin's own folder, as before", async t => {
  const w = await open(t, scratch(t), false); await learned(w.ctx);
  const m = await store.manual(w.ctx, "mspaint.exe"); assert.deepEqual(m.functions.map(f => [f.id, f.state]), [["draw/draw-a-free-line", "proven"], ["colour/choose-blue", "partly"], ["draw/draw-text", "new"], ["draw/animate", "absent"]]);
  assert.ok(fs.existsSync(path.join(w.own, "user-manuals/mspaint/draw/draw-a-free-line.md"))); assert.ok(!fs.existsSync(path.join(w.root, "manuals")));
});

test("PKM is updated: what was learned is in the Library once, whole; back to the older PKM and forward again loses nothing", { skip }, async t => {
  const now = await open(t, scratch(t), true), old = now.as(false); await learned(old);
  const before = seen(await store.manual(old, "mspaint")), [m] = await store.manuals(now.ctx);
  assert.deepEqual(seen(m), before);
  // In the Library: readable, private, proven on the day it was; what only a program needs stands beside it.
  assert.match(now.page("Paint/manual.md"), /- \[x\] \[Draw a free line\]\(draw\/draw-a-free-line\.md\): Draws where the pointer goes\.\n- \[\?\] Draw text.*\n- \[-\] Animate/);
  assert.match(now.page("Paint/draw/draw-a-free-line.md"), /## Desktop\nWhere: Pencil\n\n1\. Choose “Pencil”\n2\. Drag over the paper\n\nCheck: 13 of 13 places have ink\n\nUndo: Ctrl\+Z\n/); assert.doesNotMatch(now.page("Paint/draw/draw-a-free-line.md"), /press/);
  assert.deepEqual(m.functions.find(f => f.role === "draw").stages.map(s => [s.stage, s.state, s.text]), [["where", "proven", "Pencil"], ["use", "proven", "2"], ["result", "proven", "13 of 13 places have ink"], ["undo", "proven", "Ctrl+Z"]]);
  assert.equal((await now.library("list")).manuals[0].private, true);
  // Once: the user takes a function away there, and it does not come back; the old folder is still there.
  await now.library("remove", { id: "Paint", function: "colour/choose-blue" }); assert.equal((await store.manual(now.as(true), "mspaint")).functions.length, 3);
  assert.ok(fs.existsSync(path.join(now.own, "user-manuals/mspaint/colour/choose-blue.md")));
  // The older PKM for a while: what is learned there comes along, the rest is not said twice.
  await store.learn(now.as(false), "mspaint", { functions: [{ name: "Fill", area: "Draw", ...steps("Fill", "the shape is filled") }] });
  const last = await store.manual(now.as(true), "mspaint"); assert.deepEqual(last.functions.map(f => f.name).sort(), ["Animate", "Draw a free line", "Draw text", "Fill"]); assert.equal(last.functions.find(f => f.name === "Draw a free line").state, "proven");
});

test("both stores answer the same to the same calls", { skip }, async t => {
  const answers = [];
  for (const library of [false, true]) {
    const w = await open(t, scratch(t), library), all = []; await learned(w.ctx); all.push(seen(await store.manual(w.ctx, "mspaint")));
    // Other steps: not proven any more. The same task once more: nothing. Found out: the question leaves. A new version: check again.
    let m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw a free line", area: "Draw", ...steps("Brush", "ink") }] }); assert.equal(m.functions.find(f => f.name === "Draw a free line").state, "partly"); all.push(seen(m));
    m = await store.prove(w.ctx, "mspaint", "draw/draw-a-free-line", { saw: "ink", version: "11.2408.1.0" }); assert.equal(m.functions.find(f => f.name === "Draw a free line").state, "proven"); all.push(seen(m));
    m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Choose blue", area: "Colour", ...steps("Dark blue", "blue ink"), state: "partly", why: undefined, unknown: [] }] }); all.push(seen(m));
    m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw text", area: "Draw", sentence: "Writes.", ...steps("Text", "the text"), task: "t9" }] }); await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw text", area: "Draw", steps: ["wrong"], task: "t9" }] }); all.push(seen(await store.manual(w.ctx, "mspaint")));
    m = await store.learn(w.ctx, "mspaint", { version: "11.2510.1.0", functions: [{ name: "Newest", area: "Draw", ...steps("New", "new") }] }); assert.equal(m.functions.at(-1).name, "Newest", "the last one learned is the last one"); all.push(seen(m));
    assert.equal(store.again(m.functions.find(f => f.name === "Draw a free line"), m.version), true);
    // His cautions: of a function, an area, the program; changed, taken away. His names for the program.
    await store.careIs(w.ctx, "mspaint", { fn: "colour/choose-blue" }, "Opens a window.", { kind: "loses", text: "Forgets the colour before." }); await store.careIs(w.ctx, "mspaint", { area: "Draw" }, null, { text: "Slowly." }); await store.careIs(w.ctx, "mspaint", {}, "Save writes over the picture.", null);
    m = await store.called(w.ctx, "mspaint", "Paint", ["paint-again.exe"]); m = await store.setData(w.ctx, "mspaint", { names: ["画图", "the drawing thing"] }); all.push(seen(m));
    assert.deepEqual([m.cautions, m.functions.find(f => f.name === "Choose blue").cautions.map(c => [c.kind, c.text, c.by])], [[{ text: "Slowly.", by: "you", area: "Draw" }], [["loses", "Forgets the colour before.", "you"]]]);
    m = await store.careIs(w.ctx, "mspaint", { fn: "colour/choose-blue" }, "Forgets the colour before.", null); assert.deepEqual(m.functions.find(f => f.name === "Choose blue").cautions, []); all.push(seen(m));
    if (library) assert.deepEqual((await w.library("page", { id: "Paint" })).labels, ["画图", "the drawing thing"]);
    // A program he chose before anything is learned.
    await store.called(w.ctx, "notes.exe", "Notes", ["notes.exe"]); m = await store.manual(w.ctx, "notes"); all.push(seen(m)); assert.deepEqual([m.name, m.functions], ["Notes", []]);
    answers.push(JSON.parse(JSON.stringify(all)));
  }
  for (const f of answers.flat().flatMap(a => a.functions)) if (f.proof) delete f.proof.at;
  assert.deepEqual(answers[1], answers[0]);
});

const TABLE = { name: "Insert a table", area: "Insert", sentence: "Rows and columns.", steps: ["Click “Table…”", "Type {columns}", "Click “OK”"], then: ["the window is there", undefined, "the window is closed"], within: [undefined, undefined, 30], check: "a table with {columns} columns", state: "partly", by: "pkm",
  kind: "steps", needs: ["a document is open"], values: [{ name: "columns", type: "number", range: "1 to 63", example: "3", tried: ["2"] }], drag: [{ of: "end", by: "where it is let go", px: 2 }], tried: { n: 1, of: 9 }, apart: { is: "noway", why: "OK stayed grey", step: 3, said: "Enter a value" } };
const FACTS = ["kind", "then", "within", "needs", "makes", "values", "drag", "tried", "apart", "effect"], facts = f => JSON.parse(JSON.stringify(Object.fromEntries(FACTS.flatMap(k => f[k] === undefined ? [] : [[k, f[k]]]))));

for (const library of [false, true]) test(`kinds: checkpoints, values and why not by trying are kept (${library ? "PKM's Library" : "the plugin's own folder"})`, { skip: library && skip }, async t => {
  const w = await open(t, scratch(t), library), at = async name => (await store.manual(w.ctx, "calc")).functions.find(f => f.name === name); await store.learn(w.ctx, "calc", { name: "Calc", match: ["calc.exe"], functions: [TABLE] });
  assert.deepEqual(facts(await at("Insert a table")), facts(TABLE)); assert.deepEqual((await at("Insert a table")).steps, TABLE.steps, "the steps are as they were");
  // Proven: why not is over. A value more leaves it proven, another checkpoint does not.
  await store.learn(w.ctx, "calc", { functions: [{ ...TABLE, apart: false }] }); assert.equal((await at(TABLE.name)).apart, undefined); await store.learn(w.ctx, "calc", { functions: [TABLE] }); await store.prove(w.ctx, "calc", "insert/insert-a-table", { saw: "3 columns" });
  let m = await store.learn(w.ctx, "calc", { functions: [{ name: TABLE.name, area: TABLE.area, values: [{ ...TABLE.values[0], tried: ["2", "5"] }] }] }), f = m.functions[0]; assert.deepEqual([f.state, store.again(f), f.values[0].tried, f.then[0], f.apart], ["proven", false, ["2", "5"], "the window is there", undefined]);
  m = await store.learn(w.ctx, "calc", { functions: [{ name: TABLE.name, area: TABLE.area, steps: TABLE.steps, then: ["it opens"], check: TABLE.check, state: "partly" }] }); f = m.functions[0]; assert.deepEqual([f.state, f.then[0], f.within], ["partly", "it opens", undefined]);
  // A setting: what it changes is a stage of its own.
  await store.learn(w.ctx, "calc", { functions: [{ name: "Digits", area: "View", kind: "mode", ...steps("Digits", "the button shows 4"), effect: { text: "the result has 4 digits" } }] }); m = await store.prove(w.ctx, "calc", "view/digits", { saw: "4" });
  const effect = x => x.functions.find(y => y.name === "Digits").stages?.find(s => s.stage === "effect")?.state; if (library) assert.equal(effect(m), kinds ? "said" : undefined);
  m = await store.learn(w.ctx, "calc", { functions: [{ name: "Digits", area: "View", effect: { text: "the result has 4 digits", saw: "3.1416" } }] }); if (library && kinds) assert.equal(effect(m), "proven"); assert.equal((await at("Digits")).effect.saw, "3.1416");
  await store.learn(w.ctx, "calc", { functions: [{ name: "Sign in", area: "Account", kind: "yours", apart: { is: "you", why: "your password" } }] }); assert.deepEqual(facts(await at("Sign in")), { kind: "yours", apart: { is: "you", why: "your password" } });
  if (!library) return;
  if (!kinds) { const text = w.page("Calc/insert/insert-a-table.md"); assert.match(text, /1\. Click “Table…”\n {3}Then: it opens\n2\. Type/); assert.doesNotMatch(text, /Value:|Tried:/); return; }
  assert.match(w.page("Calc/insert/insert-a-table.md"), /1\. Click “Table…”\n {3}Then: it opens\n2\. Type/); assert.match(w.page("Calc/insert/insert-a-table.md"), /\nValue: \{columns\}: number, 1 to 63, for example 3; tried 2, 5\n/); assert.doesNotMatch(w.page("Calc/insert/insert-a-table.md"), /Not explored/);
  // What he writes there counts here, and stays.
  const page = await w.library("page.function", { id: "Calc", function: "insert/insert-a-table" }); await w.library("save", { id: "Calc", function: page.id, text: page.text.replace("1 to 63", "1 to 9"), sha256: page.sha256 });
  m = await store.learn(w.ctx, "calc", { functions: [{ name: TABLE.name, area: TABLE.area, values: [{ ...TABLE.values[0], tried: ["7"] }], makes: ["a table"] }] }); assert.deepEqual([m.functions[0].values[0].range, m.functions[0].makes], ["1 to 9", ["a table"]]);
});

test("kinds found out while PKM could not keep them are told to the newer one", { skip: kinds ? false : skip || "needs PKM 5.1.63" }, async t => {
  const w = await open(t, scratch(t), true), old = new Proxy(w.ctx, { get: (o, k) => k !== "call" ? o[k] : async (capability, method, args, ...more) => { if (capability !== "pkm.manuals") return o.call(capability, method, args, ...more);
    // As 5.1.62 answers: it knows nothing of them and does not mind.
    const FIELDS = ["kind", "needs", "makes", "values", "drag", "tried", "apart"], { stages: { effect: _e, ...stages } = {}, ...rest } = args, plain = Object.fromEntries(Object.entries({ ...rest, ...(args.stages && !Array.isArray(args.stages) ? { stages } : args.stages ? { stages: args.stages } : {}) }).filter(([k]) => !FIELDS.includes(k)));
    const r = await o.call(capability, method, plain, ...more); if (method === "read") { delete r.apart; for (const f of r.functions) for (const k of ["facts", "kind", "apart"]) delete f[k]; } return r; } });
  await store.learn(old, "calc", { name: "Calc", match: ["calc.exe"], functions: [TABLE] }); assert.deepEqual(facts((await store.manual(old, "calc")).functions[0]), facts(TABLE)); assert.doesNotMatch(w.page("Calc/insert/insert-a-table.md"), /Value:/);
  assert.deepEqual(facts((await store.manual(w.ctx, "calc")).functions[0]), facts(TABLE), "read by the newer one"); await store.setData(w.ctx, "calc", { looked: 1 }); assert.match(w.page("Calc/insert/insert-a-table.md"), /\nValue: \{columns\}/); assert.deepEqual(facts((await store.manual(w.ctx, "calc")).functions[0]), facts(TABLE));
});

test("a manual under another file: found by the product the program says it is, and learned into; an older PKM goes by the file", { skip }, async t => {
  const w = await open(t, scratch(t), true); await w.library("create", { name: "eDrawings Viewer", labels: ["eDrawings"], match: ["edrawings.exe", "edrawings viewer"], ways: ["desktop"] }); await w.library("create", { name: "Azure ML", ways: ["web"] });
  assert.equal(await store.manual(w.ctx, "emodelviewer.exe"), null); store.says(w.ctx, "emodelviewer.exe", { product: "eDrawings 2025", publisher: "Dassault Systèmes" }); const byProduct = /operating system/.test(fs.readFileSync(path.join(pkmRepo, "plugins/knowledge/dist/index.js"), "utf8"));
  assert.equal((await store.manual(w.ctx, "emodelviewer.exe"))?.name, byProduct ? "eDrawings Viewer" : undefined);
  const m = await store.learn(w.ctx, "emodelviewer.exe", { name: "eDrawings", functions: [{ name: "Zoom", area: "Look", ...steps("F", "it fits") }] }); assert.equal(m.functions.length, 1); assert.equal((await w.library("list")).manuals.length, 2, "no second manual of it");
  store.says(w.ctx, "other.exe", { product: "Other" }); assert.equal(await store.manual(w.ctx, "other.exe"), null, "never just the first one");
});

test("what the user writes in the Library counts here, and is not written over", { skip }, async t => {
  const w = await open(t, scratch(t), true); await learned(w.ctx);
  const fn = { id: "Paint", function: "draw/draw-a-free-line" }, page = await w.library("page.function", fn), line = async () => (await store.manual(w.ctx, "mspaint")).functions.find(f => f.id === "draw/draw-a-free-line");
  await w.library("save", { ...fn, name: "Draw by hand", labels: ["画线", "pencil"], text: page.text.replace("Choose “Pencil”", "Press P").replace("## Desktop", "## Cautions\n- [final] My own caution.\n\n## Desktop"), sha256: page.sha256 });
  let f = await line(); assert.deepEqual([f.name, f.steps[0], f.labels, f.cautions, f.state, store.again(f)], ["Draw by hand", "Press P", ["画线", "pencil"], [{ kind: "final", text: "My own caution." }], "proven", true]); assert.equal(f.machine.plan.steps[0].press, "k1");
  // PKM saw it otherwise: his steps stay, he is asked, and nothing is proven for them.
  let m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw a free line", area: "Draw", ...steps("Brush", "ink") }] }); assert.deepEqual(store.changesOf(m).filter(c => c.what === "changed").map(c => [c.function.name, c.proposed]), [["Draw by hand", true]]);
  m = await store.prove(w.ctx, "mspaint", "draw/draw-a-free-line", { saw: "ink" }); f = await line(); assert.equal(f.steps[0], "Press P"); assert.ok(f.state !== "proven" || store.again(f)); assert.ok(!store.changesOf(m).some(c => c.what === "proven"));
  // He looked at both and wants the new one.
  await assert.rejects(store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw a free line", area: "Draw", ...steps("Brush", "ink"), by: "you", replace: "something else" }] }), /conflict/);
  await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw a free line", area: "Draw", ...steps("Brush", "ink"), by: "you", replace: store.digestOf(f.steps, f.check) }] }); assert.equal((await line()).steps[0], "Choose “Brush”");
  m = await store.prove(w.ctx, "mspaint", "draw/draw-a-free-line", { saw: "ink" }); assert.ok(!store.again(await line())); assert.ok(store.changesOf(m).some(c => c.what === "proven"));
  // A function he wrote himself, at another place than PKM would put it: one function, found under both.
  await w.library("function.add", { id: "Paint", title: "Turn it", area: "Picture", described: true }); m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Turn it", area: "Image", role: "turn", ...steps("Rotate", "turned") }] });
  assert.deepEqual(m.functions.filter(f => f.name === "Turn it").map(f => [f.id, f.also, f.role]), [["picture/turn-it", ["image/turn-it"], "turn"]]); m = await store.prove(w.ctx, "mspaint", "image/turn-it", { saw: "turned" }); assert.equal(m.functions.find(f => f.name === "Turn it").state, "proven");
  // A stage he wrote there; a function made of others, in the Library and here.
  const blue = await w.library("page.function", { id: "Paint", function: "colour/choose-blue" }); assert.equal(m.functions.find(f => f.name === "Choose blue").stages.find(s => s.stage === "undo").state, "open");
  await w.library("save", { id: "Paint", function: blue.id, text: blue.text.replace("Check: blue ink", "Check: blue ink\n\nUndo: choose black again"), sha256: blue.sha256 });
  m = await store.learn(w.ctx, "mspaint", { functions: [{ name: "Draw a house", area: "Draw", sentence: "A house.", parts: ["colour/choose-blue", "draw/draw-a-free-line", "The door"] }] }); assert.deepEqual(m.functions.at(-1).parts, ["colour/choose-blue", "draw/draw-a-free-line", "The door"]);
  assert.deepEqual(m.functions.find(f => f.name === "Choose blue").stages.map(s => `${s.stage} ${s.state}`), ["where open", "use said", "result said", "undo said", "limits said"]); assert.match(w.page("Paint/draw/draw-a-house.md"), /## Parts\n- \[Choose blue\]\(\.\.\/colour\/choose-blue\.md\)\n- \[Draw by hand\]\(draw-a-free-line\.md\)\n- The door/);
  // Other manuals are not this plugin's; what other parts of it keep in the same place stays.
  await w.library("create", { name: "Azure ML", ways: ["web"] }); await store.setData(w.ctx, "mspaint", { looked: 1 }); assert.deepEqual((await store.manuals(w.ctx)).map(m => m.name), ["Paint"]);
  // His click takes it to the Trash, not back again from the old folder.
  await w.host.call("test.ctx", "forget", { app: "mspaint" }, null, USER); assert.equal(await store.manual(w.ctx, "mspaint"), null); assert.ok(fs.readdirSync(path.join(w.root, "manuals")).every(n => n !== "Paint"));
});
