import { useMemo, useState } from "react";
import { readCookie, writeCookie } from "./preferences";
export function usePositionPreference(user: number | null) {
  const initial = useMemo(
    () => user !== null && readCookie(`agenda_positions_${user}`) === "planned",
    [user],
  );
  const [stored, setStored] = useState<{
    user: number | null;
    value: boolean;
  } | null>(null);
  const planned = stored?.user === user ? stored.value : initial;
  return {
    planned,
    toggle: () => {
      const value = !planned;
      setStored({ user, value });
      if (user !== null)
        writeCookie(`agenda_positions_${user}`, value ? "planned" : "actual");
    },
  };
}
