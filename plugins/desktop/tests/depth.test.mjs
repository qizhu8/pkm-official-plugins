// How deep a run goes: 3 levels unless he says more, then deeper from where it ended, or one branch down to its end; and where it does not go on.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Depth, doingLine, families, nextCosts, rootsOf, seenBefore, textOf, timeLeft } from "../dist/index.js";
import { JUMPS, key, learn } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const said = m => m.map(x => typeof x.content === "string" ? x.content : "").join("\n"), usage = () => ({ inputTokens: 1000, outputTokens: 500, copilotNanoAiu: 1e7 });
const wanted = m => [...(/pressed or set in at least one of them, the most used first:\n(.*)/.exec(said(m))?.[1] ?? "").matchAll(/(k\d+) "([^"]*)"/g)].map(x => ({ k: x[1], name: x[2] }));
const plan = m => { const w = wanted(m); return { text: JSON.stringify({ about: "x", functions: (w.length ? w : [{ k: key(m, "Draw one"), name: "Draw one" }]).map(({ k, name }) => ({ name: `Use ${name}`, area: name.split(" ")[0], expect: "It says so.", steps: [{ press: k }], check: /^(Alpha|Beta|Gamma|Shaft \d+)$|more$/.test(name) ? { opens: `${name} one` } : { text: name } })) }) }; };
const used = s => s.items.filter(i => i.state === "proven").map(i => i.name.slice(4));
const over = async (env, ask) => { await env.call("learn.start", { app: "Deep", limit: 100, ...ask }); await env.helper().request("sim.scene", { show: "basics", deep: true }); await env.click("grant", "allow"); for (;;) { const s = (await env.call("learn.get")).session; if (["done", "failed", "stopped"].includes(s.state)) return s; await new Promise(r => setTimeout(r, 40)); } };

describe("a run", { concurrency: 2 }, () => {
  test("3 levels: the shaft is left and that is said; deeper goes on from there and tries nothing twice", { skip, timeout: 170_000 }, async t => {
    const lines = new Set(), env = await learn(t, "Deep", Array(60).fill(plan), { scene: { deep: true }, limit: 100, usage, ms: 160_000, more: JUMPS, during: async e => { e.host.on?.("desktop.learn.changed", () => {}); const at = setInterval(async () => { const s = (await e.call("learn.get")).session; if (s?.depth) lines.add(s.depth.at); }, 60); t.after(() => clearInterval(at)); } });
    assert.equal(env.s.state, "done", env.s.why);
    assert.equal(env.s.cover.levels.length, 3, JSON.stringify(env.s.cover.levels));
    assert.deepEqual(env.s.cover.left, []);
    assert.ok(env.s.depth.deeper > 0 && env.s.depth.next === 5 && env.s.depth.of === 3 && env.s.depth.next1?.controls > 0, JSON.stringify(env.s.depth));
    assert.ok(!used(env.s).some(n => /Shaft [45678]/.test(n)));
    assert.deepEqual([...lines].filter(n => n > 3), [], "it is never at a level that was not asked for");
    const five = await over(env, { depth: 5 });
    assert.deepEqual([five.state, five.cover.levels.length, five.depth.of, five.depth.next], ["done", 5, 5, 0], JSON.stringify(five.depth));
    assert.ok(five.fresh > 0 && used(five).every(n => !used(env.s).includes(n)), used(five).join(", "));
    const all = await over(env, { depth: 0 });
    assert.deepEqual([all.state, all.depth.deeper, all.depth.next, all.cover.left], ["done", 0, undefined, []], JSON.stringify(all.depth));
    assert.ok(all.cover.levels.length >= 7);
  });
  test("one branch: only what opens from there, down to its end", { skip, timeout: 170_000 }, async t => {
    const env = await learn(t, "Deep", Array(60).fill(plan), { scene: { deep: true }, limit: 100, usage, ms: 160_000, more: JUMPS, ask: { under: { area: "beta", name: "Beta" } } }), names = used(env.s);
    assert.equal(env.s.state, "done", env.s.why);
    assert.ok(names.some(n => /^Shaft 6/.test(n)), names.join(", "));
    assert.ok(names.every(n => /^(Beta|Shaft)/.test(n)), names.join(", "));
    assert.equal(env.s.depth.under.name, "Beta");
  });
});

const c = (k, name, more = {}) => ({ k, role: "button", name, ...more });
test("a level is one opening; what is deeper is counted, not tried; the way to a branch may be opened", () => {
  const all = [c("k1", "File"), c("k2", "Export", { via: "k1" }), c("k3", "As picture", { via: "k2" }), c("k4", "PNG", { via: "k3" }), c("k5", "View"), c("k6", "Zoom", { via: "k5" })], d = new Depth(3, () => all);
  assert.deepEqual(all.filter(t => d.fits(t)).map(t => t.k), ["k1", "k2", "k3", "k5", "k6"]);
  assert.deepEqual([all.map(t => d.opens(t)).slice(0, 3), d.left([all[2]])], [[true, true, false], 1]);
  const b = new Depth(0, () => all);
  b.only(rootsOf(all, { area: "export", name: "Export" }, []));
  assert.deepEqual(all.filter(t => b.fits(t)).map(t => t.k), ["k2", "k3", "k4"]);
  assert.deepEqual(all.filter(t => b.opens(t)).map(t => t.k), ["k1", "k2", "k3", "k4"], "File is opened to get there, View is not");
});
test("in a view a command in a menu of a menu or in a dialog is written down and never pressed; what says that it opens is", () => {
  const m = { role: "menu item" }, all = [c("k1", "Filters", m), c("k2", "Normals", { ...m, via: "k1" }), c("k3", "Invert Faces Orientation", { ...m, via: "k2" }), c("k4", "Smooth...", { ...m, via: "k2" }), c("k5", "Align", { role: "check box" }), c("k6", "Process", { via: "k5" }), c("k7", "Parts", { role: "tree item", opens: true }), c("k8", "Wheel", { via: "k7" })];
  const names = (d, f) => all.filter(t => d[f](t)).map(t => t.name), view = new Depth(0, () => all, () => true), own = new Depth(0, () => all);
  assert.deepEqual([names(view, "keeps"), view.kept(), own.kept()], [["Invert Faces Orientation", "Process"], 2, 0]);
  assert.deepEqual([names(view, "fits"), names(own, "fits").length], [["Filters", "Normals", "Smooth...", "Align", "Parts", "Wheel"], 8]);
});
test("in a view a command directly in a menu is written down; a switch there, the View menu and what opens are tried", () => {
  const m = { role: "menu item" }, all = [c("k1", "Image", m), c("k2", "Rotate left", { ...m, via: "k1" }), c("k3", "Show grid", { ...m, state: "off", via: "k1" }), c("k4", "Resize…", { ...m, via: "k1" }), c("k5", "Colours", { ...m, state: "collapsed", via: "k1" }), c("k6", "视图(V)", m), c("k7", "放大", { ...m, via: "k6" })];
  const kept = view => all.filter(t => new Depth(0, () => all, () => view).keeps(t)).map(t => t.name);
  assert.deepEqual([kept(true), kept(false)], [["Rotate left"], []]);
});
test("ten tries without news close a branch; news begin the count again; the window itself is never closed", () => {
  const all = [c("k0", "Fonts"), ...Array.from({ length: 20 }, (_, i) => c(`k${i + 1}`, `f${"abcdefghijklmnopqrst"[i]}`, { via: "k0" })), c("k30", "Pen")], d = new Depth(3, () => all);
  for (let i = 1; i <= 9; i++) assert.equal(d.tried(`k${i}`, false), null);
  assert.equal(d.tried("k10", true), null);
  for (let i = 1; i <= 9; i++) assert.equal(d.tried(`k${i}`, false), null);
  assert.equal(d.tried("k10", false), "Fonts");
  assert.deepEqual([d.fits(all[15]), d.fits(all[21]), d.fits(all[0])], [false, true, false]);
  for (let i = 0; i < 30; i++) assert.equal(d.tried("k30", false), null);
});
test("a long list of the same: three stand for all; a menu of seven different things is none", () => {
  const fonts = Array.from({ length: 40 }, (_, i) => c(`k${i}`, `Font ${"abcdefgh"[i % 8]}${i}`, { role: "list item", via: "x" })), sizes = Array.from({ length: 9 }, (_, i) => c(`s${i}`, `${8 + i * 2}`, { role: "menu item", via: "y" })), menu = ["Cut", "Copy", "Paste", "Delete", "Find", "Replace", "Go to", "Select all"].map((n, i) => c(`m${i}`, n, { role: "menu item", via: "z" }));
  const as = families([...fonts, ...sizes, ...menu]), shapes = Array.from({ length: 23 }, (_, i) => c(`p${i}`, `Shape ${"abcdefghijklmnopqrstuvw"[i]}`, { role: "list item", group: "Shapes" }));
  assert.equal(families(shapes).size, 0, "each shape is something of its own");
  // Shapes and colours of a window that names no groups are 45 list items side by side.
  assert.equal(families(Array.from({ length: 45 }, (_, i) => c(`q${i}`, `Thing ${String.fromCharCode(65 + i)}`, { role: "list item" }))).size, 0);
  assert.deepEqual([40 - fonts.filter(t => as.has(t.k)).length, 9 - sizes.filter(t => as.has(t.k)).length, menu.filter(t => as.has(t.k)).length], [3, 3, 0]);
});
test("a window that was seen is known again, also with a few other things in it; small ones only when they are the same", () => {
  const a = "abcdefghijklmnopqrst".split(""), had = [new Set(a), new Set(["x", "y"])];
  assert.equal(seenBefore([...a.slice(1), "new"], had), had[0]);
  assert.equal(seenBefore(["y", "x"], had), had[1]);
  assert.equal(seenBefore(["x", "z"], had), null);
  assert.equal(seenBefore(a.slice(0, 9), had), null);
});
test("the bar says the level first, in his language; with all levels only which one", () => {
  const said = (lang, more) => doingLine({ kind: "quick", n: 14, of: 60, at: Date.now(), ...more }, textOf(lang).trail);
  assert.deepEqual([said("en", { level: 2, levels: 3 }), said("en", { level: 6 }), said("zh-hans", { level: 2, levels: 3 }), said("en", {}), said("en", { level: 2, levels: 3, left: 130_000 }), said("zh-hans", { left: 20_000 }), said("en", { level: 1, levels: 3, what: "For drawing" })], ["Level 2 of 3 · 14 of 60", "Level 6 · 14 of 60", "第 2 / 3 层 · 14 / 60", "Quick round · 14 of 60", "Level 2 of 3 · 14 of 60 · ~2 min", "快速一轮 · 14 / 60 · 不到 1 分钟", "Level 1 of 3 · 14 of 60 · For drawing"]);
});
test("what the rest takes, and what the next level costs, are reckoned from this run and never from nothing", () => {
  assert.deepEqual([timeLeft(4, 60, 9000), timeLeft(10, 60, 20_000), timeLeft(60, 60, 9000)], [undefined, 100_000, undefined]);
  const all = [c("k1", "File"), c("k2", "New", { via: "k1" }), c("k3", "Old", { via: "k1" }), c("k4", "View"), ...Array.from({ length: 4 }, (_, i) => c(`v${i}`, `v${"abcd"[i]}`, { via: "k4" }))];
  assert.deepEqual(nextCosts(all, 5, { tried: 10, ms: 20_000, nano: 1e9 }), { controls: 15, ms: 30_000, nano: 1.5e9 });
  assert.deepEqual([nextCosts(all, 0, { tried: 10, ms: 1, nano: 1 }), nextCosts(all, 5, { tried: 2, ms: 1, nano: 1 })], [null, null]);
});

test("several pictures at once: the bar says what is drawn and how long it still takes", () => {
  const said = (lang, left) => doingLine({ kind: "draw", n: 4, left, at: Date.now() - 60_000 }, textOf(lang).trail);
  assert.match(said("en", 4 * 60_000), /^Drawing 4 pictures side by side · .*4/); assert.match(said("zh-hans", 4 * 60_000), /^4 幅画同时在画 · .*4/);
  assert.doesNotMatch(said("en", 20_000), /0 min/);
});
