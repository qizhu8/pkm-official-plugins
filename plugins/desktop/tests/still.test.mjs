// After each input PKM looks whether something changed and stands still again, inside the helper, instead of waiting a fixed time: on Calculator, Notepad and
// Paint that answer after 10 to 1200 ms, with a fade, a blinking caret, a second change that comes later. What is counted: that nothing is missed, nothing is
// taken for still too early (the picture right after is the one a second later), and how long was waited for nothing.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { bin, skip } from "./support/session.mjs";
import { stdioLink } from "./support/sim.mjs";

const wait = ms => new Promise(r => setTimeout(r, ms)), median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
async function program(t, app, lag, more = {}) {
  const opens = app === "CalculatorApp.exe" ? "calc.exe" : app;
  const link = stdioLink(bin); t.after(() => link.kill()); await link.ready;
  await link.request("session.begin", { blocked: [], allowed: [], only: [app, opens], title: "", labels: {} });
  await link.request("sim.scene", { show: "basics", real: true, ...more });
  await link.request("act", { actions: [{ type: "open", app: opens }] });
  const { uiTree } = await link.request("observe", { quick: true, uiTree: { maxNodes: 900, depth: 25, places: true } });
  await link.request("sim.scene", { show: "lag", ...lag });
  const press = name => { const n = uiTree.nodes.findLast(n => n.name === name); assert.ok(n, `${name}: ${uiTree.nodes.map(n => n.name).join(", ").slice(0, 900)}`); return { type: "press_element", space: "screen", x: n.at.x, y: n.at.y, role: n.role, name, id: n.automationId ?? "" }; };
  return { link, press, act: (actions, m = {}) => link.request("act", { actions, until: "changed+still", ...m }, 30_000) };
}
/** What the window shows, as one number for each place. */
const shown = link => link.request("sim.shown");
const LAGS = { "10 ms": { ms: 10 }, "60 ms": { ms: 60 }, "300 ms": { ms: 300 }, "1200 ms": { ms: 1200 }, "a fade of 200 ms": { ms: 30, fade: 200 }, "a caret": { ms: 40, caret: [500, 300] }, "a second change 200 ms later": { ms: 40, late: 200 } };
const STEPS = {
  "CalculatorApp.exe": ({ press }) => ["Seven", "Eight", "One", "Two", "Nine", "Three", "Five", "Six", "Four", "Seven", "One", "Eight"].map(n => [press(n)]),
  "notepad.exe": () => ["a line ", "and more ", "third ", "fourth ", "fifth ", "sixth ", "seventh ", "eighth "].map(text => [{ type: "type", text }]),
  "mspaint.exe": ({ press }) => ["Rectangle", "Oval", "Line", "Rectangle", "Oval", "Line", "Rectangle", "Oval"].map((n, i) => [press(n), { type: "path", space: "screen", path: [[200 + i * 60, 230], [225 + i * 60, 250], [240 + i * 60, 280]], gapUs: 2000 }]),
};

describe("changed and still", { concurrency: 7 }, () => {
  for (const [said, lag] of Object.entries(LAGS)) test(`an answer after ${said}: none missed, none taken for still too early`, { skip, timeout: 120_000 }, async t => {
    const all = [];
    for (const [app, steps] of Object.entries(STEPS)) {
      const p = await program(t, app, lag), over = [];
      for (const [i, step] of steps(p).entries()) {
        const { status, seen } = await p.act(step), now = await shown(p.link);
        assert.deepEqual([status, seen.changed, seen.rects.length > 0], ["completed", true, true], `${app}, step ${i}: ${JSON.stringify(seen)}`);
        assert.equal(seen.since, undefined, `${app}, step ${i}: ${JSON.stringify(seen)}`);
        // (The caret goes on blinking.)
        if (i % 4 === 3 && !lag.caret) { await wait(500); assert.equal(await shown(p.link), now, `${app}, step ${i}: it was still moving`); }
        over.push(seen.stillMs - (lag.ms + (lag.fade ?? 0) + (lag.late ?? 0)));
      }
      all.push([app, over]);
    }
    // While a program is new every pause is waited out; from then on nearly no time is lost.
    const later = all.flatMap(([, o]) => o.slice(4));
    t.diagnostic(`${said}: waited for nothing ${all.map(([a, o]) => `${a} ${median(o.slice(4))} ms`).join(", ")}`);
    assert.ok(median(later) < 130, `${JSON.stringify(all)}`);
  });
  test("a press that shows nothing is said soon and is no failure; what it was about says how it is; the waiting is added up", { skip, timeout: 60_000 }, async t => {
    const p = await program(t, "CalculatorApp.exe", { ms: 20 });
    for (const n of ["Seven", "Eight", "One", "Two"]) await p.act([p.press(n)]);
    // The display stays as it is until the next digit.
    const { status, seen } = await p.act([p.press("Multiply by")]);
    assert.deepEqual([status, seen.changed, seen.on.name], ["completed", false, "Multiply by"], JSON.stringify(seen));
    assert.ok(seen.stillMs < 320, `${seen.stillMs}`);
    assert.ok(seen.waits.waited > 0 && seen.waits.waited <= seen.waits.of);
  });
});
