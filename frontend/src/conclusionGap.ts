const OPEN = new Set(["traveling", "working", "paused"]);

export function conclusionMissing(status: string, endsAt: string, now = Date.now()) {
  if (!OPEN.has(status)) return false;
  const end = new Date(endsAt).getTime();
  return Number.isFinite(end) && now - end > 30 * 60 * 1000;
}
