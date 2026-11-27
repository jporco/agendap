export const clockMinute = (value: string) =>
  Math.floor(Date.parse(value) / 60000);
const outsideTolerance = (actual: string, planned: string) =>
  Math.abs(clockMinute(actual) - clockMinute(planned)) > 10;

/** Rendering only. Planned dates and immutable execution evidence stay intact. */
export function displayInterval(
  row: {
    starts_at: string;
    ends_at: string;
    status?: string;
    work_started_at?: string | null;
    completed_at?: string | null;
    occupied_until?: string;
  },
  planned = false,
) {
  if (planned === true)
    return { starts_at: row.starts_at, ends_at: row.ends_at };
  if (row.status === "completed" && (!row.completed_at || !row.work_started_at))
    return {
      starts_at: row.starts_at,
      ends_at: row.occupied_until || row.ends_at,
    };
  if (row.status !== "completed" || !row.completed_at)
    return { starts_at: row.starts_at, ends_at: row.ends_at };
  const completed = Date.parse(row.completed_at),
    actual = Date.parse(row.work_started_at || row.starts_at);
  if (
    !Number.isFinite(actual) ||
    !Number.isFinite(completed) ||
    completed < actual
  )
    return { starts_at: row.starts_at, ends_at: row.ends_at };
  let start = outsideTolerance(
    row.work_started_at || row.starts_at,
    row.starts_at,
  )
    ? actual
    : Date.parse(row.starts_at);
  let end = outsideTolerance(row.completed_at, row.ends_at)
    ? completed
    : Date.parse(row.ends_at);
  if (end <= start) {
    start = actual;
    end = Math.max(actual + 60000, completed);
  }
  return {
    starts_at: new Date(start).toISOString(),
    ends_at: new Date(end).toISOString(),
  };
}

export function overlappingIds(
  rows: { id: string; start: number; end: number; blocking: boolean }[],
) {
  const result = new Set<string>();
  const ordered = rows
    .filter((r) => r.blocking)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let live: typeof ordered = [];
  for (const row of ordered) {
    live = live.filter((a) => a.end > row.start);
    for (const other of live) {
      result.add(row.id);
      result.add(other.id);
    }
    live.push(row);
  }
  return result;
}

/** Compare immutable planned and real endpoints, never a rounded clock label. */
export function hasScheduleShift(row: Parameters<typeof displayInterval>[0]) {
  if (row.status !== "completed" || !row.work_started_at || !row.completed_at)
    return false;
  const planned = Date.parse(row.starts_at);
  const started = Date.parse(row.work_started_at);
  const completed = Date.parse(row.completed_at);
  return (
    completed >= started && Math.abs(started - planned) > 15 * 60_000
  );
}

export function shiftedEndpoints(row: Parameters<typeof displayInterval>[0]) {
  const start = hasScheduleShift(row);
  const completed = row.completed_at;
  return {
    start,
    end: !!(
      row.status === "completed" && row.work_started_at && completed &&
      Date.parse(completed) >= Date.parse(row.work_started_at) &&
      outsideTolerance(completed, row.ends_at)
    ),
  };
}
