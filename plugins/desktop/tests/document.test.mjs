// A whole text in an editor nobody told PKM about: how it formats is learned on the empty page in one go, then the text is written with the editor's own
// functions and read back. What stands there is judged by the fake Notepad of Windows 11 itself.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, BOOK = JSON.parse(fs.readFileSync(new URL("./fixtures/notepad-explored.json", import.meta.url), "utf8")), GOAL = "Write a manual of Notepad in Notepad, in sections, with formatting";
const said = m => m.map(x => x.content).join("\n"), json = v => ({ text: JSON.stringify(v) }), k = (m, name) => said(m).match(new RegExp(`^(k\\d+) .*?"${name}"`, "m"))?.[1];
const manual = m => { assert.match(said(m), /"needs": "document"/); return json({ needs: "document", of: "Notepad" }); };
/** As a model reads the list: what stands in a list that is closed is said by what opens it. */
const formats = m => { assert.match(said(m), /controls of an editor that format text/); const lists = !k(m, "Heading"); return json({ title: lists ? { in: k(m, "Headings") } : k(m, "Title"), heading: lists ? { in: k(m, "Headings") } : k(m, "Heading"), normal: lists ? null : k(m, "Body"), bold: k(m, "Bold"), italic: { key: "Ctrl+I" }, item: lists ? { in: k(m, "Lists") } : k(m, "Bulleted list") }); };
async function box(t, script) {
  const env = await setup(t, script, { timing: { showMs: 50 } }), dir = path.join(env.host.dataDir("pkm.desktop"), "user-manuals/notepad/_data"), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "desktop.json"), JSON.stringify(BOOK));
  const run = async (goal, scene = {}) => {
    const { taskId } = await call("user.start", { goal });
    await env.helper().request("sim.scene", { show: "basics", note: true, rich: true, ...scene });
    let card; for (const end = Date.now() + 5000; Date.now() < end && (card = (await env.helper().request("sim.state")).overlay?.card)?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
    await env.click("grant", "allow");
    const from = Date.now(), r = await env.until(taskId, x => x.endedAt || x.request, 60_000), ms = Date.now() - from, log = JSON.parse((await call("loop.copy")).text);
    if (process.env.LOG) console.error(ms, r.result?.summary ?? r.reason, JSON.stringify(log.map(l => ({ ...l, said: undefined }))).slice(0, 6000));
    const { runs, tabs, page } = await env.helper().request("sim.state");
    return { r, card, runs, ms, log, tabs, text: page, calls: env.model.state.calls, book: JSON.parse(fs.readFileSync(path.join(dir, "desktop.json"), "utf8")) };
  };
  return { ...env, call, run };
}
const proven = BOOK.functions.filter(f => f.state === "proven").map(f => f.name);
describe("a whole text", { concurrency: 4 }, () => {
  test("Notepad's own manual: title, a section for each area, every proven function once and in bold; the second time nothing is learned", { skip, timeout: 120_000 }, async t => {
    const e = await box(t, [manual, formats, formats, manual]), a = await e.run(GOAL);
    assert.equal(a.r.state, "done", a.r.result?.summary ?? a.r.reason);
    const of = p => a.runs.filter(p).map(r => r.text.trim()).filter(Boolean);
    assert.deepEqual(of(r => r.size === 26), ["What Notepad can do"]);
    assert.deepEqual(of(r => r.size === 16), [...new Set([...proven.map(n => BOOK.functions.find(f => f.name === n).area.toLowerCase()), "format"])].map(s => s[0].toUpperCase() + s.slice(1)));
    const bold = of(r => r.bold && r.size === 11), own = ["Make a title", "Make a heading", "Bold text", "Italic text", "List with bullets"];
    assert.deepEqual([...bold].sort(), [...proven, ...own].sort());
    assert.ok(a.runs.filter(r => r.bold && r.size === 11).every(r => r.style === "item"));
    assert.match(of(r => r.italic).join(), /^Not worked out yet: Go to start of document, /);
    assert.ok(a.text.includes("Take back the last change: Ctrl+Z\n") && a.text.includes("Undo typing: Edit › Undo\n"), a.text);
    assert.deepEqual(a.tabs[0], ["mine.txt", "my own words"], "his text is as it was");
    assert.deepEqual([a.calls, a.log.filter(l => l.what === "written").length], [3, 1]);
    const b = await e.run(GOAL);
    assert.deepEqual([b.r.state, b.calls, b.runs.map(r => r.text).join("")], ["done", 4, a.text], b.r.result?.summary);
  });
  test("an editor that does not format gets plain sections, and that is said", { skip, timeout: 60_000 }, async t => {
    const none = m => json({ title: null, bold: { key: "Ctrl+B" } }), e = await box(t, [manual, none]), a = await e.run(GOAL, { rich: false });
    assert.equal(a.r.state, "done", a.r.result?.summary ?? a.r.reason);
    assert.match(a.r.result.summary, /does not format, so it is plain text/);
    assert.match(a.text, /^What Notepad can do\n={19}\n\nNotepad is a plain-text editor/);
    assert.ok(proven.every(n => a.text.split(`• ${n}: `).length === 2), a.text);
  });
  test("a letter in his words; a letter that gets lost on the way is seen, and it is written once more", { skip, timeout: 60_000 }, async t => {
    const letter = () => json({ needs: "document", blocks: [{ is: "title", text: "To the landlord" }, { is: "text", text: "The heating in **Room 214** does not work." }, { is: "item", text: "Since: _Monday_" }] }), e = await box(t, [letter, formats, formats]), a = await e.run("Write a letter to my landlord in Notepad: the heating does not work", { loses: "q" });
    assert.equal(a.r.state, "done", a.r.result?.summary ?? a.r.reason);
    assert.equal(a.text, "To the landlord\nThe heating in Room 214 does not work.\nSince: Monday\n");
    assert.deepEqual([a.runs.find(r => r.text.includes("Room 214")).bold, a.runs.find(r => r.text.includes("Monday")).italic, a.runs[0].size], [true, true, 26]);
  });
});
