import { dayWorkPeriods, offerHours, type Hours } from "../schedule";

export type MonitorItem =
  | { kind: "free"; label: string; at: string; start: string; end: string }
  | { kind: "lunch" }
  | { kind: "job"; id: number }
  | { kind: "absence"; id: number; label: string }
  | { kind: "reserved"; id: number; label: string };

type Span = { id: number; starts_at: string; ends_at: string; status?: string };

function clock(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function label(total: number) {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function minutesOf(value: string) {
  const date = new Date(value);
  return date.getHours() * 60 + date.getMinutes();
}

function onDay(value: string, day: string) {
  const date = new Date(value);
  const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return key === day;
}

function overlaps(
  start: number,
  end: number,
  slotStart: number,
  slotEnd: number,
) {
  return start < slotEnd && end > slotStart;
}

type Mark = {
  at: number;
  order: number;
  kind: "lunch" | "slot" | "job" | "hold" | "absence";
  id?: number;
  start?: number;
  end?: number;
};

export function monitorItems(
  day: string,
  hours: Hours | null | undefined,
  jobs: Span[],
  reservations: Span[],
  absences: Span[] = [],
  now?: number,
): MonitorItem[] {
  const marks: Mark[] = [];
  let previous = -1;
  for (const period of dayWorkPeriods(day, hours)) {
    const open = clock(period.open);
    const close = clock(period.close);
    if (previous >= 0 && open > previous)
      marks.push({ at: previous, order: 0, kind: "lunch" });
    // Same full-hour offer rule as the web day grid (skip 08:30/18:30 stubs).
    for (const hour of offerHours(period.open, period.close)) {
      const start = hour * 60;
      marks.push({ at: start, order: 3, kind: "slot", start, end: start + 60 });
    }
    previous = close;
  }
  const spans: { start: number; end: number; completed?: boolean }[] = [];
  const lo = +new Date(`${day}T00:00:00`),
    hi = lo + 86400000;
  for (const job of jobs) {
    const a = Date.parse(job.starts_at),
      b = Date.parse(job.ends_at);
    if (a >= hi || b <= lo) continue;
    const start = Math.max(0, (a - lo) / 60000),
      end = Math.min(1440, Math.max((b - lo) / 60000, start + 1));
    spans.push({ start, end, completed: job.status === "completed" });
    marks.push({ at: start, order: 1, kind: "job", id: job.id, start, end });
  }
  for (const row of reservations) {
    if (!onDay(row.starts_at, day)) continue;
    const start = minutesOf(row.starts_at);
    const end = Math.max(minutesOf(row.ends_at), start + 1);
    spans.push({ start, end });
    marks.push({ at: start, order: 2, kind: "hold", id: row.id, start, end });
  }
  const dayStart = +new Date(`${day}T00:00:00`),
    dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  for (const row of absences) {
    const startAt = Math.max(dayStart, +new Date(row.starts_at)),
      endAt = Math.min(+dayEnd, +new Date(row.ends_at));
    if (endAt <= startAt) continue;
    const start = (startAt - dayStart) / 60000,
      end = (endAt - dayStart) / 60000;
    spans.push({ start, end });
    marks.push({
      at: start,
      order: 2,
      kind: "absence",
      id: row.id,
      start,
      end,
    });
  }
  marks.sort(
    (a, b) => a.at - b.at || a.order - b.order || (a.id || 0) - (b.id || 0),
  );
  const items: MonitorItem[] = [];
  for (const mark of marks) {
    if (mark.kind === "lunch") {
      items.push({ kind: "lunch" });
      continue;
    }
    if (mark.kind === "job" && mark.id !== undefined) {
      items.push({ kind: "job", id: mark.id });
      continue;
    }
    if (
      (mark.kind === "hold" || mark.kind === "absence") &&
      mark.id !== undefined &&
      mark.start !== undefined &&
      mark.end !== undefined
    ) {
      items.push({
        kind: mark.kind === "absence" ? "absence" : "reserved",
        id: mark.id,
        label: `${label(mark.start)} · ${label(mark.end)}`,
      });
      continue;
    }
    if (mark.start === undefined || mark.end === undefined) continue;
    const busy = spans.filter((span) =>
      overlaps(span.start, span.end, mark.start!, mark.end!),
    );
    if (busy.some((span) => !span.completed)) continue;
    const afterJobs = busy.length
      ? Math.ceil(Math.max(...busy.map((span) => span.end)))
      : mark.start;
    if (now !== undefined && now >= lo + mark.end * 60000 + 3600000) continue;
    const freeStart = Math.max(mark.start, afterJobs);
    if (freeStart >= mark.end) continue;
    items.push({
      kind: "free",
      label: `${label(freeStart)} · ${label(mark.end)}`,
      start: label(freeStart),
      end: label(mark.end),
      at: `${day}T${label(freeStart)}:00`,
    });
  }
  return items;
}
