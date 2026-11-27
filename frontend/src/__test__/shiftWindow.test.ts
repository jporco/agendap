import assert from "node:assert/strict";
import { shiftWindow } from "../schedule.ts";

const hours = {
  agenda_hours: {
    "0": [
      { open: "09:00", close: "12:00", on_call: false },
      { open: "14:00", close: "18:30", on_call: false },
    ],
    "2": [{ open: "14:00", close: "18:00", on_call: false }],
    "5": [{ open: "09:00", close: "12:30", on_call: false }],
    "6": [],
  },
};

const monday = "2026-10-12";
const morning = shiftWindow(monday, hours, true, false);
assert.deepEqual(morning, { start: "09:00", end: "12:00", duration: 180 });

const afternoon = shiftWindow(monday, hours, false, true);
assert.deepEqual(afternoon, { start: "14:00", end: "18:30", duration: 270 });

const both = shiftWindow(monday, hours, true, true);
assert.ok(both);
assert.equal(both.start, "09:00");
assert.equal(both.end, "18:30");
assert.equal(both.duration, 570);
assert.notEqual(both.duration, 180 + 270);
const finish = new Date(`${monday}T${both.start}:00`);
finish.setMinutes(finish.getMinutes() + both.duration);
assert.equal(finish.getHours(), 18);
assert.equal(finish.getMinutes(), 30);

const saturday = "2026-10-17";
assert.deepEqual(shiftWindow(saturday, hours, true, false), {
  start: "09:00",
  end: "12:30",
  duration: 210,
});
assert.equal(shiftWindow(saturday, hours, false, true), null);
assert.equal(shiftWindow(saturday, hours, true, true), null);

const onlyAfternoon = shiftWindow("2026-10-14", hours, true, false);
assert.deepEqual(onlyAfternoon, { start: "14:00", end: "18:00", duration: 240 });
assert.notEqual(onlyAfternoon?.start, "09:00");
assert.equal(shiftWindow("2026-10-14", hours, false, true), null);

assert.equal(shiftWindow("2026-10-18", hours, true, false), null);
assert.equal(shiftWindow("2026-10-18", hours, false, true), null);

console.log("shiftWindow: ok");
