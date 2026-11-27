import type { Client } from "./types";

type HoursClient = Pick<
  Client,
  "business_hours_enabled" | "business_hours" | "business_on_call_days"
>;

const DAY = 86400000;
const MINUTE = 60000;
const localClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

// A UTC-shaped calendar value, used only for arithmetic on local dates.
function civil(instant: number) {
  const parts = localClock.formatToParts(instant);
  const part = (name: string) =>
    Number(parts.find((value) => value.type === name)?.value);
  return Date.UTC(
    part("year"), part("month") - 1, part("day"),
    part("hour"), part("minute"), part("second"),
  );
}

function instant(calendar: number) {
  let result = calendar;
  for (let attempt = 0; attempt < 4; attempt++) {
    const delta = calendar - civil(result);
    if (!delta) return result;
    result += delta;
  }
  // Nonexistent wall times during historical daylight-saving transitions.
  return null;
}

function minutes(value: unknown, closing = false) {
  if (closing && value === "24:00") return 1440;
  if (typeof value !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))
    return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export type ClientHoursCheck = {
  status: "disabled" | "inside" | "outside" | "unknown";
  outsideStart?: boolean;
  onCall?: boolean;
};

/** Check the entire half-open interval, independently of the device timezone.
 * On-call days (including legacy timed on-call rows) never mean normal opening.
 * Missing configuration is unknown; an explicit empty schedule means closed.
 */
export function checkClientHours(
  client: HoursClient | null | undefined,
  start: Date,
  end: Date,
): ClientHoursCheck {
  const lo = +start, hi = +end;
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo)
    throw new Error("Informe início e término válidos para o atendimento.");
  if (!client?.business_hours_enabled) return { status: "disabled" };
  const hours = client.business_hours;
  if (!hours || typeof hours !== "object" || Array.isArray(hours))
    return { status: "unknown" };
  const callDays = client.business_on_call_days ?? [];
  if (!Array.isArray(callDays) || callDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))
    return { status: "unknown" };
  const days = new Set(callDays);
  const weekly: { day: number; open: number; close: number }[] = [];
  for (const [day, rows] of Object.entries(hours)) {
    if (!/^[0-6]$/.test(day) || !Array.isArray(rows)) return { status: "unknown" };
    for (const row of rows) {
      if (!row || typeof row.on_call !== "boolean") return { status: "unknown" };
      const open = minutes(row.open), close = minutes(row.close, true);
      if (open === null || close === null || open === close)
        return { status: "unknown" };
      if (row.on_call) days.add(Number(day));
      else weekly.push({ day: Number(day), open, close: close < open ? close + 1440 : close });
    }
  }
  const localStart = civil(lo), localEnd = civil(hi - 1);
  const firstDay = Math.floor(localStart / DAY) * DAY;
  const lastDay = Math.floor(localEnd / DAY) * DAY;
  // UI appointments are short; bound malformed/unexpected intervals safely.
  if (lastDay - firstDay > 366 * DAY) return { status: "unknown" };
  const periods: [number, number][] = [], onCall: [number, number][] = [];
  for (let date = firstDay - DAY; date <= lastDay; date += DAY) {
    const day = (new Date(date).getUTCDay() + 6) % 7;
    if (days.has(day)) {
      const a = instant(date), b = instant(date + DAY);
      if (a === null || b === null) return { status: "unknown" };
      onCall.push([a, b]);
    }
    for (const row of weekly.filter((period) => period.day === day)) {
      const a = instant(date + row.open * MINUTE), b = instant(date + row.close * MINUTE);
      if (a === null || b === null) return { status: "unknown" };
      periods.push([a, b]);
    }
  }
  const outsideStart = !periods.some(([a, b]) => a <= lo && lo < b);
  let covered = lo;
  const gaps: [number, number][] = [];
  for (const [a, b] of periods.sort((a, b) => a[0] - b[0])) {
    if (b <= covered || a >= hi) continue;
    if (a > covered) gaps.push([covered, a]);
    covered = Math.max(covered, b);
    if (covered >= hi) break;
  }
  if (covered < hi) gaps.push([covered, hi]);
  if (!gaps.length) return { status: "inside" };
  return {
    status: "outside", outsideStart,
    onCall: gaps.some(([a, b]) => onCall.some(([c, d]) => a < d && b > c)),
  };
}

export function clientHoursWarning(
  client: HoursClient | null | undefined,
  start: Date,
  end: Date,
) {
  const check = checkClientHours(client, start, end);
  if (check.status === "disabled" || check.status === "inside") return "";
  if (check.status === "unknown")
    return "Não foi possível verificar os horários de funcionamento deste cliente. Deseja agendar mesmo assim?";
  return (
    (check.outsideStart
      ? "O início do atendimento está fora do horário de funcionamento do cliente."
      : "Parte do atendimento está fora do horário de funcionamento do cliente, incluindo intervalos de fechamento.") +
    (check.onCall ? " Há plantão cadastrado no período; ele não equivale ao funcionamento normal." : "") +
    " Deseja agendar mesmo assim?"
  );
}
