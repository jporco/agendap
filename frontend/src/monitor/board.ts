import { keepsExtraVisible, isAppointmentOverdue } from "../cardAppearance";
import { cardText } from "../cardText";

export type WallTech = {
  avatar_thumb_url?: string | null;
  id: number;
  name: string;
  specialty: string;
  is_technician: boolean;
  is_extra_technician: boolean;
  color: string;
};

export type WallJob = {
  id: number;
  technician: number;
  status: string;
  starts_at: string;
  ends_at: string;
  work_started_at?: string | null;
  completed_at?: string | null;
  paused_from?: string;
  text: string;
  when: string;
  who: string;
  shared?: boolean;
};

export function jobText(clock: string, code: string, name: string) {
  const who = cardText(`${code ? `${code} · ` : ""}${name}`);
  return `${clock} — ${who}`;
}

export function livePhase(
  job: {
    status: string;
    starts_at: string;
    work_started_at?: string | null;
    paused_from?: string;
  },
  now = Date.now(),
) {
  if (job.status === "traveling") return "travel";
  if (job.status === "working") return "visit";
  if (job.status === "paused")
    return job.paused_from === "traveling" ? "travel" : "visit";
  if (isAppointmentOverdue(job, now)) return "late";
  return "";
}

export function showStatusDot(status: string, phase: string) {
  if (status !== "scheduled") return true;
  return phase === "late";
}

const GAP = 2;
const CHROME = 18;
const LINES = 2.5;

export function clientLine(code: string, name: string) {
  return cardText(`${code ? `${code} · ` : ""}${name}`);
}

export function clockRange(start: string, end: string) {
  return `${start} · ${end}`;
}

export function wallHeading(day: string, today: string) {
  const date = new Date(`${day}T12:00:00`);
  const weekday = date.toLocaleDateString("pt-BR", { weekday: "long" });
  const full = date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const name = weekday.charAt(0).toLocaleUpperCase("pt-BR") + weekday.slice(1);
  return day === today ? `${name} · Hoje ${full}` : `${name} · ${full}`;
}

export function stackUsed(count: number, font: number) {
  if (count < 1) return 0;
  return count * (font * LINES + CHROME) + Math.max(0, count - 1) * GAP;
}

export function fitStack(height: number, count: number) {
  const min = 14;
  const max = 30;
  if (count < 1 || height <= 0) return { font: max, scroll: false };
  const gaps = Math.max(0, count - 1) * GAP;
  const raw = (height - gaps) / count;
  const font = Math.round(Math.min(max, Math.max(min, (raw - CHROME) / LINES)) * 10) / 10;
  return { font, scroll: stackUsed(count, font) > height + 1 };
}

export function nameSize(width: number, columns: number) {
  const cols = Math.max(1, columns);
  const col = (Math.max(0, width) - 8 * (cols - 1)) / cols;
  return Math.round(Math.min(26, Math.max(11, col * 0.07)));
}

export function clientSize(width: number, columns: number) {
  const cols = Math.max(1, columns);
  const col = (Math.max(0, width) - 8 * (cols - 1)) / cols;
  const text = Math.max(48, col - 36);
  const fitted = text / 9.2;
  return Math.round(Math.min(16, Math.max(10, fitted)) * 10) / 10;
}

export function nowIndex(
  rows: { ends_at: string }[],
  now: number,
  active: boolean,
) {
  if (!active) return -1;
  return rows.findIndex((row) => new Date(row.ends_at).getTime() > now);
}

export type HeaderMood = "late" | "travel" | "visit" | "paused" | "idle";

export function headerMood(
  jobs: { status: string; starts_at: string; work_started_at?: string | null }[],
  now = Date.now(),
): HeaderMood {
  const open = jobs.filter(
    (job) => job.status !== "cancelled" && job.status !== "completed",
  );
  if (open.some((job) => isAppointmentOverdue(job, now))) return "late";
  if (open.some((job) => job.status === "traveling")) return "travel";
  if (open.some((job) => job.status === "working")) return "visit";
  if (open.some((job) => job.status === "paused")) return "paused";
  return "idle";
}

export function moodCues(
  previous: Map<number, HeaderMood> | null,
  jobs: { technician: number; status: string; starts_at: string; work_started_at?: string | null }[],
  techIds: number[],
  now = Date.now(),
) {
  const next = new Map<number, HeaderMood>();
  const cues: HeaderMood[] = [];
  for (const id of techIds) {
    const mood = headerMood(
      jobs.filter((job) => job.technician === id),
      now,
    );
    next.set(id, mood);
    const old = previous?.get(id);
    if (previous && old && old !== mood && mood !== "idle") cues.push(mood);
  }
  return { next, cues };
}

export function followToday(viewing: string, previousToday: string, nextToday: string) {
  if (nextToday === previousToday || viewing !== previousToday) return viewing;
  return nextToday;
}

export function wallTechnicians(
  directory: WallTech[],
  jobs: { technician: number; status: string; completed_at?: string | null }[],
  reservations: { technician: number }[],
  absent: (id: number) => boolean,
  canExtras: boolean,
  canViewTeam: boolean,
  userId: number,
  showExtras = false,
  now?: number,
) {
  const busy = new Set(
    [
      ...jobs.filter((job) => job.status !== "cancelled"),
      ...reservations,
    ].map((row) => row.technician),
  );
  const visibleExtras = new Set([
    ...jobs.filter((job) => keepsExtraVisible(job, now))
      .map((job) => job.technician),
    ...reservations.map((row) => row.technician),
  ]);
  return directory
    .filter((tech) => tech.is_technician)
    .filter((tech) => {
      const own = !canViewTeam && tech.id === userId;
      if (!canViewTeam && !own) return false;
      const extra = tech.is_extra_technician;
      const has = busy.has(tech.id);
      if (extra && !own && !(canExtras && (visibleExtras.has(tech.id) || showExtras))) return false;
      if (absent(tech.id) && !has) return false;
      return true;
    })
    .sort(
      (a, b) =>
        Number(a.is_extra_technician) - Number(b.is_extra_technician) ||
        a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }) ||
        a.id - b.id,
    );
}

export function shownJobs(jobs: WallJob[], technicians: WallTech[]) {
  const ids = new Set(technicians.map((tech) => tech.id));
  return jobs.filter(
    (job) => job.status !== "cancelled" && ids.has(job.technician),
  );
}
