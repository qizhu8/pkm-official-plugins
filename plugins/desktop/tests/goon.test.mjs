// Learning goes on: three runs of one program, a stop in the middle, another version, a fault of ours. The helper is real, the program and the model are not.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { planned, queueOf, remap } from "../dist/index.js";
import { patient } from "./support/learn.mjs";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true }, DRAG = { drag: [[.2, .3], [.5, .6]] };
const said = m => m.map(x => typeof x.content === "string" ? x.content : "").join("\n");
const key = (m, name) => { const l = said(m).split("\n").find(x => x.includes(` "${name}"`) && /^k\d+ /.test(x)); assert.ok(l, `${name} is in the list`); return l.split(" ")[0]; };
/** All this program can do, as a model would plan it; the wrong ones are wrong until it is told what was seen. */
const ALL = m => { const k = n => key(m, n), p = k("Pencil"); return [
  { name: "Draw a line", area: "Draw", role: "draw", expect: "Draws.", steps: [{ press: p }, DRAG], check: { ink: "line" } },
  { name: "Draw in red", area: "Colour", role: "colour", expect: "Red.", steps: [{ press: p }, { press: k("Red") }, DRAG], check: { ink: "line", colour: "red" } },
  { name: "Undo", area: "Edit", role: "undo", expect: "Takes it back.", steps: [{ press: p }, DRAG, { key: "Ctrl+Z" }], check: { gone: true } },
  { name: "Draw a box", area: "Draw", expect: "A box.", steps: [{ press: k(/Rectangle.*ellipse/.test(said(m)) || /another way|did not come out/i.test(said(m)) ? "Rectangle" : "Oval") }, DRAG], check: { ink: "rectangle" } },
  { name: "Draw an oval", area: "Draw", expect: "An oval.", steps: [{ press: k("Oval") }, DRAG], check: { ink: "ellipse" } },
  { name: "Fill", area: "Draw", role: "fill", expect: "Fills.", steps: [{ press: k("Rectangle") }, DRAG, { press: k("Fill") }, { point: [.35, .45] }], check: { ink: "area" } },
  { name: "Wider", area: "Size", role: "size", expect: "Wider.", steps: [{ press: p }, { set: k("Size"), to: .7 }, DRAG], check: { width: "more" } },
  { name: "Zoom in", area: "View", role: "zoom", expect: "Larger.", steps: [{ press: k("Zoom in") }], check: { value: k("Zoom"), is: "more" } },
]; };
const answer = functions => ({ text: JSON.stringify({ about: "It draws.", functions }) });
async function start(t, script) {
  const asked = [], env = await setup(t, patient(script).map(f => m => { asked.push(said(m)); return f(m); }), { usage: () => ({ inputTokens: 1000, outputTokens: 500, copilotNanoAiu: 2e8 }) });
  const call = (m, a = {}) => env.host.call("pkm.desktop", m, a, undefined, USER);
  const run = async (args = {}, { version = "11.2", during } = {}) => {
    const { taskId } = await call("learn.start", { app: "Paint", limit: 1, ...args });
    await env.helper().request("sim.scene", { show: "basics", real: true, version });
    await env.click("grant", "allow");
    await during?.({ ...env, call, taskId });
    for (const end = Date.now() + 80_000; ;) { const s = (await call("learn.get")).session; if (["done", "failed", "stopped"].includes(s.state)) { const { text } = await call("learn.copy"); return { s, taskId, log: JSON.parse(text.slice(text.indexOf("\n{"))).log, of: Object.fromEntries(s.items.map(i => [i.name, i.state])), manual: (await call("learn.get")).manuals[0] }; } if (Date.now() > end) throw new Error(JSON.stringify(s)); await new Promise(r => setTimeout(r, 40)); }
  };
  return { ...env, call, run, asked };
}
const tried = r => r.log.filter(x => x.what === "tried").map(x => x.name);

describe("it goes on where it ended", { concurrency: 4 }, () => {
test("three runs: nothing proven is tried twice, what failed gets another way with what was seen, menus are not opened again, and it ends when there is nothing new", { skip, timeout: 200_000 }, async t => {
  let may = 4;
  const env = await start(t, Array(60).fill(m => answer(ALL(m).slice(0, may))));
  const one = await env.run({ limit: 100 });
  // The box was planned with the wrong button; the second plan got what the program showed.
  assert.deepEqual([one.s.state, one.of, tried(one).filter(n => n === "Draw a box").length], ["done", { "Draw a line": "proven", "Draw in red": "proven", Undo: "proven", "Draw a box": "proven" }, 2], one.s.why);
  assert.match(env.asked.find(a => /take ANOTHER way/.test(a)), /"name":"Draw a box"[\s\S]*"saw":"oval /);
  may = 8;
  const two = await env.run({ limit: 100 });
  assert.deepEqual([tried(two), two.s.before, two.s.fresh, two.s.known], [["Draw an oval", "Fill", "Wider", "Zoom in"], 4, 4, true], two.s.why);
  assert.match(env.asked.at(-1), /Proven already, as tools: Draw a line \[\{"press":"k\d+"/);
  const three = await env.run({ limit: 100 });
  assert.deepEqual([three.s.state, tried(three), three.s.fresh, three.s.before], ["done", [], 0, 8]);
});

test("another version: what was proven is tried once more with its own plan, no model; what does not work there any more is said", { skip, timeout: 120_000 }, async t => {
  const env = await start(t, [m => answer(ALL(m).slice(0, 3)), () => answer([])]);
  await env.run();
  const r = await env.run({}, { version: "12.0" });
  assert.deepEqual([tried(r), r.s.confirmed, r.s.fresh, r.s.known], [["Draw a line", "Draw in red", "Undo"], 3, 0, undefined], r.s.why);
  assert.ok(r.manual.functions.every(f => f.proof.version.startsWith("12")));
});

test("stopped in the middle, it goes on with the plans that are there, before any model; look only costs nothing; start over keeps what he showed", { skip, timeout: 160_000 }, async t => {
  const env = await start(t, [m => answer(ALL(m).slice(0, 6)), () => answer([]), () => answer([])]);
  const one = await env.run({}, { during: async ({ call }) => { for (const end = Date.now() + 40_000; Date.now() < end; await new Promise(r => setTimeout(r, 15))) if ((await call("learn.get")).session?.fresh >= 1) break; await call("learn.stop"); } });
  assert.equal(one.s.state, "stopped");
  const n = one.s.fresh, two = await env.run({ limit: 1 }, {});
  assert.deepEqual([two.s.before, tried(two).length >= 6 - n - 1, tried(two).includes("Draw a line")], [n, true, false], JSON.stringify([n, tried(two)]));
  assert.ok(two.log.findIndex(x => x.what === "model") === -1 || two.log.findIndex(x => x.what === "model") > two.log.findIndex(x => x.what === "tried"));
  const look = await env.run({ look: true, limit: 0 });
  assert.deepEqual([look.s.state, look.s.calls, look.s.spent, tried(look), look.s.things > 40], ["done", 0, 0, [], true], look.s.why);
  await assert.rejects(env.call("learn.start", { app: "Paint", limit: 1.5 }), /whole number/);
  await assert.rejects(env.call("learn.limit", { limit: 50 }), /nothing is being learned/);
});

test("what comes when; a plan finds its controls again under other numbers", () => {
  const f = (id, state, machine, more = {}) => ({ id, name: id, area: "", labels: [], sentence: "", steps: ["x"], check: "", cautions: [], unknown: [], sources: [], by: "pkm", at: 1, state, machine, ...more }), plan = { steps: [{ press: "k1" }], check: { gone: true } }, t = (steps, version = "1.0") => ({ at: 1, version, steps, saw: "" });
  const m = { version: "1.0", functions: [f("never", "new", {}), f("failed", "partly", { plan, tries: [t("a")] }), f("twice", "partly", { plan, tries: [t("a"), t("b")] }), f("same", "partly", { plan, tries: [t("a"), t("a")] }), f("ours", "new", { plan }), f("harm", "new", { plan, refused: true }), f("needed", "new", {}, { tasks: ["t"] })] }, ids = q => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v.map(x => x.id)]));
  assert.deepEqual(ids(queueOf(m, "1.0")), { sure: [], check: [], ready: ["ours"], open: ["needed", "same", "failed", "never"], given: ["twice", "harm"] });
  assert.deepEqual(ids(queueOf(m, "1.0", ["twice"])).open[0], "twice");
  assert.deepEqual(ids(queueOf(m, "2.0")).given, ["harm"], "in a new version it may be tried again");
  const things = [{ k: "k7", role: "button", name: "Pen", id: "P" }, { k: "k8", role: "menu item", name: "Line", via: "k7" }], is = { k: "k1", role: "button", name: "Pencil", id: "P" };
  assert.deepEqual(remap({ steps: [{ press: "k1" }], check: { selected: "k1" } }, [is], things), { steps: [{ press: "k7" }], check: { selected: "k7" } });
  assert.equal(remap(plan, [{ k: "k1", role: "button", name: "Gone" }], things), null);
  assert.deepEqual([planned(10), planned(100), planned(5000)], [8, 25, 179]);
});
});
