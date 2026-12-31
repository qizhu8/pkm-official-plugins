// How a dragging tool makes its ink is worked out from a few measured drags and holds for sizes that were never tried. The tools here are made up; what they
// do is known only to the test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fitDrag, offBy, placeDrag } from "../dist/index.js";

/** `pen`: its width; `jitter`: the measuring is so many px wrong now and then. */
const tool = (how, pen = 4, jitter = 0) => (start, end, n = 0) => { const [l, t, r, b] = how(start, end), h = pen / 2, j = n % 2 ? jitter : -jitter; return [l - h + j, t - h, r + h, b + h - j]; };
const box = ([a, b], [c, d]) => [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)], centre = ([a, b], [c, d]) => [a - Math.abs(c - a), b - Math.abs(d - b), a + Math.abs(c - a), b + Math.abs(d - b)];
const regular = pick => ([a, b], [c, d]) => { const s = pick(Math.abs(c - a), Math.abs(d - b)); return box([a, b], [a + Math.sign(c - a) * s, b + Math.sign(d - b) * s]); };
/** Wide, tall, small, large, and from bottom right to top left. */
const WAYS = [[[100, 100], [260, 150]], [[300, 90], [340, 260]], [[400, 100], [424, 118]], [[100, 300], [380, 520]], [[700, 420], [520, 310]]];
const learn = (make, more = {}) => fitDrag(WAYS.map(([start, end], n) => ({ start, end, ink: make(start, end, n), ...more })), more.line);

for (const [name, how, kind] of [["from the press to the release", box, "box"], ["around the press", centre, "centre"], ["regular, by the longer side", regular(Math.max), "longer"], ["regular, by the shorter side", regular(Math.min), "shorter"]]) test(`a tool that draws ${name}: a size never tried is right to a pixel`, () => {
  const make = tool(how, 5, 1), rule = learn(make), want = { x: 211, y: 77, width: kind.endsWith("er") ? 120 : 200, height: 120 };
  assert.deepEqual([rule.kind, rule.err <= 2, rule.least, rule.tried], [kind, true, 24, 5]);
  const { start, end } = placeDrag(rule, want), ink = make(start, end), [l, t, r, b] = ink;
  assert.ok(Math.max(Math.abs(l - want.x), Math.abs(t - want.y), Math.abs(r - l - want.width), Math.abs(b - t - want.height)) <= 3, `${ink}`);
  assert.ok(offBy(rule, start, end, ink) <= 1.5, `${offBy(rule, start, end, ink)}`);
});

test("where the ink touches its box is kept: the tips of a rhombus lie in the middles", () => {
  assert.deepEqual(learn(tool(box), { sides: [[.49, .51], [.48, .52], [.49, .51], [.48, .52]] }).sides, [[.49, .51], [.48, .52], [.49, .51], [.48, .52]]);
  assert.equal(learn(tool(box)).sides, undefined);
});

test("a line goes from the press to the release; it is no box, and a box is no line", () => {
  const line = learn(tool(box, 2), { line: true });
  assert.deepEqual(placeDrag(line, { from: [10.4, 20], to: [300, 90.6] }), { start: [10, 20], end: [300, 91] });
  assert.equal(placeDrag(line, { x: 1, y: 1, width: 50, height: 50 }), null);
  assert.equal(placeDrag(learn(tool(box)), { from: [1, 1], to: [9, 9] }), null);
});

test("nothing is claimed from too little or from what fits no habit; what a tool cannot make is said", () => {
  const same = [0, 1, 2].map(n => ({ start: [n * 100, 0], end: [n * 100 + 60, 30], ink: [n * 100 - 2, -2, n * 100 + 62, 32] })), square = [30, 60, 90].map(s => ({ start: [0, 0], end: [s, s], ink: [0, 0, s, s] }));
  assert.deepEqual([fitDrag([]), fitDrag(same.slice(0, 2)), fitDrag(same), fitDrag(square)], [null, null, null, null], "too few, one size, squares only");
  assert.equal(fitDrag(WAYS.map(([start, end], n) => ({ start, end, ink: [n * 40, 0, n * 90, 77] }))), null);
  assert.equal(placeDrag(learn(tool(regular(Math.max))), { x: 0, y: 0, width: 200, height: 120 }), null, "a regular one is never 200 × 120");
  assert.equal(placeDrag(learn(tool(box, 8)), { x: 0, y: 0, width: 5, height: 5 }), null, "smaller than its pen");
});
