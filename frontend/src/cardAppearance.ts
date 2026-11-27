export function isAppointmentOverdue(
  appointment: {
    status: string;
    starts_at: string;
    work_started_at?: string | null;
  },
  now = Date.now(),
) {
  return (
    appointment.status === "scheduled" &&
    !appointment.work_started_at &&
    new Date(appointment.starts_at).getTime() < now
  );
}

const STATUS_DOT = {
  late: "red",
  travel: "orange",
  work: "sky",
  pause: "purple",
  done: "gray",
} as const;

export function agendaStatusDot(
  appointment: {
    status: string;
    starts_at: string;
    work_started_at?: string | null;
  },
  now = Date.now(),
) {
  if (isAppointmentOverdue(appointment, now)) return STATUS_DOT.late;
  if (appointment.status === "traveling") return STATUS_DOT.travel;
  if (appointment.status === "working") return STATUS_DOT.work;
  if (appointment.status === "paused") return STATUS_DOT.pause;
  if (appointment.status === "completed") return STATUS_DOT.done;
  return "";
}

export function keepsExtraVisible(
  job: { status: string; completed_at?: string | null },
  now?: number,
) {
  if (job.status === "cancelled") return false;
  if (now === undefined || job.status !== "completed" || !job.completed_at) return true;
  const completed = Date.parse(job.completed_at);
  return !Number.isFinite(completed) || now < completed + 30 * 60_000;
}
