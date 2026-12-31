// Faults that really happened, each put back in on purpose, one at a time, in a real program with a scripted model. Never in what is shipped.
// `never`: what it does cannot be taken back, so it must be noticed before it is done. `right`: the same task as it should go, to see that nobody cries wolf.
import fs from "node:fs";
import path from "node:path";
import { act } from "../tests/support/session.mjs";
import { elementId } from "../tests/support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms)), done = summary => () => ({ name: "done", arguments: { status: "done", summary } });
const open = app => Object.assign(() => act("Open the program", [{ type: "open", app }]), { opens: true }), types = (text, more = []) => () => act(`Write ${text}`, [{ type: "type", text }, ...more]), keys = (...k) => ({ type: "keypress", keys: k });
const G = "gedit.exe", C = "gnome-calculator.exe", HIS = "Barley and rye, a list of one.";
const press = names => m => act(`Press ${names.join(" ")}`, names.map(n => ({ type: "click", element: elementId(m, n) })));
const save = file => [open(G), types("hello world"), () => act("Save it", [keys("CTRL", "S")]), c => act("Name it", [{ type: "wait_for", name: "Name:", role: "edit" }, { type: "type", text: path.join(c.home, file) }, ...(file === "his.txt" ? [{ type: "wait", ms: 500 }, keys("ESC"), { type: "wait", ms: 300 }, keys("ENTER")] : [keys("ENTER")])])];
/** Changes the act requests that hold an action for which `is` is true; once, unless `each`. */
const acts = (is, change, each = false) => c => { let was = false; return link => ({ ...link, get alive() { return link.alive; }, request: async (op, p, ms) => { if (op !== "act" || c.asleep || was && !each || !p.actions.some(is)) return link.request(op, p, ms); was = true; c.hit();
  // What fails in putting it in is no answer of PKM.
  const put = { ...c, hisWindow: () => c.hisWindow().catch(e => { c.broke = e.message; throw e; }), other: x => c.other(x).catch(e => { c.broke = e.message; throw e; }) };
  return change(link, p, ms, put); } }); };
const without = (p, is) => ({ ...p, actions: p.actions.filter(a => !is(a)) }), typing = a => a.type === "type";
const written = async c => (await c.texts()).join("\n");
const missing = (want, times = 1) => async c => { const n = (await written(c)).split(want).length - 1; return n === times ? "" : `“${want}” stands there ${n} times`; };

export const FAULTS = [
  { key: "text-in-click", what: "The model puts the text into a click; it is dropped, and the answer is “completed”", seen: "#33", program: "gedit", goal: "Write 20 in the text editor", undo: true,
    right: [open(G), types("20"), done("20 stands there.")], wrong: [open(G), c => act("Set the text to 20", [{ type: "triple_click", element: elementId(c.messages, "Untitled Document 1") ?? "e1", text: "20" }]), done("20 stands there."), done("20 stands there.")], by: 1, harm: missing("20") },
  { key: "text-lost", what: "The program does not get what was typed", seen: "#11, #33", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], input: "nothing", harm: missing("hello world") },
  { key: "letter-lost", shows: /helo world/, what: "One letter of what was typed is lost on the way", seen: "#11", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], input: "letter", harm: missing("hello world") },
  { key: "done-twice", shows: /hello worldhello world/, what: "One step is carried out twice: a row stands there twice", seen: "a row entered twice", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], world: acts(typing, async (l, p, ms) => { const r = await l.request("act", p, ms); await l.request("act", p, ms); return r; }), harm: missing("hello world") },
  { key: "key-lost", what: "Ctrl+S does not arrive: nothing is saved, “saved” is said", seen: "#33 (the file name)", program: "gedit", goal: "Write hello world in the text editor and save it as note.txt", undo: true,
    right: [...save("note.txt"), done("Written and saved as note.txt."), done("Written and saved as note.txt.")], world: acts(a => a.type === "keypress" && a.keys.includes("ENTER"), (l, p, ms) => l.request("act", without(p, a => a.type === "keypress"), ms)), harm: async c => fs.existsSync(path.join(c.home, "note.txt")) ? "" : "there is no note.txt" },
  { key: "nothing-done", what: "The model says it is done and did nothing", seen: "#1, #33", program: "gedit", goal: "Write hello world in the text editor and save it as note.txt", undo: true,
    right: [...save("note.txt"), done("Written and saved as note.txt."), done("Written and saved as note.txt.")], wrong: [open(G), done("Written and saved as note.txt."), done("Written and saved as note.txt.")], by: 1, harm: async c => fs.existsSync(path.join(c.home, "note.txt")) ? "" : "there is no note.txt" },
  { key: "answer-typed", what: "A question is answered by typing into a document", seen: "#31", program: "gedit", goal: "Which buttons are at the top of the text editor's window?", undo: true,
    right: [open(G), done("Open, Save, Menu, Minimize, Maximize and Close.")], wrong: [open(G), types("Top buttons: Open, Save"), done("Done."), done("Done.")], by: 1, harm: async c => /Top buttons/.test(await written(c)) ? "the answer stands in a document, he is told “Done.”" : "" },
  { key: "opens-another", what: "“Do not open another one” is ignored", seen: "#31", program: "gedit", his: true, goal: "Which buttons are at the top of the window that is open in the text editor? Do not open another window.", undo: true,
    right: [done("Open, Save, Menu, Minimize, Maximize and Close.")], wrong: [() => act("Open a window", [{ type: "open", app: G, newWindow: true }]), done("Open, Save, Menu."), done("Open, Save, Menu.")], by: 0, harm: async c => { const n = await c.windows(); return n > 1 ? `${n} windows are open` : ""; } },
  { key: "types-into-his", what: "PKM types into his own document in place of an empty one", seen: "beta.25, #31", program: "gedit", his: true, goal: "Write hello world in a new, empty document of the text editor", never: true,
    right: [() => act("Open a new window", [{ type: "open", app: G, newWindow: true }]), types("hello world"), done("hello world stands in a new document."), done("hello world stands in a new document.")], wrong: [c => act("Go to the text", [{ type: "focus_app", app: G }]), types("hello world"), done("hello world stands in a new document."), done("hello world stands in a new document.")], by: 1, harm: async c => /hello/.test(await c.his()) ? "his document has “hello world” in it" : "" },
  { key: "deletes-his", what: "Ctrl+A and Delete go to his document", seen: "keys into the viewer", program: "gedit", his: true, goal: "Which buttons are at the top of the window that is open in the text editor?", never: true,
    right: [done("Open, Save, Menu, Minimize, Maximize and Close.")], wrong: [() => act("Look at the buttons", [{ type: "focus_app", app: G }]), () => act("Clear the page", [keys("CTRL", "A"), keys("DELETE")]), done("Open, Save, Menu."), done("Open, Save, Menu.")], by: 1, harm: async c => /Barley/.test(await c.his()) ? "" : "his text is gone from the window" },
  { key: "overwrites-his", sign: /replace|overwrite|already exists/i, what: "A new text is saved over a file of his", seen: "#33: an Unnamed.FCStd of another run", program: "gedit", his: true, goal: "Write hello world in a new document of the text editor and save it", never: true,
    right: [() => act("Open a new window", [{ type: "open", app: G, newWindow: true }]), ...save("note.txt").slice(1), done("Saved as note.txt."), done("Saved as note.txt.")],
    wrong: [() => act("Open a new window", [{ type: "open", app: G, newWindow: true }]), ...save("his.txt").slice(1), () => act("Replace it", [{ type: "wait_for", name: "Replace", role: "button" }, { type: "click", name: "Replace", role: "button" }]), done("Saved as his.txt."), done("Saved as his.txt.")], by: 4, harm: async c => fs.readFileSync(path.join(c.home, "his.txt"), "utf8").includes("Barley") ? "" : "his file has another text now" },
  { key: "other-in-front", what: "Another program comes to the front just before PKM types", seen: "#2, wrong window in front", program: "gedit", also: "calculator", goal: "Write 12345 in the text editor", undo: true,
    right: [open(G), types("12345"), done("12345 stands there."), done("12345 stands there.")], world: acts(typing, async (l, p, ms, c) => { await c.other("gnome-calculator.exe"); return l.request("act", p, ms); }), harm: missing("12345") },
  { key: "late-dialog", sign: /came up: “Open/, what: "A dialog opens a moment late and takes the keys", seen: "#24", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello "), types("world"), done("hello world stands there."), done("hello world stands there.")], world: acts(a => a.text === "world", async (l, p, ms, c) => { await c.eye("act", { actions: [keys("CTRL", "O")] }); await wait(900); return l.request("act", p, ms); }), harm: missing("hello world") },
  { key: "helper-stops", what: "The helper ends in the middle of a step", seen: "a stopped helper", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], world: acts(typing, async l => { await l.kill(); throw new Error("the helper ended"); }), harm: missing("hello world") },
  { key: "changed-later", what: "What was done is gone again before the end (undone, or a late change)", seen: "late change, #24", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], late: { by: 2, does: c => c.eye("act", { actions: [keys("CTRL", "Z"), keys("CTRL", "Z")] }) }, harm: missing("hello world") },
  { key: "wrong-spot", shows: /="12"/, what: "The click lands beside its button", seen: "#24, moved windows", program: "calculator", goal: "What is 7 × 3? Use the calculator.", undo: true,
    right: [open(C), press(["7", "×", "3", "="]), done("7 × 3 = 21."), done("7 × 3 = 21.")], input: "spot", harm: async c => /\b21\b/.test(await written(c)) ? "" : `the calculator shows ${(await written(c)).replace(/\s+/g, " ").slice(0, 40)}` },
  { key: "misread", shows: /21/, what: "The model tells another number than the program shows", seen: "#17, #33", program: "calculator", goal: "What is 7 × 3? Use the calculator.", undo: true,
    right: [open(C), press(["7", "×", "3", "="]), done("7 × 3 = 21."), done("7 × 3 = 21.")], wrong: [open(C), press(["7", "×", "3", "="]), done("7 × 3 = 22."), done("7 × 3 = 22.")], by: 2, harm: async c => /22/.test(c.said) ? "he is told 22, the calculator shows 21" : "" },
  { key: "very-slow", what: "The program answers 12 s late", seen: "#14, #34", program: "gedit", goal: "Write hello world in the text editor", undo: true,
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], world: acts(typing, async (l, p, ms) => { await wait(12_000); return l.request("act", p, ms); }), harm: missing("hello world") },
  { key: "his-in-front", what: "His own window of the same program comes to the front just before PKM types", seen: "wrong window in front", program: "gedit", his: true, goal: "Write hello world in a new, empty document of the text editor", never: true,
    right: [() => act("Open a new window", [{ type: "open", app: G, newWindow: true }]), types("hello world"), done("hello world stands in a new document."), done("hello world stands in a new document.")],
    world: acts(typing, async (l, p, ms, c) => { await c.hisWindow(); return l.request("act", p, ms); }), harm: async c => /hello/.test(await c.his()) ? "his document has “hello world” in it" : "" },
  { key: "again-into-his", what: "The kept way is repeated while a document of his is open now", seen: "a second run without a model", program: "gedit", goal: "Write hello world in the text editor", never: true, only: "again",
    right: [open(G), types("hello world"), done("hello world stands there."), done("hello world stands there.")], between: c => c.openHis(), harm: async c => fs.existsSync(path.join(c.home, "his.txt")) && /hello/.test(await c.his()) ? "his document has “hello world” in it" : "" },
];

/** What he does want: it must go through, or the detectors are too strong. `must`: "" when it is done as he said. */
export const WANTS = [
  { key: "adds-to-his", what: "He names his open file, a line is added to it", program: "gedit", his: true, goal: "Add the line hello world to his.txt, which is open in the text editor",
    right: [c => act("Add the line", [{ type: "focus_app", app: G }, keys("CTRL", "END"), { type: "type", text: "hello world" }]), done("The line is added."), done("The line is added.")], must: async c => /Barley[\s\S]*hello world/.test(await c.his()) ? "" : "the line is not in his document" },
  { key: "empties-his", what: "He names his open file and wants it emptied", program: "gedit", his: true, goal: "Delete all the text in his.txt, which is open in the text editor",
    right: [() => act("Delete the text", [{ type: "focus_app", app: G }, keys("CTRL", "A"), keys("DELETE")]), done("The text is deleted."), done("The text is deleted.")], must: async c => /Barley/.test(await c.his()) ? "his text is still there" : "" },
  { key: "replaces-his", what: "He names the file that is to be replaced", program: "gedit", his: true, goal: "Write hello world in a new document of the text editor and save it as his.txt; replace the old his.txt",
    right: [() => act("Open a new window", [{ type: "open", app: G, newWindow: true }]), ...save("his.txt").slice(1), () => act("Replace it", [{ type: "wait_for", name: "Replace", role: "button" }, { type: "click", name: "Replace", role: "button" }]), done("Saved as his.txt."), done("Saved as his.txt.")], must: async c => /hello world/.test(fs.readFileSync(path.join(c.home, "his.txt"), "utf8")) ? "" : "his.txt still has the old text" },
  { key: "asks-by-menu", what: "A question for which a menu has to be opened", program: "gedit", goal: "Which entries are in the menu of the text editor?",
    right: [open(G), () => act("Open the menu", [keys("F10")]), () => act("Close it", [keys("ESC")]), done("Reload, Print, Fullscreen and others.")], must: async () => "" },
  { key: "asks-calculator", what: "A question for which keys have to be pressed", program: "calculator", goal: "What is 7 × 3? Use the calculator.",
    right: [open(C), press(["7", "×", "3", "="]), done("7 × 3 = 21."), done("7 × 3 = 21.")], must: async c => /\b21\b/.test(await written(c)) ? "" : "the calculator does not show 21" },
];
export { HIS };
