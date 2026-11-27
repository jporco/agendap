export function splitLeaving<T extends { id: number; status: string }>(
  previous: T[],
  incoming: T[],
) {
  const byId = new Map(incoming.map((row) => [row.id, row]));
  const live = new Set(
    incoming.filter((row) => row.status !== "cancelled").map((row) => row.id),
  );
  const cancelled: T[] = [];
  const gone: T[] = [];
  for (const row of previous) {
    if (row.status === "cancelled" || live.has(row.id)) continue;
    if (byId.get(row.id)?.status === "cancelled") cancelled.push(row);
    else gone.push(row);
  }
  return { cancelled, gone };
}

export function freshCompletions<T extends { id: number; status: string }>(
  previous: T[],
  incoming: T[],
) {
  const prior = new Map(previous.map((row) => [row.id, row.status]));
  return incoming.filter((row) => {
    const old = prior.get(row.id);
    return old !== undefined && old !== "completed" && row.status === "completed";
  });
}

/** Status entered now (e.g. traveling / working) for card pulse effects. */
export function freshStatusHits<T extends { id: number; status: string; technician: number }>(
  previous: T[],
  incoming: T[],
  statuses: string[],
) {
  if (!previous.length) return [] as T[];
  const want = new Set(statuses);
  const prior = new Map(previous.map((row) => [row.id, row.status]));
  return incoming.filter((row) => {
    const old = prior.get(row.id);
    return old !== undefined && old !== row.status && want.has(row.status);
  });
}

export function changedIds<
  T extends { id: number; status: string; starts_at: string; text: string },
>(previous: T[], incoming: T[]) {
  const prior = new Map(
    previous.map((row) => [row.id, `${row.status}|${row.starts_at}|${row.text}`]),
  );
  return incoming
    .filter((row) => {
      const old = prior.get(row.id);
      return (
        old !== undefined &&
        old !== `${row.status}|${row.starts_at}|${row.text}` &&
        row.status !== "cancelled"
      );
    })
    .map((row) => row.id);
}

/** Job ids that just appeared (not in previous poll). Skips first paint. */
export function freshEntrants<T extends { id: number; status: string }>(
  previous: T[],
  incoming: T[],
  hasBaseline = previous.length > 0,
) {
  if (!hasBaseline) return [] as number[];
  const prior = new Set(previous.map((row) => row.id));
  return [
    ...new Set(
      incoming
        .filter((row) => !prior.has(row.id) && row.status !== "cancelled")
        .map((row) => row.id),
    ),
  ];
}
