// A run goes through the whole program, breadth first: what the window shows, then what one opening shows, and so on; nothing deep before its turn.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cover, levels, nextOf, Reading, usable } from "../dist/index.js";
import { JUMPS, key, learn } from "./support/learn.mjs";
import { skip } from "./support/session.mjs";

const said = m => m.map(x => typeof x.content === "string" ? x.content : "").join("\n"), answer = functions => ({ text: JSON.stringify({ about: "x", example: { en: "Press Draw one", zh: "按 Draw one" }, functions }) });
/** What the question wants used: number and name. */
const wanted = m => [...(/pressed or set in at least one of them, the most used first:\n(.*)/.exec(said(m))?.[1] ?? "").matchAll(/(k\d+) "([^"]*)"/g)].map(x => ({ k: x[1], name: x[2] }));
const usage = () => ({ inputTokens: 1000, outputTokens: 500, copilotNanoAiu: 1e8 });

describe("a whole run", { concurrency: 3 }, () => {
test("four levels and a deep shaft: level by level, each group in turns, the shaft not before its turn", { skip, timeout: 170_000 }, async t => {
  const plan = m => { const w = wanted(m); return answer((w.length ? w : [{ k: key(m, "Draw one"), name: "Draw one" }]).map(({ k, name }) => ({ name: `Use ${name}`, area: name.split(" ")[0], expect: "It says so.", steps: [{ press: k }], check: /^(Alpha|Beta|Gamma|Shaft \d+)$|more$/.test(name) ? { opens: `${name} one` } : { text: name } }))); };
  const env = await learn(t, "Deep", Array(40).fill(plan), { scene: { deep: true }, limit: 100, usage, ms: 160_000, more: JUMPS, ask: { depth: 0 } });
  if (process.env.SHOW) console.log("TIME", JSON.stringify(env.s.time));
  assert.equal(env.s.state, "done", env.s.why);
  const { cover: c } = env.s, order = env.s.items.map(i => i.name.slice(4));
  assert.deepEqual([c.used, c.of, c.left], [c.of, c.of, []], JSON.stringify(c));
  assert.equal(c.levels[0].of, 15);
  assert.ok(c.levels.length >= 7);
  // After 30 % of all: the whole window, half of what one opening shows, and nobody was in the shaft.
  const part = order.slice(0, Math.ceil(order.length * .3 + 3)), zero = order.filter(n => /^(Draw|Edit|Look) |^(Alpha|Beta|Gamma)$/.test(n));
  assert.ok(zero.every(n => order.indexOf(n) < 16), order.join(", "));
  assert.ok(part.every(n => !/Shaft/.test(n)));
  assert.ok(order.findIndex(n => /^Shaft 5 /.test(n)) > order.findLastIndex(n => /^(Alpha|Gamma) /.test(n)), "the deep branch comes last");
  // The groups of the window in turns: each has one among the first six.
  assert.deepEqual([...new Set(order.slice(1, 13).map(n => n.split(" ")[0]))].filter(g => ["Draw", "Edit", "Look"].includes(g)).sort(), ["Draw", "Edit", "Look"]);
  assert.deepEqual(env.s.example, { en: "Press Draw one", zh: "按 Draw one" });
});

test("the limit ends it in the middle; the next run goes on with what nobody used yet, and tries nothing twice", { skip, timeout: 120_000 }, async t => {
  // The answers take a moment, so that questions asked side by side are on their way together: the limit counts them all.
  const tried = [], plan = async m => { await new Promise(r => setTimeout(r, 150)); return answer((wanted(m).length ? wanted(m) : [{ k: key(m, "Draw one"), name: "Draw one" }]).map(({ k, name }) => ({ name: `Use ${name}`, area: "x", expect: "It says so.", steps: [{ press: k }], check: /^(Alpha|Beta|Gamma|Shaft \d+)$|more$/.test(name) ? { opens: `${name} one` } : { text: name } }))); };
  const env = await learn(t, "Deep", Array(40).fill(plan), { scene: { deep: true }, limit: 1, usage: () => ({ inputTokens: 1, outputTokens: 1, copilotNanoAiu: 3e8 }), ms: 100_000, more: JUMPS });
  tried.push(...env.s.items.map(i => i.name));
  assert.deepEqual([env.s.state, env.s.why, env.s.calls], ["stopped", "limit", 3]);
  // Of three answers two are groups of five controls each: all that was paid for is tried, ten at least.
  assert.ok(env.s.cover.used >= 10 && env.s.cover.used < env.s.cover.of, JSON.stringify(env.s.cover));
  await env.call("learn.start", { app: "Deep", limit: 1 });
  await env.helper().request("sim.scene", { show: "basics", deep: true });
  await env.click("grant", "allow");
  let s; do { await new Promise(r => setTimeout(r, 60)); s = (await env.call("learn.get")).session; } while (!["done", "failed", "stopped"].includes(s.state));
  assert.ok(s.fresh >= 10 && s.items.every(i => !tried.includes(i.name)), JSON.stringify([s.why, s.items.map(i => i.name)]));
  assert.ok(s.cover.used > env.s.cover.used);
});

test("his scientific Calculator: switches, modes, values without an end and panels are done by the run itself", { skip, timeout: 170_000 }, async t => {
  const press = (m, ...names) => names.map(n => ({ press: key(m, n) }));
  const all = m => { const k = n => key(m, n), sum = (name, keys, text) => ({ name, area: "Keys", expect: "x", steps: press(m, ...keys), check: { text } }), has = n => said(m).includes(` "${n}"`); return [
    sum("Insert pi", ["Pi"], "3.14"), sum("Euler's number", ["Euler's number"], "2.71"), sum("Factorial", ["Five", "Factorial"], "120"), sum("Absolute value", ["Seven", "Positive negative", "Absolute value"], "7"),
    { name: "Angle unit", area: "Keys", expect: "x", steps: press(m, "Degrees toggle"), check: { changes: k("Degrees toggle") } }, { name: "Scientific notation", area: "Keys", expect: "x", steps: press(m, "One", "Zero", "Zero", "Scientific notation"), check: { changes: k("Display is 0") } },
    { name: "Inverse keys", area: "Keys", expect: "x", steps: press(m, "Inverse function"), check: { opens: "Cube" } }, { name: "Show trigonometry", area: "Keys", expect: "x", steps: press(m, "Trigonometry"), check: { opens: "Sine" } },
    ...(has("Sine") ? [sum("Sine", ["Nine", "Zero", "Sine"], "1")] : []),
    ...(has("Standard Calculator") ? [["Switch to Standard", "Standard Calculator"], ["Open Currency Converter", "Currency Converter"]].map(([name, n]) => ({ name, area: "Modes", expect: "x", steps: press(m, n), check: { changes: k("Scientific Calculator mode") }, undo: press(m, "Scientific Calculator") })) : []),
    sum("Wrong", ["Two", "Plus", "Two", "Equals"], "5"),
  ]; };
  const env = await learn(t, "Calculator", Array(30).fill(m => answer(all(m))), { scene: { calc: true, sci: true }, limit: 100, usage, ms: 160_000, more: JUMPS });
  assert.equal(env.s.state, "done", env.s.why);
  const ten = ["Insert pi", "Euler's number", "Factorial", "Absolute value", "Angle unit", "Scientific notation", "Inverse keys", "Show trigonometry", "Sine", "Switch to Standard", "Open Currency Converter"];
  assert.deepEqual(Object.fromEntries(ten.map(n => [n, env.of[n]])), Object.fromEntries(ten.map(n => [n, "proven"])), JSON.stringify(env.s.items.filter(i => i.state !== "proven").map(i => [i.name, i.saw, i.why])));
  assert.equal(env.of.Wrong, "partly");
});
});

test("which controls count, their level, and what comes next", () => {
  const c = (k, name, more = {}) => ({ k, role: "button", name, ...more }), all = [c("k1", "Pen", { group: "Tools" }), { ...c("k2", "Pen", { group: "Tools" }), role: "list item" }, c("k3", "Close window"), c("k4", "Vertical Small Increase", { id: "VerticalSmallIncrease" }), c("k5", "View"), c("k6", "Grid", { via: "k5" }), c("k7", "More", { via: "k5" }), c("k8", "Deep", { via: "k7" }), { k: "k9", role: "text", name: "Ready" }, c("k10", "Red", { group: "Colours" })];
  assert.deepEqual(usable(all).map(x => x.k), ["k1", "k5", "k6", "k7", "k8", "k10"]);
  assert.deepEqual(all.map(levels(all)), [0, 0, 0, 0, 0, 1, 1, 2, 0, 0]);
  assert.deepEqual(nextOf(all, new Set()).map(x => x.k), ["k1", "k5", "k10"]);
  assert.deepEqual(nextOf(all, new Set(["k1", "k5", "k10"])).map(x => x.k), ["k6", "k7"]);
  const f = { state: "proven", machine: { elements: [{ role: "button", name: "Pen" }, { role: "button", name: "Grid", via: "k5" }] } };
  assert.deepEqual(cover(all, [f, { ...f, state: "partly", machine: { elements: [{ role: "button", name: "Red" }] } }]).levels, [{ used: 1, of: 3 }, { used: 1, of: 2 }, { used: 0, of: 1 }]);
});

test("a plan is there as soon as its last bracket is written, also with brackets in its words", () => {
  const r = new Reading(), whole = '{"about":"x","functions":[{"name":"A } \\" b","steps":[{"press":"k1"}],"check":{"text":"1"}},{"name":"B","steps":[],"absent":"no"},{"name":"C","steps":[{"key":"B"}],"check":{"gone":true}}],"example":{"en":"e"}}', got = [];
  for (const [i, x] of [...whole].entries()) { const e = r.feed(x); got.push(...e.plans.map(p => [p.name, i]), ...e.bare.map(p => [p.name, i])); }
  assert.deepEqual(got.map(g => g[0]), ['A } " b', "B", "C"]);
  assert.equal(got[0][1], whole.indexOf('{"name":"B"') - 2);
});
