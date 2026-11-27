import { dateKey } from "./api";
import type { Appointment } from "./types";
import type { Reservation } from "./calendarBlocks";

export type CalendarEntry =
  | { kind: "appointment"; value: Appointment }
  | { kind: "reservation"; value: Reservation };

// Sort both sources once, without mutating API data or comparing offset strings.
export function entriesByDay(
  appointments: Appointment[],
  reservations: Reservation[],
  interval: (row: Appointment) => {starts_at:string;ends_at:string} = (row) => row,
) {
  const entries: CalendarEntry[] = [
    ...appointments.map((value) => ({ kind: "appointment" as const, value })),
    ...reservations.map((value) => ({ kind: "reservation" as const, value })),
  ];
  const at = (entry:CalendarEntry) => entry.kind === "appointment" ? interval(entry.value).starts_at : entry.value.starts_at;
  entries.sort(
    (a, b) =>
      Date.parse(at(a)) - Date.parse(at(b)) ||
      a.kind.localeCompare(b.kind) ||
      a.value.id - b.value.id,
  );
  const days = new Map<string, CalendarEntry[]>();
  for (const entry of entries) {
    const day = dateKey(new Date(at(entry)));
    if (!days.has(day)) days.set(day, []);
    days.get(day)!.push(entry);
  }
  return days;
}
