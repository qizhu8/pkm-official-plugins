// What is new on the paper is judged by its form: the figures of his three runs of the real Paint (2026-12-30), and what a program must not take for them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "../dist/index.js";

const SIZE = [2305, 1296], BLACK = [0, 0, 0], RED = [237, 28, 36];
/** A figure as core/figures.rs measures it. */
const fig = (box, more = {}) => ({ box, ink: 5000, width: box[2], height: box[3], ratio: box[2] / box[3], round: .5, full: .02, closed: false, outline: BLACK, inside: [255, 255, 255], empty: true, at: [0, 0], high: 0, ...more });
const box = ([[x, y], [u, v]], t = 1) => [x * SIZE[0] - t, y * SIZE[1] - t, (u - x) * SIZE[0] + 2 * t, (v - y) * SIZE[1] + 2 * t].map(Math.round);
const all = (n, c = BLACK) => Array(n).fill(c), is = (check, way, figures, on) => judge(check, way, SIZE, figures, on).yes;

test("run 3: what he saw working counts, however thick the pen was", () => {
  const pencil = [[.2, .3], [.7, .35]], red = [[.2, .75], [.7, .8]], rect = [[.25, .25], [.65, .6]];
  assert.equal(is({ ink: "drag" }, pencil, [fig(box(pencil))], all(9)), true, "the pencil");
  assert.equal(is({ ink: "drag", colour: "red" }, red, [fig(box(red), { outline: RED })], all(9, RED)), true, "in red");
  assert.equal(is({ ink: "drag" }, pencil, [fig(box(pencil, 47), { ink: 97_000 })], all(9)), true, "95 px wide");
  assert.equal(is({ ink: "rectangle" }, rect, [fig(box(rect, 3), { closed: true, full: .99, ink: 8300 })], all(9, null)), true, "a rectangle");
  assert.equal(is({ ink: "rectangle" }, rect, [fig(box(rect, 47), { closed: true, full: .99, outline: RED, ink: 270_000 })], all(9, null)), true, "with a pen of 95 px");
  assert.equal(is({ ink: "ellipse" }, rect, [fig(box(rect, 3), { closed: true, full: .785, ink: 6000 })], all(9, null)), true, "an oval");
  assert.equal(is({ ink: "area" }, [[.45, .42]], [fig(box(rect, 3), { closed: true, full: .99, inside: RED, empty: false, ink: 418_000 })], [RED]), true, "filled");
});

test("what is not it: a rectangle that is a line of one pixel, an oval, another place, another colour, only half of it, nothing", () => {
  const rect = [[.25, .25], [.65, .6]], line = [[.2, .3], [.7, .35]], r = { ink: "rectangle" };
  assert.equal(is(r, rect, [fig([576, 3, 927, 1], { full: 1, closed: true, ratio: 927 })], all(9, null)), false, "927 × 1 px, as in run 3");
  assert.equal(is(r, rect, [fig(box(rect, 3), { closed: true, full: .785 })], all(9, null)), false);
  assert.equal(is(r, rect, [fig(box([[.35, .25], [.75, .6]], 3), { closed: true, full: .99 })], all(9, null)), false);
  assert.equal(is({ ...r, filled: true }, rect, [fig(box(rect, 3), { closed: true, full: .99 })], all(9, null)), false);
  assert.equal(is({ ink: "drag", colour: "red" }, line, [fig(box(line))], all(9)), false);
  assert.equal(is({ ink: "drag" }, line, [fig(box([[.2, .3], [.45, .325]]))], [...all(4), ...all(5, null)]), false);
  assert.equal(is({ ink: "drag" }, line, [], all(9, null)), false);
  assert.equal(is({ ink: "area" }, [[.45, .42]], [fig(box(rect, 3), { closed: true, full: .99 })], [null]), false, "an empty box is not filled");
  assert.equal(is({ ink: "line" }, rect, [fig(box(rect, 3), { closed: true, full: .99, ink: 8300 })], all(9, null)), false, "a box is no line");
});
