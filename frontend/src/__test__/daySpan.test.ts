import assert from "node:assert/strict";
import { clipText } from "../cardText.ts";
import { slotSpans } from "../daySpan.ts";

const hours = [8, 9, 10, 11, 14, 15].map((hour, index) => ({
  hour,
  breakBefore: hour === 14,
}));

assert.deepEqual(
  slotSpans(hours, [
    { start: 8 * 60 + 30, end: 9 * 60 + 30, blocks: true },
    { start: 9 * 60 + 30, end: 12 * 60 + 30, blocks: true },
  ]).map((row) => [row.hour, row.span]),
  [
    [8, 4],
    [14, 1],
    [15, 1],
  ],
);
const fullDay = [9, 10, 11, 14, 15, 16, 17, 18].map((hour) => ({
  hour,
  breakBefore: hour === 14,
}));
assert.deepEqual(
  slotSpans(fullDay, [{ start: 9 * 60, end: 18 * 60 + 30, blocks: true }]).map(
    (row) => [row.hour, row.span],
  ),
  [[9, 8]],
);
assert.equal(clipText("013944 · GB INVESTIMENTOS LTDA"), "013944 · GB INVESTIM...");
assert.equal(clipText("LMP"), "LMP");

console.log("daySpan: ok");
