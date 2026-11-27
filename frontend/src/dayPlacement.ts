/** Daily layout only. The card/preview always retains its original timestamps. */
export function dayPlacement(
  day: string,
  item: { starts_at: string; ends_at: string },
  fallbackMinute = 0,
) {
  const start = Date.parse(item.starts_at),
    end = Math.max(start + 1, Date.parse(item.ends_at));
  const lo = +new Date(`${day}T00:00:00`),
    next = new Date(lo);
  next.setDate(next.getDate() + 1);
  const hi = +next;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start >= hi ||
    end <= lo
  )
    return null;
  // Midnight is exclusive: finishing exactly at midnight belongs to the prior day.
  const crossesDay = start < lo || end >= hi;
  if (!crossesDay) return { ...item, crossesDay: false };
  const anchor =
    start >= lo
      ? start
      : end <= hi
        ? Math.max(lo, end - 1)
        : lo + fallbackMinute * 60000;
  const safe = Math.max(lo, Math.min(hi - 1, anchor));
  return {
    starts_at: new Date(safe).toISOString(),
    ends_at: new Date(
      Math.min(
        hi,
        lo + (Math.floor((safe - lo) / 3600000) + 1) * 3600000,
        safe + 60000,
      ),
    ).toISOString(),
    crossesDay: true,
  };
}
