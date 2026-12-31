// A drawing with a high figure and something a person would point at is not good, and the words say what it is. What is wrong is found in the helper (core/faults.rs).
import assert from "node:assert/strict";
import { test } from "node:test";
import * as desktop from "../dist/index.js";
const { goodEnough, nearEnough, pictureText, wrongText } = desktop, said = desktop.drawnSaid ?? desktop.said;

test("100 of 100 without its bolt holes is not good, and says so in two languages", () => {
  const d = { ok: true, way: "sketch", strokes: 900, seconds: 40, ...said({ bright: 100, lines: 100, wrong: true, missing: 6, extra: 1 }) };
  assert.equal(goodEnough(d), false);
  assert.equal(nearEnough(d), true, "the same drawn once more would not help: nothing is drawn because of it");
  assert.equal(wrongText(d), "6 small outlines are missing, 1 line too many");
  assert.equal(wrongText(d, "zh-hans"), "少了 6 个小轮廓，多了 1 条线");
  assert.match(pictureText(d), /NOT RIGHT: 6 small outlines are missing, 1 line too many/); assert.doesNotMatch(pictureText(d), /^done/);
});
test("a right one stays good, by its figure as before", () => {
  for (const r of [{ bright: 80, lines: 70 }, { like: 90, most: 95, bare: 0 }]) { const d = { ok: true, ...said(r) }; assert.ok(goodEnough(d)); assert.equal(wrongText(d), ""); }
  assert.equal(goodEnough({ ok: true, ...said({ like: 40, most: 95, bare: 9 }) }), false);
});
