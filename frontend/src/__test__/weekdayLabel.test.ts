import assert from "node:assert/strict";
import { weekdayLabel, weekendMark } from "../weekdayLabel.ts";

assert.deepEqual(weekdayLabel("2026-10-16"), { name: "Sexta", tone: "week" });
assert.deepEqual(weekdayLabel("2026-10-17"), { name: "Sábado", tone: "sat" });
assert.deepEqual(weekdayLabel("2026-10-18"), { name: "Domingo", tone: "sun" });
assert.deepEqual(weekdayLabel("2026-10-12"), { name: "Segunda", tone: "week" });
assert.deepEqual(weekdayLabel("2026-10-13"), { name: "Terça", tone: "week" });
assert.deepEqual(weekdayLabel("2026-10-14"), { name: "Quarta", tone: "week" });
assert.deepEqual(weekdayLabel("2026-10-15"), { name: "Quinta", tone: "week" });

assert.equal(weekendMark("2026-10-16"), "");
assert.equal(weekendMark("2026-10-17"), "is-sat");
assert.equal(weekendMark("2026-10-18"), "is-sun");

console.log("weekdayLabel: ok");
