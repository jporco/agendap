const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const FUTURE_DAY_BLOCK =
  "Este atendimento é para um dia seguinte e não pode ser iniciado agora.";
export const FUTURE_DAY_WARN = "Este atendimento é para um dia seguinte.";
export const FUTURE_DAY_CONFIRM =
  "Este atendimento é para um dia seguinte. Deseja iniciar mesmo assim?";

export function dayKey(value: string | Date, now = Date.now()) {
  const stamp = typeof value === "string" ? Date.parse(value) : value.getTime();
  if (!Number.isFinite(stamp)) return localDay.format(now);
  return localDay.format(stamp);
}

export function isFutureDay(startsAt: string, now = Date.now()) {
  return dayKey(startsAt, now) > dayKey(new Date(now), now);
}

export function futureDayStartGate(
  startsAt: string,
  blockFutureDayStarts: boolean,
  now = Date.now(),
): "ok" | "block" | "warn" {
  if (!isFutureDay(startsAt, now)) return "ok";
  return blockFutureDayStarts ? "block" : "warn";
}
