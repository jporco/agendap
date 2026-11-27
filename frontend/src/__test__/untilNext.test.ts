import assert from "node:assert/strict";
import { untilNextLabel } from "../untilNext.ts";

const day = "2026-11-12";
const jobs = [
  {
    id: 1,
    technician: 10,
    starts_at: `${day}T09:00:00`,
    status: "scheduled",
  },
  {
    id: 2,
    technician: 10,
    starts_at: `${day}T14:00:00`,
    status: "scheduled",
  },
  {
    id: 3,
    technician: 10,
    starts_at: "2026-11-13T08:00:00",
    status: "scheduled",
  },
  {
    id: 4,
    technician: 11,
    starts_at: `${day}T12:00:00`,
    status: "scheduled",
  },
];

assert.equal(
  untilNextLabel(jobs, 10, day, "11:00"),
  "03:00 até o próximo",
);
assert.equal(untilNextLabel(jobs, 10, day, "15:00"), "");
assert.equal(untilNextLabel(jobs, 10, day, "08:00"), "01:00 até o próximo");
assert.equal(untilNextLabel(jobs, 11, day, "11:00"), "01:00 até o próximo");
assert.equal(untilNextLabel(jobs, 10, day, "09:00", 1), "05:00 até o próximo");
assert.equal(
  untilNextLabel(
    [...jobs, { id: 5, technician: 10, partner_ids: [10], starts_at: `${day}T12:30:00`, status: "cancelled" }],
    10,
    day,
    "11:00",
  ),
  "03:00 até o próximo",
);

console.log("untilNext: ok");
