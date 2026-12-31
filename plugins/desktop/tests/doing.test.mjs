// The bar at the program never says nothing: it opens, it looks (how many buttons), it thinks (for how long), it tries (what, which of how many).
import assert from "node:assert/strict";
import { test } from "node:test";
import { panel } from "../dist/index.js";
import { setup, skip } from "./support/session.mjs";

const USER = { actor: "user:local", userAction: true };
test("a learning run says from the first moment what it does", { skip, timeout: 60_000 }, async t => {
  const plan = (k, name) => ({ name, area: "Draw", expect: name, steps: [{ press: k("Pencil") }, { drag: [[.2, .3], [.5, .6]] }], check: { ink: "line" } });
  const env = await setup(t, [async m => { await new Promise(r => setTimeout(r, 4600)); const text = JSON.stringify(m), k = n => new RegExp(`(k\\d+) button \\\\+"${n}`).exec(text)[1]; return { text: JSON.stringify({ about: "", functions: [plan(k, "Draw a line"), plan(k, "Draw again")] }) }; }]);
  const said = [];
  await env.host.call("pkm.desktop", "learn.start", { app: "Paint", limit: 1 }, undefined, USER);
  await env.helper().request("sim.scene", { show: "basics" });
  await env.click("grant", "allow");
  for (let s; !["done", "failed", "stopped"].includes(s); await new Promise(r => setTimeout(r, 40))) {
    const now = (await env.helper().request("sim.state")).overlay?.panel?.trail?.now;
    if (now && now !== said.at(-1)) said.push(now);
    s = (await env.host.call("pkm.desktop", "learn.get", {}, undefined, USER)).session.state;
  }
  const all = said.join("\n");
  assert.match(all, /Opening Paint\n(Looking at the buttons.*\n)?Thinking what to try/, all);
  assert.match(all, /Thinking what to try\nThinking what to try · 3 s/, all);
  assert.match(all, /Level 1 of 3 · Trying: Draw a line \(1 of 2\)\n(.*\n)*Level 1 of 3 · Trying: Draw again \(2 of 2\)/, all);
  assert.doesNotMatch(all, /Choosing the next step|Looking at the screen/, all);
});
test("each state in both languages; an ordinary task counts the seconds, too", () => {
  const r = doing => ({ state: "running", goal: "x", steps: [], usage: {}, trail: { steps: [], manual: [], asks: null }, ...(doing ? { doing: { at: Date.now(), ...doing } } : {}) }), now = (d, lang) => panel(r(d), "choosing", lang).trail;
  assert.deepEqual([now({ kind: "open", what: "Calculator" }, "en").now, now({ kind: "try", what: "平方根", n: 3, of: 12 }, "zh-hans").now, now({ kind: "think", at: Date.now() - 6500 }, "zh-hans").now], ["Opening Calculator", "正在试：平方根（3 / 12）", "正在想试什么 · 6 秒"]);
  const look = now({ kind: "look", n: 91 }, "en");
  assert.deepEqual([look.now, look.sum, look.how], ["Looking at the buttons", "91 buttons found · 0:00", undefined]);
  assert.deepEqual([1000, 4000].map(ms => now({ kind: "look", what: "View", at: Date.now() - ms }, "en").now), ["Looking at the buttons", "Opening the menu View"]);
  assert.equal(panel(r(), "choosing", "en", undefined, 0, Date.now() - 7200).trail.now, "Choosing the next step · 7 s");
  for (const p of [panel(r({ kind: "look", n: 91 }), "looking", "en"), panel(r(), "looking", "en"), panel(r(), "choosing", "zh-hans")]) assert.ok(!p.steps.some(s => s.text === p.trail.now), "one text is there once");
});
