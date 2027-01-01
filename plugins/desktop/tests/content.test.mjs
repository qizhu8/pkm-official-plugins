// Learning a program learns the program and not the user's own things; and what he deletes by hand is not learned again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Content, contentIn, Depth, forgetOpen, mask } from "../dist/index.js";
import { key, learn, text } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const c = (k, name, more = {}) => ({ k, name, role: "list item", ...more });
const look = (app, things, said) => { const x = new Content(app), d = new Depth(3, () => things, () => false, () => { x.mark(things); }); d.look(); if (said) { x.add(said, things); d.again(); d.look(); } return things.filter(t => d.fits(t)).map(t => t.k); };

test("a folder window: one folder stands for all of them, its own buttons are each tried", t => {
  t.after(forgetOpen);
  const nav = ["CG", "AutoLabeling", "Workspace"].map((n, i) => c(`n${i}`, n, { role: "tree item", group: "Navigation Pane" })), items = ["Taxes", "Photos 2026"].map((n, i) => c(`i${i}`, n, { group: "Items View" }));
  // As the real File Explorer of Windows 11 tells it: each file has a field for its name, date, type and size in the same list.
  const cells = ["Name", "Date modified", "Type"].map((n, i) => c(`e${i}`, n, { role: "edit", group: "Items View", value: "Taxes" })), heads = [c("h1", "Date modified", { role: "split button", group: "Items View" })];
  const own = [c("b1", "New tab", { role: "button" }), c("b2", "Sort", { role: "menu item", group: "Command bar" }), c("m1", "Name", { role: "menu item", via: "b2" })];
  assert.deepEqual(look("explorer.exe", [...nav, ...items, ...cells, ...heads, ...own]), ["n0", "i0", "h1", "b1", "b2", "m1"]);
  assert.equal(mask("Go to AutoLabeling folder"), "Go to ‹folder› folder", "no name of his goes out");
  assert.equal(mask("Sort by name"), "Sort by name");
});

test("another program: what the model calls his is one of a kind; tools, shapes and menus stay each something of its own", t => {
  t.after(forgetOpen);
  const mails = ["Anna Berg", "Invoice 7", "Lunch"].map((n, i) => c(`k${i}`, n, { group: "Message list" })), shapes = ["Line", "Oval", "Star"].map((n, i) => c(`s${i}`, n, { group: "Shapes" }));
  assert.equal(look("outlook.exe", structuredClone([...mails, ...shapes])).length, 6);
  assert.deepEqual(look("outlook.exe", [...mails, ...shapes], contentIn({ content: { k1: "mail", x: "mail", k2: 7 } })), ["k0", "s0", "s1", "s2"]);
  assert.deepEqual(look("x.exe", ["a.docx", "b.xlsx", "c.pdf"].map((n, i) => c(`f${i}`, n, { group: "Recent" }))), ["f0"], "files are seen without a model");
});

test("he deletes one function and a whole group: both are gone from the manual and stay away when it learns again; put back, they are as they were", { skip, timeout: 90_000 }, async t => {
  const plans = m => { const k = n => key(m, n), drag = { drag: [[.2, .3], [.5, .6]] }; return [
    { name: "Draw a free line", area: "Draw", expect: "Draws.", steps: [{ press: k("Pencil") }, drag], check: { ink: "line" } },
    { name: "Choose red", area: "Colour", expect: "Draws in red.", steps: [{ press: k("Pencil") }, { press: k("Red") }, drag], check: { ink: "line", colour: "red" } } ]; };
  const env = await learn(t, "Paint", [m => text(plans(m))(), m => text(plans(m))()]), names = async () => (await env.call("learn.get")).manuals[0].functions.map(f => f.name).sort();
  assert.deepEqual(await names(), ["Choose red", "Draw a free line"]);
  const before = (await env.call("learn.get")).manuals[0].functions;
  await assert.rejects(env.host.call("pkm.desktop", "known.remove", { app: "mspaint", fn: "draw/draw-a-free-line" }, undefined, { actor: "mcp:external/copilot:1" }), /only/);
  await env.call("known.remove", { app: "mspaint", fn: "draw/draw-a-free-line" });
  await env.call("known.remove", { app: "mspaint", area: "Colour" });
  assert.deepEqual(await names(), []);
  const box = (await env.call("known.list")).trees[0].children.find(a => a.id === "mspaint/#gone");
  assert.deepEqual(box.children.map(f => [f.id, f.name, f.gone]), [["mspaint/gone:draw/draw-a-free-line", "Draw a free line", true], ["mspaint/gone:#colour", "Colour", true]]);
  const { taskId } = await env.call("learn.start", { app: "Paint", limit: 10 });
  await env.helper().request("sim.scene", { show: "basics" });
  await env.click("grant", "allow");
  await env.until(taskId, x => ["done", "failed", "stopped"].includes(x.state), 60_000);
  assert.deepEqual(await names(), [], "not learned again");
  await env.call("known.remove", { app: "mspaint", back: "draw/draw-a-free-line" });
  await env.call("known.remove", { app: "mspaint", back: "#colour" });
  assert.deepEqual(await names(), ["Choose red", "Draw a free line"]);
  const after = (await env.call("learn.get")).manuals[0].functions, state = l => Object.fromEntries(l.map(f => [f.name, f.state]));
  assert.deepEqual(state(after), state(before), "with its proof");
});
