import assert from "node:assert/strict";
import { agendaStatusDot } from "../cardAppearance.ts";

const past = "2020-01-01T08:00:00";
const future = "2099-01-01T08:00:00";
const now = Date.parse("2026-10-15T12:00:00");

assert.equal(agendaStatusDot({ status: "scheduled", starts_at: future }, now), "");
assert.equal(
  agendaStatusDot({ status: "scheduled", starts_at: past, work_started_at: null }, now),
  "red",
);
assert.equal(agendaStatusDot({ status: "traveling", starts_at: past }, now), "orange");
assert.equal(agendaStatusDot({ status: "working", starts_at: past }, now), "sky");
assert.equal(agendaStatusDot({ status: "paused", starts_at: past }, now), "purple");
assert.equal(agendaStatusDot({ status: "completed", starts_at: past }, now), "gray");
assert.equal(agendaStatusDot({ status: "cancelled", starts_at: past }, now), "");
