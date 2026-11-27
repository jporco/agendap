type Job = {
  id: number;
  technician: number;
  partner_ids?: number[];
  starts_at: string;
  status: string;
};

function onCrew(job: Job, technician: number) {
  return (
    job.technician === technician ||
    (job.partner_ids || []).includes(technician)
  );
}

/** Gap from scheduled start to the next same-day job for that technician. */
export function untilNextLabel(
  jobs: Job[],
  technician: number,
  date: string,
  time: string,
  excludeId?: number,
): string {
  if (!technician || !date || !time) return "";
  const start = Date.parse(`${date}T${time}:00`);
  if (!Number.isFinite(start)) return "";
  const sameDay = (iso: string) => {
    const at = new Date(iso);
    if (!Number.isFinite(at.getTime())) return false;
    const y = at.getFullYear();
    const m = String(at.getMonth() + 1).padStart(2, "0");
    const d = String(at.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}` === date;
  };
  let next = Infinity;
  for (const job of jobs) {
    if (job.status === "cancelled") continue;
    if (excludeId && job.id === excludeId) continue;
    if (!onCrew(job, technician)) continue;
    const at = Date.parse(job.starts_at);
    if (!Number.isFinite(at) || at <= start) continue;
    if (!sameDay(job.starts_at)) continue;
    if (at < next) next = at;
  }
  if (!Number.isFinite(next)) return "";
  const minutes = Math.round((next - start) / 60000);
  if (minutes <= 0) return "";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")} até o próximo`;
}
