import assert from "node:assert/strict";
import { dayColumnCount, splitRows } from "../dayColumns.ts";

assert.equal(dayColumnCount(1400, 0), 0);
assert.equal(dayColumnCount(1400, 1), 1);
assert.equal(dayColumnCount(360, 1), 1);

assert.equal(dayColumnCount(360, 6), 1);
assert.equal(dayColumnCount(519, 6), 1);

assert.equal(dayColumnCount(520, 6), 2);
assert.equal(dayColumnCount(700, 6), 2);
assert.equal(dayColumnCount(880, 6), 2);

assert.equal(dayColumnCount(960, 6), 3);
assert.equal(dayColumnCount(1100, 6), 3);
assert.equal(dayColumnCount(1100, 5), 3);

assert.equal(dayColumnCount(1400, 6), 4);
assert.equal(dayColumnCount(2000, 6), 4);
assert.equal(dayColumnCount(2000, 5), 4);

assert.equal(dayColumnCount(1200, 3), 3);
assert.equal(dayColumnCount(700, 3), 2);
assert.equal(dayColumnCount(1400, 4), 4);
assert.equal(dayColumnCount(800, 4), 2);

assert.equal(dayColumnCount(0, 6), 3);

assert.deepEqual(
  splitRows([1, 2, 3, 4, 5, 6], dayColumnCount(1400, 6)).map((row) => row.length),
  [4, 2],
);
assert.deepEqual(
  splitRows([1, 2, 3, 4, 5, 6], dayColumnCount(1100, 6)).map((row) => row.length),
  [3, 3],
);
assert.deepEqual(
  splitRows([1, 2, 3, 4, 5], dayColumnCount(1100, 5)).map((row) => row.length),
  [3, 2],
);

console.log("dayColumns: ok");
