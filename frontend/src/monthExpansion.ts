import { useMemo, useState } from "react";
import { readPreference, writePreference } from "./preferences";

type Expansion = { all: boolean; days: Record<string, boolean> };
function load(user: number | null): Expansion {
  try {
    const data = JSON.parse(
      readPreference(`agenda-month-expansion:${user}`) || "{}",
    );
    const days = Object.fromEntries(
      Object.entries(data.days || {})
        .filter(
          ([day, value]) =>
            /^\d{4}-\d{2}-\d{2}$/.test(day) && typeof value === "boolean",
        )
        .slice(-256),
    ) as Record<string, boolean>;
    return { all: data.all === true, days };
  } catch {
    return { all: false, days: {} };
  }
}
export function useMonthExpansion(user: number | null) {
  const initial = useMemo(() => load(user), [user]);
  const [stored, setStored] = useState<{
    user: number | null;
    value: Expansion;
  } | null>(null);
  const value = stored?.user === user ? stored.value : initial;
  function save(next: Expansion) {
    setStored({ user, value: next });
    if (user !== null)
      writePreference(`agenda-month-expansion:${user}`, JSON.stringify(next));
  }
  return {
    all: value.all,
    expanded: (day: string) => value.days[day] ?? value.all,
    toggleDay: (day: string) =>
      save({
        ...value,
        days: {
          ...Object.fromEntries(Object.entries(value.days).slice(-255)),
          [day]: !(value.days[day] ?? value.all),
        },
      }),
    toggleAll: () => save({ all: !value.all, days: {} }),
  };
}
