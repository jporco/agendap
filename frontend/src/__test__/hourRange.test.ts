import assert from "node:assert/strict";
import { dayHourRows, hourRange, offerHours } from "../schedule.ts";

const split = {
  agenda_hours: {
    "0": [
      { open: "09:00", close: "12:00", on_call: false },
      { open: "14:00", close: "18:00", on_call: false },
    ],
    "2": [
      { open: "09:00", close: "12:00", on_call: false },
      { open: "14:00", close: "18:30", on_call: false },
    ],
    "3": [
      { open: "08:30", close: "12:00", on_call: false },
      { open: "14:00", close: "18:30", on_call: false },
    ],
    "5": [{ open: "09:00", close: "12:30", on_call: false }],
    "6": [],
  },
};

assert.deepEqual(offerHours("08:30", "12:00"), [9, 10, 11]);
assert.deepEqual(offerHours("14:00", "18:30"), [14, 15, 16, 17]);
assert.deepEqual(offerHours("09:00", "12:30"), [9, 10, 11]);
assert.deepEqual(offerHours("08:00", "12:00"), [8, 9, 10, 11]);

const monday = dayHourRows("2026-10-12", split, []);
assert.deepEqual(
  monday.map((row) => row.hour),
  [9, 10, 11, 14, 15, 16, 17],
);
assert.equal(
  monday.filter((row) => row.breakBefore).map((row) => row.hour).join(","),
  "14",
);
assert.equal(
  monday.some((row) => row.hour === 12 || row.hour === 13),
  false,
);
assert.deepEqual(hourRange("2026-10-12", split, []), [9, 10, 11, 14, 15, 16, 17]);

const wednesday = hourRange("2026-10-14", split, []);
assert.equal(wednesday.includes(12), false);
assert.equal(wednesday.includes(13), false);
assert.equal(wednesday.includes(14), true);
assert.equal(wednesday.includes(18), false);
assert.deepEqual(wednesday, [9, 10, 11, 14, 15, 16, 17]);
assert.equal(
  dayHourRows("2026-10-14", split, []).filter((row) => row.breakBefore).length,
  1,
);

const earlyOpen = hourRange("2026-10-15", split, []);
assert.deepEqual(earlyOpen, [9, 10, 11, 14, 15, 16, 17]);
assert.equal(earlyOpen.includes(8), false);
assert.equal(earlyOpen.includes(18), false);

const earlyJob = dayHourRows("2026-10-15", split, [
  {
    starts_at: "2026-10-15T08:30:00-03:00",
    ends_at: "2026-10-15T09:00:00-03:00",
  },
]);
assert.equal(earlyJob.some((row) => row.hour === 8), true);
assert.deepEqual(
  earlyJob.map((row) => row.hour),
  [8, 9, 10, 11, 14, 15, 16, 17],
);

const saturday = dayHourRows("2026-10-17", split, []);
assert.deepEqual(
  saturday.map((row) => row.hour),
  [9, 10, 11],
);
assert.equal(saturday.some((row) => row.breakBefore), false);

assert.deepEqual(dayHourRows("2026-10-18", split, []), []);

const gapJob = dayHourRows("2026-10-12", split, [
  {
    starts_at: "2026-10-12T13:00:00-03:00",
    ends_at: "2026-10-12T14:00:00-03:00",
  },
]);
assert.equal(gapJob.some((row) => row.hour === 13), true);
assert.equal(gapJob.find((row) => row.hour === 14)?.breakBefore, true);

const closed = hourRange("2026-10-18", split, [
  {
    starts_at: "2026-10-18T14:15:00-03:00",
    ends_at: "2026-10-18T15:15:00-03:00",
  },
]);
assert.deepEqual(closed, [14, 15]);

console.log("hourRange: ok");
