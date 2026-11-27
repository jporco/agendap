import type { Absence } from "../calendarBlocks";
import type { AbsenceKind, AbsencePlan } from "./absenceForm";

function localParts(value: string) {
  const day = new Date(value);
  if (!Number.isFinite(+day)) throw Error("Informe um período válido.");
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  const time = `${String(day.getHours()).padStart(2, "0")}:${String(day.getMinutes()).padStart(2, "0")}`;
  return { date, time };
}

/** Prefill the single-interval editor from a persisted absence. */
export function absenceEditPlan(row: Absence): {
  plan: Extract<AbsencePlan, { mode: "hours" }>;
  technician: string;
  kind: AbsenceKind;
  note: string;
} {
  const start = localParts(row.starts_at);
  const end = localParts(row.ends_at);
  return {
    plan: {
      mode: "hours",
      start: start.date,
      end: end.date,
      from: start.time,
      to: end.time,
    },
    technician: String(row.technician),
    kind: row.kind === "vacation" ? "vacation" : "leave",
    note: row.note || "",
  };
}
