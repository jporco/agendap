import assert from "node:assert/strict";
import { conclusionMissing } from "../conclusionGap.ts";

const end = "2026-10-15T15:00:00.000Z";
const now = Date.parse("2026-10-15T15:40:00.000Z");

assert.equal(conclusionMissing("working", end, now), true);
assert.equal(conclusionMissing("working", end, Date.parse(end) + 10 * 60 * 1000), false);
assert.equal(conclusionMissing("completed", end, now), false);
assert.equal(conclusionMissing("scheduled", end, now), false);
