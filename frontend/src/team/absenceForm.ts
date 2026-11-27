import { dayWorkPeriods, type Hours } from "../schedule";

export type AbsenceKind = "leave" | "vacation";
export type AbsencePlan =
  | { mode: "" }
  | { mode: "days"; start: string; end: string }
  | { mode: "hours"; start: string; end: string; from: string; to: string }
  | {
      mode: "weekly";
      start: string;
      end: string;
      days: number[];
      from: string;
      to: string;
      wholeDay: boolean;
    }
  | { mode: "shift"; day: string; shift: "morning" | "afternoon" };

export function newAbsencePlan(
  mode: AbsencePlan["mode"],
  day: string,
): AbsencePlan {
  switch (mode) {
    case "days":
      return { mode, start: day, end: day };
    case "hours":
      return { mode, start: day, end: day, from: "08:00", to: "18:00" };
    case "weekly":
      return {
        mode,
        start: day,
        end: day,
        days: [],
        wholeDay: true,
        from: "08:00",
        to: "18:00",
      };
    case "shift":
      return { mode, day, shift: "morning" };
    default:
      return { mode: "" };
  }
}

function parseDay(value: string) {
  const day = new Date(`${value}T00:00:00`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(+day) ||
    dayKey(day) !== value
  )
    throw Error("Informe uma data válida.");
  return day;
}
function dayKey(day: Date) {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}
function nextDay(day: Date) {
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  return next;
}
function at(day: string, clock: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock))
    throw Error("Informe um horário válido.");
  parseDay(day);
  return new Date(`${day}T${clock}:00`);
}
function interval(start: Date, end: Date) {
  if (!(end > start)) throw Error("O fim deve ser depois do início.");
  return { starts_at: start.toISOString(), ends_at: end.toISOString() };
}

/** Split configured working periods at noon; keep lunch gaps and closed days. */
export function absenceShiftPeriods(
  day: string,
  hours: Hours,
  shift: "morning" | "afternoon",
) {
  if (!day) return [];
  return dayWorkPeriods(day, hours)
    .map(({ open, close }) => ({
      open: shift === "morning" ? open : open < "12:00" ? "12:00" : open,
      close: shift === "afternoon" ? close : close > "12:00" ? "12:00" : close,
    }))
    .filter(({ open, close }) => open < close);
}

export function absenceIntervals(plan: AbsencePlan, hours: Hours) {
  if (!plan.mode) throw Error("Selecione o modo de indisponibilidade.");
  if (plan.mode === "shift") {
    parseDay(plan.day);
    const periods = absenceShiftPeriods(plan.day, hours, plan.shift);
    if (!periods.length) throw Error("Sem expediente no turno selecionado.");
    return periods.map(({ open, close }) =>
      interval(
        at(plan.day, open),
        close === "24:00" ? nextDay(parseDay(plan.day)) : at(plan.day, close),
      ),
    );
  }
  const start = parseDay(plan.start),
    end = parseDay(plan.end);
  if (end < start || +end - +start > 365 * 86400000)
    throw Error(
      "Escolha até um ano de datas, com fim igual ou posterior ao início.",
    );
  if (plan.mode === "days") return [interval(start, nextDay(end))];
  if (plan.mode === "hours")
    return [interval(at(plan.start, plan.from), at(plan.end, plan.to))];
  const intervals = [];
  for (let day = start; day <= end; day = nextDay(day)) {
    if (!plan.days.includes(day.getDay())) continue;
    const key = dayKey(day);
    intervals.push(
      plan.wholeDay
        ? interval(day, nextDay(day))
        : interval(at(key, plan.from), at(key, plan.to)),
    );
  }
  if (!intervals.length)
    throw Error("Marque ao menos um dia da semana dentro do período.");
  return intervals;
}
