// "Draw my screen" in a program of which nothing is known: learned is only what this needs, then it is drawn. On a made-up drawing program with random
// places and nonsense names, and on a fake Paint of Windows 11, both with an empty manual.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { landscape } from "./support/hills.mjs";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, kind = p => ({ text: JSON.stringify({ picture: p }) });
/** By the list it is given, as a model would: `is(name)` says what a name is. */
const tools = is => m => { const all = [...m.map(x => x.content).join("\n").matchAll(/^(k\d+) (.+?) "(.*?)"/gm)].map(([, k, role, name]) => ({ k, role, name, is: is(name, role) })), of = w => all.filter(x => x.is === w).map(x => x.k); assert.match(JSON.stringify(m), /drawing tools of a program/); return { text: JSON.stringify({ pens: of("pen"), sizes: of("size"), fill: of("fill"), not: of("not") }) }; };
async function go(t, script, goal, { scene, button, app, name, seed = 3, own, way, tool, opacity, real, limit = 60_000, spoil, env: had } = {}) {
  const env = had ?? await setup(t, script, { timing: { drawS: 10, showMs: 100 } }), call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  const { taskId } = await call("user.start", { goal, ...(app ? { app } : {}) }), h = env.helper(); if (spoil) { const ask = h.request.bind(h); h.request = async (op, ...more) => { const r = await ask(op, ...more); if (op === "paint.draw") spoil(r); return r; }; }
  let names; if (scene === "paint") await h.request("sim.scene", { show: "basics", real: true, ...(tool ? { tool } : {}), ...(opacity ? { opacity } : {}), ...real }); else ({ names } = await h.request("sim.scene", { show: "atelier", seed }));
  if (own) await h.request("sim.scene", { show: "pick", path: own });
  for (const end = Date.now() + 5000; Date.now() < end && (await h.request("sim.state")).overlay?.card?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
  const { card } = (await h.request("sim.state")).overlay, from = Date.now();
  await env.click("grant", button ?? "allow");
  if (own) { for (const end = Date.now() + 20_000; Date.now() < end && !(await h.request("sim.state")).overlay?.card?.buttons?.some(b => b.id === "allow:give:file");) await new Promise(r => setTimeout(r, 20)); if (way) await h.request("sim.physical", { kind: "card", card: "grant", button: `option:way:${way}` }); await env.click("grant", "allow:give:file"); }
  const r = await env.until(taskId, x => x.endedAt, limit), first = (r.trail?.steps[0]?.at ?? 0) - from;
  const log = JSON.parse((await call("loop.copy")).text), book = path.join(env.host.dataDir("pkm.desktop"), "user-manuals"), manual = fs.existsSync(book) ? fs.readdirSync(book).map(d => JSON.parse(fs.readFileSync(path.join(book, d, "_data/desktop.json"), "utf8")))[0] : null;
  if (process.env.LOG) console.error(JSON.stringify({ state: r.state, says: r.result?.summary ?? r.reason, first, all: Date.now() - from, calls: env.model.state.calls, log: log.map(l => ({ ...l, seen: undefined, said: l.said?.slice(0, 200) })) }).slice(0, 3500));
  return { ...env, call, r, card, first, all: Date.now() - from, log, manual, names, picture: log.find(l => l.what === "picture"), taskId };
}
describe("just enough for this task", { concurrency: 6 }, () => {
  test("Paint, and a manual that takes Opacity for a size, left nearly see-through: it is made full and the picture is there", { skip, timeout: 90_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const o = { scene: "paint", button: "allow:own", own: f, tool: "Brushes" }, goal = "In Paint: draw hills", again = () => ({ text: '{"needs": "picture", "subject": "hills", "from": "name", "style": "dots"}' });
    const e = await go(t, [() => kind({ subject: "hills", from: "name", style: "dots" }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Brushes" ? "pen" : ""), again, again], goal, o);
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    // As it was on his computer: what changes with Opacity had been taken for a breadth, and it stands at its thin end.
    const book = path.join(e.host.dataDir("pkm.desktop"), "user-manuals"), at = path.join(book, fs.readdirSync(book)[0], "_data/desktop.json"), m = JSON.parse(fs.readFileSync(at, "utf8")), size = m.functions.find(x => x.role === "size"), k = m.data.elements.find(x => x.name === "Opacity").k, own = JSON.stringify(size), was = /"set":"(k\d+)"/.exec(own)[1];
    m.functions.push({ ...JSON.parse(own.replaceAll(`"${was}"`, `"${k}"`)), id: "how-see-through", name: "How see-through a line is" }); m.data.widths = {};
    fs.writeFileSync(at, JSON.stringify(m));
    const two = await go(t, [], goal, { ...o, env: e, opacity: 2 });
    assert.deepEqual([two.r.state, two.picture.ok], ["done", true], two.r.result?.summary ?? two.r.reason);
  });
  for (const [what, real] of [["its bars come seconds after its paper", { late: 6000 }], ["it is so narrow that the colours are folded into a button", { folds: 1100 }]]) test(`Paint opens, but no colours are seen: ${what}`, { skip, timeout: 90_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const e = await go(t, [() => kind({ subject: "hills", from: "name", style: "sketch" }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Pencil" ? "pen" : "")], "In Paint: draw hills as a sketch", { scene: "paint", button: "allow:own", own: f, tool: "Pencil", real });
    assert.deepEqual([e.r.state, e.picture?.ok], ["done", true], e.r.result?.summary ?? e.r.reason);
  });
  test("“an image I will show you” is his own: that is asked for, nothing is looked for under that name", { skip, timeout: 60_000 }, async t => {
    for (const said of [{ subject: "the image I will show you", from: "name", style: "any" }, { subject: "", from: "user", style: "any" }]) {
      const e = await setup(t, [() => kind(said)]), { taskId } = await e.host.call("pkm.desktop", "user.start", { goal: "In Paint: draw an image I will show you" }, undefined, USER), h = e.helper();
      let card; for (const end = Date.now() + 8000; Date.now() < end && (card = (await h.request("sim.state")).overlay?.card)?.card !== "grant";) await new Promise(r => setTimeout(r, 20));
      assert.match(JSON.stringify(card), /Which picture\?/); assert.doesNotMatch(JSON.stringify(card), /Find “/);
      await e.click("grant", "deny").catch(() => undefined); await e.until(taskId, x => x.endedAt, 10_000).catch(() => undefined);
    }
  });
  test("my screen, in a program with nonsense names: one look, one stroke, one question, and it is drawn", { skip, timeout: 90_000 }, async t => {
    let e; const pens = new Set(["Quill", "Reed", "Bristle", "Sponge", "Feather", "Roller"]);
    e = await go(t, [() => kind({ subject: "my screen", from: "screen", style: "dots" }), tools(n => pens.has(n) ? "pen" : n === "Flood" ? "not" : "")], "In Daub: draw my screen", { button: "allow:screen", scene: "atelier" });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.match(JSON.stringify(e.card), /I draw your screen as it is now.*I don't know Daub yet/si);
    assert.deepEqual([e.model.state.calls, e.picture.pens], [2, 4]);
    assert.ok(e.first > 0 && e.first < 12_000, `drawing began after ${e.first} ms`);
    assert.deepEqual(e.manual.functions.map(f => [f.role, f.state]), [["draw", "proven"], ...Array(4).fill(["size", "proven"])]);
  });
  test("the tool that is chosen draws nothing: the pens it is told are tried, one after the other", { skip, timeout: 90_000 }, async t => {
    // Paint shows how thick a line is only once a pen is chosen: then it is looked for once more.
    const which = tools(n => ["Eraser", "Pencil"].includes(n) ? "pen" : n === "Size" ? "size" : "");
    const e = await go(t, [() => kind({ subject: "my screen", from: "screen", style: "dots" }), which, which], "In Paint: draw my screen", { scene: "paint", button: "allow:screen", tool: "Fill" });
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual(e.manual.functions.filter(f => f.state === "proven").map(f => f.name), ["Draw with Pencil", "How thick a line is"]);
  });
  test("Paint with an empty manual, and a picture from a file: no question to a model but one for the tools; known the next time", { skip, timeout: 90_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const o = { scene: "paint", button: "allow:own", own: f }, goal = "In Paint: draw hills";
    const e = await go(t, [() => kind({ subject: "hills", from: "name", style: "dots" }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Pencil" ? "pen" : ""), m => { assert.match(JSON.stringify(m), /How thick a line is|draw-with-the-pointer/); return { text: '{"needs": "picture", "subject": "hills", "from": "name", "style": "dots"}' }; }], goal, o);
    assert.equal(e.r.state, "done", e.r.result?.summary ?? e.r.reason);
    assert.deepEqual([e.model.state.calls, e.manual.functions.map(f => [f.name, f.role, f.state])], [2, [["Draw with the pointer", "draw", "proven"], ["How thick a line is", "size", "proven"]]]);
    const two = await go(t, [], goal, { ...o, env: e });
    assert.deepEqual([two.r.state, two.model.state.calls, two.picture.pens, two.log.find(l => l.what === "enough").learned], ["done", 3, e.picture.widths.length, []], two.r.result?.summary);
    assert.ok(e.picture.widths.length > 3 && new Set(e.picture.widths.map(w => w.px)).size === e.picture.widths.length, "each width once");
    assert.ok(two.first < 6000, `known: drawing began after ${two.first} ms`);
  });
  for (const way of [undefined, "dots"]) test(`nothing said about how: one window and one picture; the card offers the four ways, ${way ? "and he takes another" : "a sketch is chosen"}`, { skip, timeout: 90_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const e = await go(t, [() => kind({ subject: "hills", from: "name", style: "any" }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Pencil" ? "pen" : "")], "In Paint: draw hills", { scene: "paint", button: "allow:own", own: f, way });
    const row = e.card.rows.find(r => r.id === "way");
    assert.deepEqual([row.value, row.items.map(i => i.label)], ["sketch", ["Pencil sketch", "In colour", "Outlines, filled", "As close as possible"]]);
    assert.deepEqual([e.r.state, e.log.filter(l => l.what === "picture").map(d => d.way), (await e.helper().request("sim.state")).papers ?? 1], ["done", [way ?? "sketch"], 1], e.r.result?.summary ?? e.r.reason);
    assert.match(JSON.stringify(e.card.rows), /Draw a picture: hills/);
  });
  test("asked for in four ways, each on a paper of its own that stays, and all of them beside the picture on the page", { skip, timeout: 160_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const e = await go(t, [() => kind({ subject: "hills", from: "name", actions: ["draw_sketch", "draw_in_colour", "draw_filled_outlines", "draw_true_to_picture"] }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Pencil" ? "pen" : n === "Fill" ? "fill" : "")], "In Paint: draw hills in four ways", { scene: "paint", button: "allow:own", own: f, limit: 130_000 }); // four pictures of 10-18 s each, some in two rounds: 94 to 98 s when nothing else runs
    const drawn = e.log.filter(l => l.what === "picture");
    assert.deepEqual([e.r.state, drawn.map(d => d.way), e.r.trail.steps.map(s => s.state)], ["done", ["sketch", "dots", "outlines", "close"], ["done", "done", "done", "done"]], e.r.result?.summary ?? e.r.reason);
    assert.equal(e.model.state.calls, 2, "what was learned for the first is used by the others");
    assert.match(JSON.stringify(e.card), /Draw a pencil sketch: hills.*Draw in colour: hills.*Draw outlines and fill them: hills.*Draw it true to the picture: hills/s);
    assert.equal((await e.helper().request("sim.state")).papers, 4);
    const { looks } = await e.call("seen.list", { taskId: e.taskId });
    assert.deepEqual(looks.map(l => [l.step, !!l.picture]), [["Original", true], ["Pencil sketch", true], ["In colour", true], ["Outlines, filled", true], ["As close as possible", true]]);
    if (process.env.OUT) for (const l of looks) fs.writeFileSync(path.join(process.env.OUT, `${l.n}.jpg`), Buffer.from((await e.call("seen.picture", { taskId: e.taskId, n: l.n })).data, "base64"));
  });
  test("all four are there, two of them with lines nobody meant: drawn, and said what is not right; it is no failure and nothing begins anew", { skip, timeout: 160_000 }, async t => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pkm-pic-")), "hills.png"); t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true })); fs.writeFileSync(f, landscape(5).png);
    const spoil = r => { const all = r.parts ?? [r]; for (const p of all) Object.assign(p, p.way === "sketch" ? { wrong: true, extra: 13 } : p.way === "outlines" ? { wrong: true, extra: 1 } : {}); };
    const e = await go(t, [() => kind({ subject: "hills", from: "name", actions: ["draw_sketch", "draw_in_colour", "draw_filled_outlines", "draw_true_to_picture"] }), tools((n, role) => n === "Size" && role === "slider" ? "size" : n === "Pencil" ? "pen" : n === "Fill" ? "fill" : "")], "In Paint: draw hills in four ways", { scene: "paint", button: "allow:own", own: f, limit: 130_000, spoil });
    assert.deepEqual([e.r.state, e.r.result.status, e.r.trail.steps.map(s => s.state)], ["done", "partly", ["done", "done", "done", "done"]]);
    assert.match(e.r.result.summary, /^Drawn: 4 pictures\. Not right: 13 lines too many in “Pencil sketch”, 1 line too many in “Outlines, filled”\. Pencil sketch: \d+ % like it · /);
    assert.equal((await e.helper().request("sim.state")).papers, 4, "each once");
    assert.equal((await e.call("tasks.list")).tasks.length, 1);
    assert.equal((await e.call("seen.list", { taskId: e.taskId })).looks.length, 5, "the pictures are shown");
  });
});
