import assert from "node:assert/strict";
import { dayFromArrow } from "../../dayKeys";
import {
  fitStack,
  followToday,
  headerMood,
  jobText,
  moodCues,
  livePhase,
  showStatusDot,
  clientSize,
  nameSize,
  shownJobs,
  wallTechnicians,
  type WallJob,
  type WallTech,
} from "../board";
import {
  changedIds,
  freshCompletions,
  freshEntrants,
  splitLeaving,
} from "../changes";
import { monitorItems } from "../slots";
import { monitorEmptyDay } from "../emptyDay";

const tech = (id: number, extra = false): WallTech => ({
  id,
  name: id === 1 ? "Diogo" : "Késsyo",
  specialty: "external",
  is_technician: true,
  is_extra_technician: extra,
  color: "#1769db",
});

const job = (id: number, technician: number, status = "scheduled"): WallJob => ({
  id,
  technician,
  status,
  starts_at: "2026-10-14T10:00:00",
  ends_at: "2026-10-14T11:00:00",
  text: `${id}`,
  when: "10:00 · 11:00",
  who: `${id}`,
});

const packed = fitStack(220, 12);
assert.equal(packed.scroll, true);
const open = fitStack(800, 3);
assert.equal(open.scroll, false);
assert.ok(open.font > packed.font);
assert.ok(nameSize(1400, 3) > nameSize(700, 6));
assert.ok(clientSize(1600, 2) > clientSize(1200, 7));
assert.ok(clientSize(1200, 7) < 15);
const today = new Date(2026, 9, 14, 12);
assert.equal(dayFromArrow("ArrowRight", "2026-10-14", today), "2026-10-15");
assert.equal(dayFromArrow("ArrowLeft", "2026-10-14", today), "2026-10-13");
assert.equal(dayFromArrow("ArrowUp", "2026-10-01", today), "2026-10-14");
assert.equal(dayFromArrow("ArrowDown", "2026-10-20", today), "2026-10-14");

const long = "DISTRIBUICAO DE ALIMENTOS LTDA " + "X".repeat(40);
const line = jobText("17:00", "045673", long);
assert.ok(line.length > 35);
assert.equal(line.startsWith("17:00 — 045673 · "), true);
assert.ok(line.endsWith(long.trim()));

assert.equal(
  livePhase({ status: "traveling", starts_at: "2026-10-14T10:00:00" }),
  "travel",
);
assert.equal(
  livePhase({ status: "working", starts_at: "2026-10-14T10:00:00" }),
  "visit",
);
assert.equal(
  livePhase({
    status: "paused",
    paused_from: "traveling",
    starts_at: "2026-10-14T10:00:00",
  }),
  "travel",
);
assert.equal(
  livePhase(
    { status: "scheduled", starts_at: "2020-01-01T08:00:00" },
    Date.parse("2026-10-14T12:00:00"),
  ),
  "late",
);
assert.equal(
  livePhase({ status: "completed", starts_at: "2020-01-01T08:00:00" }),
  "",
);
assert.equal(showStatusDot("scheduled", ""), false);
assert.equal(showStatusDot("scheduled", "late"), true);
assert.equal(showStatusDot("traveling", "travel"), true);
assert.equal(showStatusDot("working", "visit"), true);
assert.equal(showStatusDot("paused", "visit"), true);
assert.equal(showStatusDot("completed", ""), true);
assert.equal(showStatusDot("cancelled", ""), true);

const columns = wallTechnicians(
  [tech(1), tech(2, true), { ...tech(3), name: "Ana", is_technician: false }],
  [job(9, 2)],
  [],
  () => false,
  true,
  true,
  1,
);
assert.deepEqual(columns.map((row) => row.id), [1, 2]);
assert.deepEqual(
  wallTechnicians([tech(1), tech(2, true)], [], [], () => false, true, true, 1).map(
    (row) => row.id,
  ),
  [1],
);
assert.deepEqual(
  wallTechnicians([tech(1), tech(2, true)], [job(9, 2)], [], (id) => id === 1, true, true, 1).map(
    (row) => row.id,
  ),
  [2],
);
assert.deepEqual(
  wallTechnicians([tech(1), tech(2, true)], [], [], () => false, true, true, 1, true).map(
    (row) => row.id,
  ),
  [1, 2],
);
assert.equal(followToday("2026-10-14", "2026-10-14", "2026-10-15"), "2026-10-15");
assert.equal(followToday("2026-10-13", "2026-10-14", "2026-10-15"), "2026-10-13");
assert.equal(followToday("2026-10-14", "2026-10-14", "2026-10-14"), "2026-10-14");

const visible = shownJobs([job(1, 1), job(2, 2, "cancelled"), job(3, 9)], [tech(1)]);
assert.deepEqual(visible.map((row) => row.id), [1]);

const prior = [job(1, 1), job(2, 1, "working")];
const next = [job(2, 1, "completed"), { ...job(1, 1), status: "cancelled" }];
const leaving = splitLeaving(prior, next);
assert.deepEqual(leaving.cancelled.map((row) => row.id), [1]);
assert.deepEqual(leaving.gone.map((row) => row.id), []);
assert.deepEqual(changedIds(prior, next), [2]);
assert.deepEqual(splitLeaving(prior, [job(2, 1)]).gone.map((row) => row.id), [1]);

const store = {
  agenda_hours: {
    "2": [
      { open: "09:00", close: "12:00", on_call: false },
      { open: "14:00", close: "16:00", on_call: false },
    ],
  },
};
const wall = monitorItems(
  "2026-10-14",
  store,
  [{ id: 7, starts_at: "2026-10-14T10:00:00", ends_at: "2026-10-14T11:30:00" }],
  [],
);
assert.deepEqual(
  wall.map((row) => (row.kind === "free" ? row.label : row.kind === "job" ? row.id : row.kind)),
  ["09:00 · 10:00", 7, "lunch", "14:00 · 15:00", "15:00 · 16:00"],
);
const tight = monitorItems(
  "2026-10-14",
  {
    agenda_hours: {
      "2": [{ open: "09:00", close: "11:00", on_call: false }],
    },
  },
  [],
  [],
);
assert.equal(tight.some((row) => row.kind === "lunch"), false);
assert.equal(tight.filter((row) => row.kind === "free").length, 2);

const early = monitorItems(
  "2026-10-14",
  store,
  [
    { id: 1, starts_at: "2026-10-14T08:30:00", ends_at: "2026-10-14T09:30:00" },
    { id: 2, starts_at: "2026-10-14T09:30:00", ends_at: "2026-10-14T10:30:00" },
  ],
  [],
);
assert.deepEqual(
  early.map((row) => (row.kind === "free" ? row.label : row.kind === "job" ? row.id : row.kind)),
  [1, 2, "11:00 · 12:00", "lunch", "14:00 · 15:00", "15:00 · 16:00"],
);
const span = monitorItems(
  "2026-10-14",
  store,
  [{ id: 3, starts_at: "2026-10-14T10:00:00", ends_at: "2026-10-14T12:00:00" }],
  [],
);
assert.deepEqual(
  span.map((row) => (row.kind === "free" ? row.label : row.kind === "job" ? row.id : row.kind)),
  ["09:00 · 10:00", 3, "lunch", "14:00 · 15:00", "15:00 · 16:00"],
);

const edged = monitorItems(
  "2026-10-14",
  {
    agenda_hours: {
      "2": [
        { open: "08:30", close: "12:00", on_call: false },
        { open: "14:00", close: "18:30", on_call: false },
      ],
    },
  },
  [],
  [],
);
const edgedFree = edged
  .filter((row) => row.kind === "free")
  .map((row) => (row.kind === "free" ? row.label : row));
assert.deepEqual(edgedFree, [
  "09:00 · 10:00",
  "10:00 · 11:00",
  "11:00 · 12:00",
  "14:00 · 15:00",
  "15:00 · 16:00",
  "16:00 · 17:00",
  "17:00 · 18:00",
]);
assert.equal(edgedFree.some((label) => String(label).startsWith("08:30")), false);
assert.equal(edgedFree.some((label) => String(label).startsWith("18:00")), false);
assert.equal(edged.some((row) => row.kind === "lunch"), true);

const edgedJob = monitorItems(
  "2026-10-14",
  {
    agenda_hours: {
      "2": [
        { open: "08:30", close: "12:00", on_call: false },
        { open: "14:00", close: "18:30", on_call: false },
      ],
    },
  },
  [{ id: 9, starts_at: "2026-10-14T08:30:00", ends_at: "2026-10-14T09:00:00" }],
  [],
);
assert.equal(edgedJob[0]?.kind, "job");
assert.equal(edgedJob[0] && edgedJob[0].kind === "job" ? edgedJob[0].id : null, 9);
assert.equal(
  edgedJob.some((row) => row.kind === "free" && row.label.startsWith("08:30")),
  false,
);

const later = Date.parse("2026-10-14T12:00:00");
assert.equal(headerMood([{ status: "scheduled", starts_at: "2026-10-14T15:00:00" }], later), "idle");
assert.equal(headerMood([{ status: "scheduled", starts_at: "2026-10-14T08:00:00" }], later), "late");
assert.equal(headerMood([{ status: "traveling", starts_at: "2026-10-14T08:00:00" }], later), "travel");
assert.equal(headerMood([{ status: "working", starts_at: "2026-10-14T08:00:00" }], later), "visit");
assert.equal(headerMood([{ status: "paused", starts_at: "2026-10-14T08:00:00" }], later), "paused");
assert.equal(headerMood([{ status: "completed", starts_at: "2026-10-14T08:00:00" }], later), "idle");
assert.equal(
  headerMood(
    [
      { status: "traveling", starts_at: "2026-10-14T11:00:00" },
      { status: "scheduled", starts_at: "2026-10-14T08:00:00" },
    ],
    later,
  ),
  "late",
);

const first = moodCues(null, [{ technician: 1, status: "traveling", starts_at: "2026-10-14T08:00:00" }], [1], later);
assert.deepEqual(first.cues, []);
const again = moodCues(first.next, [{ technician: 1, status: "working", starts_at: "2026-10-14T08:00:00" }], [1], later);
assert.deepEqual(again.cues, ["visit"]);
const idle = moodCues(again.next, [{ technician: 1, status: "completed", starts_at: "2026-10-14T08:00:00" }], [1], later);
assert.deepEqual(idle.cues, []);

const done = freshCompletions(
  [job(4, 1, "working")],
  [job(4, 1, "completed")],
);
assert.deepEqual(done.map((row) => row.id), [4]);
assert.deepEqual(freshCompletions([], [job(4, 1, "completed")]), []);
assert.deepEqual(
  freshCompletions([job(4, 1, "completed")], [job(4, 1, "completed")]).map((row) => row.id),
  [],
);

assert.deepEqual(freshEntrants([], [job(5, 1)]), []);
assert.deepEqual(freshEntrants([job(1, 1)], [job(1, 1), job(5, 1)]), [5]);
assert.deepEqual(
  freshEntrants([job(1, 1)], [job(1, 1), job(5, 1), { ...job(5, 2) }]),
  [5],
);
assert.deepEqual(
  freshEntrants([job(1, 1)], [job(1, 1), job(6, 1, "cancelled")]),
  [],
);

const sunday = "2026-11-08";
const monday = "2026-11-09";
const jobSpan = {
  starts_at: "2026-11-08T09:00:00",
  ends_at: "2026-11-08T10:00:00",
};
assert.equal(monitorEmptyDay(sunday, null, false, []), "sunday");
assert.equal(monitorEmptyDay(sunday, null, true, [jobSpan]), null);
assert.equal(monitorEmptyDay(sunday, "Finados", false, []), "holiday");
assert.equal(monitorEmptyDay(sunday, "Finados", true, [jobSpan]), null);
assert.equal(monitorEmptyDay(monday, null, false, []), null);
assert.equal(monitorEmptyDay(monday, "Padroeira", false, []), "holiday");

console.log("monitor tests: ok");

const completedAt = "2026-10-14T12:00:00Z";
const completionTime = Date.parse(completedAt);
const recentExtra = { ...job(20, 2, "completed"), completed_at: completedAt };
const extraIds = (jobs: typeof recentExtra[], elapsed: number, show = false) =>
  wallTechnicians([tech(1), tech(2, true)], jobs, [], () => false, true, true, 1, show,
    completionTime + elapsed).map((person) => person.id);
assert.deepEqual(extraIds([recentExtra], 30 * 60_000 - 1), [1, 2]);
assert.deepEqual(extraIds([recentExtra], 30 * 60_000), [1]);
assert.deepEqual(extraIds([recentExtra], 30 * 60_000, true), [1, 2]);
assert.deepEqual(extraIds([recentExtra, { ...recentExtra, status: "scheduled" }], 30 * 60_000), [1, 2]);
