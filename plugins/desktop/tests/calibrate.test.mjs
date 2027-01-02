// Places in the program's own coordinates: found by moving the pointer only, in any window that says where it is; checked at the place itself before anything is pressed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { calibrate as C, curve as V } from "../dist/index.js";

/** A window with a view at 300,200 of 800 × 500 that says something about the pointer. */
function program(say, view = { k: .5, x: -100, y: 40, flip: false }) {
  const s = { view, moved: [], at: [0, 0] }, units = ([x, y]) => [(x - 300) * s.view.k + s.view.x, (s.view.flip ? -1 : 1) * (y - 200) * s.view.k + s.view.y];
  return Object.assign(s, { eyes: { wait: 50, move: async p => { s.at = p; s.moved.push(p); }, read: async () => [{ role: "text", name: "Sheet 3 of 12" }, { role: "text", name: "960 × 540px", automationId: "Size" }, { role: "slider", name: "Zoom 100" }, ...say(...units(s.at), s)] }, units });
}
const text = name => [{ role: "text", name }], AREA = [300, 200, 800, 500];
const SAYS = { "a picture, whole pixels": [(x, y) => text(`${Math.floor(x)}, ${Math.floor(y)}px`), { k: 1, x: 0, y: 0 }], "a drawing in mm, up is more": [(x, y) => text(`X: ${x.toFixed(2)}  Y: ${y.toFixed(2)} mm`), { k: .25, x: -60, y: 90, flip: true }], "two fields": [(x, y) => [{ role: "edit", name: "East", value: x.toFixed(4) }, { role: "edit", name: "North", value: y.toFixed(4) }], { k: .0012, x: 8.5, y: 47.4, flip: true }],
  "a decimal comma": [(x, y) => text(`${x.toFixed(1).replace(".", ",")} ; ${y.toFixed(1).replace(".", ",")}`), { k: .3, x: 5, y: 5 }], "zoomed in, eight points of the screen for one": [(x, y) => text(`${Math.floor(x)}, ${Math.floor(y)}`), { k: .125, x: 200, y: 100 }], "a clock beside it": [(x, y) => [...text(`12:4${Date.now() % 10}`), ...text(`${Math.round(x)} / ${Math.round(y)}`)], { k: 2, x: 0, y: 0 }] };
for (const [name, [say, view]] of Object.entries(SAYS)) test(name, async () => {
  const p = program(say, view), c = new C.Calibrated(p.eyes, AREA), want = p.units([777, 431]).map(v => Math.round(v * 100) / 100), r = await c.aim(want), is = p.units(r.at);
  assert.ok(Math.hypot((is[0] - want[0]) / view.k, (is[1] - want[1]) / view.k) <= Math.max(1.5, 1.1 / view.k), `${r.at}: ${is} instead of ${want}`);
});
test("zoomed, scrolled or moved since: seen at the place itself, before anything is pressed", async () => {
  const [say, view] = SAYS["a drawing in mm, up is more"], p = program(say, view), c = new C.Calibrated(p.eyes, AREA);
  await c.aim([20, 30]); const n = p.moved.length;
  p.view = { ...view, x: -20 }; let r = await c.aim([20, 30]); assert.ok(Math.abs(p.units(r.at)[0] - 20) < .3, "scrolled"); assert.ok(p.moved.length - n <= 3, "no whole new start for that");
  p.view = { k: .1, x: 0, y: 40, flip: true }; r = await c.aim([20, 30]); assert.ok(Math.abs(p.units(r.at)[0] - 20) < .12 && Math.abs(p.units(r.at)[1] - 30) < .12, "zoomed");
});
test("what does not follow the pointer is never taken for its place; out of sight is said with what is in sight", async () => {
  await assert.rejects(new C.Calibrated(program(() => text("12, 40")).eyes, AREA).aim([1, 1]), /does not say where the pointer is/);
  await assert.rejects(new C.Calibrated(program(() => text(`${Math.round(Math.random() * 900)}, ${Math.round(Math.random() * 900)}`)).eyes, AREA).aim([1, 1]), /does not say/);
  await assert.rejects(new C.Calibrated(program((x, y) => text(`${Math.round(x)}, ${Math.round(y)}`), { k: 1, x: 0, y: 0 }).eyes, AREA).aim([5000, 10]), /not in sight: the view shows 0 to 800 across and 0 to 500 down/);
});
test("the axes of a graph in a window of another size: what is right is not called wrong, and what is wrong stays wrong", () => {
  const drawn = (f, s, w) => Array.from({ length: w >> 1 }, (_, i) => [i * 2, s.y - f((i * 2 - s.x) / s.unit) * s.unit]).filter(p => p[1] > 0 && p[1] < 400);
  const before = { x: 300, y: 200, unit: 30, of: [600, 400] }, now = { x: 450, y: 200, unit: 45 };
  const fits = (f, text, s, kept = before, w = 900) => { const at = drawn(f, s, w), axes = V.axesFor(kept, at, text, w, 400); return !!axes && V.offBy(at, text, axes).px <= 4; };
  assert.ok(fits(x => x * x / 4, "x^2/4", now)); assert.ok(fits(x => x / 2 + 1, "x/2+1", now)); assert.ok(fits(x => x / 2 + 1, "x/2+1", before, before, 600));
  assert.ok(!fits(x => x / 2 + 3, "x/2+1", now), "another line"); assert.ok(!fits(x => x / 2 + 3, "x/2+1", before, before, 600));
});
