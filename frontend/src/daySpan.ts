export type SpanHour = { hour: number; breakBefore: boolean };
export type SpanJob = { start: number; end: number; blocks: boolean };

export function slotSpans(hours: SpanHour[], jobs: SpanJob[]) {
  const cells: { hour: number; span: number }[] = [];
  let index = 0;
  while (index < hours.length) {
    const start = hours[index].hour * 60;
    const blocking = jobs.filter(
      (job) => job.blocks && job.start >= start && job.start < start + 60,
    );
    let span = 1;
    let end = blocking.reduce((max, job) => Math.max(max, job.end), start);
    if (blocking.length) {
      for (let next = index + 1; next < hours.length; next++) {
        const row = hours[next];
        const rowStart = row.hour * 60;
        if (rowStart >= end) break;
        // Include additional starts inside the occupied interval instead of
        // truncating the entire long block at the first overlapping booking.
        for (const job of jobs)
          if (job.blocks && job.start >= rowStart && job.start < rowStart + 60)
            end = Math.max(end, job.end);
        span++;
      }
    }
    cells.push({ hour: hours[index].hour, span });
    index += span;
  }
  return cells;
}
