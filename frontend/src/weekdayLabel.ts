const WEEKDAYS = [
  "Domingo",
  "Segunda",
  "Terça",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sábado",
] as const;

export function weekdayLabel(day: string) {
  const index = new Date(`${day}T12:00:00`).getDay();
  const tone = index === 0 ? "sun" : index === 6 ? "sat" : "week";
  return { name: WEEKDAYS[index], tone };
}

export function weekendMark(day: string) {
  const tone = weekdayLabel(day).tone;
  return tone === "week" ? "" : `is-${tone}`;
}
