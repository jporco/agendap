type Period = { starts_at: string; ends_at: string };
const date = (value: Date) => value.toLocaleDateString("pt-BR");
const clock = (value: Date) =>
  value.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const midnight = (value: Date) =>
  !value.getHours() && !value.getMinutes() && !value.getSeconds();

/** Persisted end is exclusive. Whole-day ranges show the last included date. */
export function absencePeriod(row: Period) {
  const start = new Date(row.starts_at),
    end = new Date(row.ends_at);
  if (midnight(start) && midnight(end)) {
    const last = new Date(+end - 1);
    return date(start) === date(last)
      ? `${date(start)} · dia inteiro`
      : `${date(start)} — ${date(last)}`;
  }
  return date(start) === date(end)
    ? `${date(start)} · ${clock(start)} — ${clock(end)}`
    : `${date(start)} ${clock(start)} — ${date(end)} ${clock(end)}`;
}
