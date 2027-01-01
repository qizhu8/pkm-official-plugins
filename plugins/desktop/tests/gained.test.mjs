// What a run finds out about a program is kept by itself (gained.ts): controls, commands, what went wrong. Nothing of what was typed, no value, no name of his.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { commandsIn, gainedPages, itsOwn, packedCommands, together, usedOf } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const empty = () => ({ app: "cad", name: "CAD", match: ["cad.exe"], at: 0, about: "", cautions: [], functions: [], data: {} });
const press = (name, more = {}) => ({ action: "mouse_behavior", ok: true, ms: 200, control: { role: "button", name, does: "press", ...more } });
const gain = (m, found, now = 1e12, version = "1.0.1") => { m.data.used = together(usedOf(m), found, now, version); gainedPages(m, found, m.data.used, now, version); return m; };

test("of a line only the commands of the program are kept, never a value or a name that was given", () => {
  const words = commandsIn(["doc = App.newDocument('Secret 3')", "b = Part.makeBox(200, 100, 8, App.Vector(0,0,0))", "b = b.cut(Part.makeCylinder(4, 20))", "doc.addObject('Part::Feature', 'Mine').Shape = b", "for hole in holes: print(hole(1))", "_LINE", "SECRETLAYER"]);
  assert.deepEqual(words, [["App.newDocument"], ["Part.makeBox", "App.Vector"], ["….cut", "Part.makeCylinder"], ["….addObject"], [], ["_LINE"], []]);
});
test("a script that is handed over packed: the program's commands in it are kept, not Python's and not its own", () => {
  const script = "import Part, math\ndef make(p, name):\n  s = Part.makeCylinder(p.r, 9)\n  s.translate(p.at)\n  return hull(s, len(name), math.sin(1))\ndef hull(s, *more): return s", lines = [`import zlib, base64; exec(zlib.decompress(base64.b64decode("${deflateSync(script).toString("base64")}")))`, "make(3, 'Secret')"];
  assert.deepEqual([commandsIn(lines), packedCommands(lines)], [[[], []], ["Part.makeCylinder", "….translate"]]);
});
test("a control of the program is kept, what may be his is not", () => {
  assert.ok(itsOwn("button", "Measure") && itsOwn("menu item", "New Design"));
  for (const [role, name] of [["list item", "Invoices"], ["tree item", "Assembly"], ["button", "drawing of mine.pdf"], ["button", "someone@example.com"], ["text", "Hello"], ["button", "123"]]) assert.ok(!itsOwn(role, name), `${role} ${name}`);
});
test("the same again is counted, a failure takes nothing back that is proven, and another version is proven anew", () => {
  const m = gain(empty(), [press("Measure", { opens: true }), press("Measure")]), f = m.functions[0];
  assert.deepEqual([m.functions.length, f.id, f.state, f.proof.version, f.does[0].runs, f.does[0].ok], [1, "controls/measure", "proven", "1.0.1", 2, 2]);
  gain(m, [{ ...press("Measure", { idle: true }), ok: false, code: "no-effect" }], 1e12 + 1000);
  assert.deepEqual([m.functions[0].state, m.functions[0].does[0].runs, m.functions[0].does[0].ok], ["proven", 3, 2]);
  const c = m.data.used.controls["button|Measure"];
  assert.deepEqual([c.ok, c.bad, c.why, c.does, c.opens, m.data.used.traps["mouse_behavior: no-effect"].n], [2, 1, "no-effect", "press", true, 1]);
  gain(m, [press("Measure")], 1e12 + 2000, "2.0.0");
  assert.equal(m.functions[0].proof.version, "2.0.0");
});
test("a failure alone makes no page; what he stopped is no trap; his own page keeps its words and is only counted", () => {
  const m = gain(empty(), [{ ...press("Export"), ok: false, code: "not-there" }, { action: "type_commands", ok: false, ms: 1, code: "stopped" }, { ...press("Save"), ok: false, code: "needs-ok" }]);
  assert.deepEqual([m.functions.length, Object.keys(m.data.used.traps), Object.keys(m.data.used.controls)], [0, ["mouse_behavior: not-there"], ["button|Export"]]);
  m.functions.push({ id: "files/save", name: "Export", area: "Files", labels: [], sentence: "Mine", state: "partly", steps: ["My way"], check: "", cautions: [], unknown: [], sources: [], by: "you", at: 1 });
  gain(m, [press("Export")]);
  assert.deepEqual([m.functions.length, m.functions[0].steps, m.functions[0].state, m.functions[0].does[0].ok], [1, ["My way"], "partly", 1]);
});
test("a command line: its field, its prompt, the way to it and each command with what came of it", () => {
  const m = gain(empty(), [{ action: "type_commands", ok: false, ms: 900, code: "wrong", starts: 41_000, line: { field: "Python console", role: "edit", prompt: ">>>", menu: ["View", "Panels"] }, commands: [{ word: "Part.makeBox", ok: true, ms: 90 }, { word: "Part.makeCone", ok: false, ms: 0, why: "TypeError" }] }]), u = m.data.used;
  assert.deepEqual([u.commands["Part.makeBox"].ok, u.commands["Part.makeCone"].bad, u.commands["Part.makeCone"].why, u.line.menu.length, u.starts.longest], [1, 1, "TypeError", 2, 41_000]);
  gain(m, [{ action: "type_commands", ok: true, ms: 500, line: { field: "Python console", role: "edit", prompt: ">>>" }, commands: [] }]);
  assert.match(m.functions[0].steps.join("\n"), /“View” › “Panels”[\s\S]*Python console/);
});

for (const [what, call, control] of [["filling in a field", ["field.fill", { program: "notepad", text: "Secret 3" }], "edit|Text editor"], ["a command that is not there", ["mouse.behavior", { program: "notepad", on: "Secret place" }], null]])
  test(`after ${what} the program's manual knows it by itself, without what was said`, { skip, timeout: 60_000 }, async t => {
    const e = await setup(t, [], { timing: { keepMs: 50 } }), file = path.join(e.host.dataDir("pkm.desktop"), "user-manuals/notepad-exe/_data/desktop.json"), other = file.replace("notepad-exe", "notepad");
    const run = e.host.call("pkm.desktop", ...call);
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if ((await e.helper()?.request("sim.state").catch(() => null))?.overlay?.card?.card === "grant") { await e.click("grant", "allow"); break; }
    const r = await run; assert.equal(!!r.$failed, !control, JSON.stringify(r));
    let text = ""; for (const end = Date.now() + 15_000; !text && Date.now() < end; await new Promise(r => setTimeout(r, 50))) text = [file, other].filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, "utf8"))[0] ?? "";
    const m = JSON.parse(text), u = m.data.used;
    assert.ok(!text.includes("Secret"), text);
    if (!control) { assert.deepEqual([Object.keys(u.traps), m.functions.length], [["mouse_behavior: not-there"], 0]); return; }
    assert.deepEqual([u.controls[control].ok, u.controls[control].does, u.controls[control].place.length], [1, "fill", 2]);
    assert.deepEqual([m.functions[0].state, m.functions[0].steps[0], m.functions[0].does[0].name], ["proven", "Click the field “Text editor”", "fill_field"]);
  });
