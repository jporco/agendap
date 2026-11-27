/** Board narrower than this is one column (phone). */
const PHONE_WIDTH = 520;

/** Target width before another technician column is added. */
const COLUMN_WIDTH = 280;

/** Five or more technicians never share one row. */
const ROW_CAP = 4;

/**
 * How many technician columns fit on one day-view row.
 * One column only under phone width. Otherwise at least two.
 * A row stops at 4, and a tight 4-up or 3-up row drops to 3 or 2.
 */
export function dayColumnCount(width: number, technicians: number): number {
  const count = Math.max(0, Math.floor(technicians));
  if (count <= 1) return count;
  if (!(width > 0)) return Math.min(count, 3);
  if (width < PHONE_WIDTH) return 1;

  const fit = Math.floor(width / COLUMN_WIDTH);
  let columns = Math.min(count, ROW_CAP, Math.max(2, fit));
  if (columns >= 4 && width / 4 < 320) columns = 3;
  if (columns >= 3 && width / 3 < 300) columns = 2;
  return Math.max(2, Math.min(columns, count));
}

export function splitRows<T>(items: readonly T[], columns: number): T[][] {
  const size = Math.max(1, Math.floor(columns) || 1);
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    rows.push(items.slice(index, index + size));
  return rows;
}
