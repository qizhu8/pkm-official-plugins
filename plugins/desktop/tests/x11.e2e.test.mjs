// Real programs on virtual displays, by the plugin's ordinary way: its helper, its protocol, a scripted model. Skipped where there is no
// virtual display or no such program (support/x11.mjs says what it takes).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { atEnd } from "../../../test-support/end.mjs";
import { act, setup } from "./support/session.mjs";
import { elementId } from "./support/sim.mjs";
import { lacks, openDisplay, until, x11Helper } from "./support/x11.mjs";

const needs = (...programs) => lacks(...programs) || (x11Helper() ? false : "the helper cannot be built here (no cargo)");
const display = async (t, ...programs) => { const d = await openDisplay({ programs }); atEnd(t, () => d.close()); return d; };
const running = dir => fs.readdirSync("/proc").filter(p => { try { return fs.readFileSync(`/proc/${p}/environ`, "latin1").includes(`PKM_X11_RUN=${dir}\0`); } catch { return false; } });

describe("real programs", { concurrency: true }, () => {
  test("the calculator of GNOME: opened, 7 × 3 = pressed by its elements, 21 read", { skip: needs("calculator"), timeout: 60_000 }, async t => {
    const d = await display(t, "calculator");
    const env = await setup(t, [
      () => act("Open the calculator", [{ type: "open", app: "gnome-calculator.exe" }]),
      m => act("Calculate 7 × 3", ["7", "×", "3", "="].map(n => ({ type: "click", element: elementId(m, n) }))),
    ], { link: () => d.link(x11Helper()) });
    const { taskId } = await env.start("What is 7 × 3? Use the calculator.", { apps: ["gnome-calculator.exe"] });
    await until(async () => (await env.helper().request("sim.state")).overlay?.card?.card === "grant", "the question whether PKM may");
    await env.click("grant", "allow");
    const done = await env.until(taskId, x => ["done", "failed", "stopped", "denied"].includes(x.state), 40_000);
    assert.equal(done.state, "done", JSON.stringify(done.steps));
    const { seen, images } = env.model.state, all = seen.join("\n");
    for (const n of ["0", "7", "×", "=", "Mode selection"]) assert.match(all, new RegExp(`^e\\d+ btn "${n}"`, "m"));
    assert.match(seen.at(-1), /="21"/, "what stands in its field then");
    assert.ok(images.length >= 1, "and a picture of it");
  });

  test("an editor: letters of all kinds arrive, its dialog is read, it saves in its own home and sees none of the user's", { skip: needs("gedit"), timeout: 60_000 }, async t => {
    const d = await display(t, "gedit"), l = await d.link(x11Helper());
    atEnd(t, () => l.kill());
    const look = async () => (await l.request("observe", { image: { what: "none" }, uiTree: { maxNodes: 400, depth: 14 } })).uiTree?.nodes ?? [];
    const does = async (...actions) => { const r = await l.request("act", { actions }); assert.equal(r.status, "completed", JSON.stringify(r)); };
    await l.request("session.begin", { speed: "fast" });
    await l.request("programs.open", { entry: "C:\\Program Files\\gedit.exe" });
    await until(async () => (await look()).some(e => e.role === "document" && e.focused), "the editor");
    const words = "Grüße, 你好 € a+b=ç Ω!\nzweite Zeile";
    await does({ type: "type", text: words });
    // The program takes its keys when it comes to it.
    const written = async () => (await look()).find(e => e.role === "document")?.value;
    await until(async () => (await written()) === words, "the words in the editor").catch(async e => { throw new Error(`${e.message}; there stands ${JSON.stringify(await written())}`); });
    await does({ type: "keypress", keys: ["ctrl", "s"] });
    await until(async () => (await look()).some(e => e.role === "edit" && e.name === "Name:" && e.focused), "its dialog to save, with the name of the field from its label");
    await does({ type: "type", text: path.join(d.home, "a.txt") }, { type: "keypress", keys: ["enter"] });
    const saved = () => { try { return fs.readFileSync(path.join(d.home, "a.txt"), "utf8").trimEnd(); } catch { return null; } };
    // It is there, empty, before the words are in it.
    await until(() => saved() === words, "the file with the words");
    const pid = (await l.request("observe", { image: { what: "none" } })).foreground.pid;
    // Only the way to its own folder, where that lies in his home, too.
    const own = path.relative(os.homedir(), d.dir).split(path.sep)[0];
    assert.deepEqual(fs.readdirSync(`/proc/${pid}/root${os.homedir()}`).filter(f => f !== own), [], "the user's home is empty for it");
  });

  test("of a display nothing is left when it is closed", { skip: needs("calculator"), timeout: 60_000 }, async () => {
    const d = await openDisplay({ programs: ["calculator"] });
    try {
      const l = await d.link(x11Helper());
      await l.request("programs.open", { entry: "C:\\Program Files\\gnome-calculator.exe" });
      await until(async () => (await l.request("sim.state")).windows.length === 1, "the calculator");
      assert.ok(running(d.dir).length >= 5);
    } finally { await d.close(); }
    assert.deepEqual([running(d.dir), fs.existsSync(d.dir)], [[], false]);
  });
});
