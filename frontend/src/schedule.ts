import type { BusinessHours } from "./types";
export type Hours = {
  agenda_hours?: BusinessHours;
  week_start?: string | null;
  week_end?: string | null;
  saturday_start?: string | null;
  saturday_end?: string | null;
  sunday_start?: string | null;
  sunday_end?: string | null;
};

export function companyHours(hours: Hours | null | undefined): BusinessHours {
  if (hours?.agenda_hours && Object.keys(hours.agenda_hours).length)
    return hours.agenda_hours;
  const result: BusinessHours = {};
  for (let day = 0; day < 7; day++) {
    const a =
      day < 5
        ? hours?.week_start || "08:00"
        : day === 5
          ? hours?.saturday_start
          : hours?.sunday_start;
    const b =
      day < 5
        ? hours?.week_end || "19:00"
        : day === 5
          ? hours?.saturday_end
          : hours?.sunday_end;
    result[String(day)] =
      a && b
        ? [{ open: a.slice(0, 5), close: b.slice(0, 5), on_call: false }]
        : [];
  }
  return result;
}
function periods(date: string, hours: Hours | null | undefined) {
  const config = companyHours(hours),
    base = new Date(`${date}T00:00:00`),
    rows: [number, number][] = [];
  for (let offset = -1; offset <= 1; offset++) {
    const day = new Date(base);
    day.setDate(day.getDate() + offset);
    const index = (day.getDay() + 6) % 7;
    for (const row of config[String(index)] || []) {
      const a = minutes(row.open),
        b = minutes(row.close);
      if (a === null || b === null || a === b || row.on_call) continue;
      rows.push([
        day.getTime() + a * 60000,
        day.getTime() + (b < a ? b + 1440 : b) * 60000,
      ]);
    }
  }
  return rows.sort((a, b) => a[0] - b[0]);
}

function minutes(value: string | null | undefined) {
  if (!value) return null;
  const [hour, minute] = value.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return hour * 60 + minute;
}

function pair(date: string, hours: Hours | null | undefined) {
  const day = new Date(`${date}T12:00:00`).getDay();
  if (!hours) return ["08:00", "19:00"] as const;
  if (day === 0) return [hours.sunday_start, hours.sunday_end] as const;
  if (day === 6) return [hours.saturday_start, hours.saturday_end] as const;
  return [hours.week_start || "08:00", hours.week_end || "19:00"] as const;
}

export function outsideWorkHours(
  start: Date,
  end: Date,
  hours: Hours | null | undefined,
) {
  const date = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  let covered = start.getTime();
  for (const [a, b] of periods(date, hours)) {
    if (b <= covered) continue;
    if (a > covered) return true;
    covered = Math.max(covered, b);
    if (covered >= end.getTime()) return false;
  }
  return true;
}

export const outsideWorkHoursMessage =
  "Horário fora da jornada de trabalho. Deseja realmente marcar este atendimento?";

function clockMinutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function dayWorkPeriods(date: string, hours: Hours | null | undefined) {
  const lo = +new Date(`${date}T00:00:00`),
    next = new Date(lo);
  next.setDate(next.getDate() + 1);
  const hi = +next;
  const clock = (point: number) => {
    const minute = Math.round((point - lo) / 60000);
    return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  };
  return periods(date, hours)
    .filter(([a, b]) => a < hi && b > lo)
    .map(([a, b]) => ({
      open: clock(Math.max(lo, a)),
      close: clock(Math.min(hi, b)),
    }));
}

/** Find the real opening inside a grid row, including partial-hour shifts. */
export function workRowWindow(
  periods: { open: string; close: string }[],
  start: number,
  end = start + 60,
) {
  for (const row of periods) {
    const a = Math.max(start, clockMinutes(row.open)),
      b = Math.min(end, clockMinutes(row.close));
    if (a < b) return { start: a, end: b };
  }
  return null;
}

function shiftSpan(open: string, close: string) {
  const duration = clockMinutes(close) - clockMinutes(open);
  if (duration < 1) return null;
  return { start: open, end: close, duration };
}

export function shiftWindow(
  date: string,
  hours: Hours | null | undefined,
  morning: boolean,
  afternoon: boolean,
) {
  if (!morning && !afternoon) return null;
  const periods = dayWorkPeriods(date, hours);
  const first = periods[0];
  const later = periods.length > 1 ? periods[periods.length - 1] : undefined;
  if (morning && afternoon) {
    if (!first || !later) return null;
    return shiftSpan(first.open, later.close);
  }
  if (morning) return first ? shiftSpan(first.open, first.close) : null;
  return later ? shiftSpan(later.open, later.close) : null;
}

export type HourRow = { hour: number; breakBefore: boolean };

/**
 * Full clock-hour slots offered as standard "Livre" inside a work period.
 * Partial edges (e.g. 08:30–09:00, 18:00–18:30) stay in real hours for
 * stats/booking, but are not listed as empty free rows.
 */
export function offerHours(open: string, close: string) {
  const start = clockMinutes(open);
  const end = clockMinutes(close);
  const list: number[] = [];
  if (end <= start) return list;
  const first = Math.ceil(start / 60);
  const last = Math.floor(end / 60);
  for (let hour = first; hour < last; hour++) list.push(hour);
  return list;
}

function spannedHours(
  date: string,
  item: { starts_at: string; ends_at: string },
) {
  const dayStart = new Date(`${date}T00:00:00`).getTime();
  const dayEnd = dayStart + 86400000;
  const begin = Math.max(dayStart, new Date(item.starts_at).getTime());
  const finish = Math.min(dayEnd, new Date(item.ends_at).getTime());
  if (finish <= dayStart || begin >= dayEnd) return [];
  const first = new Date(begin).getHours();
  const last = Math.min(24, Math.ceil((finish - dayStart) / 3600000));
  const list: number[] = [];
  for (let hour = first; hour < last; hour++) list.push(hour);
  return list;
}

export function dayHourRows(
  date: string,
  hours: Hours | null | undefined,
  appointments: { starts_at: string; ends_at: string }[],
) {
  const rows = new Map<number, boolean>();
  let previous = -1;
  for (const period of dayWorkPeriods(date, hours)) {
    const open = clockMinutes(period.open);
    const gap = previous >= 0 && open > previous;
    offerHours(period.open, period.close).forEach((hour, index) => {
      rows.set(hour, Boolean(rows.get(hour)) || (index === 0 && gap));
    });
    previous = clockMinutes(period.close);
  }
  for (const item of appointments)
    for (const hour of spannedHours(date, item))
      if (!rows.has(hour)) rows.set(hour, false);
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, breakBefore]) => ({ hour, breakBefore }));
}

export function hourRange(
  date: string,
  hours: Hours | null | undefined,
  appointments: { starts_at: string; ends_at: string }[],
) {
  return dayHourRows(date, hours, appointments).map((row) => row.hour);
}
